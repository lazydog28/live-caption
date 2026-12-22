// 模型 bundle 的展示元信息（图标与一句话说明），引导面板与模型管理页共用。
import { AudioLinesIcon, SparklesIcon, WaypointsIcon } from "lucide-react";

import type { BundleKey } from "@/model/manifest";

export const BUNDLE_ICON: Record<BundleKey, typeof AudioLinesIcon> = {
	streaming: AudioLinesIcon,
	vad: WaypointsIcon,
	sensevoice: SparklesIcon,
	"voxnexus-streaming": AudioLinesIcon,
	"voxnexus-offline": SparklesIcon,
};

export const BUNDLE_HINT: Record<BundleKey, string> = {
	streaming: "流式 Paraformer（encoder + decoder）：边说边出临时字幕。",
	vad: "FSMN-VAD：判断「说完一句」，按真实停顿切句；所有模型族共用，约 0.5MB。",
	sensevoice: "SenseVoiceSmall：句末整段复核，补标点与数字规整；依赖 VAD 包（会一并安装）。",
	"voxnexus-streaming":
		"VoxNexus 流式（Zipformer2 + RNN-T，约 28MiB）：边说边出临时字幕；ModelScope gated 仓库，需读取令牌。",
	"voxnexus-offline":
		"VoxNexus 非流式复核（full-context，约 32MiB）：句末整段复核；依赖 VAD 包（会一并安装），需读取令牌。",
};
