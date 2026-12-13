use std::io::{self, BufRead, Read, Write};

use anyhow::{Result, bail};
use rusqlite::Connection;
use serde_json::{Value, json};

use crate::{MAX_REQUEST, model::Request, recipe::RecipeProvider, retrieval};

const TOOL_NAME: &str = "mc_kb_query";
const PROTOCOL_VERSION: &str = "2025-11-25";

#[derive(Default, PartialEq)]
enum Session {
    #[default]
    New,
    Negotiated,
    Ready,
}

pub fn serve(
    conn: &mut Connection,
    provider: Option<&RecipeProvider>,
    mut input: impl BufRead,
    mut output: impl Write,
) -> Result<()> {
    let mut session = Session::New;
    loop {
        let mut bytes = Vec::new();
        let read = input
            .by_ref()
            .take(MAX_REQUEST + 1)
            .read_until(b'\n', &mut bytes)?;
        if read == 0 {
            return Ok(());
        }
        if read as u64 > MAX_REQUEST {
            write_frame(
                &mut output,
                rpc_error(&Value::Null, -32600, "Request frame too large"),
            )?;
            bail!("MCP request frame too large");
        }
        let message = match serde_json::from_slice::<Value>(&bytes) {
            Ok(message) => message,
            Err(_) => {
                write_frame(&mut output, rpc_error(&Value::Null, -32700, "Parse error"))?;
                continue;
            }
        };
        if let Some(reply) = handle(&mut session, conn, provider, message) {
            write_frame(&mut output, reply)?;
        }
    }
}

fn write_frame(output: &mut impl Write, frame: Value) -> Result<()> {
    serde_json::to_writer(&mut *output, &frame)?;
    writeln!(output)?;
    output.flush()?;
    Ok(())
}

fn rpc_error(id: &Value, code: i32, message: &str) -> Value {
    json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":message}})
}

fn handle(
    session: &mut Session,
    conn: &mut Connection,
    provider: Option<&RecipeProvider>,
    message: Value,
) -> Option<Value> {
    let id = message.get("id");
    let method = message["method"].as_str();
    if message["jsonrpc"] != "2.0"
        || method.is_none()
        || id.is_some_and(|id| !id.is_i64() && !id.is_u64() && !id.is_string())
    {
        return Some(rpc_error(&Value::Null, -32600, "Invalid request"));
    }
    let method = method?;
    let params = &message["params"];
    let Some(id) = id else {
        if method == "notifications/initialized" && *session == Session::Negotiated {
            *session = Session::Ready;
        }
        return None;
    };
    let result = match method {
        "ping" => json!({}),
        "initialize" if *session == Session::New => {
            if !params["protocolVersion"].is_string()
                || !params["capabilities"].is_object()
                || !params["clientInfo"]["name"].is_string()
                || !params["clientInfo"]["version"].is_string()
            {
                return Some(rpc_error(id, -32602, "Invalid initialization parameters"));
            }
            *session = Session::Negotiated;
            json!({
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {"tools":{"listChanged":false}},
                "serverInfo": {"name":"mc-kb-draft","version":env!("CARGO_PKG_VERSION")},
            })
        }
        _ if *session != Session::Ready => {
            return Some(rpc_error(id, -32002, "Server not initialized"));
        }
        "tools/list" => json!({"tools":[tool_definition()]}),
        "tools/call" => {
            if params["name"] != TOOL_NAME {
                return Some(rpc_error(id, -32602, "Unknown tool"));
            }
            call_tool(conn, provider, params["arguments"].clone())
        }
        _ => return Some(rpc_error(id, -32601, "Method not found")),
    };
    Some(json!({"jsonrpc":"2.0","id":id,"result":result}))
}

