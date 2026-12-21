// OPFS 原语：模型目录布局、文件读写、分片探测、删除与配额。
// 布局：<OPFS root>/models/modelscope/<owner>/<name>/<revision>/<file>[.part<i>]
import { modelError } from "@/model/errors";
import type { ModelBundle, ModelFileSpec } from "@/model/manifest";
import { planSegments, segmentLength } from "@/model/plan";
import type { StorageQuota } from "@/model/types";

const MODELS_ROOT = "models";
const SOURCE_DIR = "modelscope";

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

/** 取 bundle 对应的 OPFS 目录；create=false 时目录不存在会抛 NotFoundError。 */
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
	return repoDir.getDirectoryHandle(bundle.revision, { create });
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

/** 删除整个 bundle 的 OPFS 目录（含 parts）；目录不存在时静默成功。 */
export async function removeModelTree(bundle: ModelBundle): Promise<void> {
	try {
		const [ownerName, repoName] = splitRepo(bundle.repo);
		const models = await getModelsRoot(false);
		const source = await models.getDirectoryHandle(SOURCE_DIR);
		const owner = await source.getDirectoryHandle(ownerName);
		const repo = await owner.getDirectoryHandle(repoName);
		await repo.removeEntry(bundle.revision, { recursive: true });
	} catch (error) {
		if (error instanceof DOMException && error.name === "NotFoundError") return;
		throw error;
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
