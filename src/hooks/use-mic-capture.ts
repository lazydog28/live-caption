import { useCallback, useEffect, useRef, useState } from "react";

import { startMicCapture } from "@/audio/mic-capture";
import {
	isCaptureBusy,
	type CaptureError,
	type CaptureState,
	type MicCaptureHandle,
	type PcmChunk,
} from "@/audio/types";

export interface UseMicCaptureOptions {
	onChunk?: (chunk: PcmChunk) => void;
}

export interface UseMicCaptureResult {
	state: CaptureState;
	error: CaptureError | null;
	notice: string | null;
	analyser: AnalyserNode | null;
	/** 必须在点击同步栈内调用，保住 getUserMedia 用户手势。 */
	start: (deviceId?: string) => void;
	stop: () => void;
}

export function useMicCapture(options: UseMicCaptureOptions = {}): UseMicCaptureResult {
	const [state, setState] = useState<CaptureState>("idle");
	const [error, setError] = useState<CaptureError | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
	const handleRef = useRef<MicCaptureHandle | null>(null);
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
		(deviceId?: string) => {
			if (handleRef.current && isCaptureBusy(handleRef.current.state)) return;
			release();
			setError(null);
			setNotice(null);
			setAnalyser(null);
			const handle = startMicCapture(
				{ deviceId },
				{
					onState: (next) => {
						setState(next);
						setAnalyser(next === "running" ? handle.analyser : null);
					},
					onChunk: (chunk) => onChunkRef.current?.(chunk),
					onError: setError,
					onNotice: setNotice,
				},
			);
			handleRef.current = handle;
		},
		[release],
	);

	const stop = useCallback(() => {
		handleRef.current?.stop();
	}, []);

	return { state, error, notice, analyser, start, stop };
}
