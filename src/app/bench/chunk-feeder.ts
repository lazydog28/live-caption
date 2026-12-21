// bench：Float32 [-1,1] → worklet 同款 Int16 切块（单遍 / 循环窗口流）。
// 量化公式与 AudioWorklet 保持一致：clamp ±1 后负数 ×32768、其余 ×32767。
import { CHUNK_SAMPLES, SAMPLE_RATE, type PcmChunk } from "@/audio/types";

export type PcmSlice = PcmChunk;

function quantizeSample(value: number): number {
	const clamped = Math.max(-1, Math.min(1, value));
	return Math.round(clamped * (clamped < 0 ? 32768 : 32767));
}

/** 与 worklet 一致的 Int16 量化；返回独立 ArrayBuffer。 */
export function encodePcm16(samples: Float32Array): ArrayBuffer {
	const buffer = new ArrayBuffer(samples.length * 2);
	const out = new Int16Array(buffer);
	for (let i = 0; i < samples.length; i++) out[i] = quantizeSample(samples[i]);
	return buffer;
}

/** 单遍：按 9600 采样切块；lastIsFinal 时最后一块带 final=true。 */
export function* feedSamples(samples: Float32Array, lastIsFinal: boolean): Generator<PcmSlice> {
	for (let offset = 0; offset < samples.length; offset += CHUNK_SAMPLES) {
		const end = Math.min(offset + CHUNK_SAMPLES, samples.length);
		const buffer = encodePcm16(samples.subarray(offset, end));
		yield { buffer, sampleCount: end - offset, final: lastIsFinal && end === samples.length };
	}
}

/** 循环：前 seconds 秒重复 times 遍的连续块流（懒生成，跨窗口边界取模拼接）。 */
export function* feedLoop(
	samples: Float32Array,
	seconds: number,
	times: number,
): Generator<PcmSlice> {
	const window = Math.min(samples.length, Math.round(seconds * SAMPLE_RATE));
	if (window === 0) return;
	const total = window * times;
	for (let offset = 0; offset < total; offset += CHUNK_SAMPLES) {
		const count = Math.min(CHUNK_SAMPLES, total - offset);
		const buffer = new ArrayBuffer(count * 2);
		const out = new Int16Array(buffer);
		for (let i = 0; i < count; i++) out[i] = quantizeSample(samples[(offset + i) % window]);
		yield { buffer, sampleCount: count, final: false };
	}
}
