// 当前模型选择的纯解析逻辑：显式选择优先，否则按角色默认偏好回退。
import { ROLE_PREFERENCE } from "@/model/catalog";
import { BUNDLE_BY_KEY, BUNDLE_KEYS, type BundleKey, type BundleRole } from "@/model/manifest";
import type { InstalledModelRecord } from "@/model/types";

/** null = 未显式选择（按偏好回退）；"off" = 显式关闭复核。 */
export type RefineSelection = BundleKey | "off" | null;

export interface ModelSelection {
	streaming: BundleKey | null;
	refine: RefineSelection;
}

export const EMPTY_MODEL_SELECTION: ModelSelection = { streaming: null, refine: null };

export type InstalledRecords = Readonly<Record<BundleKey, InstalledModelRecord | null>>;

export interface ResolvedSelection {
	streaming: BundleKey | null;
	refine: BundleKey | null;
	vad: BundleKey | null;
}

/** 角色候选顺序：显式偏好在前，未列出的同角色 key 按注册顺序补后（不重复）。 */
function roleCandidates(role: BundleRole): readonly BundleKey[] {
	const preferred = ROLE_PREFERENCE[role];
	return [
		...preferred,
		...BUNDLE_KEYS.filter((key) => BUNDLE_BY_KEY[key].role === role && !preferred.includes(key)),
	];
}

/** 显式选择属于该角色且已安装时返回该 key，否则返回 null（设置面板与解析逻辑共用的有效性规则）。 */
export function availableExplicit(
	role: BundleRole,
	explicit: BundleKey | null,
	installed: InstalledRecords,
): BundleKey | null {
	if (explicit === null) return null;
	return BUNDLE_BY_KEY[explicit].role === role && installed[explicit] !== null ? explicit : null;
}

/** 显式选择有效时优先，否则取第一个已安装的偏好候选。 */
function pickRole(
	role: BundleRole,
	explicit: BundleKey | null,
	installed: InstalledRecords,
): BundleKey | null {
	return (
		availableExplicit(role, explicit, installed) ??
		roleCandidates(role).find((key) => installed[key] !== null) ??
		null
	);
}

/** 解析当前应使用的流式 / 复核 / VAD 模型；未安装任何流式模型时 streaming 为 null。 */
export function resolveSelection(
	selection: ModelSelection,
	installed: InstalledRecords,
): ResolvedSelection {
	return {
		streaming: pickRole("streaming", selection.streaming, installed),
		refine: selection.refine === "off" ? null : pickRole("refine", selection.refine, installed),
		vad: installed.vad ? "vad" : null,
	};
}

/** 某角色已安装的 bundle key 列表（默认偏好顺序在前，便于 UI 推荐 VoxNexus）。 */
export function installedKeysByRole(
	installed: InstalledRecords,
	role: BundleRole,
): readonly BundleKey[] {
	return roleCandidates(role).filter((key) => installed[key] !== null);
}

/** 是否已安装任一可用的流式模型。 */
export function hasInstalledStreaming(installed: InstalledRecords): boolean {
	return installedKeysByRole(installed, "streaming").length > 0;
}
