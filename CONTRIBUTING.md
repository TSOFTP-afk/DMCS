# 参与 DMCS / Contributing to DMCS

中文或英文均可。一个 PR 聚焦一个问题。请填写 [PR 模板](.github/pull_request_template.md)，让其他人能复现问题、看懂设计取舍并验证结果。

## 提交前

1. **说明设计依据。** 链接公开的 Issue、详细设计或仓库内文档，标明关键章节、约束及实现偏差。没有设计文档时，直接写思路和理由。修正错字等小改可填 `N/A`，无需专门开 Issue。
2. **如实说明 AI 参与。** 不要求使用 AI，也不限定框架或模型。未使用填“否”即可。用过则分别注明 Agent 框架或工具、基础模型 ID 和版本，以及它们在设计、实现、测试或审查中具体做了什么。只知道工具名时，模型填 `unknown`。请说明你亲自检查了哪些改动、依据是什么。
3. **给出可复现的验证。** 写出实际运行的命令或操作、结果和未测范围，包括跳过或失败的检查。界面改动附脱敏对比图；无法截图时说明原因和手动验证步骤。
4. **知识与配方要能追溯。** 标明 Minecraft 版本、数据发布 ID、受影响的条目或关系，以及可核验的来源（如固定提交、文件与方法、数据路径或摘要）。说明成立条件和反例。更改已发布的机制数据时使用新发布 ID，不能用同一 ID 替换内容。

只分享你有权公开的材料。不要提交私聊、系统提示、密钥、账号缓存、个人路径、游戏文件或本地数据库。请检查截图与日志中的这些信息。

## Before opening a PR

Use Chinese or English. Keep each PR focused on one problem and fill in the [PR template](.github/pull_request_template.md).

1. **Explain the design.** Link a public issue, detailed design or repository document. Cite the relevant section, constraints and any deviations. If there is no design document, explain your approach and why. Small edits such as typos can use `N/A` without opening an issue.
2. **Disclose AI assistance.** No AI, framework or model is required. If you used none, “no” is enough. Otherwise list each agent framework or tool, base model ID and version, and what it did during design, implementation, testing or review. Use `unknown` for details you cannot see. Say what you personally checked and how.
3. **Make verification repeatable.** Report the commands or steps you ran, actual results, and anything untested, skipped or failing. Include redacted before/after screenshots for UI changes, or explain why you cannot and give manual checks.
4. **Make knowledge and recipes traceable.** Identify the Minecraft version, dataset release, affected entries or links and a verifiable source such as a pinned commit, file and method, data path or hash. Describe the conditions and a counterexample. Changed published mechanics data needs a new release ID. Do not reuse one for different content.

Share only material you can publish. Keep private chats, system prompts, secrets, account caches, personal paths, game files and local databases out of your submission. Check screenshots and logs too.

## 按改动选择验证 / Checks by area

在对应目录中运行适用的命令。纯文档改动可只检查链接与渲染。

Run the relevant checks in each directory. For documentation-only changes, checking links and rendering is enough.

| 目录 / Directory | 验证命令 / Checks |
| --- | --- |
| [工作台 / Workbench](packages/workbench/README.md) | `pnpm install --frozen-lockfile --ignore-scripts` → `pnpm build` → `pnpm test` |
| [机制 / Mechanics](knowledge/mechanisms/README.md) | `cargo build --locked` → `cargo test --locked` → `python verify.py` |
| [配方 / Recipes](knowledge/recipes/README.md) | `cargo test --locked --all-features` |
