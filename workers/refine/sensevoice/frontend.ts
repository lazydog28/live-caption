// SenseVoice 离线整段前端：fbank → 左补首帧 → 整段 LFR(7/6, final) → CMVN。
// ×√512 与位置编码均在模型图内完成。
import { applyCmvn, type CmvnStats } from "../../engine/frontend/cmvn.ts";
import { computeFrameNum, Fbank } from "../../engine/frontend/fbank.ts";
import { applyLfr } from "../../engine/frontend/wav-frontend.ts";
import type { SenseVoiceFrontendConfig } from "./config.ts";

export interface SenseVoiceExtractResult {
	/** frames×dim（dim = n_mels×lfr_m），已过 CMVN。 */
	feats: Float32Array;
	frames: number;
}

export class SenseVoiceFrontend {
	private readonly fbank: Fbank;
	private readonly cmvn: CmvnStats;
	private readonly featDim: number;
	private readonly frameLength: number;
	private readonly frameShift: number;
	private readonly lfrM: number;
	private readonly lfrN: number;

	constructor(config: SenseVoiceFrontendConfig, cmvn: CmvnStats) {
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

	/** 整段提取；输入 [-1,1] float32，不足一帧返回空。 */
	extract(samples: Float32Array): SenseVoiceExtractResult {
		const frameNum = computeFrameNum(samples.length, this.frameLength, this.frameShift);
		if (frameNum === 0) return { feats: new Float32Array(0), frames: 0 };

		const feats = this.fbank.compute(samples, 32768);

		if (this.lfrM === 1 && this.lfrN === 1) {
			applyCmvn(feats, frameNum, this.cmvn);
			return { feats, frames: frameNum };
		}

		// 左侧复制 (m-1)/2 份首帧，末帧不足时由 applyLfr 用最后一帧填充。
		const left = (this.lfrM - 1) >> 1;
		const padded = new Float32Array((left + frameNum) * this.featDim);
		const first = feats.subarray(0, this.featDim);
		for (let i = 0; i < left; i++) padded.set(first, i * this.featDim);
		padded.set(feats, left * this.featDim);

		const lfr = applyLfr(padded, left + frameNum, this.lfrM, this.lfrN, true);
		applyCmvn(lfr.feats, lfr.frames, this.cmvn);
		return { feats: lfr.feats, frames: lfr.frames };
	}
}
