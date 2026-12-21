// 串行链：Worker 命令按到达顺序排队执行（stop 可能在 final 块推理期间到达）。
// 任务内部各自处理预期错误；此处兜底未捕获异常，避免链静默中断导致事件永不到达。
// 纯模块：不依赖 Worker 全局。

export class SerialChain {
	private chain: Promise<void> = Promise.resolve();
	private readonly onUnhandled: (error: unknown) => void;

	constructor(onUnhandled: (error: unknown) => void) {
		this.onUnhandled = onUnhandled;
	}

	enqueue(task: () => void | Promise<void>): void {
		this.chain = this.chain.then(task).catch(this.onUnhandled);
	}
}
