// 图张量契约：张量名、fsmn cache 命名与签名校验。
// Worker init（校验）与 pipeline（组 feeds / fetches）共用这一份知识，改图名只改这里。

import type { SessionSignatures } from "../../ort/session.ts";
import { indexSignatures, requireInput, requireOutput } from "../../ort/signatures.ts";
import type { InferenceConfig } from "./config.ts";

/** encoder 图输入 / 输出名。 */
export const ENCODER_IO = {
	speech: "speech",
	speechLengths: "speech_lengths",
	enc: "enc",
	encLen: "enc_len",
	alphas: "alphas",
} as const;

/** decoder 图输入 / 输出名（cache 用 inCacheName / outCacheName）。 */
export const DECODER_IO = {
	embeds: "acoustic_embeds",
	embedsLen: "acoustic_embeds_len",
	sampleIds: "sample_ids",
} as const;

export const inCacheName = (layer: number): string => `in_cache_${layer}`;
export const outCacheName = (layer: number): string => `out_cache_${layer}`;

/**
 * 校验图签名与解析出的配置一致，不符在 init 阶段失败（invalid-model）。
 * 覆盖：张量名、speech 维度（n_mels×lfr_m）、enc 输出 hidden、fsmn cache 层数 / 宽（kernel_size-1）。
 */
export function validateSignatures(
	encoder: SessionSignatures,
	decoder: SessionSignatures,
	frontendDim: number,
	config: InferenceConfig,
): void {
	const encoderMap = indexSignatures(encoder);
	const speech = encoderMap.inputs.get(ENCODER_IO.speech);
	if (!speech || !encoderMap.inputs.has(ENCODER_IO.speechLengths)) {
		throw new Error(
			`encoder 输入不符（期望 ${ENCODER_IO.speech} / ${ENCODER_IO.speechLengths}）：` +
				`${[...encoderMap.inputs.keys()].join(", ")}`,
		);
	}
	// config 与模型不配套时在 init 失败，而不是拖到首个 pcm 才报形状错。
	if (speech.dims[2] !== frontendDim) {
		throw new Error(
			`speech 维度 ${JSON.stringify(speech.dims)} 与 frontend dim=${frontendDim}（n_mels×lfr_m）不符`,
		);
	}
	requireOutput(encoderMap, ENCODER_IO.encLen, "encoder");
	requireOutput(encoderMap, ENCODER_IO.alphas, "encoder");
	const enc = requireOutput(encoderMap, ENCODER_IO.enc, "encoder");
	if (enc.dims[2] !== config.hiddenSize) {
		throw new Error(
			`enc 维度 ${JSON.stringify(enc.dims)} 与 encoder_conf.output_size=${config.hiddenSize} 不符`,
		);
	}

	const decoderMap = indexSignatures(decoder);
	for (const name of [ENCODER_IO.enc, ENCODER_IO.encLen, DECODER_IO.embeds, DECODER_IO.embedsLen]) {
		requireInput(decoderMap, name, "decoder");
	}
	requireOutput(decoderMap, DECODER_IO.sampleIds, "decoder");
	for (let layer = 0; layer < config.fsmnLayers; layer++) {
		const cache = requireInput(decoderMap, inCacheName(layer), "decoder");
		const [, dims1, dims2] = cache.dims;
		if (dims1 !== config.hiddenSize || dims2 !== config.fsmnLorder) {
			throw new Error(
				`${inCacheName(layer)} 维度 ${JSON.stringify(cache.dims)} 与 hiddenSize=${config.hiddenSize} / ` +
					`kernel_size-1=${config.fsmnLorder} 不符`,
			);
		}
		requireOutput(decoderMap, outCacheName(layer), "decoder");
	}
}
