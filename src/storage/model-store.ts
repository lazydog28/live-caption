import type { BundleKey } from "@/model/manifest";
import type { InstalledModelRecord } from "@/model/types";
import { MODEL_STORE, idbDelete, idbGet, idbGetAll, idbPut } from "@/storage/idb";

export function putInstalledModel(record: InstalledModelRecord): Promise<IDBValidKey> {
	return idbPut(MODEL_STORE, record);
}

export function deleteInstalledModel(bundle: BundleKey): Promise<void> {
	return idbDelete(MODEL_STORE, bundle);
}

export function getInstalledModel(bundle: BundleKey): Promise<InstalledModelRecord | null> {
	return idbGet<InstalledModelRecord>(MODEL_STORE, bundle).then((record) => record ?? null);
}

export function listInstalledModels(): Promise<InstalledModelRecord[]> {
	return idbGetAll<InstalledModelRecord>(MODEL_STORE);
}
