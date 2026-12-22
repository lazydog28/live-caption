import { BUNDLE_BY_KEY, type BundleKey, type ModelBundle } from "@/model/manifest";
import type { PendingDownload } from "@/model/model-manager";
import type { InstalledModelRecord } from "@/model/types";

import { useModelCatalog, useModelInstallState } from "./model-manager-context";
import { isBundleActive, isDependencyMissing, setActiveBundle } from "./model-utils";

export interface BundleState {
	bundle: ModelBundle;
	record: InstalledModelRecord | null;
	pending: PendingDownload | null;
	active: boolean;
	busy: boolean;
	busyHere: boolean;
	dependencyMissing: boolean;
	setActive: () => void;
}

/** 列表行与详情共用的 bundle 派生状态：记录、续传字节、当前生效、busy 与依赖缺失。 */
export function useBundleState(bundleKey: BundleKey): BundleState {
	const { records, resolved } = useModelCatalog();
	const model = useModelInstallState();
	const bundle = BUNDLE_BY_KEY[bundleKey];
	const record = records[bundleKey];
	return {
		bundle,
		record,
		pending: model.pending[bundleKey],
		active: isBundleActive(bundle, resolved),
		busy: model.busy !== null,
		busyHere: model.busyBundle === bundleKey,
		dependencyMissing: isDependencyMissing(bundle, record, records),
		setActive: () => setActiveBundle(bundleKey),
	};
}
