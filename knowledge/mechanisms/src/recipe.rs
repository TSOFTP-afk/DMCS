use std::io::{Read, Write};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::thread;
use std::time::{Duration, Instant};

use anyhow::{Context, Result, bail, ensure};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

const MAX_STDOUT: u64 = 4 * 1024 * 1024;
const MAX_STDERR: u64 = 32 * 1024;
const FIND_LIMIT: usize = 100;
const PROTOCOL_VERSION: &str = "2026-07-28";

/// Adapter for the read-only, default-data-pack tools of a compatible mc-recipe-kb release.
#[derive(Debug, Clone)]
pub struct RecipeProvider {
    pub executable: PathBuf,
    pub database: PathBuf,
}

pub const STATIONS: &[&str] = &[
    "crafting",
    "smelting",
    "blasting",
    "smoking",
    "campfire",
    "stonecutting",
    "smithing",
    "brewing",
];

#[derive(Default, Serialize)]
pub struct RecipeFilters {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub output: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ingredient: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub station: Option<String>,
}

impl RecipeProvider {
    pub fn get(&self, version: &str, id: &str, timeout: Duration) -> Result<Option<Value>> {
        validate_arg(version, id)?;
        let reply = self.call("recipe_get", json!({"version": version, "id": id}), timeout)?;
        let mut records = parse_records(required(reply)?, version)?;
        ensure!(
            records.len() <= 1,
            "recipe_get returned more than one record"
        );
        Ok(records.pop())
    }

    pub fn find(
        &self,
        version: &str,
        filters: &RecipeFilters,
        timeout: Duration,
    ) -> Result<Vec<Value>> {
        ensure!(
            filters.output.is_some() || filters.ingredient.is_some(),
            "recipe query needs an item filter"
        );
        for item in filters.output.iter().chain(&filters.ingredient) {
            validate_arg(version, item)?;
        }
        ensure!(
            filters
                .station
                .as_ref()
                .is_none_or(|station| STATIONS.contains(&station.as_str())),
            "unknown recipe station"
        );
        let mut arguments = serde_json::to_value(filters)?;
        arguments["version"] = json!(version);
        arguments["limit"] = json!(FIND_LIMIT);
        arguments["offset"] = json!(0);
        let reply = self.call("recipe_find", arguments, timeout)?;
        parse_records(required(reply)?, version)
    }

    /// Fetches original UTF-8 recipe JSON through the provider's source tool.
    pub fn source(&self, version: &str, id: &str, timeout: Duration) -> Result<Option<Value>> {
        validate_arg(version, id)?;
        match self.call(
            "recipe_source",
            json!({"version": version, "id": id}),
            timeout,
        )? {
            ToolReply::Success(source) => {
                validate_scope(&source["scope"], version)?;
                ensure!(
                    source.get("id").and_then(Value::as_str).is_some()
                        && source.get("evidence").is_some_and(Value::is_object)
                        && source.get("raw_json").and_then(Value::as_str).is_some(),
                    "recipe_source reply omitted required source fields"
                );
                Ok(Some(source))
            }
            ToolReply::Failure(error) if error.code == "recipe_not_found" => Ok(None),
            ToolReply::Failure(error) => Err(error.into()),
        }
    }

    fn call(&self, tool: &str, arguments: Value, timeout: Duration) -> Result<ToolReply> {
        let deadline = Instant::now()
            .checked_add(timeout)
            .context("recipe provider timeout is too large")?;
        remaining(deadline)?;
        let request = json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": {
                "_meta": {
                    "io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
                    "io.modelcontextprotocol/clientCapabilities": {}
                },
                "name": tool,
                "arguments": arguments
            }
        });
        let mut message = serde_json::to_vec(&request)?;
        message.push(b'\n');

        let mut command = Command::new(&self.executable);
        command
            .arg("--db")
            .arg(&self.database)
            .args(["mcp", "--rules-only"]);
        let response = run(&mut command, message, deadline)
            .with_context(|| format!("calling local recipe tool {tool}"))?;
        parse_reply(&response)
    }
}

#[derive(Debug, Deserialize)]
pub struct RecipeToolError {
    pub code: String,
    pub message: String,
}

