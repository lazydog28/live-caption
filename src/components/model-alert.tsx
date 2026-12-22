import { cn } from "cn";

import { ErrorAlert } from "@/components/error-alert";
import type { ModelError } from "@/model/errors";

/** 模型操作的错误与通知提示：模型管理与引导面板共用。 */
export function ModelAlert({
	error,
	notice,
	className,
}: {
	error: ModelError | null;
	notice: string | null;
	className?: string;
}) {
	if (!error && !notice) return null;
	return (
		<>
			{error && (
				<ErrorAlert
					className={className}
					message={error.message}
					detail={error.detail}
					code={error.code}
					missing={error.missing}
				/>
			)}
			{notice && <p className={cn("text-xs text-muted-foreground", className)}>{notice}</p>}
		</>
	);
}
