// ModelScope 分片下载器：resolve 签名地址 → Range 分段并发写 OPFS part →
// 拼接同时流式校验 sha256 → 删除 parts。
// 非 gated 仓库只发简单请求（Range 属 CORS 安全头，不加自定义头，credentials 为 omit）；
// gated 仓库的 resolve 请求与未重定向时的同源后续请求带 Authorization（从 token store 读取），
// 签名 CDN 请求保持简单请求。
import { createSHA256 } from "hash-wasm";

import { tapChunks } from "@/lib/streams";
import { isModelError, modelError } from "@/model/errors";
import { type ModelBundle, type ModelFileSpec, resolveUrl, totalBytes } from "@/model/manifest";
import { getStagingModelDir, partName, scanModelFileBytes } from "@/model/opfs";
import {
	SINGLE_GET_THRESHOLD,
	planSegments,
	resumeAction,
	segmentLength,
	type Segment,
} from "@/model/plan";
import { createProgressReporter, type ProgressCallbacks } from "@/model/progress";
import { modelScopeTokenStore } from "@/storage/modelscope-token";

import { describeError } from "../../workers/ort/errors";

const MAX_ATTEMPTS = 3;

/** gated bundle 的读取令牌；非 gated 恒为 undefined。 */
function authTokenFor(bundle: ModelBundle): string | undefined {
	if (!bundle.gated) return undefined;
	const token = modelScopeTokenStore.getSnapshot();
	if (token === "") {
		throw modelError("auth", `${bundle.name} 需要 ModelScope 读取权限 token`);
	}
	return token;
}

interface ResolvedUrl {
	url: string;
	/** resolve 的 Range 探测返回 206 时，CDN 支持按 Range 分片。 */
	rangeSupported: boolean;
	/** 未重定向（小文件直接 200）：后续请求仍是 ModelScope resolve 端点，gated 时需带 Authorization。 */
	needsAuth: boolean;
}

interface SignedUrlSlot {
	current: Promise<ResolvedUrl> | null;
}

function throwIfAborted(signal?: AbortSignal): void {
	if (signal?.aborted) throw modelError("aborted");
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) {
			reject(modelError("aborted"));
			return;
		}
		let timer: ReturnType<typeof setTimeout> | undefined;
		const onAbort = () => {
			if (timer !== undefined) clearTimeout(timer);
			reject(modelError("aborted"));
		};
		timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

async function discardBody(response: Response): Promise<void> {
	try {
		await response.body?.cancel();
	} catch {
		// 忽略取消正文时的异常，后续重试会重新请求。
	}
}

function errorDetail(error: unknown): string {
	if (isModelError(error)) return error.detail ?? error.message;
	return describeError(error);
}

/** 通过 resolve 端点跟随 302 拿到本次会话的签名 URL，并探测是否支持 Range。
 * gated bundle 的 resolve 请求带 Authorization；若未重定向到跨源签名 CDN（同源），后续 Range 请求也会带。 */
async function resolveSignedUrl(
	bundle: ModelBundle,
	spec: ModelFileSpec,
	authToken: string | undefined,
	signal?: AbortSignal,
): Promise<ResolvedUrl> {
	const resolveEndpoint = resolveUrl(bundle, spec);
	const headers: Record<string, string> = { Range: "bytes=0-0" };
	if (authToken) headers.Authorization = `Bearer ${authToken}`;
	const response = await fetch(resolveEndpoint, {
		headers,
		credentials: "omit",
		redirect: "follow",
		signal,
	});
	const rangeSupported = response.status === 206;
	await discardBody(response);
	// 非 gated 仓库的 403 多为 WAF / 限流，不能引导用户填写无意义的 token。
	if (
		response.status === 401 ||
		(bundle.gated && (response.status === 403 || response.status === 404))
	) {
		throw modelError(
			"auth",
			`resolve ${spec.name} 返回 HTTP ${response.status}${bundle.gated ? "（gated 仓库需要有效的 ModelScope 读取权限 token）" : ""}`,
		);
	}
	if (response.status !== 200 && response.status !== 206) {
		throw modelError("network", `resolve ${spec.name} 返回 HTTP ${response.status}`);
	}
	const sameOrigin = new URL(response.url).origin === new URL(resolveEndpoint).origin;
	const needsAuth = Boolean(authToken && sameOrigin);
	return { url: response.url, rangeSupported, needsAuth };
}

/** 同一文件的并发分段共享一次 resolve；失败时清空以便重试重新 resolve。 */
async function getSignedUrl(
	slot: SignedUrlSlot,
	bundle: ModelBundle,
	spec: ModelFileSpec,
	authToken: string | undefined,
	signal?: AbortSignal,
): Promise<ResolvedUrl> {
	const current = slot.current;
	if (current) return current;
	const pending = resolveSignedUrl(bundle, spec, authToken, signal);
	slot.current = pending;
	try {
		return await pending;
	} catch (error) {
		if (slot.current === pending) slot.current = null;
		throw error;
	}
}

