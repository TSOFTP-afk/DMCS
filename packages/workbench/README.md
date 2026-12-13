# DMCS 工作台插件

这个目录是一套可独立构建的 DeepSeek Harness（DSH）Web 插件。它把 Minecraft Java 实例、离线启动、模组图和版本化知识查询放在一个会话里。插件不是 DSH 或 PCL 的发行包，不含游戏客户端、账号缓存、真实安装清单或数据库。

![工作台界面](../../docs/images/workbench.png)

## 运行前

- 在 Windows 上验证过 Node.js 24.22.3、pnpm 11.28.5。需要支持 `node:sqlite` 的 Node；游戏启动另需与实例相符的 Java。PCL 和正版账号均不是构建或单元测试的前提。
- 从仓库根目录进入 `packages/workbench`。使用 PowerShell 7：

```powershell
cd packages/workbench
pnpm install --frozen-lockfile --ignore-scripts
pnpm run build
pnpm test
node launcher.mjs --help
```

`client.js` 是由 `ui/entry.jsx` 和相关资源构建的 DSH 客户端，React 由宿主提供。源码变动后重新构建；测试会比较已提交的客户端和构建结果。工作台包保留 `private: true` 以避免误发到 npm，这不限制其 MIT 源码许可。

## 连接本地 DSH Web

1. 先安装兼容的 DSH，所需版本范围见 [package.json](package.json) 的 `engines.dsh`。这是 Web 插件，不能把 `client.js` 当成独立网页运行。建议先在测试 Web profile 验证。
2. 在工作台目录安装依赖并构建后，审核 [cordis.patch.yml](cordis.patch.yml) 和插件的文件、命令、游戏启动权限。如确认要在本机 Web profile 启用，可按已安装 DSH 的插件管理流程链接当前目录。例如，下列命令**会修改本机 Web profile 的依赖**，请先关闭运行中的 Web 宿主并保留原配置：

```powershell
$plugin = (Get-Location).Path.Replace('\','/')
dsh plugin --profile web add "@local/minecraft-launcher-dsh@link:$plugin"
```

3. 在 Web profile 的 `package.json` 中核对 `dependencies` 已链接上述包，`dsh.profile.bundles` 数组包含 `@local/minecraft-launcher-dsh`。若你的宿主不自动登记本地 bundle，按该版本的管理流程把包名追加到原数组，保留已有项目。工作台源码和依赖需留在原位置。不要复制任何人的 profile、缓存、启动日志或 API 密钥。
4. 根据下面的路径说明设置环境变量，再从同一环境启动 `dsh web`，创建「Minecraft 模式」会话。桌面悬浮窗可拖动，双击标题或聚焦后按 Home 复位。四角按钮打开完整工作台，顶部的账号卡片切换模式。完整界面的「设置」可管理 PCL 预览、内存和动效。

本地链接的打包、构建和插件处理器可分别验证；本项目不会替你安装、修改或重启 DSH。不同版本的宿主可能有不同管理界面。

## 路径与运行边界

| 项目 | 默认位置 | 可覆盖方式 |
|---|---|---|
| 游戏工作区 | Windows 的 `%APPDATA%`，其他平台为用户目录 | `DSH_MINECRAFT_ROOT`、`--root`、插件配置 `root` |
| 机制工程 | 本仓库 [knowledge/mechanisms](../../knowledge/mechanisms) | `DMCS_KNOWLEDGE_ROOT`、`--knowledge-root`、`knowledgeRoot` |
| 配方工程 | 本仓库 [knowledge/recipes](../../knowledge/recipes) | `DMCS_RECIPE_ROOT`、`--recipe-root`、`recipeRoot` |
| 插件本地状态 | 工作台目录下的 `.runtime` | `--state-dir`、`stateDir` |

游戏工作区是**包含** `.minecraft` 的目录。例如 `D:\Games\.minecraft\versions` 对应 `D:\Games`。默认扫描现有实例；未配置游戏也可以用指定版本查询知识。为非标准目录设置环境变量时，务必在启动 DSH 之前设置。插件配置及 CLI 参数优先于环境变量。只指向你信任的本地目录和可执行文件；不要公开部署此 Web 宿主。

```powershell
$env:DSH_MINECRAFT_ROOT = 'D:\Games'
node launcher.mjs list_instances
node launcher.mjs --root 'D:\Games' list_mods '{"id":"1.20.1"}'
node launcher.mjs mcp
```

