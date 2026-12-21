// 推理层参数提取：predictor / decoder 配置。
// predictor 卷积在 encoder 图内（alphas 是图输出），l_order / r_order 解析但不消费。

import {
	asMap,
	parseYamlSubset,
	requireInt,
	requireNumber,
	type YamlMap,
} from "../frontend/config.ts";

/** 推理消费的全部配置。 */
export interface InferenceConfig {
	/** encoder_conf.output_size：CIF / decoder 的 hidden 维度。 */
	hiddenSize: number;
	/** predictor_conf.threshold：CIF fire 阈值。 */
	cifThreshold: number;
	/** predictor_conf.tail_threshold：lastChunk 尾帧 alpha。 */
	tailThreshold: number;
	/** decoder_conf.num_blocks：fsmn cache 层数。 */
	fsmnLayers: number;
	/** decoder_conf.kernel_size - 1：fsmn cache 宽度。 */
	fsmnLorder: number;
}

/** 接受 YAML 原文或已解析的根映射（与 parseFrontendConfig 共用一次解析结果）。 */
export function parseInferenceConfig(source: string | YamlMap): InferenceConfig {
	const root = typeof source === "string" ? parseYamlSubset(source) : source;
	const encoder = asMap(root["encoder_conf"], "encoder_conf");
	const predictor = asMap(root["predictor_conf"], "predictor_conf");
	const decoder = asMap(root["decoder_conf"], "decoder_conf");

	const hiddenSize = requireInt(encoder, "output_size", "encoder_conf", 1);
	const cifThreshold = requireNumber(predictor, "threshold", "predictor_conf");
	if (!(cifThreshold > 0)) {
		throw new Error(`config.yaml：predictor_conf.threshold 必须 >0（实际 ${cifThreshold}）`);
	}
	const tailThreshold = requireNumber(predictor, "tail_threshold", "predictor_conf");
	if (tailThreshold < 0) {
		throw new Error(`config.yaml：predictor_conf.tail_threshold 不能为负（实际 ${tailThreshold}）`);
	}
	const fsmnLayers = requireInt(decoder, "num_blocks", "decoder_conf", 1);
	const kernelSize = requireInt(decoder, "kernel_size", "decoder_conf", 2);
	return {
		hiddenSize,
		cifThreshold,
		tailThreshold,
		fsmnLayers,
		fsmnLorder: kernelSize - 1,
	};
}
