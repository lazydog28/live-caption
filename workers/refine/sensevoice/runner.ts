// SenseVoiceSmall 整段识别：前端 → 4 输入图 → CTC 贪心 → 词表拼接。
import type { CmvnStats } from "../../engine/frontend/cmvn.ts";
import type { FeedTensor, InferenceSession } from "../../ort/session.ts";
import { SENSEVOICE_IO, type SenseVoiceConfig } from "./config.ts";
import { ctcGreedyWithFrames } from "./ctc.ts";
import { SenseVoiceFrontend } from "./frontend.ts";
import { tokensToText } from "./text.ts";

/** 强制中文（图内 language=zh）。 */
export const SENSEVOICE_LANGUAGE_ZH = 3;
/** 逆文本规整由模型图内完成（textnorm=withitn）。 */
export const SENSEVOICE_TEXTNORM_WITHITN = 14;

export class SenseVoiceRunner {
	private readonly session: InferenceSession;
	private readonly frontend: SenseVoiceFrontend;
	private readonly table: readonly string[];

	constructor(
		session: InferenceSession,
		config: SenseVoiceConfig,
		cmvn: CmvnStats,
		table: readonly string[],
	) {
		this.session = session;
		this.frontend = new SenseVoiceFrontend(config.frontend, cmvn);
		this.table = table;
	}

	/** 整段识别；输入为 [-1,1] float32 的 VAD 段。 */
	async transcribe(samples: Float32Array): Promise<string> {
		const extracted = this.frontend.extract(samples);
		if (extracted.frames === 0) return "";
		const dim = extracted.feats.length / extracted.frames;

		const feeds: Record<string, FeedTensor> = {
			[SENSEVOICE_IO.speech]: {
				type: "float32",
				data: extracted.feats,
				dims: [1, extracted.frames, dim],
			},
			[SENSEVOICE_IO.speechLengths]: {
				type: "int32",
				data: Int32Array.of(extracted.frames),
				dims: [1],
			},
			[SENSEVOICE_IO.language]: {
				type: "int32",
				data: Int32Array.of(SENSEVOICE_LANGUAGE_ZH),
				dims: [1],
			},
			[SENSEVOICE_IO.textnorm]: {
				type: "int32",
				data: Int32Array.of(SENSEVOICE_TEXTNORM_WITHITN),
				dims: [1],
			},
		};
		const fetches: Record<string, FeedTensor | null> = {
			[SENSEVOICE_IO.ctcLogits]: null,
			[SENSEVOICE_IO.encoderOutLens]: null,
		};
		const outputs = await this.session.run(feeds, fetches);
		const logits = outputs[SENSEVOICE_IO.ctcLogits];
		const lengths = outputs[SENSEVOICE_IO.encoderOutLens];
		if (!logits || !lengths) {
			throw new Error("SenseVoice 推理输出缺少 ctc_logits / encoder_out_lens");
		}

		const vocabSize = logits.dims[2];
		if (typeof vocabSize !== "number") {
			throw new Error(`SenseVoice ctc_logits 维度异常：${JSON.stringify(logits.dims)}`);
		}
		const logitsFrames = logits.dims[1];
		if (typeof logitsFrames !== "number") {
			throw new Error(`SenseVoice ctc_logits 维度异常：${JSON.stringify(logits.dims)}`);
		}
		const logitsData = logits.data;
		if (!(logitsData instanceof Float32Array)) {
			throw new Error("SenseVoice ctc_logits 数据类型异常");
		}
		const lengthsData = lengths.data;
		if (!(lengthsData instanceof Int32Array)) {
			throw new Error("SenseVoice encoder_out_lens 数据类型异常");
		}
		// encoder_out_lens = LFR 帧数 + 4（图内前置四个特殊 token 帧）。
		const validFrames = Math.min(lengthsData[0], logitsFrames);
		const tokens = ctcGreedyWithFrames(logitsData, validFrames, vocabSize);
		return tokensToText(tokens, this.table);
	}
}
