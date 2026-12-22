import { percentile, sum } from "es-toolkit";
import { useCallback, useEffect, useRef, useState } from "react";

import { SAMPLE_RATE, type PcmChunk } from "@/audio/types";
import { decodeWavTo16k, type LoadedWav } from "@/audio/wav-decode";
import type { StreamingSnapshot } from "@/caption/model";
import type { CaptionLine } from "@/caption/types";
import type { EngineMode } from "@/engine/dual-track";
import { describeError } from "@/engine/errors";
import type { EngineLoadState, EngineResultFrame } from "@/engine/types";
import { useCaptionTracker } from "@/hooks/use-caption-tracker";
import { useEngineSession, type ActiveModels } from "@/hooks/use-engine-session";
import { DEFAULT_SETTINGS } from "@/storage/settings";

import { feedLoop, feedSamples } from "./chunk-feeder";
import { sampleMemory, type MemorySample } from "./memory";

export type BenchThreads = 1 | 2 | 4;
export type BenchModelState = EngineLoadState;
export type BenchPhase = "idle" | "running" | "stopping";
export type BenchMode = "single" | "loop";

export interface BenchLive {
	chunks: number;
	results: number;
	frames: number;
	lastMs: number | null;
	text: string;
	bytes: number;
	samples: number;
	lastIntervalMs: number | null;
	avgIntervalMs: number | null;
}

export interface BenchSummary {
	inferenceCount: number;
	p50: number | null;
	p95: number | null;
	avg: number | null;
	max: number | null;
	audioMs: number;
	/** Σms / 已接收音频时长（门槛指标）。 */
	rtfWorker: number | null;
	/** (末 ack − 首 push) / 音频时长；麦克风路 ≈1.0，仅参考。 */
	rtfWall: number | null;
	firstTextMs: number | null;
	memoryPeak: number | null;
	memorySource: MemorySample["source"] | null;
}

const EMPTY_LIVE: BenchLive = {
	chunks: 0,
	results: 0,
	frames: 0,
	lastMs: null,
	text: "",
	bytes: 0,
	samples: 0,
	lastIntervalMs: null,
	avgIntervalMs: null,
};

/** 内存采样间隔：measureUserAgentSpecificMemory 会强制 GC，低频 + 互斥。 */
const MEMORY_INTERVAL_MS = 5000;
/** 实时统计刷新间隔：避免每 100ms ack 都触发整页重渲染干扰测量。 */
const LIVE_PUBLISH_INTERVAL_MS = 200;

export interface UseBenchResult {
	modelState: BenchModelState;
	ready: ReturnType<typeof useEngineSession>["ready"];
	mode: EngineMode;
	models: ActiveModels;
	threads: BenchThreads;
	phase: BenchPhase;
	error: { message: string; detail?: string } | null;
	wavError: { message: string; detail?: string } | null;
	notice: string | null;
	live: BenchLive;
	summary: BenchSummary | null;
	wav: LoadedWav | null;
	captions: boolean;
	captionLines: CaptionLine[];
	captionStreaming: StreamingSnapshot;
	runStartedAt: number | null;
	loadEngine: (threads: BenchThreads) => void;
	setCaptionsEnabled: (enabled: boolean) => void;
	loadWav: (file: File) => Promise<void>;
	runWav: (mode: BenchMode, loopTimes: number) => Promise<void>;
	startMicRun: () => boolean;
	stopRun: () => void;
	push: (chunk: PcmChunk) => boolean;
}

