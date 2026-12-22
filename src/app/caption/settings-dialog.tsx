import { ChevronDownIcon, DatabaseIcon } from "lucide-react";
import { memo, useMemo, useState, type ReactNode } from "react";

import { useModelCatalog, useModelDialog } from "@/app/model-manager/model-manager-context";
import { NativeSelect } from "@/components/native-select";
import { ToneBadge } from "@/components/tone-badge";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { useCaptionSettings } from "@/hooks/use-caption-settings";
import { useModelSelection } from "@/hooks/use-model-selection";
import { formatSeconds } from "@/lib/format";
import { BUNDLE_BY_KEY, type BundleKey } from "@/model/manifest";
import { availableExplicit, installedKeysByRole } from "@/model/selection";
import {
	DEFAULT_SETTINGS,
	FONT_SIZE_LABELS,
	FONT_SIZE_OPTIONS,
	ROWS_PER_ITEM_OPTIONS,
	SETTINGS_RANGES,
	parseCaptionFontSize,
	parseRowsPerItem,
	type NumericSettingRange,
} from "@/storage/settings";

export interface SettingsDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	/** 会话进行中禁用模型切换与引擎参数调整（避免热切换会话或截断复核宽限）。 */
	disabled: boolean;
}

function formatSecondsLabel(ms: number): string {
	return `${formatSeconds(ms)} s`;
}

function badgeText(valueLabel: string, recommended: boolean): string {
	return recommended ? `推荐 · ${valueLabel}` : valueLabel;
}

interface SettingFieldProps {
	id?: string;
	label: string;
	valueLabel: string;
	recommended: boolean;
	recommendedValue: string;
	description: string;
	/** 标题行内联在标签前的控件（如 Switch）。 */
	inlineControl?: ReactNode;
	children?: ReactNode;
}

/** 设置项统一外壳：标题 + 当前值 / 推荐徽章 + 控件 + 推荐说明。 */
function SettingField({
	id,
	label,
	valueLabel,
	recommended,
	recommendedValue,
	description,
	inlineControl,
	children,
}: SettingFieldProps) {
	const labelElement = (
		<FieldLabel htmlFor={id} id={id ? `${id}-label` : undefined}>
			{label}
		</FieldLabel>
	);
	return (
		<Field className="gap-2">
			<div className="flex items-center justify-between gap-2">
				{inlineControl ? (
					<div className="flex items-center gap-2">
						{inlineControl}
						{labelElement}
					</div>
				) : (
					labelElement
				)}
				<ToneBadge>{badgeText(valueLabel, recommended)}</ToneBadge>
			</div>
			{children}
			<FieldDescription className="text-xs">
				{description}
				{recommended ? "" : ` 推荐：${recommendedValue}。`}
			</FieldDescription>
		</Field>
	);
}

interface RangeFieldProps {
	id: string;
	label: string;
	value: number;
	defaultValue: number;
	range: NumericSettingRange;
	format: (value: number) => string;
	description: string;
	disabled?: boolean;
	onChange: (value: number) => void;
}

/**
 * 滑块字段：拖动期间只更新本地草稿，松开 / 失焦时提交一次，
 * 避免每个 input 事件同步写 localStorage 并触发引擎重载。
 */
function RangeField({
	id,
	label,
	value,
	defaultValue,
	range,
	format,
	description,
	disabled = false,
	onChange,
}: RangeFieldProps) {
	const [draft, setDraft] = useState<number | null>(null);
	const [lastValue, setLastValue] = useState(value);
	// 外部值变化（恢复默认 / 其他入口修改）时丢弃草稿；渲染期调整避免 effect 级联渲染。
	if (value !== lastValue) {
		setLastValue(value);
		setDraft(null);
	}
	const display = draft ?? value;
	const recommended = display === defaultValue;
	const commitValue = (raw: string): void => {
		const next = Number(raw);
		setDraft(null);
		if (next !== value) onChange(next);
	};

	return (
		<SettingField
			id={id}
			label={label}
			valueLabel={format(display)}
			recommended={recommended}
			recommendedValue={format(defaultValue)}
			description={description}
		>
			<input
				id={id}
				type="range"
				min={range.min}
				max={range.max}
				step={range.step}
				value={display}
				disabled={disabled}
				onChange={(event) => setDraft(Number(event.target.value))}
				onPointerUp={(event) => commitValue(event.currentTarget.value)}
				onKeyUp={(event) => commitValue(event.currentTarget.value)}
				onBlur={(event) => commitValue(event.currentTarget.value)}
				className="h-1.5 w-full cursor-pointer accent-amber-500 disabled:cursor-not-allowed disabled:opacity-50"
			/>
		</SettingField>
	);
}

