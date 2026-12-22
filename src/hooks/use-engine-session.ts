import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { DualTrack, resolveEngineMode, type EngineMode } from "@/engine/dual-track";
import { startEngine } from "@/engine/engine-client";
import {
	buildRefineInitInput,
	buildStreamingInitInput,
	planEngineConfig,
} from "@/engine/init-input";
import { startRefine } from "@/engine/refine-client";
import type {
	EngineClientHandle,
	EngineLoadState,
	EngineResultFrame,
	EngineSegmentFrame,
	RefineClientHandle,
	RefineFinalizedFrame,
} from "@/engine/types";
import { normalizeModelError } from "@/model/errors";
import { type BundleKey, VAD_BUNDLE } from "@/model/manifest";
import { loadBundleFiles, loadRefineModel, loadStreamingModel } from "@/model/model-manager";
import type { InstalledRecords, ResolvedSelection } from "@/model/selection";
import type { InstalledModelRecord } from "@/model/types";
import type { CaptionSettings } from "@/storage/settings";

import type { PcmPayload } from "../../workers/protocol";

export type { EngineMode };

export interface EngineSessionCallbacks {
	onResult?(frame: EngineResultFrame): void;
	onSegment?(frame: EngineSegmentFrame): void;
	onFinalized?(frame: RefineFinalizedFrame): void;
	onStopped?(audioMs: number): void;
	onGraceExpired?(audioMs: number, hadRefine: boolean): void;
}

export interface ActiveModels {
	streaming: BundleKey | null;
	refine: BundleKey | null;
	vad: BundleKey | null;
}

const EMPTY_MODELS: ActiveModels = { streaming: null, refine: null, vad: null };

/** 引擎装载 / 重载的输入快照：模型记录由模型管理统一提供，引擎层不再自行读 IndexedDB。 */
export interface EngineSessionOptions {
	records: InstalledRecords;
	resolved: ResolvedSelection;
	settings: CaptionSettings;
	/** 安装记录是否已就绪；未就绪时不触发自动装载。 */
	recordsReady: boolean;
}

export interface UseEngineSessionResult {
	state: EngineLoadState;
	mode: EngineMode;
	error: { message: string; detail?: string } | null;
	notice: string | null;
	/** 当前解析出的流式 / 复核 / VAD 模型（按选择与已安装情况回退）。 */
	models: ActiveModels;
	/** 会话进行中（录音 / 收尾 / 复核宽限）：期间禁止切换模型。 */
	sessionActive: boolean;
	load: () => void;
	start: () => void;
	push: (chunk: PcmPayload) => boolean;
	stop: () => void;
	clearMessages: () => void;
}

interface EngineEntry {
	key: string;
	handle: EngineClientHandle;
}

interface RefineEntry {
	key: string;
	handle: RefineClientHandle;
}

const LOAD_DEBOUNCE_MS = 300;

