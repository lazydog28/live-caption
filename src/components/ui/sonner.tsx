import {
	CircleCheckIcon,
	InfoIcon,
	Loader2Icon,
	OctagonXIcon,
	TriangleAlertIcon,
} from "lucide-react";
import { useSyncExternalStore, type CSSProperties } from "react";
import { Toaster as Sonner, type ToasterProps } from "sonner";

type ResolvedTheme = "light" | "dark";

type ToasterStyle = CSSProperties & Record<`--${string}`, string>;

const TOASTER_STYLE: ToasterStyle = {
	"--normal-bg": "var(--popover)",
	"--normal-text": "var(--popover-foreground)",
	"--normal-border": "var(--border)",
	"--border-radius": "var(--radius)",
};

function subscribeDocumentTheme(onStoreChange: () => void): () => void {
	const observer = new MutationObserver(onStoreChange);
	observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
	return () => observer.disconnect();
}

function getDocumentTheme(): ResolvedTheme {
	return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

function getServerDocumentTheme(): ResolvedTheme {
	return "light";
}

export function Toaster(props: ToasterProps) {
	const theme = useSyncExternalStore(
		subscribeDocumentTheme,
		getDocumentTheme,
		getServerDocumentTheme,
	);

	return (
		<Sonner
			theme={theme}
			className="toaster group"
			containerAriaLabel="通知"
			icons={{
				success: <CircleCheckIcon className="size-4" />,
				info: <InfoIcon className="size-4" />,
				warning: <TriangleAlertIcon className="size-4" />,
				error: <OctagonXIcon className="size-4" />,
				loading: <Loader2Icon className="size-4 animate-spin" />,
			}}
			style={TOASTER_STYLE}
			toastOptions={{
				closeButtonAriaLabel: "关闭通知",
				classNames: {
					toast: "cn-toast",
				},
			}}
			{...props}
		/>
	);
}
