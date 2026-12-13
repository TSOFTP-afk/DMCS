use std::collections::BTreeSet;

use anyhow::Result;
use serde::Serialize;

use crate::{
    model::{HarvestEnchantment, Mode, Operation},
    store::{Snapshot, normalize, registry_resource},
    subjects::{SearchSubjects, has_name_boundaries},
};

#[derive(Serialize)]
pub struct HarvestQuestionResolution {
    pub issues: Vec<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub input: Option<ResolvedHarvestQuestion>,
}

#[derive(Serialize)]
pub struct ResolvedHarvestQuestion {
    pub block_id: String,
    pub tool_id: String,
    pub output_id: String,
    pub station: &'static str,
    pub enchantment: HarvestEnchantment,
    pub assumed_unenchanted: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fortune_level: Option<u8>,
}

impl ResolvedHarvestQuestion {
    pub fn search(
        &self,
        snapshot: &Snapshot,
        block_count: Option<u32>,
        fuel_item: Option<String>,
    ) -> Result<Operation> {
        Ok(Operation::Search {
            query: self.block_id.clone(),
            mode: Mode::Combined,
            seeds: snapshot
                .harvest_question_seeds(&self.block_id, self.enchantment.binding_key())?,
            recipe_output: Some(self.output_id.clone()),
            recipe_ingredient: None,
            recipe_station: Some(self.station.to_owned()),
            recipe_from_harvest: Some(self.block_id.clone()),
            harvest_tool: Some(self.tool_id.clone()),
            harvest_enchantment: Some(self.enchantment),
            fortune_level: self.fortune_level,
            block_count,
            fuel_item,
        })
    }
}

const ORDINARY: &[&str] = &[
    "无附魔",
    "没附魔",
    "没有附魔",
    "不带附魔",
    "unenchanted",
    "without enchantment",
    "without enchantments",
    "no enchantment",
    "no enchantments",
];
const SILK: &[&str] = &["精准采集", "丝触", "silk touch"];
const FORTUNE: &[&str] = &["时运", "fortune"];
const CONVERSION: &[&str] = &[
    "炼成", "炼", "烧", "得到", "制成", "变成", "smelt", "smelting", "make", "get", "into",
    "obtain", "produce",
];

pub fn resolve(snapshot: &Snapshot, question: &str) -> Result<HarvestQuestionResolution> {
    let text = normalize(&question.split_whitespace().collect::<Vec<_>>().join(" "))
        .replace("silk-touch", "silk touch")
        .replace("silk_touch", "silk touch")
        .replace("fortune-", "fortune ")
        .replace("blast-furnace", "blast furnace");
    let mut issues = Vec::new();
    check_qualifiers(&text, snapshot.version, &mut issues);

    let subjects = SearchSubjects::from_query(snapshot, &text)?;
    let blocks = subjects
        .matched_entities
        .into_iter()
        .filter(|id| {
            registry_resource(id, "block").is_some_and(|resource| resource.ends_with("_ore"))
        })
        .collect();
    let block = choose(blocks, "missing_ore", "ambiguous_ore", &mut issues);

    let blast = spans(&text, "blast furnace");
    let mut stations = BTreeSet::new();
    if !blast.is_empty() || contains(&text, &["高炉"]) {
        stations.insert("blasting");
    }
    if contains(&text, &["熔炉"])
        || spans(&text, "furnace")
            .iter()
            .any(|(f1, f2)| !blast.iter().any(|(b1, b2)| b1 <= f1 && f2 <= b2))
    {
        stations.insert("smelting");
    }
    if contains(&text, &["smoker", "campfire", "烟熏炉", "营火"]) {
        issues.push("unsupported_station");
    }
    let station = choose(
        stations,
        "missing_station",
        "ambiguous_station",
        &mut issues,
    );

    let labels = snapshot.mentions(&text)?;
    let conversion = CONVERSION
        .iter()
        .flat_map(|name| spans(&text, name))
        .map(|(_, end)| end)
        .min();
    let mut tools = BTreeSet::new();
    let mut outputs = BTreeSet::new();
    for (name, id, current, _) in labels {
        if !current || name.is_empty() {
            continue;
        }
        let Some(item) = registry_resource(&id, "item") else {
            continue;
        };
        if item.starts_with("minecraft:") && item.ends_with("_pickaxe") {
            if !spans(&text, &name).is_empty() {
                tools.insert(id);
            }
        } else if (item.ends_with("_ingot") || item == "minecraft:diamond")
            && let Some(conversion) = conversion
        {
            let plural = format!("{name}s");
            if spans(&text, &name)
                .into_iter()
                .chain(spans(&text, &plural))
                .any(|(start, end)| {
                    start >= conversion
                        && !["矿", "镐", "块", " ore", " pickaxe", " block"]
                            .iter()
                            .any(|suffix| text[end..].starts_with(suffix))
                })
            {
                outputs.insert(id);
            }
        }
    }
    let tool = choose(tools, "missing_tool", "ambiguous_tool", &mut issues);
    let output = choose(outputs, "missing_output", "ambiguous_output", &mut issues);
    let (enchantment, level, assumed) = resolve_enchantment(&text, &mut issues);

    let input = match (block, tool, output, station) {
        (Some(block_id), Some(tool_id), Some(output_id), Some(station)) if issues.is_empty() => {
            Some(ResolvedHarvestQuestion {
                block_id,
                tool_id,
                output_id,
                station,
                enchantment,
                fortune_level: level,
                assumed_unenchanted: assumed,
            })
        }
        _ => None,
    };
    Ok(HarvestQuestionResolution { issues, input })
}

