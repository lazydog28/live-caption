// 一次流式会话的状态与事件序列：攒块缓冲 / FeatureStream / InferencePipeline / VadRunner /
// 段计数器 / 代际。对外只有 push(pcm) / stop() / dispose()，事件经注入的 emit 发出。
// 补尾逻辑只有 flushTail 一处，push(final) 与 stop() 共用，靠 FeatureStream.isFinalized 保证幂等。
import { SAMPLE_RATE, STREAM_CHUNK_SAMPLES } from "../audio-constants.ts";
import { pcmFrameError } from "../pcm.ts";
import type { PcmPayload } from "../protocol.ts";
import type { EncoderInput, FeatureStream } from "./frontend/stream.ts";
import type { InferencePipeline } from "./inference/pipeline.ts";
import { StreamSessionCore, type PendingSegment, type StreamSessionEvent } from "./session-core.ts";
import type { VadRunner } from "./vad/runner.ts";

export type { StreamSessionEvent };

export interface StreamSessionDeps {
	stream: FeatureStream;
	pipeline: InferencePipeline;
	/** 未装 VAD 包时为 null（降级：字幕按 7s / final 硬切）。 */
	vad: VadRunner | null;
	emit: (event: StreamSessionEvent) => void;
}

export class StreamSession extends StreamSessionCore {
	private readonly stream: FeatureStream;
	private readonly pipeline: InferencePipeline;
	private readonly vad: VadRunner | null;
	/** 流式攒块缓冲（[-1,1] float32）。 */
	private readonly accumulator = new Float32Array(STREAM_CHUNK_SAMPLES);
	private accumulated = 0;
	private acceptedSamples = 0;

	constructor(session: number, deps: StreamSessionDeps) {
		super(session, deps.emit);
		this.stream = deps.stream;
		this.pipeline = deps.pipeline;
		this.vad = deps.vad;
	}

	protected onFailed(): void {
		this.accumulated = 0;
	}

	protected commitSegment(_segment: PendingSegment): undefined {
		return undefined;
	}

	/** 逐 encoder 输入推理；每个输入恰 1 个 result，ms 只量该次推理。 */
	private async runInputs(inputs: readonly EncoderInput[], final: boolean): Promise<void> {
		for (const input of inputs) {
			const totalMs = (this.acceptedSamples * 1000) / SAMPLE_RATE;
			const coveredEndMs = input.lastChunk
				? Math.max(totalMs, input.coveredStartMs)
				: Math.min(totalMs, input.coveredEndMs);
			const coveredStartMs = Math.max(0, Math.min(coveredEndMs, input.coveredStartMs));
			this.coveredThroughMs = Math.max(this.coveredThroughMs, coveredEndMs);
			const startedAt = performance.now();
			const { text } = await this.pipeline.run(input);
			this.emit({
				t: "result",
				session: this.session,
				kind: "inference",
				text,
				textMode: "append",
				coveredStartMs,
				coveredEndMs,
				frames: input.frames,
				lastChunk: input.lastChunk,
				final,
				ms: performance.now() - startedAt,
			});
			this.flushCoveredSegments(false);
		}
	}

	/**
	 * 补尾（唯一一处）：攒块余量非空则送余量，否则送空输入走短尾快捷路径。
	 * stream 已 finalized 时 no-op —— push(final) 与 stop() 都调它，不会重复补尾。
	 */
	private async flushTail(): Promise<void> {
		if (this.stream.isFinalized) return;
		const samples =
			this.accumulated > 0 ? this.accumulator.subarray(0, this.accumulated) : new Float32Array(0);
		this.accumulated = 0;
		await this.runInputs(this.stream.push(samples, true), true);
	}

	/** 攒满一块就送 FeatureStream；直接复用持久缓冲（FeatureStream 同步拷走输入）。 */
	private async accumulate(float: Float32Array): Promise<void> {
		let offset = 0;
		while (offset < float.length) {
			const room = STREAM_CHUNK_SAMPLES - this.accumulated;
			const take = Math.min(room, float.length - offset);
			this.accumulator.set(float.subarray(offset, offset + take), this.accumulated);
			this.accumulated += take;
			offset += take;
			if (this.accumulated === STREAM_CHUNK_SAMPLES) {
				this.accumulated = 0;
				await this.runInputs(this.stream.push(this.accumulator, false), false);
			}
		}
	}

	/**
	 * 处理一块 100ms PCM：① 攒 600ms 喂流式推理（final 帧补尾）；② 逐帧跑 VAD；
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
		this.acceptedSamples += frame.sampleCount;
		try {
			const float = this.toFloat(int16);
			await this.accumulate(float);
			if (frame.final) await this.flushTail();
			if (this.vad) this.enqueueSegments(await this.vad.process(float, frame.final));
		} catch (error) {
			this.fail("inference", error);
			this.emit({ t: "ack", session: this.session });
			return;
		}
		this.emit({ t: "ack", session: this.session });
	}

	/** 收尾：兜底补尾 + VAD 未闭合尾段（字幕层据此强制复核）→ stopped。 */
	async stop(): Promise<void> {
		const wasOpen = !this.closed;
		if (wasOpen) {
			try {
				await this.flushTail();
			} catch (error) {
				this.fail("inference", error);
			}
		}
		// 补尾失败也要把 VAD 尾段发出来。
		if (wasOpen && this.vad) {
			try {
				this.enqueueSegments(await this.vad.process(new Float32Array(0), true));
			} catch (error) {
				this.fail("inference", error);
			}
		}
		if (wasOpen) this.flushCoveredSegments(true);
		this.closed = true;
		this.accumulated = 0;
		this.emit({ t: "stopped", session: this.session });
	}

	/** 丢弃会话状态（dispose / 重建）；不发事件。 */
	dispose(): void {
		this.closed = true;
		this.accumulated = 0;
		this.clearPendingSegments();
	}
}
