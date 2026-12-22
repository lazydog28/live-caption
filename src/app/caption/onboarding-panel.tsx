import {
	AudioLinesIcon,
	DownloadIcon,
	FolderOpenIcon,
	ShieldCheckIcon,
	WifiOffIcon,
} from "lucide-react";
import { useEffect } from "react";

import { useGuidedTour } from "@/app/guided-tour/guided-tour-provider";
import { TOUR_ANCHORS } from "@/app/guided-tour/steps";
import {
	useModelCatalog,
	useModelDialog,
	useModelInstallState,
} from "@/app/model-manager/model-manager-context";
import { TransferProgressCard } from "@/components/download-progress";
import { ModelAlert } from "@/components/model-alert";
import { OfflineAppStatus } from "@/components/offline-app-status";
import { Button } from "@/components/ui/button";
import { useGuidedTourState } from "@/hooks/use-guided-tour";
import { formatBytes } from "@/lib/format";
import { FAMILY_META, RECOMMENDED_TOTAL_BYTES } from "@/model/catalog";

/** 首次进入引导：一键安装推荐三件套（VoxNexus 流式 + 非流式复核 + VAD）；不自动触发。 */
export function OnboardingPanel() {
	const model = useModelInstallState();
	const { initializing } = useModelCatalog();
	const { openManager } = useModelDialog();
	const { installSeen } = useGuidedTourState();
	const { startTour } = useGuidedTour();
	const recommendedSize = formatBytes(RECOMMENDED_TOTAL_BYTES);

	// 首次进入且安装记录就绪后自动展示安装引导；关闭后 installSeen 置位不再重开（帮助按钮可直接重看）。
	useEffect(() => {
		if (initializing || installSeen) return;
		startTour("install");
	}, [initializing, installSeen, startTour]);

	return (
		<div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto py-2">
			<div
				data-tour={TOUR_ANCHORS.onboardingPanel}
				className="flex w-full max-w-lg flex-col items-center gap-5 rounded-2xl border bg-card/60 p-6 text-center shadow-sm backdrop-blur sm:p-8"
			>
				<div className="flex size-12 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-600 ring-1 ring-amber-500/25 dark:text-amber-400">
					<AudioLinesIcon className="size-6" />
				</div>
				<div className="flex flex-col gap-1.5">
					<h2 className="font-heading text-lg font-semibold tracking-tight">先安装语音模型</h2>
					<p className="text-sm leading-relaxed text-muted-foreground">
						模型只保存在本机浏览器，音频不会上传。
					</p>
					<p className="text-xs text-muted-foreground">
						{`推荐 ${FAMILY_META.voxnexus.title}：流式 + 非流式复核 + VAD，共 ${recommendedSize}。`}
					</p>
				</div>
				<Button
					type="button"
					size="lg"
					data-tour={TOUR_ANCHORS.onboardingInstall}
					className="bg-amber-500 px-4 text-zinc-950 shadow-sm hover:bg-amber-400 dark:bg-amber-400 dark:hover:bg-amber-300"
					disabled={model.busy !== null}
					onClick={model.installRecommended}
				>
					<DownloadIcon data-icon="inline-start" />
					{model.installingRecommended
						? "正在安装推荐模型…"
						: `一键安装推荐模型（${recommendedSize}）`}
				</Button>
				<Button
					type="button"
					variant="ghost"
					size="sm"
					onClick={openManager}
					disabled={model.busy !== null}
				>
					<FolderOpenIcon data-icon="inline-start" />
					本地目录导入 / 更多模型
				</Button>
				<div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
					<span className="flex items-center gap-1">
						<ShieldCheckIcon className="size-3.5" />
						音频不出端
					</span>
					<span className="flex items-center gap-1">
						<WifiOffIcon className="size-3.5" />
						下载后可离线使用
					</span>
				</div>

				<TransferProgressCard
					className="w-full text-left"
					busy={model.busy}
					progress={model.progress}
					progressBundle={model.progressBundle}
					onCancel={model.cancelTransfer}
					onView={openManager}
				/>

				<ModelAlert className="w-full text-left" error={model.error} notice={model.notice} />

				<div
					data-tour={TOUR_ANCHORS.offlineStatus}
					className="flex w-full justify-center border-t pt-3"
				>
					<OfflineAppStatus compact />
				</div>
			</div>
		</div>
	);
}
