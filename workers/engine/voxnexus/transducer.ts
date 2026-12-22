// VoxNexus RNN-T 解码核心：流式与非流式复核共用的 modified beam search。
// 对齐 sherpa-onnx：blank_penalty 在 log-softmax 前从 blank logit 扣除；每帧对全部假设批量跑
// decoder/joiner；对 beam×vocab 取 top-k；相同 token 序列按 log-add-exp 合并；最终按长度归一化择优。
// 热路径约定：假设携带 token 序列字符串键（blank 扩展复用源键，仅在出 token 时拼接）；
// decoder 输出按上下文跨帧缓存；joiner 输入缓冲与 top-k 容器在实例内复用。
import type { InferenceSession } from "../../ort/session.ts";
import { VOXNEXUS_IO } from "./config.ts";

export interface TransducerConfig {
	contextSize: number;
	vocabSize: number;
	joinerDim: number;
	maxActivePaths: number;
	blankPenalty: number;
	blankId: number;
	unkId: number;
}

export interface TransducerHypothesis {
	/** 含前缀 context_size 个 token（初始为 [-1, 0]）。 */
	ys: number[];
	/** 与 ys 等长：每个 token 对应的近似音频时间（ms）；离线整段可为 0。 */
	times: number[];
	logProb: number;
	/** ys 的合并键；blank 扩展复用源键，非 blank 在源键后追加 token。 */
	key: string;
}

export interface TransducerState {
	hyps: TransducerHypothesis[];
}

/** decoder 输出缓存上限：超出后整体清空，避免长时间会话无界增长。 */
const DECODER_CACHE_LIMIT = 4096;

interface TopK {
	scores: Float64Array;
	hyps: Int32Array;
	tokens: Int32Array;
	size: number;
}

interface ContextRow {
	key: string;
	context: number[];
}

function logAddExp(a: number, b: number): number {
	const max = Math.max(a, b);
	return max + Math.log(Math.exp(a - max) + Math.exp(b - max));
}

function expectFloatData(
	data: Float32Array | Int32Array | BigInt64Array,
	label: string,
): Float32Array {
	if (!(data instanceof Float32Array)) throw new Error(`${label} 必须是 float32 数据`);
	return data;
}

export class VoxNexusTransducer {
	private readonly decoder: InferenceSession;
	private readonly joiner: InferenceSession;
	private readonly config: TransducerConfig;
	private logitScratch = new Float32Array(0);
	private encBatch = new Float32Array(0);
	private decBatch = new Float32Array(0);
	private readonly top: TopK;
	/** context 键 → decoder 输出（joinerDim 个 float）。decoder 无循环状态，可跨帧复用。 */
	private readonly decoderCache = new Map<string, Float32Array>();

	constructor(decoder: InferenceSession, joiner: InferenceSession, config: TransducerConfig) {
		this.decoder = decoder;
		this.joiner = joiner;
		this.config = config;
		const k = config.maxActivePaths;
		this.top = {
			scores: new Float64Array(k),
			hyps: new Int32Array(k),
			tokens: new Int32Array(k),
			size: 0,
		};
	}

	createState(): TransducerState {
		const ys = Array.from({ length: this.config.contextSize }, () => -1);
		ys[ys.length - 1] = this.config.blankId;
		return {
			hyps: [
				{
					ys,
					times: Array.from({ length: ys.length }, () => 0),
					logProb: 0,
					key: ys.join(","),
				},
			],
		};
	}

	/** 批量跑 decoder：contexts 每行 contextSize 个 token，返回行主序 [contexts.length, joinerDim]。 */
	private async runDecoder(contexts: readonly number[][]): Promise<Float32Array> {
		const { contextSize, joinerDim } = this.config;
		const input = new BigInt64Array(contexts.length * contextSize);
		for (let row = 0; row < contexts.length; row++) {
			for (let i = 0; i < contextSize; i++) {
				input[row * contextSize + i] = BigInt(contexts[row][i]);
			}
		}
		const outputs = await this.decoder.run(
			{
				[VOXNEXUS_IO.decoderY]: {
					type: "int64",
					data: input,
					dims: [contexts.length, contextSize],
				},
			},
			{ [VOXNEXUS_IO.decoderOut]: null },
		);
		const tensor = outputs[VOXNEXUS_IO.decoderOut];
		if (!tensor) throw new Error("VoxNexus decoder 缺少 decoder_out 输出");
		const data = expectFloatData(tensor.data, "VoxNexus decoder_out");
		if (tensor.dims[1] !== joinerDim) {
			throw new Error(`VoxNexus decoder_out 维度异常：${JSON.stringify(tensor.dims)}`);
		}
		return data;
	}

