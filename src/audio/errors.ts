import type { CaptureError, CaptureErrorCode } from "@/audio/types";

import { describeError } from "../../workers/ort/errors";

const MESSAGES: Record<CaptureErrorCode, string> = {
	unsupported: "当前浏览器不支持麦克风采音，请用新版 Chrome 或 Edge 打开。",
	"insecure-context": "当前页面不是安全上下文（需 HTTPS 或 localhost），无法采集音频。",
	"not-allowed": "未获得麦克风权限。请在地址栏权限设置里允许麦克风后重试。",
	"not-found": "没有找到可用的麦克风，请检查设备连接后重新选择。",
	"not-readable": "麦克风被其他应用占用或无法读取，请关闭占用程序后重试。",
	"display-unsupported": "当前浏览器不支持共享标签页/屏幕音频，请用新版桌面 Chrome 或 Edge 打开。",
	"no-audio-track": "未共享音频。请在共享选择器中勾选「分享标签页音频」或「分享系统音频」后重试。",
	"display-failed": "无法获取共享音频，请重新选择要共享的标签页或屏幕后重试。",
	"no-reference-audio":
		"未共享音频参考。请在共享弹窗中选择正在播放声音的标签页并勾选「分享标签页音频」，或选择整个屏幕并勾选「分享系统音频」后重试。",
	"aec-failed": "软件回声消除初始化或运行失败。请改用普通麦克风或标签页/屏幕音频来源，或刷新重试。",
	"sample-rate": "浏览器无法以 16kHz 启动采音，请更换设备或用新版 Chrome/Edge 重试。",
	worklet: "采音组件加载失败，请刷新页面重试。",
	processor: "采音中断了，已收到的内容仍会保留。",
	"flush-timeout": "采音收尾超时，已收到的内容仍会保留。",
	unknown: "采集失败，请检查权限与共享设置后重试。",
};

export function captureError(code: CaptureErrorCode, detail?: string): CaptureError {
	return { code, message: MESSAGES[code], detail };
}

/** 出错阶段用于区分同名 DOMException 的语义（麦克风、共享音频、采样率、worklet）。 */
export type CaptureStage = "microphone" | "display" | "audio-context" | "worklet";

export function normalizeCaptureError(
	error: unknown,
	stage: CaptureStage = "microphone",
): CaptureError {
	const detail = describeError(error);
	if (stage === "display" && error instanceof TypeError) {
		return captureError("display-failed", detail);
	}
	if (!(error instanceof DOMException)) return captureError("unknown", detail);
	switch (error.name) {
		case "NotAllowedError":
		case "SecurityError":
			// 只有采音阶段才代表权限；自动播放策略拒绝 resume 属于其他原因。
			if (stage === "microphone") return captureError("not-allowed", detail);
			return captureError(stage === "display" ? "display-failed" : "unknown", detail);
		case "NotFoundError":
		case "OverconstrainedError":
			if (stage === "microphone") return captureError("not-found", detail);
			return captureError(stage === "display" ? "display-failed" : "unknown", detail);
		case "NotReadableError":
		case "AbortError":
			if (stage === "microphone") return captureError("not-readable", detail);
			return captureError(stage === "display" ? "display-failed" : "unknown", detail);
		case "NotSupportedError":
			// AudioContext 拒绝 16kHz 才是采样率问题；AudioWorkletNode 构造失败归入 worklet。
			if (stage === "worklet") return captureError("worklet", detail);
			if (stage === "display") return captureError("display-unsupported", detail);
			return captureError("sample-rate", detail);
		default:
			return captureError("unknown", detail);
	}
}
