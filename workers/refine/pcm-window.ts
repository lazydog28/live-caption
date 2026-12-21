// 精修 Worker 的 PCM 窗口：按绝对采样偏移保留最近 60s（Int16 存储），供 VAD 段切片。
import { REFINE_WINDOW_SAMPLES } from "../audio-constants.ts";

interface PcmChunk {
	start: number;
	data: Int16Array;
}

export class PcmWindow {
	private chunks: PcmChunk[] = [];
	private total = 0;

	/** 追加一块 Int16 PCM（buffer 所有权转移给窗口）。 */
	append(data: Int16Array): void {
		if (data.length === 0) return;
		this.chunks.push({ start: this.total, data });
		this.total += data.length;
		this.trimBefore(this.total - REFINE_WINDOW_SAMPLES);
	}

	/** 取 [startSample, endSample) 转为 [-1,1] Float32Array；越界部分钳制，缺口补零。 */
	slice(startSample: number, endSample: number): Float32Array {
		const start = Math.max(0, Math.min(startSample, this.total));
		const end = Math.max(start, Math.min(endSample, this.total));
		const out = new Float32Array(end - start);
		if (out.length === 0) return out;
		for (const chunk of this.chunks) {
			const chunkEnd = chunk.start + chunk.data.length;
			if (chunkEnd <= start || chunk.start >= end) continue;
			const from = Math.max(start, chunk.start) - chunk.start;
			const to = Math.min(end, chunkEnd) - chunk.start;
			const outOffset = Math.max(start, chunk.start) - start;
			for (let i = from; i < to; i++) {
				out[outOffset + i - from] = chunk.data[i] / 32768;
			}
		}
		return out;
	}

	private trimBefore(sample: number): void {
		while (this.chunks.length > 0) {
			const first = this.chunks[0];
			if (first.start + first.data.length > sample) break;
			this.chunks.shift();
		}
	}

	clear(): void {
		this.chunks = [];
		this.total = 0;
	}
}
