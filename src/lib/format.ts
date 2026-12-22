// 通用展示格式化：字节数与时长。
export function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/** 毫秒时长转秒文本：整数不带小数，否则保留一位小数。 */
export function formatSeconds(ms: number): string {
	const seconds = ms / 1000;
	return Number.isInteger(seconds) ? String(seconds) : seconds.toFixed(1);
}
