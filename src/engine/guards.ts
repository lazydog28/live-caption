import { isRecord } from "@/lib/guards";

import type { EngineEvent } from "../../workers/engine/protocol";
import type { RefineEvent } from "../../workers/refine/protocol";

const isNonNegativeInteger = (value: unknown): value is number =>
	typeof value === "number" && Number.isInteger(value) && value >= 0;

const isFiniteNumber = (value: unknown): value is number =>
	typeof value === "number" && Number.isFinite(value);

const isTensorSignature = (value: unknown): boolean => {
	if (!isRecord(value)) return false;
	if (typeof value.name !== "string" || typeof value.type !== "string") return false;
	if (!Array.isArray(value.dims)) return false;
	const dims: readonly unknown[] = value.dims;
	for (const dim of dims) {
		if (typeof dim !== "number" && typeof dim !== "string") return false;
	}
	return true;
};

const isSessionSignatures = (value: unknown): boolean => {
	if (!isRecord(value)) return false;
	const { inputs, outputs } = value;
	if (!Array.isArray(inputs) || !Array.isArray(outputs)) return false;
	const inputList: readonly unknown[] = inputs;
	const outputList: readonly unknown[] = outputs;
	return inputList.every(isTensorSignature) && outputList.every(isTensorSignature);
};

const isErrorFrame = (data: Record<string, unknown>): boolean => {
	const { code, detail, session } = data;
	return (
		typeof code === "string" &&
		(detail === undefined || typeof detail === "string") &&
		(session === undefined || isNonNegativeInteger(session))
	);
};

/** engine Worker → 主线程事件守卫；纯函数，不读取 import.meta。 */
export function isEngineEvent(data: unknown): data is EngineEvent {
	if (!isRecord(data)) return false;
	switch (data.t) {
		case "disposed":
			return true;
		case "started":
		case "stopped":
		case "ack":
			return isNonNegativeInteger(data.session);
		case "result": {
			const {
				session,
				kind,
				text,
				textMode,
				coveredStartMs,
				coveredEndMs,
				frames,
				lastChunk,
				final,
				ms,
			} = data;
			const validKind =
				(kind === "inference" &&
					typeof frames === "number" &&
					Number.isInteger(frames) &&
					frames > 0) ||
				(kind === "text" && frames === 0);
			return (
				isNonNegativeInteger(session) &&
				typeof text === "string" &&
				(textMode === "append" || textMode === "replace") &&
				isFiniteNumber(coveredStartMs) &&
				isFiniteNumber(coveredEndMs) &&
				coveredEndMs >= coveredStartMs &&
				validKind &&
				typeof lastChunk === "boolean" &&
				typeof final === "boolean" &&
				typeof ms === "number"
			);
		}
		case "segment": {
			const { session, segmentId, startMs, endMs, text } = data;
			return (
				isNonNegativeInteger(session) &&
				isNonNegativeInteger(segmentId) &&
				isFiniteNumber(startMs) &&
				isFiniteNumber(endMs) &&
				endMs >= startMs &&
				(text === undefined || typeof text === "string")
			);
		}
		case "error":
			return isErrorFrame(data);
		case "ready": {
			const { encoder, decoder, joiner, vad, numThreads, crossOriginIsolated } = data;
			return (
				isSessionSignatures(encoder) &&
				isSessionSignatures(decoder) &&
				(joiner === null || isSessionSignatures(joiner)) &&
				(vad === null || isSessionSignatures(vad)) &&
				typeof numThreads === "number" &&
				typeof crossOriginIsolated === "boolean"
			);
		}
		default:
			return false;
	}
}

/** 精修 Worker → 主线程事件守卫；仅在 dev 下调用。 */
export function isRefineEvent(data: unknown): data is RefineEvent {
	if (!isRecord(data)) return false;
	switch (data.t) {
		case "disposed":
			return true;
		case "started":
		case "stopped":
			return isNonNegativeInteger(data.session);
		case "finalized": {
			const { session, segmentId, startMs, endMs, text } = data;
			return (
				isNonNegativeInteger(session) &&
				isNonNegativeInteger(segmentId) &&
				isFiniteNumber(startMs) &&
				isFiniteNumber(endMs) &&
				endMs >= startMs &&
				typeof text === "string"
			);
		}
		case "error":
			return isErrorFrame(data);
		case "ready": {
			const { arch, numThreads, crossOriginIsolated } = data;
			return (
				(arch === "sensevoice" || arch === "voxnexus-offline") &&
				typeof numThreads === "number" &&
				typeof crossOriginIsolated === "boolean"
			);
		}
		default:
			return false;
	}
}
