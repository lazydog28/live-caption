// VoxNexus 模型常量、tokens.txt 解析与图签名/元数据校验。
// ort-web 仅暴露输入输出元数据，读不到 ONNX 自定义 metadata：
// 因此 T / decode_chunk_len / context_size / vocab_size 以常量落地，并用图签名校验一致性。
import type { SessionSignatures, TensorSignature } from "../../ort/session.ts";
import { indexSignatures, requireInput, requireOutput } from "../../ort/signatures.ts";
import type { VoxNexusDecodeTuning } from "../protocol.ts";
import {
	clampTuningRange,
	DECODE_BEAM_WIDTH_RANGE,
	DECODE_BLANK_PENALTY_RANGE,
	TUNING_DEFAULTS,
} from "../tuning.ts";
import { VOXNEXUS_FEATURE_DIM } from "./frontend.ts";
import type { TransducerConfig } from "./transducer.ts";

/** 流式 encoder 每次输入帧数（ONNX metadata T=109）；含 13 帧右侧前瞻上下文。 */
export const VOXNEXUS_STREAM_T = 109;
/** 流式窗口前进帧数（ONNX metadata decode_chunk_len=96，0.96s @10ms/帧）；输出 24 帧对应这 96 帧。 */
export const VOXNEXUS_DECODE_CHUNK_LEN = 96;
/** 特征帧步长（ms）：16k 下帧移 160 采样 = 10ms。 */
export const VOXNEXUS_FRAME_MS = 10;
/** 段末静音尾窗上限（ms）：仅纳入静音期输出的标点/空白 token，且不超过下一段 VAD 起点。 */
export const VOXNEXUS_SEGMENT_TAIL_MS = 500;
/** EOF 前补的静音采样数：1.5s @16k。 */
export const VOXNEXUS_EOF_SILENCE_SAMPLES = 24_000;
export const VOXNEXUS_MAX_ACTIVE_PATHS = TUNING_DEFAULTS.decodeBeamWidth;
export const VOXNEXUS_BLANK_PENALTY = TUNING_DEFAULTS.decodeBlankPenalty;
export const VOXNEXUS_BLANK_ID = 0;
export const VOXNEXUS_UNK_ID = 2;
export const VOXNEXUS_CONTEXT_SIZE = 2;
export const VOXNEXUS_JOINER_DIM = 512;
export const VOXNEXUS_VOCAB_SIZE = 3000;

/** 流式与非流式复核共用的 transducer 解码配置（常量单一真源）。 */
export const VOXNEXUS_TRANSDUCER_CONFIG: TransducerConfig = {
	contextSize: VOXNEXUS_CONTEXT_SIZE,
	vocabSize: VOXNEXUS_VOCAB_SIZE,
	joinerDim: VOXNEXUS_JOINER_DIM,
	maxActivePaths: VOXNEXUS_MAX_ACTIVE_PATHS,
	blankPenalty: VOXNEXUS_BLANK_PENALTY,
	blankId: VOXNEXUS_BLANK_ID,
	unkId: VOXNEXUS_UNK_ID,
};

/** 用设置项覆盖 VoxNexus 解码参数；未提供 tuning 或值非法时沿用默认值，Worker 侧再做一次钳制兜底。 */
export function withVoxNexusDecodeTuning(
	base: TransducerConfig,
	tuning?: VoxNexusDecodeTuning,
): TransducerConfig {
	if (!tuning) return base;
	const maxActivePaths = Number.isFinite(tuning.maxActivePaths)
		? clampTuningRange(Math.round(tuning.maxActivePaths), DECODE_BEAM_WIDTH_RANGE)
		: base.maxActivePaths;
	const blankPenalty = Number.isFinite(tuning.blankPenalty)
		? clampTuningRange(tuning.blankPenalty, DECODE_BLANK_PENALTY_RANGE)
		: base.blankPenalty;
	return { ...base, maxActivePaths, blankPenalty };
}

