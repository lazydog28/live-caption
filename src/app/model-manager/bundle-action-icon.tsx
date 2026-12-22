import type { DownloadIcon } from "lucide-react";

import { Spinner } from "@/components/ui/spinner";

/** 模型操作按钮图标：本 bundle 的对应操作进行中时显示 Spinner，否则显示空闲图标。 */
export function BundleActionIcon({
	busy,
	icon: Icon,
}: {
	busy: boolean;
	icon: typeof DownloadIcon;
}) {
	return busy ? <Spinner data-icon="inline-start" /> : <Icon data-icon="inline-start" />;
}
