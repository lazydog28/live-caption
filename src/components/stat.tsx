import { cn } from "cn";

/** 统计卡片：标签 + 等宽数值；warning 用于越线提示。 */
export function Stat({
	label,
	value,
	warning,
}: {
	label: string;
	value: string;
	warning?: boolean;
}) {
	return (
		<div className="rounded-xl border bg-muted/30 px-3 py-2.5">
			<div className="text-[11px] tracking-wide text-muted-foreground">{label}</div>
			<div className={cn("mt-0.5 font-mono text-sm font-medium", warning && "text-amber-500")}>
				{value}
			</div>
		</div>
	);
}
