import { RefreshCwIcon, WifiOffIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useOfflineStatus, type OfflineStatus } from "@/offline/offline-status";

const STATUS_TEXT: Record<OfflineStatus, string> = {
	ready: "应用资源已缓存，断网也能重新打开。",
	registering: "正在缓存离线应用资源（页面脚本、Worker 与 ORT wasm）…",
	error: "离线缓存注册失败；请刷新页面重试。",
	unsupported: "当前环境未启用离线缓存（生产构建且浏览器支持 Service Worker 时生效）。",
};

const STATUS_TONE: Record<OfflineStatus, string> = {
	ready: "text-emerald-600 dark:text-emerald-400",
	registering: "text-muted-foreground",
	error: "text-destructive",
	unsupported: "text-muted-foreground",
};

export function OfflineAppStatus() {
	const offline = useOfflineStatus();

	return (
		<div className="flex flex-col gap-2 text-sm">
			<div className="flex items-start gap-2.5">
				{offline.status === "registering" ? (
					<Spinner className="mt-0.5 size-4 shrink-0" />
				) : (
					<WifiOffIcon className={`mt-0.5 size-4 shrink-0 ${STATUS_TONE[offline.status]}`} />
				)}
				<div className="flex flex-col gap-1">
					<span className={STATUS_TONE[offline.status]}>{STATUS_TEXT[offline.status]}</span>
					<span className="text-xs leading-relaxed text-muted-foreground">
						预缓存只包含应用壳；模型文件保存在 OPFS，需另行下载或导入。
					</span>
				</div>
			</div>
			{offline.needRefresh && (
				<div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
					<span>有新版本可用，刷新后切换到最新缓存。</span>
					<div className="flex items-center gap-1.5">
						<Button type="button" size="sm" onClick={() => void offline.updateServiceWorker()}>
							<RefreshCwIcon data-icon="inline-start" />
							刷新更新
						</Button>
						<Button type="button" size="sm" variant="ghost" onClick={offline.dismissRefresh}>
							稍后
						</Button>
					</div>
				</div>
			)}
		</div>
	);
}
