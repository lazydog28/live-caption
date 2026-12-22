interface SoftwareAecToggleProps {
	checked: boolean;
	disabled: boolean;
	onChange: (checked: boolean) => void;
}

/** 麦克风下的软件 AEC3 开关：开启后先共享系统/标签页音频作为参考，再采集麦克风。 */
export function SoftwareAecToggle({ checked, disabled, onChange }: SoftwareAecToggleProps) {
	return (
		<div className="mt-1 flex items-start gap-2 text-xs text-muted-foreground">
			<input
				id="software-aec-toggle"
				type="checkbox"
				checked={checked}
				disabled={disabled}
				onChange={(event) => onChange(event.target.checked)}
				className="mt-0.5 size-3.5 shrink-0 cursor-pointer accent-amber-500 disabled:cursor-not-allowed"
			/>
			<label htmlFor="software-aec-toggle" className="cursor-pointer">
				<span className="font-medium text-foreground">消除外放回声（软件 AEC）</span>
				<span className="block text-[11px] leading-relaxed">
					开始后先共享正在播放声音的标签页或整个屏幕并勾选共享音频（仅作参考，不进入字幕），再授权麦克风。
				</span>
			</label>
		</div>
	);
}
