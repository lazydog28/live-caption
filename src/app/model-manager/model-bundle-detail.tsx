import {
	CheckIcon,
	DownloadIcon,
	FolderDownIcon,
	FolderOpenIcon,
	RefreshCwIcon,
	Trash2Icon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { BUNDLE_HINT } from "@/components/bundle-meta";
import { ErrorAlert } from "@/components/error-alert";
import { SignatureTable } from "@/components/signature-table";
import { ToneBadge } from "@/components/tone-badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useEngineProbe } from "@/hooks/use-engine-probe";
import { useModelSelection } from "@/hooks/use-model-selection";
import { formatBytes } from "@/lib/format";
import { ROLE_LABEL } from "@/model/catalog";
import { totalBytes, type BundleKey } from "@/model/manifest";

import { BundleActionIcon } from "./bundle-action-icon";
import { useModelCatalog, useModelInstallState } from "./model-manager-context";
import { useBundleState } from "./use-bundle-state";

const SOURCE_LABEL = {
	modelscope: "ModelScope 下载",
	local: "本地目录",
} as const;

export interface ModelBundleDetailProps {
	bundleKey: BundleKey;
	sessionActive: boolean;
	onOpenBundle: (key: BundleKey) => void;
	onRemoved: () => void;
}

export function ModelBundleDetail({
	bundleKey,
	sessionActive,
	onOpenBundle,
	onRemoved,
}: ModelBundleDetailProps) {
	const model = useModelInstallState();
	const { records, resolved } = useModelCatalog();
	const { setStreaming, setRefine } = useModelSelection();
	const { bundle, record, pending, active, busy, busyHere, dependencyMissing, setActive } =
		useBundleState(bundleKey);
	const { probe, verify, reset: resetProbe } = useEngineProbe(records);
	const [armed, setArmed] = useState(false);
	const probing = probe.state === "loading";
	const actionBusy = busy || probing;
	const canVerify = bundle.role === "streaming" && active && record !== null;

	// 模型记录版本变化（重新下载 / 重新选择目录）后旧校验结果失效。
	useEffect(() => {
		resetProbe();
	}, [record?.installedAt, resetProbe]);

	const handleSetActive = (): void => {
		if (sessionActive) return;
		setActive();
	};

	const confirmRemove = (): void => {
		if (sessionActive) return;
		model.remove(bundleKey, () => {
			if (bundle.role === "streaming" && resolved.streaming === bundleKey) setStreaming(null);
			if (bundle.role === "refine" && resolved.refine === bundleKey) setRefine(null);
		});
		setArmed(false);
		onRemoved();
	};

	return (
		<div className="flex flex-col gap-4">
			<div className="flex flex-col gap-2">
				<div className="flex flex-wrap items-center gap-1.5">
					<ToneBadge>{ROLE_LABEL[bundle.role]}</ToneBadge>
					<ToneBadge>{formatBytes(totalBytes(bundle))}</ToneBadge>
					{record && <ToneBadge tone="success">已安装</ToneBadge>}
					{active && <ToneBadge tone="warning">当前使用</ToneBadge>}
					{bundle.gated && <ToneBadge>需令牌</ToneBadge>}
				</div>
				<p className="text-sm leading-relaxed text-muted-foreground">
					{BUNDLE_HINT[bundle.key]}
					{bundle.dependsOn ? " 下载时自动附带 VAD。" : ""}
				</p>
				{bundle.license && (
					<p className="text-xs leading-relaxed text-muted-foreground">
						许可：{bundle.license.name}（{bundle.license.note}）
						<a
							href={bundle.license.url}
							target="_blank"
							rel="noreferrer"
							className="ml-1 text-foreground underline underline-offset-2 hover:text-primary"
						>
							了解 / 商用注册
						</a>
					</p>
				)}
			</div>

			{dependencyMissing && bundle.dependsOn && (
				<div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
					<span>复核需要 VAD 包才能生效。</span>
					<Button
						type="button"
						size="xs"
						variant="outline"
						onClick={() => onOpenBundle(bundle.dependsOn ?? "vad")}
					>
						查看 VAD 包
					</Button>
				</div>
			)}

			{record ? (
				<>
					<div className="flex flex-col gap-1.5 rounded-xl border bg-muted/20 p-3">
						<div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
							<ToneBadge>{SOURCE_LABEL[record.source]}</ToneBadge>
							<span>
								{formatBytes(record.totalBytes)} · 安装于{" "}
								{new Date(record.installedAt).toLocaleString("zh-CN")}
							</span>
						</div>
						{record.source === "local" && (
							<p className="text-xs text-muted-foreground">
								目录：{record.dirName ?? "未知"} · 读取时需浏览器授权
							</p>
						)}
					</div>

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
									onClick={handleSetActive}
									disabled={actionBusy || sessionActive}
								>
									<CheckIcon data-icon="inline-start" />
									设为当前
								</Button>
							))}
						{record.source === "modelscope" ? (
							<>
								<Button
									type="button"
									variant="outline"
									size="sm"
									onClick={() => model.importLocal(bundleKey)}
									disabled={actionBusy}
								>
									<BundleActionIcon
										busy={busyHere && model.busy === "importing"}
										icon={FolderOpenIcon}
									/>
									改为本地目录
								</Button>
								<Button
									type="button"
									variant="outline"
									size="sm"
									onClick={() => model.exportModel(bundleKey)}
									disabled={actionBusy}
								>
									<BundleActionIcon
										busy={busyHere && model.busy === "exporting"}
										icon={FolderDownIcon}
									/>
									导出到本地目录
								</Button>
							</>
						) : (
							<Button
								type="button"
								variant="outline"
								size="sm"
								onClick={() => model.reimport(bundleKey)}
								disabled={actionBusy}
							>
								<BundleActionIcon
									busy={busyHere && model.busy === "importing"}
									icon={FolderOpenIcon}
								/>
								重新选择目录
							</Button>
						)}
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={() => model.download(bundleKey)}
							disabled={actionBusy}
						>
							<BundleActionIcon
								busy={busyHere && model.busy === "downloading"}
								icon={DownloadIcon}
							/>
							重新下载
						</Button>
						<Button
							type="button"
							variant="destructive"
							size="sm"
							onClick={() => setArmed(true)}
							disabled={actionBusy || sessionActive}
						>
							<Trash2Icon data-icon="inline-start" />
							删除
						</Button>
					</div>

					{armed && (
						<div className="flex flex-col gap-2 rounded-xl border border-destructive/25 bg-destructive/5 p-3">
							<p className="text-xs text-destructive">
								{record.source === "modelscope"
									? "删除 OPFS 中的模型文件与安装记录？"
									: "移除本地目录引用？本地文件不受影响。"}
							</p>
							<div className="flex items-center gap-2">
								<Button
									type="button"
									variant="destructive"
									size="sm"
									onClick={confirmRemove}
									disabled={actionBusy || sessionActive}
								>
									确认删除
								</Button>
								<Button type="button" variant="outline" size="sm" onClick={() => setArmed(false)}>
									取消
								</Button>
							</div>
						</div>
					)}

					<details className="rounded-xl border bg-muted/20 p-3 text-xs">
						<summary className="cursor-pointer text-muted-foreground select-none">
							文件清单（{record.files.length}）
						</summary>
						<ul className="mt-2 flex flex-col gap-1 font-mono">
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

					{canVerify && (
						<section className="flex flex-col gap-2.5 rounded-xl border bg-muted/20 p-3">
							<div className="flex items-center justify-between gap-2">
								<span className="text-xs font-medium">引擎校验</span>
								<Button
									type="button"
									variant="outline"
									size="xs"
									onClick={() => verify(bundleKey)}
									disabled={busy || probing}
								>
									{probing ? <Spinner className="size-3" /> : <RefreshCwIcon className="size-3" />}
									{probe.state === "idle" ? "开始校验" : "重新校验"}
								</Button>
							</div>
							{probe.state === "idle" && (
								<p className="text-[11px] text-muted-foreground">
									建立会话并读取输入输出签名，不执行推理。
								</p>
							)}
							{probe.state === "loading" && (
								<p className="flex items-center gap-2 text-xs text-muted-foreground">
									<Spinner className="size-3.5" />
									正在加载模型…
								</p>
							)}
							{probe.state === "error" && (
								<ErrorAlert message={probe.message} detail={probe.detail} />
							)}
							{probe.state === "ready" && (
								<div className="flex flex-col gap-2">
									<div className="flex flex-wrap items-center gap-1.5">
										<ToneBadge>{probe.result.numThreads} 线程</ToneBadge>
										<ToneBadge tone={probe.result.crossOriginIsolated ? "success" : "warning"}>
											{probe.result.crossOriginIsolated ? "跨源隔离" : "单线程模式"}
										</ToneBadge>
									</div>
									{!probe.result.crossOriginIsolated && (
										<p className="text-xs text-amber-700 dark:text-amber-400">
											缺少 COOP/COEP 响应头，多线程不可用。
										</p>
									)}
									<details className="text-xs">
										<summary className="cursor-pointer text-muted-foreground select-none">
											会话签名
										</summary>
										<div className="mt-2 grid gap-2">
											<SignatureTable title="Encoder" signatures={probe.result.encoder} />
											<SignatureTable title="Decoder" signatures={probe.result.decoder} />
											{probe.result.joiner && (
												<SignatureTable title="Joiner" signatures={probe.result.joiner} />
											)}
										</div>
									</details>
								</div>
							)}
						</section>
					)}
				</>
			) : (
				<div className="flex flex-col gap-3">
					{bundle.gated && (
						<p className="rounded-xl border bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
							该仓库需要 ModelScope 读取令牌；请在模型列表顶部填写，或改用本地目录导入。
						</p>
					)}
					{pending && (
						<p className="text-xs text-muted-foreground">
							已下载 {formatBytes(pending.receivedBytes)} / {formatBytes(pending.totalBytes)}
							，点击下载可续传。
						</p>
					)}
					<div className="flex flex-wrap items-center gap-2">
						<Button type="button" onClick={() => model.download(bundleKey)} disabled={busy}>
							<BundleActionIcon
								busy={busyHere && model.busy === "downloading"}
								icon={DownloadIcon}
							/>
							从 ModelScope 下载（{formatBytes(totalBytes(bundle))}）
						</Button>
						<Button
							type="button"
							variant="outline"
							onClick={() => model.importLocal(bundleKey)}
							disabled={busy}
						>
							<BundleActionIcon
								busy={busyHere && model.busy === "importing"}
								icon={FolderOpenIcon}
							/>
							从本地目录导入
						</Button>
					</div>
				</div>
			)}
		</div>
	);
}
