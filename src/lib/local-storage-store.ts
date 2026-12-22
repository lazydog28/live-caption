// localStorage 外部 store：模块缓存 + 跨标签页 storage 事件 + 同页自定义事件。
// 供主题与字幕设置等单键偏好复用，避免各自手写同步逻辑。
export interface LocalStorageStoreOptions<T> {
	key: string;
	eventName: string;
	fallback: T;
	parse: (raw: string | null) => T;
	serialize: (value: T) => string;
	/** 写入前归一化缓存值与持久化值；省略时按原值写入。 */
	normalize?: (value: T) => T;
}

export interface LocalStorageStore<T> {
	subscribe: (onStoreChange: () => void) => () => void;
	getSnapshot: () => T;
	getServerSnapshot: () => T;
	write: (value: T) => void;
	/** 在当前快照上合并补丁后写入；调用方负责判断是否真的需要变更。 */
	update: (patch: Partial<T>) => void;
}

export function createLocalStorageStore<T>(
	options: LocalStorageStoreOptions<T>,
): LocalStorageStore<T> {
	const { key, eventName, fallback, parse, serialize, normalize } = options;
	let cached: T | null = null;

	const read = (): T => {
		try {
			return parse(localStorage.getItem(key));
		} catch {
			return fallback;
		}
	};

	const getSnapshot = (): T => {
		if (cached === null) cached = read();
		return cached;
	};

	const subscribe = (onStoreChange: () => void): (() => void) => {
		const handleStorage = (event: StorageEvent): void => {
			if (event.key !== null && event.key !== key) return;
			cached = read();
			onStoreChange();
		};
		const handleLocal = (): void => onStoreChange();
		window.addEventListener("storage", handleStorage);
		window.addEventListener(eventName, handleLocal);
		return () => {
			window.removeEventListener("storage", handleStorage);
			window.removeEventListener(eventName, handleLocal);
		};
	};

	const write = (value: T): void => {
		const next = normalize ? normalize(value) : value;
		cached = next;
		try {
			localStorage.setItem(key, serialize(next));
		} catch {
			// 隐私模式或配额异常时仅保留本次会话内存值。
		}
		window.dispatchEvent(new Event(eventName));
	};

	const update = (patch: Partial<T>): void => {
		write(Object.assign({}, getSnapshot(), patch));
	};

	return {
		subscribe,
		getSnapshot,
		getServerSnapshot: () => fallback,
		write,
		update,
	};
}
