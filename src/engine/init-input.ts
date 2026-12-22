// 已安装模型 → 引擎 init 入参的唯一组装点：按 loaded.arch 展开判别联合，调用方不再手写三元式。
import type { BundleContents } from "@/model/bundle-reader";
import type { VadRole } from "@/model/manifest";
import type { LoadedRefineModel, LoadedStreamingModel } from "@/model/model-manager";

import type { EngineInitInput, RefineInitInput } from "./types";

export interface StreamingInitOptions {
	/** VAD 模型内容；未安装时为 undefined。 */
	vad?: BundleContents<VadRole>;
	numThreads?: number;
}

export function buildStreamingInitInput(
	loaded: LoadedStreamingModel,
	options: StreamingInitOptions = {},
): EngineInitInput {
	const { vad, numThreads } = options;
	return loaded.arch === "paraformer"
		? { arch: "paraformer", ...loaded.files, vad, numThreads }
		: { arch: "voxnexus-streaming", ...loaded.files, vad, numThreads };
}

export function buildRefineInitInput(
	loaded: LoadedRefineModel,
	numThreads?: number,
): RefineInitInput {
	return loaded.arch === "sensevoice"
		? { arch: "sensevoice", ...loaded.files, numThreads }
		: { arch: "voxnexus-offline", ...loaded.files, numThreads };
}
