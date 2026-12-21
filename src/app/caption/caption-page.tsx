import { HelpCircleIcon, MicIcon, SettingsIcon, SquareIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { buildMainSteps, TOUR_ANCHORS } from "@/app/guided-tour/steps";
import { isCaptureBusy, type CaptureState, type EchoCancellationApplied } from "@/audio/types";
import { exportableLines } from "@/caption/export";
import { CaptionExportBar } from "@/components/caption-export-bar";
import { CaptionView } from "@/components/caption-view";
import { DeviceSelect } from "@/components/device-select";
import { ErrorAlert } from "@/components/error-alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { VolumeMeter } from "@/components/volume-meter";
import type { EngineMode } from "@/engine/dual-track";
import { useAudioInputs } from "@/hooks/use-audio-inputs";
import { useCaptionSettings } from "@/hooks/use-caption-settings";
import { useEngineInference } from "@/hooks/use-engine-inference";
import { useDriverTour, useGuidedTourState } from "@/hooks/use-guided-tour";
import { useMicCapture } from "@/hooks/use-mic-capture";
import { clearCaptionDraft, loadCaptionDraft, type CaptionDraft } from "@/storage/caption-store";

import { OnboardingPanel } from "./onboarding-panel";
import { SettingsPanel } from "./settings-panel";

export interface CaptionPageProps {
	onOpenModels: () => void;
}

const subscribeIsolation = (): (() => void) => () => undefined;
const getIsolationSnapshot = (): boolean | null => window.crossOriginIsolated;
const getIsolationServerSnapshot = (): boolean | null => null;

function StatusBadge({ state }: { state: CaptureState }) {
	if (state === "requesting" || state === "stopping") {
		return (
			<span className="inline-flex items-center gap-1.5 rounded-full border bg-background/60 px-2.5 py-1 text-xs text-muted-foreground">
				<Spinner className="size-3" />
				{state === "requesting" ? "等待授权…" : "正在收尾…"}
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
				录音中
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
	if (!mode || mode === "unknown") return null;
	const system = mode === "system";
	const label = system ? "系统级 AEC" : mode === "browser" ? "浏览器级 AEC · 降级" : "AEC 未启用";
	const title = system
		? "回声消除已在系统级生效：外放的其他应用声音也会被抵消。"
		: mode === "browser"
			? "当前浏览器只抵消自身播放的音频，其他应用外放仍可能被麦克风录入；建议给播放端佩戴耳机。"
			: "回声消除未启用，外放声音会被录入；建议佩戴耳机或降低外放音量。";
	return (
		<span
			title={title}
			className={
				system
					? "inline-flex items-center rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-600 dark:text-emerald-400"
					: "inline-flex items-center rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-700 dark:text-amber-400"
			}
		>
			{label}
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
	const { settings, setMaxWidth } = useCaptionSettings();
	const inference = useEngineInference({ maxWidth: settings.maxWidth });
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

	const { state, error, notice, analyser, echoCancellation, start, stop } = useMicCapture({
		onChunk: inferencePush,
	});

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
	const selectionAvailable =
		selectedDeviceId === "" ||
		!labeled ||
		devices.some((device) => device.deviceId === selectedDeviceId);
	const effectiveDeviceId = selectionAvailable ? selectedDeviceId : "";
	const deviceFallbackNotice = selectionAvailable ? null : "所选麦克风已不可用，已切换回系统默认。";

	const handleStart = () => {
		setDraft(null);
		setExportedCount(null);
		setSessionStartedAt(Date.now());
		inferenceStart();
		start(effectiveDeviceId || undefined);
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

	const handleInstalled = useCallback(() => {
		if (busy) return;
		inferenceLoad();
	}, [busy, inferenceLoad]);

	const ready = inference.state === "ready";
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
					<div data-tour={TOUR_ANCHORS.deviceSelect} className="w-full min-w-0 sm:w-64">
						<DeviceSelect
							devices={devices}
							labeled={labeled}
							value={effectiveDeviceId}
							disabled={busy}
							onChange={setSelectedDeviceId}
							onRefresh={refresh}
						/>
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
						<StatusBadge state={state} />
						{state === "running" && <AecBadge mode={echoCancellation} />}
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
							? "双轨模式：流式实时出字 + VAD 切句 + SenseVoice 整段复核（标点 / 数字规整）"
							: inference.mode === "vad"
								? "VAD 模式：按真实停顿切句，未安装复核包（无标点）"
								: "纯流式模式：按 7 秒 / 停止硬切，无 VAD、无标点"}
					</p>
				)}
			</header>

			{settingsOpen && (
				<SettingsPanel maxWidth={settings.maxWidth} onChangeMaxWidth={setMaxWidth} />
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
							? "未安装复核包：字幕无标点、无整段复核。"
							: "未安装 VAD / 复核包：字幕按 7s 硬切，无标点。"}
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
