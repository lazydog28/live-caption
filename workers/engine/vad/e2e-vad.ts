// E2EVadModel 状态机移植（对齐 funasr_onnx e2e_vad.py）。
// 采用 online=false 语义：仅当段起点与终点都确认后才输出完整段；isFinal 时连同未闭合尾段一并输出。
// 只依赖帧计数与 decibel 缓冲区推导边界，不持久化逐样本音频。

export type VadFrameState = "invalid" | "speech" | "sil";

type AudioChangeState = "speech2speech" | "speech2sil" | "sil2sil" | "sil2speech" | "invalid";

type VadStateMachine = "start-not-detected" | "in-speech" | "end-detected";

/** config.yaml 中 model_conf 的字段集合。 */
export interface VadOptions {
	sampleRate: number;
	detectMode: number;
	maxEndSilenceTime: number;
	maxStartSilenceTime: number;
	doStartPointDetection: boolean;
	doEndPointDetection: boolean;
	windowSizeMs: number;
	silToSpeechTimeThres: number;
	speechToSilTimeThres: number;
	speech2NoiseRatio: number;
	doExtend: number;
	lookbackTimeStartPoint: number;
	lookaheadTimeEndPoint: number;
	maxSingleSegmentTime: number;
	snrThres: number;
	noiseFrameNumUsedForSnr: number;
	decibelThres: number;
	speechNoiseThres: number;
	fePriorThres: number;
	silencePdfNum: number;
	silPdfIds: number[];
	speechNoiseThreshLow: number;
	speechNoiseThreshHigh: number;
	outputFrameProbs: boolean;
	frameInMs: number;
	frameLengthMs: number;
}

export interface VadSegment {
	startMs: number;
	endMs: number;
}

interface SpeechBuf {
	startMs: number;
	endMs: number;
	containStart: boolean;
	containEnd: boolean;
}

/** 滑窗投票决定 sil ↔ speech 翻转。 */
class WindowDetector {
	private readonly winSizeFrame: number;
	private winSum = 0;
	private winState: number[];
	private curWinPos = 0;
	private preFrameState: VadFrameState = "sil";
	private readonly silToSpeechFrmcntThres: number;
	private readonly speechToSilFrmcntThres: number;

	constructor(
		windowSizeMs: number,
		silToSpeechTime: number,
		speechToSilTime: number,
		frameSizeMs: number,
	) {
		this.winSizeFrame = Math.trunc(windowSizeMs / frameSizeMs);
		this.winState = Array.from({ length: this.winSizeFrame }, () => 0);
		this.silToSpeechFrmcntThres = Math.trunc(silToSpeechTime / frameSizeMs);
		this.speechToSilFrmcntThres = Math.trunc(speechToSilTime / frameSizeMs);
	}

	reset(): void {
		this.curWinPos = 0;
		this.winSum = 0;
		this.winState = Array.from({ length: this.winSizeFrame }, () => 0);
		this.preFrameState = "sil";
	}

	getWinSize(): number {
		return this.winSizeFrame;
	}

	detectOneFrame(frameState: VadFrameState): AudioChangeState {
		let cur = 0;
		if (frameState === "speech") cur = 1;
		else if (frameState === "sil") cur = 0;
		else return "invalid";
		this.winSum -= this.winState[this.curWinPos];
		this.winSum += cur;
		this.winState[this.curWinPos] = cur;
		this.curWinPos = (this.curWinPos + 1) % this.winSizeFrame;

		if (this.preFrameState === "sil" && this.winSum >= this.silToSpeechFrmcntThres) {
			this.preFrameState = "speech";
			return "sil2speech";
		}
		if (this.preFrameState === "speech" && this.winSum <= this.speechToSilFrmcntThres) {
			this.preFrameState = "sil";
			return "speech2sil";
		}
		if (this.preFrameState === "sil") return "sil2sil";
		if (this.preFrameState === "speech") return "speech2speech";
		return "invalid";
	}
}

export class E2EVadModel {
	readonly opts: VadOptions;
	private readonly windowsDetector: WindowDetector;

	private dataBufStartFrame = 0;
	private frmCnt = 0;
	private latestConfirmedSpeechFrame = 0;
	private lastestConfirmedSilenceFrame = -1;
	private continousSilenceFrameCount = 0;
	private vadStateMachine: VadStateMachine = "start-not-detected";
	private confirmedStartFrame = -1;
	private confirmedEndFrame = -1;
	private numberEndTimeDetected = 0;
	private noiseAverageDecibel = -100.0;

