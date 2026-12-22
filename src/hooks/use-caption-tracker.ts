// 三态字幕的 React 接线：只维护 CaptionModel 并发布三态行；音频时钟与宽限时序由引擎层负责。
import { useCallback, useEffect, useRef, useState } from "react";

import { CaptionModel, type StreamingSnapshot } from "@/caption/model";
import type { CaptionLine } from "@/caption/types";
import type { EngineMode } from "@/engine/dual-track";
import type { EngineResultFrame, EngineSegmentFrame, RefineFinalizedFrame } from "@/engine/types";

/** 句级草稿落盘节流间隔；停止 / 宽限 / 卸载 / pagehide 时强制立即落盘。 */
const PERSIST_INTERVAL_MS = 1000;
const EMPTY_STREAMING: StreamingSnapshot = { text: "", startMs: 0 };

export interface CaptionTrackerOptions {
	/** 行宽（可见宽度）；运行时变更只影响之后新切分的行。 */
	maxWidth: number;
	/** 纯流式降级模式下单行最长时长（ms）；运行时变更只影响之后新切分的行。 */
	maxDurationMs: number;
	/** 行变化后的持久化回调。 */
	onPersist?: (lines: readonly CaptionLine[]) => void;
}

export interface CaptionTrackerResult {
	lines: CaptionLine[];
	streaming: StreamingSnapshot;
	setEngineMode: (mode: EngineMode) => void;
	onResult: (frame: EngineResultFrame) => void;
	onSegment: (frame: EngineSegmentFrame) => void;
	onFinalized: (frame: RefineFinalizedFrame) => void;
	onStopped: (audioMs: number) => void;
	expireGrace: (audioMs: number, markUnverified: boolean) => void;
	reset: () => void;
	restore: (lines: readonly CaptionLine[]) => void;
}

function createModel(maxWidth: number, maxDurationMs: number): CaptionModel {
	return new CaptionModel({ maxWidth, maxDurationMs });
}

