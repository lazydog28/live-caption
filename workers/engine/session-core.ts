// 流式会话公共骨架：Int16→Float32 转换、错误约定、延迟 VAD 段队列与段事件发射。
// 子类只负责引擎输入（paraformer / VoxNexus）与各自的补尾/提交语义。
import { describeError } from "../ort/errors.ts";
import type { EngineErrorCode, EngineEvent } from "./protocol.ts";

/** 会话对外的事件（已带代际与段序号）；Worker 侧只做 postMessage 透传。 */
export type StreamSessionEvent = Extract<
	EngineEvent,
	{ t: "ack" | "result" | "segment" | "stopped" | "error" }
>;

export interface PendingSegment {
	startMs: number;
	endMs: number;
}

export abstract class StreamSessionCore {
	readonly session: number;
	protected readonly emit: (event: StreamSessionEvent) => void;
	protected closed = false;
	/** 流式文本已覆盖到的音频位置（ms）：早于它的 VAD 段可以提交。 */
	protected coveredThroughMs = 0;
	protected segmentCounter = 0;
	private frameScratch = new Float32Array(0);
	private pendingSegments: PendingSegment[] = [];
	private pendingHead = 0;
	/** 段末提交前额外等待的静音尾窗（ms）；0 表示流式文本覆盖到段末即可提交。 */
	private readonly segmentLagMs: number;

	protected constructor(
		session: number,
		emit: (event: StreamSessionEvent) => void,
		segmentLagMs = 0,
	) {
		this.session = session;
		this.emit = emit;
		this.segmentLagMs = segmentLagMs;
	}

	protected toFloat(int16: Int16Array): Float32Array {
		if (this.frameScratch.length < int16.length) {
			this.frameScratch = new Float32Array(int16.length);
		}
		const out = this.frameScratch.subarray(0, int16.length);
		for (let i = 0; i < int16.length; i++) out[i] = int16[i] / 32768;
		return out;
	}

	protected fail(code: EngineErrorCode, error: unknown): void {
		this.closed = true;
		this.clearPendingSegments();
		this.onFailed();
		this.emit({ t: "error", session: this.session, code, detail: describeError(error) });
	}

	/** 失败时的子类清理钩子。 */
	protected onFailed(): void {}

	/** 段入队；覆盖到段末（含静音尾窗）后由 flushCoveredSegments 提交。 */
	protected enqueueSegments(segments: readonly PendingSegment[]): void {
		for (const segment of segments) {
			this.pendingSegments.push({ startMs: segment.startMs, endMs: segment.endMs });
		}
		this.flushCoveredSegments(false);
	}

	/** 队首待提交段（当前提交中的段已出队后调用，用于取下一段起点）。 */
	protected peekPendingSegment(): PendingSegment | null {
		return this.pendingSegments[this.pendingHead] ?? null;
	}

	protected flushCoveredSegments(force: boolean): void {
		let committed = false;
		while (this.pendingHead < this.pendingSegments.length) {
			const next = this.pendingSegments[this.pendingHead];
			if (!force && next.endMs + this.segmentLagMs > this.coveredThroughMs) break;
			this.pendingHead++;
			const text = this.commitSegment(next);
			committed = true;
			const event = {
				t: "segment" as const,
				session: this.session,
				segmentId: this.segmentCounter++,
				startMs: next.startMs,
				endMs: next.endMs,
			};
			this.emit(text === undefined ? event : { ...event, text });
		}
		if (this.pendingHead >= this.pendingSegments.length) {
			this.pendingSegments = [];
			this.pendingHead = 0;
		} else if (this.pendingHead > 64) {
			this.pendingSegments = this.pendingSegments.slice(this.pendingHead);
			this.pendingHead = 0;
		}
		this.afterSegmentsFlushed(committed);
	}

	/** 段队列排空后的钩子（VoxNexus 据此重发剩余流式文本快照）。 */
	protected afterSegmentsFlushed(_committed: boolean): void {}

	protected clearPendingSegments(): void {
		this.pendingSegments = [];
		this.pendingHead = 0;
	}

	/** 提交单个段：返回段内精确文本（replace 语义引擎）或 undefined（由主线程用流式文本补齐）。 */
	protected abstract commitSegment(segment: PendingSegment): string | undefined;
}