/** 流式 encoder 元数据（用于校验 cache 形状与层数；共 12 层）。 */
const ENCODER_DIMS = [192, 256, 256, 256, 256, 256] as const;
const LAYER_COUNTS = [2, 2, 2, 2, 2, 2] as const;
const QUERY_HEAD_DIMS = [32, 32, 32, 32, 32, 32] as const;
const VALUE_HEAD_DIMS = [12, 12, 12, 12, 12, 12] as const;
const NUM_HEADS = [4, 4, 4, 8, 4, 4] as const;
const LEFT_CONTEXT_LEN = [192, 96, 48, 24, 48, 96] as const;
const CNN_MODULE_KERNELS = [31, 31, 15, 15, 15, 31] as const;
const CACHE_PREFIXES = [
	"cached_key",
	"cached_nonlin_attn",
	"cached_val1",
	"cached_val2",
	"cached_conv1",
	"cached_conv2",
] as const;

export const VOXNEXUS_IO = {
	streamEncoderX: "x",
	streamEncoderOut: "encoder_out",
	embedStates: "embed_states",
	processedLens: "processed_lens",
	offlineEncoderX: "x",
	offlineEncoderXLens: "x_lens",
	offlineEncoderOut: "encoder_out",
	offlineEncoderOutLens: "encoder_out_lens",
	decoderY: "y",
	decoderOut: "decoder_out",
	joinerEncoderOut: "encoder_out",
	joinerDecoderOut: "decoder_out",
	joinerLogit: "logit",
} as const;

/** 解析 tokens.txt：每行 `<token> <id>`，id 从 0 连续递增；校验 blank/sos-eos/unk。 */
export function parseVoxNexusTokens(text: string): readonly string[] {
	const lines = text.split(/\r?\n/);
	const tokens: string[] = [];
	for (const line of lines) {
		if (line.trim() === "") continue;
		const sep = line.lastIndexOf(" ");
		if (sep <= 0) {
			throw new Error(`tokens.txt：第 ${tokens.length + 1} 行缺少「token id」结构`);
		}
		const piece = line.slice(0, sep);
		const idText = line.slice(sep + 1).trim();
		if (!/^\d+$/.test(idText)) {
			throw new Error(`tokens.txt：第 ${tokens.length + 1} 行 id 非法（${idText}）`);
		}
		const id = Number(idText);
		if (id !== tokens.length) {
			throw new Error(`tokens.txt：id 必须从 0 连续递增（期望 ${tokens.length}，收到 ${id}）`);
		}
		tokens.push(piece);
	}
	if (tokens.length === 0) throw new Error("tokens.txt：词表为空");
	if (tokens[VOXNEXUS_BLANK_ID] !== "<blk>") {
		throw new Error(`tokens.txt：id ${VOXNEXUS_BLANK_ID} 应为 <blk>，实际 ${tokens[0]}`);
	}
	if (tokens[1] !== "<sos/eos>") {
		throw new Error(`tokens.txt：id 1 应为 <sos/eos>，实际 ${tokens[1]}`);
	}
	if (tokens[VOXNEXUS_UNK_ID] !== "<unk>") {
		throw new Error(
			`tokens.txt：id ${VOXNEXUS_UNK_ID} 应为 <unk>，实际 ${tokens[VOXNEXUS_UNK_ID]}`,
		);
	}
	return tokens;
}

/** 流式 encoder 状态规格：由输入签名推导（非 x 的全部输入均为循环状态，输出名加 `new_` 前缀）。 */
export interface StreamEncoderStateSpec {
	name: string;
	outputName: string;
	type: "float32" | "int64";
	dims: number[];
}

export function buildStreamingStateSpec(signatures: SessionSignatures): StreamEncoderStateSpec[] {
	const specs: StreamEncoderStateSpec[] = [];
	for (const input of signatures.inputs) {
		if (input.name === VOXNEXUS_IO.streamEncoderX) continue;
		if (input.type !== "float32" && input.type !== "int64") {
			throw new Error(`VoxNexus 流式 encoder 状态 ${input.name} 类型不支持：${input.type}`);
		}
		const dims: number[] = [];
		for (const dim of input.dims) {
			if (typeof dim === "number") {
				dims.push(dim);
			} else if (dim === "N") {
				dims.push(1);
			} else {
				throw new Error(`VoxNexus 流式 encoder 状态 ${input.name} 存在未知动态维：${dim}`);
			}
		}
		if (dims.length === 0) {
			throw new Error(`VoxNexus 流式 encoder 状态 ${input.name} 缺少形状信息`);
		}
		specs.push({
			name: input.name,
			outputName: `new_${input.name}`,
			type: input.type,
			dims,
		});
	}
	if (specs.length === 0) throw new Error("VoxNexus 流式 encoder 未找到循环状态输入");
	return specs;
}

