import { useCallback, useEffect } from "react";

import type {
	AecStats,
	CaptureError,
	CaptureSource,
	CaptureState,
	EchoCancellationApplied,
} from "@/audio/types";
import { useAudioCapture } from "@/hooks/use-audio-capture";
import { useEngineInference, type UseEngineInferenceResult } from "@/hooks/use-engine-inference";
import type { InstalledRecords, ResolvedSelection } from "@/model/selection";
import type { CaptionSettings } from "@/storage/settings";

export interface UseCaptionSessionOptions {
	settings: CaptionSettings;
	records: InstalledRecords;
	resolved: ResolvedSelection;
	recordsReady: boolean;
}

export interface UseCaptionSessionResult {
	inference: UseEngineInferenceResult;
	captureState: CaptureState;
	captureError: CaptureError | null;
	captureNotice: string | null;
	analyser: AnalyserNode | null;
	echoCancellation: EchoCancellationApplied | null;
	aecStats: AecStats | null;
	/** 原子启动：同时开启引擎会话与采音（必须在点击同步栈内调用以保住用户手势）。 */
	start: (source: CaptureSource) => void;
	stop: () => void;
}

/** 字幕会话控制器：保证采音与引擎会话同启同停，故障 / 背压统一收尾。 */
export function useCaptionSession(options: UseCaptionSessionOptions): UseCaptionSessionResult {
	const { settings, records, resolved, recordsReady } = options;
	const inference = useEngineInference({ settings, records, resolved, recordsReady });
	const audio = useAudioCapture({ onChunk: inference.push });
	const { start: startCapture, stop: stopCapture } = audio;
	const { notice, error, stop: inferenceStop, start: inferenceStart } = inference;

	// 引擎提示 / 故障一律停采。
	useEffect(() => {
		if (!notice && !error) return;
		stopCapture();
	}, [notice, error, stopCapture]);

	// 采音结束（用户停止 / 授权失败 / 音轨 ended）统一结束引擎会话走收尾。
	useEffect(() => {
		if (audio.state === "idle" || audio.state === "error") inferenceStop();
	}, [audio.state, inferenceStop]);

	const start = useCallback(
		(source: CaptureSource) => {
			inferenceStart();
			startCapture(source);
		},
		[inferenceStart, startCapture],
	);

	return {
		inference,
		captureState: audio.state,
		captureError: audio.error,
		captureNotice: audio.notice,
		analyser: audio.analyser,
		echoCancellation: audio.echoCancellation,
		aecStats: audio.aecStats,
		start,
		stop: stopCapture,
	};
}
