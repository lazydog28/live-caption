// 界面设置：localStorage 单键 JSON；坏值或存储异常时回退默认值。
import { createLocalStorageStore } from "@/lib/local-storage-store";

export interface CaptionSettings {
	/** 字幕行可见宽度上限：中日韩字符记 1，拉丁/数字记 0.5。 */
	maxWidth: number;
}

export const DEFAULT_SETTINGS: CaptionSettings = { maxWidth: 30 };
export const SETTINGS_RANGE: Readonly<{ min: number; max: number }> = { min: 10, max: 100 };

const STORAGE_KEY = "live-caption:settings";
const SETTINGS_EVENT = "live-caption:settings-change";

/** 归一化任意输入：取整并限制在 10–100；非有限数字回退默认值。 */
export function normalizeSettings(raw: unknown): CaptionSettings {
	if (typeof raw !== "object" || raw === null) return { ...DEFAULT_SETTINGS };
	const descriptor = Object.getOwnPropertyDescriptor(raw, "maxWidth");
	const candidate: unknown = descriptor?.value;
	if (typeof candidate !== "number" || !Number.isFinite(candidate)) {
		return { ...DEFAULT_SETTINGS };
	}
	return {
		maxWidth: Math.min(SETTINGS_RANGE.max, Math.max(SETTINGS_RANGE.min, Math.round(candidate))),
	};
}

function parseStoredSettings(raw: string | null): CaptionSettings {
	if (raw === null) return { ...DEFAULT_SETTINGS };
	try {
		return normalizeSettings(JSON.parse(raw));
	} catch {
		return { ...DEFAULT_SETTINGS };
	}
}

export const settingsStore = createLocalStorageStore<CaptionSettings>({
	key: STORAGE_KEY,
	eventName: SETTINGS_EVENT,
	fallback: DEFAULT_SETTINGS,
	parse: parseStoredSettings,
	serialize: (settings) => JSON.stringify(normalizeSettings(settings)),
});
