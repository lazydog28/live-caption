// 模型族的展示元信息、分组顺序、各角色默认偏好与推荐组合（纯数据，仅依赖 manifest 注册表）。
import {
	BUNDLE_BY_KEY,
	expandBundlesWithDependencies,
	totalBytes,
	type BundleFamily,
	type BundleKey,
	type BundleRole,
	type ModelBundle,
} from "@/model/manifest";

export interface ModelFamilyMeta {
	key: BundleFamily;
	title: string;
	badge?: string;
	description: string;
}

export const FAMILY_ORDER: readonly BundleFamily[] = ["voxnexus", "funasr", "shared"];

export const FAMILY_META: Readonly<Record<BundleFamily, ModelFamilyMeta>> = {
	voxnexus: {
		key: "voxnexus",
		title: "VoxNexus 轻量族",
		badge: "推荐",
		description: "轻量推荐；流式与非流式复核同族。",
	},
	funasr: {
		key: "funasr",
		title: "FunASR 经典族",
		badge: "可选",
		description: "经典方案；体积较大。",
	},
	shared: {
		key: "shared",
		title: "通用组件",
		description: "所有模型共用。",
	},
};

export const FAMILY_BUNDLES: Readonly<Record<BundleFamily, readonly BundleKey[]>> = {
	voxnexus: ["voxnexus-streaming", "voxnexus-offline"],
	funasr: ["streaming", "sensevoice"],
	shared: ["vad"],
};

/** 未显式选择或所选模型被删除时的默认偏好（VoxNexus 优先）。 */
export const ROLE_PREFERENCE: Readonly<Record<BundleRole, readonly BundleKey[]>> = {
	streaming: ["voxnexus-streaming", "streaming"],
	refine: ["voxnexus-offline", "sensevoice"],
	vad: ["vad"],
};

/** 首次引导推荐安装的组合：各角色首选，按依赖序展开去重（VAD → 复核 → 流式）。 */
export const RECOMMENDED_BUNDLES: readonly ModelBundle[] = expandBundlesWithDependencies(
	(["vad", "refine", "streaming"] as const).flatMap((role) =>
		ROLE_PREFERENCE[role].slice(0, 1).map((key) => BUNDLE_BY_KEY[key]),
	),
);

/** 推荐组合的总下载字节数（由 manifest 文件体积派生）。 */
export const RECOMMENDED_TOTAL_BYTES: number = RECOMMENDED_BUNDLES.reduce(
	(sum, bundle) => sum + totalBytes(bundle),
	0,
);

export const ROLE_LABEL: Readonly<Record<BundleRole, string>> = {
	streaming: "流式模型",
	refine: "非流式复核模型",
	vad: "VAD 切句包",
};
