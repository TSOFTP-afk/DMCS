use std::{
    collections::{BTreeSet, HashMap, HashSet},
    path::Path,
    time::Duration,
};

use anyhow::{Context, Result, bail, ensure};
use rusqlite::{Connection, OpenFlags, OptionalExtension, TransactionBehavior, params};
use serde::{Serialize, de::DeserializeOwned};
use sha2::{Digest, Sha256};

use crate::history;
use crate::model::{Bundle, Direction, Edge, Entity, Evidence, Node, RELATIONS, version_id};

pub fn open(path: &Path, writer: bool) -> Result<Connection> {
    let mut conn = if writer {
        Connection::open(path)?
    } else {
        Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?
    };
    conn.busy_timeout(Duration::from_millis(500))?;
    conn.pragma_update(None, "foreign_keys", true)?;
    history::check_database(&conn, writer)?;
    if writer {
        let _: String = conn.query_row("PRAGMA journal_mode = WAL", [], |row| row.get(0))?;
        history::prepare_writer(&mut conn)?;
    }
    Ok(conn)
}

pub fn import(conn: &mut Connection, bytes: &[u8]) -> Result<bool> {
    let bundle: Bundle = serde_json::from_slice(bytes)?;
    let digest = format!("{:x}", Sha256::digest(bytes));
    ensure!(!bundle.release_id.trim().is_empty(), "empty release id");
    ensure!(!bundle.versions.is_empty(), "empty version list");
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let existing: Option<String> = tx
        .query_row(
            "SELECT digest FROM release WHERE id=?1",
            [&bundle.release_id],
            |r| r.get(0),
        )
        .optional()?;
    if let Some(existing) = existing {
        ensure!(
            existing == digest,
            "release id already names a different bundle"
        );
        return Ok(false);
    }

    let release = &bundle.release_id;
    tx.execute(
        "INSERT INTO release VALUES (?1,?2)",
        params![release, digest],
    )?;
    for version in &bundle.versions {
        ensure!(version_id(version), "invalid version: {version}");
        tx.execute(
            "INSERT INTO scope(release_id,version) VALUES (?1,?2)",
            params![release, version],
        )?;
        // A dedicated partition freezes BM25 statistics for this release and version.
        let partition = fts_partition(&tx, release, version)?;
        tx.execute_batch(&format!(
            "CREATE VIRTUAL TABLE {partition} USING fts5(id UNINDEXED, title, body, tokenize='unicode61')"
        ))?;
    }

    for source in &bundle.evidence {
        ensure!(
            [&source.id, &source.kind, &source.locator, &source.receipt]
                .iter()
                .all(|s| !s.trim().is_empty())
                && version_id(&source.source_version),
            "incomplete evidence: {}",
            source.id
        );
        ensure!(
            source
                .sha256
                .as_ref()
                .is_none_or(|s| s.len() == 64 && s.bytes().all(|c| c.is_ascii_hexdigit())),
            "invalid evidence SHA-256: {}",
            source.id
        );
        tx.execute(
            "INSERT INTO evidence VALUES (?1,?2,?3)",
            params![release, source.id, json(source)?],
        )?;
        history::register_evidence(&tx, source)?;
    }

    for entity in &bundle.entities {
        ensure!(
            matches!(entity.registry.as_str(), "block" | "item" | "entity_type")
                && valid_resource(&entity.resource_id)
                && entity.id == format!("java:{}:{}", entity.registry, entity.resource_id)
                && entity.names.iter().any(|name| !name.trim().is_empty()),
            "invalid entity: {}",
            entity.id
        );
        tx.execute(
            "INSERT INTO entity VALUES (?1,?2,?3,?4)",
            params![release, entity.version, entity.id, json(entity)?],
        )?;
        for name in &entity.names {
            tx.execute(
                "INSERT OR IGNORE INTO entity_name VALUES (?1,?2,?3,?4)",
                params![release, entity.version, normalize(name), entity.id],
            )?;
        }
    }

    let source_versions: HashMap<_, _> = bundle
        .evidence
        .iter()
        .map(|source| (source.id.as_str(), source.source_version.as_str()))
        .collect();
    let mut fuel_profiles = HashSet::new();
    for node in &bundle.nodes {
        ensure!(
            node.revision > 0
                && matches!(
                    node.kind.as_str(),
                    "mechanism" | "concept" | "entity" | "application"
                )
                && [
                    &node.id,
                    &node.variant_id,
                    &node.title,
                    &node.summary,
                    &node.content
                ]
                .iter()
                .all(|s| !s.trim().is_empty()),
            "incomplete node: {}",
            node.id
        );
        tx.execute(
            "INSERT INTO node VALUES (?1,?2,?3,?4,?5)",
            params![release, node.version, node.id, node.variant_id, json(node)?],
        )?;
        for harvest in node
            .unenchanted_harvest
            .iter()
            .chain(&node.silk_touch_harvest)
        {
            ensure!(
                registry_resource(&harvest.block_id, "block").is_some()
                    && registry_resource(&harvest.item_id, "item").is_some()
                    && node.entity_refs.contains(&harvest.block_id)
                    && node.entity_refs.contains(&harvest.item_id),
                "node {} at {} has an invalid harvest binding",
                node.id,
                node.version
            );
        }
        if let Some(gate) = &node.pickaxe_requirement {
            ensure!(
                gate.min_tier <= 4
                    && registry_resource(&gate.block_id, "block").is_some()
                    && node.entity_refs.contains(&gate.block_id),
                "node {} at {} has an invalid pickaxe requirement",
                node.id,
                node.version
            );
        }
        if let Some(yield_) = &node.harvest_yield {
            let compatible_bindings = node
                .unenchanted_harvest
                .as_ref()
                .zip(node.silk_touch_harvest.as_ref())
                .is_some_and(|(ordinary, silk)| ordinary.block_id == silk.block_id);
            ensure!(
                compatible_bindings
                    && yield_.base_min > 0
                    && yield_.base_min <= yield_.base_max
                    && yield_.base_max <= u32::MAX / 4
                    && yield_.silk_touch_count > 0,
                "node {} at {} has an invalid harvest yield",
                node.id,
                node.version
            );
        }
        if let Some(fuel) = &node.furnace_fuel {
            ensure!(
                node.kind == "mechanism"
                    && registry_resource(&fuel.item_id, "item").is_some()
                    && node.entity_refs.contains(&fuel.item_id)
                    && fuel.smelting_ticks.get() <= i32::MAX as u32
                    && fuel.blasting_ticks.get() <= i32::MAX as u32
                    && fuel_profiles.insert((&node.version, &fuel.item_id))
                    && node.source_refs.iter().all(|id| {
                        source_versions.get(id.as_str()) == Some(&node.version.as_str())
                    }),
                "invalid, duplicate or cross-version furnace fuel profile: {} in {}",
                fuel.item_id,
                node.version
            );
        }
        history::register_node(&tx, node)?;
        history::link_node_evidence(&tx, release, node)?;
        let titles = std::iter::once(&node.title).chain(&node.aliases);
        for name in titles.clone() {
            tx.execute(
                "INSERT OR IGNORE INTO node_name VALUES (?1,?2,?3,?4)",
                params![release, node.version, normalize(name), node.id],
            )?;
        }
        for entity in &node.entity_refs {
            tx.execute(
                "INSERT INTO node_entity VALUES (?1,?2,?3,?4)",
                params![release, node.version, entity, node.id],
            )?;
        }
        let title = titles
            .map(|s| fts_tokens(s).join(" "))
            .collect::<Vec<_>>()
            .join(" ");
        let body = fts_tokens(&format!("{} {}", node.summary, node.content)).join(" ");
        let partition = fts_partition(&tx, release, &node.version)?;
        tx.execute(
            &format!("INSERT INTO {partition} VALUES (?1,?2,?3)"),
            params![node.id, title, body],
        )?;
    }

    for edge in &bundle.edges {
        ensure!(
            edge.revision > 0
                && RELATIONS.contains(&edge.kind.as_str())
                && !edge.id.trim().is_empty()
                && !edge.condition.trim().is_empty(),
            "invalid edge: {}",
            edge.id
        );
        tx.execute(
            "INSERT INTO edge VALUES (?1,?2,?3,?4,?5,?6,?7)",
            params![
                release,
                edge.version,
                edge.id,
                edge.source,
                edge.target,
                edge.kind,
                json(edge)?
            ],
        )
        .with_context(|| {
            format!(
                "edge {} must resolve both endpoints in {}",
                edge.id, edge.version
            )
        })?;
        history::register_edge(&tx, edge)?;
        history::link_edge_evidence(&tx, release, edge)?;
    }
    activate(&tx, release)?;
    tx.commit()?;
    Ok(true)
}