	/**
	 * 取各假设末 contextSize 个 token 的 decoder 输出（按 context 去重，跨帧缓存）；
	 * 返回与 hyps 等长的行数组，直接引用缓存而不逐帧拷贝。
	 */
	private async decoderRows(hyps: readonly TransducerHypothesis[]): Promise<Float32Array[]> {
		const { contextSize, joinerDim } = this.config;
		const keys: string[] = [];
		const unique = new Map<string, ContextRow>();
		for (const hyp of hyps) {
			const context = hyp.ys.slice(hyp.ys.length - contextSize);
			const key = context.join(",");
			keys.push(key);
			if (!unique.has(key)) unique.set(key, { key, context });
		}

		const misses = [...unique.values()].filter((item) => !this.decoderCache.has(item.key));
		if (misses.length > 0) {
			if (this.decoderCache.size + misses.length > DECODER_CACHE_LIMIT) {
				this.decoderCache.clear();
			}
			const out = await this.runDecoder(misses.map((item) => item.context));
			for (let i = 0; i < misses.length; i++) {
				this.decoderCache.set(misses[i].key, out.slice(i * joinerDim, (i + 1) * joinerDim));
			}
		}

		return keys.map((key) => {
			const cached = this.decoderCache.get(key);
			if (!cached) throw new Error("内部错误：decoder 输出缓存缺失");
			return cached;
		});
	}

