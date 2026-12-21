// 极简 IndexedDB promise 封装：DB `live-caption` v3，models（按 bundle 主键）与 captions 两个 store。

const DB_NAME = "live-caption";
const DB_VERSION = 3;

export const MODEL_STORE = "models";
export const CAPTION_STORE = "captions";

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
	if (dbPromise) return dbPromise;
	const promise = new Promise<IDBDatabase>((resolve, reject) => {
		const request = indexedDB.open(DB_NAME, DB_VERSION);
		request.onupgradeneeded = () => {
			const db = request.result;
			// 旧版 models 以 id 为主键，可能与 bundle 重复；升级时直接重建。
			if (db.objectStoreNames.contains(MODEL_STORE)) db.deleteObjectStore(MODEL_STORE);
			db.createObjectStore(MODEL_STORE, { keyPath: "bundle" });
			if (!db.objectStoreNames.contains(CAPTION_STORE)) {
				db.createObjectStore(CAPTION_STORE, { keyPath: "id" });
			}
		};
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
	dbPromise = promise;
	return promise;
}

function runRequest<T>(
	storeName: string,
	mode: IDBTransactionMode,
	action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
	return openDb().then(
		(db) =>
			new Promise<T>((resolve, reject) => {
				const transaction = db.transaction(storeName, mode);
				const request = action(transaction.objectStore(storeName));
				// 请求成功 ≠ 事务提交：读写事务须在 oncomplete 才算落盘（配额不足可能在提交时中止）。
				request.onerror = () => reject(request.error);
				transaction.oncomplete = () => resolve(request.result);
				transaction.onabort = () => reject(transaction.error);
			}),
	);
}

export function idbGetAll<T>(storeName: string): Promise<T[]> {
	return runRequest<T[]>(storeName, "readonly", (store) => store.getAll());
}

export function idbGet<T>(storeName: string, key: IDBValidKey): Promise<T | undefined> {
	return runRequest<T | undefined>(storeName, "readonly", (store) => store.get(key));
}

export function idbPut<T>(storeName: string, value: T): Promise<IDBValidKey> {
	return runRequest<IDBValidKey>(storeName, "readwrite", (store) => store.put(value));
}

export function idbDelete(storeName: string, key: IDBValidKey): Promise<void> {
	return runRequest<undefined>(storeName, "readwrite", (store) => store.delete(key)).then(
		() => undefined,
	);
}