export function useEngineSession(
	options: EngineSessionOptions,
	callbacks: EngineSessionCallbacks = {},
): UseEngineSessionResult {
	const [state, setState] = useState<EngineLoadState>("unavailable");
	const [mode, setMode] = useState<EngineMode>("streaming");
	const [error, setError] = useState<{ message: string; detail?: string } | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const [models, setModels] = useState<ActiveModels>(EMPTY_MODELS);
	const [sessionActive, setSessionActive] = useState(false);

	const engineEntryRef = useRef<EngineEntry | null>(null);
	const refineEntryRef = useRef<RefineEntry | null>(null);
	const trackRef = useRef<DualTrack | null>(null);
	const loadSeqRef = useRef(0);
	const unmountedRef = useRef(false);
	const callbacksRef = useRef(callbacks);
	const inputsRef = useRef(options);
	const attemptedKeyRef = useRef<string | null>(null);
	const loadedKeyRef = useRef("");
	const sessionActiveRef = useRef(false);

	const setActiveSession = useCallback((active: boolean) => {
		sessionActiveRef.current = active;
		if (!unmountedRef.current) setSessionActive(active);
	}, []);

	/** 撤销当前 DualTrack；只有真正开始过会话时才触发收尾落盘。 */
	const releaseTrack = useCallback(() => {
		const track = trackRef.current;
		trackRef.current = null;
		if (track) {
			track.finalizeNow();
			track.reset();
		}
		setActiveSession(false);
	}, [setActiveSession]);

	/** 拆除全部资源与轨（故障 / 卸载）。 */
	const teardown = useCallback(() => {
		releaseTrack();
		refineEntryRef.current?.handle.dispose();
		refineEntryRef.current = null;
		engineEntryRef.current?.handle.dispose();
		engineEntryRef.current = null;
		loadedKeyRef.current = "";
	}, [releaseTrack]);

	/** 故障路径：先保存字幕再统一报错。 */
	const failSession = useCallback(
		(raw: unknown, seq: number) => {
			if (seq !== loadSeqRef.current) return;
			// 使本次加载的所有在途异步链立即失效。
			loadSeqRef.current += 1;
			teardown();
			if (unmountedRef.current) return;
			const normalized = normalizeModelError(raw, "load");
			setError({ message: normalized.message, detail: normalized.detail });
			setState("error");
		},
		[teardown],
	);

	const load = useCallback(() => {
		if (unmountedRef.current) return;
		const { records, resolved, settings } = inputsRef.current;
		const plan = planEngineConfig(settings, resolved, records);
		const seq = ++loadSeqRef.current;
		attemptedKeyRef.current = plan.key;
		releaseTrack();
		loadedKeyRef.current = "";

		const existingEngine = engineEntryRef.current;
		const reuseEngine =
			resolved.streaming !== null &&
			existingEngine !== null &&
			existingEngine.key === plan.streamingKey &&
			existingEngine.handle.state === "ready";
		if (existingEngine && !reuseEngine) {
			existingEngine.handle.dispose();
			engineEntryRef.current = null;
		}

		const existingRefine = refineEntryRef.current;
		const reuseRefine =
			plan.refineKey !== "" &&
			existingRefine !== null &&
			existingRefine.key === plan.refineKey &&
			existingRefine.handle.state === "ready";
		if (existingRefine && !reuseRefine) {
			existingRefine.handle.dispose();
			refineEntryRef.current = null;
		}

		setError(null);
		setNotice(null);
		setState("loading");
		setModels({ streaming: resolved.streaming, refine: resolved.refine, vad: resolved.vad });

		const streamingRecord = resolved.streaming ? records[resolved.streaming] : null;
		if (resolved.streaming === null || !streamingRecord) {
			engineEntryRef.current?.handle.dispose();
			engineEntryRef.current = null;
			refineEntryRef.current?.handle.dispose();
			refineEntryRef.current = null;
			setMode("streaming");
			setState("unavailable");
			return;
		}

		const vadRecord = resolved.vad ? records[resolved.vad] : null;
		const refineRecord = resolved.refine ? records[resolved.refine] : null;
		const nextMode = resolveEngineMode({
			vad: Boolean(vadRecord),
			refine: Boolean(refineRecord),
		});
		const needRefine = nextMode === "dual" && refineRecord !== null;
		setMode(nextMode);
		if (refineRecord && !vadRecord) {
			setNotice("复核模型需要 VAD 包，已降级为纯流式。");
		}

		let engineReady = reuseEngine;
		let refineReady = plan.refineKey === "" || reuseRefine;
		const isCurrent = (): boolean => !unmountedRef.current && seq === loadSeqRef.current;
		const maybeReady = (): void => {
			if (!engineReady || !refineReady || trackRef.current === null) return;
			if (!isCurrent()) return;
			loadedKeyRef.current = plan.key;
			setState("ready");
		};

		/** 新建流式引擎；onReady/onError/onStopped 通过 entry 身份判断是否仍归当前轨。 */
		const createEngine = async (): Promise<EngineEntry | null> => {
			const [loaded, vadFiles] = await Promise.all([
				loadStreamingModel(streamingRecord),
				vadRecord ? loadBundleFiles(vadRecord, VAD_BUNDLE) : Promise.resolve(null),
			]);
			if (!isCurrent()) return null;
			let entry: EngineEntry | null = null;
			const handle = startEngine(
				buildStreamingInitInput(loaded, {
					vad: vadFiles ?? undefined,
					tuning: plan.streamingTuning,
				}),
				{
					onReady: () => {
						if (!isCurrent()) return;
						engineReady = true;
						maybeReady();
					},
					onError: (failure) => {
						if (!entry || engineEntryRef.current !== entry) return;
						failSession(failure, loadSeqRef.current);
					},
					onResult: (frame) => {
						if (!entry || engineEntryRef.current !== entry) return;
						callbacksRef.current.onResult?.(frame);
					},
					onSegment: (frame) => {
						if (!entry || engineEntryRef.current !== entry) return;
						callbacksRef.current.onSegment?.(frame);
						trackRef.current?.segment({
							segmentId: frame.segmentId,
							startMs: frame.startMs,
							endMs: frame.endMs,
						});
					},
					onNotice: (message) => {
						if (!entry || engineEntryRef.current !== entry) return;
						setNotice(message);
					},
					onStopped: () => {
						if (!entry || engineEntryRef.current !== entry) return;
						callbacksRef.current.onStopped?.(entry.handle.audioMs);
						// 无复核轨时无需等待宽限；有复核轨则保持 active 到 onGraceExpired。
						if (refineEntryRef.current === null) {
							trackRef.current?.reset();
							setActiveSession(false);
							return;
						}
						trackRef.current?.engineStopped();
					},
				},
			);
			if (!isCurrent()) {
				handle.dispose();
				return null;
			}
			entry = { key: plan.streamingKey, handle };
			engineEntryRef.current = entry;
			return entry;
		};

		/** 新建复核 Worker；回调同样按 entry 身份路由，避免旧轨迟到事件影响新会话。 */
		const createRefine = async (record: InstalledModelRecord): Promise<RefineEntry | null> => {
			const loadedRefine = await loadRefineModel(record);
			if (!isCurrent()) return null;
			let entry: RefineEntry | null = null;
			const handle = startRefine(
				buildRefineInitInput(loadedRefine, { decode: plan.refineDecode ?? undefined }),
				{
					onReady: () => {
						if (!isCurrent()) return;
						refineReady = true;
						maybeReady();
					},
					onError: (failure) => {
						if (!entry || refineEntryRef.current !== entry) return;
						failSession(failure, loadSeqRef.current);
					},
					onFinalized: (frame) => {
						if (!entry || refineEntryRef.current !== entry) return;
						callbacksRef.current.onFinalized?.(frame);
					},
				},
			);
			if (!isCurrent()) {
				handle.dispose();
				return null;
			}
			entry = { key: plan.refineKey, handle };
			refineEntryRef.current = entry;
			return entry;
		};

		const enginePromise: Promise<EngineEntry | null> =
			reuseEngine && existingEngine ? Promise.resolve(existingEngine) : createEngine();
		const refinePromise: Promise<RefineEntry | null> =
			needRefine && refineRecord
				? reuseRefine && existingRefine
					? Promise.resolve(existingRefine)
					: createRefine(refineRecord)
				: Promise.resolve(null);

		void (async () => {
			try {
				const [engineEntry, refineEntry] = await Promise.all([enginePromise, refinePromise]);
				if (!isCurrent() || !engineEntry) return;
				trackRef.current = new DualTrack({
					engine: engineEntry.handle,
					refine: refineEntry?.handle ?? null,
					getRefineGraceMs: () => inputsRef.current.settings.refineGraceMs,
					onGraceExpired: (hadRefine) => {
						setActiveSession(false);
						callbacksRef.current.onGraceExpired?.(engineEntry.handle.audioMs, hadRefine);
					},
				});
				maybeReady();
			} catch (raw: unknown) {
				failSession(raw, seq);
			}
		})();
	}, [failSession, releaseTrack, setActiveSession]);

	useEffect(() => {
		callbacksRef.current = callbacks;
		inputsRef.current = options;
	});

	useEffect(() => {
		unmountedRef.current = false;
		return () => {
			unmountedRef.current = true;
			loadSeqRef.current += 1;
			// 卸载：保存当前字幕并标记未复核，再拆除 Worker。
			teardown();
		};
	}, [teardown]);

	const desiredKey = useMemo(
		() => planEngineConfig(options.settings, options.resolved, options.records).key,
		[options.settings, options.resolved, options.records],
	);

	// 期望配置与已装载配置不一致时自动重载；会话中不打断，等收尾结束后再补载。
	// attemptedKeyRef 记录上次发起重载的 key，避免失败后无限重试；短防抖避免拖动滑块按中间值多次加载。
	useEffect(() => {
		if (!options.recordsReady) return;
		if (sessionActive) return;
		if (state === "loading") return;
		if (desiredKey === loadedKeyRef.current) {
			attemptedKeyRef.current = desiredKey;
			return;
		}
		if (attemptedKeyRef.current === desiredKey) return;
		const delay = state === "unavailable" ? 0 : LOAD_DEBOUNCE_MS;
		const timer = window.setTimeout(() => load(), delay);
		return () => window.clearTimeout(timer);
	}, [
		options.recordsReady,
		options.settings,
		options.resolved,
		options.records,
		sessionActive,
		state,
		desiredKey,
		load,
	]);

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
		error,
		notice,
		models,
		sessionActive,
		load,
		start,
		push,
		stop,
		clearMessages,
	};
}
