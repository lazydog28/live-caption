// 三态字幕行模型：流式文本先暂存，VAD 段确认或超过最大时长时切成 committed 行；
// 复核结果按段区间中点匹配 committed 行，整批替换为按标点切分的 finalized 行。
// 时间单位统一为 ms（相对会话开始）。
import type { EngineMode } from "@/engine/dual-track";

import { segmentCommitted, segmentFinalized, visibleWidth } from "./segmenter.ts";
import type { CaptionLine, SegmentOptions } from "./types.ts";

const midpoint = (line: CaptionLine): number => (line.startMs + line.endMs) / 2;
/** 段文本开头误入的标点（多为上一段句末标点在静音期才输出）。 */
const LEADING_PUNCTUATION_RE = /^[\s，。、；：！？,.;:!?…]+/u;
const TRAILING_PUNCTUATION_RE = /[\s，。、；：！？,.;:!?…]$/u;

export interface StreamingSnapshot {
	text: string;
	startMs: number;
}

export class CaptionModel {
	readonly options: SegmentOptions;
	lines: CaptionLine[] = [];
	private nextId = 1;
	private streamText = "";
	private streamStartMs = 0;
	private streamEndMs = 0;
	/** 已提交音频位置水位线（ms）：早于它的迟到流式文本不再入队。 */
	private committedThroughMs = 0;
	/** 有 VAD 时由 VAD 段末提交，不做单行最长时长硬切。 */
	private vadActive = false;
	/** 行列表变更计数：主线程据此跳过无变化的全量行发布。 */
	private revision = 0;
	/** replace 语义下无 VAD 硬切已提交的快照前缀长度。 */
	private replaceBaseline = 0;

	constructor(options: SegmentOptions) {
		this.options = options;
	}

	/** 切换运行模式：VAD 模式下关闭单行最长时长硬切。 */
	setMode(mode: EngineMode): void {
		this.vadActive = mode !== "streaming";
	}

	/** 行列表变更计数（只读；行内容变化时递增）。 */
	get version(): number {
		return this.revision;
	}

	get streaming(): StreamingSnapshot {
		return { text: this.streamText, startMs: this.streamStartMs };
	}

	/** 调整可见宽度：只影响之后新切分的行；finalize 重写段时按当前宽度重切。 */
	setMaxWidth(maxWidth: number): void {
		this.options.maxWidth = maxWidth;
	}

	/** 调整单行最长时长：只影响之后新切分的行。 */
	setMaxDurationMs(maxDurationMs: number): void {
		this.options.maxDurationMs = maxDurationMs;
	}

	/** 恢复草稿：替换行并推进 id 计数，避免新行与恢复行 key 冲突。 */
	restore(lines: readonly CaptionLine[]): void {
		this.lines = lines.map((line) => ({ ...line }));
		this.streamText = "";
		this.streamStartMs = 0;
		this.streamEndMs = 0;
		this.committedThroughMs = 0;
		this.replaceBaseline = 0;
		for (const line of this.lines) {
			this.nextId = Math.max(this.nextId, line.id + 1);
			this.committedThroughMs = Math.max(this.committedThroughMs, line.endMs);
		}
		this.revision++;
	}

	/** 推进当前流式行的音频覆盖区间（append / replace 共用）。 */
	private extendStreamRange(coveredStartMs: number, coveredEndMs: number): void {
		if (this.streamText === "") {
			this.streamStartMs = Math.max(coveredStartMs, this.committedThroughMs);
			this.streamEndMs = coveredEndMs;
		} else {
			this.streamEndMs = Math.max(this.streamEndMs, coveredEndMs);
		}
	}

	/** 无 VAD 时按最大时长硬切当前流式行；返回是否触发。 */
	private hardSplitIfNeeded(): boolean {
		if (this.vadActive) return false;
		const duration = this.streamEndMs - this.streamStartMs;
		if (duration < this.options.maxDurationMs) return false;
		this.commitLines(this.streamStartMs, this.streamEndMs);
		return true;
	}

	/** 追加流式增量文本（append 语义）；覆盖区间为音频时间。 */
	ingest(text: string, coveredStartMs: number, coveredEndMs: number): void {
		if (text === "" || coveredEndMs <= this.committedThroughMs) return;
		this.extendStreamRange(coveredStartMs, coveredEndMs);
		this.streamText += text;
		this.hardSplitIfNeeded();
	}

	/** 替换当前流式文本（replace 语义：VoxNexus 最优假设快照，可修订）。 */
	ingestReplace(text: string, coveredStartMs: number, coveredEndMs: number): void {
		if (coveredEndMs <= this.committedThroughMs) return;
		const visible = text.length > this.replaceBaseline ? text.slice(this.replaceBaseline) : "";
		if (visible === "") {
			if (this.streamText !== "") {
				this.streamText = "";
				this.streamStartMs = coveredEndMs;
				this.streamEndMs = coveredEndMs;
			}
			return;
		}
		this.extendStreamRange(coveredStartMs, coveredEndMs);
		this.streamText = visible;
		if (this.hardSplitIfNeeded()) this.replaceBaseline = text.length;
	}