	/**
	 * 对 encoderOut 的前 frameCount 帧（[1, frameCount, joinerDim]）逐帧解码，更新 state。
	 * frameTimeMs 给出本窗口第 frame 帧对应的近似音频时间；离线整段可省略。
	 */
	async decodeFrames(
		encoderOut: Float32Array,
		frameCount: number,
		state: TransducerState,
		frameTimeMs?: (frameIndex: number) => number,
	): Promise<void> {
		const { vocabSize, joinerDim, maxActivePaths, blankPenalty, blankId, unkId } = this.config;
		if (frameCount <= 0) return;
		if (encoderOut.length < frameCount * joinerDim) {
			throw new Error(
				`VoxNexus transducer：encoderOut 长度 ${encoderOut.length} 小于 ${frameCount}×${joinerDim}`,
			);
		}
		if (this.encBatch.length < maxActivePaths * joinerDim) {
			this.encBatch = new Float32Array(maxActivePaths * joinerDim);
			this.decBatch = new Float32Array(maxActivePaths * joinerDim);
		}

		for (let frame = 0; frame < frameCount; frame++) {
			const prev = state.hyps;
			if (prev.length === 0) throw new Error("VoxNexus transducer：假设集为空");
			const hypCount = prev.length;

			// ① 相同 context 只跑一次 decoder（跨帧缓存）。
			const decoderRows = await this.decoderRows(prev);

			// ② joiner：encoder 帧重复 H 份 + decoder 输出按假设取行。
			const encBatch = this.encBatch.subarray(0, hypCount * joinerDim);
			const decBatch = this.decBatch.subarray(0, hypCount * joinerDim);
			const encoderFrame = encoderOut.subarray(frame * joinerDim, frame * joinerDim + joinerDim);
			for (let h = 0; h < hypCount; h++) {
				encBatch.set(encoderFrame, h * joinerDim);
				decBatch.set(decoderRows[h], h * joinerDim);
			}
			const joinerOutMap = await this.joiner.run(
				{
					[VOXNEXUS_IO.joinerEncoderOut]: {
						type: "float32",
						data: encBatch,
						dims: [hypCount, joinerDim],
					},
					[VOXNEXUS_IO.joinerDecoderOut]: {
						type: "float32",
						data: decBatch,
						dims: [hypCount, joinerDim],
					},
				},
				{ [VOXNEXUS_IO.joinerLogit]: null },
			);
			const logitTensor = joinerOutMap[VOXNEXUS_IO.joinerLogit];
			if (!logitTensor) throw new Error("VoxNexus joiner 缺少 logit 输出");
			const logitData = expectFloatData(logitTensor.data, "VoxNexus joiner logit");
			if (logitData.length < hypCount * vocabSize) {
				throw new Error("VoxNexus joiner logit 长度不足");
			}

			// ③ 逐行 blank penalty + log-softmax + 全 beam top-k。
			const total = hypCount * vocabSize;
			if (this.logitScratch.length < total) this.logitScratch = new Float32Array(total);
			const scratch = this.logitScratch;
			const top = this.top;
			top.size = 0;
			for (let h = 0; h < hypCount; h++) {
				const base = h * vocabSize;
				let max = -Infinity;
				for (let k = 0; k < vocabSize; k++) {
					const value = logitData[base + k] - (k === blankId ? blankPenalty : 0);
					scratch[base + k] = value;
					if (value > max) max = value;
				}
				let sum = 0;
				for (let k = 0; k < vocabSize; k++) sum += Math.exp(scratch[base + k] - max);
				const offset = prev[h].logProb - max - Math.log(sum);
				for (let k = 0; k < vocabSize; k++) {
					const score = scratch[base + k] + offset;
					if (top.size >= maxActivePaths && score <= top.scores[top.size - 1]) continue;
					let pos = top.size;
					while (pos > 0 && top.scores[pos - 1] < score) pos--;
					if (pos >= maxActivePaths) continue;
					const last = Math.min(top.size, maxActivePaths - 1);
					for (let m = last; m > pos; m--) {
						top.scores[m] = top.scores[m - 1];
						top.hyps[m] = top.hyps[m - 1];
						top.tokens[m] = top.tokens[m - 1];
					}
					top.scores[pos] = score;
					top.hyps[pos] = h;
					top.tokens[pos] = k;
					if (top.size < maxActivePaths) top.size++;
				}
			}

			// ④ 扩展假设并合并相同 token 序列（blank / unk 共享源数组，不复制）。
			const merged = new Map<string, TransducerHypothesis>();
			const time = frameTimeMs === undefined ? 0 : frameTimeMs(frame);
			for (let i = 0; i < top.size; i++) {
				const source = prev[top.hyps[i]];
				const token = top.tokens[i];
				const isBlank = token === blankId || token === unkId;
				const ys = isBlank ? source.ys : [...source.ys, token];
				const times = isBlank ? source.times : [...source.times, time];
				const key = isBlank ? source.key : `${source.key},${token}`;
				const existing = merged.get(key);
				if (existing) {
					existing.logProb = logAddExp(existing.logProb, top.scores[i]);
				} else {
					merged.set(key, { ys, times, logProb: top.scores[i], key });
				}
			}
			state.hyps = [...merged.values()];
		}
	}

	/** 长度归一化择优（对齐 sherpa-onnx GetMostProbable(true)）。 */
	bestHypothesis(state: TransducerState): TransducerHypothesis {
		if (state.hyps.length === 0) throw new Error("VoxNexus transducer：假设集为空");
		let best = state.hyps[0];
		let bestScore = best.logProb / best.ys.length;
		for (let i = 1; i < state.hyps.length; i++) {
			const hyp = state.hyps[i];
			const score = hyp.logProb / hyp.ys.length;
			if (score > bestScore) {
				best = hyp;
				bestScore = score;
			}
		}
		return best;
	}

	/** 离线整段：新建状态解码全部帧，返回剥离 context 前缀后的 token id。 */
	async decodeEncoderOut(encoderOut: Float32Array, frameCount: number): Promise<number[]> {
		const state = this.createState();
		await this.decodeFrames(encoderOut, frameCount, state);
		const best = this.bestHypothesis(state);
		return best.ys.slice(this.config.contextSize);
	}
}
