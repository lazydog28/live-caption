// PCM 帧边界校验（流式与精修 Worker 共用）。
import type { PcmPayload } from "./protocol.ts";

/** 字节数与采样数不符时返回错误详情；正常返回 null。 */
export function pcmFrameError(frame: PcmPayload): string | null {
	return frame.buffer.byteLength === frame.sampleCount * 2
		? null
		: `pcm 帧字节数不符：${frame.buffer.byteLength} ≠ ${frame.sampleCount}×2`;
}
