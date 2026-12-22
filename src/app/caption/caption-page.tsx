import { HelpCircleIcon, MicIcon, SettingsIcon, SquareIcon, XIcon } from "lucide-react";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { useGuidedTour } from "@/app/guided-tour/guided-tour-provider";
import { TOUR_ANCHORS } from "@/app/guided-tour/steps";
import { useModelCatalog, useModelDialog } from "@/app/model-manager/model-manager-context";
import { ModelManagerDialog } from "@/app/model-manager/model-manager-dialog";
import {
	isCaptureBusy,
	type AecStats,
	type CaptureSourceKind,
	type CaptureState,
	type EchoCancellationApplied,
} from "@/audio/types";
import { visibleLines } from "@/caption/lines";
import { CaptionExportBar } from "@/components/caption-export-bar";
import { DeviceSelect } from "@/components/device-select";
import { ErrorAlert } from "@/components/error-alert";
import { SoftwareAecToggle } from "@/components/software-aec-toggle";
import { SourceSelect } from "@/components/source-select";
import { ToneBadge, type Tone } from "@/components/tone-badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { VolumeMeter } from "@/components/volume-meter";
import type { EngineMode } from "@/engine/dual-track";
import { useAudioInputs } from "@/hooks/use-audio-inputs";
import { useCaptionSession } from "@/hooks/use-caption-session";
import { useCaptionSettings } from "@/hooks/use-caption-settings";
import { useGuidedTourState } from "@/hooks/use-guided-tour";
import { formatSeconds } from "@/lib/format";
import { BUNDLE_BY_KEY } from "@/model/manifest";
import { clearCaptionDraft, loadCaptionDraft, type CaptionDraft } from "@/storage/caption-store";

import { CaptionPanel } from "./caption-panel";
import { OnboardingPanel } from "./onboarding-panel";
import { SettingsDialog } from "./settings-dialog";

const subscribeIsolation = (): (() => void) => () => undefined;
const getIsolationSnapshot = (): boolean | null => window.crossOriginIsolated;
const getIsolationServerSnapshot = (): boolean | null => null;

const MODE_UI: Record<EngineMode, { label: string; tone: Tone }> = {
	dual: { label: "双轨精修", tone: "success" },
	vad: { label: "VAD 切句", tone: "warning" },
	streaming: { label: "纯流式", tone: "warning" },
};

function modeTitle(mode: EngineMode, maxDurationMs: number): string {
	switch (mode) {
		case "dual":
			return "流式 + VAD 切句 + 非流式复核";
		case "vad":
			return "流式 + VAD 切句，未启用复核";
		case "streaming":
			return `仅流式，按 ${formatSeconds(maxDurationMs)} 秒硬切`;
	}
}

function modeSummary(mode: EngineMode, streamingName: string, refineName: string): string {
	switch (mode) {
		case "dual":
			return `${streamingName} · ${refineName}`;
		case "vad":
			return `${streamingName} · VAD 切句`;
		case "streaming":
			return `${streamingName} · 纯流式`;
	}
}

function modeDegradeNotice(mode: EngineMode, maxDurationMs: number): string | null {
	switch (mode) {
		case "dual":
			return null;
		case "vad":
			return "未启用复核模型，字幕无标点。";
		case "streaming":
			return `未安装 VAD / 复核模型，字幕按 ${formatSeconds(maxDurationMs)} 秒硬切。`;
	}
}

function CaptureStatusBadge({ state, source }: { state: CaptureState; source: CaptureSourceKind }) {
	if (state === "idle") return null;
	if (state === "requesting" || state === "stopping") {
		return (
			<ToneBadge>
				<Spinner className="size-3" />
				{state === "requesting" ? (source === "display" ? "等待共享…" : "等待授权…") : "正在停止…"}
			</ToneBadge>
		);
	}
	if (state === "running") {
		return (
			<ToneBadge tone="success">
				<span className="relative flex size-1.5">
					<span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500 opacity-60" />
					<span className="relative inline-flex size-1.5 rounded-full bg-emerald-500" />
				</span>
				收音中
			</ToneBadge>
		);
	}
	return <ToneBadge tone="danger">已停止</ToneBadge>;
}

