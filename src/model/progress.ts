import type { DownloadProgress } from "@/model/types";

const REPORT_INTERVAL_MS = 200;

export interface ProgressCallbacks {
	onProgress?: (progress: DownloadProgress) => void;
}

export interface ProgressReporter {
	setFile(name: string, index: number): void;
	addBytes(delta: number): void;
	/** 计入已存在的字节（续传或跳过文件），不立即触发回调。 */
	addExisting(bytes: number): void;
	force(): void;
}

/** 下载与导出共用的进度节流器：累计字节并限制回调频率。 */
export function createProgressReporter(
	totalBytes: number,
	fileCount: number,
	onProgress?: (progress: DownloadProgress) => void,
): ProgressReporter {
	const startedAt = performance.now();
	let receivedBytes = 0;
	let file = "";
	let fileIndex = 0;
	let lastReportAt = 0;

	const report = (force: boolean): void => {
		const now = performance.now();
		if (!force && now - lastReportAt < REPORT_INTERVAL_MS) return;
		lastReportAt = now;
		const elapsedSeconds = (now - startedAt) / 1000;
		onProgress?.({
			file,
			fileIndex,
			fileCount,
			receivedBytes,
			totalBytes,
			bytesPerSecond: elapsedSeconds > 0 ? Math.round(receivedBytes / elapsedSeconds) : 0,
		});
	};

	return {
		setFile(name, index) {
			file = name;
			fileIndex = index;
		},
		addBytes(delta) {
			receivedBytes += delta;
			report(false);
		},
		addExisting(bytes) {
			receivedBytes += bytes;
		},
		force() {
			report(true);
		},
	};
}
