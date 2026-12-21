import { useCallback, useEffect, useRef } from "react";

import type { PcmChunk } from "@/audio/types";
import type { StreamingSnapshot } from "@/caption/model";
import type { CaptionLine } from "@/caption/types";
import type { EngineMode } from "@/engine/dual-track";
import type { EngineLoadState } from "@/engine/types";
import { useCaptionTracker } from "@/hooks/use-caption-tracker";
import { useEngineSession } from "@/hooks/use-engine-session";
import { saveCaptionDraft } from "@/storage/caption-store";
import { DEFAULT_SETTINGS } from "@/storage/settings";

export type InferenceState = EngineLoadState;

export interface UseEngineInferenceOptions {
	maxWidth?: number;
}

export interface UseEngineInferenceResult {
	state: InferenceState;
	mode: EngineMode;
	error: { message: string; detail?: string } | null;
	notice: string | null;
	lines: CaptionLine[];
	streaming: StreamingSnapshot;
	load: () => void;
	start: () => void;
	push: (chunk: PcmChunk) => void;
	stop: () => void;
	restore: (lines: readonly CaptionLine[]) => void;
}

export function useEngineInference(
	options: UseEngineInferenceOptions = {},
): UseEngineInferenceResult {
	const audioMsRef = useRef<() => number>(() => 0);
	const tracker = useCaptionTracker({
		maxWidth: options.maxWidth ?? DEFAULT_SETTINGS.maxWidth,
		onPersist: (lines) => {
			void saveCaptionDraft(lines).catch(() => undefined);
		},
	});
	const {
		lines,
		streaming,
		setEngineMode,
		onResult: trackResult,
		onSegment: trackSegment,
		onFinalized: trackFinalized,
		onStopped: trackStopped,
		expireGrace: trackExpireGrace,
		reset: trackerReset,
		restore: trackerRestore,
	} = tracker;

	const session = useEngineSession({
		onResult: (frame) => {
			trackResult(frame, audioMsRef.current());
		},
		onSegment: (frame) => {
			trackSegment(frame);
		},
		onFinalized: (frame) => {
			trackFinalized(frame);
		},
		onStopped: () => {
			trackStopped(audioMsRef.current());
		},
		onGraceExpired: () => {
			trackExpireGrace(audioMsRef.current());
		},
	});
	const {
		start: sessionStart,
		push: sessionPush,
		stop: sessionStop,
		clearMessages,
		mode,
		getAudioMs,
	} = session;

	useEffect(() => {
		audioMsRef.current = getAudioMs;
	}, [getAudioMs]);

	useEffect(() => {
		setEngineMode(mode);
	}, [mode, setEngineMode]);

	const start = useCallback(() => {
		trackerReset();
		clearMessages();
		sessionStart();
	}, [trackerReset, clearMessages, sessionStart]);

	const push = useCallback(
		(chunk: PcmChunk) => {
			sessionPush(chunk);
		},
		[sessionPush],
	);

	const stop = useCallback(() => {
		sessionStop();
	}, [sessionStop]);

	const restore = useCallback(
		(draftLines: readonly CaptionLine[]) => {
			trackerRestore(draftLines);
		},
		[trackerRestore],
	);

	return {
		state: session.state,
		mode: session.mode,
		error: session.error,
		notice: session.notice,
		lines,
		streaming,
		load: session.load,
		start,
		push,
		stop,
		restore,
	};
}
