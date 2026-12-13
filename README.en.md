# DMCS

**An AI workbench and mechanics knowledge base for Minecraft Java** · [简体中文](./README.md) | English

“Why won't this modpack start?” and “Why is there no elytra in this End city?” need different evidence. For one, you need to inspect the instance, Java runtime and mods. For the other, you need to know which version you're playing and how the game generates End ships.

We want AI to **save players time troubleshooting and help mod developers check vanilla behavior**. DMCS gives people and AI tools access to the same local instance checks, versioned mechanics and recipe lookups. You can follow an answer back to the conditions and sources behind it.

![The workbench showing a demo Fabric instance, launch checks, a mod dependency graph and the knowledge atlas](docs/images/workbench.png)

## Follow a question through the atlas

**Where should I look for elytra in an End city?** In vanilla Java 1.20.1, look for an End ship first. A ship is an optional branch of city generation. Towers and bridges don't guarantee one. If there is a ship, check the item frame inside, not the nearby chests. In normal survival play, remember to pick up the dropped item after knocking it out of the frame.

![A two-step path from End ship generation to the elytra item frame and then to item pickup, with conditions in the sidebar](docs/images/route.png)

Go to **Instances → Overview → Knowledge Atlas** (实例 → 概览 → 知识星图). Search for `末地船` (End ship). Select a node to see its neighbors, or choose a second entry to trace a path. Each step preserves the original arrow and conditions. **A connection need not be causal. Distance is not a weight.** Dragging stars and pulling links only affects the layout.

<details>
<summary>View the full Java 1.20.1 atlas</summary>

![The Java 1.20.1 atlas with 1,117 entries, 1,577 relationships and suggested paths across topics](docs/images/atlas.png)

</details>

These screenshots come from an isolated workbench. The profile, instances and launch checks are demo data. The atlas reads the actual v16 mechanics graph. The public release, `dmcs-vanilla-16`, preserves its nodes and relationships.

## Pick a starting point

| Goal | Where to start |
| --- | --- |
| Check a game instance | In the `packages/workbench` UI, inspect Java, loaders, mods, launch checks and logs. The mod dependency graph describes local files, separate from the mechanics atlas above. |
| Check a vanilla rule | `knowledge/mechanisms` stores entries, relationships, scope and sources in SQLite behind a Rust CLI. The example below needs no game installation or model key. |
| Look up a recipe | `knowledge/recipes` indexes recipes and ingredients by version. A shared item ID connects records but doesn't establish that one triggers the other. |
| Connect an AI client | The workbench offers a DeepSeek Harness (DSH) plugin, CLI and MCP over stdio. Use `query_knowledge` to fetch relevant entries without sending the entire graph to a model. |

## Run a first query

Start in Windows PowerShell with Git and a stable Rust toolchain, including Cargo. Import the public dataset into a fresh checkout:

```powershell
git clone https://github.com/TSOFTP-afk/DMCS.git
cd DMCS/knowledge/mechanisms
cargo build --locked
New-Item -ItemType Directory -Force var | Out-Null
./target/debug/mc-kb-draft.exe --db ./var/knowledge.sqlite3 import ./data/dmcs-v16.json
./target/debug/mc-kb-draft.exe --db ./var/knowledge.sqlite3 query --input ./fixtures/hopper-graph.json
```

The last command starts at hopper locking and follows outgoing edges up to two steps, returning at most three nodes and two edges. The example returns `partial` because of those limits, not because the import failed. Open `fixtures/hopper-graph.json` to see the version, seed ID and search limits.

To try the workbench CLI next, use Node.js 24.22.3 and pnpm 11.28.5:

```powershell
cd ../../packages/workbench
pnpm install --frozen-lockfile
pnpm build
node ./launcher.mjs --help
```

`node ./launcher.mjs mcp` starts a stdio server for a client to connect to. For the graphical interface, install a compatible DSH Web host separately and load the plugin. The build alone does not open a window.

## Scope and limitations

| Vanilla Java | Mechanics | Objects | Directed links |
| --- | ---: | ---: | ---: |
| 1.20.1 | 1,115 | 2 | 1,577 |
| 1.16.5 | 14 | 1 | 7 |

- v16 focuses on 1.20.1. The 1.16.5 entries are a small comparison set. Neither version is exhaustive. Recipe counts are separate. Mods and data packs can change these rules.
- The public dataset keeps the object IDs required by the graph, not a complete game localization table. Natural-language search can miss entries. Use a version and entry ID for reproducible lookups.
- The workbench targets Windows first. Microsoft and Xbox authorization passed in development, but Minecraft Services still returns HTTP 403. **Online sign-in and launch are not yet working end to end.** This repository includes no game distribution, modpack or account credentials.

Found a counterexample? Include the game version, mods or data packs, triggering conditions, observed behavior and an entry ID or source. Remove account names, tokens and personal paths before sharing logs.

Opening a PR? See the [contribution guide](./CONTRIBUTING.md) for how to describe the design, AI assistance and verification results.

## Acknowledgments and sources

- Thank you to **DeepSeek (DS)** and the [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) team. The plugin system lets the workbench and AI tools share the same operations.
- We check mechanics against **Mojang Studios**' [Java Edition version manifest](https://piston-meta.mojang.com/mc/game/version_manifest_v2.json), version files, official mappings, recipes, tags, loot tables and structure templates.
- Thanks to the maintainers of [MCFireworkDev / MinecraftDeobfuscated-Mojang](https://github.com/MCFireworkDev/MinecraftDeobfuscated-Mojang/commit/39cf080c749058613d9456c53ccdbe74111345ef) and [FabricMC / Enigma](https://github.com/FabricMC/Enigma) for making the game implementation easier to navigate, and [misode / mcmeta](https://github.com/misode/mcmeta/commit/2dedcb96cc58788e8b0206c93ae5e61faea2ed19) for historical recipes, translations and tags.
- The recipe project comes from [mc-recipe-kb](https://github.com/TSOFTP-afk/mc-recipe-kb). Launch and installation use the [XMCL](https://github.com/Voxelum/minecraft-launcher-core-node) core libraries.

## License

The original work in DMCS is available under the [MIT License](./LICENSE). Third-party code, game files, data and trademarks remain subject to their own terms. DMCS is an independent community project, not an official Minecraft product. It is not approved by or associated with Mojang or Microsoft.
