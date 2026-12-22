import { cn } from "cn";

import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

interface SoftwareAecToggleProps {
	checked: boolean;
	disabled: boolean;
	onChange: (checked: boolean) => void;
}

/** 麦克风下的软件 AEC3 开关：开启后先共享系统/标签页音频作为参考，再采集麦克风。 */
export function SoftwareAecToggle({ checked, disabled, onChange }: SoftwareAecToggleProps) {
	return (
		<div
			className="flex items-center gap-2"
			title="开启后先共享正在播放声音的标签页或屏幕（仅作参考，不进入字幕），再采集麦克风。"
		>
			<Switch
				id="software-aec-toggle"
				size="sm"
				aria-labelledby="software-aec-toggle-label"
				checked={checked}
				disabled={disabled}
				onCheckedChange={(next) => onChange(next)}
			/>
			<Label
				htmlFor="software-aec-toggle"
				id="software-aec-toggle-label"
				className={cn(
					"text-xs font-medium",
					disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer",
				)}
			>
				消除外放回声
			</Label>
		</div>
	);
}
