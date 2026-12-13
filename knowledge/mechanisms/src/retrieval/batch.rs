use std::time::Instant;

use anyhow::{Context, Result};
use rusqlite::Connection;
use serde::Serialize;
use serde_json::Value;

use super::Response;
use crate::{
    model::{Budget, FurnaceFuel, Request},
    store::{Snapshot, registry_resource, valid_resource},
};

const MAX_JSON_INTEGER: u64 = (1 << 53) - 1;

#[derive(Clone, Copy, Serialize)]
struct CountRange {
    min: u64,
    max: u64,
}

impl CountRange {
    fn multiply(self, factor: u64) -> Option<Self> {
        let max = self.max.checked_mul(factor)?;
        if max > MAX_JSON_INTEGER {
            return None;
        }
        Some(Self {
            min: self.min.checked_mul(factor)?,
            max,
        })
    }
}

#[derive(Serialize)]
pub(super) struct HarvestBatch {
    block_count: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    harvested_item_id: Option<String>,
    harvested_count: CountRange,
    recipes: Vec<BatchRecipe>,
}

#[derive(Serialize)]
struct BatchRecipe {
    recipe_id: String,
    station: String,
    output_item_id: String,
    output_count: CountRange,
    single_furnace_ticks: CountRange,
    #[serde(skip_serializing_if = "Option::is_none")]
    fuel: Option<FuelUse>,
}

#[derive(Serialize)]
struct FuelUse {
    item_id: String,
    knowledge_id: String,
    burn_ticks_per_item: u32,
    required_count: CountRange,
}

struct FixedSmelting<'a> {
    id: &'a str,
    station: &'a str,
    output: &'a str,
    output_per_item: u64,
    ticks_per_item: u64,
}

impl<'a> FixedSmelting<'a> {
    fn from_recipe(recipe: &'a Value, input: &str) -> Option<Self> {
        let station = recipe["station"].as_str()?;
        if !matches!(station, "smelting" | "blasting") {
            return None;
        }
        let [ingredient] = recipe["ingredients"].as_array()?.as_slice() else {
            return None;
        };
        if ingredient["role"] != "ingredient" || ingredient["count"].as_u64()? != 1 {
            return None;
        }
        let accepts_input = ingredient["alternatives"].as_array()?.iter().any(|part| {
            part["item"].as_str() == Some(input)
                || part["items"]
                    .as_array()
                    .is_some_and(|items| items.iter().any(|item| item.as_str() == Some(input)))
        });
        let result = &recipe["result"];
        let output_per_item = result["count"].as_u64()?;
        let ticks_per_item = recipe["cooking_ticks"].as_u64()?;
        let output = result["item"].as_str()?;
        if !accepts_input
            || result["kind"] != "fixed"
            || !valid_resource(output)
            || output_per_item == 0
            || ticks_per_item == 0
        {
            return None;
        }
        Some(Self {
            id: recipe["id"].as_str()?,
            station,
            output,
            output_per_item,
            ticks_per_item,
        })
    }

    fn project(&self, inputs: CountRange) -> Option<BatchRecipe> {
        Some(BatchRecipe {
            recipe_id: self.id.to_owned(),
            station: self.station.to_owned(),
            output_item_id: format!("java:item:{}", self.output),
            output_count: inputs.multiply(self.output_per_item)?,
            single_furnace_ticks: inputs.multiply(self.ticks_per_item)?,
            fuel: None,
        })
    }
}

pub(super) fn calculate(response: &mut Response, block_count: u32) {
    if response
        .harvest_tool_check
        .as_ref()
        .is_some_and(|tool| !tool.eligible)
    {
        response.harvest_batch = Some(HarvestBatch {
            block_count,
            harvested_item_id: None,
            harvested_count: CountRange { min: 0, max: 0 },
            recipes: Vec::new(),
        });
        return;
    }

    let Some(harvest) = &response.recipe_harvest else {
        return;
    };
    let Some(quantity) = harvest.quantity else {
        response.reason_codes.insert("harvest_batch_yield_missing");
        return;
    };
    let per_block = CountRange {
        min: u64::from(quantity.min),
        max: u64::from(quantity.max),
    };
    let Some(harvested_count) = per_block.multiply(u64::from(block_count)) else {
        response.reason_codes.insert("harvest_batch_overflow");
        return;
    };
    let Some(input) = registry_resource(&harvest.binding.item_id, "item") else {
        return;
    };

    let mut recipes = Vec::new();
    for entry in &response.context.recipes {
        let Some(recipe) = FixedSmelting::from_recipe(&entry["record"], input) else {
            response
                .reason_codes
                .insert("harvest_batch_recipe_unsupported");
            continue;
        };
        if let Some(projection) = recipe.project(harvested_count) {
            recipes.push(projection);
        } else {
            response.reason_codes.insert("harvest_batch_overflow");
        }
    }

    response.harvest_batch = Some(HarvestBatch {
        block_count,
        harvested_item_id: Some(harvest.binding.item_id.clone()),
        harvested_count,
        recipes,
    });
}

