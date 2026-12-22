import {
	ArrowLeftIcon,
	CheckIcon,
	ChevronRightIcon,
	DownloadIcon,
	FolderOpenIcon,
	InfoIcon,
} from "lucide-react";
import { memo, useEffect, useRef } from "react";

import { BUNDLE_HINT, BUNDLE_ICON } from "@/components/bundle-meta";
import { TransferProgressCard } from "@/components/download-progress";
import { ModelAlert } from "@/components/model-alert";
import { ModelScopeTokenField } from "@/components/modelscope-token-field";
import { OfflineAppStatus } from "@/components/offline-app-status";
import { ToneBadge } from "@/components/tone-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import type { ModelBusy } from "@/hooks/use-model-install";
import { formatBytes } from "@/lib/format";
import { FAMILY_BUNDLES, FAMILY_META, FAMILY_ORDER, ROLE_LABEL } from "@/model/catalog";
import { BUNDLE_BY_KEY, totalBytes, type BundleKey, type ModelBundle } from "@/model/manifest";

import { BundleActionIcon } from "./bundle-action-icon";
import { ModelBundleDetail } from "./model-bundle-detail";
import {
	consumeModelManagerFocus,
	useModelCatalog,
	useModelDialog,
	useModelInstallState,
	useModelManagerFocus,
	type ModelManagerView,
} from "./model-manager-context";
import { useBundleState } from "./use-bundle-state";

function busyText(busy: ModelBusy): string | null {
	switch (busy) {
		case "importing":
			return "正在导入本地目录…";
		case "removing":
			return "正在删除模型…";
		default:
			return null;
	}
}

function BundleRow({
	bundle,
	onOpenDetail,
	sessionActive,
}: {
	bundle: ModelBundle;
	onOpenDetail: () => void;
	sessionActive: boolean;
}) {
	const model = useModelInstallState();
	const { record, pending, active, busy, busyHere, dependencyMissing, setActive } = useBundleState(
		bundle.key,
	);
	const Icon = BUNDLE_ICON[bundle.key];

	const handleSetActive = (): void => {
		if (sessionActive) return;
		setActive();
	};

	return (
		<div className="flex flex-col gap-2.5 rounded-xl border bg-background/40 p-3 transition-colors hover:border-border">
			<div className="flex items-start gap-3">
				<span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
					<Icon className="size-4" />
				</span>
				<div className="min-w-0 flex-1">
					<div className="flex flex-wrap items-center gap-1.5">
						<span className="text-sm font-medium">{bundle.name}</span>
						{active && <ToneBadge tone="warning">当前使用</ToneBadge>}
						{record && !active && <ToneBadge tone="success">已安装</ToneBadge>}
						{bundle.gated && <ToneBadge>需令牌</ToneBadge>}
					</div>
					<p className="mt-0.5 text-xs text-muted-foreground">
						{ROLE_LABEL[bundle.role]} · {formatBytes(totalBytes(bundle))}
						{bundle.dependsOn ? " · 自动附带 VAD" : ""}
					</p>
					<p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
						{BUNDLE_HINT[bundle.key]}
					</p>
					{dependencyMissing && (
						<p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
							需要先安装 VAD 包才能生效。
						</p>
					)}
					{!record && pending && (
						<p className="mt-1 text-xs text-muted-foreground">
							已下载 {formatBytes(pending.receivedBytes)} / {formatBytes(pending.totalBytes)} ·
							可续传
						</p>
					)}
				</div>
			</div>
			<div className="flex flex-wrap items-center gap-2 pl-11">
				{record ? (
					<>
						{bundle.role !== "vad" && !active && (
							<Button
								type="button"
								variant="outline"
								size="sm"
								disabled={busy || sessionActive}
								onClick={handleSetActive}
							>
								<CheckIcon data-icon="inline-start" />
								设为当前
							</Button>
						)}
						<Button type="button" variant="outline" size="sm" onClick={onOpenDetail}>
							管理
							<ChevronRightIcon data-icon="inline-end" />
						</Button>
					</>
				) : (
					<>
						<Button
							type="button"
							size="sm"
							disabled={busy}
							onClick={() => model.download(bundle.key)}
						>
							<BundleActionIcon
								busy={busyHere && model.busy === "downloading"}
								icon={DownloadIcon}
							/>
							下载
						</Button>
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={busy}
							onClick={() => model.importLocal(bundle.key)}
						>
							<BundleActionIcon
								busy={busyHere && model.busy === "importing"}
								icon={FolderOpenIcon}
							/>
							本地导入
						</Button>
						<Button type="button" variant="ghost" size="sm" onClick={onOpenDetail}>
							<InfoIcon data-icon="inline-start" />
							详情
						</Button>
					</>
				)}
			</div>
		</div>
	);
}

