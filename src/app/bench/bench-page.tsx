import { FileAudioIcon, GaugeIcon, MicIcon, SquareIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { isCaptureBusy, SAMPLE_RATE } from "@/audio/types";
import { CaptionExportBar } from "@/components/caption-export-bar";
import { CaptionView } from "@/components/caption-view";
import { DeviceSelect } from "@/components/device-select";
import { EngineLoadStatus } from "@/components/engine-state";
import { ErrorAlert } from "@/components/error-alert";
import { OutputText } from "@/components/output-text";
import { SignatureTable } from "@/components/signature-table";
import { Stat } from "@/components/stat";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useAudioCapture } from "@/hooks/use-audio-capture";
import { useAudioInputs } from "@/hooks/use-audio-inputs";
import { formatBytes, formatMs } from "@/lib/format";
import { BUNDLE_BY_KEY, totalBytes } from "@/model/manifest";

import { ChunkStatsPanel } from "./chunk-stats";
import type { BenchLive, BenchMode, BenchSummary, BenchThreads, UseBenchResult } from "./use-bench";
import { useBench } from "./use-bench";
import { useWavRetention, type WavRetention } from "./use-wav-retention";
import { WavPlayer } from "./wav-player";

const THREAD_OPTIONS: readonly BenchThreads[] = [1, 2, 4];

function formatRtf(value: number | null): string {
	return value === null ? "—" : `${value.toFixed(2)}×`;
}

function LiveGrid({ live }: { live: BenchLive }) {
	return (
		<div className="grid grid-cols-2 gap-2.5 text-sm sm:grid-cols-4">
			<Stat label="已喂块" value={String(live.chunks)} />
			<Stat label="result 事件" value={String(live.results)} />
			<Stat label="encoder 帧" value={String(live.frames)} />
			<Stat label="最近耗时" value={formatMs(live.lastMs, 1)} />
		</div>
	);
}

function SummaryGrid({ summary, threads }: { summary: BenchSummary; threads: BenchThreads }) {
	// 门槛只定义 1 / 4 线程；2 线程不参与验收，按 1 线程门槛参考。
	const gate = threads === 4 ? 0.35 : 0.7;
	const gateThreads = threads === 4 ? "4 线程" : threads === 1 ? "1 线程" : "2 线程参考 1 线程门槛";
	return (
		<div className="flex flex-col gap-2.5">
			<div className="grid grid-cols-2 gap-2.5 text-sm sm:grid-cols-4">
				<Stat
					label="p50 / p95"
					value={`${formatMs(summary.p50, 1)} / ${formatMs(summary.p95, 1)}`}
				/>
				<Stat
					label="平均 / 最大"
					value={`${formatMs(summary.avg, 1)} / ${formatMs(summary.max, 1)}`}
				/>
				<Stat
					label="RTF（引擎）"
					value={formatRtf(summary.rtfWorker)}
					warning={summary.rtfWorker !== null && summary.rtfWorker > gate}
				/>
				<Stat label="RTF（墙钟）" value={formatRtf(summary.rtfWall)} />
				<Stat label="首字延迟" value={formatMs(summary.firstTextMs, 0)} />
				<Stat label="音频时长" value={`${(summary.audioMs / 1000).toFixed(1)} s`} />
				<Stat
					label="内存峰值"
					value={summary.memoryPeak !== null ? formatBytes(summary.memoryPeak) : "—"}
				/>
				<Stat label="推理次数" value={String(summary.inferenceCount)} />
			</div>
			<p className="text-xs leading-relaxed text-muted-foreground">
				门槛：RTF（引擎）≤ {gate}（{gateThreads}）· 首字 ≤ 1500 ms · 内存峰值 ≤ 1.5 GB。内存口径：
				{summary.memorySource === "measure-user-agent"
					? "agent cluster（含 worker JS + wasm；采样会触发 GC，间隔 5s）"
					: summary.memorySource === "performance-memory"
						? "performance.memory（仅主线程 JS 堆，口径受限）"
						: "不可用"}
				。
			</p>
		</div>
	);
}

function ResultsCard({ bench }: { bench: UseBenchResult }) {
	const modeLabel =
		bench.phase === "idle" && bench.summary === null
			? "尚未运行"
			: bench.phase === "running"
				? "测量中"
				: bench.phase === "stopping"
					? "收尾中"
					: "最近一次运行";
	return (
		<Card className="bg-card/70 shadow-sm">
			<CardHeader>
				<CardTitle className="flex flex-wrap items-center gap-2 text-base">
					运行结果
					<span className="rounded-full bg-muted px-2 py-0.5 text-xs font-normal text-muted-foreground">
						{modeLabel}
					</span>
				</CardTitle>
				<CardDescription>
					统计口径：每个 encoder 输入一个耗时样本；RTF（引擎）= Σ耗时 / 已接收音频时长。
				</CardDescription>
			</CardHeader>
			<CardContent className="flex flex-col gap-3">
				<LiveGrid live={bench.live} />
				<OutputText text={bench.live.text} />
				{bench.summary && <SummaryGrid summary={bench.summary} threads={bench.threads} />}
			</CardContent>
		</Card>
	);
}

