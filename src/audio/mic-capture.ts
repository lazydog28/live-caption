import { captureError, normalizeCaptureError, type CaptureStage } from "@/audio/errors";
import { isCaptureEvent } from "@/audio/guards";
import {
	FLUSH_TIMEOUT_MS,
	SAMPLE_RATE,
	type CaptureError,
	type CaptureState,
	type MicCaptureCallbacks,
	type MicCaptureHandle,
	type MicCaptureOptions,
} from "@/audio/types";
import { isTypedPort } from "@/lib/guards";

import { describeError } from "../../workers/ort/errors";
import type { CaptureCommand, CaptureEvent, MainCapturePort } from "../../workers/protocol";

const DEV = import.meta.env?.DEV === true;

function capturePort(node: AudioWorkletNode): MainCapturePort | null {
	const raw: unknown = node.port;
	return isTypedPort<CaptureCommand, CaptureEvent>(raw) ? raw : null;
}

/**
 * 麦克风采音：getUserMedia → AudioContext(16kHz) → AudioWorklet，经回调逐块交付 PCM。
 * 仅在主线程负责采集与尾块 flush；传输、背压与 Worker 路由由 engine 层处理。
 */
export function startMicCapture(
	options: MicCaptureOptions,
	callbacks: MicCaptureCallbacks,
): MicCaptureHandle {
	let stream: MediaStream | null = null;
	let context: AudioContext | null = null;
	let source: MediaStreamAudioSourceNode | null = null;
	let analyser: AnalyserNode | null = null;
	let node: AudioWorkletNode | null = null;
	let state: CaptureState = "idle";
	let disposed = false;
	/** 记录异步步骤，错误归一化时据此区分同名 DOMException 的含义。 */
	let stage: CaptureStage = "microphone";
	let flushTimer: number | undefined;

	const clearFlushTimer = (): void => {
		window.clearTimeout(flushTimer);
		flushTimer = undefined;
	};

	const releaseAudio = (): void => {
		clearFlushTimer();
		stream?.getTracks().forEach((track) => track.stop());
		node?.disconnect();
		analyser?.disconnect();
		source?.disconnect();
		if (context) void context.close().catch(() => {});
		stream = null;
		context = null;
		source = null;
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

	const stop = (): void => {
		if (disposed) return;
		if (state === "requesting") {
			callbacks.onNotice?.("已取消录音，浏览器授权弹窗可直接关闭。");
			setState("idle");
			dispose();
			return;
		}
		if (state !== "running" || !node) return;
		setState("stopping");
		const port = capturePort(node);
		if (!port) {
			fail(captureError("worklet", "消息端口不可用"));
			return;
		}
		// worklet 先 flush 尾块并回 stopped，主线程收到后才释放资源；MessagePort 保证顺序。
		port.postMessage({ t: "stop" });
		flushTimer = window.setTimeout(() => fail(captureError("flush-timeout")), FLUSH_TIMEOUT_MS);
	};

	void (async () => {
		setState("requesting");
		try {
			if (!window.isSecureContext) {
				fail(captureError("insecure-context"));
				return;
			}
			const mediaDevices: MediaDevices | undefined = navigator.mediaDevices;
			if (!mediaDevices?.getUserMedia || !window.AudioWorkletNode) {
				fail(captureError("unsupported"));
				return;
			}
			// 必须在本次同步栈内发起，避免丢失用户手势。
			const mediaStream = await mediaDevices.getUserMedia({
				audio: {
					echoCancellation: true,
					noiseSuppression: true,
					autoGainControl: true,
					channelCount: 1,
					...(options.deviceId ? { deviceId: { exact: options.deviceId } } : {}),
				},
			});
			stream = mediaStream;
			if (abortIfDisposed()) return;
			stage = "audio-context";
			const audioContext = new AudioContext({ sampleRate: SAMPLE_RATE });
			context = audioContext;
			// 尽早 resume：后续 addModule 等异步步骤可能耗尽用户手势有效期。
			await audioContext.resume();
			try {
				await audioContext.audioWorklet.addModule(new URL("pcm-capture.js", document.baseURI).href);
			} catch (error) {
				fail(captureError("worklet", describeError(error)));
				return;
			}
			if (abortIfDisposed()) return;
			if (audioContext.sampleRate !== SAMPLE_RATE || audioContext.state !== "running") {
				fail(
					captureError(
						"sample-rate",
						`sampleRate=${audioContext.sampleRate}, state=${audioContext.state}`,
					),
				);
				return;
			}
			stage = "worklet";
			const workletNode = new AudioWorkletNode(audioContext, "pcm-capture");
			node = workletNode;
			const port = capturePort(workletNode);
			if (!port) {
				fail(captureError("worklet", "消息端口不可用"));
				return;
			}
			workletNode.onprocessorerror = () => {
				if (disposed || state !== "running") return;
				fail(captureError("processor"));
			};
			port.onmessage = ({ data }) => {
				if (disposed) return;
				if (DEV && !isCaptureEvent(data)) {
					callbacks.onNotice?.("协议异常：worklet 回包不符合约定，已忽略该帧。");
					return;
				}
				if (data.t === "stopped") {
					clearFlushTimer();
					releaseAudio();
					setState("idle");
					return;
				}
				// 背压与转发在 engine 客户端处理；这里只交付原始 PCM 帧。
				callbacks.onChunk?.(data);
			};
			source = audioContext.createMediaStreamSource(mediaStream);
			analyser = audioContext.createAnalyser();
			analyser.fftSize = 2048;
			source.connect(analyser);
			analyser.connect(workletNode);
			// worklet 输出恒为静音；接入 destination 仅用于维持音频图持续运行，不回放麦克风。
			workletNode.connect(audioContext.destination);
			for (const track of mediaStream.getTracks()) {
				track.addEventListener(
					"ended",
					() => {
						if (disposed || state !== "running") return;
						callbacks.onNotice?.("麦克风已断开，已停止收音。");
						stop();
					},
					{ once: true },
				);
			}
			setState("running");
		} catch (error) {
			if (abortIfDisposed()) return;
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
