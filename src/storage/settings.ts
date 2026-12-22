// 界面设置：localStorage 单键 JSON；坏值或存储异常时回退默认值。
import type { CaptureSourceKind } from "@/audio/types";
import { createLocalStorageStore } from "@/lib/local-storage-store";

export interface CaptionSettings {
	/** 字幕行可见宽度上限：中日韩字符记 1，拉丁/数字记 0.5。 */
	maxWidth: number;
	/** 声音来源偏好：麦克风或标签页/屏幕音频。 */
	source: CaptureSourceKind;
	/** 麦克风是否开启软件 AEC3（需共享系统音频作为参考）。 */
	softwareAec: boolean;
}

export const DEFAULT_SETTINGS: CaptionSettings = {
	maxWidth: 30,
	source: "mic",
	softwareAec: false,
};
export const SETTINGS_RANGE: Readonly<{ min: number; max: number }> = { min: 10, max: 100 };

const STORAGE_KEY = "live-caption:settings";
const SETTINGS_EVENT = "live-caption:settings-change";

function normalizeSource(raw: unknown): CaptureSourceKind {
	return raw === "display" ? "display" : "mic";
}

/** 归一化任意输入：行宽取整并限制在 10–100，来源只接受 mic/display，非法值各自回退默认。 */
export function normalizeSettings(raw: unknown): CaptionSettings {
	if (typeof raw !== "object" || raw === null) return { ...DEFAULT_SETTINGS };
	const widthDescriptor = Object.getOwnPropertyDescriptor(raw, "maxWidth");
	const widthCandidate: unknown = widthDescriptor?.value;
	const sourceDescriptor = Object.getOwnPropertyDescriptor(raw, "source");
	const sourceCandidate: unknown = sourceDescriptor?.value;
	const softwareAecDescriptor = Object.getOwnPropertyDescriptor(raw, "softwareAec");
	const softwareAecCandidate: unknown = softwareAecDescriptor?.value;
	const maxWidth =
		typeof widthCandidate === "number" && Number.isFinite(widthCandidate)
			? Math.min(SETTINGS_RANGE.max, Math.max(SETTINGS_RANGE.min, Math.round(widthCandidate)))
			: DEFAULT_SETTINGS.maxWidth;
	return {
		maxWidth,
		source: normalizeSource(sourceCandidate),
		softwareAec: softwareAecCandidate === true,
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
