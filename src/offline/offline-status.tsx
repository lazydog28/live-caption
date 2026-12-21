// Service Worker 注册与离线就绪状态：只在 App 根部挂一次，页面通过 context 消费。
// vite-pwa 的 onOfflineReady 只在首次安装时回调；已有 active SW 的后续打开靠 ready 兜底判定。
import {
	createContext,
	useContext,
	useEffect,
	useMemo,
	useState,
	useSyncExternalStore,
	type ReactNode,
} from "react";
import { useRegisterSW } from "virtual:pwa-register/react";

export type OfflineStatus = "unsupported" | "registering" | "ready" | "error";

export interface OfflineStatusValue {
	status: OfflineStatus;
	needRefresh: boolean;
	updateServiceWorker: () => Promise<void>;
	dismissRefresh: () => void;
}

const ENABLE_SW = import.meta.env.PROD;

const FALLBACK: OfflineStatusValue = {
	status: "unsupported",
	needRefresh: false,
	updateServiceWorker: () => Promise.resolve(),
	dismissRefresh: () => undefined,
};

const OfflineStatusContext = createContext<OfflineStatusValue>(FALLBACK);

const subscribeNoop = (): (() => void) => () => undefined;
const getSwSupported = (): boolean =>
	typeof navigator !== "undefined" && "serviceWorker" in navigator;
// 服务端渲染先按支持处理，避免首屏显示不一致；客户端水合后再取真实能力。
const getSwSupportedServer = (): boolean => true;

function deriveStatus(
	enabled: boolean,
	supported: boolean,
	offlineReady: boolean,
	active: boolean,
	registrationFailed: boolean,
): OfflineStatus {
	if (!enabled || !supported) return "unsupported";
	if (offlineReady || active) return "ready";
	if (registrationFailed) return "error";
	return "registering";
}

export function useOfflineStatus(): OfflineStatusValue {
	return useContext(OfflineStatusContext);
}

export function OfflineStatusProvider({ children }: { children: ReactNode }) {
	const [registrationFailed, setRegistrationFailed] = useState(false);
	const swSupported = useSyncExternalStore(subscribeNoop, getSwSupported, getSwSupportedServer);
	const [active, setActive] = useState(false);
	const {
		offlineReady: [offlineReady],
		needRefresh: [needRefresh, setNeedRefresh],
		updateServiceWorker,
	} = useRegisterSW({
		immediate: ENABLE_SW,
		onRegisterError: () => setRegistrationFailed(true),
	});

	useEffect(() => {
		if (!ENABLE_SW || !swSupported) return;
		let cancelled = false;
		const markActive = (): void => {
			void navigator.serviceWorker.ready
				.then((registration) => {
					if (cancelled) return;
					if (registration.active?.state === "activated") setActive(true);
				})
				.catch(() => undefined);
		};
		markActive();
		navigator.serviceWorker.addEventListener("controllerchange", markActive);
		return () => {
			cancelled = true;
			navigator.serviceWorker.removeEventListener("controllerchange", markActive);
		};
	}, [swSupported]);

	const status = deriveStatus(ENABLE_SW, swSupported, offlineReady, active, registrationFailed);

	const value = useMemo<OfflineStatusValue>(
		() => ({
			status,
			needRefresh,
			updateServiceWorker: () => updateServiceWorker(),
			dismissRefresh: () => setNeedRefresh(false),
		}),
		[status, needRefresh, updateServiceWorker, setNeedRefresh],
	);

	return <OfflineStatusContext.Provider value={value}>{children}</OfflineStatusContext.Provider>;
}
