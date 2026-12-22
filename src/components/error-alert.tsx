import { cn } from "cn";
import { CircleAlertIcon } from "lucide-react";

/** 错误横幅：可读文案 + 可折叠详情（模型错误可附缺失文件清单与错误码）。 */
export function ErrorAlert({
	message,
	detail,
	code,
	missing,
	className,
}: {
	message: string;
	detail?: string;
	code?: string;
	missing?: string[];
	className?: string;
}) {
	const hasDetail = detail !== undefined || code !== undefined || (missing?.length ?? 0) > 0;
	return (
		<div
			role="alert"
			className={cn(
				"flex items-start gap-2.5 rounded-xl border border-destructive/25 bg-destructive/5 px-3 py-2.5 text-sm text-destructive",
				className,
			)}
		>
			<CircleAlertIcon className="mt-0.5 size-4 shrink-0" />
			<div className="flex min-w-0 flex-col gap-1">
				<p className="text-[13px] leading-snug font-medium">{message}</p>
				{missing && missing.length > 0 && (
					<p className="text-xs opacity-90">缺少文件：{missing.join("、")}</p>
				)}
				{hasDetail && (
					<details className="text-xs opacity-80">
						<summary className="cursor-pointer select-none">详情</summary>
						<p className="mt-1 font-mono break-all">
							{detail ?? "—"}
							{code ? `（${code}）` : ""}
						</p>
					</details>
				)}
			</div>
		</div>
	);
}
