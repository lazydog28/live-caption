/** 累计文本展示框（推理面板 / bench 共用）。 */
export function OutputText({ text, label = "累计文本" }: { text: string; label?: string }) {
	return (
		<div className="max-h-40 overflow-y-auto rounded-xl border bg-muted/20 p-3">
			<div className="text-[11px] tracking-wide text-muted-foreground">{label}</div>
			<p className="mt-1 font-mono text-sm break-all whitespace-pre-wrap">
				{text || "（暂无输出）"}
			</p>
		</div>
	);
}
