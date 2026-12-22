import { CheckIcon, CopyIcon, DownloadIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { TOUR_ANCHORS } from "@/app/guided-tour/steps";
import { toSrt, toTxt, toVtt } from "@/caption/export";
import { visibleLines } from "@/caption/lines";
import type { CaptionLine } from "@/caption/types";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { downloadText, formatTimestampName } from "@/lib/download";

export interface CaptionExportBarProps {
	lines: CaptionLine[];
	/** 会话开始的墙钟时间（恢复草稿用草稿 savedAt）；null 时回退当前时间。 */
	sessionStartedAt: number | null;
	onExported?: () => void;
}

/** 字幕导出栏：导出 SRT / VTT / TXT + 复制全文；文件名用会话开始时间戳。 */
export function CaptionExportBar({ lines, sessionStartedAt, onExported }: CaptionExportBarProps) {
	const [copied, setCopied] = useState(false);
	const timerRef = useRef<number | undefined>(undefined);
	const visible = useMemo(() => visibleLines(lines), [lines]);

	useEffect(() => () => window.clearTimeout(timerRef.current), []);

	const download = (extension: "srt" | "vtt" | "txt") => {
		const text =
			extension === "srt" ? toSrt(lines) : extension === "vtt" ? toVtt(lines) : toTxt(lines);
		downloadText(`字幕-${formatTimestampName(sessionStartedAt ?? Date.now())}.${extension}`, text);
		onExported?.();
	};

	const copyAll = () => {
		const text = toTxt(lines);
		const clipboard = navigator.clipboard;
		if (!clipboard) return;
		void clipboard
			.writeText(text)
			.then(() => {
				setCopied(true);
				window.clearTimeout(timerRef.current);
				timerRef.current = window.setTimeout(() => setCopied(false), 1600);
				onExported?.();
			})
			.catch(() => undefined);
	};

	const disabled = visible.length === 0;

	return (
		<div data-tour={TOUR_ANCHORS.exportBar} className="flex flex-wrap items-center gap-2">
			<DropdownMenu>
				<DropdownMenuTrigger
					render={<Button type="button" size="sm" variant="outline" disabled={disabled} />}
				>
					<DownloadIcon data-icon="inline-start" />
					导出
				</DropdownMenuTrigger>
				<DropdownMenuContent align="start" className="w-28">
					<DropdownMenuItem onClick={() => download("srt")}>SRT</DropdownMenuItem>
					<DropdownMenuItem onClick={() => download("vtt")}>VTT</DropdownMenuItem>
					<DropdownMenuItem onClick={() => download("txt")}>TXT</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>
			<Button type="button" size="sm" variant="outline" disabled={disabled} onClick={copyAll}>
				{copied ? <CheckIcon data-icon="inline-start" /> : <CopyIcon data-icon="inline-start" />}
				{copied ? "已复制" : "复制全文"}
			</Button>
			<span className="ml-1 text-xs text-muted-foreground">{visible.length} 行</span>
		</div>
	);
}
