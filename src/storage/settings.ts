// 界面设置：localStorage 单键 JSON；坏值或存储异常时回退默认值。
import type { CaptureSourceKind } from "@/audio/types";
import { createLocalStorageStore } from "@/lib/local-storage-store";

import {
	DECODE_BEAM_WIDTH_RANGE,
	DECODE_BLANK_PENALTY_RANGE,
	REFINE_GRACE_RANGE,
	TUNING_DEFAULTS,
	VAD_END_SILENCE_RANGE,
	VAD_MAX_SEGMENT_RANGE,
	VAD_SPEECH_NOISE_RANGE,
	type TuningRange,
} from "../../workers/engine/tuning";

export type CaptionFontSize = "small" | "standard" | "large" | "xlarge";

export const FONT_SIZE_OPTIONS: readonly CaptionFontSize[] = [
	"small",
	"standard",
	"large",
	"xlarge",
];

export const FONT_SIZE_LABELS: Readonly<Record<CaptionFontSize, string>> = {
	small: "小",
	standard: "标准",
	large: "大",
	xlarge: "特大",
};

export const ROWS_PER_ITEM_OPTIONS: readonly number[] = [1, 2, 3];

export interface CaptionSettings {
	/** 字幕行可见宽度上限：中日韩字符记 1，拉丁/数字记 0.5。 */
	maxWidth: number;
	/** 正文字号档位（正文字号 + 流式高亮字号）。 */
	fontSize: CaptionFontSize;
	/** 每条字幕最多显示的行数（1–3）。 */
	rowsPerItem: number;
	/** 新字幕变化时是否自动滚动到底部跟随。 */
	autoFollow: boolean;
	/** 纯流式降级模式下单行提交的最长音频时长（ms）。 */
	maxDurationMs: number;
	/** VAD 句末静音阈值（ms）：越大切句越慢、段落越长。 */
	vadEndSilenceMs: number;
	/** VAD 语音/噪声判定灵敏度阈值（越大越严格）。 */
	vadSpeechNoiseThres: number;
	/** VAD 单段最长时长（ms）；上限受精修复核 60s PCM 窗口约束。 */
	vadMaxSegmentMs: number;
	/** VoxNexus 解码 beam 宽度（仅 VoxNexus 模型生效）。 */
	decodeBeamWidth: number;
	/** VoxNexus 解码 blank penalty（仅 VoxNexus 模型生效）。 */
	decodeBlankPenalty: number;
	/** 引擎停止后等待在途复核完成的宽限（ms）。 */
	refineGraceMs: number;
	/** 声音来源偏好：麦克风或标签页/屏幕音频。 */
	source: CaptureSourceKind;
	/** 麦克风是否开启软件 AEC3（需共享系统音频作为参考）。 */
	softwareAec: boolean;
}

export type NumericSettingRange = TuningRange;

export type NumericSettingKey =
	| "maxWidth"
	| "rowsPerItem"
	| "maxDurationMs"
	| "vadEndSilenceMs"
	| "vadSpeechNoiseThres"
	| "vadMaxSegmentMs"
	| "decodeBeamWidth"
	| "decodeBlankPenalty"
	| "refineGraceMs";

export const SETTINGS_RANGES: Readonly<Record<NumericSettingKey, NumericSettingRange>> = {
	maxWidth: { min: 10, max: 100, step: 1 },
	rowsPerItem: { min: 1, max: 3, step: 1 },
	maxDurationMs: { min: 3000, max: 15000, step: 500 },
	vadEndSilenceMs: VAD_END_SILENCE_RANGE,
	vadSpeechNoiseThres: VAD_SPEECH_NOISE_RANGE,
	vadMaxSegmentMs: VAD_MAX_SEGMENT_RANGE,
	decodeBeamWidth: DECODE_BEAM_WIDTH_RANGE,
	decodeBlankPenalty: DECODE_BLANK_PENALTY_RANGE,
	refineGraceMs: REFINE_GRACE_RANGE,
};

export const DEFAULT_SETTINGS: CaptionSettings = {
	maxWidth: 30,
	fontSize: "standard",
	rowsPerItem: 2,
	autoFollow: true,
	maxDurationMs: 7000,
	...TUNING_DEFAULTS,
	source: "mic",
	softwareAec: false,
};

