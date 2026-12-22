import { useCallback, useEffect, useRef, useState } from "react";

import { startCapture } from "@/audio/capture";
import {
	isCaptureBusy,
	type AecStats,
	type CaptureError,
	type CaptureHandle,
	type CaptureSource,
	type CaptureState,
	type EchoCancellationApplied,
	type PcmChunk,
} from "@/audio/types";

export interface UseAudioCaptureOptions {
	onChunk?: (chunk: PcmChunk) => void;
}

export interface UseAudioCaptureResult {
	state: CaptureState;
	error: CaptureError | null;
	notice: string | null;
	analyser: AnalyserNode | null;
	/** 启动后为浏览器回读的 AEC 模式（仅麦克风；数字音源不触发，保持 null）；未启动时为 null。 */
	echoCancellation: EchoCancellationApplied | null;
	/** 软件 AEC3 最近一次上报的统计（仅开启软件 AEC 的麦克风）；未启动或未收敛时为 null。 */
	aecStats: AecStats | null;
	/** 必须在点击同步栈内调用，保住 getUserMedia / getDisplayMedia 用户手势。 */
	start: (source: CaptureSource) => void;
	stop: () => void;
}

export function useAudioCapture(options: UseAudioCaptureOptions = {}): UseAudioCaptureResult {
	const [state, setState] = useState<CaptureState>("idle");
	const [error, setError] = useState<CaptureError | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
	const [echoCancellation, setEchoCancellation] = useState<EchoCancellationApplied | null>(null);
	const [aecStats, setAecStats] = useState<AecStats | null>(null);
	const handleRef = useRef<CaptureHandle | null>(null);
	const onChunkRef = useRef(options.onChunk);

	useEffect(() => {
		onChunkRef.current = options.onChunk;
	}, [options.onChunk]);

	const release = useCallback(() => {
		handleRef.current?.dispose();
		handleRef.current = null;
	}, []);

	useEffect(() => release, [release]);

	const start = useCallback(
		(source: CaptureSource) => {
			if (handleRef.current && isCaptureBusy(handleRef.current.state)) return;
			release();
			setError(null);
			setNotice(null);
			setAnalyser(null);
			setEchoCancellation(null);
			setAecStats(null);
			const handle = startCapture(source, {
				onState: (next) => {
					setState(next);
					setAnalyser(next === "running" ? handle.analyser : null);
					if (next === "idle" || next === "error") {
						setEchoCancellation(null);
						setAecStats(null);
					}
				},
				onChunk: (chunk) => onChunkRef.current?.(chunk),
				onEchoCancellation: setEchoCancellation,
				onAecStats: setAecStats,
				onError: setError,
				onNotice: setNotice,
			});
			handleRef.current = handle;
		},
		[release],
	);

	const stop = useCallback(() => {
		handleRef.current?.stop();
	}, []);

	return { state, error, notice, analyser, echoCancellation, aecStats, start, stop };
}
