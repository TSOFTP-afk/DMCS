mod harvest_question;
mod history;
mod mcp;
mod model;
mod recipe;
mod retrieval;
mod store;
mod subjects;

use std::{
    fs::File,
    io::{self, Read},
    path::PathBuf,
    process::ExitCode,
};

use anyhow::{Context, Result, ensure};
use clap::{Parser, Subcommand};
use serde_json::json;

use crate::{model::Request, recipe::RecipeProvider};

const MAX_REQUEST: u64 = 64 * 1024;
const MAX_BUNDLE: u64 = 64 * 1024 * 1024;

#[derive(Parser)]
#[command(about = "Local Minecraft knowledge-base engineering draft")]
struct Args {
    #[arg(long, global = true, default_value = "var/knowledge.sqlite3")]
    db: PathBuf,
    #[arg(long, global = true, requires = "recipe_db")]
    recipe_exe: Option<PathBuf>,
    #[arg(long, global = true, requires = "recipe_exe")]
    recipe_db: Option<PathBuf>,
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// Validate and publish one immutable bundle.
    Import { bundle: PathBuf },
    /// Point the active release at an existing snapshot.
    Activate { release_id: String },
    /// Serve read-only queries over MCP stdio.
    Mcp,
    /// Read one JSON request from stdin, or from --input.
    Query {
        #[arg(long)]
        input: Option<PathBuf>,
    },
}

fn read_limited(input: impl Read, max: u64) -> Result<Vec<u8>> {
    let mut bytes = Vec::new();
    input.take(max + 1).read_to_end(&mut bytes)?;
    ensure!(bytes.len() as u64 <= max, "input exceeds {max} bytes");
    Ok(bytes)
}

fn run() -> Result<()> {
    let args = Args::parse();
    let is_mcp = matches!(args.command, Command::Mcp);
    let result = execute_command(args);
    if is_mcp {
        if let Err(error) = result {
            eprintln!("{error:#}");
            std::process::exit(1);
        }
        return Ok(());
    }
    result
}

fn execute_command(args: Args) -> Result<()> {
    let provider = args
        .recipe_exe
        .zip(args.recipe_db)
        .map(|(executable, database)| RecipeProvider {
            executable,
            database,
        });
    match args.command {
        Command::Mcp => {
            let mut connection = store::open(&args.db, false)?;
            mcp::stdio(&mut connection, provider.as_ref())?;
        }
        Command::Import { bundle } => {
            let bytes = read_limited(
                File::open(&bundle).with_context(|| bundle.display().to_string())?,
                MAX_BUNDLE,
            )?;
            if let Some(parent) = args.db.parent().filter(|p| !p.as_os_str().is_empty()) {
                std::fs::create_dir_all(parent)?;
            }
            let mut conn = store::open(&args.db, true)?;
            let imported = store::import(&mut conn, &bytes)?;
            let active = store::select_release(&conn, None)?;
            println!(
                "{}",
                json!({"status":"ok","imported":imported,"active_release":active})
            );
        }
        Command::Activate { release_id } => {
            ensure!(args.db.is_file(), "knowledge database does not exist");
            let conn = store::open(&args.db, true)?;
            store::activate(&conn, &release_id)?;
            println!("{}", json!({"status":"ok","active_release":release_id}));
        }
        Command::Query { input } => {
            let bytes = match input {
                Some(path) => read_limited(File::open(path)?, MAX_REQUEST)?,
                None => read_limited(io::stdin().lock(), MAX_REQUEST)?,
            };
            let request: Request =
                serde_json::from_slice(&bytes).context("invalid query request")?;
            let mut conn = store::open(&args.db, false).context("open knowledge database")?;
            let response = retrieval::execute(&mut conn, &request, provider.as_ref())?;
            println!("{}", serde_json::to_string(&response)?);
        }
    }
    Ok(())
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("{error:#}");
            println!(
                "{}",
                json!({"status":"error","outcome":"indeterminate","reason_codes":["request_or_storage_error"]})
            );
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests;
