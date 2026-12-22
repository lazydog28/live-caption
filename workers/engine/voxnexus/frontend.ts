// VoxNexus 特征前端：16k / 80 维 Kaldi fbank（povey 窗、20–7600Hz、dither=0、snip_edges=false）。
// 对齐 sherpa-onnx / kaldi-native-fbank 语义：第 f 帧起点 f*160 + 80 - 200 = f*160 - 120，
// 帧数按 round(num_samples / 160)，起止越界按镜像反射填充；无 CMVN / LFR / PE，输入 [-1,1] 直接用（gain=1）。
import { SAMPLE_RATE } from "../../audio-constants.ts";
import { Fbank } from "../frontend/fbank.ts";

export const VOXNEXUS_FEATURE_DIM = 80;
export const VOXNEXUS_FRAME_LENGTH = 400;
export const VOXNEXUS_FRAME_SHIFT = 160;
const HALF_FRAME_SHIFT = VOXNEXUS_FRAME_SHIFT / 2;
const HALF_FRAME_LENGTH = VOXNEXUS_FRAME_LENGTH / 2;
/** 居中帧起点相对帧号的偏移：f*160 - 120。 */
const FRAME_START_OFFSET = HALF_FRAME_SHIFT - HALF_FRAME_LENGTH;

export interface FbankFrames {
	/** frames×80 行主序 float32。 */
	feats: Float32Array;
	frames: number;
}

/** knf NumFrames：flush=false 只产出右边界完整的帧；flush=true 允许右边界反射。 */
export function voxNexusNumFrames(sampleCount: number, flush: boolean): number {
	if (sampleCount <= 0) return 0;
	let frames = Math.floor((sampleCount + HALF_FRAME_SHIFT) / VOXNEXUS_FRAME_SHIFT);
	if (flush) return frames;
	const endOfFrame = (frame: number): number =>
		frame * VOXNEXUS_FRAME_SHIFT + FRAME_START_OFFSET + VOXNEXUS_FRAME_LENGTH;
	while (frames > 0 && endOfFrame(frames - 1) > sampleCount) frames--;
	return frames;
}

export function createVoxNexusFbank(): Fbank {
	return new Fbank({
		sampleRate: SAMPLE_RATE,
		frameLength: VOXNEXUS_FRAME_LENGTH,
		frameShift: VOXNEXUS_FRAME_SHIFT,
		numMels: VOXNEXUS_FEATURE_DIM,
		dither: 0,
		windowType: "povey",
		lowFreq: 20,
		highFreq: -400,
	});
}

function reflectIndex(rawIndex: number, totalSamples: number): number {
	let index = rawIndex;
	// 对应 kaldi ExtractWindow：-1 → 0，-2 → 1；total → total-1，total+1 → total-2。
	while (index < 0 || index >= totalSamples) {
		index = index < 0 ? -index - 1 : 2 * totalSamples - 1 - index;
	}
	return index;
}

/**
 * 流式在线 fbank：保存“上一未计算帧起点之后”的采样与已计算特征帧。
 * 特征帧用绝对帧号寻址；getFrames 读取后可用 discardBefore 释放已消费帧。
 */
export class VoxNexusOnlineFbank {
	private readonly fbank = createVoxNexusFbank();
	private readonly frameScratch = new Float32Array(VOXNEXUS_FRAME_LENGTH);
	/** 保留区间 [bufferStart, totalSamples) 的波形，存于 samples[bufferStart..] 的滑动窗口。 */
	private samples = new Float32Array(0);
	private sampleHead = 0;
	private sampleCount = 0;
	private bufferStart = 0;
	private totalSamples = 0;
	/** 下一个待计算帧号（= 已计算帧总数）。 */
	private computedFrames = 0;
	private finished = false;
	/** 已计算特征的存储：从 firstStoredFrame 起共 storedFrames 帧。 */
	private features = new Float32Array(0);
	private firstStoredFrame = 0;
	private storedFrames = 0;

	/** 接收一块 PCM（[-1,1] float32，16k 单声道）。 */
	accept(input: Float32Array): void {
		if (this.finished) throw new Error("VoxNexus fbank：inputFinished 之后不能再接收采样");
		if (input.length === 0) return;
		this.appendSamples(input);
		this.totalSamples += input.length;

		const ready = voxNexusNumFrames(this.totalSamples, false);
		this.computeUntil(ready);
		this.compactSamples();
	}

	/** 标记输入结束：按 flush 语义补算右侧反射帧并释放原始采样缓冲。幂等。 */
	inputFinished(): void {
		if (this.finished) return;
		this.finished = true;
		const flushFrames = voxNexusNumFrames(this.totalSamples, true);
		this.computeUntil(flushFrames);
		this.samples = new Float32Array(0);
		this.sampleHead = 0;
		this.sampleCount = 0;
		this.bufferStart = this.totalSamples;
	}

	/** 已可读的绝对帧号上限（不含）。 */
	numFramesReady(): number {
		return this.computedFrames;
	}

