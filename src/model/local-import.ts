// 本地目录导入：只持久化目录句柄，不复制文件；每个会话读取前确认权限。
import { modelError } from "@/model/errors";
import { type ModelBundle, requiredFiles } from "@/model/manifest";
import { getFileSizeOrNull } from "@/model/opfs";
import type { InstalledFile } from "@/model/types";

export interface PickedLocalModel {
	dirHandle: FileSystemDirectoryHandle;
	files: InstalledFile[];
	totalBytes: number;
}

export function isDirectoryPickerSupported(): boolean {
	return typeof window !== "undefined" && typeof window.showDirectoryPicker === "function";
}

/** 弹出目录选择器。调用方需保证在用户手势的同步调用栈内触发。 */
export function openDirectoryPicker(
	options?: DirectoryPickerOptions,
): Promise<FileSystemDirectoryHandle> {
	if (typeof window === "undefined" || typeof window.showDirectoryPicker !== "function") {
		throw modelError("unsupported");
	}
	return window.showDirectoryPicker(options);
}

/** 检查必需文件是否齐全；缺件时抛 dir-invalid 并携带缺失清单。 */
export async function inspectLocalDirectory(
	bundle: ModelBundle,
	dirHandle: FileSystemDirectoryHandle,
): Promise<PickedLocalModel> {
	const files: InstalledFile[] = [];
	const missing: string[] = [];
	for (const name of requiredFiles(bundle)) {
		// 本地文件可能是 fp32 变体，不强制校验 sha256，只记录实际字节数。
		const bytes = await getFileSizeOrNull(dirHandle, name);
		if (bytes === null) {
			missing.push(name);
			continue;
		}
		files.push({ name, bytes, sha256: null });
	}
	if (missing.length > 0) {
		throw modelError("dir-invalid", `缺少：${missing.join("、")}`, missing);
	}
	return {
		dirHandle,
		files,
		totalBytes: files.reduce((sum, file) => sum + file.bytes, 0),
	};
}

export async function pickLocalModelDirectory(bundle: ModelBundle): Promise<PickedLocalModel> {
	const dirHandle = await openDirectoryPicker({ id: "live-caption-models", mode: "read" });
	return inspectLocalDirectory(bundle, dirHandle);
}

/** 确认目录句柄仍有读权限；目录失效时归一为 dir-missing。 */
export async function ensureDirectoryPermission(
	dirHandle: FileSystemDirectoryHandle,
): Promise<void> {
	try {
		const current = await dirHandle.queryPermission?.({ mode: "read" });
		if (current === "granted") return;
		// 无用户手势时 requestPermission 会被浏览器拒绝；直接给出可读的权限错误，
		// 由界面提示用户通过按钮手势重新加载以弹出授权。
		const requested = await dirHandle.requestPermission?.({ mode: "read" });
		if (requested !== "granted") throw modelError("permission");
	} catch (error) {
		if (error instanceof DOMException && error.name === "NotFoundError") {
			throw modelError("dir-missing");
		}
		if (
			error instanceof DOMException &&
			(error.name === "SecurityError" || error.name === "NotAllowedError")
		) {
			throw modelError("permission", error.message);
		}
		throw error;
	}
}
