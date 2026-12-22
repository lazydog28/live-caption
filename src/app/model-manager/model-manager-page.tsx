import {
	CheckIcon,
	DatabaseIcon,
	DownloadIcon,
	FolderDownIcon,
	FolderOpenIcon,
	HardDriveIcon,
	RefreshCwIcon,
	ShieldCheckIcon,
	Trash2Icon,
	WifiOffIcon,
} from "lucide-react";
import { useState } from "react";

import { BUNDLE_HINT, BUNDLE_ICON } from "@/components/bundle-meta";
import { DownloadProgressPanel } from "@/components/download-progress";
import { ErrorAlert } from "@/components/error-alert";
import { ModelScopeTokenField } from "@/components/modelscope-token-field";
import { OfflineAppStatus } from "@/components/offline-app-status";
import { SignatureTable } from "@/components/signature-table";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { useModelInstall } from "@/hooks/use-model-install";
import { useModelSelection } from "@/hooks/use-model-selection";
import { formatBytes } from "@/lib/format";
import { FAMILY_BUNDLES, FAMILY_META, FAMILY_ORDER, ROLE_LABEL } from "@/model/catalog";
import { BUNDLE_BY_KEY, type BundleKey, type ModelBundle, totalBytes } from "@/model/manifest";
import { hasInstalledStreaming, resolveSelection } from "@/model/selection";
import type { InstalledModelRecord } from "@/model/types";

const SOURCE_LABEL = {
	modelscope: "ModelScope 下载",
	local: "本地目录",
} as const;

interface BundleCardProps {
	bundle: ModelBundle;
	record: InstalledModelRecord | null;
	pending: { receivedBytes: number; totalBytes: number } | null;
	busy: string | null;
	busyBundle: BundleKey | null;
	armed: boolean;
	dependencyMissing: boolean;
	active: boolean;
	onArm: () => void;
	onDownload: () => void;
	onImport: () => void;
	onReimport: () => void;
	onExport: () => void;
	onRemove: () => void;
	onSetActive: () => void;
}

