import { useCallback, useEffect } from "react";

import type { PcmChunk } from "@/audio/types";
import type { StreamingSnapshot } from "@/caption/model";
import type { CaptionLine } from "@/caption/types";
import type { EngineMode } from "@/engine/dual-track";
import type { EngineLoadState } from "@/engine/types";
import { useCaptionTracker } from "@/hooks/use-caption-tracker";
import {
	useEngineSession,
	type ActiveModels,
	type EngineSessionOptions,
} from "@/hooks/use-engine-session";
import { saveCaptionDraft } from "@/storage/caption-store";

export type InferenceState = EngineLoadState;

export type UseEngineInferenceOptions = EngineSessionOptions;

export interface UseEngineInferenceResult {
	state: InferenceState;
	mode: EngineMode;
	error: { message: string; detail?: string } | null;
	notice: string | null;
	models: ActiveModels;
	sessionActive: boolean;
	lines: CaptionLine[];
	streaming: StreamingSnapshot;
	load: () => void;
	start: () => void;
	push: (chunk: PcmChunk) => void;
	stop: () => void;
	restore: (lines: readonly CaptionLine[]) => void;
}

export function useEngineInference(options: UseEngineInferenceOptions): UseEngineInferenceResult {
	const { settings } = options;
	const tracker = useCaptionTracker({
		maxWidth: settings.maxWidth,
		maxDurationMs: settings.maxDurationMs,
		onPersist: (lines) => {
			void saveCaptionDraft(lines).catch(() => undefined);
		},
	});
	const {
		lines,
		streaming,
		setEngineMode,
		onResult,
		onSegment,
		onFinalized,
		onStopped,
		expireGrace,
		reset: trackerReset,
		restore: trackerRestore,
	} = tracker;

	const session = useEngineSession(options, {
		onResult,
		onSegment,
		onFinalized,
		onStopped,
		onGraceExpired: expireGrace,
	});
	const {
		start: sessionStart,
		push: sessionPush,
		stop: sessionStop,
		clearMessages,
		mode,
		models,
		sessionActive,
	} = session;

	useEffect(() => {
		setEngineMode(mode);
	}, [mode, setEngineMode]);

	const start = useCallback(() => {
		trackerReset();
		clearMessages();
		sessionStart();
	}, [trackerReset, clearMessages, sessionStart]);

	return {
		state: session.state,
		mode,
		error: session.error,
		notice: session.notice,
		models,
		sessionActive,
		lines,
		streaming,
		load: session.load,
		start,
		push: sessionPush,
		stop: sessionStop,
		restore: trackerRestore,
	};
}