function ModelList({
	onOpenDetail,
	sessionActive,
}: {
	onOpenDetail: (key: BundleKey) => void;
	sessionActive: boolean;
}) {
	const { initializing } = useModelCatalog();
	const focusRequested = useModelManagerFocus();

	return (
		<div className="flex flex-col gap-4">
			<ModelScopeTokenField
				focusRequested={focusRequested}
				onFocusHandled={consumeModelManagerFocus}
			/>

			{initializing ? (
				<p className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
					<Spinner className="size-4" />
					读取安装状态…
				</p>
			) : (
				<div className="flex flex-col gap-4">
					{FAMILY_ORDER.map((family) => {
						const meta = FAMILY_META[family];
						return (
							<section key={family} className="flex flex-col gap-2">
								<div className="flex flex-wrap items-center gap-2">
									<h3 className="text-sm font-medium">{meta.title}</h3>
									{meta.badge && (
										<ToneBadge tone={family === "voxnexus" ? "warning" : "neutral"}>
											{meta.badge}
										</ToneBadge>
									)}
									<span className="text-xs text-muted-foreground">{meta.description}</span>
								</div>
								<div className="flex flex-col gap-2">
									{FAMILY_BUNDLES[family].map((key) => (
										<BundleRow
											key={key}
											bundle={BUNDLE_BY_KEY[key]}
											sessionActive={sessionActive}
											onOpenDetail={() => onOpenDetail(key)}
										/>
									))}
								</div>
							</section>
						);
					})}
				</div>
			)}
		</div>
	);
}

function ModelManagerBody({
	view,
	setView,
	sessionActive,
}: {
	view: ModelManagerView;
	setView: (view: ModelManagerView) => void;
	sessionActive: boolean;
}) {
	const model = useModelInstallState();
	const statusText = busyText(model.busy);

	return (
		<>
			<ModelAlert error={model.error} notice={model.notice} />

			<TransferProgressCard
				busy={model.busy}
				progress={model.progress}
				progressBundle={model.progressBundle}
				onCancel={model.cancelTransfer}
			/>

			{statusText && (
				<p className="flex items-center gap-2 text-xs text-muted-foreground">
					<Spinner className="size-3.5" />
					{statusText}
				</p>
			)}

			{sessionActive && (
				<p className="text-xs text-muted-foreground">收音或收尾中不可切换或删除模型。</p>
			)}

			{view === "list" ? (
				<ModelList onOpenDetail={(key) => setView(key)} sessionActive={sessionActive} />
			) : (
				<ModelBundleDetail
					key={view}
					bundleKey={view}
					sessionActive={sessionActive}
					onOpenBundle={setView}
					onRemoved={() => setView("list")}
				/>
			)}
		</>
	);
}

function ModelManagerFooter() {
	const model = useModelInstallState();
	return (
		<div className="flex flex-wrap items-center justify-between gap-2 border-t bg-muted/20 px-5 py-3">
			<OfflineAppStatus compact />
			<div className="flex items-center gap-2 text-xs text-muted-foreground">
				{model.quota ? (
					<>
						<span title="浏览器存储已用 / 配额；持久化后不会被自动清理">
							{formatBytes(model.quota.usage)} / {formatBytes(model.quota.quota)}
						</span>
						{model.quota.persisted ? (
							<ToneBadge tone="success">已持久化</ToneBadge>
						) : (
							<Button type="button" size="xs" variant="outline" onClick={model.persist}>
								申请持久化
							</Button>
						)}
					</>
				) : (
					<span className="flex items-center gap-1.5">
						<Spinner className="size-3" />
						读取配额…
					</span>
				)}
			</div>
		</div>
	);
}

export const ModelManagerDialog = memo(function ModelManagerDialog({
	sessionActive,
}: {
	sessionActive: boolean;
}) {
	const { open, setOpen, view, setView } = useModelDialog();
	const scrollRef = useRef<HTMLDivElement>(null);
	const detailBundle = view === "list" ? null : BUNDLE_BY_KEY[view];

	useEffect(() => {
		scrollRef.current?.scrollTo({ top: 0 });
	}, [view]);

	const handleOpenChange = (next: boolean): void => {
		if (!next) setView("list");
		setOpen(next);
	};

	return (
		<Dialog open={open} onOpenChange={handleOpenChange}>
			<DialogContent className="flex max-h-[min(88dvh,800px)] w-[calc(100%-2rem)] max-w-2xl flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
				<div className="flex items-start gap-2 border-b px-5 py-4 pr-12">
					{detailBundle && (
						<Button
							type="button"
							variant="ghost"
							size="icon-sm"
							aria-label="返回模型列表"
							className="mt-0.5 -ml-1"
							onClick={() => setView("list")}
						>
							<ArrowLeftIcon />
						</Button>
					)}
					<div className="min-w-0 flex-1">
						<DialogTitle className="text-base font-semibold">
							{detailBundle ? detailBundle.name : "模型管理"}
						</DialogTitle>
						<DialogDescription className="mt-1 text-xs">
							{detailBundle ? "模型详情" : "管理本地语音模型的安装、切换与存储。"}
						</DialogDescription>
					</div>
				</div>

				<div
					ref={scrollRef}
					className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-5 py-4"
				>
					<ModelManagerBody view={view} setView={setView} sessionActive={sessionActive} />
				</div>

				<ModelManagerFooter />
			</DialogContent>
		</Dialog>
	);
});
