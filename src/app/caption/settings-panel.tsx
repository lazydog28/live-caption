import type { CaptureSourceKind } from "@/audio/types";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { useModelSelection } from "@/hooks/use-model-selection";
import { BUNDLE_BY_KEY, type BundleKey } from "@/model/manifest";
import {
	availableExplicit,
	installedKeysByRole,
	resolveSelection,
	type InstalledRecords,
} from "@/model/selection";
import { SETTINGS_RANGE } from "@/storage/settings";

const SELECT_CLASS =
	"h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 text-sm transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 dark:bg-input/30";

export interface SettingsPanelProps {
	maxWidth: number;
	source: CaptureSourceKind;
	softwareAec: boolean;
	onChangeMaxWidth: (maxWidth: number) => void;
	records: InstalledRecords;
	/** 会话进行中禁用模型切换（避免热切换会话或截断复核宽限）。 */
	disabled: boolean;
}

/** 设置：字幕行宽 + 声音来源摘要 + 当前流式/复核模型。 */
export function SettingsPanel({
	maxWidth,
	source,
	softwareAec,
	onChangeMaxWidth,
	records,
	disabled,
}: SettingsPanelProps) {
	const { selection, setStreaming, setRefine } = useModelSelection();
	const installedStreaming = installedKeysByRole(records, "streaming");
	const installedRefine = installedKeysByRole(records, "refine");
	const resolved = resolveSelection(selection, records);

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
				<FieldLabel>声音来源</FieldLabel>
				<p className="rounded-lg border border-input bg-muted/40 px-2.5 py-1.5 text-sm">
					{source === "display"
						? "标签页或屏幕音频"
						: `麦克风 · ${softwareAec ? "软件 AEC3" : "浏览器 AEC"}`}
				</p>
				<FieldDescription>
					在顶部「声音来源」与麦克风选项下切换；开始后需先停止才能切换。
				</FieldDescription>
			</Field>
			<Field>
				<FieldLabel htmlFor="caption-streaming-model">流式模型</FieldLabel>
				<select
					id="caption-streaming-model"
					className={SELECT_CLASS}
					value={streamingValue}
					disabled={disabled || installedStreaming.length === 0}
					onChange={(event) => handleStreamingChange(event.target.value)}
				>
					<option value="">自动（默认优先 VoxNexus）</option>
					{installedStreaming.map((key) => (
						<option key={key} value={key}>
							{BUNDLE_BY_KEY[key].name}
						</option>
					))}
				</select>
				<FieldDescription>
					未选择时按已安装模型回退（VoxNexus 优先）；会话进行中不可切换。
				</FieldDescription>
			</Field>
			<Field>
				<FieldLabel htmlFor="caption-refine-model">非流式复核模型</FieldLabel>
				<select
					id="caption-refine-model"
					className={SELECT_CLASS}
					value={refineValue}
					disabled={disabled}
					onChange={(event) => handleRefineChange(event.target.value)}
				>
					<option value="">自动（默认优先 VoxNexus 非流式）</option>
					<option value="off">关闭复核</option>
					{installedRefine.map((key) => (
						<option key={key} value={key}>
							{BUNDLE_BY_KEY[key].name}
						</option>
					))}
				</select>
				<FieldDescription>
					当前生效：{streamingLabel} / {refineLabel}
				</FieldDescription>
			</Field>
		</section>
	);
}
