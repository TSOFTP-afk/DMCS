use rusqlite::Connection;
use serde_json::{Value, json};

use crate::{model::Request, retrieval, store};

const BUNDLE: &[u8] = include_bytes!("../fixtures/hopper-release.json");
const LOCK: &str = "mechanism.hopper.redstone_locking";
const TRANSFER: &str = "mechanism.hopper.item_transfer";
const INSERT: &str = "mechanism.hopper.external_insert";
const SOURCE: &str = "source.hopper.incoming";

fn database() -> Connection {
    let mut conn = store::open(std::path::Path::new(":memory:"), true).unwrap();
    assert!(store::import(&mut conn, BUNDLE).unwrap());
    conn
}

fn query(conn: &mut Connection, mut input: Value) -> Value {
    if input.get("scope").is_none() {
        input["scope"] = json!({"edition":"java","mod_environment":"vanilla","version":"1.20.1"});
    }
    let request: Request = serde_json::from_value(input).unwrap();
    serde_json::to_value(retrieval::execute(conn, &request, None).unwrap()).unwrap()
}

#[test]
fn exact_budget_preserves_last_hop_and_evidence() {
    let mut conn = database();
    let request = serde_json::from_str(include_str!("../fixtures/hopper-graph.json")).unwrap();
    let response = query(&mut conn, request);
    assert_eq!(response["status"], "ok");
    assert_eq!(response["usage"]["nodes_read"], 3);
    assert_eq!(response["usage"]["edges_examined"], 2);
    assert_eq!(
        response["context"]["paths"][2]["nodes"],
        json!([LOCK, TRANSFER, INSERT])
    );
    assert_eq!(response["context"]["sources"][SOURCE]["id"], SOURCE);
    assert!(
        response["context"]["relations"]["relation.hopper.03"]["target_variant_id"]
            .as_str()
            .unwrap()
            .ends_with("1_20_1")
    );
}

#[test]
fn graph_depth_and_direction_are_bounded() {
    let mut conn = database();
    let response = query(
        &mut conn,
        json!({
            "op":"get_subgraph", "seeds":[LOCK], "direction":"forward", "budget":{"max_depth":1}
        }),
    );
    assert!(response["context"]["knowledge"].get(INSERT).is_none());
    let response = query(
        &mut conn,
        json!({
            "op":"find_paths", "source":INSERT, "target":LOCK, "direction":"reverse"
        }),
    );
    assert_eq!(
        response["context"]["paths"][0]["nodes"],
        json!([INSERT, TRANSFER, LOCK])
    );
    assert_eq!(
        response["context"]["paths"][0]["steps"][0]["reversed"],
        true
    );
    let response = query(
        &mut conn,
        json!({
            "op":"find_paths", "source":LOCK, "target":INSERT, "direction":"forward",
            "relation_types":["AFFECTS"], "budget":{"max_depth":1}
        }),
    );
    assert_eq!(response["outcome"], "indeterminate");
}

#[test]
fn unknown_versions_and_modded_environments_do_not_fall_back() {
    let mut conn = database();
    for (version, environment, expected) in [
        ("1.20.2", "vanilla", "scope_not_indexed"),
        ("1.20.1", "modded", "unsupported_scope"),
    ] {
        let response = query(
            &mut conn,
            json!({
                "op":"get_node", "id":LOCK,
                "scope":{"edition":"java","mod_environment":environment,"version":version}
            }),
        );
        assert_eq!(response["outcome"], expected);
        assert_eq!(response["context"]["knowledge"], json!({}));
    }
}