`list_mods` 需要实际存在的实例 ID。MCP 使用 stdio，配置为 Node 可执行文件和参数 `[launcher.mjs 的绝对路径, "mcp"]`。DSH 的 Minecraft 预设仅通过宿主登记 `minecraft_launcher_*` 工具。选择实例、启停模组、下载、启动和停止游戏都是有副作用的操作；请先确认目标。启动和打开资源管理器以 Windows 为主，其他系统未完整验证。

### 登录、配置与数据

- 当前能直接启动的是**离线模式**。正版入口只用于选择模式，Microsoft 登录未接入；选中后不会用离线身份代替，也不提供登录令牌导入接口。
- PCL 设置仅预览本机启动器根目录下 `PCL\Setup.ini` 的白名单字段，不会改变实例扫描范围或替换玩家档案。现版 PCL 通常把名称保存在加密登录缓存中，缺少公开名称时显示「未发现」。不读注册表、账户库或凭据。只有 Web 所有者可调用这个预览。
- 浏览器偏好包含自填离线档案、所选模式、已保存目录、动效和启动设置；游戏任务、选择信息及本地输出可能出现在 `.runtime/`。对外分享前请排除上述本地数据及日志。历史日志显示会过滤常见登录信息，不应当作完整的脱敏保证。
- 原版下载通过游戏官方资源服务联网。社区资源目录是离线演示，不是实时商店，不能安装模组或整合包。

## 机制、配方与星图

先按各知识工程的说明构建查询程序并在本地准备数据库。默认使用机制工程的 `target/debug/mc-kb-draft`、`var/knowledge.sqlite3`，配方工程的 `target/debug/mc-recipe-kb`、`var/recipes.sqlite3`（Windows 自动附加 `.exe`）。只安装机制库也能用机制查询和知识星图。未准备数据库时不要将无结果视为游戏事实。

```powershell
node launcher.mjs query_knowledge '{"version":"1.20.1","query":"漏斗传输"}'
node launcher.mjs query_knowledge '{"version":"1.20.1","query":"node:mechanism.hopper.item_transfer"}'
node launcher.mjs query_knowledge '{"version":"1.20.1","query":"recipe:minecraft:hopper"}'
```

- 机制和星图都读取当前激活发布，仅在指定的 Java 原版版本内检索。完整星图只面向 Web 所有者，不向 MCP、CLI 或 Agent 暴露全图。
- `node:` 和 `recipe:` 可作精确查询，不能与产物筛选 `recipeOutput` 同时使用。在 `result.recipe_index` 里查看类型化链接；`linkOffset`、`linkLimit` 按**链接**分页，默认 10、上限 40。对应关系来自资料文件与校验值、同版实体 ID、配方原料/产物或明确的加工类型。关联本身不证明因果。
- 常规测试无需游戏、身份登录或数据库。可选的实库回归需要双版本机制数据及 1.20.1 配方数据。在工作台目录设置 `$env:MC_LINK_TEST_ROOT = (Resolve-Path ../..).Path` 后重新执行 `pnpm test`；若未设置上述两个 DMCS 知识路径环境变量，该路径应包含已准备好的 `knowledge/mechanisms` 与 `knowledge/recipes`。

## 模组依赖示例

仓库随附的 [示例星图](ui/atlas-snapshot.json) 是七个虚构模组，和当前实例无关。真实模组目录仍可列出；没有对应元数据时，界面不猜测依赖。要在**私人本机**准备 Forge / NeoForge 的声明快照，可用 Python 3.11+：

```powershell
python -B ui/atlas-snapshot.py 'D:\Games\.minecraft\versions\MyPack\mods'
node build-client.mjs --private-mods
```

它只读取顶层 JAR 的模组元数据，不运行 JAR。生成 `ui/atlas-private.json` 和 `.runtime/client.js`，不覆盖公共客户端；只在私有部署副本中使用这个客户端替换 `client.js`。两份本机产物可暴露已安装模组，**不要上传**。依赖快照按文件名摘要与字节数匹配，不是完整性检验，也不保证兼容性。

## 许可

本项目原创部分见 [MIT 许可](../../LICENSE)。第三方组件和适配部分保留各自的许可与归属，详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。本项目与 Minecraft、Mojang、Microsoft、Xbox、PCL 和 DeepSeek 无官方关联。
