import type { DriveStep } from "driver.js";

import type { BundleKey } from "@/model/manifest";

/** 引导步骤锚点：组件写 data-tour，步骤用选择器定位，避免拼写漂移。 */
export const TOUR_ANCHORS = {
	onboardingPanel: "onboarding-panel",
	bundleStreaming: "bundle-voxnexus-streaming",
	bundleRefine: "bundle-voxnexus-offline",
	bundleVad: "bundle-vad",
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

export function bundleTourAnchor(key: BundleKey): string {
	return `bundle-${key}`;
}

/** 安装阶段：未装任何流式模型时在 OnboardingPanel 内展示。 */
export function buildInstallSteps(): DriveStep[] {
	return [
		{
			element: tourSelector(TOUR_ANCHORS.onboardingPanel),
			popover: {
				title: "欢迎使用本地实时字幕",
				description:
					"首次使用需先在浏览器本地安装模型：推荐 VoxNexus 轻量族（流式约 28MB + 非流式约 32MB，共用 VAD）；FunASR 经典族为可选替代。音频与模型只在浏览器内处理，不上传；下载后可离线使用。",
			},
		},
		{
			element: tourSelector(TOUR_ANCHORS.bundleStreaming),
			popover: {
				title: "先安装流式模型（推荐 VoxNexus）",
				description:
					"流式模型是开始出字的前提。VoxNexus 流式识别包约 28MB，需先在卡片上方填写 ModelScope 读取令牌（仅保存在本浏览器）；也可以点击「从本地目录导入」使用已下载的模型文件。",
			},
		},
		{
			element: tourSelector(TOUR_ANCHORS.bundleRefine),
			popover: {
				title: "可选：非流式复核与 VAD",
				description:
					"VoxNexus 非流式复核包约 32MB，按句末停顿整段复核并补标点；安装时会自动带上共用的 FSMN-VAD 切句包。未安装复核模型时自动降级为仅流式 / VAD 切句。",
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
					"切换当前模型、删除、导出、配额与重新下载都在「模型管理」。注意：下载过程中切换页面会中断当前下载，建议等安装完成后再前往。",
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
				description:
					"麦克风用于线下课堂或现场说话；需要消除外放视频/音频回声时，可勾选麦克风下方的「消除外放回声（软件 AEC）」，并在开始时共享播放声音的标签页或系统音频作参考。线上网课/会议只需字幕时可改选「标签页或屏幕音频」。收音开始后不能切换来源、设备或开关，需要先停止。",
			},
		},
		{
			element: tourSelector(TOUR_ANCHORS.startCaption),
			popover: {
				title: "开始字幕",
				description:
					"点击「开始字幕」后，麦克风会请求权限；数字音源会弹出共享选择器（需勾选「分享标签页音频」或「分享系统音频」）；开启软件 AEC 时会先弹出共享选择器获取参考音频再请求麦克风。允许后即可在本地实时识别，音频不会上传。",
			},
		},
		{
			element: tourSelector(TOUR_ANCHORS.captionView),
			popover: {
				title: "实时字幕区",
				description:
					"说话或播放时流式文本会高亮显示；停顿后按 VAD 切句，装有复核模型时会对整段复核并改写定稿。列表会自动跟随最新内容。",
			},
		},
		{
			element: tourSelector(TOUR_ANCHORS.settingsToggle),
			popover: {
				title: "字幕行宽与模型切换",
				description:
					"点击设置图标展开设置面板，可调整字幕行宽（可见宽度 10–100），并在已安装的流式 / 复核模型之间切换。",
			},
		},
		{
			element: tourSelector(TOUR_ANCHORS.exportBar),
			popover: {
				title: "导出与复制",
				description:
					"有字幕后可导出 SRT / VTT / TXT 或复制全文；没有可导出内容时按钮暂不可用。停止收音后也可导出。",
			},
		},
	];
}
