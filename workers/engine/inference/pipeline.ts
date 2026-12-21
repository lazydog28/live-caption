// 推理编排：encoder → CIF → decoder（fsmn cache 回灌）→ 解码。
// 通过注入式 InferenceSession 与 ort 解耦，会话每次 start 新建实例。
// CIF 残差与 decoder fsmn cache 由本类持有；lastChunk 处理完后 done 置位。

import type { FeedTensor, InferenceSession } from "../../ort/session.ts";
import { CHUNK_SIZE, type EncoderInput } from "../frontend/stream.ts";
import { CifPredictor } from "./cif.ts";
import type { InferenceConfig } from "./config.ts";
import { decodeIds } from "./decode.ts";
import { DecoderCache, type CacheFeedback } from "./decoder-cache.ts";
import { DECODER_IO, ENCODER_IO, inCacheName, outCacheName } from "./graph.ts";

export interface PipelineResult {
	/** 本 input 新解码文本（可为空）。主线程负责累计。 */
	text: string;
}

function bigintToNumbers(ids: BigInt64Array): number[] {
	return Array.from(ids, (id) => Number(id));
}

function expectFloat32(tensor: FeedTensor, label: string): Float32Array {
	if (tensor.type !== "float32" || !(tensor.data instanceof Float32Array)) {
		throw new Error(`InferencePipeline：${label} 输出不是 float32 数据`);
	}
	return tensor.data;
}

function expectBigInt64(tensor: FeedTensor, label: string): BigInt64Array {
	if (tensor.type !== "int64" || !(tensor.data instanceof BigInt64Array)) {
		throw new Error(`InferencePipeline：${label} 输出不是 int64 数据`);
	}
	return tensor.data;
}

export class InferencePipeline {
	private readonly encoder: InferenceSession;
	private readonly decoder: InferenceSession;
	private readonly config: InferenceConfig;
	private readonly tokens: readonly string[];
	private readonly cif: CifPredictor;
	private readonly cache: DecoderCache;
	private readonly lengthScratch = new Int32Array(1);
	private readonly embedsLenScratch = new Int32Array(1);
	/** decoder 的 fetch 计划固定（全部由引擎分配），构造时建一次。 */
	private readonly decoderFetches: Record<string, FeedTensor | null>;
	private doneFlag = false;

	constructor(
		encoder: InferenceSession,
		decoder: InferenceSession,
		config: InferenceConfig,
		tokens: readonly string[],
	) {
		this.encoder = encoder;
		this.decoder = decoder;
		this.config = config;
		this.tokens = tokens;
		this.cif = new CifPredictor(
			config.hiddenSize,
			config.cifThreshold,
			config.tailThreshold,
			CHUNK_SIZE[0],
			CHUNK_SIZE[1],
		);
		this.cache = new DecoderCache(config.fsmnLayers, config.fsmnLorder, config.hiddenSize);
		this.decoderFetches = { [DECODER_IO.sampleIds]: null };
		for (let layer = 0; layer < config.fsmnLayers; layer++) {
			this.decoderFetches[outCacheName(layer)] = null;
		}
	}

	async run(input: EncoderInput): Promise<PipelineResult> {
		if (this.doneFlag) throw new Error("InferencePipeline：lastChunk 之后不能再 run");
		const { hiddenSize, fsmnLayers, fsmnLorder } = this.config;
		const frames = input.frames;
		if (!Number.isInteger(frames) || frames <= 0) {
			throw new Error(`InferencePipeline：frames 非法（${frames}）`);
		}
		const dim = input.feats.length / frames;
		if (!Number.isInteger(dim)) {
			throw new Error(
				`InferencePipeline：feats 长度 ${input.feats.length} 不是 ${frames} 的整数倍`,
			);
		}

		// ① encoder（图内无 cache）
		this.lengthScratch[0] = frames;
		const encOut = await this.encoder.run(
			{
				[ENCODER_IO.speech]: { type: "float32", data: input.feats, dims: [1, frames, dim] },
				[ENCODER_IO.speechLengths]: { type: "int32", data: this.lengthScratch, dims: [1] },
			},
			{ [ENCODER_IO.enc]: null, [ENCODER_IO.encLen]: null, [ENCODER_IO.alphas]: null },
		);
		const enc = encOut[ENCODER_IO.enc];
		const encLen = encOut[ENCODER_IO.encLen];
		const alphas = encOut[ENCODER_IO.alphas];
		if (enc === undefined || encLen === undefined || alphas === undefined) {
			throw new Error(
				`InferencePipeline：encoder 缺少 ${ENCODER_IO.enc} / ${ENCODER_IO.encLen} / ${ENCODER_IO.alphas} 输出`,
			);
		}
		const encFrames = enc.dims[1] ?? 0;
		const encData = expectFloat32(enc, ENCODER_IO.enc);
		const alphasData = expectFloat32(alphas, ENCODER_IO.alphas);

		// ② CIF（alphas 左右置零由 CifPredictor 内部处理）
		const cif = this.cif.search(encData, alphasData, encFrames, input.lastChunk);

		let text = "";
		if (cif.count > 0) {
			// ③ decoder（只用 sample_ids + out_cache，跳过 logits）
			this.embedsLenScratch[0] = cif.count;
			const feeds: Record<string, FeedTensor> = {
				[ENCODER_IO.enc]: { type: "float32", data: encData, dims: enc.dims },
				[ENCODER_IO.encLen]: { type: "int32", data: encLen.data, dims: encLen.dims },
				[DECODER_IO.embeds]: {
					type: "float32",
					data: cif.embeds,
					dims: [1, cif.count, hiddenSize],
				},
				[DECODER_IO.embedsLen]: { type: "int32", data: this.embedsLenScratch, dims: [1] },
			};
			for (let layer = 0; layer < fsmnLayers; layer++) {
				feeds[inCacheName(layer)] = {
					type: "float32",
					data: this.cache.arrays[layer],
					dims: [1, hiddenSize, fsmnLorder],
				};
			}
			const decOut = await this.decoder.run(feeds, this.decoderFetches);
			const ids = decOut[DECODER_IO.sampleIds];
			if (ids === undefined) {
				throw new Error(`InferencePipeline：decoder 缺少 ${DECODER_IO.sampleIds} 输出`);
			}
			text = decodeIds(
				bigintToNumbers(expectBigInt64(ids, DECODER_IO.sampleIds)),
				cif.count,
				this.tokens,
			);

			// ④ cache 回灌（尾 lorder 列；宽 = lorder 时直接收养引擎分配的新数组）
			const feedback: CacheFeedback[] = [];
			for (let layer = 0; layer < fsmnLayers; layer++) {
				const name = outCacheName(layer);
				const out = decOut[name];
				if (out === undefined) {
					throw new Error(`InferencePipeline：decoder 缺少 ${name} 输出`);
				}
				feedback.push({ data: expectFloat32(out, name), width: out.dims[2] ?? 0 });
			}
			this.cache.feedback(feedback);
		}

		if (input.lastChunk) this.doneFlag = true;
		return { text };
	}
}
