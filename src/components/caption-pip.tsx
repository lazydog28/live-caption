import { PictureInPicture2Icon } from "lucide-react";
import {
	memo,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
	type RefObject,
} from "react";
import { createPortal, flushSync } from "react-dom";

import { isCaptureBusy, type CaptureState } from "@/audio/types";
import { visibleLines } from "@/caption/lines";
import type { StreamingSnapshot } from "@/caption/model";
import type { CaptionLine } from "@/caption/types";
import { Button } from "@/components/ui/button";
import type { CaptionWindowKind } from "@/lib/caption-window";
import { CaptionWindowController, type CaptionWindowError } from "@/lib/caption-window-controller";

export interface CaptionPipProps {
	lines: readonly CaptionLine[];
	streaming: StreamingSnapshot;
	captureState: CaptureState;
	hasSession: boolean;
	paused: boolean;
	onStop: () => void;
	onOpenChange: (open: boolean) => void;
}

type PipHost = CaptionWindowKind | "inline";

interface PipStatus {
	text: string;
	recording: boolean;
}

function resolveStatus(
	captureState: CaptureState,
	hasSession: boolean,
	paused: boolean,
): PipStatus {
	if (paused) return { text: "转写已暂停，请查看主页面提示", recording: false };
	switch (captureState) {
		case "requesting":
			return { text: "正在准备收音…", recording: false };
		case "running":
			return { text: "正在收音", recording: true };
		case "stopping":
			return { text: "正在补完字幕…", recording: false };
		case "error":
			return { text: "收音出错，请查看主页面提示", recording: false };
		case "idle":
			return {
				text: hasSession ? "本次字幕已结束" : "等待开始收音",
				recording: false,
			};
	}
}

interface CaptionPipContentProps {
	lines: readonly CaptionLine[];
	streaming: StreamingSnapshot;
	captureState: CaptureState;
	hasSession: boolean;
	paused: boolean;
	host: PipHost;
	opening: boolean;
	error: CaptionWindowError | null;
	onStop: () => void;
	onRetry: () => void;
	onReturn: () => void;
}

function CaptionPipContent({
	lines,
	streaming,
	captureState,
	hasSession,
	paused,
	host,
	opening,
	error,
	onStop,
	onRetry,
	onReturn,
}: CaptionPipContentProps) {
	const stageRef = useRef<HTMLDivElement>(null);
	const inline = host === "inline";
	const committed = useMemo(() => visibleLines(lines), [lines]);
	const hasStreaming = streaming.text !== "";
	const current = hasStreaming ? streaming.text : (committed[committed.length - 1]?.text ?? "");
	const previous = useMemo(
		() => (hasStreaming ? committed.slice(-2) : committed.slice(-3, -1)),
		[committed, hasStreaming],
	);
	const status = resolveStatus(captureState, hasSession, paused);
	const stopping = captureState === "stopping";
	const stopVisible = isCaptureBusy(captureState);
	const stopLabel = captureState === "requesting" ? "取消" : stopping ? "正在补完…" : "停止收音";

	useLayoutEffect(() => {
		const stage = stageRef.current;
		if (stage) stage.scrollTop = stage.scrollHeight;
	}, [previous, current]);

	return (
		<section
			className={`caption-pip ${inline ? "caption-pip-inline" : "caption-pip-window-content"}`}
			aria-label="画中画字幕"
		>
			<header className="caption-pip-header">
				<span className={`caption-pip-status${status.recording ? " is-recording" : ""}`}>
					{status.text}
				</span>
				<div className="caption-pip-actions">
					{inline && (
						<button
							type="button"
							className="caption-pip-button"
							disabled={opening}
							onClick={onRetry}
						>
							{opening ? "正在打开…" : "重试独立窗口"}
						</button>
					)}
					{stopVisible && (
						<button
							type="button"
							className="caption-pip-button"
							disabled={stopping}
							onClick={onStop}
						>
							{stopLabel}
						</button>
					)}
					<button type="button" className="caption-pip-button" onClick={onReturn}>
						{inline ? "收起字幕" : "返回主页面"}
					</button>
				</div>
			</header>
			<div
				ref={stageRef}
				className="caption-pip-stage"
				role="log"
				aria-label="实时字幕"
				aria-live="polite"
				aria-relevant="additions text"
			>
				<div className="caption-pip-lines">
					{previous.map((line) => (
						<p className="caption-pip-previous" key={line.id}>
							{line.text}
						</p>
					))}
					<p className={`caption-pip-current${current === "" ? " is-empty" : ""}`}>
						{current === "" ? "开始收音后，字幕会显示在这里" : current}
					</p>
				</div>
			</div>
			{inline && error && (
				<div className="caption-pip-error" role="alert">
					<p>{error.message}</p>
					<details>
						<summary>查看详情</summary>
						<pre>{error.detail}</pre>
					</details>
				</div>
			)}
			<footer className="caption-pip-footer">
				<span>请保持主页面打开 · 关闭小窗不影响收音</span>
				{inline && <span>页面内小窗 · 可拖动右下角调整大小</span>}
				{host === "popup" && <span>普通窗口不会自动置顶</span>}
			</footer>
		</section>
	);
}

