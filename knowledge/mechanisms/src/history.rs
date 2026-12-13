use anyhow::{Context, Result, ensure};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::Serialize;
use sha2::{Digest, Sha256};

use crate::model::{Edge, Evidence, Node};

const SCHEMA_VERSION: i64 = 1;
const APPLICATION_ID: i64 = 0x4D434B42; // MCKB

pub fn check_database(conn: &Connection, allow_empty: bool) -> Result<i64> {
    let (version, application, objects, legacy_tables): (i64, i64, i64, i64) = conn.query_row(
        "SELECT user_version, application_id,
            CASE WHEN user_version=0 THEN (
                SELECT count(*) FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'
            ) ELSE 0 END,
            CASE WHEN user_version=0 THEN (
                SELECT count(*) FROM sqlite_schema WHERE type='table' AND name IN (
                    'release','active_release','scope','evidence','entity','entity_name',
                    'node','node_name','node_entity','edge'
                )
            ) ELSE 0 END
         FROM pragma_user_version CROSS JOIN pragma_application_id",
        [],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
    )?;
    match version {
        SCHEMA_VERSION => ensure!(
            application == APPLICATION_ID,
            "not a Minecraft knowledge database"
        ),
        0 => {
            ensure!(application == 0, "database belongs to another application");
            ensure!(
                legacy_tables == 10 || (allow_empty && objects == 0),
                "not a Minecraft knowledge database or the old schema is incomplete"
            );
        }
        _ => anyhow::bail!("unsupported knowledge schema version: {version}"),
    }
    Ok(version)
}

pub fn prepare_writer(conn: &mut Connection) -> Result<()> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if check_database(&tx, true)? == 0 {
        tx.execute_batch(include_str!("schema.sql"))?;
        tx.execute_batch(include_str!("history.sql"))?;
        backfill(&tx).context("backfill immutable identities from existing releases")?;
        let mut foreign_keys = tx.prepare("PRAGMA foreign_key_check")?;
        ensure!(
            !foreign_keys.exists([])?,
            "legacy release contains invalid foreign keys"
        );
        drop(foreign_keys);
        tx.pragma_update(None, "application_id", APPLICATION_ID)?;
        tx.pragma_update(None, "user_version", SCHEMA_VERSION)?;
    }
    tx.commit()?;
    Ok(())
}

fn backfill(conn: &Connection) -> Result<()> {
    let mut select = conn.prepare("SELECT release_id, id, payload FROM evidence")?;
    let mut rows = select.query([])?;
    while let Some(row) = rows.next()? {
        let (release, id, payload): (String, String, String) =
            (row.get(0)?, row.get(1)?, row.get(2)?);
        let source: Evidence = serde_json::from_str(&payload)?;
        ensure!(
            source.id == id,
            "release {release}, evidence {id}: payload identity mismatch"
        );
        register_evidence(conn, &source)
            .with_context(|| format!("release {release}, evidence {id}"))?;
    }

    let mut select =
        conn.prepare("SELECT release_id, version, id, variant_id, payload FROM node")?;
    let mut rows = select.query([])?;
    while let Some(row) = rows.next()? {
        let release: String = row.get(0)?;
        let version: String = row.get(1)?;
        let id: String = row.get(2)?;
        let variant: String = row.get(3)?;
        let node: Node = serde_json::from_str(&row.get::<_, String>(4)?)?;
        let context = || format!("release {release}, node {id} at {version}");
        ensure!(
            node.id == id && node.variant_id == variant && node.version == version,
            "{}: payload identity mismatch",
            context()
        );
        register_node(conn, &node).with_context(context)?;
        link_node_evidence(conn, &release, &node).with_context(context)?;
    }

    let mut select =
        conn.prepare("SELECT release_id, version, id, source, target, kind, payload FROM edge")?;
    let mut rows = select.query([])?;
    while let Some(row) = rows.next()? {
        let release: String = row.get(0)?;
        let version: String = row.get(1)?;
        let id: String = row.get(2)?;
        let source: String = row.get(3)?;
        let target: String = row.get(4)?;
        let kind: String = row.get(5)?;
        let edge: Edge = serde_json::from_str(&row.get::<_, String>(6)?)?;
        let context = || format!("release {release}, edge {id} at {version}");
        ensure!(
            edge.id == id
                && edge.version == version
                && edge.source == source
                && edge.target == target
                && edge.kind == kind,
            "{}: payload identity or endpoints mismatch",
            context()
        );
        register_edge(conn, &edge).with_context(context)?;
        link_edge_evidence(conn, &release, &edge).with_context(context)?;
    }
    Ok(())
}