pub fn activate(conn: &Connection, release: &str) -> Result<()> {
    conn.execute(
        "INSERT INTO active_release VALUES (1,?1)
        ON CONFLICT(singleton) DO UPDATE SET release_id=excluded.release_id",
        [release],
    )?;
    Ok(())
}

pub fn select_release(conn: &Connection, requested: Option<&str>) -> Result<Option<String>> {
    Ok(match requested {
        Some(id) => conn
            .query_row("SELECT id FROM release WHERE id=?1", [id], |r| r.get(0))
            .optional()?,
        None => conn
            .query_row(
                "SELECT release_id FROM active_release WHERE singleton=1",
                [],
                |r| r.get(0),
            )
            .optional()?,
    })
}

fn json(value: &impl Serialize) -> Result<String> {
    Ok(serde_json::to_string(value)?)
}

pub fn normalize(value: &str) -> String {
    value.trim().to_lowercase()
}

pub fn registry_resource<'a>(id: &'a str, registry: &str) -> Option<&'a str> {
    let (kind, resource) = id.strip_prefix("java:")?.split_once(':')?;
    (kind == registry && valid_resource(resource)).then_some(resource)
}

pub fn valid_resource(value: &str) -> bool {
    let Some((namespace, path)) = value.split_once(':') else {
        return false;
    };
    let plain = |c: u8| c.is_ascii_lowercase() || c.is_ascii_digit() || b"._-".contains(&c);
    !namespace.is_empty()
        && !path.is_empty()
        && namespace.bytes().all(plain)
        && path.bytes().all(|c| plain(c) || c == b'/')
}

