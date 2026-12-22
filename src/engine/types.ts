import type { BundleContents } from "@/model/bundle-reader";
import type { SenseVoiceRole, StreamingRole, VadRole, VoxNexusRole } from "@/model/manifest";

import type {
	EngineErrorCode,
	EngineResultFrame,
	EngineSegmentFrame,
	EngineTuning,
	SessionSignatures,
	VoxNexusDecodeTuning,
} from "../../workers/engine/protocol";
import type { PcmPayload } from "../../workers/protocol";
import type { RefineArch, RefineFinalizedFrame } from "../../workers/refine/protocol";

/** 主线程侧契约的 wire 类型再导出，页面组件不直接依赖 worker 协议。 */
export type {
	EngineResultFrame,
	EngineSegmentFrame,
	EngineTuning,
	SessionSignatures,
	TensorSignature,
	VadTuning,
	VoxNexusDecodeTuning,
} from "../../workers/engine/protocol";
export type { RefineFinalizedFrame } from "../../workers/refine/protocol";

/** 流式引擎 init 入参：按 arch 判别，VAD 可选（运行在流式 Worker 内）。 */
export type EngineInitInput =
	| ({
			arch: "paraformer";
	  } & BundleContents<StreamingRole> & {
				vad?: BundleContents<VadRole>;
				tuning?: EngineTuning;
			})
	| ({
			arch: "voxnexus-streaming";
	  } & BundleContents<VoxNexusRole> & {
				vad?: BundleContents<VadRole>;
				tuning?: EngineTuning;
			});

export interface EngineReadyResult {
	encoder: SessionSignatures;
	decoder: SessionSignatures;
	joiner: SessionSignatures | null;
	vad: SessionSignatures | null;
	numThreads: number;
	crossOriginIsolated: boolean;
}

export interface EngineError {
	code: EngineErrorCode;
	message: string;
	detail?: string;
}

export type EngineState = "loading" | "ready" | "error" | "disposed";

/** 页面使用的引擎装载状态：unavailable 表示没有已安装的流式模型。 */
export type EngineLoadState = "unavailable" | "loading" | "ready" | "error";

export interface EngineCallbacks {
	onReady: (result: EngineReadyResult) => void;
	onError: (error: EngineError) => void;
	/** 每个 PCM 帧恰有一个 ack（位于同帧 result / segment 之后），用于背压放行或吞吐驱动。 */
	onAck?: () => void;
	/** 流式文本结果：`kind: "inference"` 对应一次 encoder 输入（append 增量 / replace 快照），`kind: "text"` 为纯文本快照帧。 */
	onResult?: (frame: EngineResultFrame) => void;
	/** VAD 确认的完整语音段；stop 时包含未闭合尾段。 */
	onSegment?: (segment: EngineSegmentFrame) => void;
	/** 可直接展示的引擎提示（例如背压积压自动停采）。 */
	onNotice?: (message: string) => void;
	/** stop 收尾完成（尾块已处理）。 */
	onStopped?: () => void;
}

export interface EngineClientHandle {
	readonly state: EngineState;
	/** 音频时钟（ms）：已 ack 采样 + 队首在飞帧，与 worker 实际处理位置对齐。 */
	readonly audioMs: number;
	/** ready 后开始一次会话（重置流状态与背压队列）；重复调用即重新开会话。 */
	start(): void;
	/**
	 * 转发一块 PCM（转移 buffer 所有权，调用方不得再读写）。返回是否被接收。
	 * 背压：同一时刻仅一帧在飞；积压达上限会自动停收货并提示；
	 * draining 期间只放行带 final 的尾块。
	 */
	push(chunk: PcmPayload): boolean;
	/** 幂等收尾：排空积压后发送 stop，等待 worker 回 stopped。 */
	stop(): void;
	dispose(): void;
}

/** 精修 Worker 的 init 入参：按 arch 判别。 */
export type RefineInitInput =
	| ({
			arch: "sensevoice";
	  } & BundleContents<SenseVoiceRole>)
	| ({
			arch: "voxnexus-offline";
	  } & BundleContents<VoxNexusRole> & {
				decode?: VoxNexusDecodeTuning;
			});

export interface RefineReadyResult {
	arch: RefineArch;
	numThreads: number;
	crossOriginIsolated: boolean;
}

export interface RefineCallbacks {
	onReady: (result: RefineReadyResult) => void;
	onError: (error: EngineError) => void;
	onFinalized?: (frame: RefineFinalizedFrame) => void;
	onStopped?: () => void;
}

export interface RefineClientHandle {
	readonly state: EngineState;
	start(): void;
	/** 转发 100ms PCM 帧，worker 侧按会话窗口累积。 */
	push(chunk: PcmPayload): void;
	/** 把 VAD 确认段送去复核。 */
	segment(segment: { segmentId: number; startMs: number; endMs: number }): void;
	stop(): void;
	dispose(): void;
}
