import type { EngineError } from "@/engine/types";

import type { EngineErrorCode } from "../../workers/engine/protocol";
import { describeError } from "../../workers/ort/errors";

export { describeError };

const MESSAGES: Record<EngineErrorCode, string> = {
	"wasm-load": "推理运行时加载失败，请刷新重试。",
	"session-create": "模型加载失败，可能为量化算子不受支持或文件损坏。",
	"invalid-model": "模型文件无效或与配置不匹配，请重新安装模型。",
	inference: "推理执行失败，可停止后重新开始。",
	unknown: "推理引擎初始化失败，请重试。",
};

export function engineError(code: EngineErrorCode, detail?: string): EngineError {
	return { code, message: MESSAGES[code], detail };
}

/**
 * 两个 Worker 客户端共用的本地早失败校验（纯函数）：
 * FunASR 词表必须可被 JSON.parse；VoxNexus tokens.txt 必须非空。
 * 通过返回 null，失败返回归一后的 EngineError。
 */
export function validateInitInput(input: { arch: string; tokens: string }): EngineError | null {
	if (input.arch === "paraformer" || input.arch === "sensevoice") {
		try {
			JSON.parse(input.tokens);
		} catch (error) {
			return engineError("invalid-model", describeError(error));
		}
		return null;
	}
	if (input.arch === "voxnexus-streaming" || input.arch === "voxnexus-offline") {
		if (input.tokens.trim() === "") {
			return engineError("invalid-model", "tokens.txt 为空");
		}
		return null;
	}
	return engineError("invalid-model", `未知模型架构：${input.arch}`);
}