fn is_han(c: char) -> bool {
    matches!(c, '\u{3400}'..='\u{9fff}' | '\u{f900}'..='\u{faff}' | '\u{20000}'..='\u{3134f}')
}

pub fn fts_tokens(input: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut word = String::new();
    let mut previous_han = None;
    for c in input.chars().flat_map(char::to_lowercase) {
        if is_han(c) {
            if !word.is_empty() {
                tokens.push(std::mem::take(&mut word));
            }
            tokens.push(c.to_string());
            if let Some(previous) = previous_han {
                tokens.push(format!("{previous}{c}"));
            }
            previous_han = Some(c);
        } else {
            previous_han = None;
            if c.is_alphanumeric() {
                word.push(c);
            } else if !word.is_empty() {
                tokens.push(std::mem::take(&mut word));
            }
        }
    }
    if !word.is_empty() {
        tokens.push(word);
    }
    tokens
}

fn fts_partition(conn: &Connection, release: &str, version: &str) -> Result<String> {
    let rowid: i64 = conn.query_row(
        "SELECT partition_id FROM scope WHERE release_id=?1 AND version=?2",
        params![release, version],
        |row| row.get(0),
    )?;
    ensure!(rowid > 0, "invalid scope rowid");
    Ok(format!("scope_fts_{rowid}"))
}

fn decode<T: DeserializeOwned>(payload: String) -> Result<T> {
    Ok(serde_json::from_str(&payload)?)
}

pub struct Snapshot<'a> {
    pub conn: &'a Connection,
    pub release: &'a str,
    pub version: &'a str,
}

