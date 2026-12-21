import { CircleAlertIcon } from "lucide-react";

/** 错误横幅：可读文案 + 可折叠详情（模型错误可附缺失文件清单与错误码）。 */
export function ErrorAlert({
	message,
	detail,
	code,
	missing,
}: {
	message: string;
	detail?: string;
	code?: string;
	missing?: string[];
}) {
	const hasDetail = detail !== undefined || code !== undefined || (missing?.length ?? 0) > 0;
	return (
		<div
			role="alert"
			className="flex items-start gap-2.5 rounded-xl border border-destructive/30 bg-destructive/10 px-3.5 py-3 text-sm text-destructive"
		>
			<CircleAlertIcon className="mt-0.5 size-4 shrink-0" />
			<div className="flex min-w-0 flex-col gap-1">
				<p className="font-medium">{message}</p>
				{missing && missing.length > 0 && (
					<p className="text-xs opacity-90">缺少文件：{missing.join("、")}</p>
				)}
				{hasDetail && (
					<details className="text-xs opacity-80">
						<summary className="cursor-pointer select-none">查看详情</summary>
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
