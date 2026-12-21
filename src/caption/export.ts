// 字幕导出：只导出已提交行（committed + finalized），streaming 行不导出。
import type { CaptionLine } from "./types.ts";

/** 可导出行：非 streaming 且文本非空；导出、草稿与计数共用同一谓词。 */
export function exportableLines(lines: readonly CaptionLine[]): CaptionLine[] {
	return lines.filter((line) => line.state !== "streaming" && line.text.trim() !== "");
}

const pad = (value: number, width = 2): string => String(value).padStart(width, "0");

/** SRT 时间格式：HH:MM:SS,mmm。 */
export function formatSrtTime(ms: number): string {
	const total = Math.max(0, Math.round(ms));
	const hours = Math.floor(total / 3_600_000);
	const minutes = Math.floor((total % 3_600_000) / 60_000);
	const seconds = Math.floor((total % 60_000) / 1000);
	const millis = total % 1000;
	return `${pad(hours)}:${pad(minutes)}:${pad(seconds)},${pad(millis, 3)}`;
}

/** VTT 时间格式：HH:MM:SS.mmm。 */
export function formatVttTime(ms: number): string {
	return formatSrtTime(ms).replace(",", ".");
}

function exportable(lines: readonly CaptionLine[]): CaptionLine[] {
	return exportableLines(lines);
}

export function toSrt(lines: readonly CaptionLine[]): string {
	return exportable(lines)
		.map(
			(line, index) =>
				`${index + 1}\n${formatSrtTime(line.startMs)} --> ${formatSrtTime(line.endMs)}\n${line.text}`,
		)
		.join("\n\n");
}

export function toVtt(lines: readonly CaptionLine[]): string {
	const body = exportable(lines)
		.map((line) => `${formatVttTime(line.startMs)} --> ${formatVttTime(line.endMs)}\n${line.text}`)
		.join("\n\n");
	return `WEBVTT\n\n${body}`;
}

export function toTxt(lines: readonly CaptionLine[]): string {
	return exportable(lines)
		.map((line) => line.text)
		.join("\n");
}
