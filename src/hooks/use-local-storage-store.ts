import { useSyncExternalStore } from "react";

import type { LocalStorageStore } from "@/lib/local-storage-store";

/** 订阅 localStorage 外部 store；所有偏好/选择/引导状态共用同一接入方式。 */
export function useLocalStorageStore<T>(store: LocalStorageStore<T>): T {
	return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getServerSnapshot);
}
