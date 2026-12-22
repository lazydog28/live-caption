// 模型族的展示元信息、分组顺序与各角色默认偏好（纯数据，无运行期依赖）。
import type { BundleFamily, BundleKey, BundleRole } from "@/model/manifest";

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
		description: "轻量推荐；流式约 28 MiB、复核约 32 MiB，需 ModelScope 令牌。",
	},
	funasr: {
		key: "funasr",
		title: "FunASR 经典族",
		badge: "可选",
		description: "经典方案；体积较大，无需令牌。",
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

export const ROLE_LABEL: Readonly<Record<BundleRole, string>> = {
	streaming: "流式模型",
	refine: "非流式复核模型",
	vad: "VAD 切句包",
};