	/** 把段文本开头误入的标点回挂到上一行，避免标点串行到下一段。 */
	private reattachLeadingPunctuation(text: string): string {
		const match = LEADING_PUNCTUATION_RE.exec(text);
		if (match === null) return text;
		const lead = match[0].trim();
		const rest = text.slice(match[0].length).trimStart();
		if (lead === "") return rest;
		const previous = this.lines[this.lines.length - 1];
		if (!previous) return rest;
		// finalized 行文本由复核模型决定，不再被流式标点就地改写（可能插到右引号/括号后或重复）。
		if (previous.state !== "committed") return rest;
		if (!TRAILING_PUNCTUATION_RE.test(previous.text)) {
			// 替换行对象而非原地修改：CaptionRow 用 memo 浅比较 line，原地修改不会触发重渲染。
			this.lines[this.lines.length - 1] = { ...previous, text: `${previous.text}${lead}` };
			this.revision++;
		}
		return rest;
	}

	/** VAD 段确认：把当前流式文本按段边界提交为 committed 行。 */
	commitForSegment(segmentId: number, startMs: number, endMs: number, text?: string): void {
		this.committedThroughMs = Math.max(this.committedThroughMs, endMs);
		if (text !== undefined) {
			// replace 语义引擎提供段内精确文本：直接用段边界作为提交区间。
			this.streamText = this.reattachLeadingPunctuation(text);
			this.streamStartMs = startMs;
			this.streamEndMs = Math.max(startMs, endMs);
			this.replaceBaseline = 0;
			this.commitLines(startMs, endMs, segmentId);
			return;
		}
		// 用流式时钟估算的区间（钳制到 VAD 段内）提交剩余文本，避免单行最长时长硬切后的
		// 剩余文本回退到段首造成时间戳重叠/倒序，同时保证中点仍落在段内供复核匹配。
		const estStart = this.streamStartMs;
		const estEnd = Math.max(this.streamEndMs, estStart + 1);
		let from = Math.max(startMs, Math.min(estStart, endMs));
		let to = Math.min(endMs, Math.max(estEnd, from + 1));
		if (to <= from) {
			to = endMs;
			from = Math.max(startMs, endMs - 1);
		}
		this.commitLines(from, to, segmentId);
	}

	/** 停止时提交剩余流式文本，确保导出不丢最后一段。 */
	flushStreaming(audioMs: number): void {
		if (this.streamText !== "") {
			this.commitLines(this.streamStartMs, Math.max(this.streamEndMs, audioMs));
		}
	}

	/** 复核结果覆盖：删除区间中点落在段内的 committed 行，插入重新切分的 finalized 行。 */
	finalize(segmentId: number, startMs: number, endMs: number, text: string): void {
		this.committedThroughMs = Math.max(this.committedThroughMs, endMs);
		const trimmed = text.trim();
		const matched = this.lines.filter(
			(line) => line.state === "committed" && midpoint(line) >= startMs && midpoint(line) <= endMs,
		);
		const matchedIds = new Set(matched.map((line) => line.id));
		const remaining = this.lines.filter((line) => !matchedIds.has(line.id));
		if (trimmed === "") {
			// 复核成功但无文本：整批删除该段覆盖的 committed 行，避免留下未复核残字。
			if (matched.length > 0) {
				this.lines = remaining;
				this.revision++;
			}
			return;
		}

		const pieces = segmentFinalized(trimmed, this.options.maxWidth);
		if (pieces.length === 0) {
			if (matched.length > 0) {
				this.lines = remaining;
				this.revision++;
			}
			return;
		}
		const totalWidth = pieces.reduce((sum, piece) => sum + visibleWidth(piece), 0) || 1;
		const span = Math.max(1, endMs - startMs);
		let cursor = startMs;
		const created: CaptionLine[] = pieces.map((piece) => {
			const pieceSpan = (span * visibleWidth(piece)) / totalWidth;
			const line: CaptionLine = {
				id: this.nextId++,
				state: "finalized",
				text: piece,
				startMs: cursor,
				endMs: cursor + pieceSpan,
				segmentId,
			};
			cursor += pieceSpan;
			return line;
		});

		let insertAt = remaining.findIndex((line) => line.startMs >= startMs);
		if (insertAt === -1) insertAt = remaining.length;
		this.lines = [...remaining.slice(0, insertAt), ...created, ...remaining.slice(insertAt)];
		this.revision++;
	}

	/** 停止时复核超时的段：保留已有行并标记未复核；按段 id 或时间区间匹配。 */
	markUnverified(segmentId: number, startMs?: number, endMs?: number): void {
		let changed = false;
		this.lines = this.lines.map((line) => {
			if (line.state !== "committed" || line.unverified) return line;
			const inRange =
				startMs !== undefined &&
				endMs !== undefined &&
				midpoint(line) >= startMs &&
				midpoint(line) <= endMs;
			if (line.segmentId === segmentId || inRange) {
				changed = true;
				return { ...line, unverified: true };
			}
			return line;
		});
		if (changed) this.revision++;
	}

	private commitLines(startMs: number, endMs: number, segmentId?: number): void {
		const text = this.streamText.trim();
		this.streamText = "";
		this.replaceBaseline = 0;
		if (text === "") return;
		const pieces = segmentCommitted(text, this.options.maxWidth);
		if (pieces.length === 0) return;
		const totalWidth = pieces.reduce((sum, piece) => sum + visibleWidth(piece), 0) || 1;
		const span = Math.max(1, endMs - startMs);
		let cursor = startMs;
		for (const piece of pieces) {
			const pieceSpan = (span * visibleWidth(piece)) / totalWidth;
			this.lines.push({
				id: this.nextId++,
				state: "committed",
				text: piece,
				startMs: cursor,
				endMs: cursor + pieceSpan,
				segmentId,
			});
			cursor += pieceSpan;
		}
		this.revision++;
	}
}
