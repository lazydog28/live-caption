// 精修 Worker：协议适配 + 共享 ort 宿主 + RefineSession 接线。
// 按 init 的 arch 分派：sensevoice（CTC 复核）或 voxnexus-offline（transducer 整段复核）。
// 输入：主线程转发的 100ms PCM 与 VAD 段命令；输出：finalized / stopped / error 等事件。
import { parseAmMvn, type CmvnStats } from "../engine/frontend/cmvn.ts";
import { parseYamlSubset } from "../engine/frontend/config.ts";
import { parseTokens } from "../engine/inference/tokens.ts";
import {
	parseVoxNexusTokens,
	validateVoxNexusOfflineEncoder,
	validateVoxNexusTransducer,
	VOXNEXUS_TRANSDUCER_CONFIG,
	withVoxNexusDecodeTuning,
} from "../engine/voxnexus/config.ts";
import type { TransducerConfig } from "../engine/voxnexus/transducer.ts";
import { OrtWorkerHost } from "../ort/worker-host.ts";
import type { RefineCommand, RefineEvent, RefineInitFrame, RefineWorkerPort } from "./protocol.ts";
import { RefineSession, type SegmentTranscriber } from "./refine-session.ts";
import {
	parseSenseVoiceConfig,
	type SenseVoiceConfig,
	validateSenseVoiceSignatures,
} from "./sensevoice/config.ts";
import { SenseVoiceRunner } from "./sensevoice/runner.ts";
import { VoxNexusOfflineRunner } from "./voxnexus/runner.ts";

const port: RefineWorkerPort = self;

type ParsedRefineModel =
	| {
			arch: "sensevoice";
			config: SenseVoiceConfig;
			cmvn: CmvnStats;
			tokens: readonly string[];
	  }
	| {
			arch: "voxnexus-offline";
			tokens: readonly string[];
			transducerConfig: TransducerConfig;
	  };

function parseModel(frame: RefineInitFrame): ParsedRefineModel {
	if (frame.arch === "sensevoice") {
		const config = parseSenseVoiceConfig(parseYamlSubset(frame.configYaml));
		return {
			arch: "sensevoice",
			config,
			tokens: parseTokens(frame.tokens),
			cmvn: parseAmMvn(frame.amMvn, config.frontend.nMels * config.frontend.lfrM),
		};
	}
	const tokens = parseVoxNexusTokens(frame.tokens);
	return {
		arch: "voxnexus-offline",
		tokens,
		transducerConfig: withVoxNexusDecodeTuning(VOXNEXUS_TRANSDUCER_CONFIG, frame.decode),
	};
}

const host = new OrtWorkerHost<ParsedRefineModel, RefineSession, RefineInitFrame, RefineEvent>({
	parse: parseModel,
	validate: (parsed, signatures) => {
		if (parsed.arch === "sensevoice") {
			const frontendDim = parsed.config.frontend.nMels * parsed.config.frontend.lfrM;
			validateSenseVoiceSignatures(signatures[0], frontendDim, parsed.tokens.length);
			return;
		}
		const encoder = signatures[0];
		const decoder = signatures[1];
		const joiner = signatures[2];
		if (!encoder || !decoder || !joiner) {
			throw new Error("VoxNexus 非流式模型需要 encoder / decoder / joiner 三个图");
		}
		validateVoxNexusOfflineEncoder(encoder);
		validateVoxNexusTransducer(decoder, joiner, parsed.tokens.length);
	},
	createSession: (session, parsed, ortHost) => {
		const runner: SegmentTranscriber =
			parsed.arch === "sensevoice"
				? new SenseVoiceRunner(ortHost.adapter(0), parsed.config, parsed.cmvn, parsed.tokens)
				: new VoxNexusOfflineRunner(
						ortHost.adapter(0),
						ortHost.adapter(1),
						ortHost.adapter(2),
						parsed.tokens,
						parsed.transducerConfig,
					);
		return new RefineSession(session, { runner, emit: (event) => port.postMessage(event) });
	},
	stopSession: (session) => session.stop(),
	disposeSession: (session) => session.dispose(),
	readyEvent: (ortHost, parsed) => ({
		t: "ready",
		arch: parsed.arch,
		numThreads: ortHost.numThreads,
		crossOriginIsolated: self.crossOriginIsolated,
	}),
	startedEvent: (session) => ({ t: "started", session }),
	stoppedEvent: (session) => ({ t: "stopped", session }),
	disposedEvent: () => ({ t: "disposed" }),
	errorEvent: (code, detail, session) =>
		session === undefined ? { t: "error", code, detail } : { t: "error", session, code, detail },
	emit: (event) => port.postMessage(event),
});

port.onmessage = (event) => {
	const data: RefineCommand = event.data;
	switch (data.t) {
		case "init":
			host.enqueue(() => host.init(data));
			break;
		case "start":
			host.enqueue(() => host.start(data.session));
			break;
		case "pcm":
			host.enqueue(() => host.current?.append(data));
			break;
		case "segment":
			host.enqueue(() => host.current?.segment(data));
			break;
		case "stop":
			host.enqueue(() => host.stop());
			break;
		case "dispose":
			host.enqueue(() => host.dispose());
			break;
	}
};
