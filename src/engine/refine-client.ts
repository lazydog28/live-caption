// 精修 Worker 主线程客户端：无背压协议适配 + 共享 worker-client 骨架。
// init 按 arch 判别：sensevoice / voxnexus-offline。
import { engineError, validateInitInput } from "@/engine/errors";
import { isRefineEvent } from "@/engine/guards";
import type { RefineCallbacks, RefineClientHandle, RefineInitInput } from "@/engine/types";
import { createWorkerClient, type SessionCommandPort } from "@/engine/worker-client";
import { isTypedPort } from "@/lib/guards";

import { exactBuffer } from "../../workers/engine/buffers";
import type { PcmPayload } from "../../workers/protocol";
import type {
	MainRefinePort,
	RefineCommand,
	RefineEvent,
	RefineInitFrame,
} from "../../workers/refine/protocol";

function connectPort(
	input: RefineInitInput,
	worker: Worker,
): { connection: SessionCommandPort<RefineEvent>; port: MainRefinePort } | null {
	const candidate: unknown = worker;
	if (!isTypedPort<RefineCommand, RefineEvent>(candidate)) return null;
	const port: MainRefinePort = candidate;
	const connection: SessionCommandPort<RefineEvent> = {
		postInit() {
			const ortBase = new URL("ort/", document.baseURI).href;
			if (input.arch === "sensevoice") {
				const modelBuffer = exactBuffer(input.model);
				const command: RefineInitFrame = {
					t: "init",
					arch: "sensevoice",
					buffers: [modelBuffer],
					tokens: input.tokens,
					amMvn: input.amMvn,
					configYaml: input.configYaml,
					ortBase,
					numThreads: input.numThreads,
				};
				port.postMessage(command, [modelBuffer]);
				return [modelBuffer];
			}
			const buffers: ArrayBuffer[] = [
				exactBuffer(input.encoder),
				exactBuffer(input.decoder),
				exactBuffer(input.joiner),
			];
			const command: RefineInitFrame = {
				t: "init",
				arch: "voxnexus-offline",
				buffers,
				tokens: input.tokens,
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
			const frame: PcmPayload & { t: "pcm" } = { ...payload, t: "pcm" };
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
	return { connection, port };
}

export function startRefine(
	input: RefineInitInput,
	callbacks: RefineCallbacks,
): RefineClientHandle {
	let port: MainRefinePort | null = null;
	const client = createWorkerClient<RefineEvent>({
		spawn: () =>
			new Worker(new URL("../../workers/refine/refine-worker.ts", import.meta.url), {
				type: "module",
			}),
		isEvent: isRefineEvent,
		workerLabel: "精修",
		backpressure: false,
		validateInit: () => validateInitInput(input),
		connect: (worker) => {
			const connected = connectPort(input, worker);
			if (!connected) return null;
			port = connected.port;
			return connected.connection;
		},
		onError: (error) => callbacks.onError(error),
		onEvent: (data, api) => {
			switch (data.t) {
				case "ready":
					api.markReady();
					callbacks.onReady({
						arch: data.arch,
						numThreads: data.numThreads,
						crossOriginIsolated: data.crossOriginIsolated,
					});
					break;
				case "started":
					break;
				case "finalized":
					// 宽限到期已 stop 后到达的 finalized 不得再改写已标记未复核/已导出的行。
					if (!api.flow.isCurrent(data.session) || api.flow.currentPhase !== "accepting") break;
					callbacks.onFinalized?.(data);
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
		start: () => client.start(),
		push: (chunk) => {
			client.push(chunk);
		},
		segment: (segment) => {
			if (client.state !== "ready" || !port || client.flow.currentPhase !== "accepting") return;
			port.postMessage({
				t: "segment",
				session: client.flow.currentGeneration,
				segmentId: segment.segmentId,
				startMs: segment.startMs,
				endMs: segment.endMs,
			});
		},
		stop: () => client.stop(),
		dispose: () => {
			port = null;
			client.dispose();
		},
	};
}
