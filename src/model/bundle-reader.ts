// manifest 角色表驱动的 bundle 读取器：并行读取并按角色分流字节/文本。
import { modelError } from "@/model/errors";
import { ROLE_KIND, type FileRole, type ModelBundle } from "@/model/manifest";

type RoleValue<K extends FileRole> = (typeof ROLE_KIND)[K] extends "bytes" ? Uint8Array : string;

export type BundleContents<R extends FileRole> = {
	readonly [K in R]: RoleValue<K>;
};

function isBundleRole<R extends FileRole>(bundle: ModelBundle<R>, value: string): value is R {
	return Object.hasOwn(bundle.engineFiles, value);
}

async function readRole(
	dir: FileSystemDirectoryHandle,
	role: FileRole,
	name: string,
): Promise<Uint8Array | string> {
	try {
		const handle = await dir.getFileHandle(name);
		const file = await handle.getFile();
		if (ROLE_KIND[role] === "bytes") {
			return new Uint8Array(await file.arrayBuffer());
		}
		return await file.text();
	} catch (error) {
		if (error instanceof DOMException && error.name === "NotFoundError") {
			throw modelError("missing-files", `缺少 ${name}（角色 ${role}）`);
		}
		throw error;
	}
}

function assertBundleContents<R extends FileRole>(
	value: unknown,
	bundle: ModelBundle<R>,
): asserts value is BundleContents<R> {
	if (typeof value !== "object" || value === null) {
		throw modelError("missing-files", "模型内容读取结果无效");
	}
	for (const role of Object.keys(bundle.engineFiles)) {
		if (!isBundleRole(bundle, role)) {
			throw modelError("missing-files", `未知角色 ${role}`);
		}
		const descriptor = Object.getOwnPropertyDescriptor(value, role);
		if (!descriptor) {
			throw modelError("missing-files", `缺少角色 ${role}`);
		}
		const content: unknown = descriptor.value;
		const valid =
			ROLE_KIND[role] === "bytes" ? content instanceof Uint8Array : typeof content === "string";
		if (!valid) {
			throw modelError("missing-files", `角色 ${role} 内容类型不符`);
		}
	}
}

export async function readBundle<R extends FileRole>(
	dir: FileSystemDirectoryHandle,
	bundle: ModelBundle<R>,
): Promise<BundleContents<R>> {
	const roles: R[] = [];
	for (const key of Object.keys(bundle.engineFiles)) {
		if (isBundleRole(bundle, key)) roles.push(key);
	}
	const entries = await Promise.all(
		roles.map(async (role): Promise<readonly [R, Uint8Array | string]> => {
			const content = await readRole(dir, role, bundle.engineFiles[role]);
			return [role, content];
		}),
	);

	const record: Record<string, Uint8Array | string> = {};
	for (const [role, content] of entries) {
		record[role] = content;
	}
	assertBundleContents(record, bundle);
	return record;
}
