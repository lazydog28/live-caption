// FSMN-VAD 的 config.yaml 解析与图签名校验。
// 该模型的 frontend_conf 为 WavFrontendOnline，model_conf 对应 VADXOptions 字段。
import { SAMPLE_RATE } from "../../audio-constants.ts";
import { indexSignatures, requireInput, requireOutput } from "../../ort/signatures.ts";
import {
	asMap,
	parseWavFrontend,
	parseYamlSubset,
	requireInt,
	type YamlMap,
} from "../frontend/config.ts";
import type { SessionSignatures, VadTuning } from "../protocol.ts";
import {
	clampTuningRange,
	TUNING_DEFAULTS,
	VAD_END_SILENCE_RANGE,
	VAD_MAX_SEGMENT_RANGE,
	VAD_SPEECH_NOISE_RANGE,
} from "../tuning.ts";
import type { VadOptions } from "./e2e-vad.ts";
import type { VadFrontendConfig } from "./frontend.ts";

export interface VadEncoderConfig {
	inputDim: number;
	fsmnLayers: number;
	projDim: number;
	outputDim: number;
	lorder: number;
}

export interface VadConfig {
	frontend: VadFrontendConfig;
	encoder: VadEncoderConfig;
	options: VadOptions;
}

function optionalNumber(map: YamlMap, key: string, context: string, fallback: number): number {
	const value = map[key];
	if (value === undefined || value === null) return fallback;
	if (typeof value !== "number" || !Number.isFinite(value)) {
		throw new Error(`config.yaml：${context}.${key} 必须是数值（实际 ${JSON.stringify(value)}）`);
	}
	return value;
}

function optionalBoolean(map: YamlMap, key: string, context: string, fallback: boolean): boolean {
	const value = map[key];
	if (value === undefined || value === null) return fallback;
	if (typeof value !== "boolean") {
		throw new Error(`config.yaml：${context}.${key} 必须是布尔（实际 ${JSON.stringify(value)}）`);
	}
	return value;
}

function optionalInt(map: YamlMap, key: string, context: string, fallback: number): number {
	return Math.trunc(optionalNumber(map, key, context, fallback));
}

function optionalNumberArray(
	map: YamlMap,
	key: string,
	context: string,
	fallback: readonly number[],
): number[] {
	const value = map[key];
	if (value === undefined || value === null) return [...fallback];
	if (!Array.isArray(value)) {
		throw new Error(
			`config.yaml：${context}.${key} 必须是数值列表（实际 ${JSON.stringify(value)}）`,
		);
	}
	const result: number[] = [];
	for (const item of value) {
		if (typeof item !== "number" || !Number.isFinite(item)) {
			throw new Error(
				`config.yaml：${context}.${key} 必须是数值列表（实际 ${JSON.stringify(value)}）`,
			);
		}
		result.push(Math.trunc(item));
	}
	return result;
}

/** 解析 VAD config.yaml；接受原文或已解析根映射。 */
export function parseVadConfig(source: string | YamlMap): VadConfig {
	const root = typeof source === "string" ? parseYamlSubset(source) : source;
	const model = asMap(root["model_conf"], "model_conf");
	const encoder = asMap(root["encoder_conf"], "encoder_conf");
	const frontend = parseWavFrontend(root, 0.0);

	const silencePdfNum = optionalInt(model, "silence_pdf_num", "model_conf", 1);
	const silPdfIds = optionalNumberArray(model, "sil_pdf_ids", "model_conf", [0]);
	if (silPdfIds.length !== silencePdfNum) {
		throw new Error(
			`config.yaml：model_conf.sil_pdf_ids 数量 ${silPdfIds.length} 与 silence_pdf_num=${silencePdfNum} 不符`,
		);
	}

	return {
		frontend: {
			fs: frontend.fs,
			nMels: frontend.nMels,
			frameLengthMs: frontend.frameLengthMs,
			frameShiftMs: frontend.frameShiftMs,
			lfrM: frontend.lfrM,
			lfrN: frontend.lfrN,
			dither: frontend.dither,
		},
		encoder: {
			inputDim: optionalInt(encoder, "input_dim", "encoder_conf", frontend.dim),
			fsmnLayers: requireInt(encoder, "fsmn_layers", "encoder_conf", 1),
			projDim: requireInt(encoder, "proj_dim", "encoder_conf", 1),
			outputDim: requireInt(encoder, "output_dim", "encoder_conf", 1),
			lorder: optionalInt(encoder, "lorder", "encoder_conf", 20),
		},
		options: {
			sampleRate: optionalInt(model, "sample_rate", "model_conf", SAMPLE_RATE),
			detectMode: optionalInt(model, "detect_mode", "model_conf", 1),
			maxEndSilenceTime: optionalNumber(
				model,
				"max_end_silence_time",
				"model_conf",
				TUNING_DEFAULTS.vadEndSilenceMs,
			),
			maxStartSilenceTime: optionalNumber(model, "max_start_silence_time", "model_conf", 3000),
			doStartPointDetection: optionalBoolean(model, "do_start_point_detection", "model_conf", true),
			doEndPointDetection: optionalBoolean(model, "do_end_point_detection", "model_conf", true),
			windowSizeMs: optionalNumber(model, "window_size_ms", "model_conf", 200),
			silToSpeechTimeThres: optionalNumber(model, "sil_to_speech_time_thres", "model_conf", 150),
			speechToSilTimeThres: optionalNumber(model, "speech_to_sil_time_thres", "model_conf", 150),
			speech2NoiseRatio: optionalNumber(model, "speech_2_noise_ratio", "model_conf", 1.0),
			doExtend: optionalInt(model, "do_extend", "model_conf", 1),
			lookbackTimeStartPoint: optionalNumber(model, "lookback_time_start_point", "model_conf", 200),
			lookaheadTimeEndPoint: optionalNumber(model, "lookahead_time_end_point", "model_conf", 100),
			maxSingleSegmentTime: optionalNumber(
				model,
				"max_single_segment_time",
				"model_conf",
				TUNING_DEFAULTS.vadMaxSegmentMs,
			),
			snrThres: optionalNumber(model, "snr_thres", "model_conf", -100.0),
			noiseFrameNumUsedForSnr: optionalInt(
				model,
				"noise_frame_num_used_for_snr",
				"model_conf",
				100,
			),
			decibelThres: optionalNumber(model, "decibel_thres", "model_conf", -100.0),
			speechNoiseThres: optionalNumber(
				model,
				"speech_noise_thres",
				"model_conf",
				TUNING_DEFAULTS.vadSpeechNoiseThres,
			),
			fePriorThres: optionalNumber(model, "fe_prior_thres", "model_conf", 1e-4),
			silencePdfNum,
			silPdfIds,
			speechNoiseThreshLow: optionalNumber(model, "speech_noise_thresh_low", "model_conf", -0.1),
			speechNoiseThreshHigh: optionalNumber(model, "speech_noise_thresh_high", "model_conf", 0.3),
			outputFrameProbs: optionalBoolean(model, "output_frame_probs", "model_conf", false),
			frameInMs: optionalNumber(model, "frame_in_ms", "model_conf", 10),
			frameLengthMs: optionalNumber(model, "frame_length_ms", "model_conf", 25),
		},
	};
}