impl std::fmt::Display for RecipeToolError {
    fn fmt(&self, output: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(output, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for RecipeToolError {}

enum ToolReply {
    Success(Value),
    Failure(RecipeToolError),
}

fn validate_arg(version: &str, input: &str) -> Result<()> {
    ensure!(
        !version.trim().is_empty() && version.len() <= 64,
        "recipe provider requires a bounded, explicit Java version"
    );
    ensure!(
        !input.trim().is_empty() && input.len() <= 512,
        "recipe query must contain 1 to 512 UTF-8 bytes"
    );
    Ok(())
}

fn validate_scope(scope: &Value, version: &str) -> Result<()> {
    ensure!(
        scope["version"].as_str() == Some(version)
            && scope["bundle"].as_bool() == Some(false)
            && (scope.get("packs").is_none()
                || scope["packs"].as_array().is_some_and(Vec::is_empty)),
        "recipe provider returned a different scope: {scope}"
    );
    Ok(())
}

fn parse_reply(data: &[u8]) -> Result<ToolReply> {
    let frame: Value = serde_json::from_slice(data).context("invalid recipe MCP reply")?;
    ensure!(
        frame["jsonrpc"] == "2.0" && frame["id"] == 1,
        "recipe MCP reply did not match the request"
    );
    if let Some(error) = frame.get("error") {
        bail!("recipe MCP protocol error: {error}");
    }

    let result = &frame["result"];
    ensure!(
        result["resultType"] == "complete",
        "recipe MCP call did not return a complete reply"
    );
    match result.get("isError").and_then(Value::as_bool) {
        Some(false) => result
            .get("structuredContent")
            .filter(|content| content.is_object())
            .cloned()
            .map(ToolReply::Success)
            .context("recipe MCP reply omitted structured content"),
        Some(true) => {
            let text = result["content"][0]["text"]
                .as_str()
                .context("recipe MCP error omitted its structured details")?;
            Ok(ToolReply::Failure(serde_json::from_str(text)?))
        }
        None => bail!("recipe MCP reply omitted its tool status"),
    }
}

fn required(reply: ToolReply) -> Result<Value> {
    match reply {
        ToolReply::Success(data) => Ok(data),
        ToolReply::Failure(error) => Err(error.into()),
    }
}

#[derive(Deserialize)]
struct Retrieval {
    schema_version: u32,
    status: String,
    scope: Value,
    total_matches: usize,
    recipes: Vec<Value>,
    candidates: Vec<Value>,
}

fn parse_records(data: Value, version: &str) -> Result<Vec<Value>> {
    let mut response: Retrieval = serde_json::from_value(data)?;
    ensure!(
        response.schema_version == 1,
        "unsupported recipe record schema"
    );
    validate_scope(&response.scope, version)?;
    match response.status.as_str() {
        "not_found" if response.recipes.is_empty() && response.total_matches == 0 => {
            return Ok(Vec::new());
        }
        "ambiguous" => bail!("ambiguous recipe query: {:?}", response.candidates),
        "matches" if !response.recipes.is_empty() => {}
        _ => bail!("invalid recipe result status: {}", response.status),
    }
    ensure!(
        response.total_matches == response.recipes.len(),
        "bounded recipe lookup returned {} of {} records",
        response.recipes.len(),
        response.total_matches
    );
    for record in &mut response.recipes {
        ensure!(
            record.get("id").and_then(Value::as_str).is_some()
                && record.get("evidence").is_some_and(Value::is_object),
            "recipe record lacks identity or provenance"
        );
        record
            .as_object_mut()
            .context("recipe record is not an object")?
            .insert("scope".to_owned(), response.scope.clone());
    }
    Ok(response.recipes)
}

fn run(command: &mut Command, message: Vec<u8>, deadline: Instant) -> Result<Vec<u8>> {
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .context("could not start recipe provider")?;

    let result = communicate(&mut child, message, deadline);
    if result.is_err() {
        // Some failures occur before the child has exited. Always reap it.
        let _ = child.kill();
        child.wait().context("could not reap recipe provider")?;
    }
    result
}

fn communicate(child: &mut Child, message: Vec<u8>, deadline: Instant) -> Result<Vec<u8>> {
    let mut stdin = child
        .stdin
        .take()
        .context("missing recipe provider stdin")?;
    let stdout = read_pipe(
        child
            .stdout
            .take()
            .context("missing recipe provider stdout")?,
        MAX_STDOUT,
    )?;
    let stderr = read_pipe(
        child
            .stderr
            .take()
            .context("missing recipe provider stderr")?,
        MAX_STDERR,
    )?;
    let (input_tx, input_rx) = mpsc::channel();
    thread::Builder::new().spawn(move || {
        let result = stdin.write_all(&message);
        drop(stdin);
        let _ = input_tx.send(result);
    })?;

    let status = loop {
        let delay = remaining(deadline)?;
        if let Some(status) = child.try_wait()? {
            break status;
        }
        thread::sleep(delay.min(Duration::from_millis(5)));
    };

    let stderr = stderr.recv_timeout(remaining(deadline)?)??;
    ensure!(
        status.success(),
        "recipe provider exited with {status}: {}",
        String::from_utf8_lossy(&stderr)
    );

    input_rx.recv_timeout(remaining(deadline)?)??;
    let stdout = stdout.recv_timeout(remaining(deadline)?)??;
    Ok(stdout)
}

#[derive(Debug)]
pub struct RecipeTimeout;

impl std::fmt::Display for RecipeTimeout {
    fn fmt(&self, out: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        out.write_str("recipe provider timed out")
    }
}

impl std::error::Error for RecipeTimeout {}

fn remaining(deadline: Instant) -> Result<Duration> {
    let time = deadline.saturating_duration_since(Instant::now());
    if time.is_zero() {
        return Err(RecipeTimeout.into());
    }
    Ok(time)
}

fn read_pipe(pipe: impl Read + Send + 'static, limit: u64) -> Result<Receiver<Result<Vec<u8>>>> {
    let (tx, rx) = mpsc::channel();
    thread::Builder::new().spawn(move || {
        let result = (|| -> Result<Vec<u8>> {
            let mut buffer = Vec::new();
            pipe.take(limit + 1).read_to_end(&mut buffer)?;
            ensure!(
                buffer.len() as u64 <= limit,
                "recipe provider output exceeded {limit} bytes"
            );
            Ok(buffer)
        })();
        let _ = tx.send(result);
    })?;
    Ok(rx)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(version: &str, status: &str, total: usize, recipes: Vec<Value>) -> Value {
        json!({
            "schema_version": 1,
            "status": status,
            "scope": {"version": version, "bundle": false},
            "total_matches": total,
            "recipes": recipes,
            "candidates": []
        })
    }

    #[test]
    fn lookup_preserves_effective_scope_and_distinct_source_version() {
        let recipe = json!({"id": "minecraft:hopper", "evidence": {"version": "1.20.1"}});
        let records =
            parse_records(sample("1.20.2", "matches", 1, vec![recipe]), "1.20.2").unwrap();
        assert_eq!(records[0]["scope"]["version"], "1.20.2");
        assert_eq!(records[0]["evidence"]["version"], "1.20.1");
    }

    #[test]
    fn empty_reply_needs_scope_match_and_explicit_status() {
        let empty = sample("1.20.2", "not_found", 0, vec![]);
        assert!(parse_records(empty.clone(), "1.20.2").unwrap().is_empty());
        assert!(parse_records(empty, "1.20.1").is_err());
        let ambiguous = sample("1.20.2", "ambiguous", 0, vec![]);
        assert!(parse_records(ambiguous, "1.20.2").is_err());
    }

    #[test]
    fn truncated_page_cannot_be_reported_as_complete() {
        let recipe = json!({"id": "minecraft:hopper", "evidence": {"version": "1.20.1"}});
        let page = sample("1.20.2", "matches", 2, vec![recipe]);
        assert!(parse_records(page, "1.20.2").is_err());
    }

    #[test]
    fn provider_and_protocol_failures_are_distinct() {
        let data = br#"{"jsonrpc":"2.0","id":1,"result":{"resultType":"complete","isError":true,"content":[{"type":"text","text":"{\"code\":\"unknown_version\",\"message\":\"not available\"}"}]}}"#;
        let err = required(parse_reply(data).unwrap()).unwrap_err();
        assert_eq!(
            err.downcast_ref::<RecipeToolError>().unwrap().code,
            "unknown_version"
        );
        assert!(parse_reply(br#"{"jsonrpc":"2.0","id":2,"result":{}}"#).is_err());
    }

    #[test]
    fn reader_rejects_excess_data() {
        let input = std::io::Cursor::new(vec![0; 5]);
        let response = read_pipe(input, 4).unwrap().recv().unwrap();
        assert!(response.is_err());
    }

    #[test]
    #[ignore = "requires MC_KB_RECIPE_EXE and MC_KB_RECIPE_DB"]
    fn real_recipe_lookup() {
        let provider = RecipeProvider {
            executable: std::env::var_os("MC_KB_RECIPE_EXE").unwrap().into(),
            database: std::env::var_os("MC_KB_RECIPE_DB").unwrap().into(),
        };
        let timeout = Duration::from_secs(5);
        let result = provider
            .find(
                "1.20.1",
                &RecipeFilters {
                    output: Some("minecraft:hopper".to_owned()),
                    ..RecipeFilters::default()
                },
                timeout,
            )
            .unwrap();
        assert_eq!(result.len(), 1);
        let recipe = provider
            .get("1.20.1", "minecraft:hopper", timeout)
            .unwrap()
            .unwrap();
        assert_eq!(result[0], recipe);
        assert_eq!(recipe["pattern"], json!(["I I", "ICI", " I "]));
        let source = provider
            .source("1.20.1", "minecraft:hopper", timeout)
            .unwrap()
            .unwrap();
        assert_eq!(source["evidence"], recipe["evidence"]);
        let original: Value = serde_json::from_str(source["raw_json"].as_str().unwrap()).unwrap();
        assert_eq!(original, recipe["definition"]);
        assert!(
            provider
                .get("1.20.1", "minecraft:fixture_missing_recipe", timeout)
                .unwrap()
                .is_none()
        );
        assert!(
            provider
                .source("1.20.1", "minecraft:fixture_missing_recipe", timeout)
                .unwrap()
                .is_none()
        );
        assert!(
            provider
                .get("1.20.1", "minecraft:hopper", Duration::ZERO)
                .is_err()
        );
    }
}
