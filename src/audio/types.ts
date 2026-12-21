import {
	CAPTURE_PER_STREAM_CHUNK,
	CAPTURE_SAMPLES,
	SAMPLE_RATE,
	STREAM_CHUNK_SAMPLES,
} from "../../workers/audio-constants";
import type { PcmPayload } from "../../workers/protocol";

export { CAPTURE_PER_STREAM_CHUNK, CAPTURE_SAMPLES, SAMPLE_RATE };
export const CHUNK_SAMPLES = STREAM_CHUNK_SAMPLES;
export const FLUSH_TIMEOUT_MS = 5000;

export type CaptureState = "idle" | "requesting" | "running" | "stopping" | "error";

/** 采音管线仍被占用（请求中 / 运行中 / 收尾中），不能再次启动。 */
export function isCaptureBusy(state: CaptureState): boolean {
	return state === "requesting" || state === "running" || state === "stopping";
}

export type PcmChunk = PcmPayload;

/** 浏览器实际生效的回声消除模式：系统级 / 浏览器级（降级）/ 未启用 / 无法判定。 */
export type EchoCancellationApplied = "system" | "browser" | "off" | "unknown";

export type CaptureErrorCode =
	| "unsupported"
	| "insecure-context"
	| "not-allowed"
	| "not-found"
	| "not-readable"
	| "sample-rate"
	| "worklet"
	| "processor"
	| "flush-timeout"
	| "unknown";

export interface CaptureError {
	code: CaptureErrorCode;
	message: string;
	detail?: string;
}

export interface MicCaptureOptions {
	deviceId?: string;
}

export interface MicCaptureCallbacks {
	onState?: (state: CaptureState) => void;
	onChunk?: (chunk: PcmChunk) => void;
	onError?: (error: CaptureError) => void;
	/** getUserMedia 成功后回读实际生效的 AEC 模式。 */
	onEchoCancellation?: (mode: EchoCancellationApplied) => void;
	/** 非致命提示：设备断开、协议异常、背压等。 */
	onNotice?: (message: string) => void;
}

export interface MicCaptureHandle {
	readonly state: CaptureState;
	/** running 时可用于读取音量；资源释放后为 null。 */
	readonly analyser: AnalyserNode | null;
	/** 幂等：运行中进入 stopping，请求中直接取消。 */
	stop(): void;
	/** 立即静默释放（卸载时调用），不触发回调。 */
	dispose(): void;
}
