// 独立字幕窗口的获取、文档准备与样式：优先 Document PiP，其次普通弹窗；
// 两级都失败时由调用方回退页内悬浮小窗。

import { isRecord } from "@/lib/guards";

interface DocumentPictureInPictureApi {
	requestWindow(options: { width: number; height: number }): Promise<Window>;
}

export type CaptionWindowKind = "pip" | "popup";

export interface CaptionWindowHandle {
	window: Window;
	kind: CaptionWindowKind;
}

const WINDOW_WIDTH = 720;
const WINDOW_HEIGHT = 360;
/** 部分浏览器公开了 Document PiP 却不出窗口；超时后继续走弹窗回退。 */
const PIP_TIMEOUT_MS = 1500;

function isDocumentPipApi(value: unknown): value is DocumentPictureInPictureApi {
	return isRecord(value) && "requestWindow" in value && typeof value.requestWindow === "function";
}

function readDocumentPip(host: Window): DocumentPictureInPictureApi | null {
	if (!("documentPictureInPicture" in host)) return null;
	const api: unknown = host.documentPictureInPicture;
	return isDocumentPipApi(api) ? api : null;
}

async function requestPipWindow(api: DocumentPictureInPictureApi): Promise<Window | null> {
	let expired = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		const request = api.requestWindow({ width: WINDOW_WIDTH, height: WINDOW_HEIGHT });
		// 超时后迟到的窗口必须关闭，避免脱离 React 树后留下空白窗。
		void request.then(
			(late) => {
				if (expired) late.close();
			},
			() => undefined,
		);
		const target = await Promise.race([
			request,
			new Promise<null>((resolve) => {
				timer = setTimeout(() => {
					expired = true;
					resolve(null);
				}, PIP_TIMEOUT_MS);
			}),
		]);
		return target;
	} catch {
		return null;
	} finally {
		if (timer !== undefined) clearTimeout(timer);
	}
}

function openPopupWindow(host: Window): CaptionWindowHandle {
	const target = host.open("", "_blank", `popup,width=${WINDOW_WIDTH},height=${WINDOW_HEIGHT}`);
	if (target === null) {
		throw new Error("字幕窗口被拦截了，请允许此页面打开弹窗后重试。");
	}
	if (target === host || target.closed) {
		throw new Error("浏览器没有提供独立窗口，已保留主页面。");
	}
	return { window: target, kind: "popup" };
}

/**
 * 申请独立字幕窗口。必须在点击事件同步栈内调用：没有 Document PiP 时会在返回 Promise 前
 * 同步调用 window.open，避免被浏览器当成自动弹窗拦截。
 */
export async function openCaptionWindow(): Promise<CaptionWindowHandle> {
	const host = window;
	const pip = readDocumentPip(host);
	if (pip !== null) {
		const target = await requestPipWindow(pip);
		if (target !== null) return { window: target, kind: "pip" };
	}
	return openPopupWindow(host);
}

/** 按需加载画中画自包含样式，不进入主样式表与启动路径。 */
export async function loadCaptionStyles(): Promise<string> {
	const module = await import("@/styles/caption-pip.css?inline");
	return module.default;
}

function appendCaptionStyles(doc: Document, css: string): HTMLStyleElement {
	const style = doc.createElement("style");
	style.textContent = css;
	doc.head.append(style);
	return style;
}

/** 页内小窗与主文档共用文档；样式只注入一次。 */
export function ensureCaptionStyles(doc: Document, css: string): void {
	if (doc.querySelector("style[data-caption-pip]") !== null) return;
	appendCaptionStyles(doc, css).dataset.captionPip = "";
}

/** 准备独立窗口文档：内联自包含样式，避免独立窗口加载外链 stylesheet 失败导致首帧无样式。 */
export function prepareCaptionWindow(target: Window, css: string): HTMLElement {
	const doc = target.document;
	doc.title = "实时字幕 · 画中画";
	doc.documentElement.lang = document.documentElement.lang || "zh-CN";
	doc.documentElement.className = "caption-pip-document";
	appendCaptionStyles(doc, css);
	doc.body.className = "caption-pip-window";
	const root = doc.createElement("div");
	root.id = "caption-pip-root";
	doc.body.replaceChildren(root);
	return root;
}
