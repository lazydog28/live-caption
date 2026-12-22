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

/** 浏览器回读的回声消除模式：系统 loopback 参考 / 仅浏览器自身播放 / 未启用 / 无法判定。 */
export type EchoCancellationApplied = "loopback" | "browser" | "off" | "unknown";

export type CaptureErrorCode =
	| "unsupported"
	| "insecure-context"
	| "not-allowed"
	| "not-found"
	| "not-readable"
	| "display-unsupported"
	| "no-audio-track"
	| "display-failed"
	| "no-reference-audio"
	| "aec-failed"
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

/** 声音来源：麦克风（getUserMedia）或标签页/屏幕音频（getDisplayMedia）。 */
export type CaptureSourceKind = "mic" | "display";
export type CaptureSource =
	| { kind: "mic"; deviceId?: string; softwareAec?: boolean }
	| { kind: "display" };

/** 软件 AEC3 运行统计（worklet 约每秒上报一次）。 */
export interface AecStats {
	delayMs: number | null;
	erleDb: number | null;
}

export interface CaptureCallbacks {
	onState?: (state: CaptureState) => void;
	onChunk?: (chunk: PcmChunk) => void;
	onError?: (error: CaptureError) => void;
	/** 麦克风 getUserMedia 成功后回读回消模式；数字音源不触发。 */
	onEchoCancellation?: (mode: EchoCancellationApplied) => void;
	/** 软件 AEC3 统计更新；普通麦克风与数字音源不触发。 */
	onAecStats?: (stats: AecStats) => void;
	/** 非致命提示：设备断开、共享停止、协议异常、背压等。 */
	onNotice?: (message: string) => void;
}

export interface CaptureHandle {
	readonly state: CaptureState;
	/** running 时可用于读取音量；资源释放后为 null。 */
	readonly analyser: AnalyserNode | null;
	/** 幂等：运行中进入 stopping，请求中直接取消。 */
	stop(): void;
	/** 立即静默释放（卸载时调用），不触发回调。 */
	dispose(): void;
}
