use std::num::NonZeroU32;

use anyhow::{Result, ensure};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Scope {
    pub edition: String,
    pub version: String,
    pub mod_environment: String,
    #[serde(default)]
    pub mods: Vec<String>,
    #[serde(default)]
    pub packs: Vec<String>,
}

impl Scope {
    pub fn supported(&self) -> bool {
        self.edition == "java"
            && self.mod_environment == "vanilla"
            && self.mods.is_empty()
            && self.packs.is_empty()
            && version_id(&self.version)
    }
}

// Identifiers are opaque. Versions are compared for equality, never lexicographically.
pub fn version_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 40
        && value.as_bytes()[0].is_ascii_digit()
        && value
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b".-_".contains(&c))
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Evidence {
    pub id: String,
    pub kind: String,
    pub locator: String,
    pub source_version: String,
    pub sha256: Option<String>,
    pub receipt: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Entity {
    pub id: String,
    pub registry: String,
    pub resource_id: String,
    pub names: Vec<String>,
    pub version: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mention_role: Option<MentionRole>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum MentionRole {
    Context,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum HarvestEnchantment {
    #[default]
    Unenchanted,
    SilkTouch,
    Fortune,
}

impl HarvestEnchantment {
    pub fn binding_key(self) -> &'static str {
        match self {
            Self::Unenchanted | Self::Fortune => "unenchanted_harvest",
            Self::SilkTouch => "silk_touch_harvest",
        }
    }
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum FortuneRule {
    Unchanged,
    OreDrops,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct HarvestYield {
    pub base_min: u32,
    pub base_max: u32,
    pub silk_touch_count: u32,
    pub fortune_rule: FortuneRule,
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
pub struct HarvestQuantity {
    pub min: u32,
    pub max: u32,
}

impl HarvestYield {
    pub fn quantity(
        &self,
        enchantment: HarvestEnchantment,
        fortune_level: Option<u8>,
    ) -> HarvestQuantity {
        match enchantment {
            HarvestEnchantment::SilkTouch => HarvestQuantity {
                min: self.silk_touch_count,
                max: self.silk_touch_count,
            },
            HarvestEnchantment::Unenchanted | HarvestEnchantment::Fortune => {
                let max_multiplier = match (enchantment, &self.fortune_rule) {
                    (HarvestEnchantment::Fortune, FortuneRule::OreDrops) => {
                        u32::from(fortune_level.unwrap_or_default()) + 1
                    }
                    _ => 1,
                };
                HarvestQuantity {
                    min: self.base_min,
                    max: self.base_max * max_multiplier,
                }
            }
        }
    }
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct PickaxeRequirement {
    pub block_id: String,
    pub min_tier: u8,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct HarvestOutput {
    pub block_id: String,
    pub item_id: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct FurnaceFuel {
    pub item_id: String,
    pub smelting_ticks: NonZeroU32,
    pub blasting_ticks: NonZeroU32,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Node {
    pub id: String,
    pub variant_id: String,
    pub version: String,
    pub revision: u32,
    pub kind: String,
    pub title: String,
    #[serde(default)]
    pub aliases: Vec<String>,
    pub summary: String,
    pub content: String,
    #[serde(default)]
    pub entity_refs: Vec<String>,
    pub source_refs: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unenchanted_harvest: Option<HarvestOutput>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub silk_touch_harvest: Option<HarvestOutput>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pickaxe_requirement: Option<PickaxeRequirement>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub harvest_yield: Option<HarvestYield>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub furnace_fuel: Option<FurnaceFuel>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Edge {
    pub id: String,
    pub version: String,
    pub revision: u32,
    pub source: String,
    pub target: String,
    pub kind: String,
    pub condition: String,
    pub source_refs: Vec<String>,
}

pub const RELATIONS: &[&str] = &[
    "IS_A",
    "PART_OF",
    "HAS_MECHANISM",
    "REQUIRES",
    "TRIGGERS",
    "AFFECTS",
    "PRODUCES",
    "UTILIZES",
    "CONFLICTS_WITH",
    "REFERENCES",
];

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Bundle {
    pub release_id: String,
    pub versions: Vec<String>,
    pub evidence: Vec<Evidence>,
    pub entities: Vec<Entity>,
    pub nodes: Vec<Node>,
    pub edges: Vec<Edge>,
}

#[derive(Clone, Copy, Debug, Default, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Direction {
    Forward,
    Reverse,
    #[default]
    Both,
}

#[derive(Clone, Copy, Debug, Default, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    Exact,
    #[default]
    Hybrid,
    Graph,
    Combined,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Budget {
    pub max_depth: usize,
    pub node_budget: usize,
    pub edge_budget: usize,
    pub beam_width: usize,
    pub seed_limit: usize,
    pub context_bytes: usize,
    pub timeout_ms: u64,
}

impl Default for Budget {
    fn default() -> Self {
        Self {
            max_depth: 2,
            node_budget: 32,
            edge_budget: 64,
            beam_width: 8,
            seed_limit: 4,
            context_bytes: 16_384,
            timeout_ms: 2_000,
        }
    }
}

impl Budget {
    pub fn validate(&self) -> Result<()> {
        ensure!(self.max_depth <= 5, "max_depth must be 0..=5");
        ensure!(
            (1..=128).contains(&self.node_budget),
            "node_budget must be 1..=128"
        );
        ensure!(self.edge_budget <= 512, "edge_budget must be 0..=512");
        ensure!(
            (1..=32).contains(&self.beam_width),
            "beam_width must be 1..=32"
        );
        ensure!(
            (1..=16).contains(&self.seed_limit),
            "seed_limit must be 1..=16"
        );
        ensure!(
            (128..=524_288).contains(&self.context_bytes),
            "context_bytes must be 128..=524288"
        );
        ensure!(
            (1..=15_000).contains(&self.timeout_ms),
            "timeout_ms must be 1..=15000"
        );
        Ok(())
    }
}

#[derive(Debug, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub enum Operation {
    Search {
        query: String,
        #[serde(default)]
        mode: Mode,
        #[serde(default)]
        seeds: Vec<String>,
        recipe_output: Option<String>,
        recipe_ingredient: Option<String>,
        recipe_station: Option<String>,
        recipe_from_harvest: Option<String>,
        harvest_tool: Option<String>,
        harvest_enchantment: Option<HarvestEnchantment>,
        fortune_level: Option<u8>,
        block_count: Option<u32>,
        fuel_item: Option<String>,
    },
    HarvestSmelting {
        query: String,
        block_count: Option<u32>,
        fuel_item: Option<String>,
    },
    CompareHarvestVersions {
        query: String,
        compare_version: String,
        block_count: Option<u32>,
        fuel_item: Option<String>,
    },
    ResolveEntity {
        name: String,
    },
    GetNode {
        id: String,
    },
    GetNeighbors {
        id: String,
    },
    GetSubgraph {
        seeds: Vec<String>,
    },
    FindPaths {
        source: String,
        target: String,
    },
    GetRecipe {
        id: String,
    },
    GetRecipeSource {
        id: String,
    },
    GetSource {
        id: String,
    },
    GetScope,
}

impl Operation {
    pub fn fuel_item(&self) -> Option<&str> {
        match self {
            Self::Search { fuel_item, .. }
            | Self::HarvestSmelting { fuel_item, .. }
            | Self::CompareHarvestVersions { fuel_item, .. } => fuel_item.as_deref(),
            _ => None,
        }
    }

    pub fn block_count(&self) -> Option<u32> {
        match self {
            Self::Search { block_count, .. }
            | Self::HarvestSmelting { block_count, .. }
            | Self::CompareHarvestVersions { block_count, .. } => *block_count,
            _ => None,
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct Request {
    pub scope: Scope,
    pub release_id: Option<String>,
    #[serde(default)]
    pub direction: Direction,
    #[serde(default)]
    pub relation_types: Vec<String>,
    #[serde(default)]
    pub budget: Budget,
    #[serde(flatten)]
    pub operation: Operation,
}
