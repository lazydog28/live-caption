// 当前模型选择：localStorage 单键 JSON；坏值回退为未显式选择（按偏好回退）。
import { createLocalStorageStore } from "@/lib/local-storage-store";
import { BUNDLE_BY_KEY, type BundleKey } from "@/model/manifest";
import {
	EMPTY_MODEL_SELECTION,
	type ModelSelection,
	type RefineSelection,
} from "@/model/selection";

const STORAGE_KEY = "live-caption:model-selection";
const SELECTION_EVENT = "live-caption:model-selection-change";

function isBundleKey(value: unknown): value is BundleKey {
	return typeof value === "string" && Object.hasOwn(BUNDLE_BY_KEY, value);
}

function normalizeStreaming(value: unknown): BundleKey | null {
	if (!isBundleKey(value)) return null;
	return BUNDLE_BY_KEY[value].role === "streaming" ? value : null;
}

function normalizeRefine(value: unknown): RefineSelection {
	if (value === "off") return "off";
	if (!isBundleKey(value)) return null;
	return BUNDLE_BY_KEY[value].role === "refine" ? value : null;
}

function toSelection(streaming: BundleKey | null, refine: RefineSelection): ModelSelection {
	// 未显式选择时复用 fallback 常量引用，避免水合后快照变化被当成“选择变更”触发重载。
	return streaming === null && refine === null ? EMPTY_MODEL_SELECTION : { streaming, refine };
}

export function normalizeModelSelection(raw: unknown): ModelSelection {
	if (typeof raw !== "object" || raw === null) return EMPTY_MODEL_SELECTION;
	const streaming = Object.getOwnPropertyDescriptor(raw, "streaming")?.value;
	const refine = Object.getOwnPropertyDescriptor(raw, "refine")?.value;
	return toSelection(normalizeStreaming(streaming), normalizeRefine(refine));
}

function parseStoredSelection(raw: string | null): ModelSelection {
	if (raw === null) return EMPTY_MODEL_SELECTION;
	try {
		return normalizeModelSelection(JSON.parse(raw));
	} catch {
		return EMPTY_MODEL_SELECTION;
	}
}

export const modelSelectionStore = createLocalStorageStore<ModelSelection>({
	key: STORAGE_KEY,
	eventName: SELECTION_EVENT,
	fallback: EMPTY_MODEL_SELECTION,
	parse: parseStoredSelection,
	serialize: (value) => JSON.stringify(normalizeModelSelection(value)),
});

export function setStreamingModel(key: BundleKey | null): void {
	if (modelSelectionStore.getSnapshot().streaming === key) return;
	modelSelectionStore.update({ streaming: key });
}

export function setRefineModel(key: RefineSelection): void {
	if (modelSelectionStore.getSnapshot().refine === key) return;
	modelSelectionStore.update({ refine: key });
}
