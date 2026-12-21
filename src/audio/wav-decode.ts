// WAV 文件解码为 16kHz 单声道 Float32（bench 吞吐输入）。
// 多数实现按 16kHz 上下文采样率解码；若返回原始采样率则用 OfflineAudioContext 重采样。
import { SAMPLE_RATE } from "@/audio/types";

export interface LoadedWav {
	samples: Float32Array;
	/** 解码器返回的原始采样率；不等于 16kHz 时 samples 已经过多声道混单与重采样。 */
	sourceSampleRate: number;
	durationMs: number;
}

function mixToMono(buffer: AudioBuffer): Float32Array {
	const channelCount = buffer.numberOfChannels;
	if (channelCount === 1) return buffer.getChannelData(0).slice();
	const mono = new Float32Array(buffer.length);
	for (let channel = 0; channel < channelCount; channel++) {
		const data = buffer.getChannelData(channel);
		for (let index = 0; index < mono.length; index++) mono[index] += data[index];
	}
	for (let index = 0; index < mono.length; index++) mono[index] /= channelCount;
	return mono;
}

/** 读取 WAV 头 `fmt ` 块的原始采样率；非 PCM/WAVE 或解析失败返回 null。 */
function parseWavSampleRate(bytes: ArrayBuffer): number | null {
	if (bytes.byteLength < 44) return null;
	const view = new DataView(bytes);
	if (view.getUint32(0, false) !== 0x52494646 || view.getUint32(8, false) !== 0x57415645) {
		return null; // "RIFF" / "WAVE"
	}
	let offset = 12;
	while (offset + 8 <= view.byteLength) {
		const chunkId = view.getUint32(offset, false);
		const chunkSize = view.getUint32(offset + 4, true);
		if (chunkId === 0x666d7420) {
			// "fmt "：format(2) channels(2) sampleRate(4)
			if (offset + 16 > view.byteLength) return null;
			return view.getUint32(offset + 12, true);
		}
		offset += 8 + chunkSize + (chunkSize % 2);
	}
	return null;
}

export async function decodeWavTo16k(file: File): Promise<LoadedWav> {
	const bytes = await file.arrayBuffer();
	// decodeAudioData 会按上下文采样率重采样；原始采样率需从 WAV 头读取用于展示。
	const headerSampleRate = parseWavSampleRate(bytes);
	const probe = new OfflineAudioContext(1, 1, SAMPLE_RATE);
	const decoded = await probe.decodeAudioData(bytes);
	const decodedRate = decoded.sampleRate;
	const sourceSampleRate = headerSampleRate ?? decodedRate;
	let samples = mixToMono(decoded);
	if (decodedRate !== SAMPLE_RATE) {
		const frameCount = Math.max(1, Math.ceil((samples.length / decodedRate) * SAMPLE_RATE));
		const resampler = new OfflineAudioContext(1, frameCount, SAMPLE_RATE);
		const sourceNode = resampler.createBufferSource();
		const monoBuffer = resampler.createBuffer(1, samples.length, decodedRate);
		monoBuffer.getChannelData(0).set(samples);
		sourceNode.buffer = monoBuffer;
		sourceNode.connect(resampler.destination);
		sourceNode.start();
		const rendered = await resampler.startRendering();
		samples = rendered.getChannelData(0).slice();
	}
	return {
		samples,
		sourceSampleRate,
		durationMs: (samples.length / SAMPLE_RATE) * 1000,
	};
}
