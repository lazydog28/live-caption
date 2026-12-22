import { isRecord } from "@/lib/guards";

import type { CaptureEvent } from "../../workers/protocol";

function isNullableNumber(value: unknown): value is number | null {
	return value === null || typeof value === "number";
}

/** worklet → 主线程消息守卫；纯函数，不依赖 import.meta。 */
export function isCaptureEvent(data: unknown): data is CaptureEvent {
	if (!isRecord(data)) return false;
	if (data.t === "stopped") return true;
	if (data.t === "stats") {
		return isNullableNumber(data.delayMs) && isNullableNumber(data.erleDb);
	}
	if (data.t === "aec-error") return typeof data.message === "string";
	if (data.t !== "pcm") return false;
	const { buffer, sampleCount, final } = data;
	return (
		buffer instanceof ArrayBuffer &&
		typeof sampleCount === "number" &&
		sampleCount === buffer.byteLength / 2 &&
		typeof final === "boolean"
	);
}