/** 下载单个分段到 `<file>.part<i>`；完整则跳过，部分则按现有字节 Range 续写。 */
async function downloadSegment(
	dir: FileSystemDirectoryHandle,
	bundle: ModelBundle,
	spec: ModelFileSpec,
	index: number,
	segment: Segment,
	slot: SignedUrlSlot,
	authToken: string | undefined,
	signal: AbortSignal | undefined,
	onBytes: (delta: number) => void,
): Promise<void> {
	const expected = segmentLength(segment);
	const name = partName(spec.name, index);
	// 单段覆盖整个文件时允许服务器以 200 返回整文件。
	const wholeFile = segment.start === 0 && segment.end === spec.bytes - 1;

	let lastError: unknown = null;
	for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
		throwIfAborted(signal);
		let handle = await dir.getFileHandle(name, { create: true });
		let have = (await handle.getFile()).size;
		const action = resumeAction(have, expected);
		if (action === "skip") return;
		if (have > expected) {
			// part 长度越界，视为损坏，清空重写。
			await dir.removeEntry(name);
			handle = await dir.getFileHandle(name, { create: true });
			have = 0;
		}

		try {
			const resolved = await getSignedUrl(slot, bundle, spec, authToken, signal);
			const requestHeaders: Record<string, string> = {
				Range: `bytes=${segment.start + have}-${segment.end}`,
			};
			if (resolved.needsAuth && authToken) requestHeaders.Authorization = `Bearer ${authToken}`;
			const response = await fetch(resolved.url, {
				headers: requestHeaders,
				credentials: "omit",
				signal,
			});

			if (response.status === 401 || response.status === 403) {
				await discardBody(response);
				slot.current = null;
				lastError = modelError("network", `签名 URL 已过期（HTTP ${response.status}）`);
				continue;
			}
			if (response.status === 200) {
				if (!wholeFile) {
					await discardBody(response);
					throw modelError("network", `服务器未按 Range 返回分片（HTTP 200）`);
				}
				if (have > 0) {
					// 整文件响应无法从中间续写：清空 part 后重试。
					await discardBody(response);
					await dir.removeEntry(name).catch(() => undefined);
					continue;
				}
			} else if (response.status !== 206) {
				await discardBody(response);
				throw modelError("network", `下载 ${spec.name} 返回 HTTP ${response.status}`);
			}
			if (!response.body) throw modelError("network", "响应没有正文");

			let received = 0;
			const writable = await handle.createWritable({ keepExistingData: true });
			try {
				await writable.seek(have);
				await response.body
					.pipeThrough(
						tapChunks((chunk) => {
							received += chunk.byteLength;
							onBytes(chunk.byteLength);
						}),
					)
					.pipeTo(writable, { preventClose: true });
				if (have + received !== expected) {
					throw modelError(
						"network",
						`下载 ${spec.name} 第 ${index} 段字节数不符：${have + received} ≠ ${expected}`,
					);
				}
				await writable.close();
			} catch (error) {
				// 尽量提交已收到的部分字节以便下次续传；提交失败再放弃本次写入。
				await writable.close().catch(() => writable.abort().catch(() => undefined));
				throw error;
			}
			return;
		} catch (error) {
			lastError = error;
			if (signal?.aborted) throw modelError("aborted");
			if (isModelError(error) && error.code === "auth") throw error;
			if (error instanceof DOMException && error.name === "QuotaExceededError") {
				throw modelError("quota", errorDetail(error));
			}
			if (attempt < MAX_ATTEMPTS) await wait(300 * attempt, signal);
		}
	}
	throw modelError("network", `下载 ${spec.name} 第 ${index} 段失败：${errorDetail(lastError)}`);
}

/** 顺序拼接 parts，同时流式计算 sha256 并写入最终文件。 */
async function concatAndVerify(
	dir: FileSystemDirectoryHandle,
	file: string,
	expectedSha256: string,
	partCount: number,
	signal: AbortSignal | undefined,
): Promise<void> {
	const hasher = await createSHA256();
	hasher.init();
	const finalHandle = await dir.getFileHandle(file, { create: true });
	const writable = await finalHandle.createWritable();
	try {
		for (let index = 0; index < partCount; index++) {
			throwIfAborted(signal);
			const partHandle = await dir.getFileHandle(partName(file, index));
			const partStream = (await partHandle.getFile()).stream();
			await partStream
				.pipeThrough(
					tapChunks((chunk) => {
						hasher.update(chunk);
					}),
				)
				.pipeTo(writable, { preventClose: true });
		}
		await writable.close();
	} catch (error) {
		await writable.abort().catch(() => undefined);
		await dir.removeEntry(file).catch(() => undefined);
		throw error;
	}

	const digest = hasher.digest("hex");
	if (digest !== expectedSha256) {
		await dir.removeEntry(file).catch(() => undefined);
		for (let index = 0; index < partCount; index++) {
			await dir.removeEntry(partName(file, index)).catch(() => undefined);
		}
		throw modelError("checksum", `${file} sha256 不匹配：实际 ${digest}，预期 ${expectedSha256}`);
	}
	for (let index = 0; index < partCount; index++) {
		await dir.removeEntry(partName(file, index)).catch(() => undefined);
	}
}

