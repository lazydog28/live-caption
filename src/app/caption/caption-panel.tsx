import { useState } from "react";

import type { CaptureState } from "@/audio/types";
import type { StreamingSnapshot } from "@/caption/model";
import type { CaptionLine } from "@/caption/types";
import { CaptionPip } from "@/components/caption-pip";
import { CaptionView } from "@/components/caption-view";
import type { CaptionFontSize } from "@/storage/settings";

export interface CaptionPanelProps {
	lines: CaptionLine[];
	streaming: StreamingSnapshot;
	fontSize: CaptionFontSize;
	rowsPerItem: number;
	autoFollow: boolean;
	captureState: CaptureState;
	hasSession: boolean;
	paused: boolean;
	onStop: () => void;
}

/**
 * 字幕展示区组合边界：主字幕区与画中画共用同一份字幕状态，
 * 由本组件决定展示入口与唯一负责无障碍播报的日志区。
 */
export function CaptionPanel({
	lines,
	streaming,
	fontSize,
	rowsPerItem,
	autoFollow,
	captureState,
	hasSession,
	paused,
	onStop,
}: CaptionPanelProps) {
	const [pipOpen, setPipOpen] = useState(false);
	return (
		<CaptionView
			lines={lines}
			streaming={streaming}
			fontSize={fontSize}
			rowsPerItem={rowsPerItem}
			autoFollow={autoFollow}
			announce={!pipOpen}
			action={
				<CaptionPip
					lines={lines}
					streaming={streaming}
					captureState={captureState}
					hasSession={hasSession}
					paused={paused}
					onStop={onStop}
					onOpenChange={setPipOpen}
				/>
			}
		/>
	);
}
