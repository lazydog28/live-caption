// 已安装模型 → 引擎 init 入参的唯一组装点：按 loaded.arch 展开判别联合，调用方不再手写三元式。
import type { BundleContents } from "@/model/bundle-reader";
import { BUNDLE_BY_KEY, type BundleKey, type VadRole } from "@/model/manifest";
import type { LoadedRefineModel, LoadedStreamingModel } from "@/model/model-manager";
import type { InstalledRecords, ResolvedSelection } from "@/model/selection";
import type { CaptionSettings } from "@/storage/settings";

import type { EngineInitInput, EngineTuning, RefineInitInput, VoxNexusDecodeTuning } from "./types";

export interface StreamingInitOptions {
	/** VAD 模型内容；未安装时为 undefined。 */
	vad?: BundleContents<VadRole>;
	/** 设置项对 VAD / 解码参数的覆盖。 */
	tuning?: EngineTuning;
}

export interface RefineInitOptions {
	/** 设置项对 VoxNexus 解码参数的覆盖。 */
	decode?: VoxNexusDecodeTuning;
}

export function buildStreamingInitInput(
	loaded: LoadedStreamingModel,
	options: StreamingInitOptions = {},
): EngineInitInput {
	const { vad, tuning } = options;
	return loaded.arch === "paraformer"
		? { arch: "paraformer", ...loaded.files, vad, tuning }
		: { arch: "voxnexus-streaming", ...loaded.files, vad, tuning };
}

export function buildRefineInitInput(
	loaded: LoadedRefineModel,
	options: RefineInitOptions = {},
): RefineInitInput {
	return loaded.arch === "sensevoice"
		? { arch: "sensevoice", ...loaded.files }
		: { arch: "voxnexus-offline", ...loaded.files, decode: options.decode };
}

function modelToken(records: InstalledRecords, key: BundleKey | null): string {
	if (key === null) return "";
	const record = records[key];
	// 记录版本参与 key：重新下载 / 重新选择本地目录后触发引擎重载，避免沿用旧权重或错误状态。
	return record ? `${key}@${record.installedAt}` : key;
}

/** 引擎装载计划：按轨拆分 key 与入参，仅让变化的那条轨重建 Worker。 */
export interface EngineConfigPlan {
	/** 流式轨 key：流式模型 + VAD 模型 + 流式 Worker 实际消费的参数（VAD / VoxNexus 解码）。 */
	streamingKey: string;
	/** 复核轨 key：复核模型 + VoxNexus 离线解码参数；非双轨（无 VAD 或未选复核）为空串。 */
	refineKey: string;
	/** 综合 key；无流式模型时为空串（引擎不可装载）。 */
	key: string;
	/** 流式 Worker 实际消费的 tuning。 */
	streamingTuning: EngineTuning;
	/** 复核 Worker 实际消费的解码覆盖；非 VoxNexus 复核时为 null。 */
	refineDecode: VoxNexusDecodeTuning | null;
}

/**
 * 按已解析模型裁剪设置项，只下发各 Worker 实际会消费的参数。
 * 复核宽限只用于停止后的主线程定时器，不进入 key，修改它不会重建引擎。
 */
export function planEngineConfig(
	settings: CaptionSettings,
	resolved: ResolvedSelection,
	records: InstalledRecords,
): EngineConfigPlan {
	const streamingArch = resolved.streaming ? BUNDLE_BY_KEY[resolved.streaming].arch : null;
	const refineArch = resolved.refine ? BUNDLE_BY_KEY[resolved.refine].arch : null;
	const runnable = resolved.streaming !== null;
	const dual = runnable && resolved.vad !== null && resolved.refine !== null;
	const vadTuning =
		runnable && resolved.vad !== null
			? {
					maxEndSilenceTime: settings.vadEndSilenceMs,
					speechNoiseThres: settings.vadSpeechNoiseThres,
					maxSingleSegmentTime: settings.vadMaxSegmentMs,
				}
			: null;
	const decodeTuning: VoxNexusDecodeTuning = {
		maxActivePaths: settings.decodeBeamWidth,
		blankPenalty: settings.decodeBlankPenalty,
	};
	const streamingDecode = runnable && streamingArch === "voxnexus-streaming" ? decodeTuning : null;
	const refineDecode = dual && refineArch === "voxnexus-offline" ? decodeTuning : null;

	const streamingTuning: EngineTuning = {};
	if (vadTuning) streamingTuning.vad = vadTuning;
	if (streamingDecode) streamingTuning.decode = streamingDecode;

	const streamingKey = [
		modelToken(records, resolved.streaming),
		modelToken(records, resolved.vad),
		vadTuning
			? `${vadTuning.maxEndSilenceTime}/${vadTuning.speechNoiseThres}/${vadTuning.maxSingleSegmentTime}`
			: "",
		streamingDecode ? `${streamingDecode.maxActivePaths}/${streamingDecode.blankPenalty}` : "",
	].join("|");
	const refineKey = dual
		? [
				modelToken(records, resolved.refine),
				refineDecode ? `${refineDecode.maxActivePaths}/${refineDecode.blankPenalty}` : "",
			].join("|")
		: "";
	const key = runnable ? `${streamingKey}||${refineKey}` : "";
	return { streamingKey, refineKey, key, streamingTuning, refineDecode };
}