function BundleCard({
	bundle,
	record,
	pending,
	busy,
	busyBundle,
	armed,
	dependencyMissing,
	active,
	onArm,
	onDownload,
	onImport,
	onReimport,
	onExport,
	onRemove,
	onSetActive,
}: BundleCardProps) {
	const isBusyHere = busyBundle === bundle.key;
	const bytes = totalBytes(bundle);
	const Icon = BUNDLE_ICON[bundle.key];

	return (
		<Card className="bg-card/70 shadow-sm">
			<CardHeader>
				<CardTitle className="flex flex-wrap items-center gap-2 text-base">
					<span className="flex size-7 items-center justify-center rounded-lg bg-muted text-muted-foreground">
						<Icon className="size-3.5" />
					</span>
					{bundle.name}
					<span className="rounded-full bg-muted px-2 py-0.5 text-xs font-normal text-muted-foreground">
						{ROLE_LABEL[bundle.role]} · {formatBytes(bytes)}
					</span>
					{record && (
						<span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-xs font-normal text-emerald-600 dark:text-emerald-400">
							已安装
						</span>
					)}
					{active && (
						<span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-normal text-amber-700 dark:text-amber-400">
							当前使用
						</span>
					)}
					{bundle.gated && (
						<span className="rounded-full bg-muted px-2 py-0.5 text-xs font-normal text-muted-foreground">
							需 ModelScope 令牌
						</span>
					)}
				</CardTitle>
				<CardDescription>
					{BUNDLE_HINT[bundle.key]}
					{bundle.dependsOn ? "（从 ModelScope 下载时自动带上依赖包）" : ""}
				</CardDescription>
				{bundle.license && (
					<p className="text-xs leading-relaxed text-muted-foreground">
						许可：{bundle.license.name}（{bundle.license.note}）
						<a
							href={bundle.license.url}
							target="_blank"
							rel="noreferrer"
							className="ml-1 underline underline-offset-2 hover:text-foreground"
						>
							了解 / 商用注册
						</a>
					</p>
				)}
			</CardHeader>
			<CardContent className="flex flex-col gap-3">
				{dependencyMissing && (
					<p className="rounded-xl border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
						复核模型需要 VAD 切句包才能生效：当前只有流式字幕（无整段复核）。请先安装或导入 VAD
						切句包（从 ModelScope 下载本包时会自动带上）。
					</p>
				)}
				{record ? (
					<>
						<div className="flex flex-wrap items-center gap-2 text-sm">
							<span className="rounded-full bg-muted px-2 py-0.5 text-xs">
								{SOURCE_LABEL[record.source]}
							</span>
							<span className="text-xs text-muted-foreground">
								{formatBytes(record.totalBytes)} · 安装于{" "}
								{new Date(record.installedAt).toLocaleString("zh-CN")}
							</span>
						</div>
						{record.source === "local" && (
							<p className="text-xs text-muted-foreground">
								目录：{record.dirName ?? "（未知）"}
								——读取时逐次确认权限，浏览器可能每周弹一次目录授权。
							</p>
						)}
						<details className="text-sm">
							<summary className="cursor-pointer text-xs text-muted-foreground select-none">
								文件清单（{record.files.length}）
							</summary>
							<ul className="mt-2 flex flex-col gap-0.5 rounded-lg bg-muted/30 p-2 font-mono text-xs">
								{record.files.map((file) => (
									<li key={file.name} className="flex flex-wrap justify-between gap-2">
										<span>{file.name}</span>
										<span className="text-muted-foreground">
											{formatBytes(file.bytes)}
											{file.sha256 ? "" : " · 未校验"}
										</span>
									</li>
								))}
							</ul>
						</details>
						<div className="flex flex-wrap items-center gap-2">
							{bundle.role !== "vad" &&
								(active ? (
									<Button type="button" variant="secondary" size="sm" disabled>
										<CheckIcon data-icon="inline-start" />
										当前使用
									</Button>
								) : (
									<Button
										type="button"
										variant="outline"
										size="sm"
										onClick={onSetActive}
										disabled={busy !== null}
									>
										<CheckIcon data-icon="inline-start" />
										设为当前
									</Button>
								))}
							{record.source === "modelscope" && (
								<Button
									type="button"
									variant="outline"
									size="sm"
									onClick={onImport}
									disabled={busy !== null}
								>
									<FolderOpenIcon data-icon="inline-start" />
									改为本地目录
								</Button>
							)}
							{record.source === "local" && (
								<Button
									type="button"
									variant="outline"
									size="sm"
									onClick={onReimport}
									disabled={busy !== null}
								>
									<FolderOpenIcon data-icon="inline-start" />
									重新选择目录
								</Button>
							)}
							{record.source === "modelscope" && (
								<Button
									type="button"
									variant="outline"
									size="sm"
									onClick={onExport}
									disabled={busy !== null}
								>
									{isBusyHere && busy === "exporting" ? (
										<Spinner data-icon="inline-start" />
									) : (
										<FolderDownIcon data-icon="inline-start" />
									)}
									导出到本地目录
								</Button>
							)}
							<Button
								type="button"
								variant="outline"
								size="sm"
								onClick={onDownload}
								disabled={busy !== null}
							>
								{isBusyHere && busy === "downloading" ? (
									<Spinner data-icon="inline-start" />
								) : (
									<DownloadIcon data-icon="inline-start" />
								)}
								重新下载 / 修复
							</Button>
							<Button
								type="button"
								variant="destructive"
								size="sm"
								disabled={busy !== null}
								onClick={() => (armed ? onRemove() : onArm())}
							>
								<Trash2Icon data-icon="inline-start" />
								{armed ? "确认删除" : "删除"}
							</Button>
						</div>
						{armed && (
							<p className="text-xs text-muted-foreground">
								{record.source === "modelscope"
									? "再次点击确认：删除 OPFS 中的模型文件与安装记录。"
									: "再次点击确认：仅移除目录引用，本地文件不受影响。"}
							</p>
						)}
					</>
				) : (
					<div className="flex flex-col gap-2.5">
						{bundle.gated && (
							<p className="text-xs text-muted-foreground">
								该仓库为 ModelScope gated：下载前需在上方填写读取令牌，或改用本地目录导入。
							</p>
						)}
						<div className="flex flex-wrap items-center gap-2">
							<Button type="button" onClick={onDownload} disabled={busy !== null}>
								{isBusyHere && busy === "downloading" ? (
									<Spinner data-icon="inline-start" />
								) : (
									<DownloadIcon data-icon="inline-start" />
								)}
								从 ModelScope 下载（{formatBytes(bytes)}）
							</Button>
							<Button type="button" variant="outline" onClick={onImport} disabled={busy !== null}>
								{isBusyHere && busy === "importing" ? (
									<Spinner data-icon="inline-start" />
								) : (
									<FolderOpenIcon data-icon="inline-start" />
								)}
								从本地目录导入
							</Button>
						</div>
						{pending && (
							<p className="text-xs text-muted-foreground">
								检测到已有下载数据：{formatBytes(pending.receivedBytes)} /{" "}
								{formatBytes(pending.totalBytes)}，点击下载将续传或快速完成安装。
							</p>
						)}
					</div>
				)}
			</CardContent>
		</Card>
	);
}