#[test]
fn entity_ambiguity_fts_and_evidence_readback() {
    let mut conn = database();
    let response = query(&mut conn, json!({"op":"resolve_entity","name":"漏斗"}));
    assert_eq!(response["outcome"], "ambiguous");
    assert_eq!(response["context"]["entities"].as_array().unwrap().len(), 2);
    let response = query(&mut conn, json!({"op":"search","query":"为何漏斗被动接收"}));
    assert!(
        response["context"]["knowledge"].get(INSERT).is_some(),
        "{response}"
    );
    assert!(
        response["retrieval_channels"]
            .as_array()
            .unwrap()
            .contains(&json!("fts5_bm25"))
    );
    let response = query(&mut conn, json!({"op":"get_source","id":SOURCE}));
    assert!(
        response["context"]["sources"][SOURCE]["locator"]
            .as_str()
            .unwrap()
            .contains("#tryMoveInItem")
    );
}

#[test]
fn context_cut_does_not_return_dangling_evidence() {
    let mut conn = database();
    let response = query(
        &mut conn,
        json!({
            "op":"get_node","id":LOCK,"budget":{"context_bytes":128}
        }),
    );
    assert_eq!(response["status"], "partial");
    assert_eq!(response["outcome"], "indeterminate");
    assert_eq!(response["reason_codes"], json!(["context_budget"]));
    assert!(response["usage"]["context_bytes"].as_u64().unwrap() <= 128);
    assert_eq!(response["context"]["knowledge"], json!({}));
    assert_eq!(response["context"]["sources"], json!({}));
}

#[test]
fn provider_failure_is_distinguishable_from_zero_hits() {
    let mut conn = database();
    let response = query(
        &mut conn,
        json!({"op":"get_recipe","id":"minecraft:hopper"}),
    );
    assert_eq!(response["status"], "partial");
    assert_eq!(response["outcome"], "indeterminate");
    assert_eq!(response["providers"]["recipe"], "not_configured");
    let response = query(&mut conn, json!({"op":"get_node","id":"absent"}));
    assert_eq!(response["status"], "ok");
    assert_eq!(response["outcome"], "no_match");
}

#[test]
fn import_is_idempotent_and_a_failed_publish_keeps_the_release() {
    let mut conn = database();
    assert!(!store::import(&mut conn, BUNDLE).unwrap());
    let mut next: Value = serde_json::from_slice(BUNDLE).unwrap();
    next["edges"][0]["version"] = json!("1.20.2");
    assert!(store::import(&mut conn, &serde_json::to_vec(&next).unwrap()).is_err());
    next["release_id"] = json!("broken");
    next["versions"] = json!(["1.20.1", "1.20.2"]);
    assert!(store::import(&mut conn, &serde_json::to_vec(&next).unwrap()).is_err());
    assert_eq!(
        store::select_release(&conn, None).unwrap().as_deref(),
        Some("hopper-demo-1")
    );
    assert_eq!(store::select_release(&conn, Some("broken")).unwrap(), None);
}

#[test]
fn new_release_preserves_old_readback_and_fts_partition() {
    let mut conn = database();
    let search = json!({"op":"search","query":"漏斗传输","release_id":"hopper-demo-1"});
    let before = query(&mut conn, search.clone());
    let mut next: Value = serde_json::from_slice(BUNDLE).unwrap();
    next["release_id"] = json!("hopper-demo-2");
    next["nodes"][1]["title"] = json!("修订后的标题");
    next["nodes"][1]["revision"] = json!(2);
    assert!(store::import(&mut conn, &serde_json::to_vec(&next).unwrap()).unwrap());
    let after = query(&mut conn, search);
    assert_eq!(before, after);
    let response = query(&mut conn, json!({"op":"get_node","id":LOCK}));
    assert_eq!(response["release_id"], "hopper-demo-2");
    assert_eq!(
        response["context"]["knowledge"][LOCK]["record"]["revision"],
        2
    );
    store::activate(&conn, "hopper-demo-1").unwrap();
    let response = query(&mut conn, json!({"op":"get_node","id":LOCK}));
    assert_eq!(
        response["context"]["knowledge"][LOCK]["record"]["revision"],
        1
    );
}

