import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { modelError, normalizeModelError, type ModelError, type ModelStage } from "@/model/errors";
import {
	BUNDLE_BY_KEY,
	BUNDLE_KEYS,
	expandWithDependencies,
	type BundleKey,
} from "@/model/manifest";
import {
	emptyInstalledRecords,
	exportModelToLocalDirectory,
	getPendingDownload,
	getQuota,
	importLocalDirectory,
	installFromModelScope,
	listInstalled,
	persistStorage,
	removeModel,
	replaceLocalDirectory,
	type PendingDownload,
} from "@/model/model-manager";
import type { InstalledRecords } from "@/model/selection";
import type { DownloadProgress, StorageQuota } from "@/model/types";
import { modelScopeTokenStore } from "@/storage/modelscope-token";

export type ModelBusy = "downloading" | "exporting" | "importing" | "removing" | null;

export interface UseModelInstallOptions {
	/** 请求打开模型管理对话框（定位令牌输入框前确保列表视图可见）。 */
	onOpenManager?: () => void;
	/** 请求聚焦令牌输入框（一次性 UI 意图）。 */
	requestFocus?: () => void;
}

export interface UseModelInstallResult {
	initializing: boolean;
	records: InstalledRecords;
	pending: BundlePending;
	progress: DownloadProgress | null;
	progressBundle: BundleKey | null;
	busy: ModelBusy;
	busyBundle: BundleKey | null;
	error: ModelError | null;
	notice: string | null;
	quota: StorageQuota | null;
	download: (key: BundleKey) => void;
	exportModel: (key: BundleKey) => void;
	cancelTransfer: () => void;
	importLocal: (key: BundleKey) => void;
	reimport: (key: BundleKey) => void;
	remove: (key: BundleKey, onRemoved?: () => void) => void;
	persist: () => void;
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

interface ActionOptions {
	stage: ModelStage;
	/** 跟踪下载 / 导出进度。 */
	progress?: boolean;
	abortedNotice?: string;
	/** 失败 / 取消时额外提示（如重新下载失败但旧模型仍可用）。 */
	failureNotice?: string;
	onAborted?: () => void;
	/** 失败后需要刷新的派生状态（如下载失败后 staging 中已写入的续传字节）。 */
	onFailure?: () => void;
	/** 任务与安装记录刷新全部成功后调用。 */
	onSuccess?: () => void;
}

function withNotice(notice: string | undefined, extra: string | undefined): string | undefined {
	if (extra === undefined) return notice;
	return notice ? `${notice} ${extra}` : extra;
}

type ActionKind = "downloading" | "exporting" | "importing" | "removing";

export function useModelInstall(options: UseModelInstallOptions = {}): UseModelInstallResult {
	const openManagerRef = useRef(options.onOpenManager);
	const requestFocusRef = useRef(options.requestFocus);
	useEffect(() => {
		openManagerRef.current = options.onOpenManager;
		requestFocusRef.current = options.requestFocus;
	});

	const requestTokenFocus = useCallback(() => {
		openManagerRef.current?.();
		requestFocusRef.current?.();
	}, []);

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

	const busyRef = useRef<ModelBusy>(null);
	const recordsRef = useRef<InstalledRecords>(emptyInstalledRecords());
	const abortRef = useRef<AbortController | null>(null);
	const persistRequestedRef = useRef(false);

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
		return () => {
			// 卸载时中止进行中的下载/导出，避免后台继续写 OPFS，或与新实例并发写同一 part。
			abortRef.current?.abort();
			abortRef.current = null;
		};
	}, []);

	const notifyTokenRequired = useCallback(
		(description: string) => {
			toast.error("需要 ModelScope 读取令牌", {
				description,
				action: {
					label: "填写令牌",
					onClick: requestTokenFocus,
				},
			});
		},
		[requestTokenFocus],
	);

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
			task(controller.signal, setProgress)
				.then((successNotice) => {
					options.onSuccess?.();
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
						options.onFailure?.();
						if (normalized.code === "auth") {
							const description =
								withNotice(
									normalized.detail ?? "请填写或更新读取令牌后重试。",
									options.failureNotice,
								) ?? "请填写或更新读取令牌后重试。";
							notifyTokenRequired(description);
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
		[notifyTokenRequired, refreshQuota, updateBusy],
	);

	const download = useCallback(
		(key: BundleKey) => {
			if (busyRef.current) return;
			const bundle = BUNDLE_BY_KEY[key];
			const gatedTarget = expandWithDependencies(bundle).find((target) => target.gated);
			// 令牌缺失的权威检查在下载器；这里提前拦截只是为了给出可点击「填写令牌」的提示。
			if (gatedTarget && modelScopeTokenStore.getSnapshot() === "") {
				setNotice(null);
				notifyTokenRequired("请填写读取令牌，或改用本地目录导入。");
				return;
			}
			runAction(
				"downloading",
				key,
				async (signal, onProgress) => {
					// 显式点击「重新下载 / 修复」时强制全量重下请求的 bundle。
					await installFromModelScope(bundle, { onProgress }, signal, true);
					await refresh();
					return bundle.role === "refine"
						? `${bundle.name}已安装（含 VAD）。`
						: `${bundle.name}已安装。`;
				},
				{
					stage: "download",
					progress: true,
					abortedNotice: "下载已取消，已下载分片会保留。",
					// 重新下载在落位前失败时不会动旧模型，明确告知用户仍可使用。
					failureNotice: recordsRef.current[key] ? "原模型仍可用。" : undefined,
					onAborted: () => void refresh(),
					// 失败时 staging 中可能已写入部分分片，刷新续传字节显示。
					onFailure: () => void refresh(),
				},
			);
		},
		[notifyTokenRequired, refresh, runAction],
	);

	const exportModel = useCallback(
		(key: BundleKey) => {
			const bundle = BUNDLE_BY_KEY[key];
			runAction(
				"exporting",
				key,
				async (signal, onProgress) => {
					const { dirName } = await exportModelToLocalDirectory(bundle, { onProgress }, signal);
					return `已导出到「${dirName}」。`;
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
				setError(modelError("dependency-missing", `${bundle.name}需要先安装${dependency.name}。`));
				return;
			}
			runAction(
				"importing",
				key,
				async () => {
					await importLocalDirectory(bundle);
					await refresh();
					return "已导入本地目录。";
				},
				{ stage: "import" },
			);
		},
		[refresh, runAction],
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
					return "已更新本地目录。";
				},
				{ stage: "import" },
			);
		},
		[refresh, runAction],
	);

	const remove = useCallback(
		(key: BundleKey, onRemoved?: () => void) => {
			const record = recordsRef.current[key];
			if (!record) return;
			const bundle = BUNDLE_BY_KEY[key];
			runAction(
				"removing",
				key,
				async () => {
					await removeModel(bundle, record);
					await refresh();
					return record.source === "modelscope" ? `${bundle.name}已删除。` : "已移除本地目录引用。";
				},
				{
					stage: "remove",
					onSuccess: onRemoved,
				},
			);
		},
		[refresh, runAction],
	);

	const persist = useCallback(() => {
		persistStorage()
			.then((granted) => {
				setNotice(
					granted ? "已启用持久化存储。" : "浏览器未授予持久化存储，可安装为桌面应用后重试。",
				);
			})
			.catch(() => setNotice("申请持久化存储失败。"))
			.finally(() => void refreshQuota());
	}, [refreshQuota]);

	return {
		initializing,
		records,
		pending,
		progress,
		progressBundle,
		busy,
		busyBundle,
		error,
		notice,
		quota,
		download,
		exportModel,
		cancelTransfer,
		importLocal,
		reimport,
		remove,
		persist,
	};
}