	private outputDataBuf: SpeechBuf[] = [];
	private outputDataBufOffset = 0;
	private maxEndSilFrameCntThresh: number;
	private scores: Float32Array | null = null;
	private scoreFrames = 0;
	private scoreDim = 1;
	private idxPreChunk = 0;
	private decibel: number[] = [];
	/** 保留的 decibel 回看窗口（帧）：10ms/帧 → 1000 帧 = 10s，足够覆盖状态机回看。 */
	private static readonly DECIBEL_LOOKBACK_FRAMES = 1000;
	/** decibel[0] 对应的绝对帧号（裁剪旧帧后偏移）。 */
	private decibelBase = 0;
	private dataBufSize = 0;
	private dataBufAllSize = 0;

	constructor(options: VadOptions) {
		this.opts = options;
		this.windowsDetector = new WindowDetector(
			options.windowSizeMs,
			options.silToSpeechTimeThres,
			options.speechToSilTimeThres,
			options.frameInMs,
		);
		this.maxEndSilFrameCntThresh = options.maxEndSilenceTime - options.speechToSilTimeThres;
		this.resetDetection();
	}

	/** 段结束后的软重置：回到寻找起点。 */
	resetDetection(): void {
		this.continousSilenceFrameCount = 0;
		this.latestConfirmedSpeechFrame = 0;
		this.lastestConfirmedSilenceFrame = -1;
		this.confirmedStartFrame = -1;
		this.confirmedEndFrame = -1;
		this.vadStateMachine = "start-not-detected";
		this.windowsDetector.reset();
	}

	/** 当前未闭合语音段的起点（ms）；没有进行中的段时返回 null。 */
	openSegmentStartMs(): number | null {
		if (this.vadStateMachine !== "in-speech" || this.confirmedStartFrame < 0) return null;
		return this.confirmedStartFrame * this.opts.frameInMs;
	}

	/** 会话级重置（is_final / 新会话）：清空全部内部状态。 */
	allResetDetection(): void {
		this.dataBufStartFrame = 0;
		this.frmCnt = 0;
		this.latestConfirmedSpeechFrame = 0;
		this.lastestConfirmedSilenceFrame = -1;
		this.continousSilenceFrameCount = 0;
		this.vadStateMachine = "start-not-detected";
		this.confirmedStartFrame = -1;
		this.confirmedEndFrame = -1;
		this.numberEndTimeDetected = 0;
		this.noiseAverageDecibel = -100.0;
		this.outputDataBuf = [];
		this.outputDataBufOffset = 0;
		this.maxEndSilFrameCntThresh = this.opts.maxEndSilenceTime - this.opts.speechToSilTimeThres;
		this.scores = null;
		this.scoreFrames = 0;
		this.idxPreChunk = 0;
		this.decibel = [];
		this.decibelBase = 0;
		this.dataBufSize = 0;
		this.dataBufAllSize = 0;
		this.resetDetection();
	}

	/**
	 * 处理一个 chunk：scores 为图内已 softmax 的帧类别概率（帧×类别），
	 * waveforms 为该 chunk 对应 LFR 帧的原始波形，用于 decibel 帧数。
	 */
	process(
		scores: Float32Array,
		scoreFrames: number,
		scoreDim: number,
		waveforms: Float32Array,
		isFinal: boolean,
		maxEndSil: number,
	): VadSegment[] {
		this.maxEndSilFrameCntThresh = maxEndSil - this.opts.speechToSilTimeThres;
		this.computeDecibel(waveforms);
		this.computeScores(scores, scoreFrames, scoreDim);
		if (!isFinal) this.detectCommonFrames();
		else this.detectLastFrames();

		const segments: VadSegment[] = [];
		for (let i = this.outputDataBufOffset; i < this.outputDataBuf.length; i++) {
			const buf = this.outputDataBuf[i];
			if (!isFinal && (!buf.containStart || !buf.containEnd)) continue;
			segments.push({ startMs: buf.startMs, endMs: buf.endMs });
			this.outputDataBufOffset += 1;
		}
		if (isFinal) this.allResetDetection();
		return segments;
	}

