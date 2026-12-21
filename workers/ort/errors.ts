// Worker 与主线程共用的错误文本格式化（纯模块，不依赖 Worker 全局）。
export const describeError = (error: unknown): string =>
	error instanceof Error ? `${error.name}: ${error.message}` : String(error);
