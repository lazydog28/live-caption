// OPFS 原语：模型目录布局、文件读写、分片探测、删除与配额。
// 布局：<OPFS root>/models/modelscope/<owner>/<name>/<revision>/<file>[.part<i>]
import { modelError } from "@/model/errors";
import type { ModelBundle, ModelFileSpec } from "@/model/manifest";
import { planSegments, segmentLength } from "@/model/plan";
import type { StorageQuota } from "@/model/types";

const MODELS_ROOT = "models";
const SOURCE_DIR = "modelscope";
const STAGING_ROOT = ".staging";

export function isOpfsSupported(): boolean {
	return typeof navigator !== "undefined" && typeof navigator.storage?.getDirectory === "function";
}

function splitRepo(repo: string): readonly [owner: string, name: string] {
	const separator = repo.indexOf("/");
	if (separator <= 0 || separator !== repo.lastIndexOf("/") || separator === repo.length - 1) {
		throw modelError("unknown", `非法的模型仓库标识：${repo}`);
	}
	return [repo.slice(0, separator), repo.slice(separator + 1)];
}

async function getModelsRoot(create: boolean): Promise<FileSystemDirectoryHandle> {
	const root = await navigator.storage.getDirectory();
	return root.getDirectoryHandle(MODELS_ROOT, { create });
}

/** 取 bundle 对应的 OPFS 目录；有 `bundle.dir` 时落在仓库子目录下。create=false 时目录不存在会抛 NotFoundError。 */
export async function getModelDir(
	bundle: ModelBundle,
	create: boolean,
): Promise<FileSystemDirectoryHandle> {
	if (!isOpfsSupported()) throw modelError("unsupported");
	const [owner, name] = splitRepo(bundle.repo);
	const models = await getModelsRoot(create);
	const source = await models.getDirectoryHandle(SOURCE_DIR, { create });
	const ownerDir = await source.getDirectoryHandle(owner, { create });
	const repoDir = await ownerDir.getDirectoryHandle(name, { create });
	const revisionDir = await repoDir.getDirectoryHandle(bundle.revision, { create });
	if (!bundle.dir) return revisionDir;
	return revisionDir.getDirectoryHandle(bundle.dir, { create });
}

/** 取 bundle 的 staging 目录（正式目录之外，校验通过前的下载目标）。 */
export async function getStagingModelDir(
	bundle: ModelBundle,
	create: boolean,
): Promise<FileSystemDirectoryHandle> {
	if (!isOpfsSupported()) throw modelError("unsupported");
	const models = await getModelsRoot(create);
	const staging = await models.getDirectoryHandle(STAGING_ROOT, { create });
	return staging.getDirectoryHandle(bundle.key, { create });
}

export function partName(file: string, index: number): string {
	return `${file}.part${index}`;
}

/** 返回文件大小；不存在时返回 null。 */
export async function getFileSizeOrNull(
	dir: FileSystemDirectoryHandle,
	name: string,
): Promise<number | null> {
	try {
		const handle = await dir.getFileHandle(name);
		return (await handle.getFile()).size;
	} catch (error) {
		if (error instanceof DOMException && error.name === "NotFoundError") return null;
		throw error;
	}
}

/** 统计单个文件已落盘字节：完整 final 或各 part 长度（按段长钳制，并行探测）。 */
export async function scanModelFileBytes(
	dir: FileSystemDirectoryHandle,
	spec: Pick<ModelFileSpec, "name" | "bytes">,
): Promise<{ finalBytes: number | null; partBytes: number }> {
	const finalBytes = await getFileSizeOrNull(dir, spec.name);
	if (finalBytes === spec.bytes) return { finalBytes, partBytes: 0 };
	const segments = planSegments(spec.bytes);
	const sizes = await Promise.all(
		segments.map((_, index) => getFileSizeOrNull(dir, partName(spec.name, index))),
	);
	let partBytes = 0;
	for (const [index, size] of sizes.entries()) {
		if (size !== null) partBytes += Math.min(size, segmentLength(segments[index]));
	}
	return { finalBytes, partBytes };
}

/** 删除整个 bundle 的正式 OPFS 目录（含 parts）；有 `dir` 时只删子目录，避免误删同仓库其他 bundle。 */
export async function removeModelTree(bundle: ModelBundle): Promise<void> {
	try {
		const [ownerName, repoName] = splitRepo(bundle.repo);
		const models = await getModelsRoot(false);
		const source = await models.getDirectoryHandle(SOURCE_DIR);
		const owner = await source.getDirectoryHandle(ownerName);
		const repo = await owner.getDirectoryHandle(repoName);
		if (bundle.dir) {
			const revisionDir = await repo.getDirectoryHandle(bundle.revision);
			await revisionDir.removeEntry(bundle.dir, { recursive: true });
		} else {
			await repo.removeEntry(bundle.revision, { recursive: true });
		}
	} catch (error) {
		if (error instanceof DOMException && error.name === "NotFoundError") return;
		throw error;
	}
}

/** 删除 bundle 的 staging 目录（不存在或环境不支持时静默返回）。 */
export async function removeStagingTree(bundle: ModelBundle): Promise<void> {
	if (!isOpfsSupported()) return;
	try {
		const models = await getModelsRoot(false);
		const staging = await models.getDirectoryHandle(STAGING_ROOT);
		await staging.removeEntry(bundle.key, { recursive: true });
	} catch (error) {
		if (error instanceof DOMException && error.name === "NotFoundError") return;
		throw error;
	}
}

/**
 * 把已全部校验通过的 staging 文件落位到正式目录：先预检字节数，再清理旧正式目录并逐文件流式复制。
 * 落位不响应取消信号；失败时 staging 保持完整，重试可复用已校验文件。
 */
export async function promoteStagedModel(bundle: ModelBundle): Promise<void> {
	const staging = await getStagingModelDir(bundle, false);
	for (const spec of bundle.files) {
		const size = await getFileSizeOrNull(staging, spec.name);
		if (size !== spec.bytes) {
			throw modelError(
				"missing-files",
				`staging 中 ${spec.name} 字节数不符：${size ?? "缺失"} ≠ ${spec.bytes}`,
			);
		}
	}
	await removeModelTree(bundle);
	const target = await getModelDir(bundle, true);
	for (const spec of bundle.files) {
		const sourceHandle = await staging.getFileHandle(spec.name);
		const targetHandle = await target.getFileHandle(spec.name, { create: true });
		const writable = await targetHandle.createWritable();
		try {
			await (await sourceHandle.getFile()).stream().pipeTo(writable);
		} catch (error) {
			await writable.abort().catch(() => undefined);
			throw error;
		}
	}
}

export async function getStorageQuota(): Promise<StorageQuota> {
	const estimate = await navigator.storage.estimate();
	const persisted =
		typeof navigator.storage.persisted === "function" ? await navigator.storage.persisted() : false;
	return {
		usage: estimate.usage ?? 0,
		quota: estimate.quota ?? 0,
		persisted,
	};
}

export function requestPersist(): Promise<boolean> {
	if (typeof navigator === "undefined" || typeof navigator.storage.persist !== "function") {
		return Promise.resolve(false);
	}
	return navigator.storage.persist();
}
