// WavFrontendOnline 移植：三段式缓存 inputCache（残余样本，只产出整帧）→ fbank →
// spliceCache（LFR 余量）。输入 [-1,1] float32，内部 ×32768 后喂 fbank 对齐上游量纲。
// final flush 条件取 torch 版语义：final 时有帧即补帧产出，避免总帧数 <m 时丢尾。

import { concatFrames } from "./arrays.ts";
import { applyCmvn, type CmvnStats } from "./cmvn.ts";
import type { FrontendConfig } from "./config.ts";
import { computeFrameNum, Fbank } from "./fbank.ts";

export interface ExtractResult {
	/** frames×dim 行主序（dim = n_mels×lfr_m），已过 CMVN；0 帧时为空数组。 */
	feats: Float32Array;
	frames: number;
}

const EMPTY: ExtractResult = { feats: new Float32Array(0), frames: 0 };

interface LfrResult {
	feats: Float32Array;
	frames: number;
	/** 留给下一块的余量（inputs[spliceIdx:]）。 */
	cache: Float32Array;
	/** 上游 apply_lfr 返回的 splice_idx（已乘 n 并钳制）。 */
	spliceIdx: number;
}

/**
 * online LFR（m=7, n=6）：T_lfr = ceil((T-3)/6)；第 i 组不足 m 帧时
 * final → 末帧填充，非 final → spliceIdx=i 截断；spliceIdx = min(T-1, spliceIdx*n)。
 * inputs 为 T×featDim 行主序（已拼接 splice cache）。
 */
export function applyLfr(
	inputs: Float32Array,
	totalFrames: number,
	lfrM: number,
	lfrN: number,
	isFinal: boolean,
): LfrResult {
	if (totalFrames === 0) {
		return { feats: new Float32Array(0), frames: 0, cache: new Float32Array(0), spliceIdx: 0 };
	}
	const featDim = inputs.length / totalFrames;
	const outDim = lfrM * featDim;
	const leftContext = (lfrM - 1) >> 1;
	const tLfr = Math.ceil((totalFrames - leftContext) / lfrN);
	let spliceIdx = tLfr;
	let produced = 0;
	const out = new Float32Array(Math.max(tLfr, 0) * outDim);
	for (let i = 0; i < tLfr; i++) {
		const start = i * lfrN;
		const available = totalFrames - start;
		const base = produced * outDim;
		if (available >= lfrM) {
			out.set(inputs.subarray(start * featDim, (start + lfrM) * featDim), base);
			produced++;
		} else if (isFinal) {
			out.set(inputs.subarray(start * featDim, totalFrames * featDim), base);
			const lastRow = inputs.subarray((totalFrames - 1) * featDim, totalFrames * featDim);
			for (let p = available; p < lfrM; p++) out.set(lastRow, base + p * featDim);
			produced++;
		} else {
			spliceIdx = i;
			break;
		}
	}
	spliceIdx = Math.min(totalFrames - 1, spliceIdx * lfrN);
	const cache = inputs.slice(Math.max(spliceIdx, 0) * featDim);
	return {
		feats: produced * outDim === out.length ? out : out.slice(0, produced * outDim),
		frames: produced,
		cache,
		spliceIdx,
	};
}

export class WavFrontendOnline {
	private readonly fbank: Fbank;
	private readonly cmvn: CmvnStats;
	/** fbank 帧维度（n_mels）：splice cache 存 LFR 之前的帧。 */
	private readonly featDim: number;
	private readonly frameLength: number;
	private readonly frameShift: number;
	private readonly lfrM: number;
	private readonly lfrN: number;
	/** 残余样本（不足一帧的部分）。 */
	private inputCache = new Float32Array(0);
	/** LFR 余量（帧×featDim）；null = 尚未用首帧初始化。 */
	private spliceCache: Float32Array | null = null;
	private spliceFrames = 0;

	constructor(config: FrontendConfig, cmvn: CmvnStats) {
		this.frameLength = Math.round((config.frameLengthMs * config.fs) / 1000);
		this.frameShift = Math.round((config.frameShiftMs * config.fs) / 1000);
		this.featDim = config.nMels;
		this.lfrM = config.lfrM;
		this.lfrN = config.lfrN;
		this.cmvn = cmvn;
		this.fbank = new Fbank({
			sampleRate: config.fs,
			frameLength: this.frameLength,
			frameShift: this.frameShift,
			numMels: config.nMels,
			dither: config.dither,
		});
	}

	/** 对应上游 extract_fbank(input, input_lengths, is_final)，batch 恒 1。 */
	extract(samples: Float32Array, isFinal: boolean): ExtractResult {
		// 1) 拼接残余样本，只产出整帧；余量回 inputCache。
		const input = new Float32Array(this.inputCache.length + samples.length);
		input.set(this.inputCache);
		input.set(samples, this.inputCache.length);
		const frameNum = computeFrameNum(input.length, this.frameLength, this.frameShift);
		const consumed = frameNum * this.frameShift;
		this.inputCache = input.slice(consumed);

		let result: ExtractResult = EMPTY;
		if (frameNum > 0) {
			// 2) fbank 只喂整帧所需样本，gain=32768 还原 int16 量纲。
			const needed = (frameNum - 1) * this.frameShift + this.frameLength;
			const feats = this.fbank.compute(input.subarray(0, needed), 32768);

			// m=n=1 时跳过 LFR（无 splice cache），CMVN 直接作用于 fbank 帧。
			if (this.lfrM === 1 && this.lfrN === 1) {
				applyCmvn(feats, frameNum, this.cmvn);
				result = { feats, frames: frameNum };
			} else {
				// 首次：用首帧复制 (m-1)/2 份初始化 splice cache。
				if (this.spliceCache === null) {
					const left = (this.lfrM - 1) >> 1;
					this.spliceCache = new Float32Array(left * this.featDim);
					for (let i = 0; i < left; i++) {
						this.spliceCache.set(feats.subarray(0, this.featDim), i * this.featDim);
					}
					this.spliceFrames = left;
				}
				const total = this.spliceFrames + frameNum;
				if (isFinal || total >= this.lfrM) {
					const lfr = applyLfr(
						concatFrames(this.spliceCache, feats),
						total,
						this.lfrM,
						this.lfrN,
						isFinal,
					);
					this.spliceCache = lfr.cache;
					this.spliceFrames = lfr.cache.length / this.featDim;
					applyCmvn(lfr.feats, lfr.frames, this.cmvn);
					result = { feats: lfr.feats, frames: lfr.frames };
				} else {
					// 不足一组：并入 splice cache，本块无输出。
					this.spliceCache = concatFrames(this.spliceCache, feats);
					this.spliceFrames = total;
				}
			}
		} else if (isFinal && this.spliceCache !== null && this.spliceFrames > 0) {
			// 无新 fbank 帧的 final：把 splice cache 余量补帧产出。
			const lfr = applyLfr(this.spliceCache, this.spliceFrames, this.lfrM, this.lfrN, true);
			applyCmvn(lfr.feats, lfr.frames, this.cmvn);
			result = { feats: lfr.feats, frames: lfr.frames };
		}

		if (isFinal) this.reset();
		return result;
	}

	/** 清空流状态（final 后与重新开始时调用）。 */
	reset(): void {
		this.inputCache = new Float32Array(0);
		this.spliceCache = null;
		this.spliceFrames = 0;
	}
}
