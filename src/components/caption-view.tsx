import { CaptionsIcon } from "lucide-react";
import { memo, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";

import { TOUR_ANCHORS } from "@/app/guided-tour/steps";
import { visibleLines } from "@/caption/lines";
import type { StreamingSnapshot } from "@/caption/model";
import type { CaptionLine } from "@/caption/types";
import { ToneBadge } from "@/components/tone-badge";
import {
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyMedia,
	EmptyTitle,
} from "@/components/ui/empty";
import type { CaptionFontSize } from "@/storage/settings";

export interface CaptionViewProps {
	lines: CaptionLine[];
	streaming: StreamingSnapshot;
	fontSize: CaptionFontSize;
	rowsPerItem: number;
	autoFollow: boolean;
	action?: ReactNode;
	announce?: boolean;
}

/** 距底小于该阈值视为跟随实时边缘；用户上滚读历史时不强行拉回。 */
const STICKY_THRESHOLD_PX = 80;

interface RowSizeClasses {
	finalized: string;
	committed: string;
}

/** 显式类名映射，避免动态拼接 Tailwind 类被 purge。 */
const ROW_SIZE_CLASSES: Readonly<Record<CaptionFontSize, RowSizeClasses>> = {
	small: { finalized: "text-sm", committed: "text-xs" },
	standard: { finalized: "text-base", committed: "text-sm" },
	large: { finalized: "text-lg", committed: "text-base" },
	xlarge: { finalized: "text-xl", committed: "text-lg" },
};

const STREAMING_SIZE_CLASSES: Readonly<Record<CaptionFontSize, string>> = {
	small: "text-[clamp(1.25rem,4cqi,2rem)]",
	standard: "text-[clamp(1.5rem,5cqi,2.6rem)]",
	large: "text-[clamp(1.75rem,5.5cqi,3.1rem)]",
	xlarge: "text-[clamp(2rem,6cqi,3.6rem)]",
};

function lineClampClass(rowsPerItem: number): string {
	if (rowsPerItem === 1) return "line-clamp-1";
	if (rowsPerItem === 3) return "line-clamp-3";
	return "line-clamp-2";
}

const CaptionRow = memo(function CaptionRow({
	line,
	fontSize,
	rowsPerItem,
}: {
	line: CaptionLine;
	fontSize: CaptionFontSize;
	rowsPerItem: number;
}) {
	const size = ROW_SIZE_CLASSES[fontSize];
	const clamp = lineClampClass(rowsPerItem);
	return (
		<li
			data-state={line.state}
			aria-live={line.state === "finalized" ? "off" : undefined}
			className={
				line.state === "finalized"
					? `${clamp} animate-in text-balance text-foreground/90 duration-500 fade-in ${size.finalized} leading-relaxed`
					: `${clamp} leading-relaxed text-muted-foreground ${size.committed}`
			}
		>
			{line.text}
			{line.unverified && (
				<ToneBadge tone="warning" className="ml-1.5 h-4 px-1 align-middle text-[10px]">
					未复核
				</ToneBadge>
			)}
		</li>
	);
});

/**
 * 三态字幕视图：全高滚动列表 + 当前流式大字（琥珀高亮）。
 * sticky-bottom：距底 <80px 时任何变化滚到底；上滚后停止跟随，回底恢复。
 */
export function CaptionView({
	lines,
	streaming,
	fontSize,
	rowsPerItem,
	autoFollow,
	action,
	announce = true,
}: CaptionViewProps) {
	const scrollRef = useRef<HTMLDivElement>(null);
	const stickyRef = useRef(true);
	const committed = useMemo(() => visibleLines(lines), [lines]);
	const empty = committed.length === 0 && streaming.text === "";

	useLayoutEffect(() => {
		const element = scrollRef.current;
		if (!element || !autoFollow || !stickyRef.current) return;
		element.scrollTop = element.scrollHeight;
	}, [lines, streaming, autoFollow]);

	const handleScroll = () => {
		const element = scrollRef.current;
		if (!element) return;
		stickyRef.current =
			element.scrollHeight - element.scrollTop - element.clientHeight < STICKY_THRESHOLD_PX;
	};

	return (
		<div
			data-tour={TOUR_ANCHORS.captionView}
			className="@container relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border bg-card/60 shadow-sm ring-1 ring-foreground/5 backdrop-blur"
		>
			{action && (
				<div className="flex shrink-0 justify-end px-4 pt-3 sm:px-6 sm:pt-4">{action}</div>
			)}
			<div
				ref={scrollRef}
				onScroll={handleScroll}
				role="log"
				aria-live={announce ? "polite" : "off"}
				aria-relevant="additions"
				className="relative flex min-h-0 flex-1 flex-col overflow-y-auto p-5 sm:p-7"
			>
				{empty ? (
					<Empty className="flex-1 border-0 p-0">
						<EmptyHeader>
							<EmptyMedia
								variant="icon"
								className="size-12 rounded-2xl bg-amber-500/10 text-amber-600 dark:text-amber-400"
							>
								<CaptionsIcon className="size-6" />
							</EmptyMedia>
							<EmptyTitle className="text-base font-semibold">准备就绪</EmptyTitle>
							<EmptyDescription className="text-sm">
								选择声音来源，点击「开始字幕」。
							</EmptyDescription>
						</EmptyHeader>
					</Empty>
				) : (
					<ol className="flex flex-col gap-2.5">
						{committed.map((line) => (
							<CaptionRow key={line.id} line={line} fontSize={fontSize} rowsPerItem={rowsPerItem} />
						))}
					</ol>
				)}
				{streaming.text !== "" && (
					<p
						className={`mt-4 leading-snug font-medium tracking-tight text-balance text-amber-600 dark:text-amber-400 ${STREAMING_SIZE_CLASSES[fontSize]}`}
					>
						{streaming.text}
					</p>
				)}
			</div>
		</div>
	);
}
