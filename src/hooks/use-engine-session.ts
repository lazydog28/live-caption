import { useCallback, useEffect, useRef, useState } from "react";

import { DualTrack, resolveEngineMode, type EngineMode } from "@/engine/dual-track";
import { startEngine } from "@/engine/engine-client";
import { buildRefineInitInput, buildStreamingInitInput } from "@/engine/init-input";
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
import { useLocalStorageStore } from "@/hooks/use-local-storage-store";
import { normalizeModelError } from "@/model/errors";
import { type BundleKey, VAD_BUNDLE } from "@/model/manifest";
import {
	listInstalled,
	loadBundleFiles,
	loadRefineModel,
	loadStreamingModel,
	persistStorage,
} from "@/model/model-manager";
import { resolveSelection, type ResolvedSelection } from "@/model/selection";
import { modelSelectionStore } from "@/storage/model-selection";

import type { PcmPayload } from "../../workers/protocol";

export type { EngineMode };

export interface EngineSessionCallbacks {
	onResult?(frame: EngineResultFrame): void;
	onAck?(): void;
	onSegment?(frame: EngineSegmentFrame): void;
	onFinalized?(frame: RefineFinalizedFrame): void;
	onStopped?(): void;
	onGraceExpired?(hadRefine: boolean): void;
	onNotice?(message: string): void;
	onError?(error: { message: string; detail?: string }): void;
}

export interface EngineLoadOptions {
	/** 显式覆盖构造时的 refine 选项（bench 字幕对比开关）。 */
	refine?: boolean;
}

export interface ActiveModels {
	streaming: BundleKey | null;
	refine: BundleKey | null;
	vad: BundleKey | null;
}

const EMPTY_MODELS: ActiveModels = { streaming: null, refine: null, vad: null };

export interface UseEngineSessionResult {
	state: EngineLoadState;
	mode: EngineMode;
	ready: EngineReadyResult | null;
	error: { message: string; detail?: string } | null;
	notice: string | null;
	/** 当前解析出的流式 / 复核 / VAD 模型（按选择与已安装情况回退）。 */
	models: ActiveModels;
	/** 会话进行中（录音 / 收尾 / 复核宽限）：期间禁止切换模型。 */
	sessionActive: boolean;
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
	const [models, setModels] = useState<ActiveModels>(EMPTY_MODELS);
	const [sessionActive, setSessionActive] = useState(false);

	const handleRef = useRef<EngineClientHandle | null>(null);
	const refineRef = useRef<RefineClientHandle | null>(null);
	const trackRef = useRef<DualTrack | null>(null);
	const loadSeqRef = useRef(0);
	/** 是否已经由调用方触发过 load()（区别于 cleanup 递增的 loadSeqRef）。 */
	const loadStartedRef = useRef(false);
	const unmountedRef = useRef(false);
	const callbacksRef = useRef(callbacks);
	const optionsRef = useRef(options);
	const activeSessionRef = useRef(false);
	const lastLoadArgsRef = useRef<{ numThreads?: number; overrides?: EngineLoadOptions }>({});
	const selection = useLocalStorageStore(modelSelectionStore);
	const seenSelectionRef = useRef(selection);
	/** 初始 listInstalled 完成或首次 load 调用前，selection 快照差异只是水合/初始化，不触发重载。 */
	const selectionReadyRef = useRef(false);
	const pendingSelectionReloadRef = useRef(false);

	useEffect(() => {
		callbacksRef.current = callbacks;
		optionsRef.current = options;
	});

	/** 统一维护会话活跃标记（ref 供同步判断，state 驱动重载等待）。 */
	const setActiveSession = useCallback((active: boolean) => {
		activeSessionRef.current = active;
		if (!unmountedRef.current) setSessionActive(active);
	}, []);

	/** 把解析出的流式 / 复核 / VAD 模型同步到界面。 */
	const applyResolvedModels = useCallback((resolved: ResolvedSelection) => {
		setModels({ streaming: resolved.streaming, refine: resolved.refine, vad: resolved.vad });
	}, []);

