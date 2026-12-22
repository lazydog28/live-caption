import { HelpCircleIcon, MicIcon, SettingsIcon, SquareIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { buildMainSteps, TOUR_ANCHORS } from "@/app/guided-tour/steps";
import {
	isCaptureBusy,
	type AecStats,
	type CaptureSourceKind,
	type CaptureState,
	type EchoCancellationApplied,
} from "@/audio/types";
import { exportableLines } from "@/caption/export";
import { CaptionExportBar } from "@/components/caption-export-bar";
import { CaptionView } from "@/components/caption-view";
import { DeviceSelect } from "@/components/device-select";
import { ErrorAlert } from "@/components/error-alert";
import { SoftwareAecToggle } from "@/components/software-aec-toggle";
import { SourceSelect } from "@/components/source-select";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { VolumeMeter } from "@/components/volume-meter";
import type { EngineMode } from "@/engine/dual-track";
import { useAudioCapture } from "@/hooks/use-audio-capture";
import { useAudioInputs } from "@/hooks/use-audio-inputs";
import { useCaptionSettings } from "@/hooks/use-caption-settings";
import { useEngineInference } from "@/hooks/use-engine-inference";
import { useDriverTour, useGuidedTourState } from "@/hooks/use-guided-tour";
import { useInstalledModels } from "@/hooks/use-installed-models";
import { BUNDLE_BY_KEY } from "@/model/manifest";
import { hasInstalledStreaming, type InstalledRecords } from "@/model/selection";
import { clearCaptionDraft, loadCaptionDraft, type CaptionDraft } from "@/storage/caption-store";

import { OnboardingPanel } from "./onboarding-panel";
import { SettingsPanel } from "./settings-panel";

export interface CaptionPageProps {
	onOpenModels: () => void;
}

const subscribeIsolation = (): (() => void) => () => undefined;
const getIsolationSnapshot = (): boolean | null => window.crossOriginIsolated;
const getIsolationServerSnapshot = (): boolean | null => null;

function StatusBadge({ state, source }: { state: CaptureState; source: CaptureSourceKind }) {
	if (state === "requesting" || state === "stopping") {
		return (
			<span className="inline-flex items-center gap-1.5 rounded-full border bg-background/60 px-2.5 py-1 text-xs text-muted-foreground">
				<Spinner className="size-3" />
				{state === "requesting" ? (source === "display" ? "等待共享…" : "等待授权…") : "正在收尾…"}
			</span>
		);
	}
	if (state === "running") {
		return (
			<span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
				<span className="relative flex size-2">
					<span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500 opacity-60" />
					<span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
				</span>
				收音中
			</span>
		);
	}
	if (state === "error") {
		return (
			<span className="inline-flex items-center rounded-full border border-destructive/30 bg-destructive/10 px-2.5 py-1 text-xs text-destructive">
				已停止（出错）
			</span>
		);
	}
	return (
		<span className="inline-flex items-center rounded-full border bg-background/60 px-2.5 py-1 text-xs text-muted-foreground">
			未开始
		</span>
	);
}

function AecBadge({ mode }: { mode: EchoCancellationApplied | null }) {
	if (!mode) return null;
	const loopback = mode === "loopback";
	const label = loopback
		? "系统级 AEC"
		: mode === "browser"
			? "浏览器级 AEC · 降级"
			: mode === "off"
				? "AEC 未启用"
				: "AEC 状态未知";
	const title = loopback
		? "已回读系统级 AEC（系统 loopback 作参考 + 浏览器软件 AEC3）：Chrome/Edge 141+ 在 Windows 11+ 或支持系统音频录制的 macOS 上生效；输出设备非默认或系统权限被拒时可能失配。"
		: mode === "browser"
			? "当前浏览器只抵消自身播放的音频，其他应用外放仍可能被麦克风录入；线上课/会议建议把声音来源切到「标签页或屏幕音频」，或给播放端佩戴耳机。"
			: mode === "off"
				? "回声消除未启用，外放声音会被录入；建议改用数字音源、佩戴耳机或降低外放音量。"
				: "浏览器未报告回声消除状态；外放其他应用的声音仍可能被录入，建议改用数字音源或佩戴耳机。";
	const className = loopback
		? "inline-flex items-center rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-600 dark:text-emerald-400"
		: mode === "unknown"
			? "inline-flex items-center rounded-full border bg-background/60 px-2.5 py-1 text-xs text-muted-foreground"
			: "inline-flex items-center rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-700 dark:text-amber-400";
	return (
		<span title={title} className={className}>
			{label}
		</span>
	);
}

function DigitalSourceBadge() {
	return (
		<span
			title="直接采集标签页或系统播放的数字音频，不含麦克风回声。"
			className="inline-flex items-center rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-600 dark:text-emerald-400"
		>
			数字音源
		</span>
	);
}

function SoftwareAecBadge({ stats }: { stats: AecStats | null }) {
	const details: string[] = [];
	if (typeof stats?.delayMs === "number") details.push(`延迟 ${stats.delayMs.toFixed(0)} ms`);
	if (typeof stats?.erleDb === "number") details.push(`ERLE ${stats.erleDb.toFixed(1)} dB`);
	const hasStats = details.length > 0;
	const title = hasStats
		? `软件 AEC3 运行中：参考为共享的标签页/系统音频（不进入字幕）。${details.join("，")}。`
		: "软件 AEC3 已启动（收敛中）：参考为共享的标签页/系统音频（不进入字幕），约 2–4 秒后统计稳定。";
	return (
		<span
			title={title}
			className="inline-flex items-center rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-600 dark:text-emerald-400"
		>
			{hasStats ? "软件 AEC3" : "软件 AEC3 · 收敛中"}
		</span>
	);
}

function ModeBadge({ mode, ready }: { mode: EngineMode; ready: boolean }) {
	if (!ready) return null;
	if (mode === "dual") {
		return (
			<span className="inline-flex items-center rounded-full bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
				双轨 · 已精修
			</span>
		);
	}
	return (
		<span className="inline-flex items-center rounded-full bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-700 dark:text-amber-400">
			{mode === "vad" ? "VAD 切句 · 无复核" : "纯流式 · 7s 硬切"}
		</span>
	);
}

/** 实时字幕工具页：采音控制 + 大字滚动字幕 + 导出 / 草稿 / 设置。 */
export function CaptionPage({ onOpenModels }: CaptionPageProps) {
	const { settings, setMaxWidth, setSource, setSoftwareAec } = useCaptionSettings();
	const inference = useEngineInference({ maxWidth: settings.maxWidth });
	const { records, refresh: refreshInstalled } = useInstalledModels();
	const {
		push: inferencePush,
		stop: inferenceStop,
		start: inferenceStart,
		load: inferenceLoad,
	} = inference;

	const { devices, labeled, refresh } = useAudioInputs();
	const [selectedDeviceId, setSelectedDeviceId] = useState("");
	const [draft, setDraft] = useState<CaptionDraft | null>(null);
	const [sessionStartedAt, setSessionStartedAt] = useState<number | null>(null);
	const [exportedCount, setExportedCount] = useState<number | null>(null);
	const [settingsOpen, setSettingsOpen] = useState(false);
	const [installTourRequest, setInstallTourRequest] = useState(0);
	const { mainSeen } = useGuidedTourState();
	const { startTour } = useDriverTour();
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

	// 已装模型自动装载（首次进入不自动下载）。
	useEffect(() => {
		if (inference.state === "idle") inferenceLoad();
	}, [inference.state, inferenceLoad]);

	const { state, error, notice, analyser, echoCancellation, aecStats, start, stop } =
		useAudioCapture({
			onChunk: inferencePush,
		});

	// 安装/切换/就绪变化时刷新设置面板的已安装模型列表。
	useEffect(() => {
		if (inference.state === "ready" || inference.state === "unavailable") refreshInstalled();
	}, [inference.state, refreshInstalled]);

	// 引擎提示 / 故障一律停采；背压积压同样停采。
	useEffect(() => {
		if (!inference.notice && !inference.error) return;
		stop();
	}, [inference.notice, inference.error, stop]);

	useEffect(() => {
		if (state === "idle" || state === "error") inferenceStop();
	}, [state, inferenceStop]);

	useEffect(() => {
		if (state === "running") refresh();
	}, [state, refresh]);

	// 首次进入主界面且引擎就绪后自动展示操作引导。
	useEffect(() => {
		if (inference.state !== "ready" || mainSeen) return;
		startTour({ phase: "main", steps: buildMainSteps() });
	}, [inference.state, mainSeen, startTour]);

	const exportableCount = useMemo(() => exportableLines(inference.lines).length, [inference.lines]);

	const dirty = state === "running" || (exportableCount > 0 && exportedCount !== exportableCount);
	useEffect(() => {
		if (!dirty) return;
		const handleBeforeUnload = (event: BeforeUnloadEvent) => {
			event.preventDefault();
			event.returnValue = "";
		};
		window.addEventListener("beforeunload", handleBeforeUnload);
		return () => window.removeEventListener("beforeunload", handleBeforeUnload);
	}, [dirty]);

	const busy = isCaptureBusy(state);
	const busyRef = useRef(busy);
	useEffect(() => {
		busyRef.current = busy;
	}, [busy]);
	const sourceKind = settings.source;
	const selectionAvailable =
		selectedDeviceId === "" ||
		!labeled ||
		devices.some((device) => device.deviceId === selectedDeviceId);
	const effectiveDeviceId = selectionAvailable ? selectedDeviceId : "";
	const deviceFallbackNotice =
		sourceKind === "mic" && !selectionAvailable ? "所选麦克风已不可用，已切换回系统默认。" : null;

	const handleStart = () => {
		setDraft(null);
		setExportedCount(null);
		setSessionStartedAt(Date.now());
		inferenceStart();
		start(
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

	const handleInstalled = useCallback(
		(records: InstalledRecords) => {
			refreshInstalled();
			if (busyRef.current || !hasInstalledStreaming(records)) return;
			inferenceLoad();
		},
		[inferenceLoad, refreshInstalled],
	);

	const ready = inference.state === "ready";
	const streamingName = inference.models.streaming
		? BUNDLE_BY_KEY[inference.models.streaming].name
		: "流式模型";
	const refineName = inference.models.refine
		? BUNDLE_BY_KEY[inference.models.refine].name
		: "复核模型";
	const tourAvailable = inference.state === "unavailable" || ready;
	const handleTourClick = () => {
		if (inference.state === "unavailable") {
			setInstallTourRequest((count) => count + 1);
			return;
		}
		if (ready) startTour({ phase: "main", steps: buildMainSteps() });
	};

	return (
		<main className="mx-auto flex h-full w-full max-w-4xl flex-col gap-3 px-4 py-4 sm:px-6 sm:py-5">
			<h1 className="sr-only">实时字幕</h1>
			<header className="flex shrink-0 flex-col gap-3 rounded-2xl border bg-card/70 p-3.5 shadow-sm backdrop-blur">
				<div className="flex flex-wrap items-end gap-3">
					<div
						data-tour={TOUR_ANCHORS.sourceSelect}
						className="flex w-full min-w-0 flex-wrap gap-3 sm:w-auto"
					>
						<div className="w-full min-w-0 sm:w-60">
							<SourceSelect value={sourceKind} disabled={busy} onChange={setSource} />
						</div>
						{sourceKind === "mic" && (
							<div className="w-full min-w-0 sm:w-64">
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
									onChange={setSoftwareAec}
								/>
							</div>
						)}
					</div>
					<div className="flex flex-wrap items-center gap-2 pb-0.5">
						<Button
							type="button"
							data-tour={TOUR_ANCHORS.startCaption}
							className="bg-amber-500 text-zinc-950 shadow-sm hover:bg-amber-400 dark:bg-amber-400 dark:hover:bg-amber-300"
							onClick={handleStart}
							disabled={busy || !ready}
							title={ready ? undefined : "引擎尚未就绪"}
						>
							<MicIcon data-icon="inline-start" />
							开始字幕
						</Button>
						<Button
							type="button"
							variant="outline"
							onClick={stop}
							disabled={state !== "running" && state !== "requesting"}
						>
							<SquareIcon data-icon="inline-start" />
							{state === "requesting" ? "取消" : "停止"}
						</Button>
						<StatusBadge state={state} source={sourceKind} />
						{state === "running" &&
							(sourceKind === "display" ? (
								<DigitalSourceBadge />
							) : settings.softwareAec ? (
								<SoftwareAecBadge stats={aecStats} />
							) : (
								<AecBadge mode={echoCancellation} />
							))}
						<ModeBadge mode={inference.mode} ready={ready} />
					</div>
					<div className="ml-auto flex w-56 items-end gap-2">
						<VolumeMeter analyser={analyser} active={state === "running"} />
						<Button
							type="button"
							variant="ghost"
							size="icon-sm"
							aria-label="使用引导"
							title={tourAvailable ? "使用引导" : "引擎就绪后可查看引导"}
							disabled={!tourAvailable}
							onClick={handleTourClick}
						>
							<HelpCircleIcon />
						</Button>
						<Button
							type="button"
							data-tour={TOUR_ANCHORS.settingsToggle}
							variant={settingsOpen ? "secondary" : "ghost"}
							size="icon-sm"
							aria-label="设置"
							title="设置"
							aria-expanded={settingsOpen}
							onClick={() => setSettingsOpen((open) => !open)}
						>
							<SettingsIcon />
						</Button>
					</div>
				</div>
				{ready && (
					<p className="text-[11px] text-muted-foreground">
						{inference.mode === "dual"
							? `双轨模式：${streamingName} + VAD 切句 + ${refineName} 复核`
							: inference.mode === "vad"
								? "VAD 模式：按真实停顿切句，未启用复核模型"
								: "纯流式模式：按 7 秒 / 停止硬切，无 VAD、无复核"}
					</p>
				)}
			</header>

			{settingsOpen && (
				<SettingsPanel
					maxWidth={settings.maxWidth}
					source={sourceKind}
					softwareAec={settings.softwareAec}
					onChangeMaxWidth={setMaxWidth}
					records={records}
					disabled={busy || inference.sessionActive}
				/>
			)}

			{error && <ErrorAlert message={error.message} detail={error.detail} code={error.code} />}
			{inference.error && (
				<div className="flex shrink-0 flex-col gap-2">
					<ErrorAlert message={inference.error.message} detail={inference.error.detail} />
					<div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
						<span>引擎故障，已停止采集；已有字幕保留，仍可导出。</span>
						<Button type="button" size="sm" variant="outline" onClick={() => inferenceLoad()}>
							重新加载引擎
						</Button>
					</div>
				</div>
			)}
			{inference.state === "loading" && (
				<p className="flex items-center gap-2 text-xs text-muted-foreground">
					<Spinner className="size-3.5" />
					正在加载引擎（首次约需数十秒，请勿关闭页面）…
				</p>
			)}
			{notice && <p className="text-xs text-muted-foreground">{notice}</p>}
			{inference.notice && <p className="text-xs text-muted-foreground">{inference.notice}</p>}
			{deviceFallbackNotice && (
				<p className="text-xs text-muted-foreground">{deviceFallbackNotice}</p>
			)}
			{isolated === false && (
				<div className="shrink-0 rounded-xl border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
					当前页面未处于跨源隔离环境（缺少 COOP/COEP 响应头），WASM
					多线程不可用，已回退单线程，推理性能会下降。
				</div>
			)}
			{ready && inference.mode !== "dual" && (
				<div className="flex shrink-0 flex-wrap items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
					<span>
						{inference.mode === "vad"
							? "未启用复核模型：字幕无标点、无整段复核。"
							: "未安装 VAD / 复核模型：字幕按 7s 硬切，无标点。"}
					</span>
					<Button
						type="button"
						size="sm"
						variant="ghost"
						className="h-auto px-1 text-xs text-amber-700 underline dark:text-amber-400"
						onClick={onOpenModels}
					>
						去安装
					</Button>
				</div>
			)}

			{draft && (
				<div className="flex shrink-0 flex-wrap items-center gap-2 rounded-xl border border-dashed bg-card/40 px-3 py-2 text-xs text-muted-foreground">
					<span>
						有上次会话草稿（{draft.lines.length} 行 ·{" "}
						{new Date(draft.savedAt).toLocaleString("zh-CN")}）。
					</span>
					<Button type="button" size="sm" variant="outline" onClick={handleRestore}>
						恢复
					</Button>
					<Button type="button" size="sm" variant="ghost" onClick={handleClearDraft}>
						清除
					</Button>
				</div>
			)}

			{inference.state === "unavailable" ? (
				<OnboardingPanel
					onInstalled={handleInstalled}
					onOpenModels={onOpenModels}
					tourRequest={installTourRequest}
				/>
			) : (
				<CaptionView lines={inference.lines} streaming={inference.streaming} />
			)}

			<footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-0.5">
				<CaptionExportBar
					lines={inference.lines}
					sessionStartedAt={sessionStartedAt}
					onExported={() => setExportedCount(exportableCount)}
				/>
				{sessionStartedAt !== null && (
					<span className="text-xs text-muted-foreground">
						会话开始于 {new Date(sessionStartedAt).toLocaleString("zh-CN")}
					</span>
				)}
			</footer>
		</main>
	);
}
