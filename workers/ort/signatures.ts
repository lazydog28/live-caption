// 图签名索引与张量存在性检查（流式 encoder/decoder、VAD、SenseVoice 校验共用）。
import type { SessionSignatures, TensorSignature } from "./session.ts";

export interface SignatureMap {
	readonly inputs: ReadonlyMap<string, TensorSignature>;
	readonly outputs: ReadonlyMap<string, TensorSignature>;
}

export function indexSignatures(signatures: SessionSignatures): SignatureMap {
	return {
		inputs: new Map(signatures.inputs.map((item) => [item.name, item])),
		outputs: new Map(signatures.outputs.map((item) => [item.name, item])),
	};
}

export function requireInput(map: SignatureMap, name: string, owner: string): TensorSignature {
	const tensor = map.inputs.get(name);
	if (!tensor) {
		throw new Error(`${owner} 缺少输入 ${name}（实际：${[...map.inputs.keys()].join(", ")}）`);
	}
	return tensor;
}

export function requireOutput(map: SignatureMap, name: string, owner: string): TensorSignature {
	const tensor = map.outputs.get(name);
	if (!tensor) {
		throw new Error(`${owner} 缺少输出 ${name}（实际：${[...map.outputs.keys()].join(", ")}）`);
	}
	return tensor;
}
