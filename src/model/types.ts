// 模型层对外类型：安装记录、进度快照、存储配额。
import type { BundleKey } from "@/model/manifest";

export type ModelSource = "modelscope" | "local";

export interface InstalledFile {
	name: string;
	bytes: number;
	sha256: string | null;
}

export interface InstalledModelRecord {
	/** 每个 bundle 至多一条安装记录，bundle 即 IndexedDB 主键。 */
	bundle: BundleKey;
	source: ModelSource;
	/** 本地目录导入的目录名，仅用于展示。 */
	dirName?: string;
	/** 本地目录导入持久化的目录句柄，不复制文件。 */
	dirHandle?: FileSystemDirectoryHandle;
	files: InstalledFile[];
	totalBytes: number;
	installedAt: number;
}

export interface DownloadProgress {
	file: string;
	fileIndex: number;
	fileCount: number;
	receivedBytes: number;
	totalBytes: number;
	bytesPerSecond: number;
}

export interface StorageQuota {
	usage: number;
	quota: number;
	persisted: boolean;
}
