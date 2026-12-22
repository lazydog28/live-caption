import { MicIcon, MonitorSpeakerIcon } from "lucide-react";

import type { CaptureSourceKind } from "@/audio/types";
import { Button } from "@/components/ui/button";

interface SourceSelectProps {
	value: CaptureSourceKind;
	disabled: boolean;
	onChange: (source: CaptureSourceKind) => void;
}

const ACTIVE_CLASS = "bg-background text-foreground shadow-sm hover:bg-background";
const IDLE_CLASS = "text-muted-foreground hover:text-foreground";

/** 声音来源切换：麦克风或标签页/屏幕音频（数字音源）。 */
export function SourceSelect({ value, disabled, onChange }: SourceSelectProps) {
	return (
		<fieldset className="m-0 inline-flex min-w-0 items-center gap-0.5 rounded-lg border bg-muted/40 p-0.5">
			<legend className="sr-only">声音来源</legend>
			<Button
				type="button"
				variant="ghost"
				aria-pressed={value === "mic"}
				disabled={disabled}
				title="采集麦克风，适合线下课堂或现场说话"
				className={value === "mic" ? ACTIVE_CLASS : IDLE_CLASS}
				onClick={() => onChange("mic")}
			>
				<MicIcon data-icon="inline-start" />
				麦克风
			</Button>
			<Button
				type="button"
				variant="ghost"
				aria-pressed={value === "display"}
				disabled={disabled}
				title="采集标签页或系统播放的音频，无麦克风回声"
				className={value === "display" ? ACTIVE_CLASS : IDLE_CLASS}
				onClick={() => onChange("display")}
			>
				<MonitorSpeakerIcon data-icon="inline-start" />
				数字音源
			</Button>
		</fieldset>
	);
}
