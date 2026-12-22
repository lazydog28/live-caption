import type { DriveStep } from "driver.js";

import { formatBytes } from "@/lib/format";
import { FAMILY_META, RECOMMENDED_TOTAL_BYTES } from "@/model/catalog";

const RECOMMENDED_SIZE = formatBytes(RECOMMENDED_TOTAL_BYTES);

/** 引导步骤锚点：组件写 data-tour，步骤用选择器定位，避免拼写漂移。 */
export const TOUR_ANCHORS = {
	onboardingPanel: "onboarding-panel",
	onboardingInstall: "onboarding-install",
	offlineStatus: "offline-status",
	modelsLink: "models-link",
	sourceSelect: "source-select",
	startCaption: "start-caption",
	captionView: "caption-view",
	settingsToggle: "settings-toggle",
	exportBar: "export-bar",
} as const;

export function tourSelector(anchor: string): string {
	return `[data-tour="${anchor}"]`;
}

/** 安装阶段：未装任何流式模型时在 OnboardingPanel 内展示。 */
export function buildInstallSteps(): DriveStep[] {
	return [
		{
			element: tourSelector(TOUR_ANCHORS.onboardingPanel),
			popover: {
				title: "欢迎使用实时字幕",
				description: `先在浏览器本地安装语音模型。推荐 ${FAMILY_META.voxnexus.title}（流式 + 非流式复核 + VAD，共 ${RECOMMENDED_SIZE}）；模型与音频都只在本机处理。`,
			},
		},
		{
			element: tourSelector(TOUR_ANCHORS.onboardingInstall),
			popover: {
				title: "一键安装推荐模型",
				description:
					"点击后自动下载 VoxNexus 非流式复核（含 VAD）与流式模型；安装完成即可直接开始字幕，无需再手动配置。",
			},
		},
		{
			element: tourSelector(TOUR_ANCHORS.modelsLink),
			popover: {
				title: "随时管理模型",
				description: "顶部「模型」可随时打开模型管理，切换、导出、删除模型或从本地目录导入。",
			},
		},
	];
}

/** 主界面阶段：引擎就绪后在字幕页展示。 */
export function buildMainSteps(): DriveStep[] {
	return [
		{
			element: tourSelector(TOUR_ANCHORS.sourceSelect),
			popover: {
				title: "选择声音来源",
				description: "麦克风适合线下课堂；数字音源适合网课与会议。开启软件 AEC 可消除外放回声。",
			},
		},
		{
			element: tourSelector(TOUR_ANCHORS.startCaption),
			popover: {
				title: "开始字幕",
				description: "点击开始并授权后即可实时出字；音频不会上传。",
			},
		},
		{
			element: tourSelector(TOUR_ANCHORS.captionView),
			popover: {
				title: "实时字幕",
				description: "流式文本高亮显示，停顿后切句并由复核模型补标点。",
			},
		},
		{
			element: tourSelector(TOUR_ANCHORS.settingsToggle),
			popover: {
				title: "设置",
				description: "调整字幕行宽、字号、切句与高级解码参数，或切换已安装的流式与复核模型。",
			},
		},
		{
			element: tourSelector(TOUR_ANCHORS.exportBar),
			popover: {
				title: "导出与复制",
				description: "停止后可导出 SRT / VTT / TXT 或复制全文。",
			},
		},
	];
}
