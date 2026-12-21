import { useCallback, useEffect, useRef, useState } from "react";

import { DualTrack, resolveEngineMode, type EngineMode } from "@/engine/dual-track";
import { startEngine } from "@/engine/engine-client";
import { startRefine } from "@/engine/refine-client";
import type {
	EngineClientHandle,
	EngineLoadState,
	EngineReadyResult,
	EngineResultFrame,
	EngineSegmentFrame,
	RefineClientHandle,
	RefineFinalizedFrame,
} from "@/engine/types";
import { normalizeModelError } from "@/model/errors";
import { SENSEVOICE_BUNDLE, STREAMING_BUNDLE, VAD_BUNDLE } from "@/model/manifest";
import { listInstalled, loadBundleFiles, persistStorage } from "@/model/model-manager";

import type { PcmPayload } from "../../workers/protocol";

export type { EngineMode };

export interface EngineSessionCallbacks {
	onResult?(frame: EngineResultFrame): void;
	onAck?(): void;
	onSegment?(frame: EngineSegmentFrame): void;
	onFinalized?(frame: RefineFinalizedFrame): void;
	onStopped?(): void;
	onGraceExpired?(): void;
	onNotice?(message: string): void;
	onError?(error: { message: string; detail?: string }): void;
}

export interface EngineLoadOptions {
	/** 显式覆盖构造时的 refine 选项（bench 字幕对比开关）。 */
	refine?: boolean;
}

export interface UseEngineSessionResult {
	state: EngineLoadState;
	mode: EngineMode;
	ready: EngineReadyResult | null;
	error: { message: string; detail?: string } | null;
	notice: string | null;
	getHandle: () => EngineClientHandle | null;
	/** 音频时钟（ms）：已 ack 采样 + 队首在飞帧。 */
	getAudioMs: () => number;
	load: (numThreads?: number, overrides?: EngineLoadOptions) => void;
	start: () => void;
	push: (chunk: PcmPayload) => boolean;
	stop: () => void;
	clearMessages: () => void;
}

