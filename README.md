# DMCS

**Minecraft Java 的 AI 工作台与机制知识库** · 简体中文 | [English](./README.en.md)

“这个整合包为什么启动不了？”和“这座末地城为什么没鞘翅？”是两种问题。回答前一个，需要看你选的实例、Java 和模组；回答后一个，需要知道游戏版本，还得弄清楚末地船是怎么生成的。

我们希望在 AI 时代，**玩家少花时间排查环境，模组开发者更容易查清原版行为**。DMCS 把本地实例管理、版本化的机制知识和配方查询接到同一个工作台上。你可以直接看界面，也可以让 AI 调用工具，再沿着条件和出处核对答案。

![工作台中选中的 Fabric 演示实例，右侧显示启动检查、模组依赖星图和知识星图入口](docs/images/workbench.png)

## 从一个问题出发

**到了末地城，去哪里找鞘翅？** 在 Java 1.20.1 原版里，先看有没有末地船。船是可选的生成分支，有塔和桥并不代表一定有船。找到了船，再去看船舱里的物品展示框。鞘翅挂在那里，不在旁边的箱子里。正常取下后，别忘了捡起掉落物。

![知识星图显示“末地城是否有船 → 展示框从哪里来 → 取下后为何还要捡”的两步关联路径及每步条件](docs/images/route.png)

在 **实例 → 概览 → 知识星图** 里搜索“末地船”，点开节点看直接关联，或选择另一个条目查两点间的路径。每一步保留原始箭头和条件。**相邻不等于因果，距离也不是知识权重。** 拖动星点或牵拉连线只改变画面。

<details>
<summary>展开查看 Java 1.20.1 的完整星图</summary>

![Java 1.20.1 原版星图，包含 1,117 个条目和 1,577 条关系，右侧提供跨领域路径示例](docs/images/atlas.png)

</details>

截图来自隔离运行的工作台。账号、实例和启动检查结果是演示数据；星图读取真实的 v16 机制库。公开版保留这些节点和关系，发布 ID 为 `dmcs-vanilla-16`。

## 选一个入口

| 你想做什么 | 从这里开始 |
| --- | --- |
| 检查游戏环境 | 在 `packages/workbench` 的工作台选择实例，查看 Java、加载器、模组、启动检查与日志。模组依赖星图跟踪文件间的依赖，和上面的机制星图用途不同。 |
| 核对原版机制 | `knowledge/mechanisms` 用 Rust 和 SQLite 保存条目、关系、适用范围与来源。下面的例子无需启动游戏，也无需模型密钥。 |
| 查询配方 | `knowledge/recipes` 按版本索引配方及原料。两个条目引用同一种物品，只能说明它们有关联，不能直接推断谁触发谁。 |
| 接入 AI | 工作台提供 DeepSeek Harness（DSH）插件、命令行和 MCP 标准输入输出接口。用 `query_knowledge` 查条目，不必把整张图塞进模型上下文。 |

## 先跑一次查询

在 Windows PowerShell 中，准备好 Git 和 Rust 稳定版工具链（含 Cargo），从新克隆的仓库导入公开数据：

```powershell
git clone https://github.com/TSOFTP-afk/DMCS.git
cd DMCS/knowledge/mechanisms
cargo build --locked
New-Item -ItemType Directory -Force var | Out-Null
./target/debug/mc-kb-draft.exe --db ./var/knowledge.sqlite3 import ./data/dmcs-v16.json
./target/debug/mc-kb-draft.exe --db ./var/knowledge.sqlite3 query --input ./fixtures/hopper-graph.json
```

最后一条命令从“漏斗锁定”出发，沿关系向前查最多两步，最多返回 3 个节点、2 条边。示例返回的 `partial` 表示结果受这个上限限制，并非导入失败。打开 `fixtures/hopper-graph.json` 就能看见版本、起点和查询范围。

要试工作台的命令行，接着用 Node.js 24.22.3 和 pnpm 11.28.5 构建：

```powershell
cd ../../packages/workbench
pnpm install --frozen-lockfile
pnpm build
node ./launcher.mjs --help
```

`node ./launcher.mjs mcp` 启动的是供客户端连接的 stdio 服务。图形界面需要另装兼容的 DSH Web 宿主并加载插件，构建本身不会打开窗口。

## 数据与边界

| 原版 Java | 机制 | 对象 | 有向关系 |
| --- | ---: | ---: | ---: |
| 1.20.1 | 1,115 | 2 | 1,577 |
| 1.16.5 | 14 | 1 | 7 |

- v16 以 1.20.1 为主，1.16.5 只收录了少量对照条目。机制没有穷尽，配方另计。模组和数据包都可能改变原版行为。
- 公开版只保留机制需要的对象标识，不附完整游戏译名表。自然语言检索可能漏掉结果；复核时可以指定版本和条目 ID。
- 工作台以 Windows 为主。开发环境已走通 Microsoft 与 Xbox 授权，但 Minecraft Services 仍返回 HTTP 403，**在线账号登录和启动尚未打通**。仓库不含游戏、模组包或账号凭据。

欢迎提交可复现的反例。请注明游戏版本、是否使用模组或数据包、触发条件、实际结果，以及能核对的条目 ID 或来源。贴日志前请删掉账号、令牌和个人路径。

准备提交 PR？请先看[贡献指南](./CONTRIBUTING.md)，说明设计依据、AI 参与情况和验证结果。

## 致谢与来源

- 感谢 **DeepSeek（DS）** 与 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 团队。DSH 的插件架构让工作台和 AI 工具可以共用一套操作入口。
- 感谢 **Mojang Studios** 提供的 [Java 版版本清单](https://piston-meta.mojang.com/mc/game/version_manifest_v2.json)、版本文件和官方命名映射。我们对照游戏实现、配方、标签、战利品表及结构模板核验机制。
- 源码定位参考 [MCFireworkDev / MinecraftDeobfuscated-Mojang](https://github.com/MCFireworkDev/MinecraftDeobfuscated-Mojang/commit/39cf080c749058613d9456c53ccdbe74111345ef) 与 [FabricMC / Enigma](https://github.com/FabricMC/Enigma)；历史配方、语言与标签参考 [misode / mcmeta](https://github.com/misode/mcmeta/commit/2dedcb96cc58788e8b0206c93ae5e61faea2ed19)。感谢这些项目的维护者。
- 配方工程源自 [mc-recipe-kb](https://github.com/TSOFTP-afk/mc-recipe-kb)，启动与安装使用 [XMCL](https://github.com/Voxelum/minecraft-launcher-core-node) 的核心库。

## 许可

本项目原创部分采用 [MIT 许可证](./LICENSE)。第三方代码、游戏文件、数据与商标各自适用原有条款。DMCS 是独立社区项目，并非 Minecraft 官方产品，未获 Mojang 或 Microsoft 认可或赞助。
