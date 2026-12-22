import {
	createContext,
	useCallback,
	useContext,
	useMemo,
	useState,
	useSyncExternalStore,
	type ReactNode,
} from "react";

import { useModelInstall, type UseModelInstallResult } from "@/hooks/use-model-install";
import { useModelSelection } from "@/hooks/use-model-selection";
import type { BundleKey } from "@/model/manifest";
import { resolveSelection, type InstalledRecords, type ResolvedSelection } from "@/model/selection";

import { modelManagerFocusStore } from "./model-manager-focus";

export type ModelManagerView = "list" | BundleKey;

/** 模型目录：安装记录与当前生效模型，变化频率低（安装 / 删除 / 切换选择）。 */
export interface ModelCatalogValue {
	initializing: boolean;
	records: InstalledRecords;
	resolved: ResolvedSelection;
}

/** 模型管理对话框：打开状态与当前视图。 */
export interface ModelDialogValue {
	open: boolean;
	setOpen: (open: boolean) => void;
	openManager: () => void;
	view: ModelManagerView;
	setView: (view: ModelManagerView) => void;
}

const ModelCatalogContext = createContext<ModelCatalogValue | null>(null);
const ModelDialogContext = createContext<ModelDialogValue | null>(null);
const ModelInstallContext = createContext<UseModelInstallResult | null>(null);

export function ModelManagerProvider({ children }: { children: ReactNode }) {
	const [open, setOpen] = useState(false);
	const [view, setView] = useState<ModelManagerView>("list");
	const openManager = useCallback(() => {
		setOpen(true);
		setView("list");
	}, []);
	const install = useModelInstall({
		onOpenManager: openManager,
		requestFocus: modelManagerFocusStore.request,
	});
	const { selection } = useModelSelection();
	const resolved = useMemo(
		() => resolveSelection(selection, install.records),
		[selection, install.records],
	);

	const catalog = useMemo<ModelCatalogValue>(
		() => ({ initializing: install.initializing, records: install.records, resolved }),
		[install.initializing, install.records, resolved],
	);
	const dialog = useMemo<ModelDialogValue>(
		() => ({ open, setOpen, openManager, view, setView }),
		[open, openManager, view],
	);

	return (
		<ModelInstallContext.Provider value={install}>
			<ModelCatalogContext.Provider value={catalog}>
				<ModelDialogContext.Provider value={dialog}>{children}</ModelDialogContext.Provider>
			</ModelCatalogContext.Provider>
		</ModelInstallContext.Provider>
	);
}

/** 安装 / 下载 / 导出操作与进度（进度 tick 会更新，只在需要的组件订阅）。 */
export function useModelInstallState(): UseModelInstallResult {
	const value = useContext(ModelInstallContext);
	if (!value) throw new Error("useModelInstallState 必须在 ModelManagerProvider 内使用");
	return value;
}

/** 已安装记录、初始化状态与当前生效模型（低频）。 */
export function useModelCatalog(): ModelCatalogValue {
	const value = useContext(ModelCatalogContext);
	if (!value) throw new Error("useModelCatalog 必须在 ModelManagerProvider 内使用");
	return value;
}

/** 模型管理对话框的打开状态与视图。 */
export function useModelDialog(): ModelDialogValue {
	const value = useContext(ModelDialogContext);
	if (!value) throw new Error("useModelDialog 必须在 ModelManagerProvider 内使用");
	return value;
}

/** 一次性聚焦意图：模型管理打开后令牌输入框挂载时消费。 */
export function useModelManagerFocus(): boolean {
	return useSyncExternalStore(
		modelManagerFocusStore.subscribe,
		modelManagerFocusStore.getSnapshot,
		modelManagerFocusStore.getServerSnapshot,
	);
}

export function consumeModelManagerFocus(): void {
	modelManagerFocusStore.consume();
}
