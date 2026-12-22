// engine Worker 主线程客户端：协议适配 + 共享 worker-client 骨架。
// 按模型 arch 选择 Worker 入口：Paraformer → engine-worker；VoxNexus → voxnexus-worker。
import { engineError, validateInitInput } from "@/engine/errors";
import { isEngineEvent } from "@/engine/guards";
import type { EngineCallbacks, EngineClientHandle, EngineInitInput } from "@/engine/types";
import { createWorkerClient, type SessionCommandPort } from "@/engine/worker-client";
import { isTypedPort } from "@/lib/guards";

import { exactBuffer } from "../../workers/engine/buffers";
import type {
	EngineCommand,
	EngineEvent,
	EngineInitFrame,
	EnginePcmFrame,
	MainEnginePort,
} from "../../workers/engine/protocol";

function connectPort(
	input: EngineInitInput,
	worker: Worker,
): SessionCommandPort<EngineEvent> | null {
	const candidate: unknown = worker;
	if (!isTypedPort<EngineCommand, EngineEvent>(candidate)) return null;
	const port: MainEnginePort = candidate;
	return {
		postInit() {
			// 主线程计算 ort 资产基址（public/ort/），Worker 不读取 import.meta.env。
			const ortBase = new URL("ort/", document.baseURI).href;
			if (input.arch === "paraformer") {
				const buffers: ArrayBuffer[] = [exactBuffer(input.encoder), exactBuffer(input.decoder)];
				if (input.vad) buffers.push(exactBuffer(input.vad.model));
				const command: EngineInitFrame = {
					t: "init",
					arch: "paraformer",
					buffers,
					tokens: input.tokens,
					amMvn: input.amMvn,
					configYaml: input.configYaml,
					vad: input.vad ? { configYaml: input.vad.configYaml, amMvn: input.vad.amMvn } : null,
					ortBase,
					numThreads: input.numThreads,
				};
				port.postMessage(command, buffers);
				return buffers;
			}
			const buffers: ArrayBuffer[] = [
				exactBuffer(input.encoder),
				exactBuffer(input.decoder),
				exactBuffer(input.joiner),
			];
			if (input.vad) buffers.push(exactBuffer(input.vad.model));
			const command: EngineInitFrame = {
				t: "init",
				arch: "voxnexus-streaming",
				buffers,
				tokens: input.tokens,
				vad: input.vad ? { configYaml: input.vad.configYaml, amMvn: input.vad.amMvn } : null,
				ortBase,
				numThreads: input.numThreads,
			};
			port.postMessage(command, buffers);
			return buffers;
		},
		postStart(session) {
			port.postMessage({ t: "start", session });
		},
		postPcm(payload) {
			const frame: EnginePcmFrame = { ...payload, t: "pcm" };
			port.postMessage(frame, [frame.buffer]);
		},
		postStop() {
			port.postMessage({ t: "stop" });
		},
		postDispose() {
			port.postMessage({ t: "dispose" });
		},
		bind(onData) {
			port.onmessage = ({ data }) => onData(data);
		},
		detach() {
			port.onmessage = null;
		},
	};
}

export function startEngine(
	input: EngineInitInput,
	callbacks: EngineCallbacks,
): EngineClientHandle {
	const client = createWorkerClient<EngineEvent>({
		spawn: () =>
			input.arch === "voxnexus-streaming"
				? new Worker(new URL("../../workers/engine/voxnexus-worker.ts", import.meta.url), {
						type: "module",
					})
				: new Worker(new URL("../../workers/engine/engine-worker.ts", import.meta.url), {
						type: "module",
					}),
		isEvent: isEngineEvent,
		workerLabel: "engine",
		backpressure: true,
		validateInit: () => validateInitInput(input),
		connect: (worker) => connectPort(input, worker),
		onError: (error) => callbacks.onError(error),
		onNotice: (message) => callbacks.onNotice?.(message),
		onEvent: (data, api) => {
			switch (data.t) {
				case "ready":
					api.markReady();
					callbacks.onReady(data);
					break;
				case "started":
					break;
				case "ack":
					if (!api.flow.isCurrent(data.session)) break;
					api.send(api.flow.onAck());
					callbacks.onAck?.();
					break;
				case "result":
					if (!api.flow.isCurrent(data.session)) break;
					callbacks.onResult?.(data);
					break;
				case "segment":
					if (!api.flow.isCurrent(data.session)) break;
					callbacks.onSegment?.(data);
					break;
				case "stopped":
					if (!api.flow.isCurrent(data.session)) break;
					api.flow.reset();
					callbacks.onStopped?.();
					break;
				case "error":
					if (api.flow.isStaleError(data.session)) break;
					api.fail(engineError(data.code, data.detail));
					break;
				case "disposed":
					api.disposed();
					break;
			}
		},
	});

	return {
		get state() {
			return client.state;
		},
		get audioMs() {
			return client.flow.audioMs;
		},
		start: () => client.start(),
		push: (chunk) => client.push(chunk),
		stop: () => client.stop(),
		dispose: () => client.dispose(),
	};
}
