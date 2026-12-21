// 模型导出：把 OPFS 中的模型文件逐个流式写入用户选择的本地目录。
import { tapChunks } from "@/lib/streams";
import { modelError } from "@/model/errors";
import { isDirectoryPickerSupported, openDirectoryPicker } from "@/model/local-import";
import { type ModelBundle, totalBytes } from "@/model/manifest";
import { getFileSizeOrNull, getModelDir } from "@/model/opfs";
import { createProgressReporter, type ProgressCallbacks } from "@/model/progress";

export interface ExportResult {
	dirName: string;
}

export async function exportModelToDirectory(
	bundle: ModelBundle,
	callbacks: ProgressCallbacks = {},
	signal?: AbortSignal,
): Promise<ExportResult> {
	if (!isDirectoryPickerSupported()) throw modelError("unsupported");
	// 选择器必须在用户点击的同步调用栈内弹出，此处之前不能有 await。
	const target = await openDirectoryPicker({ id: "live-caption-export", mode: "readwrite" });
	const source = await getModelDir(bundle, false);
	const progress = createProgressReporter(
		totalBytes(bundle),
		bundle.files.length,
		callbacks.onProgress,
	);

	for (const [fileIndex, spec] of bundle.files.entries()) {
		if (signal?.aborted) throw modelError("aborted");
		progress.setFile(spec.name, fileIndex);

		const existing = await getFileSizeOrNull(target, spec.name);
		if (existing === spec.bytes) {
			progress.addExisting(spec.bytes);
			progress.force();
			continue;
		}

		const sourceHandle = await source.getFileHandle(spec.name);
		const targetHandle = await target.getFileHandle(spec.name, { create: true });
		const writable = await targetHandle.createWritable();
		try {
			const tap = tapChunks((chunk) => {
				if (signal?.aborted) throw modelError("aborted");
				progress.addBytes(chunk.byteLength);
			});
			const sourceStream = (await sourceHandle.getFile()).stream();
			await sourceStream.pipeThrough(tap).pipeTo(writable);
		} catch (error) {
			await writable.abort().catch(() => undefined);
			await target.removeEntry(spec.name).catch(() => undefined);
			throw error;
		}
		progress.force();
	}

	return { dirName: target.name };
}
