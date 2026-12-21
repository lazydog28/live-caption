// 下载分片与续传的纯逻辑，不依赖浏览器 API。

/** 单文件不超过此大小时走单次 GET，不分片。 */
export const SINGLE_GET_THRESHOLD = 16 * 1024 * 1024;
/** 多段下载时每段的目标大小。 */
export const TARGET_SEGMENT_BYTES = 32 * 1024 * 1024;
export const MIN_SEGMENTS = 4;
export const MAX_SEGMENTS = 8;

/** 闭区间字节范围，与 HTTP Range 一致。 */
export interface Segment {
	start: number;
	end: number;
}

export function segmentLength(segment: Segment): number {
	return segment.end - segment.start + 1;
}

/** 按总字节数规划分片：结果覆盖 [0, totalBytes) 且互不重叠。 */
export function planSegments(totalBytes: number): Segment[] {
	if (!Number.isInteger(totalBytes) || totalBytes <= 0) {
		throw new RangeError(`totalBytes 必须是正整数，收到 ${totalBytes}`);
	}
	if (totalBytes <= SINGLE_GET_THRESHOLD) {
		return [{ start: 0, end: totalBytes - 1 }];
	}
	const count = Math.min(
		MAX_SEGMENTS,
		Math.max(MIN_SEGMENTS, Math.ceil(totalBytes / TARGET_SEGMENT_BYTES)),
	);
	const segmentBytes = Math.ceil(totalBytes / count);
	const segments: Segment[] = [];
	for (let start = 0; start < totalBytes; start += segmentBytes) {
		segments.push({ start, end: Math.min(start + segmentBytes, totalBytes) - 1 });
	}
	return segments;
}

export type ResumeAction = "skip" | "continue" | "restart";

/** 根据 part 已有字节数与应有字节数决定续传动作。 */
export function resumeAction(haveBytes: number, expectedBytes: number): ResumeAction {
	if (haveBytes === expectedBytes) return "skip";
	if (haveBytes > 0 && haveBytes < expectedBytes) return "continue";
	// 空文件或长度越界（part 损坏/远端文件变化）均从 0 重写。
	return "restart";
}
