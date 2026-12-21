import { CpuIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { EngineLoadState } from "@/engine/types";

export interface EngineLoadStatusProps {
	state: EngineLoadState;
	hint: string;
	onLoad: () => void;
}

/** 引擎装载三段状态（未安装 / 加载按钮 / loading）。 */
export function EngineLoadStatus({ state, hint, onLoad }: EngineLoadStatusProps) {
	if (state === "unavailable") {
		return (
			<p className="text-sm text-muted-foreground">
				尚未安装模型。先到「模型管理」页下载或导入，再回来加载引擎。
			</p>
		);
	}
	if (state === "loading") {
		return (
			<span className="flex items-center gap-1.5 text-xs text-muted-foreground">
				<Spinner className="size-3.5" />
				正在加载模型与引擎…
			</span>
		);
	}
	if (state === "idle" || state === "error") {
		return (
			<div className="flex flex-wrap items-center gap-2">
				<Button type="button" variant="outline" onClick={onLoad}>
					<CpuIcon data-icon="inline-start" />
					加载引擎
				</Button>
				<span className="text-xs text-muted-foreground">{hint}</span>
			</div>
		);
	}
	return null;
}
