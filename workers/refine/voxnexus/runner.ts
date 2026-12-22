import { VOXNEXUS_IO } from "../../engine/voxnexus/config.ts";
// VoxNexus 非流式整段复核：fbank 整段前端 → offline encoder（x / x_lens）→
// modified beam search transducer → byte-BPE 文本还原。
import {
	extractVoxNexusOfflineFeatures,
	VOXNEXUS_FEATURE_DIM,
} from "../../engine/voxnexus/frontend.ts";
import { decodeVoxNexusIds } from "../../engine/voxnexus/text.ts";
import { VoxNexusTransducer, type TransducerConfig } from "../../engine/voxnexus/transducer.ts";
import type { FeedTensor, InferenceSession } from "../../ort/session.ts";

export class VoxNexusOfflineRunner {
	private readonly encoder: InferenceSession;
	private readonly transducer: VoxNexusTransducer;
	private readonly tokens: readonly string[];

	constructor(
		encoder: InferenceSession,
		decoder: InferenceSession,
		joiner: InferenceSession,
		tokens: readonly string[],
		transducerConfig: TransducerConfig,
	) {
		this.encoder = encoder;
		this.tokens = tokens;
		this.transducer = new VoxNexusTransducer(decoder, joiner, transducerConfig);
	}

	/** 整段识别；输入为 [-1,1] float32 的 VAD 段。 */
	async transcribe(samples: Float32Array): Promise<string> {
		const extracted = extractVoxNexusOfflineFeatures(samples);
		if (extracted.frames === 0) return "";

		const feeds: Record<string, FeedTensor> = {
			[VOXNEXUS_IO.offlineEncoderX]: {
				type: "float32",
				data: extracted.feats,
				dims: [1, extracted.frames, VOXNEXUS_FEATURE_DIM],
			},
			[VOXNEXUS_IO.offlineEncoderXLens]: {
				type: "int64",
				data: BigInt64Array.from([BigInt(extracted.frames)]),
				dims: [1],
			},
		};
		const outputs = await this.encoder.run(feeds, {
			[VOXNEXUS_IO.offlineEncoderOut]: null,
			[VOXNEXUS_IO.offlineEncoderOutLens]: null,
		});
		const encTensor = outputs[VOXNEXUS_IO.offlineEncoderOut];
		const lensTensor = outputs[VOXNEXUS_IO.offlineEncoderOutLens];
		if (!encTensor || !lensTensor) {
			throw new Error("VoxNexus 离线 encoder 缺少 encoder_out / encoder_out_lens 输出");
		}
		if (!(encTensor.data instanceof Float32Array)) {
			throw new Error("VoxNexus 离线 encoder_out 不是 float32 数据");
		}
		if (!(lensTensor.data instanceof BigInt64Array)) {
			throw new Error("VoxNexus 离线 encoder_out_lens 不是 int64 数据");
		}
		const dimFrames = encTensor.dims[1];
		if (typeof dimFrames !== "number") {
			throw new Error(`VoxNexus 离线 encoder_out 维度异常：${JSON.stringify(encTensor.dims)}`);
		}
		const validFrames = Math.min(Number(lensTensor.data[0] ?? 0n), dimFrames);
		if (!Number.isInteger(validFrames) || validFrames <= 0) return "";

		const ids = await this.transducer.decodeEncoderOut(encTensor.data, validFrames);
		return decodeVoxNexusIds(ids, this.tokens);
	}
}
