import { AudioLinesIcon, DownloadIcon, Trash2Icon } from "lucide-react";

import { Button, buttonVariants } from "@/components/ui/button";
import {
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyMedia,
	EmptyTitle,
} from "@/components/ui/empty";
import { formatBytes, formatDuration } from "@/lib/format";

export interface WavRecording {
	url: string;
	fileName: string;
	durationMs: number;
	bytes: number;
	capped: boolean;
}

export function WavPlayer({
	recording,
	onClear,
}: {
	recording: WavRecording | null;
	onClear: () => void;
}) {
	if (!recording) {
		return (
			<Empty className="border">
				<EmptyHeader>
					<EmptyMedia variant="icon">
						<AudioLinesIcon />
					</EmptyMedia>
					<EmptyTitle>暂无录音</EmptyTitle>
					<EmptyDescription>停止录音后可在这里试听并下载 WAV。</EmptyDescription>
				</EmptyHeader>
			</Empty>
		);
	}
	return (
		<div className="flex flex-col gap-3">
			{/* oxlint-disable-next-line jsx-a11y/media-has-caption -- 用户录音回放没有字幕轨 */}
			<audio controls src={recording.url} className="w-full" />
			<div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
				<span>时长 {formatDuration(recording.durationMs / 1000, "秒")}</span>
				<span>·</span>
				<span>{formatBytes(recording.bytes)}</span>
				{recording.capped && (
					<span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-600 dark:text-amber-400">
						已截断至前 10 分钟
					</span>
				)}
			</div>
			<div className="flex flex-wrap items-center gap-2">
				<a
					href={recording.url}
					download={recording.fileName}
					className={buttonVariants({ variant: "outline", size: "sm" })}
				>
					<DownloadIcon data-icon="inline-start" />
					下载 WAV
				</a>
				<Button type="button" variant="ghost" size="sm" onClick={onClear}>
					<Trash2Icon data-icon="inline-start" />
					清除
				</Button>
			</div>
		</div>
	);
}