	private computeDecibel(waveforms: Float32Array): void {
		const frameSampleLength = Math.trunc((this.opts.frameLengthMs * this.opts.sampleRate) / 1000);
		const frameShiftLength = Math.trunc((this.opts.frameInMs * this.opts.sampleRate) / 1000);
		if (this.dataBufAllSize === 0) {
			this.dataBufAllSize = waveforms.length;
			this.dataBufSize = this.dataBufAllSize;
		} else {
			this.dataBufAllSize += waveforms.length;
		}
		// 仅保留最近回看窗口的 decibel，长时间录音不无限增长。
		const keepFrom = Math.max(0, this.frmCnt - E2EVadModel.DECIBEL_LOOKBACK_FRAMES);
		if (keepFrom > this.decibelBase) {
			this.decibel = this.decibel.slice(keepFrom - this.decibelBase);
			this.decibelBase = keepFrom;
		}
		for (
			let offset = 0;
			offset < waveforms.length - frameSampleLength + 1;
			offset += frameShiftLength
		) {
			let energy = 0;
			for (let i = 0; i < frameSampleLength; i++) {
				const value = waveforms[offset + i];
				energy += value * value;
			}
			this.decibel.push(10 * Math.log10(energy + 1e-6));
		}
	}

	private computeScores(scores: Float32Array, frames: number, dim: number): void {
		if (frames <= 0) return;
		this.scoreFrames = frames;
		this.scoreDim = dim;
		this.frmCnt += frames;
		this.scores = scores;
	}

	private popDataBufTillFrame(frameIdx: number): void {
		const shift = Math.trunc((this.opts.frameInMs * this.opts.sampleRate) / 1000);
		while (this.dataBufStartFrame < frameIdx) {
			if (this.dataBufSize >= shift) {
				this.dataBufStartFrame += 1;
				this.dataBufSize = this.dataBufAllSize - this.dataBufStartFrame * shift;
			} else {
				break;
			}
		}
	}

	private popDataToOutputBuf(
		startFrm: number,
		frmCnt: number,
		firstFrmIsStartPoint: boolean,
		lastFrmIsEndPoint: boolean,
		endPointIsSentEnd: boolean,
	): void {
		this.popDataBufTillFrame(startFrm);
		const frameSamples = Math.trunc((this.opts.sampleRate * this.opts.frameInMs) / 1000);
		let expectedSampleNumber = frmCnt * frameSamples;
		if (lastFrmIsEndPoint) {
			const extra = Math.max(
				0,
				Math.trunc(
					(this.opts.frameLengthMs * this.opts.sampleRate) / 1000 -
						(this.opts.sampleRate * this.opts.frameInMs) / 1000,
				),
			);
			expectedSampleNumber += extra;
		}
		if (endPointIsSentEnd) {
			expectedSampleNumber = Math.max(expectedSampleNumber, this.dataBufSize);
		}
		if (this.dataBufSize < expectedSampleNumber) {
			expectedSampleNumber = Math.max(0, this.dataBufSize);
		}

		if (this.outputDataBuf.length === 0 || firstFrmIsStartPoint) {
			this.outputDataBuf.push({
				startMs: startFrm * this.opts.frameInMs,
				endMs: startFrm * this.opts.frameInMs,
				containStart: false,
				containEnd: false,
			});
		}
		const curSeg = this.outputDataBuf[this.outputDataBuf.length - 1];
		this.dataBufStartFrame += frmCnt;
		curSeg.endMs = (startFrm + frmCnt) * this.opts.frameInMs;
		if (firstFrmIsStartPoint) curSeg.containStart = true;
		if (lastFrmIsEndPoint) curSeg.containEnd = true;
	}

	private onSilenceDetected(validFrame: number): void {
		this.lastestConfirmedSilenceFrame = validFrame;
		if (this.vadStateMachine === "start-not-detected") this.popDataBufTillFrame(validFrame);
	}

	private onVoiceDetected(validFrame: number): void {
		this.latestConfirmedSpeechFrame = validFrame;
		this.popDataToOutputBuf(validFrame, 1, false, false, false);
	}

	private onVoiceStart(startFrame: number, fakeResult = false): void {
		if (this.confirmedStartFrame !== -1) {
			// 与上游一致：状态未正确重置时保持宽容，沿用旧起点。
		} else {
			this.confirmedStartFrame = startFrame;
		}
		if (!fakeResult && this.vadStateMachine === "start-not-detected") {
			this.popDataToOutputBuf(this.confirmedStartFrame, 1, true, false, false);
		}
	}