#[test]
fn published_revisions_reject_content_and_identity_drift() {
    let mut conn = database();
    let original: Value = serde_json::from_slice(BUNDLE).unwrap();
    let mut same = original.clone();
    same["release_id"] = json!("same-records");
    assert!(store::import(&mut conn, &serde_json::to_vec_pretty(&same).unwrap()).unwrap());
    let active_before = store::select_release(&conn, None).unwrap();

    for (path, value, reason) in [
        (
            "/nodes/1/content",
            json!("changed content"),
            "assign a new revision",
        ),
        (
            "/nodes/1/variant_id",
            json!("different.variant"),
            "already has variant",
        ),
        (
            "/edges/0/condition",
            json!("changed predicate"),
            "assign a new revision",
        ),
        (
            "/evidence/0/locator",
            json!("changed locator"),
            "assign a new evidence ID",
        ),
        (
            "/nodes/1/source_refs/0",
            json!("source.missing"),
            "assign a new revision",
        ),
    ] {
        let mut broken = original.clone();
        broken["release_id"] = json!("broken");
        *broken.pointer_mut(path).unwrap() = value;
        let error = store::import(&mut conn, &serde_json::to_vec(&broken).unwrap()).unwrap_err();
        assert!(format!("{error:#}").contains(reason), "{error:#}");
        assert_eq!(store::select_release(&conn, Some("broken")).unwrap(), None);
        assert_eq!(store::select_release(&conn, None).unwrap(), active_before);
        let partitions: i64 = conn.query_row(
            "SELECT count(*) FROM sqlite_schema WHERE type='table' AND name GLOB 'scope_fts_[0-9]'",
            [], |r| r.get(0),
        ).unwrap();
        assert_eq!(partitions, 2);
    }

    let mut repaired = original;
    repaired["release_id"] = json!("revised");
    repaired["nodes"][1]["revision"] = json!(2);
    repaired["nodes"][1]["content"] = json!("Updated body");
    repaired["edges"][0]["revision"] = json!(2);
    repaired["edges"][0]["condition"] = json!("Updated rule");
    repaired["edges"][0]["source_refs"] = json!(["source.new"]);
    let mut source = repaired["evidence"][0].clone();
    source["id"] = json!("source.new");
    source["locator"] = json!("Updated locator");
    repaired["evidence"].as_array_mut().unwrap().push(source);
    assert!(store::import(&mut conn, &serde_json::to_vec(&repaired).unwrap()).unwrap());
    let current = query(&mut conn, json!({"op":"get_neighbors","id":LOCK}));
    let historic = query(
        &mut conn,
        json!({
            "op":"get_neighbors","id":LOCK,"release_id":"hopper-demo-1"
        }),
    );
    assert_eq!(
        current["context"]["relations"]["relation.hopper.01"]["target_revision"],
        2
    );
    assert_eq!(
        historic["context"]["relations"]["relation.hopper.01"]["target_revision"],
        1
    );
    assert!(current["context"]["sources"].get("source.new").is_some());
    assert!(historic["context"]["sources"].get("source.new").is_none());
}

#[test]
fn evidence_backlinks_enforce_same_release_and_rollback() {
    let mut conn = database();
    let mut bundle: Value = serde_json::from_slice(BUNDLE).unwrap();
    bundle["release_id"] = json!("missing-source");
    bundle["edges"][0]["revision"] = json!(2);
    bundle["edges"][0]["source_refs"] = json!(["source.missing"]);
    let error = store::import(&mut conn, &serde_json::to_vec(&bundle).unwrap()).unwrap_err();
    assert!(format!("{error:#}").contains("unresolved evidence source.missing"));
    let edge_revision_exists: bool = conn.query_row(
        "SELECT exists(SELECT 1 FROM edge_revision WHERE version='1.20.1' AND edge_id='relation.hopper.01' AND revision=2)",
        [], |r| r.get(0),
    ).unwrap();
    assert!(!edge_revision_exists);
    let backlinks: i64 = conn.query_row(
        "SELECT count(*) FROM edge_evidence WHERE release_id='hopper-demo-1' AND evidence_id=?1",
        [SOURCE], |r| r.get(0),
    ).unwrap();
    assert_eq!(backlinks, 1);
}

