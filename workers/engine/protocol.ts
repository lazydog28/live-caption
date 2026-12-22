// 主线程 ↔ 流式引擎 Worker 协议：单一真源（只允许 type / interface）。
// init 按 arch 判别：paraformer（FunASR 流式）或 voxnexus-streaming（VoxNexus Zipformer2）。
import type { SessionSignatures, TensorSignature } from "../ort/session.ts";
import type { PcmPayload, TypedPort } from "../protocol.ts";

// 图签名类型归属中立的 ort 层；这里再导出，保持协议消费方的导入路径统一。
export type { SessionSignatures, TensorSignature };

export type EngineArch = "paraformer" | "voxnexus-streaming";

/** 设置里可调的 VAD 端点参数；未下发的字段沿用模型 config.yaml。 */
export interface VadTuning {
	/** 句末静音阈值（ms）。 */
	maxEndSilenceTime: number;
	/** 语音/噪声判定灵敏度阈值。 */
	speechNoiseThres: number;
	/** 单段最长时长（ms）。 */
	maxSingleSegmentTime: number;
}

/** 设置里可调的 VoxNexus 解码参数（流式与离线复核共用）。 */
export interface VoxNexusDecodeTuning {
	/** modified beam search 活跃路径数。 */
	maxActivePaths: number;
	/** blank token 的 logit 惩罚。 */
	blankPenalty: number;
}

/** 引擎 init 参数覆盖；主线程按实际生效对象裁剪后下发。 */
export interface EngineTuning {
	vad?: VadTuning;
	decode?: VoxNexusDecodeTuning;
}

/** 建 session / 解析模型 / 推理失败的阶段，决定主线程错误文案。 */
export type EngineErrorCode =
	| "wasm-load"
	| "session-create"
	| "invalid-model"
	| "inference"
	| "unknown";

/** 主线程 → worker：Paraformer 模型字节 transfer。顺序固定 `[encoder, decoder, vad?]`。 */
export interface ParaformerEngineInitFrame {
	t: "init";
	arch: "paraformer";
	/** `[encoder(model_quant.onnx), decoder(decoder_quant.onnx), vad(model_quant.onnx)?]`。 */
	buffers: ArrayBuffer[];
	/** tokens.json 原文（init 时解析为词表）。 */
	tokens: string;
	/** am.mvn 原文（init 时解析为 CMVN 统计量）。 */
	amMvn: string;
	/** config.yaml 原文（init 时解析 frontend / predictor / decoder 配置）。 */
	configYaml: string;
	/** VAD 的 config.yaml / am.mvn（无 VAD 包时为 null）。 */
	vad: { configYaml: string; amMvn: string } | null;
	/** 设置项对 VAD / 解码参数的覆盖。 */
	tuning?: EngineTuning;
	/** 主线程算好的 `…/ort/` 绝对 URL；worker 不读 import.meta.env。 */
	ortBase: string;
}

/** 主线程 → worker：VoxNexus 流式模型字节 transfer。顺序固定 `[encoder, decoder, joiner, vad?]`。 */
export interface VoxNexusStreamInitFrame {
	t: "init";
	arch: "voxnexus-streaming";
	/** `[encoder, decoder, joiner, vad(model_quant.onnx)?]`。 */
	buffers: ArrayBuffer[];
	/** tokens.txt 原文（`token id` 行格式）。 */
	tokens: string;
	/** VAD 的 config.yaml / am.mvn（无 VAD 包时为 null）。 */
	vad: { configYaml: string; amMvn: string } | null;
	/** 设置项对 VAD / 解码参数的覆盖。 */
	tuning?: EngineTuning;
	ortBase: string;
}

export type EngineInitFrame = ParaformerEngineInitFrame | VoxNexusStreamInitFrame;

/**
 * 主线程 → worker：开始一次推理会话。session 为单调递增代际，事件原样回带；
 * 客户端据此丢弃上一会话的迟到事件。
 */
