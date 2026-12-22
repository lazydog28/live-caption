import type { SessionSignatures } from "../ort/session.ts";
// VoxNexus 流式引擎 Worker：协议 adapter + 共享 ort 宿主 + VoxNexusStreamSession 接线。
// 采音粒度：主线程转发 100ms PCM 帧；在线 fbank 攒帧，按 T=109 / 前进 96 帧调度 encoder；
// VAD 与流式推理共用同一个 ort 运行时与串行链，每帧恰回 1 个 ack。
import { OrtWorkerHost } from "../ort/worker-host.ts";
import { parseAmMvn, type CmvnStats } from "./frontend/cmvn.ts";
import { parseYamlSubset } from "./frontend/config.ts";
import type {
	EngineErrorCode,
	EngineEvent,
	EngineWorkerPort,
	VoxNexusStreamInitFrame,
} from "./protocol.ts";
import {
	applyVadTuning,
	parseVadConfig,
	type VadConfig,
	validateVadSignatures,
} from "./vad/config.ts";
import { VadRunner } from "./vad/runner.ts";
import {
	buildStreamingStateSpec,
	parseVoxNexusTokens,
	VOXNEXUS_TRANSDUCER_CONFIG,
	validateVoxNexusStreamingEncoder,
	validateVoxNexusTransducer,
	withVoxNexusDecodeTuning,
} from "./voxnexus/config.ts";
import { VoxNexusStreamEngine } from "./voxnexus/stream-engine.ts";
import { VoxNexusStreamSession } from "./voxnexus/stream-session.ts";
import type { TransducerConfig } from "./voxnexus/transducer.ts";

const port: EngineWorkerPort = self;

interface ParsedVoxNexusModel {
	tokens: readonly string[];
	transducerConfig: TransducerConfig;
	vad: VadConfig | null;
	vadCmvn: CmvnStats | null;
}

function parseModel(frame: VoxNexusStreamInitFrame): ParsedVoxNexusModel {
	const tokens = parseVoxNexusTokens(frame.tokens);
	const transducerConfig = withVoxNexusDecodeTuning(
		VOXNEXUS_TRANSDUCER_CONFIG,
		frame.tuning?.decode,
	);
	if (!frame.vad) return { tokens, transducerConfig, vad: null, vadCmvn: null };
	const vad = applyVadTuning(
		parseVadConfig(parseYamlSubset(frame.vad.configYaml)),
		frame.tuning?.vad,
	);
	const vadCmvn = parseAmMvn(frame.vad.amMvn, vad.frontend.nMels * vad.frontend.lfrM);
	return { tokens, transducerConfig, vad, vadCmvn };
}

function validateModel(
	signatures: readonly SessionSignatures[],
	parsed: ParsedVoxNexusModel,
): void {
	const encoder = signatures[0];
	const decoder = signatures[1];
	const joiner = signatures[2];
	if (!encoder || !decoder || !joiner) {
		throw new Error("VoxNexus 流式模型需要 encoder / decoder / joiner 三个图");
	}
	validateVoxNexusStreamingEncoder(encoder);
	validateVoxNexusTransducer(decoder, joiner, parsed.tokens.length);
	const vadSignatures = signatures[3];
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

const host = new OrtWorkerHost<
	ParsedVoxNexusModel,
	VoxNexusStreamSession,
	VoxNexusStreamInitFrame,
	EngineEvent
>({
	parse: parseModel,
	validate: (parsed, signatures) => validateModel(signatures, parsed),
	createSession: (session, parsed, ortHost) =>
		new VoxNexusStreamSession(session, {
			engine: new VoxNexusStreamEngine({
				encoder: ortHost.adapter(0),
				decoder: ortHost.adapter(1),
				joiner: ortHost.adapter(2),
				tokens: parsed.tokens,
				stateSpecs: buildStreamingStateSpec(ortHost.signatures[0]),
				transducerConfig: parsed.transducerConfig,
			}),
			vad:
				parsed.vad && parsed.vadCmvn && ortHost.sessions[3]
					? new VadRunner(ortHost.adapter(3), parsed.vad, parsed.vadCmvn)
					: null,
			emit: (event) => port.postMessage(event),
		}),
	stopSession: (session) => session.stop(),
	disposeSession: (session) => session.dispose(),
	readyEvent: (ortHost) => ({
		t: "ready",
		encoder: ortHost.signatures[0],
		decoder: ortHost.signatures[1],
		joiner: ortHost.signatures[2] ?? null,
		vad: ortHost.signatures[3] ?? null,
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
	const data = event.data;
	switch (data.t) {
		case "init":
			if (data.arch === "voxnexus-streaming") {
				host.enqueue(() => host.init(data));
			} else {
				port.postMessage({
					t: "error",
					code: "invalid-model",
					detail: `VoxNexus Worker 收到不支持的模型架构：${data.arch}`,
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