	/** 读取 [start, start+count) 帧（count×80 连续 float32 副本）。 */
	getFrames(start: number, count: number): Float32Array {
		if (start < this.firstStoredFrame || start + count > this.computedFrames) {
			throw new Error(
				`VoxNexus fbank：请求帧 [${start}, ${start + count}) 不可用（已保留 [${this.firstStoredFrame}, ${this.computedFrames})）`,
			);
		}
		const offset = (start - this.firstStoredFrame) * VOXNEXUS_FEATURE_DIM;
		return this.features.slice(offset, offset + count * VOXNEXUS_FEATURE_DIM);
	}

	/** 释放 frameIndex 之前的特征帧（流式窗口前进后调用）。 */
	discardBefore(frameIndex: number): void {
		if (frameIndex <= this.firstStoredFrame) return;
		const drop = Math.min(frameIndex - this.firstStoredFrame, this.storedFrames);
		if (drop <= 0) return;
		const remaining = this.storedFrames - drop;
		this.features.copyWithin(
			0,
			drop * VOXNEXUS_FEATURE_DIM,
			this.storedFrames * VOXNEXUS_FEATURE_DIM,
		);
		this.storedFrames = remaining;
		this.firstStoredFrame += drop;
	}

	/** 追加采样到滑动窗口：优先平移复用已有缓冲，容量不足才按需扩容。 */
	private appendSamples(input: Float32Array): void {
		const needed = this.sampleCount + input.length;
		if (this.sampleHead + needed > this.samples.length) {
			if (needed <= this.samples.length) {
				this.samples.copyWithin(0, this.sampleHead, this.sampleHead + this.sampleCount);
				this.sampleHead = 0;
			} else {
				const next = new Float32Array(Math.max(needed, this.samples.length * 2, 1600));
				next.set(this.samples.subarray(this.sampleHead, this.sampleHead + this.sampleCount));
				this.samples = next;
				this.sampleHead = 0;
			}
		}
		this.samples.set(input, this.sampleHead + this.sampleCount);
		this.sampleCount += input.length;
	}

	private readSample(rawIndex: number): number {
		const total = this.totalSamples;
		if (total <= 0) return 0;
		const index = rawIndex >= 0 && rawIndex < total ? rawIndex : reflectIndex(rawIndex, total);
		const offset = index - this.bufferStart;
		if (offset < 0 || offset >= this.sampleCount) {
			throw new Error(
				`VoxNexus fbank：采样 ${rawIndex} 超出保留缓冲（${this.bufferStart}..${total}）`,
			);
		}
		return this.samples[this.sampleHead + offset];
	}

	/** 丢弃下一未计算帧起点之前的采样（对应 knf 的 FirstSampleOfFrame 释放策略）。 */
	private compactSamples(): void {
		const keepFrom = Math.max(0, this.computedFrames * VOXNEXUS_FRAME_SHIFT + FRAME_START_OFFSET);
		if (keepFrom <= this.bufferStart) return;
		const drop = Math.min(keepFrom - this.bufferStart, this.sampleCount);
		if (drop <= 0) return;
		this.sampleHead += drop;
		this.sampleCount -= drop;
		this.bufferStart += drop;
	}

	private computeUntil(targetFrames: number): void {
		if (targetFrames <= this.computedFrames) return;
		const count = targetFrames - this.computedFrames;
		const baseOffset = this.reserveStoredFrames(count);
		for (let n = 0; n < count; n++) {
			const frameIndex = this.computedFrames + n;
			const start = frameIndex * VOXNEXUS_FRAME_SHIFT + FRAME_START_OFFSET;
			for (let i = 0; i < VOXNEXUS_FRAME_LENGTH; i++) {
				this.frameScratch[i] = this.readSample(start + i);
			}
			this.fbank.computeFrame(
				this.frameScratch,
				this.features,
				baseOffset + n * VOXNEXUS_FEATURE_DIM,
				1,
			);
		}
		this.computedFrames = targetFrames;
		this.storedFrames += count;
	}

	private reserveStoredFrames(extra: number): number {
		const needed = (this.storedFrames + extra) * VOXNEXUS_FEATURE_DIM;
		if (this.features.length < needed) {
			const next = new Float32Array(needed);
			next.set(this.features.subarray(0, this.storedFrames * VOXNEXUS_FEATURE_DIM));
			this.features = next;
		}
		return this.storedFrames * VOXNEXUS_FEATURE_DIM;
	}
}

/** 整段离线特征（VAD 段复核）：flush=true，左右越界按镜像反射。 */
export function extractVoxNexusOfflineFeatures(samples: Float32Array): FbankFrames {
	const frames = voxNexusNumFrames(samples.length, true);
	if (frames === 0) return { feats: new Float32Array(0), frames: 0 };
	const fbank = createVoxNexusFbank();
	const frameScratch = new Float32Array(VOXNEXUS_FRAME_LENGTH);
	const feats = new Float32Array(frames * VOXNEXUS_FEATURE_DIM);
	const total = samples.length;
	for (let frame = 0; frame < frames; frame++) {
		const start = frame * VOXNEXUS_FRAME_SHIFT + FRAME_START_OFFSET;
		for (let i = 0; i < VOXNEXUS_FRAME_LENGTH; i++) {
			const index = reflectIndex(start + i, total);
			frameScratch[i] = samples[index];
		}
		fbank.computeFrame(frameScratch, feats, frame * VOXNEXUS_FEATURE_DIM, 1);
	}
	return { feats, frames };
}
