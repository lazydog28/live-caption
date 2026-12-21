import { useCallback, useSyncExternalStore } from "react";

import { normalizeSettings, settingsStore, type CaptionSettings } from "@/storage/settings";

export interface UseCaptionSettingsResult {
	settings: CaptionSettings;
	setMaxWidth: (maxWidth: number) => void;
}

export function useCaptionSettings(): UseCaptionSettingsResult {
	const settings = useSyncExternalStore(
		settingsStore.subscribe,
		settingsStore.getSnapshot,
		settingsStore.getServerSnapshot,
	);

	const setMaxWidth = useCallback((maxWidth: number) => {
		settingsStore.write(normalizeSettings({ maxWidth }));
	}, []);

	return { settings, setMaxWidth };
}
