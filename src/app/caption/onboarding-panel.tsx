import {
	AudioLinesIcon,
	DownloadIcon,
	FolderOpenIcon,
	ShieldCheckIcon,
	WifiOffIcon,
} from "lucide-react";
import { useEffect, useRef } from "react";

import { buildInstallSteps, bundleTourAnchor, TOUR_ANCHORS } from "@/app/guided-tour/steps";
import { BUNDLE_HINT, BUNDLE_ICON } from "@/components/bundle-meta";
import { DownloadProgressPanel } from "@/components/download-progress";
import { ErrorAlert } from "@/components/error-alert";
import { OfflineAppStatus } from "@/components/offline-app-status";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { useDriverTour, useGuidedTourState } from "@/hooks/use-guided-tour";
import { useModelInstall } from "@/hooks/use-model-install";
import { formatBytes } from "@/lib/format";
import { totalBytes } from "@/model/manifest";

export interface OnboardingPanelProps {
	/** 基础包首次装上后通知页面重新装载引擎。 */
	onInstalled: () => void;
	onOpenModels: () => void;
	/** 自增计数：每次变化请求重新展示安装引导。 */
	tourRequest: number;
}

/** 首次进入引导：不自动下载；展示三个 bundle 的状态与获取入口。 */
export function OnboardingPanel({ onInstalled, onOpenModels, tourRequest }: OnboardingPanelProps) {
	const model = useModelInstall();
	const { installSeen } = useGuidedTourState();
	const { startTour } = useDriverTour();
	const wasInstalledRef = useRef(false);

	useEffect(() => {
		const installed = model.records.streaming !== null;
		if (installed && !wasInstalledRef.current) onInstalled();
		wasInstalledRef.current = installed;
	}, [model.records.streaming, onInstalled]);

	// 首次进入且基础包未安装时自动展示安装引导。
	useEffect(() => {
		if (model.initializing) return;
		if (model.records.streaming !== null) return;
		if (installSeen) return;
		startTour({ phase: "install", steps: buildInstallSteps() });
	}, [model.initializing, model.records.streaming, installSeen, startTour]);

	// 帮助按钮触发的重看请求；等安装状态读取完成后再启动。
	useEffect(() => {
		if (tourRequest === 0 || model.initializing) return;
		if (model.records.streaming !== null) return;
		startTour({ phase: "install", steps: buildInstallSteps() });
	}, [tourRequest, model.initializing, model.records.streaming, startTour]);

	const downloading = model.busy === "downloading";

	return (
		<div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
			<Card
				className="shrink-0 border bg-card/60 shadow-sm"
				data-tour={TOUR_ANCHORS.onboardingPanel}
			>
				<CardHeader>
					<CardTitle className="flex items-center gap-2 text-base">
						<span className="flex size-7 items-center justify-center rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400">
							<AudioLinesIcon className="size-4" />
						</span>
						首次使用：安装模型
					</CardTitle>
					<CardDescription>
						实时字幕先在浏览器本地安装模型：基础包约 227MB，VAD 与复核包可选（未安装时自动降级）。
						音频与模型都只在浏览器内处理，不上传；下载后可离线使用。
					</CardDescription>
				</CardHeader>
				<CardContent className="flex flex-col gap-3">
					{model.initializing ? (
						<p className="flex items-center gap-2 text-sm text-muted-foreground">
							<Spinner className="size-4" />
							读取安装状态…
						</p>
					) : (
						<div className="flex flex-col gap-2.5">
							{model.bundles.map((bundle) => {
								const record = model.records[bundle.key];
								const pending = model.pending[bundle.key];
								const isBusyHere = model.busyBundle === bundle.key;
								const Icon = BUNDLE_ICON[bundle.key];
								return (
									<div
										key={bundle.key}
										data-tour={bundleTourAnchor(bundle.key)}
										className="flex flex-col gap-2.5 rounded-xl border bg-background/50 p-3.5 transition-colors hover:border-border"
									>
										<div className="flex flex-wrap items-center gap-2">
											<span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
												<Icon className="size-3.5" />
											</span>
											<span className="text-sm font-medium">{bundle.name}</span>
											<span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
												{formatBytes(totalBytes(bundle))}
											</span>
											{record && (
												<span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
													已安装
												</span>
											)}
										</div>
										<p className="text-xs leading-relaxed text-muted-foreground">
											{BUNDLE_HINT[bundle.key]}
											{bundle.dependsOn ? "（安装时自动带上依赖包）" : ""}
										</p>
										{!record && (
											<div className="flex flex-wrap items-center gap-2">
												<Button
													type="button"
													size="sm"
													onClick={() => model.download(bundle.key)}
													disabled={model.busy !== null}
												>
													{isBusyHere && downloading ? (
														<Spinner data-icon="inline-start" />
													) : (
														<DownloadIcon data-icon="inline-start" />
													)}
													从 ModelScope 下载
												</Button>
												<Button
													type="button"
													size="sm"
													variant="outline"
													onClick={() => model.importLocal(bundle.key)}
													disabled={model.busy !== null}
												>
													{isBusyHere && model.busy === "importing" ? (
														<Spinner data-icon="inline-start" />
													) : (
														<FolderOpenIcon data-icon="inline-start" />
													)}
													从本地目录导入
												</Button>
												{pending && (
													<span className="text-xs text-muted-foreground">
														已有下载数据 {formatBytes(pending.receivedBytes)} /{" "}
														{formatBytes(pending.totalBytes)}，可续传。
													</span>
												)}
											</div>
										)}
									</div>
								);
							})}
						</div>
					)}
					{downloading &&
						(model.progress ? (
							<DownloadProgressPanel progress={model.progress} onCancel={model.cancelTransfer} />
						) : (
							<p className="flex items-center gap-2 text-sm text-muted-foreground">
								<Spinner className="size-4" />
								正在解析签名地址…
							</p>
						))}
					{model.error && (
						<ErrorAlert
							message={model.error.message}
							detail={model.error.detail}
							code={model.error.code}
							missing={model.error.missing}
						/>
					)}
					{model.notice && <p className="text-xs text-muted-foreground">{model.notice}</p>}
					<div
						data-tour={TOUR_ANCHORS.offlineStatus}
						className="flex flex-col gap-2 rounded-xl border bg-background/50 p-3.5"
					>
						<p className="flex items-center gap-1.5 text-xs font-medium">
							<WifiOffIcon className="size-3.5 text-muted-foreground" />
							离线可用性
						</p>
						<OfflineAppStatus />
						<div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
							{model.quota ? (
								<span>
									{model.quota.persisted
										? "存储持久化：已启用（浏览器不会自动清理模型）。"
										: "存储持久化：未启用（空间紧张时可能清理模型）。"}
								</span>
							) : (
								<span>读取存储持久化状态…</span>
							)}
							{model.quota && !model.quota.persisted && (
								<Button type="button" size="sm" variant="outline" onClick={model.persist}>
									申请持久化
								</Button>
							)}
						</div>
					</div>
					<div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
						<p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
							<ShieldCheckIcon className="size-3.5" />
							音频不出端 · 模型存在浏览器本地
						</p>
						<Button
							type="button"
							size="sm"
							variant="ghost"
							data-tour={TOUR_ANCHORS.modelsLink}
							onClick={onOpenModels}
						>
							完整管理（删除 / 导出 / 配额）→ 模型管理
						</Button>
					</div>
				</CardContent>
			</Card>
		</div>
	);
}
