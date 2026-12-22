// 画中画窗口状态机（框架无关）：负责打开 / 取消 / 重试 / 关闭、回退页内小窗、
// 独立窗口生命周期与自包含样式注入；React 侧只订阅快照并渲染。

import {
	ensureCaptionStyles,
	loadCaptionStyles,
	openCaptionWindow,
	prepareCaptionWindow,
	type CaptionWindowHandle,
} from "@/lib/caption-window";

export interface CaptionWindowError {
	message: string;
	detail: string;
}

export interface ActiveCaptionWindow extends CaptionWindowHandle {
	root: HTMLElement;
}

export interface CaptionWindowSnapshot {
	floating: ActiveCaptionWindow | null;
	inlineOpen: boolean;
	opening: boolean;
	error: CaptionWindowError | null;
}

const IDLE_SNAPSHOT: CaptionWindowSnapshot = {
	floating: null,
	inlineOpen: false,
	opening: false,
	error: null,
};

type Listener = () => void;

export class CaptionWindowController {
	#listeners = new Set<Listener>();
	#snapshot: CaptionWindowSnapshot = IDLE_SNAPSHOT;
	#active = false;
	#requested = false;
	#opening = false;
	#floatingCleanup: (() => void) | null = null;

	subscribe = (listener: Listener): (() => void) => {
		this.#listeners.add(listener);
		return () => {
			this.#listeners.delete(listener);
		};
	};

	getSnapshot = (): CaptionWindowSnapshot => this.#snapshot;

	attach(): void {
		this.#active = true;
	}

	dispose(): void {
		this.#active = false;
		this.#requested = false;
		this.#opening = false;
		this.#detachFloatingListeners();
		const floating = this.#snapshot.floating;
		this.#snapshot = IDLE_SNAPSHOT;
		floating?.window.close();
	}

	async open(): Promise<void> {
		if (!this.#active) return;
		this.#requested = true;
		const current = this.#snapshot.floating;
		if (current !== null) {
			if (!current.window.closed) {
				current.window.focus();
				return;
			}
			this.#detachFloatingListeners();
			this.#setSnapshot({ ...this.#snapshot, floating: null });
		}
		if (this.#opening) return;
		this.#opening = true;
		this.#setSnapshot({ ...this.#snapshot, opening: true, error: null });

		let target: CaptionWindowHandle | null = null;
		const windowPromise = openCaptionWindow();
		const stylesPromise = loadCaptionStyles();
		try {
			target = await windowPromise;
			const css = await stylesPromise;
			if (!this.#active || !this.#requested) {
				target.window.close();
				return;
			}
			const root = prepareCaptionWindow(target.window, css);
			this.#opening = false;
			this.#showFloating(target, root);
		} catch (cause) {
			target?.window.close();
			if (!this.#active || !this.#requested) return;
			const css = await stylesPromise.catch(() => null);
			if (css !== null) ensureCaptionStyles(document, css);
			this.#opening = false;
			this.#setSnapshot({
				...this.#snapshot,
				inlineOpen: true,
				opening: false,
				error: {
					message: "当前浏览器使用页面内小窗。需要跨应用置顶时，请用 Chrome 或 Edge 打开本应用。",
					detail: cause instanceof Error ? cause.message : String(cause),
				},
			});
		} finally {
			if (this.#opening) {
				this.#opening = false;
				if (this.#active) this.#setSnapshot({ ...this.#snapshot, opening: false });
			}
		}
	}

	returnToPage(): void {
		this.#requested = false;
		const floating = this.#snapshot.floating;
		this.#detachFloatingListeners();
		this.#setSnapshot({ ...this.#snapshot, floating: null, inlineOpen: false, error: null });
		window.focus();
		floating?.window.close();
	}

	#showFloating(target: CaptionWindowHandle, root: HTMLElement): void {
		this.#detachFloatingListeners();
		const targetWindow = target.window;
		const handleClose = (): void => {
			this.#requested = false;
			this.#detachFloatingListeners();
			if (this.#active) this.#setSnapshot({ ...this.#snapshot, floating: null });
		};
		const closeWithHostPage = (): void => {
			targetWindow.close();
		};
		targetWindow.addEventListener("pagehide", handleClose);
		window.addEventListener("pagehide", closeWithHostPage);
		this.#floatingCleanup = () => {
			targetWindow.removeEventListener("pagehide", handleClose);
			window.removeEventListener("pagehide", closeWithHostPage);
		};
		this.#setSnapshot({
			...this.#snapshot,
			floating: { ...target, root },
			inlineOpen: false,
			error: null,
			opening: false,
		});
	}

	#detachFloatingListeners(): void {
		this.#floatingCleanup?.();
		this.#floatingCleanup = null;
	}

	#setSnapshot(next: CaptionWindowSnapshot): void {
		this.#snapshot = next;
		for (const listener of this.#listeners) listener();
	}
}
