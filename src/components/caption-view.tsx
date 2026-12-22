import { CaptionsIcon } from "lucide-react";
import { memo, useLayoutEffect, useMemo, useRef } from "react";

import { TOUR_ANCHORS } from "@/app/guided-tour/steps";
import type { StreamingSnapshot } from "@/caption/model";
import type { CaptionLine } from "@/caption/types";

export interface CaptionViewProps {
	lines: CaptionLine[];
	streaming: StreamingSnapshot;
}

/** 距底小于该阈值视为跟随实时边缘；用户上滚读历史时不强行拉回。 */
const STICKY_THRESHOLD_PX = 80;

const CaptionRow = memo(function CaptionRow({ line }: { line: CaptionLine }) {
	return (
		<li
			data-state={line.state}
			aria-live={line.state === "finalized" ? "off" : undefined}
			className={
				line.state === "finalized"
					? "line-clamp-2 animate-in text-[0.95rem] leading-relaxed text-foreground/90 duration-700 fade-in"
					: "line-clamp-2 text-sm leading-relaxed text-muted-foreground"
			}
		>
			{line.text}
			{line.unverified && (
				<span className="ml-1.5 rounded bg-amber-500/15 px-1 py-0.5 align-middle text-[10px] font-normal text-amber-600 dark:text-amber-400">
					未复核
				</span>
			)}
		</li>
	);
});

/**
 * 三态字幕视图：全高滚动列表 + 当前流式大字（琥珀高亮）。
 * sticky-bottom：距底 <80px 时任何变化滚到底；上滚后停止跟随，回底恢复。
 */
export function CaptionView({ lines, streaming }: CaptionViewProps) {
	const scrollRef = useRef<HTMLDivElement>(null);
	const stickyRef = useRef(true);
	const committed = useMemo(() => lines.filter((line) => line.state !== "streaming"), [lines]);
	const empty = committed.length === 0 && streaming.text === "";

	useLayoutEffect(() => {
		const element = scrollRef.current;
		if (!element || !stickyRef.current) return;
		element.scrollTop = element.scrollHeight;
	}, [lines, streaming]);

	const handleScroll = () => {
		const element = scrollRef.current;
		if (!element) return;
		stickyRef.current =
			element.scrollHeight - element.scrollTop - element.clientHeight < STICKY_THRESHOLD_PX;
	};

	return (
		<div
			ref={scrollRef}
			data-tour={TOUR_ANCHORS.captionView}
			onScroll={handleScroll}
			role="log"
			aria-live="polite"
			aria-relevant="additions"
			className="@container relative flex min-h-0 flex-1 flex-col overflow-y-auto rounded-2xl border bg-card/60 p-4 shadow-sm ring-1 ring-foreground/5 sm:p-6"
		>
			{empty ? (
				<div className="flex flex-1 flex-col items-center justify-center gap-3 py-10 text-center">
					<div className="flex size-11 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
						<CaptionsIcon className="size-5" />
					</div>
					<div className="space-y-1">
						<p className="text-sm font-medium">准备就绪，等待开始</p>
						<p className="max-w-xs text-xs leading-relaxed text-muted-foreground">
							选择声音来源后点击「开始字幕」。说话或播放时这里会实时滚动显示字幕，
							句末停顿后自动补全标点与数字。
						</p>
					</div>
				</div>
			) : (
				<ol className="flex flex-col gap-2">
					{committed.map((line) => (
						<CaptionRow key={line.id} line={line} />
					))}
				</ol>
			)}
			{streaming.text !== "" && (
				<p className="mt-3 [font-size:clamp(1.5rem,5cqi,2.5rem)] leading-snug font-medium tracking-tight text-balance text-amber-600 dark:text-amber-400">
					{streaming.text}
				</p>
			)}
		</div>
	);
}