const STORAGE_KEY = "live-caption:settings";
const SETTINGS_EVENT = "live-caption:settings-change";

function readOwn(raw: object, key: string): unknown {
	return Object.getOwnPropertyDescriptor(raw, key)?.value;
}

function normalizeSource(raw: unknown): CaptureSourceKind {
	return raw === "display" ? "display" : "mic";
}

/** 字号枚举解析：设置对话框与归一化共用。 */
export function parseCaptionFontSize(value: unknown): CaptionFontSize | null {
	for (const option of FONT_SIZE_OPTIONS) {
		if (value === option) return option;
	}
	return null;
}

/** 每条行数选项解析：设置对话框与归一化共用。 */
export function parseRowsPerItem(value: string): number | null {
	const parsed = Number(value);
	return ROWS_PER_ITEM_OPTIONS.includes(parsed) ? parsed : null;
}

function normalizeFontSize(raw: unknown): CaptionFontSize {
	return parseCaptionFontSize(raw) ?? DEFAULT_SETTINGS.fontSize;
}

function stepDecimals(step: number): number {
	const text = String(step);
	const dot = text.indexOf(".");
	return dot === -1 ? 0 : text.length - dot - 1;
}

/** 取整并吸附到步进网格，再夹在范围内；结果按步进小数位修掉浮点误差。 */
export function clampToRange(value: number, range: NumericSettingRange): number {
	const clamped = Math.min(range.max, Math.max(range.min, value));
	const snapped = range.min + Math.round((clamped - range.min) / range.step) * range.step;
	const bounded = Math.min(range.max, Math.max(range.min, snapped));
	return Number(bounded.toFixed(stepDecimals(range.step)));
}

function normalizeNumber(raw: unknown, key: NumericSettingKey): number {
	if (typeof raw !== "number" || !Number.isFinite(raw)) return DEFAULT_SETTINGS[key];
	return clampToRange(raw, SETTINGS_RANGES[key]);
}

/** 归一化任意输入：数值吸附步进并限制范围，枚举与布尔严格校验，非法值各自回退默认。 */
export function normalizeSettings(raw: unknown): CaptionSettings {
	if (typeof raw !== "object" || raw === null) return { ...DEFAULT_SETTINGS };
	const autoFollowCandidate = readOwn(raw, "autoFollow");
	return {
		maxWidth: normalizeNumber(readOwn(raw, "maxWidth"), "maxWidth"),
		fontSize: normalizeFontSize(readOwn(raw, "fontSize")),
		rowsPerItem: normalizeNumber(readOwn(raw, "rowsPerItem"), "rowsPerItem"),
		autoFollow:
			typeof autoFollowCandidate === "boolean" ? autoFollowCandidate : DEFAULT_SETTINGS.autoFollow,
		maxDurationMs: normalizeNumber(readOwn(raw, "maxDurationMs"), "maxDurationMs"),
		vadEndSilenceMs: normalizeNumber(readOwn(raw, "vadEndSilenceMs"), "vadEndSilenceMs"),
		vadSpeechNoiseThres: normalizeNumber(
			readOwn(raw, "vadSpeechNoiseThres"),
			"vadSpeechNoiseThres",
		),
		vadMaxSegmentMs: normalizeNumber(readOwn(raw, "vadMaxSegmentMs"), "vadMaxSegmentMs"),
		decodeBeamWidth: normalizeNumber(readOwn(raw, "decodeBeamWidth"), "decodeBeamWidth"),
		decodeBlankPenalty: normalizeNumber(readOwn(raw, "decodeBlankPenalty"), "decodeBlankPenalty"),
		refineGraceMs: normalizeNumber(readOwn(raw, "refineGraceMs"), "refineGraceMs"),
		source: normalizeSource(readOwn(raw, "source")),
		softwareAec: readOwn(raw, "softwareAec") === true,
	};
}

/** 恢复可调参数的推荐默认值，保留声音来源与软件 AEC 开关。 */
export function withDefaultTunables(current: CaptionSettings): CaptionSettings {
	return { ...DEFAULT_SETTINGS, source: current.source, softwareAec: current.softwareAec };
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
	normalize: normalizeSettings,
	serialize: (settings) => JSON.stringify(settings),
});
