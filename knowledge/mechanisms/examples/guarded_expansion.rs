//! Atomic compare-and-swap wrapper for the existing, immutable release importer.
#![allow(dead_code)]
#[path = "../src/history.rs"]
mod history;
#[path = "../src/model.rs"]
mod model;
#[path = "../src/store.rs"]
mod store;

use anyhow::{Result, ensure};
use rusqlite::{Connection, OpenFlags, params};
use sha2::{Digest, Sha256};
use std::{env, fs, time::Duration};

fn main() -> Result<()> {
    let args = env::args().skip(1).collect::<Vec<_>>();
    ensure!(
        args.len() == 7,
        "expected db, bundle, approved sha256, new ID, baseline ID, baseline digest, history count"
    );
    let bytes = fs::read(&args[1])?;
    ensure!(bytes.len() <= 64 * 1024 * 1024, "bundle exceeds CLI limit");
    let hash = format!("{:x}", Sha256::digest(&bytes));
    ensure!(args[2] == hash, "bundle modified after validation");
    let parsed: model::Bundle = serde_json::from_slice(&bytes)?;
    ensure!(
        parsed.release_id == args[3] && args[3] != args[4],
        "wrong target release"
    );
    let count: i64 = args[6].parse()?;
    ensure!(count > 0 && args[5].len() == 64, "wrong baseline metadata");

    // No create, migration or retry on conflict. TEMP tables and triggers
    // exist only in this connection. store::import starts BEGIN IMMEDIATE.
    let mut db = Connection::open_with_flags(&args[0], OpenFlags::SQLITE_OPEN_READ_WRITE)?;
    db.busy_timeout(Duration::ZERO)?;
    db.pragma_update(None, "foreign_keys", true)?;
    ensure!(
        history::check_database(&db, false)? == 1,
        "expected schema 1"
    );
    ensure!(
        store::select_release(&db, None)?.as_deref() == Some(args[4].as_str()),
        "baseline not active"
    );
    db.execute_batch("CREATE TEMP TABLE publish_expectation (target TEXT, base TEXT, digest TEXT, history INTEGER) STRICT;")?;
    db.execute(
        "INSERT INTO temp.publish_expectation VALUES(?1,?2,?3,?4)",
        params![args[3], args[4], args[5], count],
    )?;
    db.execute_batch(
        "CREATE TEMP TRIGGER guard_expansion BEFORE INSERT ON main.release BEGIN
             SELECT CASE WHEN NOT EXISTS (
                 SELECT 1 FROM active_release a JOIN release r ON r.id=a.release_id
                  JOIN publish_expectation e ON e.base=a.release_id AND e.digest=r.digest
                  WHERE a.singleton=1 AND e.target=NEW.id AND e.history=(SELECT count(*) FROM release)
               ) THEN RAISE(ABORT,'current baseline or release history changed') END;
         END;",
    )?;
    ensure!(
        store::import(&mut db, &bytes)?,
        "release already exists; no automatic reactivation"
    );
    println!(
        "{}",
        serde_json::json!({"imported":true,"release_id":args[3],"sha256":hash})
    );
    Ok(())
}
