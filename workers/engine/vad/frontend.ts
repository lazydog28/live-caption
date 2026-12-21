// VAD 专用在线前端：在流式前端基础上追踪 reserve_waveforms / waveforms，
// 让 E2EVadModel 能拿到与 LFR 帧对齐的原始波形（未 ×32768）计算 decibel。
import { concatFrames } from "../frontend/arrays.ts";
import { applyCmvn, type CmvnStats } from "../frontend/cmvn.ts";
import { computeFrameNum, Fbank } from "../frontend/fbank.ts";
import { applyLfr } from "../frontend/wav-frontend.ts";

export interface VadFrontendConfig {
	fs: number;
	nMels: number;
	frameLengthMs: number;
	frameShiftMs: number;
	lfrM: number;
	lfrN: number;
	dither: number;
}

export interface VadExtractResult {
	/** frames×dim（dim = nMels×lfrM），已过 CMVN。 */
	feats: Float32Array;
	frames: number;
	/** 与本次产出 LFR 帧对齐的原始波形（未 ×32768），用于 decibel 计算。 */
	waveforms: Float32Array;
}

export class WavFrontendVad {
	private readonly fbank: Fbank;
	private readonly cmvn: CmvnStats;
	private readonly featDim: number;
	private readonly frameLength: number;
	private readonly frameShift: number;
	private readonly lfrM: number;
	private readonly lfrN: number;

	private inputCache = new Float32Array(0);
	private spliceCache: Float32Array | null = null;
	private spliceFrames = 0;
	private reserveWaveforms: Float32Array | null = null;

	constructor(config: VadFrontendConfig, cmvn: CmvnStats) {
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

	/** 在线提取一块波形；帧数与 LFR 对齐，同时输出对应原始波形。 */
	extract(samples: Float32Array, isFinal: boolean): VadExtractResult {
		// 无残余样本时直接读入参（只读；返回的 waveforms 由调用方同步消费，不跨帧持有）。
		const input = this.inputCache.length === 0 ? samples : concatFrames(this.inputCache, samples);
		const frameNum = computeFrameNum(input.length, this.frameLength, this.frameShift);
		this.inputCache = input.slice(frameNum * this.frameShift);

		let outFeats: Float32Array = new Float32Array(0);
		let outFrames = 0;
		let outWaveforms: Float32Array = new Float32Array(0);

		if (frameNum > 0) {
			const needed = (frameNum - 1) * this.frameShift + this.frameLength;
			const rawWave = input.subarray(0, needed);
			const feats = this.fbank.compute(rawWave, 32768);

			const waveforms =
				this.reserveWaveforms === null ? rawWave : concatFrames(this.reserveWaveforms, rawWave);

			if (this.spliceCache === null) {
				const left = (this.lfrM - 1) >> 1;
				this.spliceCache = new Float32Array(left * this.featDim);
				for (let i = 0; i < left; i++) {
					this.spliceCache.set(feats.subarray(0, this.featDim), i * this.featDim);
				}
				this.spliceFrames = left;
			}

			const total = this.spliceFrames + frameNum;
			if (total >= this.lfrM) {
				const all = concatFrames(this.spliceCache, feats);
				const frameFromWaveforms =
					Math.trunc((waveforms.length - this.frameLength) / this.frameShift) + 1;
				const minusFrame = this.reserveWaveforms === null ? (this.lfrM - 1) >> 1 : 0;
				const lfr = applyLfr(all, total, this.lfrM, this.lfrN, isFinal);
				this.spliceCache = lfr.cache;
				this.spliceFrames = lfr.cache.length / this.featDim;
				applyCmvn(lfr.feats, lfr.frames, this.cmvn);

				const reserveFrameIdx = lfr.spliceIdx - minusFrame;
				const sampleLength = (frameFromWaveforms - 1) * this.frameShift + this.frameLength;
				this.reserveWaveforms = waveforms.slice(
					reserveFrameIdx * this.frameShift,
					frameFromWaveforms * this.frameShift,
				);
				// E2EVadModel 同步读取 waveforms，不保留引用，可免拷贝。
				outWaveforms = waveforms.subarray(0, Math.max(0, sampleLength));
				outFeats = lfr.feats;
				outFrames = lfr.frames;
			} else {
				// 尚不足一组 LFR：保留波形与拼接缓存，本块无输出。
				const end = Math.max(0, waveforms.length - (this.frameLength - this.frameShift));
				this.reserveWaveforms = waveforms.slice(0, end);
				this.spliceCache = concatFrames(this.spliceCache, feats);
				this.spliceFrames = total;
			}
		} else if (isFinal && this.spliceCache !== null && this.spliceFrames > 0) {
			outWaveforms = this.reserveWaveforms ?? new Float32Array(0);
			const lfr = applyLfr(this.spliceCache, this.spliceFrames, this.lfrM, this.lfrN, true);
			applyCmvn(lfr.feats, lfr.frames, this.cmvn);
			outFeats = lfr.feats;
			outFrames = lfr.frames;
		}

		if (isFinal) this.reset();
		return { feats: outFeats, frames: outFrames, waveforms: outWaveforms };
	}

	reset(): void {
		this.inputCache = new Float32Array(0);
		this.spliceCache = null;
		this.spliceFrames = 0;
		this.reserveWaveforms = null;
	}
}