interface CaptionPipTriggerProps {
	controller: CaptionWindowController;
	buttonRef: RefObject<HTMLButtonElement | null>;
	opening: boolean;
	visible: boolean;
}

const CaptionPipTrigger = memo(function CaptionPipTrigger({
	controller,
	buttonRef,
	opening,
	visible,
}: CaptionPipTriggerProps) {
	const label = opening ? "正在打开…" : visible ? "查看画中画" : "画中画";
	return (
		<Button
			ref={buttonRef}
			type="button"
			variant="outline"
			size="sm"
			disabled={opening}
			title="在其他标签页或应用中查看实时字幕"
			onClick={() => {
				// 先同步提交「正在打开」反馈，再申请浏览器窗口；部分内置浏览器会延迟原生窗口调用。
				flushSync(() => {
					void controller.open();
				});
			}}
		>
			<PictureInPicture2Icon data-icon="inline-start" />
			{label}
		</Button>
	);
});

/**
 * 画中画字幕窗口入口 + 独立窗口 / 页内小窗 Portal。
 * 窗口只镜像主页面已有字幕状态，不持有字幕副本，关闭窗口不打断收音。
 */
export function CaptionPip({
	lines,
	streaming,
	captureState,
	hasSession,
	paused,
	onStop,
	onOpenChange,
}: CaptionPipProps) {
	const [controller] = useState(() => new CaptionWindowController());
	const triggerRef = useRef<HTMLButtonElement>(null);
	const hadFloatingRef = useRef(false);
	const snapshot = useSyncExternalStore(
		controller.subscribe,
		controller.getSnapshot,
		controller.getSnapshot,
	);
	const visible = snapshot.floating !== null || snapshot.inlineOpen;

	useEffect(() => {
		controller.attach();
		return () => controller.dispose();
	}, [controller]);

	useEffect(() => {
		onOpenChange(visible);
	}, [onOpenChange, visible]);

	useEffect(() => {
		const hasFloating = snapshot.floating !== null;
		if (hadFloatingRef.current && !hasFloating) triggerRef.current?.focus();
		hadFloatingRef.current = hasFloating;
	}, [snapshot.floating]);

	const openWindow = () => {
		flushSync(() => {
			void controller.open();
		});
	};

	const returnToPage = () => {
		const hadFloating = snapshot.floating !== null;
		controller.returnToPage();
		if (!hadFloating) triggerRef.current?.focus();
	};

	const portalTarget =
		snapshot.floating?.root ??
		(snapshot.inlineOpen && typeof document !== "undefined" ? document.body : null);
	const host: PipHost = snapshot.floating?.kind ?? "inline";

	return (
		<>
			<CaptionPipTrigger
				controller={controller}
				buttonRef={triggerRef}
				opening={snapshot.opening}
				visible={visible}
			/>
			{portalTarget !== null &&
				createPortal(
					<CaptionPipContent
						lines={lines}
						streaming={streaming}
						captureState={captureState}
						hasSession={hasSession}
						paused={paused}
						host={host}
						opening={snapshot.opening}
						error={snapshot.error}
						onStop={onStop}
						onRetry={openWindow}
						onReturn={returnToPage}
					/>,
					portalTarget,
				)}
		</>
	);
}