	private onVoiceEnd(endFrame: number, fakeResult: boolean, isLastFrame: boolean): void {
		for (let t = this.latestConfirmedSpeechFrame + 1; t < endFrame; t++) {
			this.onVoiceDetected(t);
		}
		if (this.confirmedEndFrame !== -1) {
			// 与上游一致：状态未正确重置时保持宽容。
		} else {
			this.confirmedEndFrame = endFrame;
		}
		if (!fakeResult) {
			this.popDataToOutputBuf(this.confirmedEndFrame, 1, false, true, isLastFrame);
		}
		this.numberEndTimeDetected += 1;
	}

	private maybeOnVoiceEndIfLastFrame(isFinalFrame: boolean, curFrmIdx: number): void {
		if (isFinalFrame) {
			this.onVoiceEnd(curFrmIdx, false, true);
			this.vadStateMachine = "end-detected";
		}
	}

	private latencyFrmNumAtStartPoint(): number {
		let latency = this.windowsDetector.getWinSize();
		if (this.opts.doExtend) {
			latency += Math.trunc(this.opts.lookbackTimeStartPoint / this.opts.frameInMs);
		}
		return latency;
	}

	private getFrameState(t: number): VadFrameState {
		const decibelIndex = t - this.decibelBase;
		if (decibelIndex < 0 || decibelIndex >= this.decibel.length) return "sil";
		const curDecibel = this.decibel[decibelIndex];
		const curSnr = curDecibel - this.noiseAverageDecibel;
		if (curDecibel < this.opts.decibelThres) {
			this.detectOneFrame("sil", t, false);
			return "sil";
		}
		const scores = this.scores;
		if (!scores || this.scoreFrames === 0) return "sil";

		let silScore = 0;
		for (const id of this.opts.silPdfIds) {
			const frame = t - this.idxPreChunk;
			if (frame < 0 || frame >= this.scoreFrames || id >= this.scoreDim) {
				return "sil";
			}
			silScore += scores[frame * this.scoreDim + id];
		}
		const noiseProb = Math.log(silScore) * this.opts.speech2NoiseRatio;
		const speechSum = 1.0 - silScore;
		const speechProb = Math.log(speechSum);

		if (
			Math.exp(speechProb) >= Math.exp(noiseProb) + this.opts.speechNoiseThres &&
			curSnr >= this.opts.snrThres &&
			curDecibel >= this.opts.decibelThres
		) {
			return "speech";
		}
		if (this.noiseAverageDecibel < -99.9) {
			this.noiseAverageDecibel = curDecibel;
		} else {
			this.noiseAverageDecibel =
				(curDecibel + this.noiseAverageDecibel * (this.opts.noiseFrameNumUsedForSnr - 1)) /
				this.opts.noiseFrameNumUsedForSnr;
		}
		return "sil";
	}

	private detectCommonFrames(): void {
		if (this.vadStateMachine === "end-detected") return;
		for (let i = this.scoreFrames - 1; i >= 0; i--) {
			const idx = this.frmCnt - 1 - i;
			this.detectOneFrame(this.getFrameState(idx), idx, false);
		}
		this.idxPreChunk += this.scoreFrames;
	}

	private detectLastFrames(): void {
		if (this.vadStateMachine === "end-detected") return;
		for (let i = this.scoreFrames - 1; i >= 0; i--) {
			const idx = this.frmCnt - 1 - i;
			const frameState = this.getFrameState(idx);
			if (i !== 0) this.detectOneFrame(frameState, idx, false);
			else this.detectOneFrame(frameState, this.frmCnt - 1, true);
		}
	}

	/** in-speech 状态下对当前帧的公共推进逻辑。 */
	private advanceInSpeech(curFrmIdx: number, isFinalFrame: boolean): void {
		const frmShiftInMs = this.opts.frameInMs;
		if (curFrmIdx - this.confirmedStartFrame + 1 > this.opts.maxSingleSegmentTime / frmShiftInMs) {
			this.onVoiceEnd(curFrmIdx, false, false);
			this.vadStateMachine = "end-detected";
		} else if (!isFinalFrame) {
			this.onVoiceDetected(curFrmIdx);
		} else {
			this.maybeOnVoiceEndIfLastFrame(isFinalFrame, curFrmIdx);
		}
	}