function AecBadge({ mode }: { mode: EchoCancellationApplied | null }) {
	if (!mode) return null;
	if (mode === "loopback") {
		return (
			<ToneBadge tone="success" title="已启用系统级回声消除">
				系统级 AEC
			</ToneBadge>
		);
	}
	if (mode === "browser") {
		return (
			<ToneBadge
				tone="warning"
				title="仅抵消浏览器内播放；其他应用外放可能被录入，建议改用数字音源"
			>
				浏览器 AEC
			</ToneBadge>
		);
	}
	if (mode === "off") {
		return (
			<ToneBadge tone="warning" title="回声消除未启用，外放声音可能被录入">
				AEC 关闭
			</ToneBadge>
		);
	}
	return <ToneBadge title="浏览器未报告回声消除状态">AEC 未知</ToneBadge>;
}

function SoftwareAecBadge({ stats }: { stats: AecStats | null }) {
	const details: string[] = [];
	if (typeof stats?.delayMs === "number") details.push(`延迟 ${stats.delayMs.toFixed(0)} ms`);
	if (typeof stats?.erleDb === "number") details.push(`ERLE ${stats.erleDb.toFixed(1)} dB`);
	const hasStats = details.length > 0;
	return (
		<ToneBadge
			tone="success"
			title={
				hasStats ? `软件 AEC3 运行中（${details.join("，")}）` : "软件 AEC3 收敛中，约 2–4 秒后稳定"
			}
		>
			{hasStats ? "软件 AEC3" : "AEC3 收敛中"}
		</ToneBadge>
	);
}

function ModeBadge({
	mode,
	ready,
	maxDurationMs,
}: {
	mode: EngineMode;
	ready: boolean;
	maxDurationMs: number;
}) {
	if (!ready) return null;
	const ui = MODE_UI[mode];
	return (
		<ToneBadge tone={ui.tone} title={modeTitle(mode, maxDurationMs)}>
			{ui.label}
		</ToneBadge>
	);
}

