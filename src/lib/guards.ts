import type { TypedPort } from "../../workers/protocol";

/** 非空对象收窄，排除 null 与原始值。 */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null;

/** 结构化校验 Worker / 端口形状：postMessage 可调用且可挂 onmessage。 */
export function isTypedPort<Tx extends { t: string }, Rx extends { t: string }>(
	value: unknown,
): value is TypedPort<Tx, Rx> {
	return isRecord(value) && typeof value.postMessage === "function" && "onmessage" in value;
}
