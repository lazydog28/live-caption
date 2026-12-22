// 主线程 ↔ AudioWorklet / 流式引擎 Worker 共用的协议类型：单一真源。
// AudioWorklet 源码由 tsc 直出为普通脚本，本文件必须零运行期导出（只允许 type / interface），
// 避免编译产物出现 import / export 语句导致 addModule() 加载失败。

/** AudioWorklet 每块产出的采样数：100ms @16kHz。 */
export type CaptureSamples = 1600;

/** 流式 Worker 单块输入采样数：600ms @16kHz（6 × CaptureSamples），与流式 chunk stride 对齐。 */
export type StreamChunkSamples = 9600;

/** PCM 帧载荷：Int16 LE、16kHz 单声道。 */
export interface PcmPayload {
	/** Int16 LE 样本；transfer 后所有权归接收方。 */
	buffer: ArrayBuffer;
	/** 满块 1600；stop flush 尾块小于 1600。 */
	sampleCount: number;
	/** 满块 false；stop flush 尾块 true。 */
	final: boolean;
}

/** worklet → 主线程：一整块 PCM。 */
export type PcmFrame = PcmPayload & { t: "pcm" };

/** 主线程 → worklet。 */
export type CaptureCommand = { t: "stop" };

/** 软件 AEC3 统计载荷：worklet 约每秒上报一次。 */
export interface AecStatsPayload {
	delayMs: number | null;
	erleDb: number | null;
}

/** worklet → 主线程。 */
export type CaptureEvent =
	| PcmFrame
	| { t: "stopped" }
	| ({ t: "stats" } & AecStatsPayload)
	| { t: "aec-error"; message: string };

/** 必须携带 1 个 transfer 的帧（单 buffer 载荷）。 */
type WithBuffer<T> = Extract<T, { buffer: ArrayBuffer }>;
/** 必须携带 transfer 的帧（多 buffer 载荷）。 */
type WithBuffers<T> = Extract<T, { buffers: ArrayBuffer[] }>;
/** 禁止携带 transfer 的帧。排除两组 buffer 帧，避免 init 以零 transfer 逃过检查。 */
type Plain<T> = Exclude<T, { buffer: ArrayBuffer } | { buffers: ArrayBuffer[] }>;

/**
 * 类型化 MessagePort：把 transfer 数量规则编进 postMessage 重载。
 * 用重载而非泛型剩余参数，防止跨组联合绕过单 buffer / 多 buffer 约束。
 */
export interface TypedPort<Tx extends { t: string }, Rx extends { t: string }> {
	onmessage: ((ev: MessageEvent<Rx>) => void) | null;
	postMessage(msg: WithBuffer<Tx>, xfer: [buffer: ArrayBuffer]): void;
	postMessage(msg: WithBuffers<Tx>, xfer: ArrayBuffer[]): void;
	postMessage(msg: Plain<Tx>): void;
}

/** worklet 侧视角：发事件、收命令。 */
export type CapturePort = TypedPort<CaptureEvent, CaptureCommand>;
/** 主线程视角：发命令、收事件。 */
export type MainCapturePort = TypedPort<CaptureCommand, CaptureEvent>;
