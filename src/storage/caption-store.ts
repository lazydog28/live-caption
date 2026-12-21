// 会话草稿：只保留最近一次会话，存为 captions store 中的单条 draft。
import { exportableLines } from "@/caption/export";
import type { CaptionLine } from "@/caption/types";
import { CAPTION_STORE, idbDelete, idbGet, idbPut } from "@/storage/idb";

const DRAFT_ID = "draft";

export interface CaptionDraft {
	id: string;
	lines: CaptionLine[];
	savedAt: number;
}

export async function saveCaptionDraft(lines: readonly CaptionLine[]): Promise<void> {
	const exportable = exportableLines(lines);
	if (exportable.length === 0) return;
	const draft: CaptionDraft = { id: DRAFT_ID, lines: [...exportable], savedAt: Date.now() };
	await idbPut(CAPTION_STORE, draft);
}

export async function loadCaptionDraft(): Promise<CaptionDraft | null> {
	const draft = await idbGet<CaptionDraft>(CAPTION_STORE, DRAFT_ID);
	return draft ?? null;
}

export async function clearCaptionDraft(): Promise<void> {
	await idbDelete(CAPTION_STORE, DRAFT_ID);
}
