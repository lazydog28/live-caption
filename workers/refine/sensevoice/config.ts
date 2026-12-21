// SenseVoice 的 config.yaml 解析与图签名校验。
import {
	asMap,
	parseWavFrontend,
	parseYamlSubset,
	requireInt,
	type YamlMap,
} from "../../engine/frontend/config.ts";
import type { SessionSignatures } from "../../engine/protocol.ts";
import { indexSignatures, requireInput, requireOutput } from "../../ort/signatures.ts";

export interface SenseVoiceFrontendConfig {
	fs: number;
	nMels: number;
	frameLengthMs: number;
	frameShiftMs: number;
	lfrM: number;
	lfrN: number;
	dither: number;
}

export interface SenseVoiceConfig {
	frontend: SenseVoiceFrontendConfig;
	outputSize: number;
}

export function parseSenseVoiceConfig(source: string | YamlMap): SenseVoiceConfig {
	const root = typeof source === "string" ? parseYamlSubset(source) : source;
	const frontend = parseWavFrontend(root, 1.0);
	const encoder = asMap(root["encoder_conf"], "encoder_conf");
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
		outputSize: requireInt(encoder, "output_size", "encoder_conf", 1),
	};
}

export const SENSEVOICE_IO = {
	speech: "speech",
	speechLengths: "speech_lengths",
	language: "language",
	textnorm: "textnorm",
	ctcLogits: "ctc_logits",
	encoderOutLens: "encoder_out_lens",
} as const;

/** 图内前置的特殊 token 帧数（语言/情感/事件/ITN）。 */
export const SENSEVOICE_PREFIX_FRAMES = 4;

export function validateSenseVoiceSignatures(
	signatures: SessionSignatures,
	frontendDim: number,
	vocabSize: number,
): void {
	const map = indexSignatures(signatures);
	for (const name of [
		SENSEVOICE_IO.speech,
		SENSEVOICE_IO.speechLengths,
		SENSEVOICE_IO.language,
		SENSEVOICE_IO.textnorm,
	]) {
		requireInput(map, name, "SenseVoice 图");
	}
	const speech = requireInput(map, SENSEVOICE_IO.speech, "SenseVoice 图");
	const speechDim = speech.dims[2];
	if (typeof speechDim === "number" && speechDim !== frontendDim) {
		throw new Error(
			`SenseVoice speech 维度 ${JSON.stringify(speech.dims)} 与 n_mels×lfr_m=${frontendDim} 不符`,
		);
	}
	requireOutput(map, SENSEVOICE_IO.encoderOutLens, "SenseVoice 图");
	const logits = requireOutput(map, SENSEVOICE_IO.ctcLogits, "SenseVoice 图");
	const logitsDim = logits.dims[2];
	if (typeof logitsDim === "number" && vocabSize > 0 && logitsDim !== vocabSize) {
		throw new Error(
			`SenseVoice ctc_logits 词表维 ${String(logitsDim)} 与 tokens.json（${vocabSize}）不符`,
		);
	}
}
