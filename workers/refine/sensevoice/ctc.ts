// CTC 贪心解码：argmax → 去连续重复 → 去 blank；保留 token 首次出现帧号。
export interface CtcToken {
	id: number;
	frame: number;
}

export function ctcGreedyWithFrames(
	logits: Float32Array,
	validFrames: number,
	vocabSize: number,
	blankId = 0,
): CtcToken[] {
	const out: CtcToken[] = [];
	let previous = blankId;
	for (let frame = 0; frame < validFrames; frame++) {
		const base = frame * vocabSize;
		let best = 0;
		let bestScore = -Infinity;
		for (let id = 0; id < vocabSize; id++) {
			const score = logits[base + id];
			if (score > bestScore) {
				bestScore = score;
				best = id;
			}
		}
		if (best !== previous && best !== blankId) out.push({ id: best, frame });
		previous = best;
	}
	return out;
}
