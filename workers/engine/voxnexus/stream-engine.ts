// VoxNexus 流式引擎：在线 fbank + Zipformer2 encoder 循环状态 + 109/96 帧窗口调度 +
// modified beam search + 最优假设文本快照；EOF 补 1.5s 静音冲尾。
import { SAMPLE_RATE } from "../../audio-constants.ts";
import type { FeedTensor, InferenceSession } from "../../ort/session.ts";
import {
	VOXNEXUS_DECODE_CHUNK_LEN,
	VOXNEXUS_EOF_SILENCE_SAMPLES,
	VOXNEXUS_FRAME_MS,
	VOXNEXUS_IO,
	VOXNEXUS_SEGMENT_TAIL_MS,
	VOXNEXUS_STREAM_T,
	type StreamEncoderStateSpec,
} from "./config.ts";
import { VOXNEXUS_FEATURE_DIM, VoxNexusOnlineFbank } from "./frontend.ts";
import {
	countTailPunctuationTokens,
	decodeVoxNexusCompleteIds,
	decodeVoxNexusIds,
	decodeVoxNexusPartialIds,
} from "./text.ts";
import { VoxNexusTransducer, type TransducerConfig, type TransducerState } from "./transducer.ts";

export interface VoxNexusStreamEngineOptions {
	encoder: InferenceSession;
	decoder: InferenceSession;
	joiner: InferenceSession;
	tokens: readonly string[];
	stateSpecs: readonly StreamEncoderStateSpec[];
	transducerConfig: TransducerConfig;
}

export interface VoxNexusWindowResult {
	/** 当前未提交流式文本全文（replace 语义，可修订）。 */
	text: string;
	/** 本窗口输出覆盖的音频起点（ms）。 */
	coveredStartMs: number;
	/** 本窗口输出覆盖的音频终点（ms）。 */
	coveredEndMs: number;
	/** encoder 输入帧数（恒为 VOXNEXUS_STREAM_T）。 */
	frames: number;
	lastChunk: boolean;
	final: boolean;
	/** 该窗口 encoder + decoder/joiner 耗时（ms）。 */
	ms: number;
}

export interface VoxNexusFinalText {
	/** EOF 最终文本快照（已 flush 未完成 UTF-8）。 */
	text: string;
	/** 真实音频终点（ms，不含追加静音）。 */
	coveredEndMs: number;
}

function createZeroState(spec: StreamEncoderStateSpec): FeedTensor {
	const size = spec.dims.reduce((product, value) => product * value, 1);
	const data = spec.type === "int64" ? new BigInt64Array(size) : new Float32Array(size);
	return { type: spec.type, data, dims: spec.dims };
}

export class VoxNexusStreamEngine {
	private readonly encoder: InferenceSession;
	private readonly stateSpecs: readonly StreamEncoderStateSpec[];
	private readonly transducer: VoxNexusTransducer;
	private readonly transducerConfig: TransducerConfig;
	private readonly tokens: readonly string[];
	private readonly fbank = new VoxNexusOnlineFbank();
	private states: FeedTensor[];
	private readonly state: TransducerState;
	/** 下一个窗口的起始帧号（绝对帧号，每次前进 96）。 */
	private offset = 0;
	/** 已提交给上一段的 token 数（含初始 context_size 前缀）。 */
	private segmentBaseTokens: number;
	/** 真实 PCM 采样数（不含 EOF 追加静音）。 */
	private realSamples = 0;
	private tailAppended = false;
	private finalized = false;

	constructor(options: VoxNexusStreamEngineOptions) {
		this.encoder = options.encoder;
		this.stateSpecs = options.stateSpecs;
		this.transducerConfig = options.transducerConfig;
		this.tokens = options.tokens;
		this.transducer = new VoxNexusTransducer(
			options.decoder,
			options.joiner,
			options.transducerConfig,
		);
		this.states = options.stateSpecs.map(createZeroState);
		this.state = this.transducer.createState();
		this.segmentBaseTokens = options.transducerConfig.contextSize;
	}

	/** 接收一块真实 PCM（[-1,1] float32，16k 单声道）。 */
	accept(samples: Float32Array): void {
		this.realSamples += samples.length;
		this.fbank.accept(samples);
	}

	/** sherpa-onnx IsReady：offset + T < 可用帧数（留 1 帧余量）。 */
	hasReadyWindow(): boolean {
		return this.offset + VOXNEXUS_STREAM_T < this.fbank.numFramesReady();
	}

	/** 当前未提交流式文本快照。 */
	private snapshotText(flush: boolean): string {
		const best = this.transducer.bestHypothesis(this.state);
		if (this.segmentBaseTokens > best.ys.length) this.segmentBaseTokens = best.ys.length;
		const ids = best.ys.slice(this.segmentBaseTokens);
		return flush ? decodeVoxNexusIds(ids, this.tokens) : decodeVoxNexusPartialIds(ids, this.tokens);
	}

	private get realAudioMs(): number {
		return (this.realSamples * 1000) / SAMPLE_RATE;
	}