function EngineCard({ bench }: { bench: UseBenchResult }) {
	const busy = bench.phase !== "idle";
	const streamingBundle = bench.models.streaming ? BUNDLE_BY_KEY[bench.models.streaming] : null;
	return (
		<Card className="bg-card/70 shadow-sm">
			<CardHeader>
				<CardTitle className="text-base">引擎</CardTitle>
				<CardDescription>
					加载模型并选择 WASM 线程数；切换线程会重建推理会话。门槛：RTF≤0.7（1 线程）/≤0.35（4
					线程）、首字≤1.5s、内存≤1.5GB。
				</CardDescription>
			</CardHeader>
			<CardContent className="flex flex-col gap-3">
				<EngineLoadStatus
					state={bench.modelState}
					hint={
						streamingBundle
							? `读取「${streamingBundle.name}」（${formatBytes(totalBytes(streamingBundle))}）并建立推理会话。`
							: "未安装流式模型，请先在模型管理安装。"
					}
					onLoad={() => bench.loadEngine(bench.threads)}
				/>
				<div className="flex flex-wrap items-center gap-2">
					<span className="text-xs text-muted-foreground">numThreads</span>
					{THREAD_OPTIONS.map((value) => (
						<Button
							key={value}
							type="button"
							size="sm"
							variant={bench.threads === value ? "secondary" : "outline"}
							disabled={
								busy || bench.modelState === "loading" || bench.modelState === "unavailable"
							}
							onClick={() => bench.loadEngine(value)}
						>
							{value}
						</Button>
					))}
					{bench.ready && (
						<span className="text-xs text-muted-foreground">
							生效 {bench.ready.numThreads} 线程 · crossOriginIsolated{" "}
							{String(bench.ready.crossOriginIsolated)}
						</span>
					)}
				</div>
				{bench.ready && !bench.ready.crossOriginIsolated && (
					<p className="rounded-xl border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
						当前页面未处于跨源隔离环境，多线程 WASM 不可用，已回退单线程。
					</p>
				)}
				{bench.ready && (
					<details className="text-xs">
						<summary className="cursor-pointer text-muted-foreground select-none">会话签名</summary>
						<div className="mt-2 grid gap-2 sm:grid-cols-2">
							<SignatureTable title="encoder" signatures={bench.ready.encoder} />
							<SignatureTable title="decoder" signatures={bench.ready.decoder} />
							{bench.ready.joiner && (
								<SignatureTable title="joiner" signatures={bench.ready.joiner} />
							)}
						</div>
					</details>
				)}
				{bench.error && <ErrorAlert message={bench.error.message} detail={bench.error.detail} />}
				{bench.notice && <p className="text-xs text-muted-foreground">{bench.notice}</p>}
			</CardContent>
		</Card>
	);
}

interface WavCardProps {
	bench: UseBenchResult;
	mode: BenchMode;
	onMode: (mode: BenchMode) => void;
	loopTimes: number;
	onLoopTimes: (times: number) => void;
}

