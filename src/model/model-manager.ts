// 模型层门面：安装、导入、删除、读取、导出与配额。
// 每个 bundle 至多一条活动安装记录（bundle 为主键）；OPFS 路径由 manifest 推导。
import { readBundle, type BundleContents } from "@/model/bundle-reader";
import { downloadModel } from "@/model/downloader";
import { modelError, normalizeModelError } from "@/model/errors";
import { exportModelToDirectory, type ExportResult } from "@/model/exporter";
import {
	ensureDirectoryPermission,
	pickLocalModelDirectory,
	type PickedLocalModel,
} from "@/model/local-import";
import {
	BUNDLE_BY_KEY,
	type BundleKey,
	type FileRole,
	type ModelBundle,
	SENSEVOICE_BUNDLE,
	STREAMING_BUNDLE,
	type SenseVoiceRole,
	type StreamingRole,
	VOXNEXUS_OFFLINE_BUNDLE,
	VOXNEXUS_STREAMING_BUNDLE,
	type VoxNexusRole,
	expandBundlesWithDependencies,
	totalBytes,
} from "@/model/manifest";
import {
	getModelDir,
	getStagingModelDir,
	getStorageQuota,
	promoteStagedModel,
	removeModelTree,
	removeStagingTree,
	requestPersist,
	scanModelFileBytes,
} from "@/model/opfs";
import type { ProgressCallbacks } from "@/model/progress";
import type { InstalledModelRecord, StorageQuota } from "@/model/types";
import {
	deleteInstalledModel,
	getInstalledModel,
	listInstalledModels,
	putInstalledModel,
} from "@/storage/model-store";

export type { BundleKey, ExportResult, ModelBundle };

export interface PendingDownload {
	receivedBytes: number;
	totalBytes: number;
}

/** 全部 key 置空的安装记录表（字面量便于类型检查器强制穷尽 BundleKey）。 */
export function emptyInstalledRecords(): Record<BundleKey, InstalledModelRecord | null> {
	return {
		streaming: null,
		vad: null,
		sensevoice: null,
		"voxnexus-streaming": null,
		"voxnexus-offline": null,
	};
}

/** 全部安装记录按 bundle key 索引。 */
export async function listInstalled(): Promise<Record<BundleKey, InstalledModelRecord | null>> {
	const result = emptyInstalledRecords();
	for (const record of await listInstalledModels()) {
		if (Object.hasOwn(result, record.bundle)) result[record.bundle] = record;
	}
	return result;
}

async function getInstalled(bundle: ModelBundle): Promise<InstalledModelRecord | null> {
	return getInstalledModel(bundle.key);
}

/** 未完成下载的已落盘字节；没有则返回 null。 */
export async function getPendingDownload(bundle: ModelBundle): Promise<PendingDownload | null> {
	let dir: FileSystemDirectoryHandle;
	try {
		dir = await getStagingModelDir(bundle, false);
	} catch {
		return null;
	}
	const perFile = await Promise.all(
		bundle.files.map(async (spec) => {
			const { finalBytes, partBytes } = await scanModelFileBytes(dir, spec);
			if (finalBytes === spec.bytes) return spec.bytes;
			return Math.min(finalBytes ?? 0, spec.bytes) + partBytes;
		}),
	);
	const receivedBytes = perFile.reduce((sum, value) => sum + value, 0);
	const bytes = totalBytes(bundle);
	return receivedBytes > 0 ? { receivedBytes, totalBytes: bytes } : null;
}

function modelScopeRecord(bundle: ModelBundle): InstalledModelRecord {
	return {
		bundle: bundle.key,
		source: "modelscope",
		files: bundle.files.map(({ name, bytes, sha256 }) => ({ name, bytes, sha256 })),
		totalBytes: totalBytes(bundle),
		installedAt: Date.now(),
	};
}

export interface InstallModelsOptions {
	onProgress?: ProgressCallbacks["onProgress"];
	/** 每个目标 bundle（含自动展开的依赖）开始下载前触发。 */
	onBundleStart?: (bundle: ModelBundle) => void;
	/** 强制重新安装该 key 对应的已安装 bundle；其余已安装目标仍跳过。 */
	forceKey?: BundleKey;
	signal?: AbortSignal;
}

/**
 * 从 ModelScope 批量下载并校验 bundle（按依赖序展开去重，已安装目标跳过）。
 * 下载写入 staging，校验通过后才落位到正式目录并覆盖安装记录；失败/取消保留旧模型与 staging parts。
 */
export async function installModelsFromModelScope(
	bundles: readonly ModelBundle[],
	options: InstallModelsOptions = {},
): Promise<InstalledModelRecord[]> {
	const { forceKey, onBundleStart, onProgress, signal } = options;
	try {
		void requestPersist().catch(() => false);
		const records = await listInstalled();
		const installed: InstalledModelRecord[] = [];
		for (const target of expandBundlesWithDependencies(bundles)) {
			if (records[target.key] && target.key !== forceKey) continue;
			onBundleStart?.(target);
			await downloadModel(target, { onProgress }, signal);
			await promoteStagedModel(target);
			const record = modelScopeRecord(target);
			await putInstalledModel(record);
			installed.push(record);
			await removeStagingTree(target).catch(() => undefined);
		}
		await requestPersist().catch(() => false);
		return installed;
	} catch (error) {
		throw normalizeModelError(error, "download");
	}
}

