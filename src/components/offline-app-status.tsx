import { cn } from "cn";
import { WifiOffIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useOfflineStatus, type OfflineStatus } from "@/offline/offline-status";

const STATUS_TEXT: Record<OfflineStatus, string> = {
	ready: "离线可用",
	registering: "正在缓存离线资源…",
	error: "离线缓存失败",
	unsupported: "离线缓存不可用",
};

const STATUS_DETAIL: Record<OfflineStatus, string> = {
	ready: "应用壳已缓存，模型存放于本地",
	registering: "页面脚本、Worker 与 ORT wasm",
	error: "请刷新页面重试",
	unsupported: "生产构建下启用",
};

const STATUS_TONE: Record<OfflineStatus, string> = {
	ready: "text-emerald-600 dark:text-emerald-400",
	registering: "text-muted-foreground",
	error: "text-destructive",
	unsupported: "text-muted-foreground",
};

export function OfflineAppStatus({
	compact = false,
	className,
}: {
	compact?: boolean;
	className?: string;
}) {
	const offline = useOfflineStatus();

	return (
		<div className={cn("flex flex-col gap-2", className)}>
			<div className="flex items-center gap-2" title={STATUS_DETAIL[offline.status]}>
				{offline.status === "registering" ? (
					<Spinner className="size-3.5" />
				) : (
					<WifiOffIcon className={cn("size-3.5 shrink-0", STATUS_TONE[offline.status])} />
				)}
				<span className={cn("text-xs font-medium", STATUS_TONE[offline.status])}>
					{STATUS_TEXT[offline.status]}
				</span>
				{!compact && (
					<span className="truncate text-xs text-muted-foreground">
						· {STATUS_DETAIL[offline.status]}
					</span>
				)}
			</div>
			{offline.needRefresh && (
				<div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-2.5 py-1.5 text-xs text-amber-700 dark:text-amber-400">
					<span>发现新版本</span>
					<div className="flex items-center gap-1">
						<Button type="button" size="xs" onClick={() => void offline.updateServiceWorker()}>
							更新
						</Button>
						<Button type="button" size="xs" variant="ghost" onClick={offline.dismissRefresh}>
							稍后
						</Button>
					</div>
				</div>
			)}
		</div>
	);
}
