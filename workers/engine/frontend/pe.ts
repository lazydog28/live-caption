// SinusoidalPositionEncoderOnline 移植。
// positions 从 1 起，startIdx 跨块递增；编码为 sin|cos 拼接后逐元素相加。
// invTimescales[j] = exp(-j · ln(10000)/(depth/2 - 1))，j = 0..depth/2-1。
export class SinusoidalPositionEncoderOnline {
	private readonly half: number;
	private readonly invTimescales: Float64Array;

	constructor(depth: number) {
		if (depth % 2 !== 0 || depth < 4) throw new Error(`PE 深度必须是 ≥4 的偶数（实际 ${depth}）`);
		this.half = depth / 2;
		const logIncrement = Math.log(10000) / (this.half - 1);
		this.invTimescales = new Float64Array(this.half);
		for (let j = 0; j < this.half; j++) {
			this.invTimescales[j] = Math.exp(-j * logIncrement);
		}
	}

	/** 就地把位置编码加到 feats（frames×depth 行主序）上。 */
	apply(feats: Float32Array, frames: number, startIdx: number): void {
		const depth = this.half * 2;
		for (let t = 0; t < frames; t++) {
			const position = startIdx + t + 1;
			const base = t * depth;
			for (let j = 0; j < this.half; j++) {
				const scaled = position * this.invTimescales[j];
				feats[base + j] += Math.sin(scaled);
				feats[base + this.half + j] += Math.cos(scaled);
			}
		}
	}
}