function WavCard({ bench, mode, onMode, loopTimes, onLoopTimes }: WavCardProps) {
	const [fileName, setFileName] = useState<string | null>(null);
	const busy = bench.phase !== "idle";
	const canRun = bench.modelState === "ready" && bench.wav !== null && !busy;
	return (
		<Card className="bg-card/70 shadow-sm">
			<CardHeader>
				<CardTitle className="text-base">WAV 吞吐</CardTitle>
				<CardDescription>
					背靠背喂 600ms 块（不按实时节流）测 RTF；循环前 10s 测稳态。首字口径 = 首个 pcm push →
					首个非空 result。
				</CardDescription>
			</CardHeader>
			<CardContent className="flex flex-col gap-3">
				<Field>
					<FieldLabel htmlFor="bench-wav">WAV 文件</FieldLabel>
					<div className="flex flex-wrap items-center gap-2.5">
						<input
							id="bench-wav"
							type="file"
							accept=".wav,audio/wav"
							className="peer sr-only"
							disabled={busy}
							onChange={(event) => {
								const file = event.target.files?.[0];
								if (file) {
									setFileName(file.name);
									void bench.loadWav(file);
								}
								event.target.value = "";
							}}
						/>
						<label
							htmlFor="bench-wav"
							className={`${buttonVariants({ variant: "outline", size: "sm" })} cursor-pointer peer-focus-visible:ring-3 peer-focus-visible:ring-ring/50 ${busy ? "pointer-events-none opacity-50" : ""}`}
						>
							<FileAudioIcon data-icon="inline-start" />
							{fileName ? "更换 WAV 文件" : "选择 WAV 文件"}
						</label>
						<span className="max-w-64 truncate text-xs text-muted-foreground">
							{fileName ?? "未选择文件"}
						</span>
					</div>
					{bench.wav && (
						<FieldDescription>
							{(bench.wav.durationMs / 1000).toFixed(1)} s · 采样率 {bench.wav.sourceSampleRate} Hz
							→ 16 kHz · {(bench.wav.samples.length / SAMPLE_RATE).toFixed(1)} s
						</FieldDescription>
					)}
				</Field>
				<div className="flex flex-wrap items-center gap-2">
					<Button
						type="button"
						size="sm"
						variant={mode === "single" ? "secondary" : "outline"}
						disabled={busy}
						onClick={() => onMode("single")}
					>
						单遍
					</Button>
					<Button
						type="button"
						size="sm"
						variant={mode === "loop" ? "secondary" : "outline"}
						disabled={busy}
						onClick={() => onMode("loop")}
					>
						循环前 10s
					</Button>
					<span className="flex items-center gap-1 text-xs text-muted-foreground">
						×
						<Input
							type="number"
							min={1}
							max={50}
							value={loopTimes}
							disabled={busy || mode !== "loop"}
							className="h-7 w-16"
							onChange={(event) => {
								const value = Number(event.target.value);
								onLoopTimes(
									Number.isFinite(value) ? Math.max(1, Math.min(50, Math.round(value))) : 1,
								);
							}}
						/>
					</span>
					<Button
						type="button"
						disabled={!canRun}
						onClick={() => void bench.runWav(mode, loopTimes)}
					>
						<GaugeIcon data-icon="inline-start" />
						开始
					</Button>
					<Button
						type="button"
						variant="outline"
						disabled={bench.phase === "idle"}
						onClick={bench.stopRun}
					>
						<SquareIcon data-icon="inline-start" />
						停止
					</Button>
				</div>
				{bench.wavError && (
					<ErrorAlert message={bench.wavError.message} detail={bench.wavError.detail} />
				)}
			</CardContent>
		</Card>
	);
}

interface MicCardProps {
	bench: UseBenchResult;
	onStart: () => void;
	capture: ReturnType<typeof useAudioCapture>;
	retention: WavRetention;
	devices: ReturnType<typeof useAudioInputs>["devices"];
	labeled: boolean;
	refresh: () => void;
	deviceId: string;
	onDeviceId: (deviceId: string) => void;
}

