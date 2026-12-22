// 一次性 UI 焦点意图：模型管理对话框内的控件（如令牌输入框）挂载后消费并清空。
// 用作外部 store，便于在异步操作（toast 动作）中请求焦点而不依赖 DOM 时序。
let pending = false;
const listeners = new Set<() => void>();

const emit = (): void => {
	for (const listener of listeners) listener();
};

export const modelManagerFocusStore = {
	subscribe: (listener: () => void): (() => void) => {
		listeners.add(listener);
		return () => listeners.delete(listener);
	},
	getSnapshot: (): boolean => pending,
	getServerSnapshot: (): boolean => false,
	request: (): void => {
		if (pending) return;
		pending = true;
		emit();
	},
	consume: (): boolean => {
		if (!pending) return false;
		pending = false;
		emit();
		return true;
	},
};
