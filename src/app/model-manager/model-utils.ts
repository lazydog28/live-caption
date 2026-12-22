import { BUNDLE_BY_KEY, type BundleKey, type ModelBundle } from "@/model/manifest";
import type { InstalledRecords, ResolvedSelection } from "@/model/selection";
import type { InstalledModelRecord } from "@/model/types";
import { setRefineModel, setStreamingModel } from "@/storage/model-selection";

export function isBundleActive(bundle: ModelBundle, resolved: ResolvedSelection): boolean {
	return (
		(bundle.role === "streaming" && resolved.streaming === bundle.key) ||
		(bundle.role === "refine" && resolved.refine === bundle.key)
	);
}

/** 复核类 bundle 需要 VAD 包才能生效；已安装但缺 VAD 时提示补装。 */
export function isDependencyMissing(
	bundle: ModelBundle,
	record: InstalledModelRecord | null,
	records: InstalledRecords,
): boolean {
	return bundle.dependsOn === "vad" && record !== null && records.vad === null;
}

/** 把指定 bundle 设为当前流式 / 复核模型；VAD 无当前概念。 */
export function setActiveBundle(key: BundleKey): void {
	const bundle = BUNDLE_BY_KEY[key];
	if (bundle.role === "streaming") setStreamingModel(key);
	else if (bundle.role === "refine") setRefineModel(key);
}
