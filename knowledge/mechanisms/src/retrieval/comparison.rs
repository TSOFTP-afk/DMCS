use std::{collections::BTreeMap, time::Instant};

use anyhow::{Result, ensure};
use rusqlite::Connection;
use serde::Serialize;
use serde_json::Value;

use super::{Response, batch, execute_single};
use crate::{
    model::{Operation, Request},
    recipe::RecipeProvider,
    store::select_release,
};

#[derive(Serialize)]
pub(super) struct HarvestComparison {
    pub(super) by_version: [Response; 2],
    differences: HarvestDifferences,
}

#[derive(Serialize)]
struct HarvestDifferences {
    item: Difference,
    quantity: Difference,
    tool_requirement: Difference,
    recipes: Difference,
}

#[derive(Serialize)]
#[serde(rename_all = "snake_case")]
enum Difference {
    Unchanged,
    Changed,
    Unavailable,
}

pub(super) fn compare(
    conn: &mut Connection,
    request: &Request,
    provider: Option<&RecipeProvider>,
    query: &str,
    other_version: &str,
    deadline: Instant,
) -> Result<Response> {
    ensure!(
        request.scope.version != other_version,
        "compare_version must differ from scope.version"
    );
    let mut result = Response::new(request);
    let Some(release) = select_release(conn, request.release_id.as_deref())? else {
        result.outcome = "release_not_found";
        return result.finish();
    };
    result.release_id = Some(release.clone());

    let block_count = request.operation.block_count();
    let fuel_item = request.operation.fuel_item();
    let mut run = |version: &str| {
        let mut scope = request.scope.clone();
        scope.version = version.to_owned();
        let side = Request {
            scope,
            release_id: Some(release.clone()),
            direction: request.direction,
            relation_types: request.relation_types.clone(),
            budget: request.budget.clone(),
            operation: Operation::HarvestSmelting {
                query: query.to_owned(),
                block_count,
                fuel_item: fuel_item.map(str::to_owned),
            },
        };
        execute_single(conn, &side, provider, deadline)
    };
    let left = run(&request.scope.version)?;
    let right = run(other_version)?;

    let left_recipes = recipe_signatures(&left);
    let right_recipes = recipe_signatures(&right);
    let resolved = [
        (&left, left_recipes.is_some()),
        (&right, right_recipes.is_some()),
    ]
    .into_iter()
    .all(|(side, recipes_known)| {
        side.harvest_tool_check
            .as_ref()
            .is_some_and(|tool| !tool.eligible)
            || (side.recipe_harvest.is_some()
                && recipes_known
                && (block_count.is_none() || batch::complete(side, fuel_item.is_some())))
    });
    result.outcome = if resolved {
        "compared"
    } else {
        "comparison_incomplete"
    };
    if !resolved {
        result.reason_codes.insert("comparison_incomplete");
    }
    if !resolved || [&left, &right].into_iter().any(|side| side.status != "ok") {
        result.status = "partial";
    }

    let differences = HarvestDifferences {
        item: changed(
            left.recipe_harvest
                .as_ref()
                .map(|r| r.binding.item_id.as_str()),
            right
                .recipe_harvest
                .as_ref()
                .map(|r| r.binding.item_id.as_str()),
        ),
        quantity: changed(
            left.recipe_harvest.as_ref().and_then(|r| r.quantity),
            right.recipe_harvest.as_ref().and_then(|r| r.quantity),
        ),
        tool_requirement: changed(tool_signature(&left), tool_signature(&right)),
        recipes: changed(left_recipes, right_recipes),
    };
    result.comparison = Some(Box::new(HarvestComparison {
        by_version: [left, right],
        differences,
    }));
    result.finish()
}

fn changed<T: PartialEq>(left: Option<T>, right: Option<T>) -> Difference {
    match (left, right) {
        (Some(a), Some(b)) if a == b => Difference::Unchanged,
        (Some(_), Some(_)) => Difference::Changed,
        _ => Difference::Unavailable,
    }
}

fn tool_signature(side: &Response) -> Option<(u8, bool)> {
    side.harvest_tool_check
        .as_ref()
        .map(|tool| (tool.min_tier, tool.eligible))
}

struct RecipeSignature<'a> {
    record: &'a Value,
}

impl PartialEq for RecipeSignature<'_> {
    fn eq(&self, other: &Self) -> bool {
        // Exclude provider provenance and effective scope, which naturally differ
        // across versions even when the recipe is the same.
        ["station", "definition", "ingredients", "result"]
            .into_iter()
            .all(|field| self.record[field] == other.record[field])
    }
}

fn recipe_signatures(side: &Response) -> Option<BTreeMap<&str, RecipeSignature<'_>>> {
    let count = side.recipe_match_count?;
    if count != side.context.recipes.len() {
        return None;
    }
    side.context
        .recipes
        .iter()
        .map(|entry| {
            let record = &entry["record"];
            Some((record["id"].as_str()?, RecipeSignature { record }))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store;
    use serde_json::json;
    use std::{path::Path, time::Duration};

    #[test]
    fn expired_comparison_keeps_both_pinned_scope_receipts() {
        let mut conn = store::open(Path::new(":memory:"), true).unwrap();
        store::import(
            &mut conn,
            include_bytes!("../../fixtures/hopper-release.json"),
        )
        .unwrap();
        let request: Request = serde_json::from_value(json!({
            "op":"compare_harvest_versions",
            "query":"普通铁矿挖完怎么炼铁锭？",
            "scope":{"edition":"java","mod_environment":"vanilla","version":"1.20.1"},
            "compare_version":"1.16.5"
        }))
        .unwrap();
        let result = compare(
            &mut conn,
            &request,
            None,
            "普通铁矿挖完怎么炼铁锭？",
            "1.16.5",
            Instant::now() - Duration::from_secs(1),
        )
        .unwrap();
        assert_eq!(result.outcome, "comparison_incomplete");
        assert_eq!(result.status, "partial");
        let versions = result.comparison.unwrap().by_version;
        for (side, version) in versions.iter().zip(["1.20.1", "1.16.5"]) {
            assert_eq!(side.release_id.as_deref(), Some("hopper-demo-1"));
            assert_eq!(side.scope["version"], version);
            assert_eq!(side.outcome, "indeterminate");
            assert!(side.reason_codes.contains("timeout"));
        }
    }

    #[test]
    fn a_trimmed_recipe_set_cannot_be_compared_as_exact() {
        let request: Request = serde_json::from_value(json!({
            "op":"harvest_smelting","query":"铁矿",
            "scope":{"edition":"java","mod_environment":"vanilla","version":"1.20.1"}
        }))
        .unwrap();
        let mut side = Response::new(&request);
        side.recipe_match_count = Some(2);
        side.context
            .recipes
            .push(json!({"record":{"id":"minecraft:first"}}));
        assert!(recipe_signatures(&side).is_none());
        side.recipe_match_count = Some(1);
        assert_eq!(recipe_signatures(&side).unwrap().len(), 1);
    }
}
