import { cn } from "cn";
import { ChevronDownIcon } from "lucide-react";
import type { ComponentProps } from "react";

export interface NativeSelectProps extends ComponentProps<"select"> {
	wrapperClassName?: string;
}

/** 与 shadcn Input 同视觉的原生 select，保留系统级可访问性与键盘行为。 */
export function NativeSelect({ className, wrapperClassName, ...props }: NativeSelectProps) {
	return (
		<div className={cn("relative min-w-0", wrapperClassName)}>
			<select
				className={cn(
					"h-8 w-full min-w-0 appearance-none rounded-lg border border-input bg-transparent py-1 pr-7 pl-2.5 text-sm transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 dark:bg-input/30",
					className,
				)}
				{...props}
			/>
			<ChevronDownIcon
				aria-hidden="true"
				className="pointer-events-none absolute top-1/2 right-2 size-3.5 -translate-y-1/2 text-muted-foreground"
			/>
		</div>
	);
}
