// 共享 ORT Worker 宿主：命令串行、init 解析/建 session/签名校验、会话 start/stop、dispose 回收。
// 流式与精修 Worker 只提供解析、校验、会话工厂与协议事件映射。
import type { EngineErrorCode } from "../engine/protocol.ts";
import { describeError } from "./errors.ts";
import { loadOrtSessions, OrtHostError, type OrtSessions } from "./host.ts";
import { SerialChain } from "./serial-chain.ts";
import type { SessionSignatures } from "./session.ts";

export interface OrtInitBase {
	ortBase: string;
	numThreads?: number;
	buffers: readonly ArrayBuffer[];
}

export interface OrtWorkerHostSpec<TParsed, TSession, TInit extends OrtInitBase, TEvent> {
	/** 解析模型文本配置；抛错归一为 invalid-model。 */
	parse(frame: TInit): TParsed;
	validate(parsed: TParsed, signatures: readonly SessionSignatures[]): void;
	createSession(session: number, parsed: TParsed, host: OrtSessions): TSession;
	stopSession(session: TSession): void | Promise<void>;
	disposeSession(session: TSession): void;
	readyEvent(host: OrtSessions, parsed: TParsed): TEvent;
	startedEvent(session: number): TEvent;
	stoppedEvent(session: number): TEvent;
	disposedEvent(): TEvent;
	errorEvent(code: EngineErrorCode, detail: string, session?: number): TEvent;
	emit(event: TEvent): void;
}

export class OrtWorkerHost<TParsed, TSession, TInit extends OrtInitBase, TEvent> {
	private host: OrtSessions | null = null;
	private model: TParsed | null = null;
	private session: TSession | null = null;
	private activeSession: number | null = null;
	private readonly chain: SerialChain;
	private readonly spec: OrtWorkerHostSpec<TParsed, TSession, TInit, TEvent>;

	constructor(spec: OrtWorkerHostSpec<TParsed, TSession, TInit, TEvent>) {
		this.spec = spec;
		this.chain = new SerialChain((error) => {
			spec.emit(spec.errorEvent("unknown", describeError(error), this.activeSession ?? undefined));
		});
	}

	enqueue(task: () => void | Promise<void>): void {
		this.chain.enqueue(task);
	}

	/** 当前会话（未开始 / 已收尾为 null）。 */
	get current(): TSession | null {
		return this.session;
	}

	/** 当前会话代际（无会话时为 null）。 */
	get activeSessionId(): number | null {
		return this.activeSession;
	}

	async init(frame: TInit): Promise<void> {
		const { spec } = this;
		if (this.host) {
			spec.emit(spec.errorEvent("unknown", "重复 init：session 已建立"));
			return;
		}
		let parsed: TParsed;
		try {
			parsed = spec.parse(frame);
		} catch (error) {
			spec.emit(spec.errorEvent("invalid-model", describeError(error)));
			return;
		}
		try {
			// 非跨源隔离环境无法使用多线程 WASM：显式请求 >1 线程时在入口夹到 1，
			// 避免 ORT 内部回退后 ready 仍误报请求值。
			const numThreads =
				frame.numThreads === undefined
					? undefined
					: self.crossOriginIsolated
						? frame.numThreads
						: 1;
			this.host = await loadOrtSessions({
				ortBase: frame.ortBase,
				numThreads,
				buffers: frame.buffers,
				validate: (signatures) => spec.validate(parsed, signatures),
			});
		} catch (error) {
			this.host = null;
			spec.emit(
				spec.errorEvent(
					error instanceof OrtHostError ? error.code : "unknown",
					describeError(error),
				),
			);
			return;
		}
		this.model = parsed;
		spec.emit(spec.readyEvent(this.host, parsed));
	}

	start(session: number): void {
		const { spec } = this;
		if (!this.host || !this.model) {
			spec.emit(spec.errorEvent("unknown", "start 早于 ready"));
			return;
		}
		const currentHost = this.host;
		const currentModel = this.model;
		// 防御：配置已在 init 校验，构造若仍失败也不能让异常逃出 onmessage。
		try {
			if (this.session) spec.disposeSession(this.session);
			this.session = spec.createSession(session, currentModel, currentHost);
		} catch (error) {
			this.session = null;
			spec.emit(spec.errorEvent("invalid-model", describeError(error)));
			return;
		}
		this.activeSession = session;
		spec.emit(spec.startedEvent(session));
	}

	async stop(): Promise<void> {
		const { spec } = this;
		if (this.session) {
			const current = this.session;
			this.session = null;
			await spec.stopSession(current);
		} else {
			spec.emit(spec.stoppedEvent(this.activeSession ?? 0));
		}
		this.activeSession = null;
	}

	async dispose(): Promise<void> {
		const { spec } = this;
		if (this.session) {
			spec.disposeSession(this.session);
			this.session = null;
		}
		this.activeSession = null;
		this.model = null;
		const host = this.host;
		this.host = null;
		await host?.release();
		spec.emit(spec.disposedEvent());
	}
}