function numericDim(tensor: TensorSignature, axis: number, label: string): number {
	const value = tensor.dims[axis];
	if (typeof value !== "number") {
		throw new Error(`${label} 第 ${axis} 维应为固定数值（实际 ${JSON.stringify(tensor.dims)}）`);
	}
	return value;
}

function expectDim(tensor: TensorSignature, axis: number, expected: number, label: string): void {
	const actual = numericDim(tensor, axis, label);
	if (actual !== expected) {
		throw new Error(`${label} 维度不符：第 ${axis} 维期望 ${expected}，实际 ${actual}`);
	}
}

function expectDims(
	tensor: TensorSignature,
	axes: Readonly<Record<number, number>>,
	label: string,
): void {
	for (const [axisText, expected] of Object.entries(axes)) {
		expectDim(tensor, Number(axisText), expected, label);
	}
}

/** 校验 VoxNexus 流式 encoder 的输入 cache 列表与输出回灌列表。 */
export function validateVoxNexusStreamingEncoder(signatures: SessionSignatures): void {
	const map = indexSignatures(signatures);
	const x = requireInput(map, VOXNEXUS_IO.streamEncoderX, "VoxNexus 流式 encoder");
	if (x.type !== "float32") {
		throw new Error(`VoxNexus 流式 encoder x 应为 float32，实际 ${x.type}`);
	}
	expectDims(x, { 1: VOXNEXUS_STREAM_T, 2: VOXNEXUS_FEATURE_DIM }, "VoxNexus 流式 encoder x");
	const out = requireOutput(map, VOXNEXUS_IO.streamEncoderOut, "VoxNexus 流式 encoder");
	expectDim(out, 2, VOXNEXUS_JOINER_DIM, "VoxNexus 流式 encoder encoder_out");

	let layerIndex = 0;
	for (let group = 0; group < LAYER_COUNTS.length; group++) {
		const numLayers = LAYER_COUNTS[group];
		const keyDim = QUERY_HEAD_DIMS[group] * NUM_HEADS[group];
		const valueDim = VALUE_HEAD_DIMS[group] * NUM_HEADS[group];
		const nonlinDim = (3 * ENCODER_DIMS[group]) / 4;
		const convWidth = Math.floor(CNN_MODULE_KERNELS[group] / 2);
		const leftContext = LEFT_CONTEXT_LEN[group];
		for (let layer = 0; layer < numLayers; layer++) {
			const i = layerIndex++;
			const label = `VoxNexus 流式 encoder 层 ${i}`;
			const key = requireInput(map, `${CACHE_PREFIXES[0]}_${i}`, label);
			expectDims(key, { 0: leftContext, 2: keyDim }, `${label} cached_key`);
			const nonlin = requireInput(map, `${CACHE_PREFIXES[1]}_${i}`, label);
			expectDims(nonlin, { 0: 1, 2: leftContext, 3: nonlinDim }, `${label} cached_nonlin_attn`);
			for (const prefix of [CACHE_PREFIXES[2], CACHE_PREFIXES[3]]) {
				const value = requireInput(map, `${prefix}_${i}`, label);
				expectDims(value, { 0: leftContext, 2: valueDim }, `${label} ${prefix}`);
			}
			for (const prefix of [CACHE_PREFIXES[4], CACHE_PREFIXES[5]]) {
				const conv = requireInput(map, `${prefix}_${i}`, label);
				expectDims(conv, { 1: ENCODER_DIMS[group], 2: convWidth }, `${label} ${prefix}`);
			}
			for (const prefix of CACHE_PREFIXES) {
				const next = requireOutput(map, `new_${prefix}_${i}`, label);
				if (next.type !== "float32") {
					throw new Error(`${label} new_${prefix} 应为 float32，实际 ${next.type}`);
				}
			}
		}
	}

	const embed = requireInput(map, VOXNEXUS_IO.embedStates, "VoxNexus 流式 encoder");
	if (embed.type !== "float32") {
		throw new Error(`VoxNexus 流式 encoder embed_states 应为 float32，实际 ${embed.type}`);
	}
	expectDims(embed, { 1: 128, 2: 3, 3: 19 }, "VoxNexus 流式 encoder embed_states");
	requireOutput(map, `new_${VOXNEXUS_IO.embedStates}`, "VoxNexus 流式 encoder");

	const processed = requireInput(map, VOXNEXUS_IO.processedLens, "VoxNexus 流式 encoder");
	if (processed.type !== "int64") {
		throw new Error(`VoxNexus 流式 encoder processed_lens 应为 int64，实际 ${processed.type}`);
	}
	const newProcessed = requireOutput(
		map,
		`new_${VOXNEXUS_IO.processedLens}`,
		"VoxNexus 流式 encoder",
	);
	if (newProcessed.type !== "int64") {
		throw new Error(
			`VoxNexus 流式 encoder new_processed_lens 应为 int64，实际 ${newProcessed.type}`,
		);
	}
}