export function useEngineSession(
	callbacks: EngineSessionCallbacks = {},
	options: { refine?: boolean } = {},
): UseEngineSessionResult {
	const [state, setState] = useState<EngineLoadState>("unavailable");
	const [mode, setMode] = useState<EngineMode>("streaming");
	const [ready, setReady] = useState<EngineReadyResult | null>(null);
	const [error, setError] = useState<{ message: string; detail?: string } | null>(null);
	const [notice, setNotice] = useState<string | null>(null);

	const handleRef = useRef<EngineClientHandle | null>(null);
	const refineRef = useRef<RefineClientHandle | null>(null);
	const trackRef = useRef<DualTrack | null>(null);
	const loadSeqRef = useRef(0);
	const unmountedRef = useRef(false);
	const callbacksRef = useRef(callbacks);
	const optionsRef = useRef(options);

	useEffect(() => {
		callbacksRef.current = callbacks;
		optionsRef.current = options;
	});

	/** 拆除全部资源；finalize=true 时先触发一次未复核标记与草稿落盘（故障 / 卸载）。 */
	const teardown = useCallback((finalize: boolean) => {
		const track = trackRef.current;
		trackRef.current = null;
		if (track) {
			if (finalize) track.finalizeNow();
			track.reset();
		}
		refineRef.current?.dispose();
		refineRef.current = null;
		handleRef.current?.dispose();
		handleRef.current = null;
	}, []);

	/** 故障路径：先保存字幕再统一报错。 */
	const failSession = useCallback(
		(raw: unknown, seq: number) => {
			if (seq !== loadSeqRef.current) return;
			// 使本次加载的所有在途异步链立即失效。
			loadSeqRef.current += 1;
			teardown(true);
			if (unmountedRef.current) return;
			const normalized = normalizeModelError(raw, "load");
			const message = { message: normalized.message, detail: normalized.detail };
			setError(message);
			setState("error");
			callbacksRef.current.onError?.(message);
		},
		[teardown],
	);

	useEffect(() => {
		unmountedRef.current = false;
		listInstalled()
			.then((records) => {
				if (unmountedRef.current) return;
				if (records.streaming) void persistStorage().catch(() => false);
				setState(records.streaming ? "idle" : "unavailable");
			})
			.catch(() => {
				if (!unmountedRef.current) setState("unavailable");
			});
		return () => {
			unmountedRef.current = true;
			loadSeqRef.current += 1;
			// 切页 / 卸载：保存当前字幕并标记未复核，再拆除 Worker。
			teardown(true);
		};
	}, [teardown]);

	const load = useCallback(
		(numThreads?: number, overrides?: EngineLoadOptions) => {
			const seq = ++loadSeqRef.current;
			const refineOption = overrides?.refine ?? optionsRef.current.refine;
			teardown(true);
			setReady(null);
			setError(null);
			setNotice(null);
			setState("loading");

			void (async () => {
				const records = await listInstalled();
				if (unmountedRef.current || seq !== loadSeqRef.current) return;
				const {
					streaming: streamingRecord,
					vad: vadRecord,
					sensevoice: senseVoiceRecord,
				} = records;
				if (!streamingRecord) {
					setState("unavailable");
					return;
				}
				const nextMode = resolveEngineMode(
					{ vad: Boolean(vadRecord), sensevoice: Boolean(senseVoiceRecord) },
					refineOption !== false,
				);
				const refineAvailable = nextMode === "dual";
				setMode(nextMode);
				if (senseVoiceRecord && !vadRecord) {
					setNotice("复核包需要 VAD 包才能生效；当前降级为流式单轨。");
				}

				const refineRequested = refineAvailable && senseVoiceRecord !== null;
				let engineReady = false;
				let refineReady = !refineRequested;
				const maybeReady = (): void => {
					if (!engineReady || !refineReady) return;
					if (unmountedRef.current || seq !== loadSeqRef.current) return;
					setState("ready");
				};

				// 流式链与精修链并发推进：流式 Worker 建 session 与 SenseVoice 文件读取重叠。
				const enginePromise = (async (): Promise<EngineClientHandle | null> => {
					const [streamingFiles, vadFiles] = await Promise.all([
						loadBundleFiles(streamingRecord, STREAMING_BUNDLE),
						vadRecord ? loadBundleFiles(vadRecord, VAD_BUNDLE) : Promise.resolve(null),
					]);
					if (unmountedRef.current || seq !== loadSeqRef.current) return null;
					const engine = startEngine(
						{ ...streamingFiles, vad: vadFiles ?? undefined, numThreads },
						{
							onReady: (result) => {
								if (seq !== loadSeqRef.current) return;
								engineReady = true;
								setReady(result);
								maybeReady();
							},
							onError: (failure) => {
								engine.dispose();
								failSession(failure, seq);
							},
							onResult: (frame) => callbacksRef.current.onResult?.(frame),
							onAck: () => callbacksRef.current.onAck?.(),
							onSegment: (frame) => {
								callbacksRef.current.onSegment?.(frame);
								trackRef.current?.segment({
									segmentId: frame.segmentId,
									startMs: frame.startMs,
									endMs: frame.endMs,
								});
							},
							onNotice: (message) => {
								setNotice(message);
								callbacksRef.current.onNotice?.(message);
							},
							onStopped: () => {
								callbacksRef.current.onStopped?.();
								trackRef.current?.engineStopped();
							},
						},
					);
					if (unmountedRef.current || seq !== loadSeqRef.current) {
						engine.dispose();
						return null;
					}
					handleRef.current = engine;
					return engine;
				})();

				const refinePromise =
					refineRequested && senseVoiceRecord
						? (async (): Promise<RefineClientHandle | null> => {
								const senseVoiceFiles = await loadBundleFiles(senseVoiceRecord, SENSEVOICE_BUNDLE);
								if (unmountedRef.current || seq !== loadSeqRef.current) return null;
								const refine = startRefine(
									{ ...senseVoiceFiles, numThreads },
									{
										onReady: () => {
											if (seq !== loadSeqRef.current) return;
											refineReady = true;
											maybeReady();
										},
										onError: (failure) => {
											refine.dispose();
											failSession(failure, seq);
										},
										onFinalized: (frame) => callbacksRef.current.onFinalized?.(frame),
									},
								);
								if (unmountedRef.current || seq !== loadSeqRef.current) {
									refine.dispose();
									return null;
								}
								refineRef.current = refine;
								return refine;
							})()
						: Promise.resolve(null);

				const [engine, refine] = await Promise.all([enginePromise, refinePromise]);
				if (unmountedRef.current || seq !== loadSeqRef.current) {
					engine?.dispose();
					refine?.dispose();
					return;
				}
				if (!engine) return;
				trackRef.current = new DualTrack({
					engine,
					refine,
					onGraceExpired: () => callbacksRef.current.onGraceExpired?.(),
				});
			})().catch((raw: unknown) => failSession(raw, seq));
		},
		[failSession, teardown],
	);

	const getHandle = useCallback(() => handleRef.current, []);
	const getAudioMs = useCallback(() => handleRef.current?.audioMs ?? 0, []);
	const start = useCallback(() => trackRef.current?.start(), []);
	const push = useCallback(
		(chunk: PcmPayload): boolean => trackRef.current?.push(chunk) ?? false,
		[],
	);
	const stop = useCallback(() => trackRef.current?.stop(), []);
	const clearMessages = useCallback(() => {
		setError(null);
		setNotice(null);
	}, []);

	return {
		state,
		mode,
		ready,
		error,
		notice,
		getHandle,
		getAudioMs,
		load,
		start,
		push,
		stop,
		clearMessages,
	};
}
