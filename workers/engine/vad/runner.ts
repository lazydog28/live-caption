// FSMN-VAD 流式运行器：波形对齐前端 → ONNX 图（4 层 cache）→ E2EVadModel。
import type { FeedTensor, InferenceSession } from "../../ort/session.ts";
import type { CmvnStats } from "../frontend/cmvn.ts";
import { VAD_IO, type VadConfig, vadInCacheName, vadOutCacheName } from "./config.ts";
import { E2EVadModel, type VadSegment } from "./e2e-vad.ts";
import { WavFrontendVad } from "./frontend.ts";

export class VadRunner {
	private readonly session: InferenceSession;
	private readonly config: VadConfig;
	private readonly frontend: WavFrontendVad;
	private readonly model: E2EVadModel;
	private readonly cacheDims: readonly number[];
	private inCache: Float32Array[];

	constructor(session: InferenceSession, config: VadConfig, cmvn: CmvnStats) {
		this.session = session;
		this.config = config;
		this.frontend = new WavFrontendVad(config.frontend, cmvn);
		this.model = new E2EVadModel(config.options);
		this.cacheDims = [1, config.encoder.projDim, Math.max(1, config.encoder.lorder - 1), 1];
		this.inCache = this.zeroCache();
	}

	private zeroCache(): Float32Array[] {
		const size = this.config.encoder.projDim * Math.max(1, this.config.encoder.lorder - 1);
		return Array.from({ length: this.config.encoder.fsmnLayers }, () => new Float32Array(size));
	}

	reset(): void {
		this.frontend.reset();
		this.model.allResetDetection();
		this.inCache = this.zeroCache();
	}

	/** 当前未闭合语音段的起点（ms）；没有进行中的段时返回 null。 */
	openSegmentStartMs(): number | null {
		return this.model.openSegmentStartMs();
	}

	/**
	 * 处理一块 [-1,1] float32 PCM。只在段两端都确认后返回完整段；
	 * isFinal 时连同未闭合尾段一并返回。
	 */
	async process(samples: Float32Array, isFinal: boolean): Promise<VadSegment[]> {
		const extracted = this.frontend.extract(samples, isFinal);
		if (extracted.frames === 0) {
			if (isFinal) this.reset();
			return [];
		}

		const dim = extracted.feats.length / extracted.frames;
		const feeds: Record<string, FeedTensor> = {
			[VAD_IO.speech]: {
				type: "float32",
				data: extracted.feats,
				dims: [1, extracted.frames, dim],
			},
		};
		const fetches: Record<string, FeedTensor | null> = { [VAD_IO.logits]: null };
		for (let layer = 0; layer < this.config.encoder.fsmnLayers; layer++) {
			feeds[vadInCacheName(layer)] = {
				type: "float32",
				data: this.inCache[layer],
				dims: this.cacheDims,
			};
			fetches[vadOutCacheName(layer)] = null;
		}

		const outputs = await this.session.run(feeds, fetches);
		const logits = outputs[VAD_IO.logits];
		if (!logits) throw new Error("VAD 推理输出缺少 logits");
		for (let layer = 0; layer < this.config.encoder.fsmnLayers; layer++) {
			const next = outputs[vadOutCacheName(layer)];
			if (!next) throw new Error(`VAD 推理输出缺少 ${vadOutCacheName(layer)}`);
			const nextData = next.data;
			if (!(nextData instanceof Float32Array)) {
				throw new Error(`VAD 推理输出 ${vadOutCacheName(layer)} 必须是 float32`);
			}
			this.inCache[layer] = nextData;
		}

		const logitsData = logits.data;
		if (!(logitsData instanceof Float32Array)) {
			throw new Error("VAD 推理输出 logits 必须是 float32");
		}
		const scoreFrames = logits.dims[1];
		const scoreDim = logits.dims[2];
		if (typeof scoreFrames !== "number" || typeof scoreDim !== "number") {
			throw new Error(`VAD logits 维度异常：${JSON.stringify(logits.dims)}`);
		}
		if (scoreFrames !== extracted.frames) {
			throw new Error(
				`VAD logits 帧数 ${scoreFrames} 与输入帧数 ${extracted.frames} 不一致（图内有下采样？）`,
			);
		}

		const segments = this.model.process(
			logitsData,
			scoreFrames,
			scoreDim,
			extracted.waveforms,
			isFinal,
			this.config.options.maxEndSilenceTime,
		);
		if (isFinal) this.inCache = this.zeroCache();
		return segments;
	}
}
