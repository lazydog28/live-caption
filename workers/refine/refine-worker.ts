// 精修 Worker：协议适配 + 共享 ort 宿主 + RefineSession 接线。
// 输入：主线程转发的 100ms PCM 与 VAD 段命令；输出：finalized / stopped / error 等事件。
import { parseAmMvn, type CmvnStats } from "../engine/frontend/cmvn.ts";
import { parseYamlSubset } from "../engine/frontend/config.ts";
import { parseTokens } from "../engine/inference/tokens.ts";
import { OrtWorkerHost } from "../ort/worker-host.ts";
import type { RefineCommand, RefineEvent, RefineInitFrame, RefineWorkerPort } from "./protocol.ts";
import { RefineSession } from "./refine-session.ts";
import {
	parseSenseVoiceConfig,
	type SenseVoiceConfig,
	validateSenseVoiceSignatures,
} from "./sensevoice/config.ts";
import { SenseVoiceRunner } from "./sensevoice/runner.ts";

const port: RefineWorkerPort = self;

interface ParsedModel {
	config: SenseVoiceConfig;
	cmvn: CmvnStats;
	tokens: readonly string[];
}

const host = new OrtWorkerHost<ParsedModel, RefineSession, RefineInitFrame, RefineEvent>({
	parse: (frame) => {
		const config = parseSenseVoiceConfig(parseYamlSubset(frame.configYaml));
		return {
			config,
			tokens: parseTokens(frame.tokens),
			cmvn: parseAmMvn(frame.amMvn, config.frontend.nMels * config.frontend.lfrM),
		};
	},
	validate: (parsed, signatures) => {
		const frontendDim = parsed.config.frontend.nMels * parsed.config.frontend.lfrM;
		validateSenseVoiceSignatures(signatures[0], frontendDim, parsed.tokens.length);
	},
	createSession: (session, parsed, ortHost) =>
		new RefineSession(session, {
			runner: new SenseVoiceRunner(ortHost.adapter(0), parsed.config, parsed.cmvn, parsed.tokens),
			emit: (event) => port.postMessage(event),
		}),
	stopSession: (session) => session.stop(),
	disposeSession: (session) => session.dispose(),
	readyEvent: (ortHost) => ({
		t: "ready",
		sensevoice: ortHost.signatures[0],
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