fn entity_gate_database() -> Connection {
    let mut conn = store::open(std::path::Path::new(":memory:"), true).unwrap();
    store::import(
        &mut conn,
        include_bytes!("../fixtures/vanilla-entity-gate-release.json"),
    )
    .unwrap();
    conn
}

#[test]
fn recognized_uncovered_subjects_do_not_generate_graph_seeds() {
    let mut conn = entity_gate_database();
    for (question, version, expected) in [
        (
            "普通铜矿用金镐开采会掉几个粗铜？",
            "1.20.1",
            "java:block:minecraft:copper_ore",
        ),
        (
            "What drops from copper ore with a golden pickaxe?",
            "1.20.1",
            "java:block:minecraft:copper_ore",
        ),
        (
            "深层铁矿石用木镐能不能挖掉？",
            "1.20.1",
            "java:block:minecraft:deepslate_iron_ore",
        ),
        (
            "Does deepslate iron ore need a stone pickaxe?",
            "1.16.5",
            "java:block:minecraft:deepslate_iron_ore",
        ),
        (
            "java:block:minecraft:not_registered how does iron work?",
            "1.20.1",
            "java:block:minecraft:not_registered",
        ),
        (
            "What does minecraft:not_registered drop?",
            "1.20.1",
            "minecraft:not_registered",
        ),
    ] {
        for mode in ["hybrid", "graph"] {
            let answer = query(
                &mut conn,
                json!({
                    "op":"search", "query":question, "mode":mode,
                    "scope":{"edition":"java","version":version,"mod_environment":"vanilla"}
                }),
            );
            assert_eq!(answer["status"], "ok", "{answer}");
            assert_eq!(answer["outcome"], "no_match", "{answer}");
            assert_eq!(
                answer["subjects"]["uncovered_entities"],
                json!([expected]),
                "{answer}"
            );
            assert_eq!(
                answer["reason_codes"],
                json!(["entity_not_covered"]),
                "{answer}"
            );
            assert_eq!(answer["usage"]["nodes_read"], 0, "{answer}");
            assert_eq!(answer["usage"]["edges_examined"], 0, "{answer}");
            assert_eq!(answer["context"]["knowledge"], json!({}), "{answer}");
        }
    }
}

#[test]
fn mixed_subjects_keep_evidence_and_report_the_coverage_gap() {
    let mut conn = entity_gate_database();
    let answer = query(
        &mut conn,
        json!({
            "op":"search", "mode":"graph", "query":"普通铁矿和铜矿用石镐会掉什么？"
        }),
    );
    assert_eq!(answer["status"], "partial");
    assert_eq!(answer["outcome"], "hits");
    assert_eq!(
        answer["subjects"]["matched_entities"],
        json!([
            "java:block:minecraft:copper_ore",
            "java:block:minecraft:iron_ore",
        ])
    );
    assert_eq!(
        answer["subjects"]["uncovered_entities"],
        json!(["java:block:minecraft:copper_ore"])
    );
    assert!(
        answer["context"]["knowledge"]
            .as_object()
            .unwrap()
            .keys()
            .all(|id| id.contains(".iron_ore"))
    );
}