function MicCard({
	bench,
	onStart,
	capture,
	retention,
	devices,
	labeled,
	refresh,
	deviceId,
	onDeviceId,
}: MicCardProps) {
	const captureBusy = isCaptureBusy(capture.state);
	const running = bench.phase !== "idle" || captureBusy;
	return (
		<Card className="bg-card/70 shadow-sm">
			<CardHeader>
				<CardTitle className="text-base">麦克风实时</CardTitle>
				<CardDescription>
					自然实时喂入；RTF（引擎）按已接收音频时长归一，RTF（墙钟）≈1.0 仅参考。
				</CardDescription>
			</CardHeader>
			<CardContent className="flex flex-col gap-3">
				<DeviceSelect
					devices={devices}
					labeled={labeled}
					value={deviceId}
					disabled={running}
					onChange={onDeviceId}
					onRefresh={refresh}
				/>
				<div className="flex flex-wrap items-center gap-2">
					<Button
						type="button"
						disabled={bench.modelState !== "ready" || running}
						onClick={onStart}
					>
						<MicIcon data-icon="inline-start" />
						开始测量
					</Button>
					<Button
						type="button"
						variant="outline"
						onClick={capture.stop}
						disabled={capture.state !== "running" && capture.state !== "requesting"}
					>
						<SquareIcon data-icon="inline-start" />
						停止
					</Button>
					<span className="text-xs text-muted-foreground">
						{capture.state === "running"
							? "录音中"
							: capture.state === "requesting"
								? "等待授权…"
								: capture.state === "stopping"
									? "正在收尾…"
									: "未开始"}
					</span>
				</div>
				<div className="flex flex-col gap-1">
					<div className="flex flex-wrap items-center gap-2">
						<Button
							type="button"
							size="sm"
							variant={bench.captions ? "secondary" : "outline"}
							disabled={
								running || bench.modelState === "loading" || bench.modelState === "unavailable"
							}
							onClick={() => bench.setCaptionsEnabled(!bench.captions)}
						>
							{bench.captions ? "关闭字幕对比" : "开启字幕对比（听感验证）"}
						</Button>
						{bench.captions && bench.ready && (
							<span className="text-xs text-muted-foreground">
								运行于
								{bench.mode === "dual"
									? " 双轨（VAD + 复核模型）"
									: bench.mode === "vad"
										? " VAD 切句（未启用复核）"
										: " 纯流式"}
							</span>
						)}
					</div>
					<p className="text-xs text-muted-foreground">
						开启后精修轨参与推理（需已安装 VAD + 复核包），CPU 争用会使性能数据失真——只用于听感 /
						切句对比。
					</p>
				</div>
				{capture.error && (
					<ErrorAlert message={capture.error.message} detail={capture.error.detail} />
				)}
				{capture.notice && <p className="text-xs text-muted-foreground">{capture.notice}</p>}
				<div className="flex flex-col gap-2">
					<p className="text-sm font-medium">分块统计</p>
					<ChunkStatsPanel
						stats={{
							count: bench.live.chunks,
							bytes: bench.live.bytes,
							samples: bench.live.samples,
							lastIntervalMs: bench.live.lastIntervalMs,
							avgIntervalMs: bench.live.avgIntervalMs,
						}}
					/>
				</div>
				<div className="flex flex-col gap-2">
					<p className="text-sm font-medium">录音回放</p>
					{retention.notice && <p className="text-xs text-muted-foreground">{retention.notice}</p>}
					<WavPlayer recording={retention.recording} onClear={retention.clear} />
				</div>
				{bench.captions && (
					<div className="flex flex-col gap-2">
						<p className="text-sm font-medium">三态字幕（听感对比）</p>
						<div className="flex h-72 flex-col">
							<CaptionView lines={bench.captionLines} streaming={bench.captionStreaming} />
						</div>
						<CaptionExportBar lines={bench.captionLines} sessionStartedAt={bench.runStartedAt} />
					</div>
				)}
			</CardContent>
		</Card>
	);
}

export function BenchPage() {
	const bench = useBench();
	const retention = useWavRetention();
	const { devices, labeled, refresh } = useAudioInputs();
	const [deviceId, setDeviceId] = useState("");
	const [mode, setMode] = useState<BenchMode>("single");
	const [loopTimes, setLoopTimes] = useState(6);
	const { push: pushToEngine, stopRun: stopBenchRun, startMicRun } = bench;
	const { onChunk: retainChunk, begin: beginRetention, encode: encodeRetention } = retention;
	const capture = useAudioCapture({
		onChunk: (chunk) => {
			retainChunk(chunk);
			pushToEngine(chunk);
		},
	});
	const { stop: stopCapture } = capture;

	useEffect(() => {
		if (capture.state === "idle" || capture.state === "error") {
			encodeRetention();
			stopBenchRun();
		}
	}, [capture.state, encodeRetention, stopBenchRun]);

	useEffect(() => {
		if (!bench.notice && !bench.error) return;
		stopCapture();
	}, [bench.notice, bench.error, stopCapture]);

	const handleMicStart = () => {
		if (!startMicRun()) return;
		beginRetention();
		capture.start({ kind: "mic", deviceId: deviceId || undefined });
	};

	return (
		<main className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-4 px-4 py-5 sm:px-6">
			<header className="flex flex-col gap-1.5">
				<h1 className="font-heading text-xl font-semibold tracking-tight">性能 Bench</h1>
				<p className="text-sm leading-relaxed text-muted-foreground">
					WAV 吞吐与麦克风实时吞吐观测：RTF ≤ 0.7（1 线程）/ ≤ 0.35（4 线程）、首字 ≤ 1.5s、内存峰值
					≤ 1.5GB。音频只在浏览器内处理。
				</p>
			</header>

			<EngineCard bench={bench} />
			<ResultsCard bench={bench} />
			<WavCard
				bench={bench}
				mode={mode}
				onMode={setMode}
				loopTimes={loopTimes}
				onLoopTimes={setLoopTimes}
			/>
			<MicCard
				bench={bench}
				onStart={handleMicStart}
				capture={capture}
				retention={retention}
				devices={devices}
				labeled={labeled}
				refresh={refresh}
				deviceId={deviceId}
				onDeviceId={setDeviceId}
			/>
		</main>
	);
}
