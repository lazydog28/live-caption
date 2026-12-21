import { Button } from "@/components/ui/button";
import { formatBytes } from "@/lib/format";
import type { DownloadProgress } from "@/model/types";

export function DownloadProgressPanel({
	progress,
	onCancel,
	actionLabel = "下载",
	cancelLabel = "取消下载（保留分片）",
}: {
	progress: DownloadProgress;
	onCancel: () => void;
	actionLabel?: string;
	cancelLabel?: string;
}) {
	const percent = Math.min(
		100,
		Math.round((progress.receivedBytes / Math.max(1, progress.totalBytes)) * 100),
	);
	return (
		<div className="flex flex-col gap-2.5">
			<div className="flex items-center justify-between gap-3 text-sm">
				<span className="truncate font-mono text-xs">{progress.file}</span>
				<span className="shrink-0 text-xs text-muted-foreground">
					第 {progress.fileIndex + 1} / {progress.fileCount} 个文件
				</span>
			</div>
			<progress
				max={100}
				value={percent}
				aria-label={`模型${actionLabel}进度`}
				className="h-2 w-full overflow-hidden rounded-full bg-muted accent-amber-500 [&::-moz-progress-bar]:rounded-full [&::-moz-progress-bar]:bg-amber-500 [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-amber-500"
			/>
			<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
				<span>
					{formatBytes(progress.receivedBytes)} / {formatBytes(progress.totalBytes)}（{percent}%）
				</span>
				<span>{formatBytes(progress.bytesPerSecond)}/s</span>
			</div>
			<div>
				<Button type="button" variant="outline" size="sm" onClick={onCancel}>
					{cancelLabel}
				</Button>
			</div>
		</div>
	);
}