#[test]
fn subjects_preserve_tool_questions_explicit_navigation_and_word_boundaries() {
    let mut conn = entity_gate_database();
    let answer = query(
        &mut conn,
        json!({
            "op":"search", "mode":"graph", "query":"木镐破坏铁矿后为何没有物品？"
        }),
    );
    assert_eq!(
        answer["subjects"]["matched_entities"],
        json!(["java:block:minecraft:iron_ore"])
    );
    assert!(
        answer["context"]["knowledge"]
            .get("mechanism.iron_ore.harvest_gate")
            .is_some()
    );

    let answer = query(
        &mut conn,
        json!({
            "op":"search", "mode":"graph", "query":"铜矿", "seeds":[LOCK]
        }),
    );
    assert!(answer.get("subjects").is_none());
    assert!(answer["context"]["knowledge"].get(LOCK).is_some());

    let answer = query(
        &mut conn,
        json!({
            "op":"search", "mode":"hybrid", "query":"grasshopper redstone signal"
        }),
    );
    assert!(answer.get("subjects").is_none());
    assert!(
        answer["retrieval_channels"]
            .as_array()
            .unwrap()
            .contains(&json!("fts5_bm25"))
    );
}

#[test]
fn context_aliases_shield_block_substrings_without_becoming_subjects() {
    let mut conn = store::open(std::path::Path::new(":memory:"), true).unwrap();
    let mut bundle: Value = serde_json::from_slice(include_bytes!(
        "../fixtures/vanilla-entity-gate-release.json"
    ))
    .unwrap();
    bundle["entities"].as_array_mut().unwrap().extend([
        json!({
            "id":"java:block:minecraft:stone", "registry":"block",
            "resource_id":"minecraft:stone", "version":"1.20.1", "names":["Stone","石头"]
        }),
        json!({
            "id":"java:entity_type:minecraft:item", "registry":"entity_type",
            "resource_id":"minecraft:item", "version":"1.20.1",
            "names":["Item","物品"], "mention_role":"context"
        }),
        json!({
            "id":"java:entity_type:minecraft:player", "registry":"entity_type",
            "resource_id":"minecraft:player", "version":"1.20.1",
            "names":["Player","玩家"], "mention_role":"context"
        }),
    ]);
    store::import(&mut conn, &serde_json::to_vec(&bundle).unwrap()).unwrap();

    for text in [
        "What item can a player get from iron ore with a stone pickaxe?",
        "A PLAYER mines iron ore with a stone   PICKAXE.",
        "Can the player mine iron ore with a stone\u{a0}pickaxe?",
        "Can a stone-pickaxe get items from normal iron ore?",
        "玩家用石镐挖普通铁矿，会掉什么物品？",
    ] {
        let answer = query(
            &mut conn,
            json!({"op":"search","query":text,"mode":"graph"}),
        );
        assert_eq!(
            answer["subjects"]["matched_entities"],
            json!(["java:block:minecraft:iron_ore"]),
            "{answer}"
        );
        assert_eq!(
            answer["subjects"]["uncovered_entities"],
            json!([]),
            "{answer}"
        );
        assert_eq!(answer["outcome"], "hits", "{answer}");
    }
    let answer = query(
        &mut conn,
        json!({
            "op":"search", "mode":"graph", "query":"What can I get by breaking Stone?"
        }),
    );
    assert_eq!(
        answer["subjects"]["uncovered_entities"],
        json!(["java:block:minecraft:stone"])
    );
    let answer = query(
        &mut conn,
        json!({
            "op":"search", "mode":"graph", "query":"Does java:entity_type:minecraft:item have a limit?"
        }),
    );
    assert_eq!(
        answer["subjects"]["uncovered_entities"],
        json!(["java:entity_type:minecraft:item"])
    );
}

