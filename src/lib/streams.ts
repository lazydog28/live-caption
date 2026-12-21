/** 逐块旁路：先调用回调（计数、哈希、取消检查），再原样转发数据块。 */
export function tapChunks(
	onChunk: (chunk: Uint8Array) => void,
): TransformStream<Uint8Array, Uint8Array> {
	return new TransformStream({
		transform: (chunk, controller) => {
			onChunk(chunk);
			controller.enqueue(chunk);
		},
	});
}
