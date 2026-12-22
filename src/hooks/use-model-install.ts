import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { startEngine } from "@/engine/engine-client";
import { buildStreamingInitInput } from "@/engine/init-input";
import type { EngineClientHandle, EngineReadyResult } from "@/engine/types";
import { modelError, normalizeModelError, type ModelError, type ModelStage } from "@/model/errors";
import {
	BUNDLE_BY_KEY,
	BUNDLES,
	BUNDLE_KEYS,
	expandWithDependencies,
	type BundleKey,
	type ModelBundle,
} from "@/model/manifest";
import {
	emptyInstalledRecords,
	exportModelToLocalDirectory,
	getPendingDownload,
	getQuota,
	importLocalDirectory,
	installFromModelScope,
	listInstalled,
	loadStreamingModel,
	persistStorage,
	removeModel,
	replaceLocalDirectory,
	type PendingDownload,
} from "@/model/model-manager";
import type { InstalledRecords } from "@/model/selection";
import type { DownloadProgress, StorageQuota } from "@/model/types";
import { modelScopeTokenStore } from "@/storage/modelscope-token";

export type ModelBusy =
	| "downloading"
	| "exporting"
	| "importing"
	| "removing"
	| "loading-engine"
	| null;

export type EngineCheckState =
	| { state: "idle" }
	| { state: "loading" }
	| { state: "ready"; result: EngineReadyResult }
	| { state: "error"; message: string; detail?: string };

const ENGINE_IDLE: EngineCheckState = { state: "idle" };

function focusModelScopeTokenField(): void {
	// 延迟到 toast 点击的焦点处理结束后再定位，避免被 Sonner 的按钮焦点覆盖。
	window.setTimeout(() => {
		const input = document.getElementById("modelscope-token");
		if (!(input instanceof HTMLInputElement)) return;
		input.scrollIntoView({ behavior: "smooth", block: "center" });
		input.focus({ preventScroll: true });
	}, 50);
}

function emptyPending(): BundlePending {
	return {
		streaming: null,
		vad: null,
		sensevoice: null,
		"voxnexus-streaming": null,
		"voxnexus-offline": null,
	};
}

export type BundlePending = Record<BundleKey, PendingDownload | null>;

export interface UseModelInstallResult {
	initializing: boolean;
	bundles: readonly ModelBundle[];
	records: InstalledRecords;
	pending: BundlePending;
	progress: DownloadProgress | null;
	progressBundle: BundleKey | null;
	busy: ModelBusy;
	busyBundle: BundleKey | null;
	error: ModelError | null;
	notice: string | null;
	quota: StorageQuota | null;
	engine: EngineCheckState;
	download: (key: BundleKey) => void;
	exportModel: (key: BundleKey) => void;
	cancelTransfer: () => void;
	importLocal: (key: BundleKey) => void;
	reimport: (key: BundleKey) => void;
	remove: (key: BundleKey) => void;
	verify: (key: BundleKey) => void;
	/** 清空引擎校验结果并释放校验 Worker。 */
	resetEngineCheck: () => void;
	persist: () => void;
	clearError: () => void;
}

interface ActionOptions {
	stage: ModelStage;
	/** 跟踪下载 / 导出进度。 */
	progress?: boolean;
	abortedNotice?: string;
	/** 失败 / 取消时额外提示（如重新下载失败但旧模型仍可用）。 */
	failureNotice?: string;
	onAborted?: () => void;
	before?: () => void;
}

function withNotice(notice: string | undefined, extra: string | undefined): string | undefined {
	if (extra === undefined) return notice;
	return notice ? `${notice} ${extra}` : extra;
}

type ActionKind = "downloading" | "exporting" | "importing" | "removing";

