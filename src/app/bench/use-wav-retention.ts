// bench 麦克风模式的 WAV 留存：停止后封装供回放与听感对比。字幕页不留存音频。
import { useCallback, useEffect, useRef, useState } from "react";

import { SAMPLE_RATE, type PcmChunk } from "@/audio/types";
import { encodeWav } from "@/audio/wav";
import { formatTimestampName } from "@/lib/download";

import type { WavRecording } from "./wav-player";

/** 试听软上限：10 分钟 ≈ 19.2MB。 */
const MAX_WAV_SAMPLES = SAMPLE_RATE * 60 * 10;

interface RetentionSession {
	chunks: ArrayBuffer[];
	samples: number;
	capped: boolean;
	encoded: boolean;
}

function createSession(): RetentionSession {
	return { chunks: [], samples: 0, capped: false, encoded: false };
}

export interface WavRetention {
	recording: WavRecording | null;
	notice: string | null;
	onChunk: (chunk: PcmChunk) => void;
	begin: () => void;
	encode: () => void;
	clear: () => void;
}

export function useWavRetention(): WavRetention {
	const [recording, setRecording] = useState<WavRecording | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const sessionRef = useRef<RetentionSession>(createSession());
	const urlRef = useRef<string | null>(null);

	const revoke = useCallback(() => {
		if (urlRef.current) URL.revokeObjectURL(urlRef.current);
		urlRef.current = null;
	}, []);

	const clear = useCallback(() => {
		revoke();
		setRecording(null);
	}, [revoke]);

	const begin = useCallback(() => {
		revoke();
		sessionRef.current = createSession();
		setRecording(null);
		setNotice(null);
	}, [revoke]);

	const onChunk = useCallback((chunk: PcmChunk) => {
		const session = sessionRef.current;
		if (session.capped) return;
		if (session.samples + chunk.sampleCount <= MAX_WAV_SAMPLES) {
			// 引擎轨会转移原 buffer 所有权，留存需保留独立副本。
			session.chunks.push(chunk.buffer.slice(0));
			session.samples += chunk.sampleCount;
		} else {
			session.capped = true;
			setNotice("试听最多保留前 10 分钟（约 19MB），分块统计不受影响。");
		}
	}, []);

	const encode = useCallback(() => {
		const session = sessionRef.current;
		if (session.encoded || session.chunks.length === 0) return;
		session.encoded = true;
		const blob = encodeWav(session.chunks, SAMPLE_RATE);
		session.chunks.length = 0;
		revoke();
		const url = URL.createObjectURL(blob);
		urlRef.current = url;
		setRecording({
			url,
			fileName: `录音-${formatTimestampName(Date.now())}.wav`,
			durationMs: (session.samples / SAMPLE_RATE) * 1000,
			bytes: blob.size,
			capped: session.capped,
		});
	}, [revoke]);

	useEffect(() => revoke, [revoke]);

	return { recording, notice, onChunk, begin, encode, clear };
}