#[test]
fn graph_delivery_can_cover_a_subject_without_a_separate_seed() {
    let mut conn = store::open(std::path::Path::new(":memory:"), true).unwrap();
    let mut bundle: Value = serde_json::from_slice(include_bytes!(
        "../fixtures/vanilla-entity-gate-release.json"
    ))
    .unwrap();
    let copper = "java:block:minecraft:copper_ore";
    let attached = "mechanism.copper_ore.test_bridge";
    let source = "source.hopper.power";
    bundle["nodes"].as_array_mut().unwrap().push(json!({
        "id": attached, "variant_id": "test.bridge", "version":"1.20.1", "revision":1,
        "kind":"mechanism", "title":"铜矿的合成测试节点", "summary":"合成测试数据",
        "content":"合成测试数据", "entity_refs":[copper], "source_refs":[source]
    }));
    bundle["edges"].as_array_mut().unwrap().push(json!({
        "id":"relation.test.bridge", "source":LOCK, "target":attached, "version":"1.20.1",
        "revision":1, "kind":"REFERENCES", "condition":"合成测试关系", "source_refs":[source]
    }));
    store::import(&mut conn, &serde_json::to_vec(&bundle).unwrap()).unwrap();
    let result = query(
        &mut conn,
        json!({
            "op":"search", "mode":"graph", "query":"漏斗红石锁定与铜矿",
            "direction":"forward", "budget":{"seed_limit":1}
        }),
    );
    assert_eq!(result["context"]["paths"][0]["nodes"], json!([LOCK]));
    assert_eq!(
        result["subjects"]["groups"][1]["state"], "delivered",
        "{result}"
    );
    assert_eq!(
        result["subjects"]["groups"][1]["delivered_node_ids"],
        json!([attached])
    );
    assert!(
        !result["reason_codes"]
            .as_array()
            .unwrap()
            .contains(&json!("entity_context_missing"))
    );
}

#[test]
fn harvest_binding_must_reference_scoped_block_and_item() {
    let mut conn = store::open(std::path::Path::new(":memory:"), true).unwrap();
    let mut bundle: Value = serde_json::from_slice(BUNDLE).unwrap();
    bundle["nodes"][1]["unenchanted_harvest"] = json!({
        "block_id": "java:block:minecraft:hopper",
        "item_id": "java:item:minecraft:hopper"
    });
    let err = store::import(&mut conn, &serde_json::to_vec(&bundle).unwrap()).unwrap_err();
    assert!(format!("{err:#}").contains("invalid harvest binding"));
    assert!(store::select_release(&conn, None).unwrap().is_none());
}

#[test]
fn a_conflicting_delivered_harvest_never_selects_a_recipe_ingredient() {
    let mut conn = store::open(std::path::Path::new(":memory:"), true).unwrap();
    let mut bundle: Value = serde_json::from_slice(include_bytes!(
        "../fixtures/vanilla-cross-version-release.json"
    ))
    .unwrap();
    let first = "mechanism.iron_ore.item_drops";
    let second = "mechanism.iron_ore.harvest_gate";
    let block = "java:block:minecraft:iron_ore";
    for node in bundle["nodes"].as_array_mut().unwrap() {
        if node["version"] != "1.20.1" {
            continue;
        }
        let item = if node["id"] == first {
            "java:item:minecraft:raw_iron"
        } else if node["id"] == second {
            let item = "java:item:minecraft:iron_ore";
            node["entity_refs"]
                .as_array_mut()
                .unwrap()
                .push(json!(item));
            item
        } else {
            continue;
        };
        node["unenchanted_harvest"] = json!({"block_id":block, "item_id":item});
    }
    store::import(&mut conn, &serde_json::to_vec(&bundle).unwrap()).unwrap();
    let result = query(
        &mut conn,
        json!({
            "op":"search","mode":"combined","query":"普通铁矿掉落",
            "seeds":[first,second], "budget":{"max_depth":0},
            "recipe_from_harvest":block, "recipe_output":"java:item:minecraft:iron_ingot"
        }),
    );
    assert_eq!(result["status"], "partial");
    assert_eq!(result["providers"]["recipe"], "not_queried");
    assert_eq!(result["reason_codes"], json!(["recipe_harvest_ambiguous"]));
    assert!(result.get("recipe_harvest").is_none());
}