export function useModelInstall(): UseModelInstallResult {
	const [initializing, setInitializing] = useState(true);
	const [records, setRecords] = useState<InstalledRecords>(emptyInstalledRecords);
	const [pending, setPending] = useState<BundlePending>(emptyPending);
	const [progress, setProgress] = useState<DownloadProgress | null>(null);
	const [progressBundle, setProgressBundle] = useState<BundleKey | null>(null);
	const [busy, setBusy] = useState<ModelBusy>(null);
	const [busyBundle, setBusyBundle] = useState<BundleKey | null>(null);
	const [error, setError] = useState<ModelError | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const [quota, setQuota] = useState<StorageQuota | null>(null);
	const [engine, setEngine] = useState<EngineCheckState>(ENGINE_IDLE);

	const busyRef = useRef<ModelBusy>(null);
	const recordsRef = useRef<InstalledRecords>(emptyInstalledRecords());
	const abortRef = useRef<AbortController | null>(null);
	const engineRef = useRef<EngineClientHandle | null>(null);
	const persistRequestedRef = useRef(false);
	const unmountedRef = useRef(false);

	const updateBusy = useCallback((next: ModelBusy, key: BundleKey | null = null) => {
		busyRef.current = next;
		setBusy(next);
		setBusyBundle(key);
	}, []);

	const updateRecords = useCallback((next: InstalledRecords) => {
		recordsRef.current = next;
		setRecords(next);
	}, []);

	const refreshQuota = useCallback(async () => {
		try {
			setQuota(await getQuota());
		} catch {
			// 配额 API 不可用时保留上一次的值。
		}
	}, []);

	const disposeEngineCheck = useCallback(() => {
		engineRef.current?.dispose();
		engineRef.current = null;
	}, []);

	const resetEngineCheck = useCallback(() => {
		disposeEngineCheck();
		setEngine(ENGINE_IDLE);
	}, [disposeEngineCheck]);

	const refresh = useCallback(async () => {
		try {
			const installed = await listInstalled();
			const entries = await Promise.all(
				BUNDLE_KEYS.map(async (key): Promise<readonly [BundleKey, PendingDownload | null]> => [
					key,
					installed[key] ? null : await getPendingDownload(BUNDLE_BY_KEY[key]),
				]),
			);
			updateRecords(installed);
			const nextPending = emptyPending();
			for (const [key, value] of entries) nextPending[key] = value;
			setPending(nextPending);
			// 启动后检测到已安装模型时自动申请持久化（每个会话只尝试一次）；
			// 安装流程内与手动按钮另有申请入口。
			const hasInstalled = Object.values(installed).some((record) => record !== null);
			if (hasInstalled && !persistRequestedRef.current) {
				persistRequestedRef.current = true;
				void persistStorage()
					.then((granted) => {
						if (granted) void refreshQuota();
					})
					.catch(() => undefined);
			}
		} catch (raw) {
			setError(normalizeModelError(raw, "load"));
		} finally {
			setInitializing(false);
			void refreshQuota();
		}
	}, [refreshQuota, updateRecords]);

	useEffect(() => {
		// 推迟到微任务，避免在 effect 同步阶段触发状态更新。
		void Promise.resolve().then(refresh);
	}, [refresh]);

	useEffect(() => {
		unmountedRef.current = false;
		return () => {
			unmountedRef.current = true;
			// 切页卸载时中止进行中的下载/导出，避免后台继续写 OPFS，或与新实例并发写同一 part。
			abortRef.current?.abort();
			abortRef.current = null;
			disposeEngineCheck();
		};
	}, [disposeEngineCheck]);

	/** 模型操作共用骨架：busy 守卫、AbortController、错误归一、收尾刷新。 */
	const runAction = useCallback(
		(
			kind: ActionKind,
			key: BundleKey,
			task: (signal: AbortSignal, onProgress: (p: DownloadProgress) => void) => Promise<string>,
			options: ActionOptions,
		) => {
			if (busyRef.current) return;
			const controller = new AbortController();
			abortRef.current = controller;
			updateBusy(kind, key);
			setError(null);
			setNotice(null);
			if (options.progress) {
				setProgress(null);
				setProgressBundle(key);
			}
			options.before?.();
			task(controller.signal, setProgress)
				.then((successNotice) => {
					if (!successNotice) return;
					setNotice(successNotice);
					toast.success(successNotice);
				})
				.catch((raw: unknown) => {
					const normalized = normalizeModelError(raw, options.stage);
					if (normalized.code === "aborted") {
						const notice = withNotice(options.abortedNotice, options.failureNotice);
						if (notice) setNotice(notice);
						options.onAborted?.();
					} else {
						setError(normalized);
						if (normalized.code === "auth") {
							toast.error("需要有效的 ModelScope 读取令牌", {
								description: withNotice(
									normalized.detail ?? "请在模型管理或引导页更新读取令牌后重试。",
									options.failureNotice,
								),
								action: {
									label: "填写令牌",
									onClick: () => focusModelScopeTokenField(),
								},
							});
						} else {
							toast.error(normalized.message, {
								description: withNotice(normalized.detail, options.failureNotice),
							});
						}
					}
				})
				.finally(() => {
					if (abortRef.current === controller) abortRef.current = null;
					updateBusy(null);
					if (options.progress) {
						setProgress(null);
						setProgressBundle(null);
					}
					void refreshQuota();
				});
		},
		[refreshQuota, updateBusy],
	);

	const download = useCallback(
		(key: BundleKey) => {
			if (busyRef.current) return;
			const bundle = BUNDLE_BY_KEY[key];
			const gatedTarget = expandWithDependencies(bundle).find((target) => target.gated);
			// 令牌缺失的权威检查在下载器；这里提前拦截只是为了给出可点击「填写令牌」的提示。
			if (gatedTarget && modelScopeTokenStore.getSnapshot() === "") {
				const authError = modelError("auth", `${gatedTarget.name} 需要 ModelScope 读取权限 token`);
				setError(authError);
				setNotice(null);
				toast.error("需要 ModelScope 读取令牌", {
					description: `${gatedTarget.name} 来自 gated 仓库，请先在上方填写读取令牌，或改用本地目录导入。`,
					action: { label: "填写令牌", onClick: focusModelScopeTokenField },
				});
				return;
			}
			runAction(
				"downloading",
				key,
				async (signal, onProgress) => {
					// 显式点击「重新下载 / 修复」时强制全量重下请求的 bundle。
					await installFromModelScope(bundle, { onProgress }, signal, true);
					await refresh();
					resetEngineCheck();
					return bundle.role === "refine"
						? `${bundle.name}已下载并校验（VAD 包一并安装）。`
						: `${bundle.name}已下载并校验。`;
				},
				{
					stage: "download",
					progress: true,
					abortedNotice: "下载已取消；已下载的分片会保留，可继续。",
					// 重新下载在落位前失败时不会动旧模型，明确告知用户仍可使用。
					failureNotice: recordsRef.current[key] ? "原有模型未受影响，仍可使用。" : undefined,
					onAborted: () => void refresh(),
				},
			);
		},
		[refresh, resetEngineCheck, runAction],
	);

	const exportModel = useCallback(
		(key: BundleKey) => {
			const bundle = BUNDLE_BY_KEY[key];
			runAction(
				"exporting",
				key,
				async (signal, onProgress) => {
					const { dirName } = await exportModelToLocalDirectory(bundle, { onProgress }, signal);
					return `已导出 ${bundle.files.length} 个文件到「${dirName}」。`;
				},
				{ stage: "export", progress: true, abortedNotice: "已取消导出。" },
			);
		},
		[runAction],
	);

	const cancelTransfer = useCallback(() => {
		abortRef.current?.abort();
	}, []);

	const importLocal = useCallback(
		(key: BundleKey) => {
			const bundle = BUNDLE_BY_KEY[key];
			if (bundle.dependsOn && !recordsRef.current[bundle.dependsOn]) {
				const dependency = BUNDLE_BY_KEY[bundle.dependsOn];
				setNotice(null);
				setError(
					modelError(
						"dependency-missing",
						`${bundle.name}依赖${dependency.name}：本地目录导入不会自动带上依赖包，请先导入${dependency.name}`,
					),
				);
				return;
			}
			runAction(
				"importing",
				key,
				async () => {
					await importLocalDirectory(bundle);
					await refresh();
					resetEngineCheck();
					return "已导入本地模型目录（只保存目录句柄，不复制文件）。";
				},
				{ stage: "import" },
			);
		},
		[refresh, resetEngineCheck, runAction],
	);

	const reimport = useCallback(
		(key: BundleKey) => {
			if (!recordsRef.current[key]) return;
			const bundle = BUNDLE_BY_KEY[key];
			runAction(
				"importing",
				key,
				async () => {
					await replaceLocalDirectory(bundle);
					await refresh();
					resetEngineCheck();
					return "已更新目录句柄。";
				},
				{ stage: "import" },
			);
		},
		[refresh, resetEngineCheck, runAction],
	);

	const remove = useCallback(
		(key: BundleKey) => {
			const record = recordsRef.current[key];
			if (!record) return;
			const bundle = BUNDLE_BY_KEY[key];
			runAction(
				"removing",
				key,
				async () => {
					await removeModel(bundle, record);
					await refresh();
					return record.source === "modelscope"
						? `${bundle.name}已删除。`
						: "已移除目录引用（本地文件未改动）。";
				},
				{
					stage: "remove",
					before: resetEngineCheck,
				},
			);
		},
		[refresh, resetEngineCheck, runAction],
	);

	const verify = useCallback(
		(key: BundleKey) => {
			const record = recordsRef.current[key];
			if (!record || busyRef.current) return;
			if (BUNDLE_BY_KEY[key].role !== "streaming") return;
			updateBusy("loading-engine", key);
			setError(null);
			setNotice(null);
			disposeEngineCheck();
			setEngine({ state: "loading" });
			loadStreamingModel(record)
				.then((loaded) => {
					// 读模型期间可能已切走页面：不再建 worker。
					if (unmountedRef.current) return;
					engineRef.current = startEngine(buildStreamingInitInput(loaded), {
						onReady: (result) => {
							setEngine({ state: "ready", result });
							updateBusy(null);
						},
						onError: (failure) => {
							disposeEngineCheck();
							setEngine({
								state: "error",
								message: failure.message,
								detail: failure.detail,
							});
							updateBusy(null);
						},
					});
				})
				.catch((raw: unknown) => {
					const normalized = normalizeModelError(raw, "load");
					setEngine({ state: "error", message: normalized.message, detail: normalized.detail });
					updateBusy(null);
				});
		},
		[disposeEngineCheck, updateBusy],
	);

	const persist = useCallback(() => {
		persistStorage()
			.then((granted) => {
				setNotice(
					granted
						? "已启用持久化存储。"
						: "浏览器未授予持久化存储；空间紧张时可能清理模型，安装为桌面应用后重试成功率更高。",
				);
			})
			.catch(() => setNotice("申请持久化存储失败。"))
			.finally(() => void refreshQuota());
	}, [refreshQuota]);

	const clearError = useCallback(() => setError(null), []);

	return {
		initializing,
		bundles: BUNDLES,
		records,
		pending,
		progress,
		progressBundle,
		busy,
		busyBundle,
		error,
		notice,
		quota,
		engine,
		download,
		exportModel,
		cancelTransfer,
		importLocal,
		reimport,
		remove,
		verify,
		resetEngineCheck,
		persist,
		clearError,
	};
}
