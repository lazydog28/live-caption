// 三态字幕行：streaming（流式临时）→ committed（已提交未复核）→ finalized（复核后）。
export type CaptionState = "streaming" | "committed" | "finalized";

export interface CaptionLine {
	id: number;
	state: CaptionState;
	text: string;
	/** 行对应的音频区间（ms，相对会话开始）。 */
	startMs: number;
	endMs: number;
	/** 定稿行对应的 VAD 段 id。 */
	segmentId?: number;
	/** committed 行在停止时未能完成复核：保留流式文本并标记。 */
	unverified?: boolean;
}

export interface SegmentOptions {
	/** 可见宽度上限：CJK 字符记 1，拉丁/数字记 0.5。 */
	maxWidth: number;
	/** committed 行跨越的最长音频时长（ms）。 */
	maxDurationMs: number;
}
