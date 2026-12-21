// 用户引导状态：安装阶段与主界面阶段是否已看过；localStorage 单键 JSON。
import { createLocalStorageStore } from "@/lib/local-storage-store";

export interface GuidedTourState {
	installSeen: boolean;
	mainSeen: boolean;
}

export type GuidedTourPhase = "install" | "main";

export const DEFAULT_GUIDED_TOUR_STATE: GuidedTourState = {
	installSeen: false,
	mainSeen: false,
};

const STORAGE_KEY = "live-caption:guided-tour";
const GUIDED_TOUR_EVENT = "live-caption:guided-tour-change";

function readBooleanProperty(
	source: object,
	key: keyof GuidedTourState,
	fallback: boolean,
): boolean {
	const descriptor = Object.getOwnPropertyDescriptor(source, key);
	const candidate: unknown = descriptor?.value;
	return typeof candidate === "boolean" ? candidate : fallback;
}

/** 归一化任意输入：两项必须都是布尔值，否则各自回退默认值。 */
export function normalizeGuidedTourState(raw: unknown): GuidedTourState {
	if (typeof raw !== "object" || raw === null) return { ...DEFAULT_GUIDED_TOUR_STATE };
	return {
		installSeen: readBooleanProperty(raw, "installSeen", DEFAULT_GUIDED_TOUR_STATE.installSeen),
		mainSeen: readBooleanProperty(raw, "mainSeen", DEFAULT_GUIDED_TOUR_STATE.mainSeen),
	};
}

function parseStoredGuidedTourState(raw: string | null): GuidedTourState {
	if (raw === null) return { ...DEFAULT_GUIDED_TOUR_STATE };
	try {
		return normalizeGuidedTourState(JSON.parse(raw));
	} catch {
		return { ...DEFAULT_GUIDED_TOUR_STATE };
	}
}

export const guidedTourStore = createLocalStorageStore<GuidedTourState>({
	key: STORAGE_KEY,
	eventName: GUIDED_TOUR_EVENT,
	fallback: DEFAULT_GUIDED_TOUR_STATE,
	parse: parseStoredGuidedTourState,
	serialize: (state) => JSON.stringify(normalizeGuidedTourState(state)),
});

/** 只写入发生变化的阶段标记，避免无意义事件。 */
export function markGuidedTourSeen(phase: GuidedTourPhase): void {
	const current = guidedTourStore.getSnapshot();
	const next: GuidedTourState =
		phase === "install" ? { ...current, installSeen: true } : { ...current, mainSeen: true };
	if (next.installSeen === current.installSeen && next.mainSeen === current.mainSeen) return;
	guidedTourStore.write(next);
}
