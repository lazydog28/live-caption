import { cn } from "cn";
import type { ComponentProps } from "react";

import { Badge } from "@/components/ui/badge";

export type Tone = "neutral" | "success" | "warning" | "danger";

const TONE_CLASS: Record<Tone, string> = {
	neutral: "border-border bg-muted/50 text-muted-foreground",
	success: "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
	warning: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400",
	danger: "border-destructive/25 bg-destructive/10 text-destructive",
};

export function ToneBadge({
	tone = "neutral",
	className,
	...props
}: ComponentProps<typeof Badge> & { tone?: Tone }) {
	return (
		<Badge
			variant="outline"
			className={cn("font-medium", TONE_CLASS[tone], className)}
			{...props}
		/>
	);
}
