// IndexedDB promise 封装：DB `live-caption` v3，models（按 bundle 主键）与 captions 两个 store。

const DB_NAME = "live-caption";
const DB_VERSION = 3;
/** 升级被旧连接阻塞或打开无响应时最多等待这么久，避免界面无限停在加载态。 */
const OPEN_TIMEOUT_MS = 10_000;

export const MODEL_STORE = "models";
export const CAPTION_STORE = "captions";

let dbPromise: Promise<IDBDatabase> | null = null;

function openBlockedError(
	message: string,
	name: "InvalidStateError" | "TimeoutError",
): DOMException {
	return new DOMException(`${message}：请关闭其他打开本应用的标签页或窗口后重试。`, name);
}

function openDb(): Promise<IDBDatabase> {
	if (dbPromise) return dbPromise;
	const promise = new Promise<IDBDatabase>((resolve, reject) => {
		let settled = false;
		let timer: ReturnType<typeof setTimeout> | null = null;
		const settle = (): boolean => {
			if (settled) return false;
			settled = true;
			if (timer !== null) clearTimeout(timer);
			return true;
		};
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
		request.onblocked = () => {
			if (settle()) reject(openBlockedError("打开本地数据库被其他页面阻塞", "InvalidStateError"));
		};
		request.onsuccess = () => {
			const db = request.result;
			if (!settle()) {
				// 已按阻塞/超时失败：释放这次迟到的连接，避免泄漏。
				db.close();
				return;
			}
			// 其他页面升级 schema 时主动让出连接，避免阻塞新版本页面。
			db.onversionchange = () => {
				db.close();
				dbPromise = null;
			};
			resolve(db);
		};
		request.onerror = () => {
			if (settle()) {
				reject(request.error ?? new DOMException("打开本地数据库失败。", "UnknownError"));
			}
		};
		timer = setTimeout(() => {
			if (settle()) reject(openBlockedError("打开本地数据库超时", "TimeoutError"));
		}, OPEN_TIMEOUT_MS);
	}).catch((error: unknown) => {
		dbPromise = null;
		throw error;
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
