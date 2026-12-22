import {
	buildMicConstraints,
	buildSoftwareAecMicConstraints,
	readEchoCancellation,
} from "@/audio/aec";
import { buildDisplayConstraints } from "@/audio/display";
import { captureError, normalizeCaptureError, type CaptureStage } from "@/audio/errors";
import { isCaptureEvent } from "@/audio/guards";
import {
	FLUSH_TIMEOUT_MS,
	SAMPLE_RATE,
	type CaptureCallbacks,
	type CaptureError,
	type CaptureHandle,
	type CaptureSource,
	type CaptureState,
} from "@/audio/types";
import { isTypedPort } from "@/lib/guards";

import { describeError } from "../../workers/ort/errors";
import type { CaptureCommand, CaptureEvent, MainCapturePort } from "../../workers/protocol";

const DEV = import.meta.env?.DEV === true;

/** 主线程缓存的 AEC3 wasm 模块；失败时清空，允许下次重试。 */
let aecWasmModulePromise: Promise<WebAssembly.Module> | null = null;

function capturePort(node: AudioWorkletNode): MainCapturePort | null {
	const raw: unknown = node.port;
	return isTypedPort<CaptureCommand, CaptureEvent>(raw) ? raw : null;
}

/** display 选择器被用户取消/关闭时，按取消退出而非报错。 */
function isDisplayCancel(error: unknown, stage: CaptureStage): boolean {
	return (
		stage === "display" &&
		error instanceof DOMException &&
		(error.name === "NotAllowedError" || error.name === "AbortError")
	);
}

async function compileAecWasmModule(): Promise<WebAssembly.Module> {
	const url = new URL("aec/webrtc-audio-processing.wasm", document.baseURI).href;
	const response = await fetch(url);
	if (!response.ok) throw new Error(`HTTP ${response.status}`);
	try {
		return await WebAssembly.compileStreaming(Promise.resolve(response.clone()));
	} catch {
		return await WebAssembly.compile(await response.arrayBuffer());
	}
}

function loadAecWasmModule(): Promise<WebAssembly.Module> {
	if (!aecWasmModulePromise) {
		aecWasmModulePromise = compileAecWasmModule().catch((error: unknown) => {
			aecWasmModulePromise = null;
			throw error;
		});
	}
	return aecWasmModulePromise;
}

/**
 * 声音来源采集：getUserMedia（麦克风）或 getDisplayMedia（标签页/屏幕音频）
 * → AudioContext(16kHz) → AudioWorklet，经回调逐块交付 PCM。
 * 麦克风可开启软件 AEC3：额外用 getDisplayMedia 获取系统音频回环参考，双输入 worklet 消除外放回声。
 * 仅在主线程负责采集与尾块 flush；传输、背压与 Worker 路由由 engine 层处理。
 */
