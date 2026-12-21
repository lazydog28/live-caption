// 跨主线程与 Worker 的运行期音频常量；类型级字面量仍以 workers/protocol.ts 为单一真源。
import type { CaptureSamples, StreamChunkSamples } from "./protocol";

export const SAMPLE_RATE = 16000;
/** Worklet 每块采样数：100ms @ 16kHz。 */
export const CAPTURE_SAMPLES: CaptureSamples = 1600;
/** 流式 Worker 每块输入采样数：600ms @ 16kHz（6 块采音）。 */
export const STREAM_CHUNK_SAMPLES: StreamChunkSamples = 9600;
/** 路由层每攒够多少块采音送出一个流式输入。 */
export const CAPTURE_PER_STREAM_CHUNK = STREAM_CHUNK_SAMPLES / CAPTURE_SAMPLES;
/** 精修 Worker 保留的 PCM 窗口：60s。 */
export const REFINE_WINDOW_SAMPLES = 60 * SAMPLE_RATE;
