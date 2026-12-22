// 一次 VoxNexus 流式会话：100ms PCM 帧 → 在线 fbank + 窗口推理 + VAD；
// 每帧恰 1 个 ack，EOF 补 1.5s 静音排空窗口后发 stopped。补尾逻辑只有 finishFinal 一处且幂等。
// VAD 段延迟到流式文本覆盖到段末后发出，并由引擎按 token 时间戳切出段内精确文本。
import { pcmFrameError } from "../../pcm.ts";
import type { PcmPayload } from "../../protocol.ts";
import {
	StreamSessionCore,
	type PendingSegment,
	type StreamSessionEvent,
} from "../session-core.ts";
import type { VadRunner } from "../vad/runner.ts";
import { VOXNEXUS_SEGMENT_TAIL_MS } from "./config.ts";
import type { VoxNexusStreamEngine } from "./stream-engine.ts";

export type VoxNexusStreamSessionEvent = StreamSessionEvent;

export interface VoxNexusStreamSessionDeps {
	engine: VoxNexusStreamEngine;
	/** 未装 VAD 包时为 null（降级：字幕按 7s / final 硬切）。 */
	vad: VadRunner | null;
	emit: (event: VoxNexusStreamSessionEvent) => void;
}

export class VoxNexusStreamSession extends StreamSessionCore {
	private readonly engine: VoxNexusStreamEngine;
	private readonly vad: VadRunner | null;
	/** 最近一次发给主线程的 replace 文本快照，用于跳过 EOF 重复快照。 */
	private lastSnapshotText = "";
	private lastCommittedEndMs = 0;
	private finalized = false;

	constructor(session: number, deps: VoxNexusStreamSessionDeps) {
		super(session, deps.emit, VOXNEXUS_SEGMENT_TAIL_MS);
		this.engine = deps.engine;
		this.vad = deps.vad;
	}

	protected commitSegment(segment: PendingSegment): string {
		const nextStartMs =
			this.peekPendingSegment()?.startMs ?? this.vad?.openSegmentStartMs() ?? null;
		const text = this.engine.commitSegment(segment.endMs, nextStartMs);
		this.lastSnapshotText = "";
		this.lastCommittedEndMs = segment.endMs;
		return text;
	}

	// 段提交后把已解码但属于后续音频的文本立即重新展示，避免等下一窗口才出字；
	// 停止强制排空或 EOF 阶段提交段后也要重发，否则剩余 token 会随流式文本被清空而丢失。
	protected override afterSegmentsFlushed(committed: boolean): void {
		if (!committed) return;
		const remaining = this.engine.currentText();
		if (remaining === "") return;
		const coveredStartMs = Math.min(this.lastCommittedEndMs, this.coveredThroughMs);
		const coveredEndMs = Math.max(this.coveredThroughMs, this.lastCommittedEndMs + 1);
		this.lastSnapshotText = remaining;
		this.emit({
			t: "result",
			session: this.session,
			kind: "text",
			text: remaining,
			textMode: "replace",
			coveredStartMs,
			coveredEndMs,
			frames: 0,
			lastChunk: false,
			final: this.finalized,
			ms: 0,
		});
	}

	private async drainWindows(final: boolean): Promise<void> {
		for (;;) {
			const result = await this.engine.decodeNextWindow(final);
			if (!result) break;
			this.coveredThroughMs = Math.max(this.coveredThroughMs, result.coveredEndMs);
			this.lastSnapshotText = result.text;
			this.emit({
				t: "result",
				session: this.session,
				kind: "inference",
				text: result.text,
				textMode: "replace",
				coveredStartMs: result.coveredStartMs,
				coveredEndMs: result.coveredEndMs,
				frames: result.frames,
				lastChunk: result.lastChunk,
				final: result.final,
				ms: result.ms,
			});
			this.flushCoveredSegments(false);
		}
	}

	/** 补尾（唯一一处）：追加 1.5s 静音 → 排空窗口 → 最终快照。幂等。 */
	private async finishFinal(): Promise<void> {
		if (this.finalized) return;
		this.finalized = true;
		this.engine.appendTailSilence();
		await this.drainWindows(true);
		const tail = this.engine.finalizeText();
		const previousCovered = this.coveredThroughMs;
		this.coveredThroughMs = Math.max(previousCovered, tail.coveredEndMs);
		if (tail.text !== this.lastSnapshotText) {
			this.lastSnapshotText = tail.text;
			this.emit({
				t: "result",
				session: this.session,
				kind: "text",
				text: tail.text,
				textMode: "replace",
				coveredStartMs: Math.min(previousCovered, tail.coveredEndMs),
				coveredEndMs: tail.coveredEndMs,
				frames: 0,
				lastChunk: true,
				final: true,
				ms: 0,
			});
		}
		this.flushCoveredSegments(false);
	}

	/**
	 * 处理一块 100ms PCM：喂在线 fbank → 排空可用窗口（final 帧追加静音补尾）→ 逐帧跑 VAD。
	 * 先推理后 VAD 使同帧 result 先于 segment 发出，段末尾字随该段提交。恰回 1 个 ack。
	 */
	async push(frame: PcmPayload): Promise<void> {
		if (this.closed) {
			this.emit({ t: "ack", session: this.session });
			return;
		}
		const frameError = pcmFrameError(frame);
		if (frameError !== null) {
			this.fail("unknown", new Error(frameError));
			this.emit({ t: "ack", session: this.session });
			return;
		}
		const int16 = new Int16Array(frame.buffer, 0, frame.sampleCount);
		try {
			const float = this.toFloat(int16);
			this.engine.accept(float);
			await this.drainWindows(false);
			if (frame.final) await this.finishFinal();
			if (this.vad) this.enqueueSegments(await this.vad.process(float, frame.final));
		} catch (error) {
			this.fail("inference", error);
			this.emit({ t: "ack", session: this.session });
			return;
		}
		this.emit({ t: "ack", session: this.session });
	}

	/** 收尾：兜底补尾 + VAD 未闭合尾段 → stopped。 */
	async stop(): Promise<void> {
		const wasOpen = !this.closed;
		if (wasOpen) {
			try {
				await this.finishFinal();
			} catch (error) {
				this.fail("inference", error);
			}
		}
		if (wasOpen && this.vad) {
			try {
				this.enqueueSegments(await this.vad.process(new Float32Array(0), true));
			} catch (error) {
				this.fail("inference", error);
			}
		}
		if (wasOpen) this.flushCoveredSegments(true);
		this.closed = true;
		this.emit({ t: "stopped", session: this.session });
	}

	dispose(): void {
		this.closed = true;
		this.finalized = true;
		this.clearPendingSegments();
	}
}