export function startCapture(source: CaptureSource, callbacks: CaptureCallbacks): CaptureHandle {
	const softwareAec = source.kind === "mic" && source.softwareAec === true;
	const micDeviceId = source.kind === "mic" ? source.deviceId : undefined;
	let stream: MediaStream | null = null;
	let referenceStream: MediaStream | null = null;
	let context: AudioContext | null = null;
	let sourceNode: MediaStreamAudioSourceNode | null = null;
	let referenceNode: MediaStreamAudioSourceNode | null = null;
	let analyser: AnalyserNode | null = null;
	let node: AudioWorkletNode | null = null;
	let state: CaptureState = "idle";
	let disposed = false;
	/** 记录异步步骤，错误归一化时据此区分同名 DOMException 的含义。 */
	let stage: CaptureStage = source.kind === "display" || softwareAec ? "display" : "microphone";
	let flushTimer: number | undefined;
	/** 进入 running 之前已有音轨结束：等本轮 setup 结束后再统一提示并退出。 */
	let preRunEndedNotice: string | null = null;

	const clearFlushTimer = (): void => {
		window.clearTimeout(flushTimer);
		flushTimer = undefined;
	};

	const releaseAudio = (): void => {
		clearFlushTimer();
		stream?.getTracks().forEach((track) => track.stop());
		referenceStream?.getTracks().forEach((track) => track.stop());
		node?.disconnect();
		analyser?.disconnect();
		sourceNode?.disconnect();
		referenceNode?.disconnect();
		if (context) void context.close().catch(() => {});
		stream = null;
		referenceStream = null;
		context = null;
		sourceNode = null;
		referenceNode = null;
		analyser = null;
		node = null;
	};

	const setState = (next: CaptureState): void => {
		state = next;
		if (!disposed) callbacks.onState?.(next);
	};

	const fail = (error: CaptureError): void => {
		if (disposed) return;
		releaseAudio();
		setState("error");
		callbacks.onError?.(error);
	};

	const dispose = (): void => {
		disposed = true;
		releaseAudio();
	};

	/** 取消或卸载后释放资源，并在异步链恢复时提前退出。 */
	const abortIfDisposed = (): boolean => {
		if (!disposed) return false;
		releaseAudio();
		return true;
	};

	const watchEnded = (streamToWatch: MediaStream, notice: string): void => {
		const handleEnded = (): void => {
			if (disposed) return;
			if (state === "running") {
				callbacks.onNotice?.(notice);
				stop();
				return;
			}
			if (state === "requesting") preRunEndedNotice ??= notice;
		};
		for (const track of streamToWatch.getAudioTracks()) {
			track.addEventListener("ended", handleEnded, { once: true });
			// 音轨可能在 setup 的 await 期间就已结束，ended 事件不会重放。
			if (track.readyState === "ended") handleEnded();
		}
	};

	/** setup 完成但 running 前发现音轨已结束：提示并按未开始收尾。 */
	const finishIfEndedBeforeRunning = (): boolean => {
		if (preRunEndedNotice === null) return false;
		callbacks.onNotice?.(preRunEndedNotice);
		releaseAudio();
		setState("idle");
		return true;
	};

	const stop = (): void => {
		if (disposed) return;
		if (state === "requesting") {
			callbacks.onNotice?.(
				source.kind === "mic"
					? softwareAec
						? "已取消收音，浏览器弹窗可直接关闭。"
						: "已取消录音，浏览器授权弹窗可直接关闭。"
					: "已取消共享，浏览器共享弹窗可直接关闭。",
			);
			setState("idle");
			dispose();
			return;
		}
		if (state !== "running" || !node) return;
		setState("stopping");
		const port = capturePort(node);
		if (!port) {
			fail(captureError(softwareAec ? "aec-failed" : "worklet", "消息端口不可用"));
			return;
		}
		// worklet 先 flush 尾块并回 stopped，主线程收到后才释放资源；MessagePort 保证顺序。
		port.postMessage({ t: "stop" });
		flushTimer = window.setTimeout(() => fail(captureError("flush-timeout")), FLUSH_TIMEOUT_MS);
	};

	/** 16kHz/running 校验失败时进入错误态；两个 worklet 分支共用。 */
	const ensureContextReady = (audioContext: AudioContext): boolean => {
		if (audioContext.sampleRate === SAMPLE_RATE && audioContext.state === "running") return true;
		fail(
			captureError(
				"sample-rate",
				`sampleRate=${audioContext.sampleRate}, state=${audioContext.state}`,
			),
		);
		return false;
	};

	/** 绑定 worklet 消息端口：统一处理尾块回执、AEC 统计/错误与 PCM 交付。 */
	const bindWorklet = (
		workletNode: AudioWorkletNode,
		port: MainCapturePort,
		processorErrorCode: "processor" | "aec-failed",
	): void => {
		workletNode.onprocessorerror = () => {
			if (disposed || state !== "running") return;
			fail(captureError(processorErrorCode));
		};
		port.onmessage = ({ data }) => {
			if (disposed) return;
			if (!isCaptureEvent(data)) {
				if (DEV) callbacks.onNotice?.("协议异常：worklet 回包不符合约定，已忽略该帧。");
				return;
			}
			switch (data.t) {
				case "stopped":
					clearFlushTimer();
					releaseAudio();
					setState("idle");
					return;
				case "stats":
					callbacks.onAecStats?.({ delayMs: data.delayMs, erleDb: data.erleDb });
					return;
				case "aec-error":
					fail(captureError("aec-failed", data.message));
					return;
				case "pcm":
					callbacks.onChunk?.(data);
					return;
			}
		};
	};

	/** 建立「音源 → analyser → worklet → destination」音频图；AEC 时参考音频接 worklet 第二输入。 */
	const wireAudioGraph = (
		audioContext: AudioContext,
		mediaStream: MediaStream,
		workletNode: AudioWorkletNode,
		reference: MediaStream | null,
	): void => {
		sourceNode = audioContext.createMediaStreamSource(mediaStream);
		analyser = audioContext.createAnalyser();
		analyser.fftSize = 2048;
		sourceNode.connect(analyser);
		analyser.connect(workletNode, 0, 0);
		if (reference) {
			referenceNode = audioContext.createMediaStreamSource(reference);
			referenceNode.connect(workletNode, 0, 1);
		}
		// worklet 输出恒为静音；接入 destination 仅用于维持音频图持续运行，不回放输入。
		workletNode.connect(audioContext.destination);
	};

	void (async () => {
		setState("requesting");
		try {
			if (!window.isSecureContext) {
				fail(captureError("insecure-context"));
				return;
			}
			const mediaDevices: MediaDevices | undefined = navigator.mediaDevices;
			if (!mediaDevices || !window.AudioWorkletNode) {
				fail(captureError(source.kind === "display" ? "display-unsupported" : "unsupported"));
				return;
			}
			if ((source.kind === "display" || softwareAec) && !mediaDevices.getDisplayMedia) {
				fail(captureError("display-unsupported"));
				return;
			}
			if (source.kind === "mic" && !mediaDevices.getUserMedia) {
				fail(captureError("unsupported"));
				return;
			}
			let mediaStream: MediaStream;
			if (softwareAec) {
				// 必须在本次同步栈内先发起共享选择器（保用户手势）；参考音频只用于 AEC，不进入字幕。
				const shareStream = await mediaDevices.getDisplayMedia(buildDisplayConstraints());
				referenceStream = shareStream;
				if (abortIfDisposed()) return;
				if (shareStream.getAudioTracks().length === 0) {
					fail(captureError("no-reference-audio"));
					return;
				}
				for (const track of shareStream.getVideoTracks()) track.stop();
				stage = "microphone";
				mediaStream = await mediaDevices.getUserMedia({
					audio: buildSoftwareAecMicConstraints(micDeviceId),
				});
				stream = mediaStream;
				if (abortIfDisposed()) return;
			} else if (source.kind === "mic") {
				mediaStream = await mediaDevices.getUserMedia({
					audio: buildMicConstraints(micDeviceId),
				});
				stream = mediaStream;
				if (abortIfDisposed()) return;
				callbacks.onEchoCancellation?.(readEchoCancellation(mediaStream));
			} else {
				mediaStream = await mediaDevices.getDisplayMedia(buildDisplayConstraints());
				stream = mediaStream;
				if (abortIfDisposed()) return;
				if (mediaStream.getAudioTracks().length === 0) {
					fail(captureError("no-audio-track"));
					return;
				}
				// getDisplayMedia 必须带 video；只保留下音频轨，视频轨立即停止（音频独立存活）。
				for (const track of mediaStream.getVideoTracks()) track.stop();
			}
			stage = "audio-context";
			const audioContext = new AudioContext({ sampleRate: SAMPLE_RATE });
			context = audioContext;
			// 尽早 resume：后续 addModule 等异步步骤可能耗尽用户手势有效期。
			await audioContext.resume();

			if (softwareAec) {
				let wasmModule: WebAssembly.Module;
				try {
					[wasmModule] = await Promise.all([
						loadAecWasmModule(),
						audioContext.audioWorklet.addModule(new URL("aec-capture.js", document.baseURI).href),
					]);
				} catch (error) {
					fail(captureError("aec-failed", describeError(error)));
					return;
				}
				if (abortIfDisposed()) return;
				if (!ensureContextReady(audioContext)) return;
				stage = "worklet";
				let workletNode: AudioWorkletNode;
				try {
					workletNode = new AudioWorkletNode(audioContext, "aec-capture", {
						numberOfInputs: 2,
						numberOfOutputs: 1,
						outputChannelCount: [1],
						channelCount: 1,
						channelCountMode: "explicit",
						processorOptions: { wasmModule },
					});
				} catch (error) {
					fail(captureError("aec-failed", describeError(error)));
					return;
				}
				node = workletNode;
				const port = capturePort(workletNode);
				if (!port) {
					fail(captureError("aec-failed", "消息端口不可用"));
					return;
				}
				if (!referenceStream) {
					fail(captureError("no-reference-audio"));
					return;
				}
				bindWorklet(workletNode, port, "aec-failed");
				wireAudioGraph(audioContext, mediaStream, workletNode, referenceStream);
				watchEnded(mediaStream, "麦克风已断开，已停止收音。");
				watchEnded(referenceStream, "系统音频参考已停止，已停止收音。");
				if (finishIfEndedBeforeRunning()) return;
				setState("running");
				return;
			}

			try {
				await audioContext.audioWorklet.addModule(new URL("pcm-capture.js", document.baseURI).href);
			} catch (error) {
				fail(captureError("worklet", describeError(error)));
				return;
			}
			if (abortIfDisposed()) return;
			if (!ensureContextReady(audioContext)) return;
			stage = "worklet";
			const workletNode = new AudioWorkletNode(audioContext, "pcm-capture");
			node = workletNode;
			const port = capturePort(workletNode);
			if (!port) {
				fail(captureError("worklet", "消息端口不可用"));
				return;
			}
			bindWorklet(workletNode, port, "processor");
			wireAudioGraph(audioContext, mediaStream, workletNode, null);
			watchEnded(
				mediaStream,
				source.kind === "mic" ? "麦克风已断开，已停止收音。" : "共享已停止，已停止收音。",
			);
			if (finishIfEndedBeforeRunning()) return;
			setState("running");
		} catch (error) {
			if (abortIfDisposed()) return;
			if (isDisplayCancel(error, stage)) {
				releaseAudio();
				setState("idle");
				callbacks.onNotice?.(softwareAec ? "已取消共享系统音频参考。" : "已取消共享。");
				return;
			}
			fail(normalizeCaptureError(error, stage));
		}
	})();

	return {
		get state() {
			return state;
		},
		get analyser() {
			return analyser;
		},
		stop,
		dispose,
	};
}
