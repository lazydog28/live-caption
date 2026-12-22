// 引擎可调参数的唯一真源：主线程设置归一化与 Worker 侧钳制共用，避免范围 / 默认值漂移。
export interface TuningRange {
	readonly min: number;
	readonly max: number;
	readonly step: number;
}

export const VAD_END_SILENCE_RANGE = {
	min: 300,
	max: 3000,
	step: 100,
} as const satisfies TuningRange;
export const VAD_SPEECH_NOISE_RANGE = {
	min: 0.2,
	max: 0.9,
	step: 0.05,
} as const satisfies TuningRange;
export const VAD_MAX_SEGMENT_RANGE = {
	min: 10_000,
	max: 60_000,
	step: 1000,
} as const satisfies TuningRange;
export const DECODE_BEAM_WIDTH_RANGE = { min: 1, max: 8, step: 1 } as const satisfies TuningRange;
export const DECODE_BLANK_PENALTY_RANGE = {
	min: 0,
	max: 2,
	step: 0.1,
} as const satisfies TuningRange;
export const REFINE_GRACE_RANGE = {
	min: 1000,
	max: 15_000,
	step: 500,
} as const satisfies TuningRange;

export const TUNING_DEFAULTS = {
	vadEndSilenceMs: 800,
	vadSpeechNoiseThres: 0.6,
	vadMaxSegmentMs: 60_000,
	decodeBeamWidth: 4,
	decodeBlankPenalty: 0.6,
	refineGraceMs: 5000,
} as const;

/** 仅做上下界钳制；非有限值由调用方决定回退策略。 */
export function clampTuningRange(
	value: number,
	range: Readonly<{ min: number; max: number }>,
): number {
	return Math.min(range.max, Math.max(range.min, value));
}