fn deliver_fuel(
    snapshot: &Snapshot<'_>,
    response: &mut Response,
    item: &str,
    budget: &Budget,
) -> Result<Option<(String, FurnaceFuel)>> {
    for (id, entry) in &response.context.knowledge {
        let record = &entry["record"]["furnace_fuel"];
        if record["item_id"] == item {
            return Ok(Some((id.clone(), serde_json::from_value(record.clone())?)));
        }
    }
    if response.usage.nodes_read >= budget.node_budget {
        response.reason_codes.insert("node_budget");
        return Ok(None);
    }
    let Some(node) = snapshot.furnace_fuel(item)? else {
        response
            .reason_codes
            .insert("furnace_fuel_evidence_missing");
        return Ok(None);
    };
    response.usage.nodes_read += 1;
    let mut candidate = response.context.clone();
    candidate.add_node(snapshot, &node)?;
    if !candidate.fits(budget)? {
        response.reason_codes.insert("context_budget");
        return Ok(None);
    }
    response.context = candidate;
    Ok(Some((
        node.id,
        node.furnace_fuel.context("invalid furnace fuel record")?,
    )))
}

pub(super) fn add_fuel(
    conn: &Connection,
    request: &Request,
    response: &mut Response,
    item: &str,
    deadline: Instant,
) -> Result<()> {
    let Some(batch) = &response.harvest_batch else {
        return Ok(());
    };
    if batch.recipes.is_empty() {
        return Ok(());
    }
    if Instant::now() >= deadline {
        response.reason_codes.insert("timeout");
        return Ok(());
    }
    let release = response
        .release_id
        .clone()
        .context("missing release for batch projection")?;
    let snapshot = Snapshot {
        conn,
        release: &release,
        version: &request.scope.version,
    };
    let Some((knowledge_id, fuel)) = deliver_fuel(&snapshot, response, item, &request.budget)?
    else {
        return Ok(());
    };
    if let Some(batch) = &mut response.harvest_batch {
        for recipe in &mut batch.recipes {
            let burn_ticks = match recipe.station.as_str() {
                "smelting" => fuel.smelting_ticks,
                "blasting" => fuel.blasting_ticks,
                _ => unreachable!("fixed batch station"),
            }
            .get();
            let divisor = u64::from(burn_ticks);
            recipe.fuel = Some(FuelUse {
                item_id: fuel.item_id.clone(),
                knowledge_id: knowledge_id.clone(),
                burn_ticks_per_item: burn_ticks,
                required_count: CountRange {
                    min: recipe.single_furnace_ticks.min.div_ceil(divisor),
                    max: recipe.single_furnace_ticks.max.div_ceil(divisor),
                },
            });
        }
    }
    Ok(())
}

pub(super) fn complete(response: &Response, fuel_requested: bool) -> bool {
    response.harvest_batch.as_ref().is_some_and(|batch| {
        response.recipe_match_count == Some(batch.recipes.len())
            && (!fuel_requested || batch.recipes.iter().all(|recipe| recipe.fuel.is_some()))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn range_products_fit_exact_json_integers() {
        let max = CountRange {
            min: 0,
            max: MAX_JSON_INTEGER,
        };
        assert_eq!(max.multiply(1).unwrap().max, MAX_JSON_INTEGER);
        assert!(max.multiply(2).is_none());
        assert!(max.multiply(u64::MAX).is_none());
    }

    #[test]
    fn projection_checks_expanded_input_and_counts_each_fixed_result() {
        let mut record = json!({
            "id":"minecraft:test", "station":"smelting",
            "ingredients":[{"role":"ingredient","count":1,"alternatives":[{"items":["minecraft:raw_iron"]}]}],
            "result":{"kind":"fixed","item":"minecraft:iron_ingot","count":2},
            "cooking_ticks":200
        });
        let projected = FixedSmelting::from_recipe(&record, "minecraft:raw_iron")
            .unwrap()
            .project(CountRange { min: 2, max: 4 })
            .unwrap();
        assert_eq!(
            (projected.output_count.min, projected.output_count.max),
            (4, 8)
        );
        assert_eq!(
            (
                projected.single_furnace_ticks.min,
                projected.single_furnace_ticks.max
            ),
            (400, 800)
        );
        assert!(FixedSmelting::from_recipe(&record, "minecraft:raw_gold").is_none());
        record["ingredients"][0]["count"] = json!(2);
        assert!(FixedSmelting::from_recipe(&record, "minecraft:raw_iron").is_none());
        record["ingredients"][0]["count"] = json!(1);
        record["cooking_ticks"] = Value::Null;
        assert!(FixedSmelting::from_recipe(&record, "minecraft:raw_iron").is_none());
    }
}
