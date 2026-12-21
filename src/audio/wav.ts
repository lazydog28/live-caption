import { SAMPLE_RATE } from "@/audio/types";

const HEADER_BYTES = 44;
const BITS_PER_SAMPLE = 16;
const CHANNELS = 1;

function writeAscii(view: DataView, offset: number, text: string): void {
	for (let index = 0; index < text.length; index++) {
		view.setUint8(offset + index, text.charCodeAt(index));
	}
}

/** 把若干段 16bit 单声道 PCM 封装为 WAV Blob；分段拼接避免整段复制带来的峰值内存。 */
export function encodeWav(chunks: readonly ArrayBuffer[], sampleRate = SAMPLE_RATE): Blob {
	const bytesPerSample = BITS_PER_SAMPLE / 8;
	let dataBytes = 0;
	for (const chunk of chunks) dataBytes += chunk.byteLength;

	const header = new ArrayBuffer(HEADER_BYTES);
	const view = new DataView(header);
	writeAscii(view, 0, "RIFF");
	view.setUint32(4, 36 + dataBytes, true);
	writeAscii(view, 8, "WAVE");
	writeAscii(view, 12, "fmt ");
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, CHANNELS, true);
	view.setUint32(24, sampleRate, true);
	view.setUint32(28, sampleRate * CHANNELS * bytesPerSample, true);
	view.setUint16(32, CHANNELS * bytesPerSample, true);
	view.setUint16(34, BITS_PER_SAMPLE, true);
	writeAscii(view, 36, "data");
	view.setUint32(40, dataBytes, true);
	return new Blob([header, ...chunks], { type: "audio/wav" });
}
