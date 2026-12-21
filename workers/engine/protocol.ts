// 主线程 ↔ 流式引擎 Worker 协议：单一真源（只允许 type / interface）。
import type { SessionSignatures, TensorSignature } from "../ort/session.ts";
import type { PcmPayload, TypedPort } from "../protocol.ts";

// 图签名类型归属中立的 ort 层；这里再导出，保持协议消费方的导入路径统一。
export type { SessionSignatures, TensorSignature };

/** 建 session / 解析模型 / 推理失败的阶段，决定主线程错误文案。 */
export type EngineErrorCode =
	| "wasm-load"
	| "session-create"
	| "invalid-model"
	| "inference"
	| "unknown";

/** 主线程 → worker：模型字节 transfer。顺序固定 `[encoder, decoder, vad?]`。 */
export interface EngineInitFrame {
	t: "init";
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
	/** 主线程算好的 `…/ort/` 绝对 URL；worker 不读 import.meta.env。 */
	ortBase: string;
	/** 显式设置 ort.env.wasm.numThreads；缺省用 ort 默认。 */
	numThreads?: number;
}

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
 * worker → 主线程：一个 encoder 输入的增量解码结果（无 transfer）。
 * 每个 encoder 输入恰 1 个，只在真的跑了流式推理时发出。
 */
export interface EngineResultFrame {
	t: "result";
	/** 会话代际（与 start 帧一致）。 */
	session: number;
	/** 本事件新解码文本（可为空）。 */
	text: string;
	/** 本事件 encoder 输入帧数（含重叠帧，恒 >0）。 */
	frames: number;
	/** CIF 补尾标记（对应上游 cache["last_chunk"]）。 */
	lastChunk: boolean;
	/** 本事件来自 is_final 处理。 */
	final: boolean;
	/** 该 encoder 输入的推理耗时（ms）。 */
	ms: number;
}

/** VAD 确认的完整语音段（is_final 时含未闭合尾段）。 */
export interface EngineSegmentFrame {
	t: "segment";
	session: number;
	segmentId: number;
	startMs: number;
	endMs: number;
}

export type EngineEvent =
	| {
			t: "ready";
			encoder: SessionSignatures;
			decoder: SessionSignatures;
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
