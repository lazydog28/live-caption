import { useCallback } from "react";

import type { CaptureSourceKind } from "@/audio/types";
import { useLocalStorageStore } from "@/hooks/use-local-storage-store";
import { settingsStore, type CaptionSettings } from "@/storage/settings";

export interface UseCaptionSettingsResult {
	settings: CaptionSettings;
	setMaxWidth: (maxWidth: number) => void;
	setSource: (source: CaptureSourceKind) => void;
	setSoftwareAec: (softwareAec: boolean) => void;
}

export function useCaptionSettings(): UseCaptionSettingsResult {
	const settings = useLocalStorageStore(settingsStore);

	const setMaxWidth = useCallback((maxWidth: number) => {
		settingsStore.update({ maxWidth });
	}, []);

	const setSource = useCallback((source: CaptureSourceKind) => {
		settingsStore.update({ source });
	}, []);

	const setSoftwareAec = useCallback((softwareAec: boolean) => {
		settingsStore.update({ softwareAec });
	}, []);

	return { settings, setMaxWidth, setSource, setSoftwareAec };
}