fn tool_definition() -> Value {
    let count_range = json!({
        "type":"object","required":["min","max"],
        "properties":{"min":{"type":"integer","minimum":0},"max":{"type":"integer","minimum":0}}
    });
    let harvest_batch = json!({
        "type":"object","required":["block_count","harvested_count","recipes"],
        "properties":{
            "block_count":{"type":"integer","minimum":1,"maximum":4294967295_u64},
            "harvested_item_id":{"type":"string"},
            "harvested_count":count_range,
            "recipes":{"type":"array","items":{
                "type":"object","required":["recipe_id","station","output_item_id","output_count","single_furnace_ticks"],
                "properties":{
                    "recipe_id":{"type":"string"},
                    "station":{"enum":["smelting","blasting"]},
                    "output_item_id":{"type":"string"},
                    "output_count":count_range,
                    "single_furnace_ticks":count_range,
                    "fuel":{
                        "type":"object",
                        "required":["item_id","knowledge_id","burn_ticks_per_item","required_count"],
                        "properties":{
                            "item_id":{"type":"string"},
                            "knowledge_id":{"type":"string"},
                            "burn_ticks_per_item":{"type":"integer","minimum":1},
                            "required_count":count_range
                        }
                    }
                }
            }}
        }
    });
    json!({
        "name": TOOL_NAME,
        "description": "Read version-scoped Minecraft knowledge, graph paths, registered entities, recipes and source evidence. Supply a Java vanilla version explicitly.",
        "annotations":{"readOnlyHint":true,"openWorldHint":false},
        "inputSchema":{
            "type":"object",
            "required":["op","scope"],
            "additionalProperties":false,
            "properties":{
                "op":{"enum":["search","harvest_smelting","compare_harvest_versions","resolve_entity","get_node","get_neighbors","get_subgraph","find_paths","get_recipe","get_recipe_source","get_source","get_scope"]},
                "scope":{
                    "type":"object","required":["edition","version","mod_environment"],
                    "additionalProperties":false,
                    "properties":{
                        "edition":{"const":"java"},
                        "version":{"type":"string","maxLength":40},
                        "mod_environment":{"const":"vanilla"},
                        "mods":{"type":"array","maxItems":0},
                        "packs":{"type":"array","maxItems":0}
                    }
                },
                "release_id":{"type":"string"},
                "compare_version":{"type":"string","maxLength":40,"description":"Second explicit version for compare_harvest_versions. The first is scope.version."},
                "direction":{"enum":["forward","reverse","both"]},
                "relation_types":{"type":"array","items":{"type":"string"}},
                "budget":{
                    "type":"object","additionalProperties":false,
                    "properties":{
                        "max_depth":{"type":"integer","minimum":0,"maximum":5},
                        "node_budget":{"type":"integer","minimum":1,"maximum":128},
                        "edge_budget":{"type":"integer","minimum":0,"maximum":512},
                        "beam_width":{"type":"integer","minimum":1,"maximum":32},
                        "seed_limit":{"type":"integer","minimum":1,"maximum":16},
                        "context_bytes":{"type":"integer","minimum":128,"maximum":524288},
                        "timeout_ms":{"type":"integer","minimum":1,"maximum":15000}
                    }
                },
                "query":{"type":"string"},
                "mode":{"enum":["exact","hybrid","graph","combined"]},
                "seeds":{"type":"array","maxItems":16,"items":{"type":"string"}},
                "recipe_output":{"type":"string","description":"Qualified result item identity for combined recipe searches."},
                "recipe_ingredient":{"type":"string","description":"Qualified ingredient item identity for combined recipe searches."},
                "recipe_station":{"enum":crate::recipe::STATIONS,"description":"Optional work station filter. Use smelting for a furnace or blasting for a blast furnace."},
                "recipe_from_harvest":{"type":"string","description":"Qualified block identity. Use the harvest item supported by delivered knowledge as the recipe ingredient."},
                "harvest_tool":{"type":"string","description":"Optional qualified vanilla pickaxe ID for evidence-backed harvest eligibility."},
                "harvest_enchantment":{"enum":["unenchanted","silk_touch","fortune"],"description":"Explicit harvest branch. Defaults to unenchanted when omitted."},
                "fortune_level":{"type":"integer","minimum":1,"maximum":3,"description":"Required for the fortune branch."},
                "block_count":{"type":"integer","minimum":1,"maximum":4294967295_u64,"description":"Explicit ore block count for harvest batch calculations."},
                "fuel_item":{"type":"string","maxLength":2048,"pattern":"^java:item:[a-z0-9_.-]+:[a-z0-9_./-]+$","description":"Qualified fuel item identity for a cold-start batch fuel estimate."},
                "name":{"type":"string"},
                "id":{"type":"string"},
                "source":{"type":"string"},
                "target":{"type":"string"}
            },
            "allOf":[
                {"if":{"properties":{"op":{"enum":["search","harvest_smelting"]}}},"then":{"required":["query"]}},
                {"if":{"properties":{"op":{"const":"compare_harvest_versions"}}},"then":{"required":["query","compare_version"]}},
                {"if":{"required":["fuel_item"]},"then":{"required":["block_count"]}},
                {"if":{"required":["block_count"]},"then":{"properties":{"op":{"enum":["search","harvest_smelting","compare_harvest_versions"]}}}},
                {"if":{"required":["block_count"],"properties":{"op":{"const":"search"}}},"then":{"required":["recipe_from_harvest"]}},
                {"if":{"properties":{"op":{"const":"resolve_entity"}}},"then":{"required":["name"]}},
                {"if":{"properties":{"op":{"enum":["get_node","get_neighbors","get_recipe","get_recipe_source","get_source"]}}},"then":{"required":["id"]}},
                {"if":{"properties":{"op":{"const":"get_subgraph"}}},"then":{"required":["seeds"]}},
                {"if":{"properties":{"op":{"const":"find_paths"}}},"then":{"required":["source","target"]}}
            ]
        },
        "outputSchema":{
            "type":"object","required":["status","outcome","reason_codes"],
            "properties":{
                "status":{"enum":["ok","partial","error"]},
                "outcome":{"type":"string"},
                "reason_codes":{"type":"array","items":{"type":"string"}},
                "recipe_harvest":{
                    "type":"object","required":["knowledge_id","block_id","item_id","enchantment"],
                    "properties":{
                        "knowledge_id":{"type":"string"},
                        "block_id":{"type":"string"},
                        "item_id":{"type":"string"},
                        "enchantment":{"enum":["unenchanted","silk_touch","fortune"]},
                        "fortune_level":{"type":"integer","minimum":1,"maximum":3},
                        "quantity":{
                            "type":"object","required":["min","max"],
                            "properties":{"min":{"type":"integer"},"max":{"type":"integer"}}
                        }
                    }
                },
                "harvest_batch":harvest_batch,
                "comparison":{
                    "type":"object","required":["by_version","differences"],
                    "properties":{
                        "by_version":{
                            "type":"array","minItems":2,"maxItems":2,
                            "items":{
                                "type":"object","required":["release_id","scope","status","outcome","context"],
                                "properties":{"harvest_batch":harvest_batch}
                            }
                        },
                        "differences":{
                            "type":"object","required":["item","quantity","tool_requirement","recipes"],
                            "additionalProperties":{"enum":["unchanged","changed","unavailable"]}
                        }
                    }
                },
                "harvest_question":{
                    "type":"object","required":["issues"],
                    "properties":{
                        "issues":{"type":"array","items":{"type":"string"}},
                        "input":{
                            "type":"object","required":["block_id","tool_id","output_id","station","enchantment","assumed_unenchanted"],
                            "properties":{
                                "block_id":{"type":"string"},
                                "tool_id":{"type":"string"},
                                "output_id":{"type":"string"},
                                "station":{"enum":["smelting","blasting"]},
                                "enchantment":{"enum":["unenchanted","silk_touch","fortune"]},
                                "assumed_unenchanted":{"type":"boolean"},
                                "fortune_level":{"type":"integer","minimum":1,"maximum":3}
                            }
                        }
                    }
                },
                "harvest_tool_check":{
                    "type":"object","required":["knowledge_id","block_id","tool_id","tool_tier","min_tier","eligible"],
                    "properties":{
                        "knowledge_id":{"type":"string"},
                        "block_id":{"type":"string"},
                        "tool_id":{"type":"string"},
                        "tool_tier":{"type":"integer"},
                        "min_tier":{"type":"integer"},
                        "eligible":{"type":"boolean"}
                    }
                },
                "subjects":{
                    "type":"object","required":["matched_entities","uncovered_entities","groups"],
                    "properties":{
                        "matched_entities":{"type":"array","items":{"type":"string"}},
                        "uncovered_entities":{"type":"array","items":{"type":"string"}},
                        "groups":{
                            "type":"array",
                            "items":{
                                "type":"object","required":["entity_ids","state","delivered_node_ids"],
                                "properties":{
                                    "entity_ids":{"type":"array","items":{"type":"string"}},
                                    "state":{"enum":["not_indexed","not_delivered","delivered"]},
                                    "delivered_node_ids":{"type":"array","items":{"type":"string"}}
                                }
                            }
                        }
                    }
                }
            }
        }
    })
}

fn call_tool(conn: &mut Connection, provider: Option<&RecipeProvider>, arguments: Value) -> Value {
    let response = serde_json::from_value::<Request>(arguments)
        .map_err(anyhow::Error::from)
        .and_then(|request| retrieval::execute(conn, &request, provider))
        .and_then(|response| Ok(serde_json::to_value(response)?));
    let (payload, is_error) = match response {
        Ok(payload) => (payload, false),
        Err(error) => (
            json!({
                "status":"error","outcome":"indeterminate",
                "reason_codes":["request_or_storage_error"],
                "message":error.to_string()
            }),
            true,
        ),
    };
    json!({
        "content":[{"type":"text","text":payload.to_string()}],
        "structuredContent":payload,
        "isError":is_error,
    })
}

pub fn stdio(conn: &mut Connection, provider: Option<&RecipeProvider>) -> Result<()> {
    serve(conn, provider, io::stdin().lock(), io::stdout().lock())
}
