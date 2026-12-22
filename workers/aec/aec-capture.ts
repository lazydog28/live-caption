// 软件 AEC3 AudioWorklet 源码：由 esbuild 打包为单文件 public/aec-capture.js（IIFE，无 import/export）。
// 输入 0 = 麦克风，输入 1 = 系统音频参考；AEC3 输出经 100ms/1600 采样 Int16 分块回传主线程。
import { instantiate, type EchoCanceller } from "@ai-ecoverse/wasm-webrtc-audio-processing";

import type { CapturePort, CaptureSamples, PcmFrame } from "../protocol";

const SAMPLE_RATE = 16000;
const PACKET_SAMPLES: CaptureSamples = 1600;
/** 每约 1s 上报一次 AEC3 统计。 */
const STATS_INTERVAL_SAMPLES = SAMPLE_RATE;

function readWasmModule(options: unknown): WebAssembly.Module {
	if (typeof options !== "object" || options === null) {
		throw new Error("缺少处理器参数");
	}
	const processorOptions = Object.getOwnPropertyDescriptor(options, "processorOptions")?.value;
	if (typeof processorOptions !== "object" || processorOptions === null) {
		throw new Error("缺少 processorOptions");
	}
	const wasmModule: unknown = Object.getOwnPropertyDescriptor(
		processorOptions,
		"wasmModule",
	)?.value;
	if (!(wasmModule instanceof WebAssembly.Module)) {
		throw new Error("processorOptions.wasmModule 不是 WebAssembly.Module");
	}
	return wasmModule;
}

function describe(error: unknown): string {
	if (error instanceof Error) return error.message;
	return "未知错误";
}

(() => {
	class AecCapture extends AudioWorkletProcessor implements AudioWorkletProcessorImpl {
		/** AEC3 消除器；初始化失败时保持 null，不再产出数据。 */
		private readonly aec: EchoCanceller | null;
		/** 攒块缓冲；transfer 后原 buffer 被 detach，必须整块换新。 */
		private buffer: Int16Array<ArrayBuffer> = new Int16Array(PACKET_SAMPLES);
		private used = 0;
		/** 收到 stop 后不再产出数据，process 返回 false 让引擎停止调用。 */
		private stopped = false;
		private failed = false;
		private samplesSinceStats = 0;
		private micMono = new Float32Array(0);
		private refMono = new Float32Array(0);
		private outMono = new Float32Array(0);

		constructor(options?: unknown) {
			super();
			const port: CapturePort = this.port;
			port.onmessage = ({ data }) => {
				if (data?.t !== "stop" || this.stopped) return;
				this.stopped = true;
				try {
					this.drainLatency();
				} catch {
					// 停止阶段冲尾失败不影响释放资源与停止信号。
				}
				this.flush();
				this.aec?.destroy();
				port.postMessage({ t: "stopped" });
			};
			try {
				const wasmModule = readWasmModule(options);
				const processing = instantiate(wasmModule);
				this.aec = processing.create({ sampleRate: SAMPLE_RATE });
			} catch (error) {
				this.aec = null;
				this.failed = true;
				port.postMessage({ t: "aec-error", message: describe(error) });
			}
		}

		process(inputs: Float32Array[][]): boolean {
			// 运行中 failed（AEC 异常）继续返回 true：主线程收到 aec-error 后自行释放，这里提前返回会把音频图置为静音。
			if (this.stopped || !this.aec) return false;
			if (this.failed) return true;
			const micChannels = inputs[0];
			const refChannels = inputs[1];
			const micLength = micChannels?.[0]?.length ?? 0;
			// 麦克风输入为空帧时不要用零帧推进音频时钟/VAD 时间轴。
			if (!micLength) return true;
			const frameLength = micLength;
			this.ensureBuffers(frameLength);
			downmix(micChannels, this.micMono);
			downmix(refChannels, this.refMono);
			try {
				this.aec.cancel(this.micMono, this.refMono, this.outMono);
				this.accumulate();
				this.samplesSinceStats += frameLength;
				if (this.samplesSinceStats >= STATS_INTERVAL_SAMPLES) {
					this.samplesSinceStats = 0;
					this.reportStats();
				}
			} catch (error) {
				this.failed = true;
				const port: CapturePort = this.port;
				port.postMessage({ t: "aec-error", message: describe(error) });
			}
			return true;
		}

		private ensureBuffers(length: number): void {
			if (this.micMono.length === length) return;
			this.micMono = new Float32Array(length);
			this.refMono = new Float32Array(length);
			this.outMono = new Float32Array(length);
		}

		private accumulate(): void {
			this.convert(this.outMono);
		}

		/** 停止前用等长静音输入把 AEC3 内部固定延迟的尾部样本排空。 */
		private drainLatency(): void {
			if (!this.aec) return;
			const latency = this.aec.latencySamples;
			if (latency <= 0) return;
			const silence = new Float32Array(latency);
			this.convert(this.aec.cancel(silence, silence));
		}

		private convert(samples: Float32Array): void {
			for (let i = 0; i < samples.length; i++) {
				const value = Math.max(-1, Math.min(1, samples[i]));
				this.buffer[this.used++] = Math.round(value * (value < 0 ? 32768 : 32767));
				if (this.used === PACKET_SAMPLES) this.emit();
			}
		}

		private emit(): void {
			const port: CapturePort = this.port;
			const packet = this.buffer.buffer;
			this.buffer = new Int16Array(PACKET_SAMPLES);
			this.used = 0;
			port.postMessage(
				{
					t: "pcm",
					buffer: packet,
					sampleCount: PACKET_SAMPLES,
					final: false,
				} satisfies PcmFrame,
				[packet],
			);
		}

		private reportStats(): void {
			if (!this.aec) return;
			const stats = this.aec.stats();
			const port: CapturePort = this.port;
			port.postMessage({
				t: "stats",
				delayMs: finiteOrNull(stats.delayMs),
				erleDb: finiteOrNull(stats.erleDb),
			});
		}

		/** 停止时发出不足一块的余量（final: true）；空缓冲不发伪数据。 */
		private flush(): void {
			if (!this.used) return;
			const port: CapturePort = this.port;
			const tail = this.buffer.slice(0, this.used);
			const sampleCount = this.used;
			port.postMessage(
				{ t: "pcm", buffer: tail.buffer, sampleCount, final: true } satisfies PcmFrame,
				[tail.buffer],
			);
			this.used = 0;
		}
	}

	/** 多声道求均值成 mono；缺失或长度不足补 0。 */
	function downmix(channels: Float32Array[] | undefined, target: Float32Array): void {
		if (!channels?.length) {
			target.fill(0);
			return;
		}
		const frameLength = target.length;
		const channelCount = channels.length;
		const scale = 1 / channelCount;
		for (let i = 0; i < frameLength; i++) {
			let sum = 0;
			for (let c = 0; c < channelCount; c++) {
				const channel = channels[c];
				if (channel && i < channel.length) sum += channel[i];
			}
			target[i] = sum * scale;
		}
	}

	function finiteOrNull(value: number | null): number | null {
		if (value === null || !Number.isFinite(value)) return null;
		return value;
	}

	registerProcessor("aec-capture", AecCapture);
})();