impl Snapshot<'_> {
    pub fn scope_exists(&self) -> Result<bool> {
        Ok(self.conn.query_row(
            "SELECT exists(SELECT 1 FROM scope WHERE release_id=?1 AND version=?2)",
            params![self.release, self.version],
            |r| r.get(0),
        )?)
    }

    pub fn source(&self, id: &str) -> Result<Option<Evidence>> {
        self.conn
            .query_row(
                "SELECT payload FROM evidence WHERE release_id=?1 AND id=?2",
                params![self.release, id],
                |r| r.get(0),
            )
            .optional()?
            .map(decode)
            .transpose()
    }

    pub fn node(&self, id: &str) -> Result<Option<Node>> {
        self.conn
            .query_row(
                "SELECT payload FROM node WHERE release_id=?1 AND version=?2 AND id=?3",
                params![self.release, self.version, id],
                |r| r.get(0),
            )
            .optional()?
            .map(decode)
            .transpose()
    }

    pub fn furnace_fuel(&self, item: &str) -> Result<Option<Node>> {
        self.conn
            .query_row(
                "SELECT n.payload FROM node_entity AS e JOIN node AS n
                 ON n.release_id=e.release_id AND n.version=e.version AND n.id=e.node_id
                 WHERE e.release_id=?1 AND e.version=?2 AND e.entity_id=?3
                   AND json_extract(n.payload,'$.furnace_fuel.item_id')=?3",
                params![self.release, self.version, item],
                |row| row.get(0),
            )
            .optional()?
            .map(decode)
            .transpose()
    }

    pub fn entities(&self, name: &str, limit: usize) -> Result<Vec<Entity>> {
        let name = normalize(name);
        let condition = if name.strip_prefix("java:").is_some_and(|key| {
            key.split_once(':')
                .is_some_and(|(_, resource)| valid_resource(resource))
        }) {
            // A qualified registry identity takes precedence over aliases.
            "id=?3"
        } else if valid_resource(&name) {
            "id IN ('java:block:' || ?3, 'java:item:' || ?3, 'java:entity_type:' || ?3)"
        } else {
            "id IN (SELECT id FROM entity_name WHERE release_id=?1 AND version=?2 AND name=?3)"
        };
        let mut stmt = self.conn.prepare(&format!(
            "SELECT payload FROM entity
             WHERE release_id=?1 AND version=?2 AND {condition}
             ORDER BY id LIMIT ?4"
        ))?;
        let rows = stmt.query_map(
            params![self.release, self.version, name, limit as i64],
            |r| r.get(0),
        )?;
        rows.map(|row| decode(row?)).collect()
    }

    pub fn mentions(&self, query: &str) -> Result<Vec<(String, String, bool, bool)>> {
        let mut stmt = self.conn.prepare(
            "SELECT names.name, names.id, (names.version=?2), (
                names.id NOT GLOB 'java:item:*'
                AND coalesce(json_extract(records.payload, '$.mention_role'), '') != 'context'
             )
             FROM entity_name AS names JOIN entity AS records USING (release_id,version,id)
             WHERE names.release_id=?1 AND names.name<>'' AND instr(?3,names.name)>0",
        )?;
        let rows = stmt.query_map(params![self.release, self.version, query], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn harvest_question_seeds(&self, block: &str, binding: &str) -> Result<Vec<String>> {
        let mut stmt = self.conn.prepare(
            "SELECT n.id FROM node AS n JOIN node_entity AS e
             ON e.release_id=n.release_id AND e.version=n.version AND e.node_id=n.id
             WHERE n.release_id=?1 AND n.version=?2 AND e.entity_id=?3 AND (
                 json_extract(n.payload,'$.pickaxe_requirement.block_id')=?3
                 OR json_extract(n.payload,?4)=?3
             )
             ORDER BY json_extract(n.payload,'$.pickaxe_requirement.block_id') IS NULL, n.id
             LIMIT 16",
        )?;
        let rows = stmt.query_map(
            params![
                self.release,
                self.version,
                block,
                format!("$.{binding}.block_id")
            ],
            |row| row.get(0),
        )?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn covered_entities(&self, candidates: &BTreeSet<String>) -> Result<BTreeSet<String>> {
        let mut stmt = self.conn.prepare(
            "SELECT DISTINCT entity_id FROM node_entity
             WHERE release_id=?1 AND version=?2
               AND entity_id IN (SELECT value FROM json_each(?3))",
        )?;
        let rows = stmt.query_map(
            params![self.release, self.version, json(candidates)?],
            |row| row.get(0),
        )?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn exact_id(&self, query: &str) -> Result<Option<String>> {
        Ok(self
            .conn
            .query_row(
                "SELECT id FROM node WHERE release_id=?1 AND version=?2 AND id=?3",
                params![self.release, self.version, query],
                |r| r.get(0),
            )
            .optional()?)
    }

    pub fn exact_names(
        &self,
        name: &str,
        limit: usize,
        entities: Option<&str>,
    ) -> Result<Vec<String>> {
        let mut stmt = self.conn.prepare(
            "SELECT id FROM node_name
            WHERE release_id=?1 AND version=?2 AND name=?3
              AND (?4 IS NULL OR id IN (
                  SELECT node_id FROM node_entity WHERE release_id=?1 AND version=?2
                    AND entity_id IN (SELECT value FROM json_each(?4))
              )) ORDER BY id LIMIT ?5",
        )?;
        let rows = stmt.query_map(
            params![
                self.release,
                self.version,
                normalize(name),
                entities,
                limit as i64
            ],
            |r| r.get(0),
        )?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn lexical(
        &self,
        query: &str,
        limit: usize,
        entities: Option<&str>,
    ) -> Result<Vec<String>> {
        let raw = fts_tokens(query);
        let use_bigrams = raw
            .iter()
            .any(|t| t.chars().count() == 2 && t.chars().all(is_han));
        let mut seen = HashSet::new();
        let terms = raw
            .into_iter()
            .filter(|token| !use_bigrams || token.chars().count() > 1 || !token.chars().all(is_han))
            .filter(|token| seen.insert(token.clone()))
            .take(64)
            .map(|t| format!("\"{t}\""))
            .collect::<Vec<_>>();
        if terms.is_empty() {
            return Ok(Vec::new());
        }
        let partition = fts_partition(self.conn, self.release, self.version)?;
        // An identified subject already supplies the entity entry point. Prefer
        // evidence-bearing records in that group before spending a seed on its overview.
        let mut stmt = self.conn.prepare(&format!(
            "SELECT id FROM {partition} WHERE {partition} MATCH ?1
               AND (?2 IS NULL OR id IN (
                   SELECT node_id FROM node_entity WHERE release_id=?3 AND version=?4
                     AND entity_id IN (SELECT value FROM json_each(?2))
               ))
             ORDER BY CASE WHEN ?2 IS NOT NULL THEN EXISTS (
                 SELECT 1 FROM node WHERE release_id=?3 AND version=?4 AND id={partition}.id
                   AND json_extract(payload, '$.kind')='entity'
             ) ELSE 0 END, bm25({partition},0,4,1), id LIMIT ?5"
        ))?;
        let rows = stmt.query_map(
            params![
                terms.join(" OR "),
                entities,
                self.release,
                self.version,
                limit as i64
            ],
            |r| r.get(0),
        )?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn adjacent(
        &self,
        id: &str,
        direction: Direction,
        types: &[String],
        limit: usize,
    ) -> Result<Vec<(Edge, bool)>> {
        let filters = serde_json::to_string(types)?;
        let sql = match direction {
            Direction::Forward => "SELECT payload,0 FROM edge
                WHERE release_id=?1 AND version=?2 AND source=?3
                AND (?4='[]' OR kind IN (SELECT value FROM json_each(?4))) ORDER BY id LIMIT ?5",
            Direction::Reverse => "SELECT payload,1 FROM edge
                WHERE release_id=?1 AND version=?2 AND target=?3
                AND (?4='[]' OR kind IN (SELECT value FROM json_each(?4))) ORDER BY id LIMIT ?5",
            Direction::Both => "SELECT payload,0 AS reversed,id FROM edge
                WHERE release_id=?1 AND version=?2 AND source=?3 AND (?4='[]' OR kind IN (SELECT value FROM json_each(?4)))
                UNION ALL
                SELECT payload,1 AS reversed,id FROM edge
                WHERE release_id=?1 AND version=?2 AND target=?3 AND (?4='[]' OR kind IN (SELECT value FROM json_each(?4)))
                ORDER BY id LIMIT ?5",
        };
        let mut stmt = self.conn.prepare(sql)?;
        let rows = stmt.query_map(
            params![self.release, self.version, id, filters, limit as i64],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, bool>(1)?)),
        )?;
        rows.map(|row| {
            let (payload, reversed) = row?;
            Ok((decode(payload)?, reversed))
        })
        .collect()
    }

    pub fn required_source(&self, id: &str) -> Result<Evidence> {
        match self.source(id)? {
            Some(source) => Ok(source),
            None => bail!("missing evidence in published release: {id}"),
        }
    }
}