export function ModelManagerPage() {
	const model = useModelInstall();
	const { selection, setStreaming, setRefine } = useModelSelection();
	const [armedId, setArmedId] = useState<BundleKey | null>(null);
	const busy = model.busy;
	const streamingInstalled = hasInstalledStreaming(model.records);
	const resolved = resolveSelection(selection, model.records);
	const activeStreamingKey = resolved.streaming;
	const activeStreamingBundle = activeStreamingKey ? BUNDLE_BY_KEY[activeStreamingKey] : null;
	const quotaPercent = model.quota
		? Math.min(100, Math.round((model.quota.usage / Math.max(1, model.quota.quota)) * 100))
		: 0;

	const isActive = (bundle: ModelBundle): boolean =>
		(bundle.role === "streaming" && resolved.streaming === bundle.key) ||
		(bundle.role === "refine" && resolved.refine === bundle.key);

	const setActive = (bundle: ModelBundle): void => {
		if (bundle.role === "streaming") {
			// 校验结果跟随当前流式模型；切换后旧结果与校验 Worker 失效。
			model.resetEngineCheck();
			setStreaming(bundle.key);
		} else if (bundle.role === "refine") {
			setRefine(bundle.key);
		}
	};

	return (
		<main className="mx-auto flex min-h-full w-full max-w-2xl flex-col gap-4 px-4 py-5 sm:px-6">
			<header className="flex flex-col gap-1.5">
				<h1 className="font-heading text-xl font-semibold tracking-tight">模型管理</h1>
				<p className="text-sm leading-relaxed text-muted-foreground">
					按角色选择模型：流式模型与非流式复核模型可分别切换，FSMN-VAD 共用。推荐 VoxNexus
					轻量族（流式约 28MB + 非流式约 32MB），FunASR 经典族为可选替代。下载后可离线使用；
					音频与模型都只在浏览器内处理，不上传。
				</p>
			</header>

			<ModelScopeTokenField />

			{model.error && (
				<ErrorAlert
					message={model.error.message}
					detail={model.error.detail}
					code={model.error.code}
					missing={model.error.missing}
				/>
			)}

			{model.initializing ? (
				<Card className="bg-card/70">
					<CardContent className="pt-5">
						<p className="flex items-center gap-2 text-sm text-muted-foreground">
							<Spinner className="size-4" />
							读取安装状态…
						</p>
					</CardContent>
				</Card>
			) : (
				<div className="flex flex-col gap-5">
					{FAMILY_ORDER.map((family) => {
						const meta = FAMILY_META[family];
						return (
							<section key={family} className="flex flex-col gap-2.5">
								<div className="flex flex-wrap items-center gap-2">
									<h2 className="font-heading text-base font-semibold tracking-tight">
										{meta.title}
									</h2>
									{meta.badge && (
										<span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-xs text-amber-700 dark:text-amber-400">
											{meta.badge}
										</span>
									)}
								</div>
								<p className="text-xs leading-relaxed text-muted-foreground">{meta.description}</p>
								{FAMILY_BUNDLES[family].map((key) => {
									const bundle = BUNDLE_BY_KEY[key];
									const record = model.records[key];
									return (
										<BundleCard
											key={key}
											bundle={bundle}
											record={record}
											pending={model.pending[key]}
											busy={busy}
											busyBundle={model.busyBundle}
											armed={record !== null && armedId === key}
											dependencyMissing={
												bundle.dependsOn === "vad" && record !== null && model.records.vad === null
											}
											active={isActive(bundle)}
											onArm={() => setArmedId(key)}
											onDownload={() => model.download(key)}
											onImport={() => model.importLocal(key)}
											onReimport={() => model.reimport(key)}
											onExport={() => model.exportModel(key)}
											onSetActive={() => setActive(bundle)}
											onRemove={() => {
												setArmedId(null);
												model.remove(key);
											}}
										/>
									);
								})}
							</section>
						);
					})}
				</div>
			)}

			{!model.initializing && !streamingInstalled && (
				<div className="flex items-start gap-2.5 rounded-2xl border border-dashed bg-card/40 p-3.5 text-xs text-muted-foreground">
					<HardDriveIcon className="mt-0.5 size-4 shrink-0" />
					<p className="leading-relaxed">
						尚未安装任何流式模型。它是出字的前提（推荐 VoxNexus 流式约 28MB，或 FunASR 基础包约
						227MB）；VAD 与复核模型可选，未安装时自动降级为 VAD 切句或纯流式 7s 硬切。
					</p>
				</div>
			)}

			{model.notice && <p className="text-xs text-muted-foreground">{model.notice}</p>}

			{(busy === "downloading" || busy === "exporting") && (
				<Card className="border-amber-500/30 bg-card/70 shadow-sm">
					<CardHeader>
						<CardTitle className="text-base">
							{busy === "downloading" ? "下载进度" : "导出进度"}
							{model.progressBundle ? ` · ${BUNDLE_BY_KEY[model.progressBundle].name}` : ""}
						</CardTitle>
						<CardDescription>
							{busy === "downloading"
								? "分片写入 OPFS；取消、断网或关页后再次下载会从分片续传。"
								: "从 OPFS 流式写入你选择的本地目录；同名同大小文件自动跳过，可重复导出。"}
						</CardDescription>
					</CardHeader>
					<CardContent>
						{model.progress ? (
							<DownloadProgressPanel
								progress={model.progress}
								onCancel={model.cancelTransfer}
								actionLabel={busy === "downloading" ? "下载" : "导出"}
								cancelLabel={
									busy === "downloading" ? "取消下载（保留分片）" : "取消导出（删除未完成文件）"
								}
							/>
						) : (
							<p className="flex items-center gap-2 text-sm text-muted-foreground">
								<Spinner className="size-4" />
								{busy === "downloading" ? "正在解析签名地址…" : "正在等待选择目录…"}
							</p>
						)}
					</CardContent>
				</Card>
			)}

			{streamingInstalled && activeStreamingKey && activeStreamingBundle && (
				<Card className="bg-card/70 shadow-sm">
					<CardHeader>
						<CardTitle className="text-base">流式引擎校验 · {activeStreamingBundle.name}</CardTitle>
						<CardDescription>
							在 Worker 里建立模型各图（encoder / decoder 等）的 session
							并回报输入输出签名；不做推理。校验目标跟随当前流式模型。
						</CardDescription>
					</CardHeader>
					<CardContent className="flex flex-col gap-3">
						{model.engine.state === "idle" && (
							<Button
								type="button"
								variant="outline"
								className="w-fit"
								onClick={() => model.verify(activeStreamingKey)}
								disabled={busy !== null}
							>
								<RefreshCwIcon data-icon="inline-start" />
								加载校验
							</Button>
						)}
						{model.engine.state === "loading" && (
							<p className="flex items-center gap-2 text-sm text-muted-foreground">
								<Spinner className="size-4" />
								正在加载模型并建立 session（首次约需数十秒，请勿关闭页面）…
							</p>
						)}
						{model.engine.state === "error" && (
							<ErrorAlert message={model.engine.message} detail={model.engine.detail} />
						)}
						{model.engine.state === "ready" && (
							<>
								<div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
									<span className="rounded-full bg-muted px-2 py-0.5">
										numThreads = {model.engine.result.numThreads}
									</span>
									<span className="rounded-full bg-muted px-2 py-0.5">
										crossOriginIsolated = {String(model.engine.result.crossOriginIsolated)}
									</span>
								</div>
								{!model.engine.result.crossOriginIsolated && (
									<p className="rounded-xl border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
										当前页面未处于跨源隔离环境（缺少 COOP/COEP 响应头），WASM
										多线程不可用，已回退单线程，推理性能会明显下降。
									</p>
								)}
								<div className="grid gap-3">
									<SignatureTable title="Encoder" signatures={model.engine.result.encoder} />
									<SignatureTable title="Decoder" signatures={model.engine.result.decoder} />
									{model.engine.result.joiner && (
										<SignatureTable title="Joiner" signatures={model.engine.result.joiner} />
									)}
								</div>
							</>
						)}
					</CardContent>
				</Card>
			)}

			<Card className="bg-card/70 shadow-sm">
				<CardHeader>
					<CardTitle className="flex items-center gap-2 text-base">
						<WifiOffIcon className="size-4 text-muted-foreground" />
						离线可用
					</CardTitle>
					<CardDescription>
						应用脚本、Worker 与 ORT wasm 预缓存到本地；模型存 OPFS，下载完成后断网也能重新打开。
					</CardDescription>
				</CardHeader>
				<CardContent>
					<OfflineAppStatus />
				</CardContent>
			</Card>

			<Card className="bg-card/70 shadow-sm">
				<CardHeader>
					<CardTitle className="flex items-center gap-2 text-base">
						<ShieldCheckIcon className="size-4 text-muted-foreground" />
						存储配额
					</CardTitle>
					<CardDescription>
						模型占用浏览器存储配额；持久化后浏览器不会在空间紧张时自动清理。
					</CardDescription>
				</CardHeader>
				<CardContent>
					{model.quota ? (
						<div className="flex flex-col gap-3 text-sm">
							<div className="flex flex-wrap items-center justify-between gap-2">
								<span className="text-muted-foreground">已用 / 配额</span>
								<span className="font-mono text-xs">
									{formatBytes(model.quota.usage)} / {formatBytes(model.quota.quota)}
								</span>
							</div>
							<div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
								<div
									className="h-full rounded-full bg-foreground/70 transition-[width]"
									style={{ width: `${quotaPercent}%` }}
								/>
							</div>
							<div className="flex flex-wrap items-center justify-between gap-2">
								<span className="text-xs text-muted-foreground">
									{model.quota.persisted
										? "已持久化：浏览器不会在空间紧张时自动清理模型与缓存。"
										: "未持久化：空间紧张时浏览器可能清理模型；安装为桌面应用后更容易获得持久化。"}
								</span>
								{!model.quota.persisted && (
									<Button type="button" size="sm" variant="outline" onClick={model.persist}>
										申请持久化
									</Button>
								)}
							</div>
						</div>
					) : (
						<p className="flex items-center gap-2 text-sm text-muted-foreground">
							<DatabaseIcon className="size-4" />
							读取配额…
						</p>
					)}
				</CardContent>
			</Card>
		</main>
	);
}
