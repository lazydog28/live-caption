// ModelScope 读取权限 token 输入：仅保存在浏览器 localStorage，不随代码分发。
import { cn } from "cn";
import { useEffect, useRef, useState } from "react";

import { ToneBadge } from "@/components/tone-badge";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useLocalStorageStore } from "@/hooks/use-local-storage-store";
import { modelScopeTokenStore, saveModelScopeToken } from "@/storage/modelscope-token";

export interface ModelScopeTokenFieldProps {
	className?: string;
	/** 挂载后是否需要立即聚焦（由一次性聚焦意图驱动）。 */
	focusRequested?: boolean;
	/** 聚焦完成后回调，用于消费聚焦意图。 */
	onFocusHandled?: () => void;
}

export function ModelScopeTokenField({
	className,
	focusRequested = false,
	onFocusHandled,
}: ModelScopeTokenFieldProps) {
	const stored = useLocalStorageStore(modelScopeTokenStore);
	const inputRef = useRef<HTMLInputElement>(null);
	// null = 未编辑：直接展示已保存值；编辑中展示本地草稿。
	const [draft, setDraft] = useState<string | null>(null);
	const value = draft ?? stored;

	useEffect(() => {
		if (!focusRequested) return;
		inputRef.current?.focus({ preventScroll: false });
		onFocusHandled?.();
	}, [focusRequested, onFocusHandled]);
	const trimmed = value.trim();
	const dirty = trimmed !== stored;

	return (
		<div className={cn("rounded-xl border bg-muted/20 p-3", className)}>
			<Field className="gap-2">
				<div className="flex items-center justify-between gap-2">
					<FieldLabel htmlFor="modelscope-token" className="text-xs">
						ModelScope 读取令牌
					</FieldLabel>
					{stored !== "" && <ToneBadge tone="success">已保存</ToneBadge>}
				</div>
				<div className="flex items-center gap-2">
					<Input
						ref={inputRef}
						id="modelscope-token"
						type="password"
						value={value}
						placeholder="ms-..."
						autoComplete="off"
						spellCheck={false}
						onChange={(event) => setDraft(event.target.value)}
						className="flex-1"
					/>
					<Button
						type="button"
						size="sm"
						variant="outline"
						disabled={!dirty}
						onClick={() => {
							saveModelScopeToken(value);
							setDraft(null);
						}}
					>
						保存
					</Button>
					{stored !== "" && (
						<Button
							type="button"
							size="sm"
							variant="ghost"
							onClick={() => {
								setDraft(null);
								saveModelScopeToken("");
							}}
						>
							清除
						</Button>
					)}
				</div>
				<FieldDescription className="text-[11px]">
					仅保存在本机浏览器，用于受限仓库鉴权。
				</FieldDescription>
			</Field>
		</div>
	);
}
