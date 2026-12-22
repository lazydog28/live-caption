// 一次精修会话：拥有段 PCM 窗口、整段复核执行器（SenseVoice / VoxNexus offline）与会话代际。
// 窗口的绝对采样偏移与流式 Worker 的 VAD 时钟同原点（主线程保证两 Worker 收到相同 PCM 帧）。
import { SAMPLE_RATE } from "../audio-constants.ts";
import { pcmFrameError } from "../pcm.ts";
import type { PcmPayload } from "../protocol.ts";
import { PcmWindow } from "./pcm-window.ts";
import type { RefineEvent } from "./protocol.ts";

export type RefineSessionEvent = Extract<RefineEvent, { t: "finalized" | "stopped" | "error" }>;

/** 整段复核执行器：SenseVoice CTC 与 VoxNexus offline transducer 共用该接口。 */
export interface SegmentTranscriber {
	transcribe(samples: Float32Array): Promise<string>;
}

export interface RefineSessionDeps {
	runner: SegmentTranscriber;
	emit: (event: RefineSessionEvent) => void;
}

export class RefineSession {
	readonly session: number;
	private readonly runner: SegmentTranscriber;
	private readonly window = new PcmWindow();
	private readonly emit: (event: RefineSessionEvent) => void;
	private closed = false;

	constructor(session: number, deps: RefineSessionDeps) {
		this.session = session;
		this.runner = deps.runner;
		this.emit = deps.emit;
	}

	/** 入窗一块 PCM；复核只由 segment 触发。 */
	append(frame: PcmPayload): void {
		if (this.closed) return;
		const frameError = pcmFrameError(frame);
		if (frameError !== null) {
			this.closed = true;
			this.emit({ t: "error", session: this.session, code: "unknown", detail: frameError });
			return;
		}
		this.window.append(new Int16Array(frame.buffer, 0, frame.sampleCount));
	}

	/** 按 VAD 段边界切片并整段复核；代际不匹配或空段直接忽略。 */
	async segment(frame: {
		session: number;
		segmentId: number;
		startMs: number;
		endMs: number;
	}): Promise<void> {
		if (this.closed || frame.session !== this.session) return;
		const startSample = Math.round((frame.startMs / 1000) * SAMPLE_RATE);
		const endSample = Math.round((frame.endMs / 1000) * SAMPLE_RATE);
		const samples = this.window.slice(startSample, endSample);
		if (samples.length === 0) return;
		// 推理失败向上抛，由 Worker 串行链统一发 error。
		const text = await this.runner.transcribe(samples);
		this.emit({
			t: "finalized",
			session: this.session,
			segmentId: frame.segmentId,
			startMs: frame.startMs,
			endMs: frame.endMs,
			text,
		});
	}

	stop(): void {
		this.closed = true;
		this.window.clear();
		this.emit({ t: "stopped", session: this.session });
	}

	dispose(): void {
		this.closed = true;
		this.window.clear();
	}
}