/** 流式计算 OPFS 中已有最终文件的 sha256（用于校验跳过路径）。 */
async function fileDigest(
	dir: FileSystemDirectoryHandle,
	file: string,
	signal: AbortSignal | undefined,
): Promise<string> {
	const hasher = await createSHA256();
	hasher.init();
	const handle = await dir.getFileHandle(file);
	const reader = (await handle.getFile()).stream().getReader();
	try {
		for (;;) {
			throwIfAborted(signal);
			const { done, value } = await reader.read();
			if (done) break;
			if (value !== undefined) hasher.update(value);
		}
	} finally {
		reader.releaseLock();
	}
	return hasher.digest("hex");
}

/** 删除某文件按标准分片方案可能产生的全部 part 文件。 */
async function removeParts(
	dir: FileSystemDirectoryHandle,
	file: string,
	totalBytes: number,
): Promise<void> {
	const count = planSegments(totalBytes).length;
	for (let index = 0; index < count; index++) {
		await dir.removeEntry(partName(file, index)).catch(() => undefined);
	}
}

/** 下载并校验一个 bundle 的全部文件到 staging 目录（文件间串行，文件内分段并发）。 */
export async function downloadModel(
	bundle: ModelBundle,
	callbacks: ProgressCallbacks = {},
	signal?: AbortSignal,
): Promise<void> {
	const authToken = authTokenFor(bundle);
	const dir = await getStagingModelDir(bundle, true);
	const progress = createProgressReporter(
		totalBytes(bundle),
		bundle.files.length,
		callbacks.onProgress,
	);

	for (const [fileIndex, spec] of bundle.files.entries()) {
		throwIfAborted(signal);
		progress.setFile(spec.name, fileIndex);

		const { finalBytes, partBytes } = await scanModelFileBytes(dir, spec);
		if (finalBytes === spec.bytes) {
			// final 文件必须重新校验 sha256 才能跳过（避免崩溃残留或清理失败的坏文件被信任）。
			const digest = await fileDigest(dir, spec.name, signal);
			if (digest === spec.sha256) {
				await removeParts(dir, spec.name, spec.bytes);
				progress.addExisting(spec.bytes);
				progress.force();
				continue;
			}
			await dir.removeEntry(spec.name);
		} else if (finalBytes !== null) {
			// 崩溃残留的半成品 final。
			await dir.removeEntry(spec.name);
		}

		const slot: SignedUrlSlot = { current: null };
		let rangeSupported = true;
		if (spec.bytes > SINGLE_GET_THRESHOLD) {
			const resolved = await getSignedUrl(slot, bundle, spec, authToken, signal);
			rangeSupported = resolved.rangeSupported;
		}
		const segments: Segment[] = rangeSupported
			? planSegments(spec.bytes)
			: [{ start: 0, end: spec.bytes - 1 }];
		if (rangeSupported) {
			if (partBytes > 0) progress.addExisting(partBytes);
		} else {
			// 服务器不支持 Range：清掉旧分片，退化为单流整文件重下。
			await removeParts(dir, spec.name, spec.bytes);
		}
		progress.force();

		// 单个分段失败时取消其余分段，并等待它们收尾，避免后台继续写 part 或与重试并发。
		const fileAbort = new AbortController();
		const abortFromOuter = (): void => fileAbort.abort();
		if (signal) {
			if (signal.aborted) fileAbort.abort();
			else signal.addEventListener("abort", abortFromOuter, { once: true });
		}
		let failure: unknown = undefined;
		try {
			await Promise.allSettled(
				segments.map((segment, index) =>
					downloadSegment(
						dir,
						bundle,
						spec,
						index,
						segment,
						slot,
						authToken,
						fileAbort.signal,
						(delta) => progress.addBytes(delta),
					).catch((error: unknown) => {
						if (failure === undefined) failure = error;
						fileAbort.abort();
						throw error;
					}),
				),
			);
			if (failure !== undefined) throw failure;
		} finally {
			signal?.removeEventListener("abort", abortFromOuter);
		}

		await concatAndVerify(dir, spec.name, spec.sha256, segments.length, signal);
		progress.force();
	}
}
