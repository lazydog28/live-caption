import { AudioLinesIcon, CaptionsIcon, DatabaseIcon, GaugeIcon } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useState } from "react";

import { BenchPage } from "@/app/bench/bench-page";
import { CaptionPage } from "@/app/caption/caption-page";
import { ModelManagerPage } from "@/app/model-manager/model-manager-page";
import { ThemeToggle } from "@/components/ThemeToggle";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/sonner";
import { OfflineStatusProvider } from "@/offline/offline-status";

type Page = "caption" | "models" | "bench";

interface NavItem {
	key: Page;
	label: string;
	icon: LucideIcon;
}

const NAV_ITEMS: readonly NavItem[] = [
	{ key: "caption", label: "实时字幕", icon: CaptionsIcon },
	{ key: "models", label: "模型管理", icon: DatabaseIcon },
	{ key: "bench", label: "性能 Bench", icon: GaugeIcon },
];

export function App() {
	const [page, setPage] = useState<Page>("caption");

	return (
		<OfflineStatusProvider>
			<div className="relative flex h-svh flex-col overflow-hidden">
				<div aria-hidden className="app-backdrop pointer-events-none absolute inset-0 -z-10" />
				<header className="flex shrink-0 flex-wrap items-center gap-3 border-b border-border/60 bg-background/70 px-4 py-2.5 backdrop-blur-md sm:px-6">
					<div className="flex items-center gap-2.5">
						<span className="flex size-8 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 ring-1 ring-amber-500/30 dark:text-amber-400">
							<AudioLinesIcon className="size-4" />
						</span>
						<div className="leading-tight">
							<div className="text-sm font-semibold tracking-tight">实时字幕</div>
							<div className="text-[9px] font-medium tracking-[0.2em] text-muted-foreground">
								LOCAL LIVE CAPTION
							</div>
						</div>
					</div>

					<nav
						aria-label="主导航"
						className="mx-auto flex items-center gap-0.5 rounded-full border bg-muted/50 p-1"
					>
						{NAV_ITEMS.map((item) => {
							const Icon = item.icon;
							const active = page === item.key;
							return (
								<Button
									key={item.key}
									type="button"
									size="sm"
									variant="ghost"
									aria-current={active ? "page" : undefined}
									className={
										active
											? "rounded-full bg-background text-foreground shadow-sm hover:bg-background"
											: "rounded-full text-muted-foreground hover:text-foreground"
									}
									onClick={() => setPage(item.key)}
								>
									<Icon data-icon="inline-start" />
									{item.label}
								</Button>
							);
						})}
					</nav>

					<div className="ml-auto flex items-center gap-2 sm:ml-0">
						<ThemeToggle />
					</div>
				</header>

				<div className="min-h-0 flex-1">
					{page === "caption" ? (
						<CaptionPage onOpenModels={() => setPage("models")} />
					) : page === "models" ? (
						<div className="h-full overflow-y-auto">
							<ModelManagerPage />
						</div>
					) : (
						<div className="h-full overflow-y-auto">
							<BenchPage />
						</div>
					)}
				</div>
			</div>
			<Toaster richColors closeButton />
		</OfflineStatusProvider>
	);
}
