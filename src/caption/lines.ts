// 可见字幕行：非 streaming 且文本非空；导出、草稿、计数与字幕视图共用。
import type { CaptionLine } from "./types.ts";

export function visibleLines(lines: readonly CaptionLine[]): CaptionLine[] {
	return lines.filter((line) => line.state !== "streaming" && line.text.trim() !== "");
}
