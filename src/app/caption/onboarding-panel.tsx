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
import { ModelScopeTokenField } from "@/components/modelscope-token-field";
import { OfflineAppStatus } from "@/components/offline-app-status";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { useDriverTour, useGuidedTourState } from "@/hooks/use-guided-tour";
import { useModelInstall } from "@/hooks/use-model-install";
import { formatBytes } from "@/lib/format";
import { FAMILY_BUNDLES, FAMILY_META, FAMILY_ORDER } from "@/model/catalog";
import { BUNDLE_BY_KEY, totalBytes } from "@/model/manifest";
import { hasInstalledStreaming, type InstalledRecords } from "@/model/selection";

export interface OnboardingPanelProps {
	/** 任一 bundle 安装记录变化后通知页面刷新已安装模型列表。 */
	onInstalled: (records: InstalledRecords) => void;
	onOpenModels: () => void;
	/** 自增计数：每次变化请求重新展示安装引导。 */
	tourRequest: number;
}

/** 首次进入引导：不自动下载；按模型族展示各 bundle 状态与获取入口（VoxNexus 推荐置顶）。 */
export function OnboardingPanel({ onInstalled, onOpenModels, tourRequest }: OnboardingPanelProps) {
	const model = useModelInstall();
	const { installSeen } = useGuidedTourState();
	const { startTour } = useDriverTour();
	const streamingInstalled = hasInstalledStreaming(model.records);

	// 任一 bundle 的安装状态变化都通知父页面刷新列表（流式模型装上还会触发切到主界面）。
	useEffect(() => {
		if (model.initializing) return;
		onInstalled(model.records);
	}, [model.initializing, model.records, onInstalled]);

	// 首次进入自动展示安装引导；帮助按钮通过递增 tourRequest 请求重看（关闭后 installSeen 置位不应重开）。
	const handledTourRequestRef = useRef(tourRequest);
	useEffect(() => {
		if (model.initializing || streamingInstalled) return;
		const requested = tourRequest !== handledTourRequestRef.current;
		if (!requested && installSeen) return;
		if (requested) handledTourRequestRef.current = tourRequest;
		startTour({ phase: "install", steps: buildInstallSteps() });
	}, [tourRequest, model.initializing, streamingInstalled, installSeen, startTour]);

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
						实时字幕先在浏览器本地安装模型：推荐 VoxNexus 流式 + 非流式（合计约 60MB，另加共用
						VAD），或选择 FunASR 经典族。音频与模型只在浏览器内处理，不上传；下载后可离线使用。
					</CardDescription>
				</CardHeader>
				<CardContent className="flex flex-col gap-3">
					{model.initializing ? (
						<p className="flex items-center gap-2 text-sm text-muted-foreground">
							<Spinner className="size-4" />
							读取安装状态…
						</p>
					) : (
						<div className="flex flex-col gap-4">
							{FAMILY_ORDER.map((family) => {
								const meta = FAMILY_META[family];
								return (
									<section key={family} className="flex flex-col gap-2.5">
										<div className="flex flex-wrap items-center gap-2">
											<h3 className="text-xs font-medium text-muted-foreground">{meta.title}</h3>
											{meta.badge && (
												<span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-700 dark:text-amber-400">
													{meta.badge}
												</span>
											)}
										</div>
										<p className="text-xs leading-relaxed text-muted-foreground">
											{meta.description}
										</p>
										{family === "voxnexus" && <ModelScopeTokenField />}
										{FAMILY_BUNDLES[family].map((key) => {
											const bundle = BUNDLE_BY_KEY[key];
											const record = model.records[key];
											const pending = model.pending[key];
											const isBusyHere = model.busyBundle === key;
											const Icon = BUNDLE_ICON[key];
											return (
												<div
													key={key}
													data-tour={bundleTourAnchor(key)}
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
														{BUNDLE_HINT[key]}
														{bundle.dependsOn ? "（从 ModelScope 下载时自动带上依赖包）" : ""}
													</p>
													{bundle.gated && !record && (
														<p className="text-xs text-muted-foreground">
															该仓库为 ModelScope
															gated：下载前需填写上方读取令牌，或改用本地目录导入。
														</p>
													)}
													{!record && (
														<div className="flex flex-wrap items-center gap-2">
															<Button
																type="button"
																size="sm"
																onClick={() => model.download(key)}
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
																onClick={() => model.importLocal(key)}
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
									</section>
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