/** bench 会话：引擎装载（共享 useEngineSession）+ 吞吐 / 麦克风两种测量模式。 */
export function useBench(): UseBenchResult {
	const [threads, setThreads] = useState<BenchThreads>(4);
	const [phase, setPhase] = useState<BenchPhase>("idle");
	const [live, setLive] = useState<BenchLive>(EMPTY_LIVE);
	const [summary, setSummary] = useState<BenchSummary | null>(null);
	const [wav, setWav] = useState<LoadedWav | null>(null);
	const [wavError, setWavError] = useState<{ message: string; detail?: string } | null>(null);
	const [captions, setCaptions] = useState(false);
	const [runStartedAt, setRunStartedAt] = useState<number | null>(null);

	const phaseRef = useRef<BenchPhase>("idle");
	const captionsRef = useRef(captions);

	useEffect(() => {
		captionsRef.current = captions;
	}, [captions]);

	const msRef = useRef<number[]>([]);
	const chunksRef = useRef(0);
	const fedSamplesRef = useRef(0);
	const bytesRef = useRef(0);
	const resultsRef = useRef(0);
	const framesRef = useRef(0);
	const lastMsRef = useRef<number | null>(null);
	const textRef = useRef("");
	/** replace 语义引擎已提交的段文本，用于拼出完整 live 文本。 */
	const committedTextRef = useRef("");
	const firstPushAtRef = useRef<number | null>(null);
	const lastPushAtRef = useRef<number | null>(null);
	const pushCountRef = useRef(0);
	const intervalRef = useRef<{ last: number | null; avg: number | null }>({
		last: null,
		avg: null,
	});
	const lastAckAtRef = useRef<number | null>(null);
	const firstTextAtRef = useRef<number | null>(null);
	const memoryPeakRef = useRef(0);
	const memorySourceRef = useRef<MemorySample["source"] | null>(null);
	const memoryTimerRef = useRef<number | null>(null);
	const memoryInFlightRef = useRef(false);
	const ackResolveRef = useRef<(() => void) | null>(null);
	const lastLivePublishAtRef = useRef(0);
	const audioMsRef = useRef<() => number>(() => 0);

	const caption = useCaptionTracker({ maxWidth: DEFAULT_SETTINGS.maxWidth });
	const {
		setEngineMode: captionSetEngineMode,
		onResult: captionOnResult,
		onSegment: captionOnSegment,
		onFinalized: captionOnFinalized,
		onStopped: captionOnStopped,
		expireGrace: captionExpireGrace,
		reset: captionReset,
	} = caption;

	const releaseAck = (): void => {
		const resolve = ackResolveRef.current;
		ackResolveRef.current = null;
		resolve?.();
	};

	const sampleInto = useCallback(async (): Promise<void> => {
		if (memoryInFlightRef.current) return;
		memoryInFlightRef.current = true;
		try {
			const sample = await sampleMemory();
			if (sample.source === "unavailable") return;
			memorySourceRef.current = sample.source;
			if (sample.bytes > memoryPeakRef.current) memoryPeakRef.current = sample.bytes;
		} finally {
			memoryInFlightRef.current = false;
		}
	}, []);

	const stopMemoryTimer = useCallback((): void => {
		if (memoryTimerRef.current !== null) {
			window.clearInterval(memoryTimerRef.current);
			memoryTimerRef.current = null;
		}
	}, []);

	const startMemorySampling = useCallback((): void => {
		stopMemoryTimer();
		void sampleInto();
		memoryTimerRef.current = window.setInterval(() => void sampleInto(), MEMORY_INTERVAL_MS);
	}, [sampleInto, stopMemoryTimer]);

	const publishLive = useCallback((): void => {
		lastLivePublishAtRef.current = performance.now();
		setLive({
			chunks: chunksRef.current,
			results: resultsRef.current,
			frames: framesRef.current,
			lastMs: lastMsRef.current,
			text: textRef.current,
			bytes: bytesRef.current,
			samples: fedSamplesRef.current,
			lastIntervalMs: intervalRef.current.last,
			avgIntervalMs: intervalRef.current.avg,
		});
	}, []);

	const finalize = useCallback(async (): Promise<void> => {
		stopMemoryTimer();
		await sampleInto();
		const samples = [...msRef.current];
		const total = sum(samples);
		let max: number | null = null;
		for (const value of samples) max = max === null ? value : Math.max(max, value);
		const audioMs = (fedSamplesRef.current / SAMPLE_RATE) * 1000;
		const firstPush = firstPushAtRef.current;
		const lastAck = lastAckAtRef.current;
		publishLive();
		setSummary({
			inferenceCount: samples.length,
			p50: samples.length > 0 ? percentile(samples, 50) : null,
			p95: samples.length > 0 ? percentile(samples, 95) : null,
			avg: samples.length > 0 ? total / samples.length : null,
			max,
			audioMs,
			rtfWorker: audioMs > 0 ? total / audioMs : null,
			rtfWall:
				audioMs > 0 && firstPush !== null && lastAck !== null
					? (lastAck - firstPush) / audioMs
					: null,
			firstTextMs:
				firstPush !== null && firstTextAtRef.current !== null
					? firstTextAtRef.current - firstPush
					: null,
			memoryPeak: memoryPeakRef.current > 0 ? memoryPeakRef.current : null,
			memorySource: memorySourceRef.current,
		});
		setPhase("idle");
		phaseRef.current = "idle";
	}, [publishLive, sampleInto, stopMemoryTimer]);

	const handleResult = useCallback((frame: EngineResultFrame) => {
		// 耗时 / 帧数只统计真实 encoder 输入；text 帧是没有新推理的文本快照。
		if (frame.kind === "inference") {
			msRef.current.push(frame.ms);
			resultsRef.current += 1;
			framesRef.current += frame.frames;
			lastMsRef.current = frame.ms;
		}
		if (frame.textMode === "replace") textRef.current = committedTextRef.current + frame.text;
		else textRef.current += frame.text;
		if (firstTextAtRef.current === null && frame.text !== "") {
			firstTextAtRef.current = performance.now();
		}
	}, []);

	const handleAck = useCallback(() => {
		const now = performance.now();
		lastAckAtRef.current = now;
		if (now - lastLivePublishAtRef.current >= LIVE_PUBLISH_INTERVAL_MS) publishLive();
		releaseAck();
	}, [publishLive]);

	const handleStopped = useCallback(() => {
		releaseAck();
		void finalize();
	}, [finalize]);

	const handleEngineError = useCallback(() => {
		releaseAck();
		stopMemoryTimer();
		phaseRef.current = "idle";
		setPhase("idle");
	}, [stopMemoryTimer]);

	const session = useEngineSession(
		{
			onResult: (frame) => {
				handleResult(frame);
				if (captionsRef.current) captionOnResult(frame);
			},
			onAck: handleAck,
			onSegment: (frame) => {
				// replace 语义引擎由段事件携带精确段文本：已提交部分不再属于 live 快照。
				if (frame.text !== undefined) {
					committedTextRef.current += frame.text;
					textRef.current = committedTextRef.current;
				}
				if (captionsRef.current) captionOnSegment(frame);
			},
			onFinalized: (frame) => {
				if (captionsRef.current) captionOnFinalized(frame);
			},
			onStopped: () => {
				handleStopped();
				if (captionsRef.current) captionOnStopped(audioMsRef.current());
			},
			onGraceExpired: (hadRefine) => {
				if (captionsRef.current) captionExpireGrace(audioMsRef.current(), hadRefine);
			},
			onError: () => {
				// 故障收尾的未复核标记与落盘已由 useEngineSession 的 teardown 触发。
				handleEngineError();
			},
		},
		// 默认关闭精修轨：第二个 wasm Worker 的 CPU 争用会污染 RTF 数据。
		{ refine: captions },
	);
	const {
		getHandle,
		getAudioMs,
		clearMessages,
		load: loadSession,
		start: sessionStart,
		push: sessionPush,
		stop: sessionStop,
		mode,
		models,
	} = session;

	useEffect(() => {
		audioMsRef.current = getAudioMs;
	}, [getAudioMs]);

	useEffect(() => {
		captionSetEngineMode(mode);
	}, [captionSetEngineMode, mode]);

	const resetRun = useCallback(() => {
		msRef.current = [];
		chunksRef.current = 0;
		fedSamplesRef.current = 0;
		bytesRef.current = 0;
		resultsRef.current = 0;
		framesRef.current = 0;
		lastMsRef.current = null;
		textRef.current = "";
		committedTextRef.current = "";
		firstPushAtRef.current = null;
		lastPushAtRef.current = null;
		pushCountRef.current = 0;
		intervalRef.current = { last: null, avg: null };
		lastAckAtRef.current = null;
		firstTextAtRef.current = null;
		memoryPeakRef.current = 0;
		memorySourceRef.current = null;
		lastLivePublishAtRef.current = 0;
		setLive(EMPTY_LIVE);
		setSummary(null);
		setRunStartedAt(null);
		captionReset();
		clearMessages();
	}, [captionReset, clearMessages]);

	const beginRun = useCallback((): boolean => {
		const handle = getHandle();
		if (!handle || handle.state !== "ready" || phaseRef.current !== "idle") return false;
		resetRun();
		setRunStartedAt(Date.now());
		startMemorySampling();
		phaseRef.current = "running";
		setPhase("running");
		sessionStart();
		return true;
	}, [getHandle, resetRun, sessionStart, startMemorySampling]);

	const push = useCallback(
		(chunk: PcmChunk): boolean => {
			if (phaseRef.current !== "running") return false;
			// push 会转移 buffer 所有权（byteLength 可能被 detach），先记录字节数。
			const bytes = chunk.buffer.byteLength;
			if (!sessionPush(chunk)) return false;
			const now = performance.now();
			if (firstPushAtRef.current === null) firstPushAtRef.current = now;
			chunksRef.current += 1;
			fedSamplesRef.current += chunk.sampleCount;
			bytesRef.current += bytes;
			const previous = lastPushAtRef.current;
			lastPushAtRef.current = now;
			pushCountRef.current += 1;
			intervalRef.current = {
				last: previous === null ? null : now - previous,
				avg:
					pushCountRef.current > 1 && firstPushAtRef.current !== null
						? (now - firstPushAtRef.current) / (pushCountRef.current - 1)
						: null,
			};
			return true;
		},
		[sessionPush],
	);

	const runWav = useCallback(
		async (mode: BenchMode, loopTimes: number): Promise<void> => {
			if (!wav || !beginRun()) return;
			const chunks =
				mode === "single" ? feedSamples(wav.samples, true) : feedLoop(wav.samples, 10, loopTimes);
			for (const chunk of chunks) {
				if (phaseRef.current !== "running") break;
				const ack = new Promise<void>((resolve) => {
					ackResolveRef.current = resolve;
				});
				if (!push(chunk)) {
					releaseAck();
					break;
				}
				await ack;
			}
			if (phaseRef.current === "running") {
				phaseRef.current = "stopping";
				setPhase("stopping");
				sessionStop();
			}
		},
		[beginRun, push, sessionStop, wav],
	);

	const stopRun = useCallback(() => {
		if (phaseRef.current === "idle") return;
		phaseRef.current = "stopping";
		setPhase("stopping");
		sessionStop();
		releaseAck();
	}, [sessionStop]);

	const loadEngine = useCallback(
		(nextThreads: BenchThreads) => {
			if (phaseRef.current !== "idle") return;
			resetRun();
			setThreads(nextThreads);
			loadSession(nextThreads, { refine: captionsRef.current });
		},
		[loadSession, resetRun],
	);

	const setCaptionsEnabled = useCallback(
		(enabled: boolean) => {
			if (phaseRef.current !== "idle" || enabled === captions) return;
			setCaptions(enabled);
			captionsRef.current = enabled;
			resetRun();
			loadSession(threads, { refine: enabled });
		},
		[captions, loadSession, resetRun, threads],
	);

	const loadWav = useCallback(async (file: File): Promise<void> => {
		setWav(null);
		setWavError(null);
		try {
			setWav(await decodeWavTo16k(file));
		} catch (raw) {
			setWavError({
				message: "WAV 解码失败",
				detail: describeError(raw),
			});
		}
	}, []);

	useEffect(() => () => stopMemoryTimer(), [stopMemoryTimer]);

	return {
		modelState: session.state,
		ready: session.ready,
		mode: session.mode,
		models,
		threads,
		phase,
		error: session.error,
		wavError,
		notice: session.notice,
		live,
		summary,
		wav,
		captions,
		captionLines: caption.lines,
		captionStreaming: caption.streaming,
		runStartedAt,
		loadEngine,
		setCaptionsEnabled,
		loadWav,
		runWav,
		startMicRun: beginRun,
		stopRun,
		push,
	};
}