pub fn link_node_evidence(conn: &Connection, release: &str, node: &Node) -> Result<()> {
    ensure!(
        !node.source_refs.is_empty(),
        "node {} at {} has no evidence",
        node.id,
        node.version
    );
    for id in &node.source_refs {
        conn.execute(
            "INSERT INTO node_evidence VALUES (?1,?2,?3,?4) ON CONFLICT DO NOTHING",
            params![release, node.version, node.id, id],
        )
        .with_context(|| {
            format!(
                "node {} at {}: unresolved evidence {id}",
                node.id, node.version
            )
        })?;
    }
    Ok(())
}

pub fn link_edge_evidence(conn: &Connection, release: &str, edge: &Edge) -> Result<()> {
    ensure!(
        !edge.source_refs.is_empty(),
        "edge {} at {} has no evidence",
        edge.id,
        edge.version
    );
    for id in &edge.source_refs {
        conn.execute(
            "INSERT INTO edge_evidence VALUES (?1,?2,?3,?4) ON CONFLICT DO NOTHING",
            params![release, edge.version, edge.id, id],
        )
        .with_context(|| {
            format!(
                "edge {} at {}: unresolved evidence {id}",
                edge.id, edge.version
            )
        })?;
    }
    Ok(())
}

pub fn register_evidence(conn: &Connection, source: &Evidence) -> Result<()> {
    let digest = payload_digest(source)?;
    conn.execute(
        "INSERT INTO evidence_identity VALUES (?1,?2) ON CONFLICT(id) DO NOTHING",
        params![source.id, digest],
    )?;
    let previous: String = conn.query_row(
        "SELECT payload_sha256 FROM evidence_identity WHERE id=?1",
        [&source.id],
        |row| row.get(0),
    )?;
    ensure!(
        previous == digest,
        "evidence {} already names different evidence; assign a new evidence ID",
        source.id
    );
    Ok(())
}

pub fn register_node(conn: &Connection, node: &Node) -> Result<()> {
    let known: Option<String> = conn
        .query_row(
            "SELECT id FROM node_variant WHERE knowledge_id=?1 AND version=?2",
            params![node.id, node.version],
            |row| row.get(0),
        )
        .optional()?;
    ensure!(
        known.as_ref().is_none_or(|id| id == &node.variant_id),
        "knowledge {} at {} already has variant {}",
        node.id,
        node.version,
        known.as_deref().unwrap_or_default()
    );
    conn.execute(
        "INSERT INTO node_variant VALUES (?1,?2,?3) ON CONFLICT(id) DO NOTHING",
        params![node.variant_id, node.id, node.version],
    )?;
    let owner: (String, String) = conn.query_row(
        "SELECT knowledge_id, version FROM node_variant WHERE id=?1",
        [&node.variant_id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    ensure!(
        owner.0 == node.id && owner.1 == node.version,
        "variant {} belongs to {} at {}",
        node.variant_id,
        owner.0,
        owner.1
    );
    let digest = payload_digest(node)?;
    conn.execute(
        "INSERT INTO node_revision VALUES (?1,?2,?3) ON CONFLICT(variant_id,revision) DO NOTHING",
        params![node.variant_id, node.revision, digest],
    )?;
    let previous: String = conn.query_row(
        "SELECT payload_sha256 FROM node_revision WHERE variant_id=?1 AND revision=?2",
        params![node.variant_id, node.revision],
        |row| row.get(0),
    )?;
    ensure!(
        previous == digest,
        "variant {} revision {} already has different content; assign a new revision",
        node.variant_id,
        node.revision
    );
    Ok(())
}

pub fn register_edge(conn: &Connection, edge: &Edge) -> Result<()> {
    let digest = payload_digest(edge)?;
    conn.execute(
        "INSERT INTO edge_revision VALUES (?1,?2,?3,?4) ON CONFLICT(version,edge_id,revision) DO NOTHING",
        params![edge.version, edge.id, edge.revision, digest],
    )?;
    let previous: String = conn.query_row(
        "SELECT payload_sha256 FROM edge_revision WHERE version=?1 AND edge_id=?2 AND revision=?3",
        params![edge.version, edge.id, edge.revision],
        |row| row.get(0),
    )?;
    ensure!(
        previous == digest,
        "edge {} at {} revision {} already has different content; assign a new revision",
        edge.id,
        edge.version,
        edge.revision
    );
    Ok(())
}

fn payload_digest(record: &impl Serialize) -> Result<String> {
    // Hash the typed record. JSON indentation and object key order do not create a revision.
    let payload = serde_json::to_vec(record)?;
    Ok(format!("{:x}", Sha256::digest(payload)))
}
