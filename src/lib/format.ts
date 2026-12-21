// 通用展示格式化：字节数、时长与毫秒耗时。
export function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/** 秒数格式化为「12.3 unit」；达到一分钟转为 m:ss。 */
export function formatDuration(seconds: number, unit: string): string {
	if (seconds < 60) return `${seconds.toFixed(1)} ${unit}`;
	const minutes = Math.floor(seconds / 60);
	const remainder = String(Math.floor(seconds % 60)).padStart(2, "0");
	return `${minutes}:${remainder}`;
}

/** 毫秒耗时展示；null 显示破折号，digits 控制小数位。 */
export function formatMs(ms: number | null, digits = 0): string {
	return ms === null ? "—" : `${ms.toFixed(digits)} ms`;
}
