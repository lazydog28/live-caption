// ModelScope 读取权限 token 输入：仅保存在浏览器 localStorage，不随代码分发。
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLocalStorageStore } from "@/hooks/use-local-storage-store";
import { modelScopeTokenStore, saveModelScopeToken } from "@/storage/modelscope-token";

export interface ModelScopeTokenFieldProps {
	className?: string;
}

export function ModelScopeTokenField({ className }: ModelScopeTokenFieldProps) {
	const stored = useLocalStorageStore(modelScopeTokenStore);
	// null = 未编辑：直接展示已保存值；编辑中展示本地草稿。
	const [draft, setDraft] = useState<string | null>(null);
	const value = draft ?? stored;
	const trimmed = value.trim();
	const dirty = trimmed !== stored;

	return (
		<div
			className={`flex flex-col gap-2 rounded-xl border bg-background/50 p-3.5 ${className ?? ""}`}
		>
			<label htmlFor="modelscope-token" className="text-xs font-medium">
				ModelScope 读取令牌（VoxNexus 等 gated 仓库需要）
			</label>
			<div className="flex flex-wrap items-center gap-2">
				<Input
					id="modelscope-token"
					type="password"
					value={value}
					placeholder="ms-..."
					autoComplete="off"
					spellCheck={false}
					onChange={(event) => setDraft(event.target.value)}
					className="min-w-48 flex-1"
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
			<p className="text-xs leading-relaxed text-muted-foreground">
				仅保存在本浏览器 localStorage，只随 ModelScope gated
				仓库的鉴权请求发送；不会写入站点代码或上传到其他位置。
			</p>
		</div>
	);
}
