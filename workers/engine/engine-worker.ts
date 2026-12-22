import type { SessionSignatures } from "../ort/session.ts";
// 流式引擎 Worker：协议 adapter + 共享 ort 宿主 + StreamSession 接线。
// 采音粒度：主线程转发 100ms PCM 帧。会话每帧攒 6 帧（9600 采样 = 600ms）喂流式 encoder /
// decoder，并逐帧跑 VAD（端点事件及时），每帧恰回 1 个 ack。
// VAD 与流式推理共用同一个 ort 运行时与串行链。
import { OrtWorkerHost } from "../ort/worker-host.ts";
import { parseAmMvn, type CmvnStats } from "./frontend/cmvn.ts";
import { parseFrontendConfig, parseYamlSubset, type FrontendConfig } from "./frontend/config.ts";
import { FeatureStream } from "./frontend/stream.ts";
import { parseInferenceConfig, type InferenceConfig } from "./inference/config.ts";
import { validateSignatures } from "./inference/graph.ts";
import { InferencePipeline } from "./inference/pipeline.ts";
import { parseTokens } from "./inference/tokens.ts";
import type {
	EngineCommand,
	EngineErrorCode,
	EngineEvent,
	EngineWorkerPort,
	ParaformerEngineInitFrame,
} from "./protocol.ts";
import { StreamSession } from "./stream-session.ts";
import {
	applyVadTuning,
	parseVadConfig,
	type VadConfig,
	validateVadSignatures,
} from "./vad/config.ts";
import { VadRunner } from "./vad/runner.ts";

const port: EngineWorkerPort = self;

/** init 期解析出的全部文本配置（早失败：坏 config / am.mvn / tokens 不值得花几十秒建 session）。 */
interface ParsedModel {
	frontend: FrontendConfig;
	inference: InferenceConfig;
	cmvn: CmvnStats;
	tokens: readonly string[];
	vad: VadConfig | null;
	vadCmvn: CmvnStats | null;
}

/** config.yaml 只解析一次，frontend / inference 共用同一份根映射。 */
function parseModel(frame: ParaformerEngineInitFrame): ParsedModel {
	const root = parseYamlSubset(frame.configYaml);
	const frontend = parseFrontendConfig(root);
	const inference = parseInferenceConfig(root);
	const cmvn = parseAmMvn(frame.amMvn, frontend.nMels * frontend.lfrM);
	const tokens = parseTokens(frame.tokens);
	if (!frame.vad) {
		return { frontend, inference, cmvn, tokens, vad: null, vadCmvn: null };
	}
	const vad = applyVadTuning(
		parseVadConfig(parseYamlSubset(frame.vad.configYaml)),
		frame.tuning?.vad,
	);
	const vadCmvn = parseAmMvn(frame.vad.amMvn, vad.frontend.nMels * vad.frontend.lfrM);
	return { frontend, inference, cmvn, tokens, vad, vadCmvn };
}

/** 签名校验；不符 → 宿主回收已建 session 并报 invalid-model。 */
function validateModel(signatures: readonly SessionSignatures[], parsed: ParsedModel): void {
	validateSignatures(signatures[0], signatures[1], parsed.frontend.dim, parsed.inference);
	const vadSignatures = signatures[2];
	if (vadSignatures && parsed.vad) {
		validateVadSignatures(
			vadSignatures,
			parsed.vad.encoder.fsmnLayers,
			parsed.vad.encoder.projDim,
			parsed.vad.frontend.nMels * parsed.vad.frontend.lfrM,
			parsed.vad.encoder.outputDim,
		);
	}
}

const host = new OrtWorkerHost<ParsedModel, StreamSession, ParaformerEngineInitFrame, EngineEvent>({
	parse: parseModel,
	validate: (parsed, signatures) => validateModel(signatures, parsed),
	createSession: (session, parsed, ortHost) =>
		new StreamSession(session, {
			stream: new FeatureStream(parsed.frontend, parsed.cmvn),
			pipeline: new InferencePipeline(
				ortHost.adapter(0),
				ortHost.adapter(1),
				parsed.inference,
				parsed.tokens,
			),
			vad:
				parsed.vad && parsed.vadCmvn && ortHost.sessions[2]
					? new VadRunner(ortHost.adapter(2), parsed.vad, parsed.vadCmvn)
					: null,
			emit: (event) => port.postMessage(event),
		}),
	stopSession: (session) => session.stop(),
	disposeSession: (session) => session.dispose(),
	readyEvent: (ortHost) => ({
		t: "ready",
		encoder: ortHost.signatures[0],
		decoder: ortHost.signatures[1],
		joiner: null,
		vad: ortHost.signatures[2] ?? null,
		numThreads: ortHost.numThreads,
		crossOriginIsolated: self.crossOriginIsolated,
	}),
	startedEvent: (session) => ({ t: "started", session }),
	stoppedEvent: (session) => ({ t: "stopped", session }),
	disposedEvent: () => ({ t: "disposed" }),
	errorEvent: (code: EngineErrorCode, detail: string, session?: number) =>
		session === undefined ? { t: "error", code, detail } : { t: "error", session, code, detail },
	emit: (event) => port.postMessage(event),
});

port.onmessage = (event) => {
	const data: EngineCommand = event.data;
	switch (data.t) {
		case "init":
			if (data.arch === "paraformer") {
				host.enqueue(() => host.init(data));
			} else {
				port.postMessage({
					t: "error",
					code: "invalid-model",
					detail: `Paraformer Worker 收到不支持的模型架构：${data.arch}`,
				});
			}
			break;
		case "start":
			host.enqueue(() => host.start(data.session));
			break;
		case "pcm":
			// 会话未开始 / 已收尾：仍然 ack，避免主线程 pump 永久挂起。
			host.enqueue(() =>
				host.current
					? host.current.push(data)
					: port.postMessage({ t: "ack", session: host.activeSessionId ?? 0 }),
			);
			break;
		case "stop":
			host.enqueue(() => host.stop());
			break;
		case "dispose":
			host.enqueue(() => host.dispose());
			break;
	}
};
