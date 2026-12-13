# 两套知识库

[机制库](mechanisms/README.md)和[配方引擎](recipes/README.md)独立构建。机制图只需 Rust、Cargo 和系统 C 工具链；配方索引还需要 Python 3.11+ 和合法取得的原版数据。以下示例从 `knowledge` 目录运行，面向 PowerShell。Linux/macOS 将可执行文件的 `.exe` 去掉。

## 只查机制，不下载游戏数据

```powershell
cd mechanisms
cargo build --locked
New-Item -ItemType Directory -Force var | Out-Null
./target/debug/mc-kb-draft.exe --db var/knowledge.sqlite3 import data/dmcs-v16.json
./target/debug/mc-kb-draft.exe --db var/knowledge.sqlite3 query --input fixtures/hopper-graph.json
python verify.py
cd ..
```

这是一个 3 点、2 边预算的有向图例子，`partial` 表示结果受限，不表示所有关系均已返回。导入会激活同一数据库的新发布，请使用干净的本地目录；不要用这个精简发布覆盖自己的数据。只运行 `python mechanisms/verify.py --data-only` 可验证快照，无需编译。

## 可选：重建配方和双向索引

用合法取得的 Java 1.20.1 客户端 JAR 替换下方示例路径。基线脚本会联网获取固定的中文资源，检查输入摘要，再从本地 JAR 提取配方及其依赖。游戏内容只在自己的电脑上使用。

```powershell
cd recipes
python tools/prepare_baseline.py --client-jar ./1.20.1.jar
cargo build --locked --features cli
./target/debug/mc-recipe-kb.exe --db var/recipes.sqlite3 import --source var/sources/baseline --client-jar var/sources/baseline/client.jar --zh-cn var/sources/baseline/zh_cn.json
cd ../mechanisms
./target/debug/mc-kb-draft.exe --db var/knowledge.sqlite3 --recipe-exe ../recipes/target/debug/mc-recipe-kb.exe --recipe-db ../recipes/var/recipes.sqlite3 query --input fixtures/hopper-combined.json
cd ..
```

基线有 1,174 条默认配方，另有 1 条实验配方。联合查询可同时返回漏斗的机制及 `minecraft:hopper` 配方。历史版本另按[配方说明](recipes/README.md)重建。工作台按同版本的产物、原料、配方类型或证据路径与摘要关联，不会把共享原料当作必然因果。不要提交或再分发 JAR、语言文件、原始配方、数据库、缓存或本地查询输出。

配方工具来自 [TSOFTP-afk/mc-recipe-kb](https://github.com/TSOFTP-afk/mc-recipe-kb) 的独立 MIT 仓库，本次收录的本地源版本为 `a65c82b3cfa8e4252ca5d249f098bd52f503e45a`；[原许可](recipes/LICENSE)随附。版本与资源的来源清单在 [recipes/data](recipes/data/)。对可发布范围和原始出处的说明见[机制库来源](mechanisms/README.md#来源与边界)。
