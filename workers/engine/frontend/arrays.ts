// 特征前端共享的帧数组操作（frames×dim 行主序 Float32Array）。
// 返回的新数组都是精确尺寸，可直接 transfer。

export function concatFrames(a: Float32Array, b: Float32Array): Float32Array {
	const out = new Float32Array(a.length + b.length);
	out.set(a);
	out.set(b, a.length);
	return out;
}

/** 尾部 n 帧（feats[:, -n:]）；n≥1 由调用方保证。 */
export function tailFrames(feats: Float32Array, dim: number, n: number): Float32Array {
	const total = feats.length / dim;
	return feats.slice(Math.max(total - n, 0) * dim);
}