/** 实时字幕工具页：采音控制 + 大字滚动字幕 + 导出 / 草稿 / 设置。 */
export function CaptionPage() {
	const { settings, updateSettings } = useCaptionSettings();
	const { initializing, records, resolved } = useModelCatalog();
	const { open: managerOpen, openManager } = useModelDialog();
	const { mainSeen } = useGuidedTourState();
	const { startTour } = useGuidedTour();
	const streamingInstalled = resolved.streaming !== null;
	const {
		inference,
		captureState,
		captureError,
		captureNotice,
		analyser,
		echoCancellation,
		aecStats,
		start: startSession,
		stop: stopSession,
	} = useCaptionSession({
		settings,
		records,
		resolved,
		recordsReady: !initializing,
	});

	const { devices, labeled, refresh } = useAudioInputs();
	const [selectedDeviceId, setSelectedDeviceId] = useState("");
	const [draft, setDraft] = useState<CaptionDraft | null>(null);
	const [sessionStartedAt, setSessionStartedAt] = useState<number | null>(null);
	const [exportedCount, setExportedCount] = useState<number | null>(null);
	const [settingsOpen, setSettingsOpen] = useState(false);
	const isolated = useSyncExternalStore(
		subscribeIsolation,
		getIsolationSnapshot,
		getIsolationServerSnapshot,
	);

	useEffect(() => {
		loadCaptionDraft()
			.then((saved) => setDraft(saved))
			.catch(() => setDraft(null));
	}, []);

	// 采音运行后刷新一次设备列表（可能插拔或授权后才拿到标签）。
	useEffect(() => {
		if (captureState === "running") refresh();
	}, [captureState, refresh]);

	// 首次进入主界面且引擎就绪后自动展示操作引导；模型管理对话框打开时不遮挡它，关闭后再引导。
	useEffect(() => {
		if (inference.state !== "ready" || mainSeen || managerOpen) return;
		startTour("main");
	}, [inference.state, mainSeen, managerOpen, startTour]);

	const visibleCount = useMemo(() => visibleLines(inference.lines).length, [inference.lines]);

	const dirty = captureState === "running" || (visibleCount > 0 && exportedCount !== visibleCount);
	useEffect(() => {
		if (!dirty) return;
		const handleBeforeUnload = (event: BeforeUnloadEvent) => {
			event.preventDefault();
			event.returnValue = "";
		};
		window.addEventListener("beforeunload", handleBeforeUnload);
		return () => window.removeEventListener("beforeunload", handleBeforeUnload);
	}, [dirty]);

	const busy = isCaptureBusy(captureState);
	const paused = inference.error !== null;
	const sourceKind = settings.source;
	const selectionAvailable =
		selectedDeviceId === "" ||
		!labeled ||
		devices.some((device) => device.deviceId === selectedDeviceId);
	const effectiveDeviceId = selectionAvailable ? selectedDeviceId : "";
	const deviceFallbackNotice =
		sourceKind === "mic" && !selectionAvailable ? "所选麦克风不可用，已切回系统默认。" : null;

	const handleStart = () => {
		setDraft(null);
		setExportedCount(null);
		setSessionStartedAt(Date.now());
		startSession(
			sourceKind === "mic"
				? {
						kind: "mic",
						deviceId: effectiveDeviceId || undefined,
						softwareAec: settings.softwareAec,
					}
				: { kind: "display" },
		);
	};

	const handleRestore = () => {
		if (!draft) return;
		inference.restore(draft.lines);
		setSessionStartedAt(draft.savedAt);
		setExportedCount(null);
		setDraft(null);
	};

	const handleClearDraft = () => {
		void clearCaptionDraft().catch(() => undefined);
		setDraft(null);
	};

	const ready = inference.state === "ready";
	const streamingName = inference.models.streaming
		? BUNDLE_BY_KEY[inference.models.streaming].name
		: "流式模型";
	const refineName = inference.models.refine
		? BUNDLE_BY_KEY[inference.models.refine].name
		: "复核模型";
	const summary = modeSummary(inference.mode, streamingName, refineName);
	const degradeNotice = ready ? modeDegradeNotice(inference.mode, settings.maxDurationMs) : null;
	const installPanelVisible =
		inference.state === "unavailable" && !initializing && !streamingInstalled;
	const tourAvailable = ready || installPanelVisible;
	const handleTourClick = () => {
		if (ready) startTour("main");
		else if (installPanelVisible) startTour("install");
	};

	return (
		<main className="mx-auto flex h-full w-full max-w-5xl flex-col gap-3 px-4 py-4 sm:px-6 sm:py-5">
			<h1 className="sr-only">实时字幕</h1>
			<header className="flex shrink-0 flex-col gap-3 rounded-2xl border bg-card/70 p-3 shadow-sm backdrop-blur sm:p-4">
				<div className="flex items-start gap-2">
					<div
						data-tour={TOUR_ANCHORS.sourceSelect}
						className="flex min-w-0 flex-1 flex-wrap items-center gap-2"
					>
						<SourceSelect
							value={sourceKind}
							disabled={busy}
							onChange={(source) => updateSettings({ source })}
						/>
						{sourceKind === "mic" && (
							<>
								<DeviceSelect
									devices={devices}
									labeled={labeled}
									value={effectiveDeviceId}
									disabled={busy}
									onChange={setSelectedDeviceId}
									onRefresh={refresh}
								/>
								<SoftwareAecToggle
									checked={settings.softwareAec}
									disabled={busy}
									onChange={(softwareAec) => updateSettings({ softwareAec })}
								/>
							</>
						)}
					</div>
					<div className="flex shrink-0 items-center gap-1">
						<div className="hidden w-32 sm:block">
							<VolumeMeter analyser={analyser} active={captureState === "running"} />
						</div>
						<Button
							type="button"
							variant="ghost"
							size="icon"
							aria-label="使用引导"
							title={tourAvailable ? "使用引导" : "引擎就绪后可用"}
							disabled={!tourAvailable}
							onClick={handleTourClick}
						>
							<HelpCircleIcon />
						</Button>
						<Button
							type="button"
							data-tour={TOUR_ANCHORS.settingsToggle}
							variant="ghost"
							size="icon"
							aria-label="设置"
							title="设置"
							onClick={() => setSettingsOpen(true)}
						>
							<SettingsIcon />
						</Button>
					</div>
				</div>

				<div className="flex flex-wrap items-center gap-2">
					{busy ? (
						<Button
							type="button"
							data-tour={TOUR_ANCHORS.startCaption}
							variant={captureState === "running" ? "destructive" : "outline"}
							className="min-w-28"
							onClick={stopSession}
							disabled={captureState === "stopping"}
						>
							{captureState === "stopping" ? (
								<Spinner data-icon="inline-start" />
							) : captureState === "requesting" ? (
								<XIcon data-icon="inline-start" />
							) : (
								<SquareIcon data-icon="inline-start" />
							)}
							{captureState === "stopping"
								? "停止中…"
								: captureState === "requesting"
									? "取消"
									: "停止"}
						</Button>
					) : (
						<Button
							type="button"
							data-tour={TOUR_ANCHORS.startCaption}
							className="min-w-28 bg-amber-500 text-zinc-950 shadow-sm hover:bg-amber-400 disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100 disabled:shadow-none dark:bg-amber-400 dark:hover:bg-amber-300 dark:disabled:bg-muted"
							onClick={handleStart}
							disabled={busy || !ready}
							title={ready ? undefined : "引擎尚未就绪"}
						>
							<MicIcon data-icon="inline-start" />
							开始字幕
						</Button>
					)}
					<CaptureStatusBadge state={captureState} source={sourceKind} />
					{captureState === "running" &&
						(sourceKind === "display" ? (
							<ToneBadge tone="success" title="采集标签页或系统播放的音频">
								数字音源
							</ToneBadge>
						) : settings.softwareAec ? (
							<SoftwareAecBadge stats={aecStats} />
						) : (
							<AecBadge mode={echoCancellation} />
						))}
					<ModeBadge mode={inference.mode} ready={ready} maxDurationMs={settings.maxDurationMs} />
					{ready && <span className="text-xs text-muted-foreground">{summary}</span>}
				</div>
			</header>

			<SettingsDialog
				open={settingsOpen}
				onOpenChange={setSettingsOpen}
				disabled={busy || inference.sessionActive}
			/>
			<ModelManagerDialog sessionActive={inference.sessionActive} />

			{captureError && (
				<ErrorAlert
					message={captureError.message}
					detail={captureError.detail}
					code={captureError.code}
				/>
			)}
			{inference.error && (
				<div className="flex flex-wrap items-center justify-between gap-2">
					<ErrorAlert
						className="min-w-0 flex-1"
						message={inference.error.message}
						detail={inference.error.detail}
					/>
					<Button type="button" size="sm" variant="outline" onClick={() => inference.load()}>
						重新加载
					</Button>
				</div>
			)}
			{inference.state === "loading" && (
				<p className="flex items-center gap-2 text-xs text-muted-foreground">
					<Spinner className="size-3.5" />
					正在加载引擎…
				</p>
			)}
			{captureNotice && <p className="text-xs text-muted-foreground">{captureNotice}</p>}
			{inference.notice && <p className="text-xs text-muted-foreground">{inference.notice}</p>}
			{deviceFallbackNotice && (
				<p className="text-xs text-muted-foreground">{deviceFallbackNotice}</p>
			)}
			{isolated === false && (
				<div className="rounded-xl border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
					缺少跨源隔离响应头，WASM 将以单线程运行，性能下降。
				</div>
			)}
			{degradeNotice && (
				<div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
					<span>{degradeNotice}</span>
					<Button type="button" size="xs" variant="outline" onClick={openManager}>
						安装模型
					</Button>
				</div>
			)}

			{draft && (
				<div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed bg-card/40 px-3 py-2 text-xs text-muted-foreground">
					<span>
						上次会话草稿 · {draft.lines.length} 行 ·{" "}
						{new Date(draft.savedAt).toLocaleString("zh-CN")}
					</span>
					<Button type="button" size="xs" variant="outline" onClick={handleRestore}>
						恢复
					</Button>
					<Button type="button" size="xs" variant="ghost" onClick={handleClearDraft}>
						丢弃
					</Button>
				</div>
			)}

			{inference.state === "unavailable" ? (
				initializing || streamingInstalled ? (
					<div className="flex min-h-0 flex-1 items-center justify-center">
						<p className="flex items-center gap-2 text-sm text-muted-foreground">
							<Spinner className="size-4" />
							正在读取模型…
						</p>
					</div>
				) : (
					<OnboardingPanel />
				)
			) : (
				<CaptionPanel
					lines={inference.lines}
					streaming={inference.streaming}
					fontSize={settings.fontSize}
					rowsPerItem={settings.rowsPerItem}
					autoFollow={settings.autoFollow}
					captureState={captureState}
					hasSession={sessionStartedAt !== null}
					paused={paused}
					onStop={stopSession}
				/>
			)}

			<footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-0.5">
				<CaptionExportBar
					lines={inference.lines}
					sessionStartedAt={sessionStartedAt}
					onExported={() => setExportedCount(visibleCount)}
				/>
				{sessionStartedAt !== null && (
					<span className="text-xs text-muted-foreground">
						开始于 {new Date(sessionStartedAt).toLocaleString("zh-CN")}
					</span>
				)}
			</footer>
		</main>
	);
}