/** 设置：字幕显示与切分、模型选择，以及折叠的高级引擎参数。 */
export const SettingsDialog = memo(function SettingsDialog({
	open,
	onOpenChange,
	disabled,
}: SettingsDialogProps) {
	const { settings, updateSettings, resetTunableSettings } = useCaptionSettings();
	const { records, resolved } = useModelCatalog();
	const { openManager } = useModelDialog();
	const { selection, setStreaming, setRefine } = useModelSelection();
	const [advancedOpen, setAdvancedOpen] = useState(false);
	const installedStreaming = useMemo(() => installedKeysByRole(records, "streaming"), [records]);
	const installedRefine = useMemo(() => installedKeysByRole(records, "refine"), [records]);

	const streamingLabel = resolved.streaming ? BUNDLE_BY_KEY[resolved.streaming].name : "无";
	const refineLabel = resolved.refine ? BUNDLE_BY_KEY[resolved.refine].name : "未启用";
	// 显式选择指向已删除/未安装的模型时回落到“自动”，避免 value 不匹配任何 option 而显示空白。
	const streamingValue = availableExplicit("streaming", selection.streaming, records) ?? "";
	const refineExplicit = selection.refine === "off" ? null : selection.refine;
	const refineValue =
		selection.refine === "off"
			? "off"
			: (availableExplicit("refine", refineExplicit, records) ?? "");

	const handleStreamingChange = (value: string): void => {
		const picked: BundleKey | undefined = installedStreaming.find((key) => key === value);
		setStreaming(picked ?? null);
	};

	const handleRefineChange = (value: string): void => {
		if (value === "off") {
			setRefine("off");
			return;
		}
		const picked: BundleKey | undefined = installedRefine.find((key) => key === value);
		setRefine(picked ?? null);
	};

	const fontSizeRecommended = settings.fontSize === DEFAULT_SETTINGS.fontSize;
	const rowsRecommended = settings.rowsPerItem === DEFAULT_SETTINGS.rowsPerItem;
	const autoFollowRecommended = settings.autoFollow === DEFAULT_SETTINGS.autoFollow;

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="flex max-h-[min(90dvh,44rem)] flex-col gap-4 overflow-hidden sm:max-w-lg">
				<DialogHeader className="pr-6">
					<DialogTitle className="font-semibold">设置</DialogTitle>
					<DialogDescription className="text-xs">字幕排版、切句与模型选择</DialogDescription>
				</DialogHeader>

				<div className="-mr-1 flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto pr-1">
					<section className="flex flex-col gap-4">
						<h3 className="text-xs font-medium text-muted-foreground">字幕</h3>
						<RangeField
							id="caption-max-width"
							label="字幕行宽"
							value={settings.maxWidth}
							defaultValue={DEFAULT_SETTINGS.maxWidth}
							range={SETTINGS_RANGES.maxWidth}
							format={(value) => String(value)}
							description="中日韩字符计 1、拉丁/数字计 0.5；仅影响之后新切分的行。"
							onChange={(maxWidth) => updateSettings({ maxWidth })}
						/>
						<SettingField
							id="caption-font-size"
							label="字号"
							valueLabel={FONT_SIZE_LABELS[settings.fontSize]}
							recommended={fontSizeRecommended}
							recommendedValue={FONT_SIZE_LABELS[DEFAULT_SETTINGS.fontSize]}
							description="正文字号与流式高亮同步缩放。"
						>
							<NativeSelect
								id="caption-font-size"
								value={settings.fontSize}
								onChange={(event) => {
									const picked = parseCaptionFontSize(event.target.value);
									if (picked) updateSettings({ fontSize: picked });
								}}
							>
								{FONT_SIZE_OPTIONS.map((option) => (
									<option key={option} value={option}>
										{FONT_SIZE_LABELS[option]}
									</option>
								))}
							</NativeSelect>
						</SettingField>
						<SettingField
							id="caption-rows"
							label="每条行数"
							valueLabel={`${settings.rowsPerItem} 行`}
							recommended={rowsRecommended}
							recommendedValue={`${DEFAULT_SETTINGS.rowsPerItem} 行`}
							description="每条字幕最多显示的行数，超出折叠。"
						>
							<NativeSelect
								id="caption-rows"
								value={String(settings.rowsPerItem)}
								onChange={(event) => {
									const picked = parseRowsPerItem(event.target.value);
									if (picked !== null) updateSettings({ rowsPerItem: picked });
								}}
							>
								{ROWS_PER_ITEM_OPTIONS.map((option) => (
									<option key={option} value={option}>
										{option} 行
									</option>
								))}
							</NativeSelect>
						</SettingField>
						<SettingField
							id="caption-auto-follow"
							label="自动跟随底部"
							valueLabel={settings.autoFollow ? "开" : "关"}
							recommended={autoFollowRecommended}
							recommendedValue="开"
							description="新字幕出现时自动滚动到底部；关闭后保持当前阅读位置。"
							inlineControl={
								<Switch
									id="caption-auto-follow"
									size="sm"
									aria-labelledby="caption-auto-follow-label"
									checked={settings.autoFollow}
									onCheckedChange={(checked) => updateSettings({ autoFollow: checked })}
								/>
							}
						/>
						<RangeField
							id="caption-max-duration"
							label="单行最长时长"
							value={settings.maxDurationMs}
							defaultValue={DEFAULT_SETTINGS.maxDurationMs}
							range={SETTINGS_RANGES.maxDurationMs}
							format={formatSecondsLabel}
							description="纯流式（无 VAD）模式下强制切行的最长时长；VAD 切句模式不受影响。"
							onChange={(maxDurationMs) => updateSettings({ maxDurationMs })}
						/>
					</section>

					<section className="flex flex-col gap-3">
						<h3 className="text-xs font-medium text-muted-foreground">模型</h3>
						<div className="grid gap-4 sm:grid-cols-2">
							<Field className="gap-1.5">
								<FieldLabel htmlFor="caption-streaming-model">流式模型</FieldLabel>
								<NativeSelect
									id="caption-streaming-model"
									value={streamingValue}
									disabled={disabled || installedStreaming.length === 0}
									onChange={(event) => handleStreamingChange(event.target.value)}
								>
									<option value="">自动（优先 VoxNexus）</option>
									{installedStreaming.map((key) => (
										<option key={key} value={key}>
											{BUNDLE_BY_KEY[key].name}
										</option>
									))}
								</NativeSelect>
							</Field>
							<Field className="gap-1.5">
								<FieldLabel htmlFor="caption-refine-model">非流式复核</FieldLabel>
								<NativeSelect
									id="caption-refine-model"
									value={refineValue}
									disabled={disabled}
									onChange={(event) => handleRefineChange(event.target.value)}
								>
									<option value="">自动（优先 VoxNexus）</option>
									<option value="off">关闭复核</option>
									{installedRefine.map((key) => (
										<option key={key} value={key}>
											{BUNDLE_BY_KEY[key].name}
										</option>
									))}
								</NativeSelect>
							</Field>
						</div>
						<p className="text-xs text-muted-foreground">
							当前生效：{streamingLabel} · {refineLabel}
						</p>
						{disabled && (
							<p className="text-xs text-muted-foreground">
								收音或收尾中不可切换模型或调整引擎参数，结束后自动应用。
							</p>
						)}
					</section>

					<section className="flex flex-col gap-3">
						<Button
							type="button"
							variant="ghost"
							size="sm"
							className="w-full justify-between"
							aria-expanded={advancedOpen}
							onClick={() => setAdvancedOpen((open) => !open)}
						>
							<span className="text-xs font-medium text-muted-foreground">
								高级（切句、解码与收尾）
							</span>
							<ChevronDownIcon
								className={
									advancedOpen
										? "size-4 rotate-180 transition-transform"
										: "size-4 transition-transform"
								}
							/>
						</Button>
						{advancedOpen && (
							<div className="flex flex-col gap-5">
								<div className="flex flex-col gap-4">
									<h4 className="text-xs font-medium text-muted-foreground">VAD 切句</h4>
									<RangeField
										id="caption-vad-end-silence"
										label="句末静音阈值"
										value={settings.vadEndSilenceMs}
										defaultValue={DEFAULT_SETTINGS.vadEndSilenceMs}
										range={SETTINGS_RANGES.vadEndSilenceMs}
										format={formatSecondsLabel}
										description="停顿超过该时长才切段；调小切句更快，调大段落更长。"
										disabled={disabled}
										onChange={(vadEndSilenceMs) => updateSettings({ vadEndSilenceMs })}
									/>
									<RangeField
										id="caption-vad-speech-noise"
										label="VAD 灵敏度"
										value={settings.vadSpeechNoiseThres}
										defaultValue={DEFAULT_SETTINGS.vadSpeechNoiseThres}
										range={SETTINGS_RANGES.vadSpeechNoiseThres}
										format={(value) => value.toFixed(2)}
										description="越大越不容易把噪声判为语音；调小更灵敏，嘈杂环境可适当调大。"
										disabled={disabled}
										onChange={(vadSpeechNoiseThres) => updateSettings({ vadSpeechNoiseThres })}
									/>
									<RangeField
										id="caption-vad-max-segment"
										label="最长单段时长"
										value={settings.vadMaxSegmentMs}
										defaultValue={DEFAULT_SETTINGS.vadMaxSegmentMs}
										range={SETTINGS_RANGES.vadMaxSegmentMs}
										format={formatSecondsLabel}
										description="单段语音的最长时长；上限 60 秒（受复核音频窗口限制）。"
										disabled={disabled}
										onChange={(vadMaxSegmentMs) => updateSettings({ vadMaxSegmentMs })}
									/>
								</div>
								<div className="flex flex-col gap-4">
									<h4 className="text-xs font-medium text-muted-foreground">解码（VoxNexus）</h4>
									<RangeField
										id="caption-decode-beam"
										label="beam 宽度"
										value={settings.decodeBeamWidth}
										defaultValue={DEFAULT_SETTINGS.decodeBeamWidth}
										range={SETTINGS_RANGES.decodeBeamWidth}
										format={(value) => `${value} 路`}
										description="仅对 VoxNexus 模型生效。活跃假设路径数：越大越准但越慢。"
										disabled={disabled}
										onChange={(decodeBeamWidth) => updateSettings({ decodeBeamWidth })}
									/>
									<RangeField
										id="caption-decode-blank-penalty"
										label="blank penalty"
										value={settings.decodeBlankPenalty}
										defaultValue={DEFAULT_SETTINGS.decodeBlankPenalty}
										range={SETTINGS_RANGES.decodeBlankPenalty}
										format={(value) => value.toFixed(1)}
										description="仅对 VoxNexus 模型生效。越大越不容易输出 blank，可能更激进地出字。"
										disabled={disabled}
										onChange={(decodeBlankPenalty) => updateSettings({ decodeBlankPenalty })}
									/>
								</div>
								<div className="flex flex-col gap-4">
									<h4 className="text-xs font-medium text-muted-foreground">会话收尾</h4>
									<RangeField
										id="caption-refine-grace"
										label="复核宽限"
										value={settings.refineGraceMs}
										defaultValue={DEFAULT_SETTINGS.refineGraceMs}
										range={SETTINGS_RANGES.refineGraceMs}
										format={formatSecondsLabel}
										description="停止后等待在途复核完成的时长；越大越完整但收尾更久。"
										disabled={disabled}
										onChange={(refineGraceMs) => updateSettings({ refineGraceMs })}
									/>
								</div>
							</div>
						)}
					</section>
				</div>

				<DialogFooter className="gap-2">
					<Button
						type="button"
						size="sm"
						variant="outline"
						className="sm:mr-auto"
						disabled={disabled}
						onClick={resetTunableSettings}
					>
						恢复推荐默认
					</Button>
					<Button
						type="button"
						size="sm"
						variant="outline"
						onClick={() => {
							onOpenChange(false);
							openManager();
						}}
					>
						<DatabaseIcon data-icon="inline-start" />
						管理模型
					</Button>
					<Button type="button" size="sm" onClick={() => onOpenChange(false)}>
						完成
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
});
