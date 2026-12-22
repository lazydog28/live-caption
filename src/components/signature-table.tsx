import type { SessionSignatures, TensorSignature } from "@/engine/types";

function SignatureRow({ label, items }: { label: string; items: TensorSignature[] }) {
	return (
		<div className="flex flex-col gap-1">
			<span className="text-[11px] tracking-wide text-muted-foreground">
				{label}（{items.length}）
			</span>
			<ul className="flex flex-col gap-0.5 font-mono text-xs">
				{items.map((item) => (
					<li key={item.name} className="break-all">
						{item.name}: {item.type}
						{item.dims.length > 0 ? ` [${item.dims.join(", ")}]` : ""}
					</li>
				))}
			</ul>
		</div>
	);
}

export function SignatureTable({
	title,
	signatures,
}: {
	title: string;
	signatures: SessionSignatures;
}) {
	return (
		<div className="flex flex-col gap-2 rounded-lg border bg-muted/20 p-3">
			<h4 className="text-xs font-medium">{title}</h4>
			<SignatureRow label="输入" items={signatures.inputs} />
			<SignatureRow label="输出" items={signatures.outputs} />
		</div>
	);
}
