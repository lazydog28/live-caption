import type { DriveStep } from "driver.js";

import type { BundleKey } from "@/model/manifest";

/** 引导步骤锚点：组件写 data-tour，步骤用选择器定位，避免拼写漂移。 */
export const TOUR_ANCHORS = {
	onboardingPanel: "onboarding-panel",
	bundleStreaming: "bundle-streaming",
	bundleVad: "bundle-vad",
	offlineStatus: "offline-status",
	modelsLink: "models-link",
	deviceSelect: "device-select",
	startCaption: "start-caption",
	captionView: "caption-view",
	settingsToggle: "settings-toggle",
	exportBar: "export-bar",
} as const;

export function tourSelector(anchor: string): string {
	return `[data-tour="${anchor}"]`;
}

export function bundleTourAnchor(key: BundleKey): string {
	return `bundle-${key}`;
}

/** 安装阶段：未装基础包时在 OnboardingPanel 内展示。 */
export function buildInstallSteps(): DriveStep[] {
	return [
		{
			element: tourSelector(TOUR_ANCHORS.onboardingPanel),
			popover: {
				title: "欢迎使用本地实时字幕",
				description:
					"首次使用需先在浏览器本地安装模型：基础包约 227MB，VAD 与复核包可选。音频与模型只在浏览器内处理，不上传；下载后可离线使用。",
			},
		},
		{
			element: tourSelector(TOUR_ANCHORS.bundleStreaming),
			popover: {
				title: "先安装实时基础包",
				description:
					"实时基础包是开始出字的前提。可点击「从 ModelScope 下载」（支持断点续传），或点击「从本地目录导入」使用已下载的模型文件。",
			},
		},
		{
			element: tourSelector(TOUR_ANCHORS.bundleVad),
			popover: {
				title: "可选：VAD 与复核包",
				description:
					"VAD 包按停顿切句，复核包补标点与数字规整；未安装时自动降级。之后可在「模型管理」补装或删除。",
			},
		},
		{
			element: tourSelector(TOUR_ANCHORS.offlineStatus),
			popover: {
				title: "离线可用与持久化",
				description:
					"应用壳与模型都保存在本地，装好后断网也能打开；若浏览器未启用存储持久化，可点击「申请持久化」降低空间紧张时被清理的风险。",
			},
		},
		{
			element: tourSelector(TOUR_ANCHORS.modelsLink),
			popover: {
				title: "模型管理入口",
				description:
					"删除、导出、配额与重新下载都在「模型管理」。注意：下载过程中切换页面会中断当前下载，建议等安装完成后再前往。",
			},
		},
	];
}

/** 主界面阶段：引擎就绪后在字幕页展示。 */
export function buildMainSteps(): DriveStep[] {
	return [
		{
			element: tourSelector(TOUR_ANCHORS.deviceSelect),
			popover: {
				title: "选择麦克风",
				description:
					"默认使用系统默认麦克风；首次授权后才会显示具体设备名称。开始录音后不能切换设备，需要先停止。",
			},
		},
		{
			element: tourSelector(TOUR_ANCHORS.startCaption),
			popover: {
				title: "开始字幕",
				description:
					"点击「开始字幕」后，浏览器会请求麦克风权限；允许后即可在本地实时识别，音频不会上传。",
			},
		},
		{
			element: tourSelector(TOUR_ANCHORS.captionView),
			popover: {
				title: "实时字幕区",
				description:
					"说话时流式文本会高亮显示；停顿后按 VAD 切句，装好复核包后会补全标点与数字规整。列表会自动跟随最新内容。",
			},
		},
		{
			element: tourSelector(TOUR_ANCHORS.settingsToggle),
			popover: {
				title: "字幕行宽设置",
				description: "点击设置图标展开设置面板，可按需要调整字幕行宽（可见宽度 10–100）。",
			},
		},
		{
			element: tourSelector(TOUR_ANCHORS.exportBar),
			popover: {
				title: "导出与复制",
				description:
					"有字幕后可导出 SRT / VTT / TXT 或复制全文；没有可导出内容时按钮暂不可用。停止录音后也可导出。",
			},
		},
	];
}
