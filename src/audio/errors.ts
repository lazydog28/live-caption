import type { CaptureError, CaptureErrorCode } from "@/audio/types";

import { describeError } from "../../workers/ort/errors";

const MESSAGES: Record<CaptureErrorCode, string> = {
	unsupported: "当前浏览器不支持录音，请用新版 Chrome 或 Edge 打开。",
	"insecure-context": "当前页面不是安全上下文（需 HTTPS 或 localhost），无法访问麦克风。",
	"not-allowed": "未获得麦克风权限。请在地址栏权限设置里允许麦克风后重试。",
	"not-found": "没有找到可用的麦克风，请检查设备连接后重新选择。",
	"not-readable": "麦克风被其他应用占用或无法读取，请关闭占用程序后重试。",
	"sample-rate": "浏览器无法以 16kHz 启动录音，请更换设备或用新版 Chrome/Edge 重试。",
	worklet: "录音组件加载失败，请刷新页面重试。",
	processor: "录音中断了，已录内容仍可试听。",
	"flush-timeout": "录音收尾超时，已录内容仍可试听。",
	unknown: "录音失败，请检查设备和浏览器权限后重试。",
};

export function captureError(code: CaptureErrorCode, detail?: string): CaptureError {
	return { code, message: MESSAGES[code], detail };
}

/** 出错阶段用于区分同名 DOMException 的语义（权限、设备、采样率、worklet）。 */
export type CaptureStage = "microphone" | "audio-context" | "worklet";

export function normalizeCaptureError(
	error: unknown,
	stage: CaptureStage = "microphone",
): CaptureError {
	const detail = describeError(error);
	if (!(error instanceof DOMException)) return captureError("unknown", detail);
	switch (error.name) {
		case "NotAllowedError":
		case "SecurityError":
			// 只有采音阶段才代表麦克风权限；自动播放策略拒绝 resume 属于其他原因。
			return captureError(stage === "microphone" ? "not-allowed" : "unknown", detail);
		case "NotFoundError":
		case "OverconstrainedError":
			return captureError(stage === "microphone" ? "not-found" : "unknown", detail);
		case "NotReadableError":
		case "AbortError":
			return captureError(stage === "microphone" ? "not-readable" : "unknown", detail);
		case "NotSupportedError":
			// AudioContext 拒绝 16kHz 才是采样率问题；AudioWorkletNode 构造失败归入 worklet。
			return captureError(stage === "worklet" ? "worklet" : "sample-rate", detail);
		default:
			return captureError("unknown", detail);
	}
}
