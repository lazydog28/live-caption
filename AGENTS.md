- 文档先行：在执行任务之前先探索是否存在相关文档内容，如果存在则更新相关文档后再编辑代码
- 当前项目处于开发阶段，允许修改对外暴露的接口、函数、类型，允许破坏性更新，不需要考虑任何兼容性，也不需要兼容旧版本的代码和存量数据。
- 类型工具优先从 `es-toolkit/types` 导入（`ValueOf` / `SetRequired` / `Simplify` / `JSONValue` 等），不要在本仓库重复实现；该入口只有类型声明，必须使用 `import type`。
- 强类型约束：所有参数、函数返回值等必须具有明确的类型，禁止使用 `any`、禁止 `as` 类型断言（`as const` 豁免）、禁止非空断言 `!`。当需要处理未知输入时，使用 `unknown` 配合类型守卫（type guard）收窄，而不是用 `as` 强行断言。

## 文档与注释

- `research/`、`plans/` 已被 gitignore，属于研究/过程材料，不要当作项目文档，也不要从中复制过期结论。
- `docs/` 是当前状态的事实源；行为或决策变化时同批更新对应文档（索引见 `docs/README.md`）。
- 只写当前最新状态：不记录历史变更、开发轮次、实现进度、迁移过程，也不写“曾/改为/已落地/待实现/本轮/后续迭代”等时间线叙述；追溯历史用 git。
- 能从代码直接推导的内容不写进文档：目录结构、文件/函数/字段/路由/环境变量清单、实现细节与逐步流程。文档只保留代码无法表达的信息：领域规则、外部系统行为、设计决策、约束、取舍、运维步骤。
- 同一事实只维护一处；文档之间用链接引用，不复制。代码改动导致文档失真的，同批修正。
- 注释只解释非显然的意图、约束或原因，不复述代码，不记录变更历史；删除已失效的注释与兼容说明。

## Astro 文档

完整文档：https://docs.astro.build

处理相关任务前，请先查阅以下指南：

- [添加页面、动态路由或中间件](https://docs.astro.build/en/guides/routing/)
- [使用 Astro 组件](https://docs.astro.build/en/basics/astro-components/)
- [添加或管理内容](https://docs.astro.build/en/guides/content-collections/)
- [添加样式或使用 Tailwind](https://docs.astro.build/en/guides/styling/)
- [支持多语言](https://docs.astro.build/en/guides/internationalization/)