	/** 拆除全部资源；finalize=true 时先触发一次未复核标记与草稿落盘（故障 / 卸载）。 */
	const teardown = useCallback(
		(finalize: boolean) => {
			setActiveSession(false);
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
		},
		[setActiveSession],
	);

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
				selectionReadyRef.current = true;
				// 已有 load() 接管（选择变更 / onInstalled 触发）时，不用初始结果覆盖 loading/ready。
				if (unmountedRef.current || loadStartedRef.current) return;
				const resolved = resolveSelection(modelSelectionStore.getSnapshot(), records);
				applyResolvedModels(resolved);
				if (resolved.streaming) void persistStorage().catch(() => false);
				setState(resolved.streaming ? "idle" : "unavailable");
			})
			.catch(() => {
				selectionReadyRef.current = true;
				if (!unmountedRef.current && !loadStartedRef.current) setState("unavailable");
			});
		return () => {
			unmountedRef.current = true;
			loadSeqRef.current += 1;
			// 切页 / 卸载：保存当前字幕并标记未复核，再拆除 Worker。
			teardown(true);
		};
	}, [applyResolvedModels, teardown]);

	const load = useCallback(
		(numThreads?: number, overrides?: EngineLoadOptions) => {
			loadStartedRef.current = true;
			selectionReadyRef.current = true;
			lastLoadArgsRef.current = { numThreads, overrides };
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
				const resolved = resolveSelection(modelSelectionStore.getSnapshot(), records);
				applyResolvedModels(resolved);
				if (!resolved.streaming) {
					setState("unavailable");
					return;
				}
				const streamingRecord = records[resolved.streaming];
				if (!streamingRecord) {
					setState("unavailable");
					return;
				}
				const vadRecord = resolved.vad ? records[resolved.vad] : null;
				const refineRecord = resolved.refine ? records[resolved.refine] : null;
				const nextMode = resolveEngineMode(
					{ vad: Boolean(vadRecord), refine: Boolean(refineRecord) },
					refineOption !== false,
				);
				const refineAvailable = nextMode === "dual";
				setMode(nextMode);
				if (refineRecord && !vadRecord) {
					setNotice("复核包需要 VAD 包才能生效；当前降级为流式单轨。");
				}

				const refineRequested = refineAvailable && refineRecord !== null;
				let engineReady = false;
				let refineReady = !refineRequested;
				const maybeReady = (): void => {
					if (!engineReady || !refineReady) return;
					if (unmountedRef.current || seq !== loadSeqRef.current) return;
					setState("ready");
				};

				// 流式链与精修链并发推进：流式 Worker 建 session 与复核模型文件读取重叠。
				const enginePromise = (async (): Promise<EngineClientHandle | null> => {
					const [loaded, vadFiles] = await Promise.all([
						loadStreamingModel(streamingRecord),
						vadRecord ? loadBundleFiles(vadRecord, VAD_BUNDLE) : Promise.resolve(null),
					]);
					if (unmountedRef.current || seq !== loadSeqRef.current) return null;
					const engine = startEngine(
						buildStreamingInitInput(loaded, {
							vad: vadFiles ?? undefined,
							numThreads,
						}),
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
								// 无复核轨时无需等待宽限；有复核轨则保持 active 到 onGraceExpired。
								if (refineRef.current === null) {
									trackRef.current?.reset();
									activeSessionRef.current = false;
									if (!unmountedRef.current) setSessionActive(false);
									return;
								}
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
					refineRequested && refineRecord
						? (async (): Promise<RefineClientHandle | null> => {
								const loadedRefine = await loadRefineModel(refineRecord);
								if (unmountedRef.current || seq !== loadSeqRef.current) return null;
								const refine = startRefine(buildRefineInitInput(loadedRefine, numThreads), {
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
								});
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
					onGraceExpired: (hadRefine) => {
						setActiveSession(false);
						callbacksRef.current.onGraceExpired?.(hadRefine);
					},
				});
			})().catch((raw: unknown) => failSession(raw, seq));
		},
		[applyResolvedModels, failSession, setActiveSession, teardown],
	);

	// 选择变更时重载引擎；会话未结束（收尾 / 宽限中）则记下，等会话结束再补载，
	// 否则 load() 的 teardown(true) 会提前丢弃已排队的复核并标记未复核。
	const requestReload = useCallback(() => {
		if (activeSessionRef.current) {
			pendingSelectionReloadRef.current = true;
			return;
		}
		pendingSelectionReloadRef.current = false;
		const { numThreads, overrides } = lastLoadArgsRef.current;
		load(numThreads, overrides);
	}, [load]);

	useEffect(() => {
		if (seenSelectionRef.current === selection) return;
		seenSelectionRef.current = selection;
		// 水合时外部 store 从 server snapshot 切到本地存储值，不是用户操作。
		if (!selectionReadyRef.current) return;
		requestReload();
	}, [selection, requestReload]);

	useEffect(() => {
		if (!sessionActive && pendingSelectionReloadRef.current) requestReload();
	}, [sessionActive, requestReload]);

	const getHandle = useCallback(() => handleRef.current, []);
	const getAudioMs = useCallback(() => handleRef.current?.audioMs ?? 0, []);
	const start = useCallback(() => {
		const track = trackRef.current;
		if (!track) return;
		setActiveSession(true);
		track.start();
	}, [setActiveSession]);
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
		models,
		sessionActive,
		getHandle,
		getAudioMs,
		load,
		start,
		push,
		stop,
		clearMessages,
	};
}
