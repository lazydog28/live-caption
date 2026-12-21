// 三个模型包的展示元信息（图标与一句话说明），引导面板与模型管理页共用。
import { AudioLinesIcon, SparklesIcon, WaypointsIcon } from "lucide-react";

import type { BundleKey } from "@/model/manifest";

export const BUNDLE_ICON: Record<BundleKey, typeof AudioLinesIcon> = {
	streaming: AudioLinesIcon,
	vad: WaypointsIcon,
	sensevoice: SparklesIcon,
};

export const BUNDLE_HINT: Record<BundleKey, string> = {
	streaming: "流式 Paraformer（encoder + decoder）：边说边出临时字幕，必装。",
	vad: "FSMN-VAD：判断「说完一句」，按真实停顿切句；只有约 0.5MB，建议安装。",
	sensevoice: "SenseVoiceSmall：句末整段复核，补标点与数字规整；依赖 VAD 包（会一并安装）。",
};
