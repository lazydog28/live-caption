// 主线程 ↔ 精修 Worker 协议：单一真源（纯类型）。
// init 按 arch 判别：sensevoice（CTC 复核）或 voxnexus-offline（transducer 整段复核）。
import type { EngineErrorCode, VoxNexusDecodeTuning } from "../engine/protocol.ts";
import type { PcmPayload, TypedPort } from "../protocol.ts";

export type { PcmPayload };

export type RefineArch = "sensevoice" | "voxnexus-offline";

export interface SenseVoiceRefineInitFrame {
	t: "init";
	arch: "sensevoice";
	/** `[sensevoice(model_quant.onnx)]`。 */
	buffers: ArrayBuffer[];
	/** tokens.json 原文（扁平 id→piece 词表）。 */
	tokens: string;
	/** am.mvn 原文。 */
	amMvn: string;
	/** config.yaml 原文。 */
	configYaml: string;
	ortBase: string;
}

export interface VoxNexusOfflineRefineInitFrame {
	t: "init";
	arch: "voxnexus-offline";
	/** `[encoder, decoder, joiner]`。 */
	buffers: ArrayBuffer[];
	/** tokens.txt 原文（`token id` 行格式）。 */
	tokens: string;
	/** 设置项对 VoxNexus 解码参数的覆盖。 */
	decode?: VoxNexusDecodeTuning;
	ortBase: string;
}

export type RefineInitFrame = SenseVoiceRefineInitFrame | VoxNexusOfflineRefineInitFrame;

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
			arch: RefineArch;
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
