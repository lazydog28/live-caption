// Worker 客户端骨架：Worker 创建、端口校验、会话状态、SessionFlow 发送、dispose 与 dev 校验。
// 流式 / 精修客户端只提供协议适配（命令帧与事件分发）。
import { describeError, engineError } from "@/engine/errors";
import { SessionFlow, type SendIntent } from "@/engine/session-flow";
import type { EngineError, EngineState } from "@/engine/types";

import type { PcmPayload } from "../../workers/protocol";

const DEV = import.meta.env?.DEV === true;

/** 协议适配器：把公共发送意图与本协议命令落到 typed postMessage。 */
export interface SessionCommandPort<Event> {
	/** 发送 init 帧（含模型字节 transfer），返回被 transfer 的 buffer 列表供 dev 校验。 */
	postInit(): ArrayBuffer[];
	postStart(session: number): void;
	postPcm(payload: PcmPayload): void;
	postStop(): void;
	postDispose(): void;
	bind(onData: (data: Event) => void): void;
	detach(): void;
}

export interface WorkerClientApi {
	readonly flow: SessionFlow;
	send(intents: readonly SendIntent[]): void;
	/** ready 帧处理完成后调用，把会话状态置为 ready。 */
	markReady(): void;
	/** 协议错误事件：状态置 error、清空 flow 后同步通知调用方。 */
	fail(error: EngineError): void;
	disposed(): void;
}

export interface WorkerClientSpec<Event extends { t: string }> {
	spawn(): Worker;
	isEvent(data: unknown): data is Event;
	workerLabel: string;
	backpressure: boolean;
	validateInit(): EngineError | null;
	connect(worker: Worker): SessionCommandPort<Event> | null;
	onEvent(data: Event, api: WorkerClientApi): void;
	onError(error: EngineError): void;
	onNotice?(message: string): void;
}

export interface WorkerClientHandle {
	readonly state: EngineState;
	readonly flow: SessionFlow;
	start(): void;
	stop(): void;
	push(chunk: PcmPayload): boolean;
	dispose(): void;
}

export function createWorkerClient<Event extends { t: string }>(
	spec: WorkerClientSpec<Event>,
): WorkerClientHandle {
	let state: EngineState = "loading";
	let worker: Worker | null = null;
	let port: SessionCommandPort<Event> | null = null;
	let disposed = false;
	const flow = new SessionFlow({ backpressure: spec.backpressure });

	const send = (intents: readonly SendIntent[]): void => {
		if (disposed || !port) return;
		const activePort = port;
		for (const intent of intents) {
			switch (intent.t) {
				case "start":
					activePort.postStart(intent.session);
					break;
				case "pcm":
					activePort.postPcm(intent.payload);
					break;
				case "stop":
					activePort.postStop();
					break;
			}
		}
	};

	// 本地构造失败同步置 error，onError 回调延迟到微任务：
	// 调用方返回并保存 handle 后再执行回调，避免回调里 dispose 踩到未赋值的 handle。
	const failLocal = (error: EngineError): void => {
		if (disposed) return;
		state = "error";
		flow.reset();
		queueMicrotask(() => {
			if (!disposed) spec.onError(error);
		});
	};

	const api: WorkerClientApi = {
		flow,
		send,
		markReady() {
			state = "ready";
		},
		fail(error) {
			state = "error";
			flow.reset();
			spec.onError(error);
		},
		disposed() {
			state = "disposed";
		},
	};

	const handle: WorkerClientHandle = {
		get state() {
			return state;
		},
		flow,
		start() {
			if (state !== "ready" || !worker) return;
			send(flow.start());
		},
		push(chunk: PcmPayload): boolean {
			if (state !== "ready" || !worker) return false;
			const outcome = flow.push(chunk);
			if (outcome.notice) spec.onNotice?.(outcome.notice);
			send(outcome.intents);
			return outcome.accepted;
		},
		stop() {
			if (state !== "ready" || !worker) return;
			send(flow.stop());
		},
		dispose() {
			if (disposed) return;
			disposed = true;
			flow.reset();
			if (worker) {
				if (port && (state === "loading" || state === "ready")) {
					try {
						port.postDispose();
					} catch {
						// Worker 已不可用，忽略。
					}
				}
				port?.detach();
				worker.onerror = null;
				worker.terminate();
				worker = null;
			}
			port = null;
			state = "disposed";
		},
	};

	const invalid = spec.validateInit();
	if (invalid) {
		failLocal(invalid);
		return handle;
	}

	let created: Worker;
	try {
		created = spec.spawn();
	} catch (error) {
		failLocal(engineError("wasm-load", describeError(error)));
		return handle;
	}
	const connection = spec.connect(created);
	if (!connection) {
		created.terminate();
		failLocal(engineError("unknown", "内部错误：Worker 端口不可用"));
		return handle;
	}
	worker = created;
	port = connection;

	connection.bind((data) => {
		if (disposed) return;
		if (DEV && !spec.isEvent(data)) {
			failLocal(engineError("unknown", `协议异常：${JSON.stringify(data)}`));
			return;
		}
		spec.onEvent(data, api);
	});
	created.onerror = (event) => {
		failLocal(engineError("unknown", event.message || `${spec.workerLabel} Worker 异常退出`));
	};

	const buffers = connection.postInit();
	if (DEV && buffers.some((buffer) => buffer.byteLength !== 0)) {
		failLocal(engineError("unknown", "内部错误：模型字节未成功 transfer"));
	}
	return handle;
}