function localRecordFromPicked(
	bundle: ModelBundle,
	picked: PickedLocalModel,
): InstalledModelRecord {
	return {
		bundle: bundle.key,
		source: "local",
		dirName: picked.dirHandle.name,
		dirHandle: picked.dirHandle,
		files: picked.files,
		totalBytes: picked.totalBytes,
		installedAt: Date.now(),
	};
}

/** 选择本地模型目录并导入（只持久化句柄，不复制文件）。 */
export async function importLocalDirectory(bundle: ModelBundle): Promise<InstalledModelRecord> {
	try {
		const picked = await pickLocalModelDirectory(bundle);
		const record = localRecordFromPicked(bundle, picked);
		// 替换 ModelScope 来源时清理旧 OPFS 目录，避免配额泄漏。
		const existing = await getInstalled(bundle);
		if (existing?.source === "modelscope") await removeModelTree(bundle);
		await putInstalledModel(record);
		await removeStagingTree(bundle).catch(() => undefined);
		void requestPersist().catch(() => false);
		return record;
	} catch (error) {
		throw normalizeModelError(error, "import");
	}
}

/** 目录被移动或删除后重新选择目录，替换既有本地记录的句柄。 */
export async function replaceLocalDirectory(bundle: ModelBundle): Promise<InstalledModelRecord> {
	try {
		const picked = await pickLocalModelDirectory(bundle);
		const updated = localRecordFromPicked(bundle, picked);
		await putInstalledModel(updated);
		return updated;
	} catch (error) {
		throw normalizeModelError(error, "import");
	}
}

/** 删除安装记录，同时清理 ModelScope 来源在 OPFS 中的模型目录、staging 与残余 parts。 */
export async function removeModel(
	bundle: ModelBundle,
	record: InstalledModelRecord,
): Promise<void> {
	try {
		if (record.source === "modelscope") await removeModelTree(bundle);
		await removeStagingTree(bundle);
		await deleteInstalledModel(bundle.key);
	} catch (error) {
		throw normalizeModelError(error, "remove");
	}
}

/** 将已安装的 ModelScope 模型导出到本地目录。 */
export async function exportModelToLocalDirectory(
	bundle: ModelBundle,
	callbacks: ProgressCallbacks = {},
	signal?: AbortSignal,
): Promise<ExportResult> {
	try {
		return await exportModelToDirectory(bundle, callbacks, signal);
	} catch (error) {
		throw normalizeModelError(error, "export");
	}
}

async function openRecordDir(record: InstalledModelRecord): Promise<FileSystemDirectoryHandle> {
	if (record.source === "local") {
		const handle = record.dirHandle;
		if (!handle) throw modelError("dir-missing");
		await ensureDirectoryPermission(handle);
		return handle;
	}
	return getModelDir(BUNDLE_BY_KEY[record.bundle], false);
}

/** 读取 bundle 的引擎输入，内容类型由角色表派生。 */
export async function loadBundleFiles<R extends FileRole>(
	record: InstalledModelRecord,
	bundle: ModelBundle<R>,
): Promise<BundleContents<R>> {
	try {
		const dir = await openRecordDir(record);
		return await readBundle(dir, bundle);
	} catch (error) {
		throw normalizeModelError(error, "load");
	}
}

/** 已安装流式模型的引擎输入：按 bundle key 收紧到具体 arch 与角色集。 */
export type LoadedStreamingModel =
	| {
			arch: "paraformer";
			files: BundleContents<StreamingRole>;
	  }
	| {
			arch: "voxnexus-streaming";
			files: BundleContents<VoxNexusRole>;
	  };

/** 已安装复核模型的引擎输入：按 bundle key 收紧到具体 arch 与角色集。 */
export type LoadedRefineModel =
	| {
			arch: "sensevoice";
			files: BundleContents<SenseVoiceRole>;
	  }
	| {
			arch: "voxnexus-offline";
			files: BundleContents<VoxNexusRole>;
	  };

export async function loadStreamingModel(
	record: InstalledModelRecord,
): Promise<LoadedStreamingModel> {
	if (record.bundle === "voxnexus-streaming") {
		return {
			arch: "voxnexus-streaming",
			files: await loadBundleFiles(record, VOXNEXUS_STREAMING_BUNDLE),
		};
	}
	if (record.bundle === "streaming") {
		return {
			arch: "paraformer",
			files: await loadBundleFiles(record, STREAMING_BUNDLE),
		};
	}
	throw modelError("unknown", `不是流式模型记录：${record.bundle}`);
}

export async function loadRefineModel(record: InstalledModelRecord): Promise<LoadedRefineModel> {
	if (record.bundle === "sensevoice") {
		return {
			arch: "sensevoice",
			files: await loadBundleFiles(record, SENSEVOICE_BUNDLE),
		};
	}
	if (record.bundle === "voxnexus-offline") {
		return {
			arch: "voxnexus-offline",
			files: await loadBundleFiles(record, VOXNEXUS_OFFLINE_BUNDLE),
		};
	}
	throw modelError("unknown", `不是复核模型记录：${record.bundle}`);
}

export async function getQuota(): Promise<StorageQuota> {
	return getStorageQuota();
}

export function persistStorage(): Promise<boolean> {
	return requestPersist();
}