export interface EngineStartFrame {
	t: "start";
	session: number;
}

/** 主线程 → worker：PCM 块。载荷与 worklet 协议同源（PcmPayload），避免字段漂移。 */
export type EnginePcmFrame = PcmPayload & { t: "pcm" };

export type EngineCommand =
	| EngineInitFrame
	| EngineStartFrame
	| EnginePcmFrame
	| { t: "stop" }
	| { t: "dispose" };

/**
 * worker → 主线程：流控信号。每个 pcm 帧恰回 1 个 ack，
 * 恒在该帧产生的全部 segment / result 之后发出。
 */
export interface EngineAckFrame {
	t: "ack";
	/** 会话代际（与 start 帧一致）。 */
	session: number;
}

/**
 * result 文本语义：
 * - append：增量追加（FunASR）；
 * - replace：当前未提交流式文本全文快照（VoxNexus，允许修订）。
 */
export type EngineResultTextMode = "append" | "replace";

/**
 * worker → 主线程：流式文本结果（无 transfer）。
 * 每个 encoder 输入恰 1 个；replace 语义引擎在段提交 / EOF 排空后还会额外发出纯文本快照帧
 * （`kind: "text"`，没有对应的 encoder 输入）。
 */
export interface EngineResultFrame {
	t: "result";
	/** 会话代际（与 start 帧一致）。 */
	session: number;
	/** 帧来源：`inference` = 一次 encoder 输入；`text` = 无新推理的文本快照事件。 */
	kind: "inference" | "text";
	/** 文本：append 为新增增量，replace 为当前未提交流式文本全文（可为空）。 */
	text: string;
	/** 文本语义：增量追加或全文替换。 */
	textMode: EngineResultTextMode;
	/** 本结果文本覆盖的音频起点（ms，相对会话开始）。 */
	coveredStartMs: number;
	/** 本结果文本覆盖的音频终点（ms，相对会话开始）。 */
	coveredEndMs: number;
	/** 本事件 encoder 输入帧数（含重叠帧，恒 >0）；`kind: "text"` 时为 0。 */
	frames: number;
	/** 补尾标记：FunASR 对应 CIF last_chunk；VoxNexus 标记 EOF 阶段窗口。 */
	lastChunk: boolean;
	/** 本事件来自 final 帧 / EOF 处理。 */
	final: boolean;
	/** 该 encoder 输入的推理耗时（ms）；`kind: "text"` 时为 0。 */
	ms: number;
}

/** VAD 确认的完整语音段（is_final 时含未闭合尾段）。 */
export interface EngineSegmentFrame {
	t: "segment";
	session: number;
	segmentId: number;
	startMs: number;
	endMs: number;
	/** replace 语义引擎提供的段内精确流式文本（提交前覆盖主线程流式文本）。 */
	text?: string;
}

export type EngineEvent =
	| {
			t: "ready";
			encoder: SessionSignatures;
			decoder: SessionSignatures;
			/** VoxNexus 流式的 joiner 图签名；Paraformer 为 null。 */
			joiner: SessionSignatures | null;
			/** 装了 VAD 包时的图签名。 */
			vad: SessionSignatures | null;
			/** ort 实际生效的线程数（非 crossOriginIsolated 时 ort 自动降为 1）。 */
			numThreads: number;
			crossOriginIsolated: boolean;
	  }
	| { t: "started"; session: number }
	| EngineAckFrame
	| EngineResultFrame
	| EngineSegmentFrame
	| { t: "stopped"; session: number }
	| { t: "error"; session?: number; code: EngineErrorCode; detail?: string }
	| { t: "disposed" };

/** worker 侧视角：发事件、收命令。 */
export type EngineWorkerPort = TypedPort<EngineEvent, EngineCommand>;
/** 主线程视角：发命令、收事件。 */
export type MainEnginePort = TypedPort<EngineCommand, EngineEvent>;