	/** 跑一个 109 帧窗口；无可用窗口返回 null。 */
	async decodeNextWindow(final: boolean): Promise<VoxNexusWindowResult | null> {
		if (!this.hasReadyWindow()) return null;
		const startedAt = performance.now();
		const windowStartFrame = this.offset;
		// 109 帧窗口前 96 帧为有效输出，其余 13 帧是右侧前瞻上下文。
		const windowStartMs = windowStartFrame * VOXNEXUS_FRAME_MS;
		const windowEndMs = (windowStartFrame + VOXNEXUS_DECODE_CHUNK_LEN) * VOXNEXUS_FRAME_MS;
		// EOF 补静音窗口的覆盖终点夹到真实音频，避免主线程时间戳超过实际时长。
		const coveredEndMs = final ? Math.min(windowEndMs, this.realAudioMs) : windowEndMs;
		const coveredStartMs = Math.min(windowStartMs, coveredEndMs);
		const frames = this.fbank.getFrames(windowStartFrame, VOXNEXUS_STREAM_T);

		const feeds: Record<string, FeedTensor> = {};
		for (let i = 0; i < this.stateSpecs.length; i++) {
			feeds[this.stateSpecs[i].name] = this.states[i];
		}
		feeds[VOXNEXUS_IO.streamEncoderX] = {
			type: "float32",
			data: frames,
			dims: [1, VOXNEXUS_STREAM_T, VOXNEXUS_FEATURE_DIM],
		};
		const fetches: Record<string, FeedTensor | null> = {
			[VOXNEXUS_IO.streamEncoderOut]: null,
		};
		for (const spec of this.stateSpecs) fetches[spec.outputName] = null;

		const outputs = await this.encoder.run(feeds, fetches);
		const encTensor = outputs[VOXNEXUS_IO.streamEncoderOut];
		if (!encTensor) throw new Error("VoxNexus 流式 encoder 缺少 encoder_out 输出");
		if (!(encTensor.data instanceof Float32Array)) {
			throw new Error("VoxNexus 流式 encoder_out 不是 float32 数据");
		}
		const frameCount = encTensor.dims[1];
		if (typeof frameCount !== "number" || frameCount <= 0) {
			throw new Error(`VoxNexus 流式 encoder_out 帧数异常：${JSON.stringify(encTensor.dims)}`);
		}
		if (encTensor.dims[2] !== this.transducerConfig.joinerDim) {
			throw new Error(`VoxNexus 流式 encoder_out 维度异常：${JSON.stringify(encTensor.dims)}`);
		}

		const nextStates: FeedTensor[] = [];
		for (const spec of this.stateSpecs) {
			const out = outputs[spec.outputName];
			if (!out) throw new Error(`VoxNexus 流式 encoder 缺少 ${spec.outputName} 输出`);
			if (out.type !== spec.type) {
				throw new Error(`VoxNexus 流式状态 ${spec.name} 类型漂移：${out.type} ≠ ${spec.type}`);
			}
			nextStates.push({ type: out.type, data: out.data, dims: out.dims });
		}
		this.states = nextStates;
		this.offset += VOXNEXUS_DECODE_CHUNK_LEN;
		this.fbank.discardBefore(this.offset);

		const windowSpanMs = windowEndMs - windowStartMs;
		await this.transducer.decodeFrames(
			encTensor.data,
			frameCount,
			this.state,
			(frameIndex) => windowStartMs + ((frameIndex + 1) * windowSpanMs) / frameCount,
		);

		return {
			text: this.snapshotText(false),
			coveredStartMs,
			coveredEndMs,
			frames: VOXNEXUS_STREAM_T,
			lastChunk: final,
			final,
			ms: performance.now() - startedAt,
		};
	}

	/** 当前未提交流式文本快照（未 flush）。 */
	currentText(): string {
		return this.snapshotText(false);
	}

	/**
	 * 提交段内文本并推进已提交 token 水位线：endMs 内的 token 必提交；
	 * 尾窗只接收早于下一段 VAD 起点且仅由标点/空白组成的 token，避免吞掉下一段开头。
	 */
	commitSegment(endMs: number, nextStartMs: number | null = null): string {
		const best = this.transducer.bestHypothesis(this.state);
		const tailLimitMs = endMs + VOXNEXUS_SEGMENT_TAIL_MS;
		const upperMs = nextStartMs === null ? tailLimitMs : Math.min(tailLimitMs, nextStartMs);
		let endCount = 0;
		while (endCount < best.ys.length && best.times[endCount] <= endMs) endCount++;
		let upperCount = endCount;
		while (upperCount < best.ys.length && best.times[upperCount] <= upperMs) upperCount++;
		// 最优假设可能因长度归一化被更短的假设替换：水位线不能超过当前假设长度，否则后续 token 会被永久跳过。
		const base = Math.min(this.segmentBaseTokens, best.ys.length);
		const safeEndCount = Math.max(base, Math.min(endCount, best.ys.length));
		const safeUpperCount = Math.max(safeEndCount, Math.min(upperCount, best.ys.length));
		const ids = best.ys.slice(base, safeUpperCount);
		const boundaryIndex = safeEndCount - base;
		const tailCount = countTailPunctuationTokens(ids, this.tokens, boundaryIndex);
		const decoded = decodeVoxNexusCompleteIds(ids.slice(0, boundaryIndex + tailCount), this.tokens);
		this.segmentBaseTokens = base + decoded.consumed;
		return decoded.text;
	}

	/** EOF：追加 1.5s 静音并结束 fbank（幂等）。 */
	appendTailSilence(): void {
		if (this.tailAppended) return;
		this.tailAppended = true;
		this.fbank.accept(new Float32Array(VOXNEXUS_EOF_SILENCE_SAMPLES));
		this.fbank.inputFinished();
	}

	/** 排空剩余窗口后 flush 最终文本快照（幂等）。 */
	finalizeText(): VoxNexusFinalText {
		const coveredEndMs = this.realAudioMs;
		if (this.finalized) return { text: "", coveredEndMs };
		this.finalized = true;
		return { text: this.snapshotText(true), coveredEndMs };
	}
}
