import { cn } from "cn";

import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import type { ModelBusy } from "@/hooks/use-model-install";
import { formatBytes } from "@/lib/format";
import { BUNDLE_BY_KEY, type BundleKey } from "@/model/manifest";
import { progressPercent } from "@/model/progress";
import type { DownloadProgress } from "@/model/types";

export function isTransferBusy(busy: ModelBusy): busy is "downloading" | "exporting" {
	return busy === "downloading" || busy === "exporting";
}

export function DownloadProgressPanel({
	progress,
	onCancel,
	actionLabel = "下载",
	cancelLabel = "取消下载",
}: {
	progress: DownloadProgress;
	onCancel: () => void;
	actionLabel?: string;
	cancelLabel?: string;
}) {
	const percent = progressPercent(progress);
	return (
		<div className="flex flex-col gap-2">
			<div className="flex items-center justify-between gap-3 text-xs">
				<span className="truncate font-mono text-foreground/80">{progress.file}</span>
				<span className="shrink-0 text-muted-foreground">
					{progress.fileIndex + 1} / {progress.fileCount}
				</span>
			</div>
			<Progress
				value={percent}
				aria-label={`模型${actionLabel}进度`}
				className="w-full gap-0 [&_[data-slot=progress-indicator]]:bg-amber-500 [&_[data-slot=progress-track]]:h-1.5"
			/>
			<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
				<span>
					{formatBytes(progress.receivedBytes)} / {formatBytes(progress.totalBytes)} · {percent}%
				</span>
				<div className="flex items-center gap-3">
					<span>{formatBytes(progress.bytesPerSecond)}/s</span>
					<Button type="button" variant="outline" size="xs" onClick={onCancel}>
						{cancelLabel}
					</Button>
				</div>
			</div>
		</div>
	);
}

export interface TransferProgressCardProps {
	busy: ModelBusy;
	progress: DownloadProgress | null;
	progressBundle: BundleKey | null;
	onCancel: () => void;
	/** 可选「查看」入口（如引导面板打开模型管理）。 */
	onView?: () => void;
	className?: string;
}

/** 下载 / 导出进行中的统一进度卡片：模型管理与引导面板共用。 */
export function TransferProgressCard({
	busy,
	progress,
	progressBundle,
	onCancel,
	onView,
	className,
}: TransferProgressCardProps) {
	if (!isTransferBusy(busy)) return null;
	const downloading = busy === "downloading";
	const bundleName = progressBundle ? BUNDLE_BY_KEY[progressBundle].name : "";
	return (
		<div className={cn("rounded-xl border border-amber-500/25 bg-amber-500/5 p-3", className)}>
			<div className="mb-2 flex items-center justify-between gap-2 text-xs font-medium">
				<span>
					{downloading ? "下载中" : "导出中"}
					{bundleName ? ` · ${bundleName}` : ""}
				</span>
				{onView && (
					<Button type="button" size="xs" variant="outline" onClick={onView}>
						查看
					</Button>
				)}
			</div>
			{progress ? (
				<DownloadProgressPanel
					progress={progress}
					onCancel={onCancel}
					actionLabel={downloading ? "下载" : "导出"}
					cancelLabel={downloading ? "取消下载" : "取消导出"}
				/>
			) : (
				<p className="flex items-center gap-2 text-xs text-muted-foreground">
					<Spinner className="size-3.5" />
					{downloading ? "正在解析下载地址…" : "正在选择导出目录…"}
				</p>
			)}
		</div>
	);
}
