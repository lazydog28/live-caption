// 主线程 ↔ 精修 Worker（SenseVoice）协议：单一真源（纯类型）。
import type { EngineErrorCode, SessionSignatures } from "../engine/protocol.ts";
import type { PcmPayload, TypedPort } from "../protocol.ts";

export type { PcmPayload };

export interface RefineInitFrame {
	t: "init";
	/** `[sensevoice(model_quant.onnx)]`。 */
	buffers: ArrayBuffer[];
	/** tokens.json 原文（扁平 id→piece 词表）。 */
	tokens: string;
	/** am.mvn 原文。 */
	amMvn: string;
	/** config.yaml 原文。 */
	configYaml: string;
	ortBase: string;
	numThreads?: number;
}

export type RefineCommand =
	| RefineInitFrame
	| { t: "start"; session: number }
	| (PcmPayload & { t: "pcm" })
	| { t: "segment"; session: number; segmentId: number; startMs: number; endMs: number }
	| { t: "stop" }
	| { t: "dispose" };

export interface RefineFinalizedFrame {
	t: "finalized";
	session: number;
	segmentId: number;
	startMs: number;
	endMs: number;
	text: string;
}

export type RefineEvent =
	| {
			t: "ready";
			sensevoice: SessionSignatures;
			numThreads: number;
			crossOriginIsolated: boolean;
	  }
	| { t: "started"; session: number }
	| RefineFinalizedFrame
	| { t: "stopped"; session: number }
	| { t: "error"; session?: number; code: EngineErrorCode; detail?: string }
	| { t: "disposed" };

export type RefineWorkerPort = TypedPort<RefineEvent, RefineCommand>;
export type MainRefinePort = TypedPort<RefineCommand, RefineEvent>;