function clampVadOption(
	value: number,
	range: Readonly<{ min: number; max: number }>,
	fallback: number,
): number {
	if (!Number.isFinite(value)) return fallback;
	return clampTuningRange(value, range);
}

/** 用设置项覆盖 VAD 配置中的端点参数；未提供 tuning 时沿用 config.yaml 解析值。 */
export function applyVadTuning(config: VadConfig, tuning?: VadTuning): VadConfig {
	if (!tuning) return config;
	const options = config.options;
	return {
		...config,
		options: {
			...options,
			maxEndSilenceTime: clampVadOption(
				tuning.maxEndSilenceTime,
				VAD_END_SILENCE_RANGE,
				options.maxEndSilenceTime,
			),
			speechNoiseThres: clampVadOption(
				tuning.speechNoiseThres,
				VAD_SPEECH_NOISE_RANGE,
				options.speechNoiseThres,
			),
			maxSingleSegmentTime: clampVadOption(
				tuning.maxSingleSegmentTime,
				VAD_MAX_SEGMENT_RANGE,
				options.maxSingleSegmentTime,
			),
		},
	};
}

/** VAD 图张量名：speech + in_cache0..3 → logits + out_cache0..3。 */
export const VAD_IO = {
	speech: "speech",
	logits: "logits",
} as const;

export const vadInCacheName = (layer: number): string => `in_cache${layer}`;
export const vadOutCacheName = (layer: number): string => `out_cache${layer}`;

/**
 * 校验 VAD 图签名与配置一致：层数取 encoder_conf.fsmn_layers，
 * cache 形如 (1, proj_dim, lorder-1, 1)。
 */
export function validateVadSignatures(
	signatures: SessionSignatures,
	layers: number,
	projDim: number,
	hiddenSize: number,
	outputDim: number,
): void {
	const map = indexSignatures(signatures);
	const speech = requireInput(map, VAD_IO.speech, "VAD 图");
	const speechDim = speech.dims[2];
	if (typeof speechDim === "number" && speechDim !== hiddenSize) {
		throw new Error(
			`VAD speech 维度 ${JSON.stringify(speech.dims)} 与 n_mels×lfr_m=${hiddenSize} 不符`,
		);
	}
	const logits = requireOutput(map, VAD_IO.logits, "VAD 图");
	const logitsDim = logits.dims[2];
	if (typeof logitsDim === "number" && logitsDim !== outputDim) {
		throw new Error(
			`VAD logits 维度 ${JSON.stringify(logits.dims)} 与 encoder_conf.output_dim=${outputDim} 不符`,
		);
	}
	for (let layer = 0; layer < layers; layer++) {
		const cache = requireInput(map, vadInCacheName(layer), "VAD 图");
		if (cache.dims[1] !== projDim) {
			throw new Error(
				`${vadInCacheName(layer)} 维度 ${JSON.stringify(cache.dims)} 与 proj_dim=${projDim} 不符`,
			);
		}
		requireOutput(map, vadOutCacheName(layer), "VAD 图");
	}
}
