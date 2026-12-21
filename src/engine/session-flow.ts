// 会话与背压状态机：纯逻辑，协议事件进、发送意图出。
// 会话态 closed → accepting → draining → stopSent；精修轨复用 backpressure=false 无背压子集。
// 同时维护已处理音频位置（音频时钟），供字幕时间轴与 VAD/复核段边界对齐。
import { SAMPLE_RATE } from "../../workers/audio-constants.ts";
import type { PcmPayload } from "../../workers/protocol";

export type SessionPhase = "closed" | "accepting" | "draining" | "stopSent";

/** 状态机输出的发送意图，由客户端 adapter 负责 transfer 与 postMessage。 */
export type SendIntent =
	| { t: "start"; session: number }
	| { t: "pcm"; payload: PcmPayload }
	| { t: "stop" };

export interface PushOutcome {
	accepted: boolean;
	intents: SendIntent[];
	/** 积压超限自动停收货时的提示文案；其他情况为 null。 */
	notice: string | null;
}

export interface SessionFlowOptions {
	/** false = 无背压模式（精修轨只需要顺序入窗，不需要 ack 配额）。 */
	backpressure?: boolean;
	/** 积压上限（帧）：300 × 100ms ≈ 30s。 */
	maxBacklog?: number;
}

/** 积压上限（帧）：300 帧 100ms 音频约 30 秒。 */
export const MAX_BACKLOG = 300;

export const BACKLOG_NOTICE = "推理积压超过 30s，已停止收音，正在补完已录内容。";

export class SessionFlow {
	private phase: SessionPhase = "closed";
	private inFlight = false;
	/** 单调递增会话代际；0 表示尚未 start。 */
	private generation = 0;
	private counter = 0;
	private readonly pending: PcmPayload[] = [];
	private readonly backpressure: boolean;
	private readonly maxBacklog: number;
	/** 已收到 ack 的采样数。 */
	private processedSamples = 0;
	/** 队首在飞帧的采样数；事件到达时 worker 正在处理该帧。 */
	private inFlightSamples = 0;

	constructor(options: SessionFlowOptions = {}) {
		this.backpressure = options.backpressure ?? true;
		this.maxBacklog = options.maxBacklog ?? MAX_BACKLOG;
	}

	get currentPhase(): SessionPhase {
		return this.phase;
	}

	get currentGeneration(): number {
		return this.generation;
	}

	/** 音频时钟（ms）：已 ack 采样 + 队首在飞帧，避免主线程预读队列使时间轴超前。 */
	get audioMs(): number {
		return ((this.processedSamples + this.inFlightSamples) * 1000) / SAMPLE_RATE;
	}

	/** 事件代际守卫：丢弃旧会话迟到的 started / result / segment / stopped。 */
	isCurrent(session: number): boolean {
		return session === this.generation;
	}

	/** error 可能来自 init 阶段而没有 session；旧代际的错误不能误杀新会话。 */
	isStaleError(session: number | undefined): boolean {
		return session !== undefined && session !== this.generation;
	}

	private resetQueue(): void {
		this.pending.length = 0;
		this.inFlight = false;
		this.phase = "closed";
	}

	/** 同一时刻仅放行一帧；队列已空且处于 draining 时发出 stop。 */
	private pump(): SendIntent[] {
		if (this.phase === "closed" || this.phase === "stopSent") return [];
		if (this.inFlight) return [];
		const next = this.pending.shift();
		if (next) {
			this.inFlight = true;
			this.inFlightSamples = next.sampleCount;
			return [{ t: "pcm", payload: next }];
		}
		if (this.phase === "draining") {
			this.phase = "stopSent";
			return [{ t: "stop" }];
		}
		return [];
	}

	/** 开始新会话；重复调用会递增代际，旧会话的迟到事件随即失效。 */
	start(): SendIntent[] {
		this.resetQueue();
		this.processedSamples = 0;
		this.inFlightSamples = 0;
		this.phase = "accepting";
		this.generation = ++this.counter;
		return [{ t: "start", session: this.generation }];
	}

	/**
	 * 接收一块 PCM 并转移所有权：调用方不得再读写 payload.buffer（双轨由 DualTrack 分发副本）。
	 * draining 期间仅放行最后一块（final），避免背压停收货时丢掉 worklet 的尾块。
	 */
	push(payload: PcmPayload): PushOutcome {
		const canAccept = this.phase === "accepting" || (this.phase === "draining" && payload.final);
		if (!canAccept) return { accepted: false, intents: [], notice: null };

		if (!this.backpressure) {
			return { accepted: true, intents: [{ t: "pcm", payload }], notice: null };
		}

		this.pending.push(payload);
		let notice: string | null = null;
		if (this.pending.length >= this.maxBacklog && this.phase === "accepting") {
			notice = BACKLOG_NOTICE;
			this.phase = "draining";
		}
		return { accepted: true, intents: this.pump(), notice };
	}

	/** 幂等收尾：先排空 pending 再发 stop。 */
	stop(): SendIntent[] {
		if (this.phase !== "accepting") return [];
		if (!this.backpressure) {
			this.phase = "stopSent";
			return [{ t: "stop" }];
		}
		this.phase = "draining";
		return this.pump();
	}

	/** 收到 ack：释放 inFlight、推进音频时钟并放行下一帧。 */
	onAck(): SendIntent[] {
		if (!this.backpressure) return [];
		this.inFlight = false;
		this.processedSamples += this.inFlightSamples;
		this.inFlightSamples = 0;
		return this.pump();
	}

	/** 收尾 / 故障 / dispose：清空队列回到 closed（音频时钟保留至下次 start）。 */
	reset(): void {
		this.resetQueue();
	}
}
