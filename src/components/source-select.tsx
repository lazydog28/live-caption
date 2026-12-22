import type { CaptureSourceKind } from "@/audio/types";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";

interface SourceSelectProps {
	value: CaptureSourceKind;
	disabled: boolean;
	onChange: (source: CaptureSourceKind) => void;
}

const SELECT_CLASS =
	"h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 text-sm transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 dark:bg-input/30";

/** 声音来源切换：麦克风或标签页/屏幕音频（数字音源）。 */
export function SourceSelect({ value, disabled, onChange }: SourceSelectProps) {
	return (
		<Field>
			<FieldLabel htmlFor="capture-source">声音来源</FieldLabel>
			<select
				id="capture-source"
				className={SELECT_CLASS}
				value={value}
				disabled={disabled}
				onChange={(event) => {
					const next = event.target.value;
					if (next === "mic" || next === "display") onChange(next);
				}}
			>
				<option value="mic">麦克风</option>
				<option value="display">标签页或屏幕音频</option>
			</select>
			<FieldDescription>
				{value === "display"
					? "点击开始后在弹窗中选择标签页并勾选「分享标签页音频」，或选整个屏幕并勾选「分享系统音频」。"
					: "线下课堂或现场说话；线上网课/会议建议改用数字音源。"}
			</FieldDescription>
		</Field>
	);
}