export function useCaptionTracker(options: CaptionTrackerOptions): CaptionTrackerResult {
	const [lines, setLines] = useState<CaptionLine[]>([]);
	const [streaming, setStreaming] = useState<StreamingSnapshot>(EMPTY_STREAMING);

	const optionsRef = useRef(options);
	const modelRef = useRef<CaptionModel>(createModel(options.maxWidth, options.maxDurationMs));
	/** 上次发布的行列表 revision，用于跳过无变化的全量行发布。 */
	const publishedRevisionRef = useRef(-1);
	const publishedStreamingRef = useRef<StreamingSnapshot>(EMPTY_STREAMING);
	const pendingSegmentsRef = useRef(new Map<number, { startMs: number; endMs: number }>());
	const persistTimerRef = useRef<number | null>(null);

	useEffect(() => {
		optionsRef.current = options;
	});

	useEffect(() => {
		modelRef.current.setMaxWidth(options.maxWidth);
	}, [options.maxWidth]);

	useEffect(() => {
		modelRef.current.setMaxDurationMs(options.maxDurationMs);
	}, [options.maxDurationMs]);

	/** 发布快照：行按 revision、流式文本按内容去重，避免每帧全量重渲染。 */
	const publish = useCallback(() => {
		const current = modelRef.current;
		if (current.version !== publishedRevisionRef.current) {
			publishedRevisionRef.current = current.version;
			setLines([...current.lines]);
		}
		const next = current.streaming;
		const previous = publishedStreamingRef.current;
		if (next.text !== previous.text || next.startMs !== previous.startMs) {
			publishedStreamingRef.current = next;
			setStreaming(next);
		}
	}, []);

	const clearPersistTimer = useCallback(() => {
		if (persistTimerRef.current !== null) {
			window.clearTimeout(persistTimerRef.current);
			persistTimerRef.current = null;
		}
	}, []);

	const persist = useCallback(() => {
		optionsRef.current.onPersist?.(modelRef.current.lines);
	}, []);

	/** 立即落盘（取消待触发的节流定时器）。 */
	const persistNow = useCallback(() => {
		clearPersistTimer();
		persist();
	}, [clearPersistTimer, persist]);

	/** 句级复核结果节流落盘，避免每个段都整表写 IndexedDB。 */
	const schedulePersist = useCallback(() => {
		if (persistTimerRef.current !== null) return;
		persistTimerRef.current = window.setTimeout(() => {
			persistTimerRef.current = null;
			persist();
		}, PERSIST_INTERVAL_MS);
	}, [persist]);

	useEffect(() => {
		const flush = (): void => {
			if (optionsRef.current.onPersist) persistNow();
		};
		window.addEventListener("pagehide", flush);
		return () => window.removeEventListener("pagehide", flush);
	}, [persistNow]);

	useEffect(() => () => clearPersistTimer(), [clearPersistTimer]);

	const setEngineMode = useCallback((mode: EngineMode) => {
		modelRef.current.setMode(mode);
	}, []);

	const onResult = useCallback(
		(frame: EngineResultFrame) => {
			const model = modelRef.current;
			if (frame.textMode === "replace") {
				model.ingestReplace(frame.text, frame.coveredStartMs, frame.coveredEndMs);
			} else {
				model.ingest(frame.text, frame.coveredStartMs, frame.coveredEndMs);
			}
			publish();
		},
		[publish],
	);

	const onSegment = useCallback(
		(frame: EngineSegmentFrame) => {
			pendingSegmentsRef.current.set(frame.segmentId, {
				startMs: frame.startMs,
				endMs: frame.endMs,
			});
			modelRef.current.commitForSegment(frame.segmentId, frame.startMs, frame.endMs, frame.text);
			publish();
		},
		[publish],
	);

	const onFinalized = useCallback(
		(frame: RefineFinalizedFrame) => {
			pendingSegmentsRef.current.delete(frame.segmentId);
			modelRef.current.finalize(frame.segmentId, frame.startMs, frame.endMs, frame.text);
			publish();
			schedulePersist();
		},
		[publish, schedulePersist],
	);

	const onStopped = useCallback(
		(audioMs: number) => {
			modelRef.current.flushStreaming(audioMs);
			publish();
			persistNow();
		},
		[persistNow, publish],
	);

	const expireGrace = useCallback(
		(audioMs: number, markUnverified: boolean) => {
			const current = modelRef.current;
			if (markUnverified) {
				for (const [segmentId, range] of pendingSegmentsRef.current) {
					current.markUnverified(segmentId, range.startMs, range.endMs);
				}
			}
			pendingSegmentsRef.current.clear();
			current.flushStreaming(audioMs);
			publish();
			persistNow();
		},
		[persistNow, publish],
	);

	const reset = useCallback(() => {
		clearPersistTimer();
		modelRef.current = createModel(optionsRef.current.maxWidth, optionsRef.current.maxDurationMs);
		pendingSegmentsRef.current.clear();
		publishedRevisionRef.current = -1;
		publishedStreamingRef.current = EMPTY_STREAMING;
		setLines([]);
		setStreaming(EMPTY_STREAMING);
	}, [clearPersistTimer]);

	const restore = useCallback(
		(draftLines: readonly CaptionLine[]) => {
			clearPersistTimer();
			const next = createModel(optionsRef.current.maxWidth, optionsRef.current.maxDurationMs);
			next.restore(draftLines);
			modelRef.current = next;
			pendingSegmentsRef.current.clear();
			publishedRevisionRef.current = next.version;
			publishedStreamingRef.current = EMPTY_STREAMING;
			setStreaming(EMPTY_STREAMING);
			setLines([...next.lines]);
		},
		[clearPersistTimer],
	);

	return {
		lines,
		streaming,
		setEngineMode,
		onResult,
		onSegment,
		onFinalized,
		onStopped,
		expireGrace,
		reset,
		restore,
	};
}
