import { useCallback } from "react";

import { useLocalStorageStore } from "@/hooks/use-local-storage-store";
import { settingsStore, withDefaultTunables, type CaptionSettings } from "@/storage/settings";

export interface UseCaptionSettingsResult {
	settings: CaptionSettings;
	updateSettings: (patch: Partial<CaptionSettings>) => void;
	resetTunableSettings: () => void;
}

export function useCaptionSettings(): UseCaptionSettingsResult {
	const settings = useLocalStorageStore(settingsStore);

	const updateSettings = useCallback((patch: Partial<CaptionSettings>) => {
		settingsStore.update(patch);
	}, []);

	const resetTunableSettings = useCallback(() => {
		settingsStore.write(withDefaultTunables(settingsStore.getSnapshot()));
	}, []);

	return { settings, updateSettings, resetTunableSettings };
}
