// 双轨协调器：统一停止时序、复核宽限、故障收尾与路由门控，框架无关。
// 路由门控保证精修轨只接收流式引擎已接收的帧，两 Worker 采样时钟保持同原点。
import type { PcmPayload } from "../../workers/protocol";

/** 运行模式：仅流式 / 流式 + VAD / 完整双轨。 */
export type EngineMode = "streaming" | "vad" | "dual";

export interface InstalledBundles {
	vad: boolean;
	refine: boolean;
}

/**
 * 降级门控：复核包依赖 VAD 包才有意义；refineEnabled=false 可显式关闭精修轨。
 * 无流式模型由装载层提前处理为 unavailable，不属于运行模式。
 */
export function resolveEngineMode(installed: InstalledBundles, refineEnabled: boolean): EngineMode {
	if (refineEnabled && installed.refine && installed.vad) return "dual";
	return installed.vad ? "vad" : "streaming";
}

/** 引擎 stopped 后等待已排队复核完成的宽限。 */
export const REFINE_GRACE_MS = 5000;
/** 引擎迟迟不 stopped 时的长兜底；背压排空可能远超过宽限。 */
export const STOP_FALLBACK_MS = 60_000;

/** 流式轨：push 返回是否接收（背压在客户端内）。 */
export interface EngineTrack {
	start(): void;
	push(chunk: PcmPayload): boolean;
	stop(): void;
}

export interface SegmentRange {
	segmentId: number;
	startMs: number;
	endMs: number;
}

/** 精修轨：未装复核包或被显式关闭时为 null。 */
export interface RefineTrack {
	start(): void;
	push(chunk: PcmPayload): void;
	segment(segment: SegmentRange): void;
	stop(): void;
}

export interface DualTrackDeps {
	engine: EngineTrack;
	refine: RefineTrack | null;
	/** 宽限到期 / 故障收尾：存在复核轨时把未复核段标未复核；始终提交剩余流式文本并落盘。 */
	onGraceExpired: (hadRefine: boolean) => void;
}

export class DualTrack {
	private readonly engine: EngineTrack;
	private readonly refine: RefineTrack | null;
	private readonly onGraceExpired: (hadRefine: boolean) => void;
	/** 唯一未到期定时器句柄：60s 兜底与 5s 宽限互相取代。 */
	private timer: number | null = null;
	/** 收尾阶段：避免重复 stop 覆盖已到位的宽限定时器。 */
	private phase: "idle" | "stopping" | "stopped" = "idle";
	/** onGraceExpired 只触发一次（宽限到期与故障收尾共用）。 */
	private finalized = false;

	constructor(deps: DualTrackDeps) {
		this.engine = deps.engine;
		this.refine = deps.refine;
		this.onGraceExpired = deps.onGraceExpired;
	}

	private clearTimer(): void {
		if (this.timer !== null) {
			window.clearTimeout(this.timer);
			this.timer = null;
		}
	}

	private arm(delayMs: number): void {
		this.clearTimer();
		this.timer = window.setTimeout(() => {
			this.timer = null;
			this.finalizeNow();
		}, delayMs);
	}

	/** 新一轮会话：撤销残留定时器并启动两轨。 */
	start(): void {
		this.clearTimer();
		this.phase = "idle";
		this.finalized = false;
		this.engine.start();
		this.refine?.start();
	}

	/** 路由门控：仅当流式引擎接收该帧时才转发精修轨。 */
	push(chunk: PcmPayload): boolean {
		// 引擎轨取得原 buffer 所有权；精修轨需要副本，必须在引擎轨 postMessage 转移前复制。
		const refineCopy = this.refine ? { ...chunk, buffer: chunk.buffer.slice(0) } : null;
		const accepted = this.engine.push(chunk);
		if (accepted && refineCopy) this.refine?.push(refineCopy);
		return accepted;
	}

	/** VAD 段转发给精修轨。 */
	segment(segment: SegmentRange): void {
		this.refine?.segment(segment);
	}

	/** 请求收尾：流式轨排空并 finalize，同时挂长兜底。 */
	stop(): void {
		if (this.phase !== "idle") return;
		this.phase = "stopping";
		this.engine.stop();
		this.arm(STOP_FALLBACK_MS);
	}

	/** 引擎 stopped：宽限从此刻起算并取代长兜底。 */
	engineStopped(): void {
		if (this.phase === "stopped") return;
		this.phase = "stopped";
		this.arm(REFINE_GRACE_MS);
	}

	/** 故障 / 卸载收尾：立即停止精修轨并触发一次未复核标记与落盘。 */
	finalizeNow(): void {
		if (this.finalized) return;
		this.finalized = true;
		this.clearTimer();
		this.phase = "stopped";
		// 固定顺序：先停精修轨（不再有新的 finalized），再标记未复核。
		// 停轨失败不能吞掉标记与落盘。
		try {
			this.refine?.stop();
		} catch {
			// 精修 Worker 已不可用。
		}
		this.onGraceExpired(this.refine !== null);
	}

	/** 卸载 / 重建：撤销未到期的定时器。 */
	reset(): void {
		this.phase = "idle";
		this.finalized = false;
		this.clearTimer();
	}
}