/** 校验非流式 encoder（x / x_lens → encoder_out / encoder_out_lens）。 */
export function validateVoxNexusOfflineEncoder(signatures: SessionSignatures): void {
	const map = indexSignatures(signatures);
	const x = requireInput(map, VOXNEXUS_IO.offlineEncoderX, "VoxNexus 离线 encoder");
	if (x.type !== "float32") {
		throw new Error(`VoxNexus 离线 encoder x 应为 float32，实际 ${x.type}`);
	}
	expectDim(x, 2, VOXNEXUS_FEATURE_DIM, "VoxNexus 离线 encoder x");
	const xLens = requireInput(map, VOXNEXUS_IO.offlineEncoderXLens, "VoxNexus 离线 encoder");
	if (xLens.type !== "int64") {
		throw new Error(`VoxNexus 离线 encoder x_lens 应为 int64，实际 ${xLens.type}`);
	}
	const out = requireOutput(map, VOXNEXUS_IO.offlineEncoderOut, "VoxNexus 离线 encoder");
	expectDim(out, 2, VOXNEXUS_JOINER_DIM, "VoxNexus 离线 encoder encoder_out");
	const outLens = requireOutput(map, VOXNEXUS_IO.offlineEncoderOutLens, "VoxNexus 离线 encoder");
	if (outLens.type !== "int64") {
		throw new Error(`VoxNexus 离线 encoder encoder_out_lens 应为 int64，实际 ${outLens.type}`);
	}
}

/** 校验 decoder / joiner 与词表数；流式与非流式共用。 */
export function validateVoxNexusTransducer(
	decoder: SessionSignatures,
	joiner: SessionSignatures,
	vocabSize: number,
): void {
	if (vocabSize !== VOXNEXUS_VOCAB_SIZE) {
		throw new Error(`VoxNexus tokens.txt 条数 ${vocabSize} 与预期词表 ${VOXNEXUS_VOCAB_SIZE} 不符`);
	}
	const decoderMap = indexSignatures(decoder);
	const y = requireInput(decoderMap, VOXNEXUS_IO.decoderY, "VoxNexus decoder");
	if (y.type !== "int64") {
		throw new Error(`VoxNexus decoder y 应为 int64，实际 ${y.type}`);
	}
	expectDim(y, 1, VOXNEXUS_CONTEXT_SIZE, "VoxNexus decoder y");
	const decoderOut = requireOutput(decoderMap, VOXNEXUS_IO.decoderOut, "VoxNexus decoder");
	expectDim(decoderOut, 1, VOXNEXUS_JOINER_DIM, "VoxNexus decoder decoder_out");

	const joinerMap = indexSignatures(joiner);
	const encIn = requireInput(joinerMap, VOXNEXUS_IO.joinerEncoderOut, "VoxNexus joiner");
	expectDim(encIn, 1, VOXNEXUS_JOINER_DIM, "VoxNexus joiner encoder_out");
	const decIn = requireInput(joinerMap, VOXNEXUS_IO.joinerDecoderOut, "VoxNexus joiner");
	expectDim(decIn, 1, VOXNEXUS_JOINER_DIM, "VoxNexus joiner decoder_out");
	const logit = requireOutput(joinerMap, VOXNEXUS_IO.joinerLogit, "VoxNexus joiner");
	expectDim(logit, 1, VOXNEXUS_VOCAB_SIZE, "VoxNexus joiner logit");
}
