import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { SETTINGS_RANGE } from "@/storage/settings";

const SELECT_CLASS =
	"h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 text-sm transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 dark:bg-input/30";

export interface SettingsPanelProps {
	maxWidth: number;
	onChangeMaxWidth: (maxWidth: number) => void;
}

/** 设置：行宽 10–100 持久化；声音来源占位（共享标签页音频为后续增量）。 */
export function SettingsPanel({ maxWidth, onChangeMaxWidth }: SettingsPanelProps) {
	return (
		<section
			aria-label="设置"
			className="grid shrink-0 gap-4 rounded-2xl border bg-card/60 p-4 shadow-sm sm:grid-cols-2"
		>
			<Field>
				<div className="flex items-center justify-between gap-2">
					<FieldLabel htmlFor="caption-max-width">字幕行宽</FieldLabel>
					<span className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
						可见宽度 {maxWidth}
					</span>
				</div>
				<input
					id="caption-max-width"
					type="range"
					min={SETTINGS_RANGE.min}
					max={SETTINGS_RANGE.max}
					step={1}
					value={maxWidth}
					onChange={(event) => onChangeMaxWidth(Number(event.target.value))}
					className="w-full accent-amber-500"
				/>
				<FieldDescription>
					中日韩字符记 1、拉丁/数字记 0.5；默认 30。只影响之后新切分的行。
				</FieldDescription>
			</Field>
			<Field>
				<FieldLabel htmlFor="caption-source">声音来源</FieldLabel>
				<select id="caption-source" className={SELECT_CLASS} defaultValue="mic" disabled>
					<option value="mic">麦克风</option>
				</select>
				<FieldDescription>共享标签页音频为后续增量。</FieldDescription>
			</Field>
		</section>
	);
}
