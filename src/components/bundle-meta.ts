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
	streaming: "Paraformer 流式：边说边出临时字幕。",
	vad: "FSMN-VAD：按停顿切句，所有模型共用。",
	sensevoice: "SenseVoiceSmall：整段复核，补标点与数字规整。",
	"voxnexus-streaming": "Zipformer2 流式：边说边出临时字幕。",
	"voxnexus-offline": "整段复核，补标点与数字规整。",
};
