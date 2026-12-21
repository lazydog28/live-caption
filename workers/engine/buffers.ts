/**
 * 取视图自身范围的精确 ArrayBuffer（可 transfer）。
 * 整段视图直接复用底层 buffer；子视图先拷贝，避免把多余字节 transfer 出去。
 * 主线程（模型字节）与 Worker（features 张量）共用同一条边界规则。
 */
export function exactBuffer(view: ArrayBufferView): ArrayBuffer {
	if (
		view.buffer instanceof ArrayBuffer &&
		view.byteOffset === 0 &&
		view.byteLength === view.buffer.byteLength
	) {
		return view.buffer;
	}
	const out = new ArrayBuffer(view.byteLength);
	new Uint8Array(out).set(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
	return out;
}