#[test]
fn conflicting_pickaxe_requirements_do_not_open_the_recipe_provider() {
    let mut conn = store::open(std::path::Path::new(":memory:"), true).unwrap();
    let mut bundle: Value = serde_json::from_slice(include_bytes!(
        "../fixtures/vanilla-cross-version-release.json"
    ))
    .unwrap();
    let block = "java:block:minecraft:iron_ore";
    let drops = "mechanism.iron_ore.item_drops";
    let gate = "mechanism.iron_ore.harvest_gate";
    for node in bundle["nodes"].as_array_mut().unwrap() {
        if node["version"] != "1.20.1" {
            continue;
        }
        if node["id"] == gate {
            node["pickaxe_requirement"] = json!({"block_id":block, "min_tier":1});
        }
        if node["id"] == drops {
            node["pickaxe_requirement"] = json!({"block_id":block, "min_tier":2});
            node["silk_touch_harvest"] =
                json!({"block_id":block, "item_id":"java:item:minecraft:iron_ore"});
        }
    }
    store::import(&mut conn, &serde_json::to_vec(&bundle).unwrap()).unwrap();
    let result = query(
        &mut conn,
        json!({
            "op":"search","mode":"combined","query":"普通铁矿掉落",
            "seeds":[gate,drops],"budget":{"max_depth":0},
            "recipe_from_harvest":block,"recipe_output":"java:item:minecraft:iron_ingot",
            "harvest_tool":"java:item:minecraft:stone_pickaxe","harvest_enchantment":"silk_touch"
        }),
    );
    assert_eq!(result["providers"]["recipe"], "not_queried");
    assert_eq!(
        result["reason_codes"],
        json!(["recipe_harvest_gate_ambiguous"])
    );
    assert!(result.get("harvest_tool_check").is_none());
    assert!(result.get("recipe_harvest").is_none());
}

#[test]
fn conflicting_fortune_bounds_do_not_open_the_recipe_provider() {
    let mut conn = store::open(std::path::Path::new(":memory:"), true).unwrap();
    let mut bundle: Value = serde_json::from_slice(include_bytes!(
        "../fixtures/vanilla-cross-version-release.json"
    ))
    .unwrap();
    let block = "java:block:minecraft:iron_ore";
    let ordinary = "java:item:minecraft:raw_iron";
    let silk = "java:item:minecraft:iron_ore";
    let drops = "mechanism.iron_ore.item_drops";
    let gate = "mechanism.iron_ore.harvest_gate";

    for node in bundle["nodes"].as_array_mut().unwrap() {
        if node["version"] != "1.20.1" || (node["id"] != drops && node["id"] != gate) {
            continue;
        }
        let refs = node["entity_refs"].as_array_mut().unwrap();
        for item in [ordinary, silk] {
            if !refs.contains(&json!(item)) {
                refs.push(json!(item));
            }
        }
        node["unenchanted_harvest"] = json!({"block_id":block, "item_id":ordinary});
        node["silk_touch_harvest"] = json!({"block_id":block, "item_id":silk});
        node["harvest_yield"] = json!({
            "base_min":1,
            "base_max":if node["id"] == drops {1} else {2},
            "silk_touch_count":1,
            "fortune_rule":"ore_drops"
        });
    }

    store::import(&mut conn, &serde_json::to_vec(&bundle).unwrap()).unwrap();
    let result = query(
        &mut conn,
        json!({
            "op":"search","mode":"combined","query":"普通铁矿掉落",
            "seeds":[gate,drops],"budget":{"max_depth":0},
            "recipe_from_harvest":block,"recipe_output":"java:item:minecraft:iron_ingot",
            "harvest_enchantment":"fortune","fortune_level":3
        }),
    );
    assert_eq!(result["providers"]["recipe"], "not_queried");
    assert_eq!(
        result["reason_codes"],
        json!(["recipe_harvest_yield_ambiguous"])
    );
    assert!(result.get("recipe_harvest").is_none());
}