	private detectOneFrame(
		curFrmState: VadFrameState,
		curFrmIdx: number,
		isFinalFrame: boolean,
	): void {
		let tmpState: VadFrameState = "invalid";
		if (curFrmState === "speech") {
			tmpState = Math.abs(1.0) > this.opts.fePriorThres ? "speech" : "sil";
		} else if (curFrmState === "sil") {
			tmpState = "sil";
		}
		const stateChange = this.windowsDetector.detectOneFrame(tmpState);
		const frmShiftInMs = this.opts.frameInMs;

		if (stateChange === "sil2speech") {
			this.continousSilenceFrameCount = 0;
			if (this.vadStateMachine === "start-not-detected") {
				const startFrame = Math.max(
					this.dataBufStartFrame,
					curFrmIdx - this.latencyFrmNumAtStartPoint(),
				);
				this.onVoiceStart(startFrame);
				this.vadStateMachine = "in-speech";
				for (let t = startFrame + 1; t <= curFrmIdx; t++) this.onVoiceDetected(t);
			} else if (this.vadStateMachine === "in-speech") {
				for (let t = this.latestConfirmedSpeechFrame + 1; t < curFrmIdx; t++) {
					this.onVoiceDetected(t);
				}
				this.advanceInSpeech(curFrmIdx, isFinalFrame);
			}
		} else if (stateChange === "speech2sil") {
			this.continousSilenceFrameCount = 0;
			if (this.vadStateMachine === "in-speech") {
				this.advanceInSpeech(curFrmIdx, isFinalFrame);
			}
		} else if (stateChange === "speech2speech") {
			this.continousSilenceFrameCount = 0;
			if (this.vadStateMachine === "in-speech") {
				this.advanceInSpeech(curFrmIdx, isFinalFrame);
			}
		} else if (stateChange === "sil2sil") {
			this.continousSilenceFrameCount += 1;
			if (this.vadStateMachine === "start-not-detected") {
				const singleUtterance = this.opts.detectMode === 0;
				if (
					(singleUtterance &&
						this.continousSilenceFrameCount * frmShiftInMs > this.opts.maxStartSilenceTime) ||
					(isFinalFrame && this.numberEndTimeDetected === 0)
				) {
					for (let t = this.lastestConfirmedSilenceFrame + 1; t < curFrmIdx; t++) {
						this.onSilenceDetected(t);
					}
					this.onVoiceStart(0, true);
					this.onVoiceEnd(0, true, false);
					this.vadStateMachine = "end-detected";
				} else if (curFrmIdx >= this.latencyFrmNumAtStartPoint()) {
					this.onSilenceDetected(curFrmIdx - this.latencyFrmNumAtStartPoint());
				}
			} else if (this.vadStateMachine === "in-speech") {
				if (this.continousSilenceFrameCount * frmShiftInMs >= this.maxEndSilFrameCntThresh) {
					let lookbackFrame = Math.trunc(this.maxEndSilFrameCntThresh / frmShiftInMs);
					if (this.opts.doExtend) {
						lookbackFrame -= Math.trunc(this.opts.lookaheadTimeEndPoint / frmShiftInMs);
						lookbackFrame -= 1;
						lookbackFrame = Math.max(0, lookbackFrame);
					}
					this.onVoiceEnd(curFrmIdx - lookbackFrame, false, false);
					this.vadStateMachine = "end-detected";
				} else if (
					curFrmIdx - this.confirmedStartFrame + 1 >
					this.opts.maxSingleSegmentTime / frmShiftInMs
				) {
					this.onVoiceEnd(curFrmIdx, false, false);
					this.vadStateMachine = "end-detected";
				} else if (this.opts.doExtend && !isFinalFrame) {
					if (
						this.continousSilenceFrameCount <=
						Math.trunc(this.opts.lookaheadTimeEndPoint / frmShiftInMs)
					) {
						this.onVoiceDetected(curFrmIdx);
					}
				} else {
					this.maybeOnVoiceEndIfLastFrame(isFinalFrame, curFrmIdx);
				}
			}
		}

		if (this.vadStateMachine === "end-detected" && this.opts.detectMode === 1) {
			this.resetDetection();
		}
	}
}
