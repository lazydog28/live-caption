// AudioWorklet 源码，由 `pnpm build:worker` 编译为 public/pcm-capture.js。
// 输入逐样本多声道求均值 → clamp ±1 → Int16 LE；每满 1600 采样（100ms @16k）transfer 一块。
// stop 时 flush 不足一块的余量（final: true）并发 stopped；重复 stop 幂等。
// 消息类型来自 ./protocol（纯类型，编译后被擦除；本工程未开启 allowImportingTsExtensions，故不带扩展名）。
//
// 整体包在 IIFE 内：worklet 是全局脚本，顶层声明可能与同程序内的其他脚本撞名。
import type { CapturePort, CaptureSamples, PcmFrame } from "./protocol";

(() => {
	/** 一块 PCM 的采样数：100ms @16kHz。 */
	const PACKET_SAMPLES: CaptureSamples = 1600;

	class PcmCapture extends AudioWorkletProcessor implements AudioWorkletProcessorImpl {
		/** 攒块缓冲；transfer 后原 buffer 被 detach，必须整块换新。 */
		private buffer: Int16Array<ArrayBuffer> = new Int16Array(PACKET_SAMPLES);
		/** buffer 中已写入的采样数。 */
		private used = 0;
		/** 收到 stop 后不再产出数据，process 返回 false 让引擎停止调用。 */
		private stopped = false;

		constructor() {
			super();
			const port: CapturePort = this.port;
			port.onmessage = ({ data }) => {
				// 运行期消息可能来自任意 postMessage，仍需判空；幂等守卫防止重复 stop 重发尾块。
				if (data?.t !== "stop" || this.stopped) return;
				this.stopped = true;
				this.flush();
				port.postMessage({ t: "stopped" });
			};
		}

		process(inputs: Float32Array[][]): boolean {
			if (this.stopped) return false;
			const channels = inputs[0];
			if (!channels?.length) return true;
			const frameLength = channels[0].length;
			const channelCount = channels.length;
			const scale = 1 / channelCount;
			for (let i = 0; i < frameLength; i++) {
				let value = 0;
				for (let c = 0; c < channelCount; c++) value += channels[c][i];
				value = Math.max(-1, Math.min(1, value * scale));
				this.buffer[this.used++] = Math.round(value * (value < 0 ? 32768 : 32767));
				if (this.used === PACKET_SAMPLES) this.emit();
			}
			return true;
		}

		/** 发出一整块并换新缓冲。 */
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
		}
	}

	registerProcessor("pcm-capture", PcmCapture);
})();
