// 特征流：PCM（[-1,1] float）→ encoder 输入 speech (1,T,dim)。
// 路径：extractFbank → ×√output_size → PE(startIdx) → overlap cache（chunk_size=[5,10,5]）。
// final：T+right ≤ center → 单输入（不 pad）；T ≥ center-right+1 → 拆两次。
// 短尾快捷路径：final 块 <960 采样（60ms）且 cache 已建立 → 跳过特征提取，复用 cache 作 lastChunk 输入。
// CIF / decoder 状态不在本类；lastChunk 对应上游 cache["last_chunk"]。

import { concatFrames, tailFrames } from "./arrays.ts";
import type { CmvnStats } from "./cmvn.ts";
import type { FrontendConfig } from "./config.ts";
import { SinusoidalPositionEncoderOnline } from "./pe.ts";
import { WavFrontendOnline } from "./wav-frontend.ts";

/** 固定 [5,10,5]（单位 60ms 帧）：左 300ms + 当前 600ms + 右 300ms。 */
export const CHUNK_SIZE = [5, 10, 5] as const;
/** 短尾阈值：16 × 60 = 960 采样（60ms @16k）。 */
export const SHORT_FINAL_SAMPLES = 960;

export interface EncoderInput {
	/** frames×dim 行主序 float32，精确尺寸 buffer。 */
	feats: Float32Array;
	frames: number;
	/** CIF 补尾标记（对应上游 cache["last_chunk"]）。 */
	lastChunk: boolean;
	/** 该输入有效中心帧覆盖的音频区间（ms，相对会话开始）。 */
	coveredStartMs: number;
	coveredEndMs: number;
}

export class FeatureStream {
	private readonly frontend: WavFrontendOnline;
	private readonly pe: SinusoidalPositionEncoderOnline;
	private readonly scale: number;
	private readonly dim: number;
	private readonly left: number;
	private readonly center: number;
	private readonly right: number;
	/** LFR 帧步长（ms）：lfr_n × frame_shift。 */
	private readonly frameMs: number;
	/** 重叠帧缓存；null = 尚未由首个非空 feats 建立。 */
	private featsCache: Float32Array | null = null;
	private startIdx = 0;
	private finalized = false;

	constructor(config: FrontendConfig, cmvn: CmvnStats) {
		this.frontend = new WavFrontendOnline(config, cmvn);
		this.dim = config.dim;
		this.pe = new SinusoidalPositionEncoderOnline(this.dim);
		this.scale = Math.sqrt(config.encoderOutputSize);
		this.left = CHUNK_SIZE[0];
		this.center = CHUNK_SIZE[1];
		this.right = CHUNK_SIZE[2];
		this.frameMs = config.lfrN * config.frameShiftMs;
	}

	get isFinalized(): boolean {
		return this.finalized;
	}

	/**
	 * 处理一块 PCM（[-1,1] float32，16k 单声道），返回 0–2 个 encoder 输入。
	 * final 之后忽略后续输入（幂等）。
	 */
	push(samples: Float32Array, isFinal: boolean): EncoderInput[] {
		if (this.finalized) return [];

		const beforeFrames = this.startIdx;
		const cacheFrames =
			this.featsCache === null ? this.left + this.right : this.featsCache.length / this.dim;
		const overlapStartFrame = beforeFrames - cacheFrames;
		const coveredStartMs = Math.max(0, (overlapStartFrame + this.left) * this.frameMs);
		const coveredEndMs = Math.max(
			coveredStartMs,
			(overlapStartFrame + this.left + this.center) * this.frameMs,
		);

		const input = (feats: Float32Array, lastChunk: boolean, startMs: number): EncoderInput => ({
			feats,
			frames: feats.length / this.dim,
			lastChunk,
			coveredStartMs: startMs,
			coveredEndMs,
		});

		// 短尾快捷路径：不提取特征，复用重叠缓存让 CIF 补尾。
		if (isFinal && samples.length < SHORT_FINAL_SAMPLES && this.featsCache !== null) {
			this.frontend.reset();
			this.finalized = true;
			return [input(this.featsCache, true, coveredStartMs)];
		}

		const { feats, frames } = this.frontend.extract(samples, isFinal);
		if (isFinal) this.finalized = true;
		if (frames === 0) return [];

		// ×√N 在 PE 之前。
		for (let i = 0; i < feats.length; i++) feats[i] *= this.scale;
		this.pe.apply(feats, frames, this.startIdx);
		this.startIdx += frames;

		if (this.featsCache === null) {
			this.featsCache = new Float32Array((this.left + this.right) * this.dim);
		}
		const sum = this.left + this.center + this.right;

		if (!isFinal) {
			const overlap = concatFrames(this.featsCache, feats);
			this.featsCache = tailFrames(overlap, this.dim, this.left + this.right);
			return [input(overlap, false, coveredStartMs)];
		}

		if (frames + this.right <= this.center) {
			// 单输入：先置 lastChunk=true，overlap 不零 pad，直接送 cache+T 帧。
			const overlap = concatFrames(this.featsCache, feats);
			this.featsCache = tailFrames(overlap, this.dim, this.left);
			return [input(overlap, true, coveredStartMs)];
		}

		// 拆两次：① 前 center 帧（is_final 生效，cache 只留 left 帧）；② 后 frames-right 帧（不 pad）。
		// 第一份不足 sum 帧时零 pad 到 sum（对应上游 is_final && !last_chunk 分支）。
		const part1 = feats.slice(0, this.center * this.dim);
		const overlap1raw = concatFrames(this.featsCache, part1);
		this.featsCache = tailFrames(overlap1raw, this.dim, this.left);
		const overlap1 = new Float32Array(sum * this.dim);
		overlap1.set(overlap1raw);
		const part2 = feats.slice((this.center - this.right) * this.dim);
		const overlap2 = concatFrames(this.featsCache, part2);
		this.featsCache = tailFrames(overlap2, this.dim, this.left);
		return [input(overlap1, false, coveredStartMs), input(overlap2, true, coveredEndMs)];
	}
}
