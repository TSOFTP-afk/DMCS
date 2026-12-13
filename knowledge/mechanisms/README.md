# DMCS · Java 原版机制图

[构建、导入与联合查询](../README.md) · [公开快照](data/dmcs-v16.json) · [独立验证](verify.py)

`dmcs-vanilla-16` 是公开的独立发布，不是开发环境的 SQLite 副本。保留机制说明、条件、版本、稳定 ID、证据索引与自写核验记录；不附原版游戏文件。SQL 表和全文索引由 Rust 导入器本地创建。

| Java 版本 | 机制 | 对象节点 | 有向关系 | 被引用实体 ID |
|---|---:|---:|---:|---:|
| 1.20.1 | 1,115 | 2 | 1,577 | 590 |
| 1.16.5 | 14 | 1 | 7 | 16 |

两版合计 1,677 份证据定位。关系保留方向和条件，`REFERENCES` 仅表示引用。静态分析不是游戏实测；这里的数量不是覆盖率。只纳入实际引用的 606 条版本化实体身份，除人工样例名外不附批量翻译；与本地完整目录相比，自然语言检索可能有所不同。可用 `get_node` 指定 ID（例如 `mechanism.end_journey_chain.ship`），再用 `get_source` 读取出处。

`cargo test --locked` 运行 Rust 测试；`python verify.py` 校验发布字节 SHA-256、引用与版本，另在临时目录验证导入、重复导入、图查询和隔离，不重写用户数据库。若修改了数据，使用新的发布 ID，重新审阅摘要和验证预期；旧 ID 不得复用于不同的内容。

## 可选：在本地补充名称

从自己合法取得的原版客户端和对应资源索引中取出文件，在此目录运行：

```powershell
python add_local_names.py --client ./1.20.1.jar --zh ./zh_cn.json
./target/debug/mc-kb-draft.exe --db var/knowledge.sqlite3 import var/dmcs-vanilla-16-local-1201.json
```

这里的 `zh_cn.json` 是 Mojang 对应该版资产索引中的文件，不要混用配方工具的另一份中文快照。也可追加 `--legacy-client ./1.16.5.jar --legacy-zh ./zh_cn-1.16.5.json`，改为导入 `var/dmcs-vanilla-16-local-both.json`。脚本仅校验本地输入、读取语言条目并生成新的私用发布，不下载或执行 JAR。恢复名称并不增补未引用的注册表。切回公开版可运行 `./target/debug/mc-kb-draft.exe --db var/knowledge.sqlite3 activate dmcs-vanilla-16`。

## 来源与边界

- [Mojang Studios 版本清单](https://piston-meta.mojang.com/mc/game/version_manifest_v2.json)：Java 1.20.1、1.16.5 的客户端字节码、映射、注册表和数据包。以 `minecraft-java/1.20.1/` 开头的定位指相应 JAR 内部条目，不是仓库附件。JAR 标识见对应版本的 downloads；证据中的摘要对象以 receipt 为准。
- [MCFireworkDev/MinecraftDeobfuscated-Mojang · 1.20.1](https://github.com/MCFireworkDev/MinecraftDeobfuscated-Mojang/commit/39cf080c749058613d9456c53ccdbe74111345ef)：辅助核对调用路径及条件；上游说明其使用 [FabricMC/Enigma](https://github.com/FabricMC/Enigma)。保留文件链接、方法或行号及独立摘述，不镜像反编译源码或映射表。
- [misode/mcmeta · 1.20.1-data](https://github.com/misode/mcmeta/commit/2dedcb96cc58788e8b0206c93ae5e61faea2ed19)：辅助对照原版数据定义。配方和语言历史来源另见 [recipe-source-pins.json](../recipes/data/recipe-source-pins.json) 和 [locale-source-pins.json](../recipes/data/locale-source-pins.json)。仅列出处和校验信息，不打包快照原件。

[项目 MIT 许可](../../LICENSE)适用于原创程序、说明与编写的机制资料，不授予第三方代码、游戏、资源、商标或链接内容的使用权。请遵守 [Minecraft EULA](https://www.minecraft.net/en-us/eula) 和 [使用指南](https://www.minecraft.net/en-us/usage-guidelines)。本项目并非 Minecraft 官方产品，未经 Mojang 或 Microsoft 批准，与其无关联。
