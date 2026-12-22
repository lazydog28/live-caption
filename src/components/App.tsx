import { AudioLinesIcon, DatabaseIcon } from "lucide-react";

import { CaptionPage } from "@/app/caption/caption-page";
import { GuidedTourProvider } from "@/app/guided-tour/guided-tour-provider";
import { TOUR_ANCHORS } from "@/app/guided-tour/steps";
import {
	ModelManagerProvider,
	useModelCatalog,
	useModelDialog,
	useModelInstallState,
} from "@/app/model-manager/model-manager-context";
import { ThemeToggle } from "@/components/ThemeToggle";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/sonner";
import { Spinner } from "@/components/ui/spinner";
import { progressPercent } from "@/model/progress";
import { hasInstalledStreaming } from "@/model/selection";
import { OfflineStatusProvider } from "@/offline/offline-status";

function ModelsHeaderButton() {
	const { initializing, records } = useModelCatalog();
	const { openManager } = useModelDialog();
	const { busy, progress } = useModelInstallState();
	const streamingInstalled = hasInstalledStreaming(records);
	const busyActive = busy !== null;
	const downloadPercent = busy === "downloading" && progress ? progressPercent(progress) : null;

	return (
		<Button
			type="button"
			variant="outline"
			size="sm"
			data-tour={TOUR_ANCHORS.modelsLink}
			title="模型管理"
			onClick={openManager}
		>
			{busyActive ? (
				<Spinner data-icon="inline-start" />
			) : (
				<DatabaseIcon data-icon="inline-start" />
			)}
			模型
			{downloadPercent !== null && (
				<span className="text-[11px] font-normal text-muted-foreground tabular-nums">
					{downloadPercent}%
				</span>
			)}
			{!busyActive && !initializing && !streamingInstalled && (
				<span aria-hidden="true" className="size-1.5 rounded-full bg-amber-500" />
			)}
		</Button>
	);
}

function AppShell() {
	return (
		<div className="relative flex h-svh flex-col overflow-hidden">
			<div aria-hidden className="app-backdrop pointer-events-none absolute inset-0 -z-10" />
			<header className="flex shrink-0 items-center gap-3 border-b border-border/60 bg-background/70 px-4 py-2.5 backdrop-blur-md sm:px-6">
				<div className="flex items-center gap-2.5">
					<span className="flex size-8 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 ring-1 ring-amber-500/30 dark:text-amber-400">
						<AudioLinesIcon className="size-4" />
					</span>
					<div className="leading-tight">
						<div className="text-sm font-semibold tracking-tight">实时字幕</div>
						<div className="text-[10px] text-muted-foreground">本地运行 · 音频不出端</div>
					</div>
				</div>

				<div className="ml-auto flex items-center gap-1.5">
					<ModelsHeaderButton />
					<ThemeToggle />
				</div>
			</header>

			<div className="min-h-0 flex-1">
				<CaptionPage />
			</div>
			<Toaster richColors closeButton />
		</div>
	);
}

export function App() {
	return (
		<OfflineStatusProvider>
			<ModelManagerProvider>
				<GuidedTourProvider>
					<AppShell />
				</GuidedTourProvider>
			</ModelManagerProvider>
		</OfflineStatusProvider>
	);
}