fn spans(text: &str, name: &str) -> Vec<(usize, usize)> {
    text.match_indices(name)
        .map(|(start, _)| (start, start + name.len()))
        .filter(|(start, end)| has_name_boundaries(text, *start, *end, name))
        .collect()
}

fn contains(text: &str, names: &[&str]) -> bool {
    names.iter().any(|name| !spans(text, name).is_empty())
}

fn choose<T: Ord>(
    options: BTreeSet<T>,
    missing: &'static str,
    ambiguous: &'static str,
    issues: &mut Vec<&'static str>,
) -> Option<T> {
    match options.len() {
        1 => options.into_iter().next(),
        0 => {
            issues.push(missing);
            None
        }
        _ => {
            issues.push(ambiguous);
            None
        }
    }
}

fn check_qualifiers(text: &str, version: &str, issues: &mut Vec<&'static str>) {
    // Mask supported forms before checking for a negated or unsupported condition.
    let residual = ORDINARY
        .iter()
        .fold(text.to_owned(), |text, name| text.replace(name, ""));
    if contains(
        &residual,
        &[
            "without",
            "don't",
            "don’t",
            "do not",
            "not using",
            "not with",
            "not a",
            "no",
            "cannot",
            "can't",
            "never",
            "not fortune",
            "except",
            "instead of",
            "不用",
            "不使用",
            "未使用",
            "没用",
            "没带",
            "不带",
            "不加",
            "别用",
            "不要用",
            "不带时运",
            "无时运",
            "没时运",
            "没有时运",
            "不带精准采集",
            "没有精准采集",
            "没带精准采集",
            "非精准采集",
            "not silk touch",
            "不是时运",
            "不是精准采集",
            "效率",
            "耐久",
            "修补",
            "消失诅咒",
            "efficiency",
            "unbreaking",
            "mending",
            "爆炸",
            "爆破",
            "tnt",
            "creeper",
            "创造模式",
            "creative",
            "基岩版",
            "bedrock",
        ],
    ) {
        issues.push("unsupported_qualifier");
    }
    if contains(
        text,
        &[
            "或", "还是", "分别", "对比", "or", "versus", "vs", "compare",
        ],
    ) {
        issues.push("alternative_conditions");
    }
    if text
        .split(|c: char| c != '.' && !c.is_ascii_digit())
        .any(|word| {
            let word = word.trim_end_matches('.');
            word.starts_with("1.")
                && word != version
                && word.split('.').skip(1).all(|part| !part.is_empty())
        })
    {
        issues.push("version_conflict");
    }
}

fn resolve_enchantment(
    text: &str,
    issues: &mut Vec<&'static str>,
) -> (HarvestEnchantment, Option<u8>, bool) {
    let ordinary = contains(text, ORDINARY);
    let silk = contains(text, SILK);
    let fortune = FORTUNE
        .iter()
        .flat_map(|name| spans(text, name))
        .collect::<Vec<_>>();
    if usize::from(ordinary) + usize::from(silk) + usize::from(!fortune.is_empty()) > 1 {
        issues.push("ambiguous_enchantment");
    }
    if !fortune.is_empty() {
        let mut levels = BTreeSet::new();
        let mut missing = false;
        for (_, end) in fortune {
            if let Some(level) = read_fortune_level(text[end..].trim_start()) {
                levels.insert(level);
            } else {
                missing = true;
            }
        }
        let level = choose(
            levels,
            "missing_or_invalid_fortune_level",
            "ambiguous_fortune_level",
            issues,
        );
        if missing && level.is_some() {
            issues.push("missing_or_invalid_fortune_level");
        }
        (HarvestEnchantment::Fortune, level, false)
    } else if silk {
        (HarvestEnchantment::SilkTouch, None, false)
    } else {
        if !ordinary
            && contains(
                text,
                &[
                    "附魔",
                    "enchant",
                    "enchanting",
                    "enchanted",
                    "enchantment",
                    "enchantments",
                ],
            )
        {
            issues.push("missing_enchantment_kind");
        }
        (HarvestEnchantment::Unenchanted, None, !ordinary)
    }
}

fn read_fortune_level(suffix: &str) -> Option<u8> {
    [
        ("iii", 3),
        ("ⅲ", 3),
        ("3", 3),
        ("三级", 3),
        ("三", 3),
        ("three", 3),
        ("ii", 2),
        ("ⅱ", 2),
        ("2", 2),
        ("二级", 2),
        ("二", 2),
        ("two", 2),
        ("i", 1),
        ("ⅰ", 1),
        ("1", 1),
        ("一级", 1),
        ("一", 1),
        ("one", 1),
    ]
    .into_iter()
    .find_map(|(tag, level)| {
        suffix
            .strip_prefix(tag)
            .filter(|tail| {
                !tail.starts_with(|c: char| c.is_ascii_alphanumeric() || ('ⅰ'..='ⅻ').contains(&c))
                    && !tail
                        .strip_prefix(['.', '-', '/'])
                        .is_some_and(|after| after.starts_with(|c: char| c.is_ascii_digit()))
            })
            .map(|_| level)
    })
}
