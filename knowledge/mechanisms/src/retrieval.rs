mod batch;
mod comparison;

use std::{
    cmp::Reverse,
    collections::{BTreeMap, BTreeSet, HashSet},
    time::Instant,
};

use anyhow::{Context as _, Result, ensure};
use serde::Serialize;
use serde_json::{Value, json};

use crate::{
    harvest_question::{self, HarvestQuestionResolution},
    model::version_id,
    model::{
        Budget, HarvestEnchantment, HarvestOutput, HarvestQuantity, HarvestYield, Mode, Node,
        Operation, PickaxeRequirement, RELATIONS, Request,
    },
    recipe::{RecipeFilters, RecipeProvider, STATIONS},
    store::{Snapshot, registry_resource, select_release},
    subjects::{SearchSubjects, SubjectState},
};

#[derive(Clone, Debug, Serialize)]
struct Step {
    id: String,
    reversed: bool,
}

#[derive(Clone, Debug, Serialize)]
struct Path {
    nodes: Vec<String>,
    steps: Vec<Step>,
}

#[derive(Debug, Default, Clone, Serialize)]
struct EvidenceContext {
    knowledge: BTreeMap<String, Value>,
    relations: BTreeMap<String, Value>,
    paths: Vec<Path>,
    sources: BTreeMap<String, Value>,
    recipes: Vec<Value>,
    entities: Vec<Value>,
}

impl EvidenceContext {
    fn fits(&self, budget: &Budget) -> Result<bool> {
        Ok(serde_json::to_vec(self)?.len() <= budget.context_bytes)
    }

    fn add_node(&mut self, snapshot: &Snapshot, node: &Node) -> Result<()> {
        if !self.knowledge.contains_key(&node.id) {
            self.knowledge.insert(
                node.id.clone(),
                json!({
                    "record": node,
                    "scope_match": "exact",
                    "scope_ref": format!("scope.java.vanilla.{}", snapshot.version),
                }),
            );
            self.add_sources(snapshot, &node.source_refs)?;
        }
        Ok(())
    }

    fn add_sources(&mut self, snapshot: &Snapshot, refs: &[String]) -> Result<()> {
        for id in refs {
            if !self.sources.contains_key(id) {
                self.sources.insert(
                    id.clone(),
                    serde_json::to_value(snapshot.required_source(id)?)?,
                );
            }
        }
        Ok(())
    }
}

#[derive(Default, Serialize)]
struct Usage {
    nodes_read: usize,
    edges_examined: usize,
    context_bytes: usize,
}

#[derive(Serialize)]
pub struct Response {
    release_id: Option<String>,
    scope: Value,
    status: &'static str,
    outcome: &'static str,
    reason_codes: BTreeSet<&'static str>,
    providers: BTreeMap<&'static str, &'static str>,
    usage: Usage,
    coverage: &'static str,
    context: EvidenceContext,
    scope_available: Option<bool>,
    #[serde(skip_serializing_if = "SearchSubjects::is_empty")]
    subjects: SearchSubjects,
    retrieval_channels: Vec<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    recipe_harvest: Option<RecipeHarvest>,
    #[serde(skip_serializing_if = "Option::is_none")]
    harvest_batch: Option<batch::HarvestBatch>,
    #[serde(skip_serializing_if = "Option::is_none")]
    harvest_tool_check: Option<HarvestToolCheck>,
    #[serde(skip_serializing_if = "Option::is_none")]
    harvest_question: Option<HarvestQuestionResolution>,
    #[serde(skip_serializing_if = "Option::is_none")]
    recipe_match_count: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    comparison: Option<Box<comparison::HarvestComparison>>,
}

impl Response {
    fn new(request: &Request) -> Self {
        Self {
            release_id: None,
            scope: json!(request.scope),
            status: "ok",
            outcome: "no_match",
            reason_codes: BTreeSet::new(),
            providers: BTreeMap::new(),
            usage: Usage::default(),
            coverage: "not_guaranteed",
            context: EvidenceContext::default(),
            scope_available: None,
            subjects: SearchSubjects::default(),
            retrieval_channels: Vec::new(),
            recipe_harvest: None,
            harvest_batch: None,
            harvest_tool_check: None,
            harvest_question: None,
            recipe_match_count: None,
            comparison: None,
        }
    }

    fn stop_harvest_lookup(&mut self, reason: &'static str) {
        self.providers.insert("recipe", "not_queried");
        self.reason_codes.insert(reason);
    }

    fn record_subject_delivery(&mut self) {
        for group in &mut self.subjects.groups {
            if group.state == SubjectState::NotIndexed {
                continue;
            }
            for (id, node) in &self.context.knowledge {
                if node["record"]["entity_refs"]
                    .as_array()
                    .is_some_and(|refs| {
                        refs.iter()
                            .any(|id| id.as_str().is_some_and(|id| group.entity_ids.contains(id)))
                    })
                {
                    group.delivered_node_ids.push(id.clone());
                }
            }
            if !group.delivered_node_ids.is_empty() {
                group.state = SubjectState::Delivered;
            }
        }
        if self.subjects.groups.len() > 1
            && self
                .subjects
                .groups
                .iter()
                .any(|group| group.state == SubjectState::NotDelivered)
        {
            self.reason_codes.insert("entity_context_missing");
        }
    }

    fn finish(mut self) -> Result<Self> {
        self.record_subject_delivery();
        if let Some(comparison) = &self.comparison {
            for side in &comparison.by_version {
                self.usage.nodes_read += side.usage.nodes_read;
                self.usage.edges_examined += side.usage.edges_examined;
                self.usage.context_bytes += side.usage.context_bytes;
            }
        } else {
            self.usage.context_bytes = serde_json::to_vec(&self.context)?.len();
        }
        if self.status == "ok"
            && self.reason_codes.iter().any(|reason| {
                matches!(
                    *reason,
                    "timeout"
                        | "node_budget"
                        | "edge_budget"
                        | "context_budget"
                        | "depth_limit"
                        | "beam_limit"
                        | "provider_failed"
                        | "provider_not_configured"
                        | "candidate_limit"
                        | "entity_context_missing"
                        | "knowledge_scope_not_indexed"
                        | "recipe_scope_not_indexed"
                        | "recipe_harvest_evidence_missing"
                        | "recipe_harvest_ambiguous"
                        | "recipe_harvest_tool_unsupported"
                        | "recipe_harvest_gate_missing"
                        | "recipe_harvest_gate_ambiguous"
                        | "recipe_harvest_yield_missing"
                        | "recipe_harvest_yield_ambiguous"
                        | "harvest_batch_yield_missing"
                        | "harvest_batch_overflow"
                        | "harvest_batch_recipe_unsupported"
                        | "furnace_fuel_evidence_missing"
                )
            })
        {
            self.status = "partial";
        }
        if self.outcome == "hits" && !self.subjects.uncovered_entities.is_empty() {
            self.status = "partial";
        }
        if self.status != "ok" && self.outcome == "no_match" {
            self.outcome = "indeterminate";
        }
        Ok(self)
    }
}

pub fn execute(
    conn: &mut rusqlite::Connection,
    request: &Request,
    provider: Option<&RecipeProvider>,
) -> Result<Response> {
    request.budget.validate()?;
    ensure!(
        request
            .relation_types
            .iter()
            .all(|kind| RELATIONS.contains(&kind.as_str())),
        "unknown relation type"
    );
    validate_input(&request.operation)?;
    if !request.scope.supported() {
        let mut response = Response::new(request);
        response.outcome = "unsupported_scope";
        return response.finish();
    }
    let deadline = Instant::now() + std::time::Duration::from_millis(request.budget.timeout_ms);
    if let Operation::CompareHarvestVersions {
        query,
        compare_version,
        ..
    } = &request.operation
    {
        return comparison::compare(conn, request, provider, query, compare_version, deadline);
    }
    execute_single(conn, request, provider, deadline)
}

fn execute_single(
    conn: &mut rusqlite::Connection,
    request: &Request,
    provider: Option<&RecipeProvider>,
    deadline: Instant,
) -> Result<Response> {
    let mut response = Response::new(request);
    if Instant::now() >= deadline {
        response.release_id = request.release_id.clone();
        response.reason_codes.insert("timeout");
        response.providers.insert("knowledge", "timeout");
        return response.finish();
    }

    let progress_deadline = deadline;
    conn.progress_handler(1_000, Some(move || Instant::now() >= progress_deadline))?;
    let result = execute_snapshot(conn, request, provider, &mut response, deadline);
    if let Some(block_count) = request.operation.block_count() {
        batch::calculate(&mut response, block_count);
    }
    let result = result.and_then(|()| {
        if let Some(fuel_item) = request.operation.fuel_item() {
            batch::add_fuel(conn, request, &mut response, fuel_item, deadline)?;
        }
        Ok(())
    });
    conn.progress_handler(0, None::<fn() -> bool>)?;
    if let Err(error) = result {
        if error.downcast_ref::<rusqlite::Error>().is_some_and(|err| matches!(
            err, rusqlite::Error::SqliteFailure(code, _) if code.code == rusqlite::ErrorCode::OperationInterrupted
        )) {
            response.reason_codes.insert("timeout");
            response.providers.insert("knowledge", "timeout");
        } else {
            return Err(error);
        }
    }
    response.finish()
}

fn validate_input(operation: &Operation) -> Result<()> {
    ensure!(
        operation.block_count().is_none_or(|count| count > 0),
        "block_count must be positive"
    );
    let text = |value: &str| -> Result<()> {
        ensure!(
            !value.trim().is_empty() && value.len() <= 2_048,
            "empty or oversized query field"
        );
        Ok(())
    };
    if let Some(fuel_item) = operation.fuel_item() {
        text(fuel_item)?;
        ensure!(
            operation.block_count().is_some(),
            "fuel_item requires block_count"
        );
        ensure!(
            registry_resource(fuel_item, "item").is_some(),
            "fuel_item must be a qualified item identity"
        );
    }
    let seeds = |ids: &[String]| -> Result<()> {
        ensure!(ids.len() <= 16, "at most 16 explicit seeds");
        ids.iter().try_for_each(|id| text(id))
    };
    match operation {
        Operation::Search {
            query,
            mode,
            seeds: ids,
            recipe_output,
            recipe_ingredient,
            recipe_station,
            recipe_from_harvest,
            harvest_tool,
            harvest_enchantment,
            fortune_level,
            block_count,
            ..
        } => {
            ensure!(
                block_count.is_none() || recipe_from_harvest.is_some(),
                "block_count requires recipe_from_harvest in search"
            );
            text(query)?;
            seeds(ids)?;
            if recipe_output.is_some()
                || recipe_ingredient.is_some()
                || recipe_station.is_some()
                || recipe_from_harvest.is_some()
            {
                ensure!(
                    matches!(mode, Mode::Combined),
                    "recipe filters require combined mode"
                );
                ensure!(
                    recipe_output.is_some()
                        || recipe_ingredient.is_some()
                        || recipe_from_harvest.is_some(),
                    "recipe_station requires an item or harvest filter"
                );
                ensure!(
                    recipe_ingredient.is_none() || recipe_from_harvest.is_none(),
                    "recipe_ingredient and recipe_from_harvest are mutually exclusive"
                );
            }
            for id in recipe_output.iter().chain(recipe_ingredient) {
                text(id)?;
                ensure!(
                    registry_resource(id, "item").is_some(),
                    "recipe item filter must be a qualified item identity"
                );
            }
            if let Some(block) = recipe_from_harvest {
                text(block)?;
                ensure!(
                    registry_resource(block, "block").is_some(),
                    "recipe_from_harvest must be a qualified block identity"
                );
            }
            ensure!(
                recipe_from_harvest.is_some()
                    || (harvest_tool.is_none() && harvest_enchantment.is_none()),
                "harvest_tool and harvest_enchantment require recipe_from_harvest"
            );
            if *harvest_enchantment == Some(HarvestEnchantment::Fortune) {
                ensure!(
                    fortune_level.is_some_and(|level| (1..=3).contains(&level)),
                    "Fortune requires a fortune_level in 1..=3"
                );
            } else {
                ensure!(
                    fortune_level.is_none(),
                    "fortune_level requires the fortune enchantment"
                );
            }
            if let Some(tool) = harvest_tool {
                text(tool)?;
                ensure!(
                    registry_resource(tool, "item").is_some(),
                    "harvest_tool must be a qualified item identity"
                );
            }
            if let Some(station) = recipe_station {
                ensure!(
                    STATIONS.contains(&station.as_str()),
                    "unknown recipe station"
                );
            }
            Ok(())
        }

        Operation::GetSubgraph { seeds: ids } => {
            ensure!(!ids.is_empty(), "get_subgraph requires seeds");
            seeds(ids)
        }
        Operation::FindPaths { source, target } => {
            text(source)?;
            text(target)
        }
        Operation::ResolveEntity { name } => text(name),
        Operation::HarvestSmelting { query, .. } => text(query),
        Operation::CompareHarvestVersions {
            query,
            compare_version,
            ..
        } => {
            text(query)?;
            ensure!(version_id(compare_version), "invalid compare_version");
            Ok(())
        }
        Operation::GetNode { id }
        | Operation::GetNeighbors { id }
        | Operation::GetRecipe { id }
        | Operation::GetRecipeSource { id }
        | Operation::GetSource { id } => text(id),
        Operation::GetScope => Ok(()),
    }
}

fn execute_snapshot(
    conn: &mut rusqlite::Connection,
    request: &Request,
    provider: Option<&RecipeProvider>,
    response: &mut Response,
    deadline: Instant,
) -> Result<()> {
    let tx = conn.transaction()?;
    let Some(release) = select_release(&tx, request.release_id.as_deref())? else {
        response.outcome = "release_not_found";
        return Ok(());
    };
    response.release_id = Some(release.clone());
    let snapshot = Snapshot {
        conn: &tx,
        release: &release,
        version: &request.scope.version,
    };
    let scope_exists = snapshot.scope_exists()?;
    response.scope_available = Some(scope_exists);
    response.providers.insert(
        "knowledge",
        if scope_exists {
            "ok"
        } else {
            "scope_not_indexed"
        },
    );
    let budget = &request.budget;
    let mut recipe_job = None;
    if !scope_exists
        && !matches!(
            &request.operation,
            Operation::GetSource { .. }
                | Operation::GetRecipe { .. }
                | Operation::GetRecipeSource { .. }
                | Operation::Search {
                    mode: Mode::Combined,
                    ..
                }
        )
    {
        response.outcome = "scope_not_indexed";
        return Ok(());
    }

    let resolved = if let Operation::HarvestSmelting {
        query,
        block_count,
        fuel_item,
    } = &request.operation
    {
        let resolution = harvest_question::resolve(&snapshot, query)?;
        let Some(input) = &resolution.input else {
            response.harvest_question = Some(resolution);
            response.outcome = "needs_clarification";
            response.providers.insert("recipe", "not_queried");
            return Ok(());
        };
        let search = input.search(&snapshot, *block_count, fuel_item.clone())?;
        response.harvest_question = Some(resolution);
        Some(search)
    } else {
        None
    };

    match resolved.as_ref().unwrap_or(&request.operation) {
        Operation::HarvestSmelting { .. } => {
            unreachable!("harvest questions resolve before dispatch")
        }
        Operation::CompareHarvestVersions { .. } => {
            unreachable!("version comparisons dispatch before single-scope execution")
        }
        Operation::GetScope => response.outcome = "hits",
        Operation::GetSource { id } => {
            if snapshot.source(id)?.is_some() {
                let mut context = EvidenceContext::default();
                context.add_sources(&snapshot, std::slice::from_ref(id))?;
                accept_context(response, context, budget)?;
            }
        }
        Operation::ResolveEntity { name } => {
            let entities = snapshot.entities(name, budget.node_budget + 1)?;
            let ambiguous = entities.len() > 1;
            if entities.len() > budget.node_budget {
                response.reason_codes.insert("candidate_limit");
            }
            let mut context = EvidenceContext::default();
            for entity in entities.into_iter().take(budget.node_budget) {
                context.entities.push(json!({
                    "record": entity,
                    "scope_match": "exact",
                }));
                if !context.fits(budget)? {
                    context.entities.pop();
                    response.reason_codes.insert("context_budget");
                    break;
                }
            }
            if !context.entities.is_empty() {
                accept_context(response, context, budget)?;
            }
            if ambiguous {
                response.outcome = "ambiguous";
            }
        }
        Operation::GetNode { id } => navigate(
            &snapshot,
            request,
            response,
            vec![id.clone()],
            None,
            0,
            deadline,
        )?,
        Operation::GetNeighbors { id } => navigate(
            &snapshot,
            request,
            response,
            vec![id.clone()],
            None,
            budget.max_depth.min(1),
            deadline,
        )?,
        Operation::GetSubgraph { seeds } => navigate(
            &snapshot,
            request,
            response,
            seeds.clone(),
            None,
            budget.max_depth,
            deadline,
        )?,
        Operation::FindPaths { source, target } => navigate(
            &snapshot,
            request,
            response,
            vec![source.clone()],
            Some(target),
            budget.max_depth,
            deadline,
        )?,
        Operation::GetRecipe { id } => recipe_job = Some(RecipeJob::Get(id)),
        Operation::GetRecipeSource { id } => recipe_job = Some(RecipeJob::Source(id)),
        Operation::Search {
            query,
            mode,
            seeds,
            recipe_output,
            recipe_ingredient,
            recipe_station,
            recipe_from_harvest,
            harvest_tool,
            harvest_enchantment,
            fortune_level,
            ..
        } => {
            if scope_exists {
                let limit = budget.seed_limit;
                let ids = search_seeds(&snapshot, response, query, *mode, seeds, limit)?;
                if ids.len() > limit {
                    response.reason_codes.insert("candidate_limit");
                }
                let depth = if matches!(mode, Mode::Graph | Mode::Combined) {
                    budget.max_depth
                } else {
                    0
                };
                navigate(
                    &snapshot,
                    request,
                    response,
                    ids.into_iter().take(limit).collect(),
                    None,
                    depth,
                    deadline,
                )?;
            } else {
                response.reason_codes.insert("knowledge_scope_not_indexed");
                response.outcome = "scope_not_indexed";
            }
            let mut ingredient = recipe_ingredient
                .as_deref()
                .and_then(|id| registry_resource(id, "item"))
                .map(str::to_owned);
            if let Some(block) = recipe_from_harvest {
                let eligible = match harvest_tool {
                    Some(tool) => check_harvest_tool(&snapshot, response, block, tool)?,
                    None => true,
                };
                if eligible {
                    ingredient = harvest_material(
                        response,
                        block,
                        harvest_enchantment.unwrap_or_default(),
                        *fortune_level,
                    )?;
                }
            }
            if (recipe_from_harvest.is_none() || ingredient.is_some())
                && (recipe_output.is_some() || ingredient.is_some())
            {
                recipe_job = Some(RecipeJob::Find(RecipeFilters {
                    output: recipe_output
                        .as_deref()
                        .and_then(|id| registry_resource(id, "item"))
                        .map(str::to_owned),
                    ingredient,
                    station: recipe_station.clone(),
                }));
            }
        }
    }
    tx.commit()?;
    if let Some(job) = recipe_job {
        add_recipes(response, request, provider, job, deadline)?;
    }
    Ok(())
}

fn accept_context(
    response: &mut Response,
    candidate: EvidenceContext,
    budget: &Budget,
) -> Result<()> {
    if candidate.fits(budget)? {
        response.context = candidate;
        response.outcome = "hits";
    } else {
        response.reason_codes.insert("context_budget");
    }
    Ok(())
}

fn search_seeds(
    snapshot: &Snapshot,
    response: &mut Response,
    query: &str,
    mode: Mode,
    explicit: &[String],
    limit: usize,
) -> Result<Vec<String>> {
    if !explicit.is_empty() {
        response.retrieval_channels.push("explicit_seeds");
        return Ok(explicit.to_vec());
    }

    response.retrieval_channels.push("exact_id_or_name");
    if let Some(id) = snapshot.exact_id(query)? {
        return Ok(vec![id]);
    }
    response.subjects = SearchSubjects::from_query(snapshot, query)?;
    if response.subjects.is_empty() {
        return rank_seeds(snapshot, response, query, mode, limit + 1, None);
    }
    if !response.subjects.uncovered_entities.is_empty() {
        response.reason_codes.insert("entity_not_covered");
    }
    response.retrieval_channels.push("entity_subject_scope");

    let groups = response
        .subjects
        .groups
        .iter()
        .filter(|group| group.state != SubjectState::NotIndexed)
        .map(|group| serde_json::to_string(&group.entity_ids))
        .collect::<serde_json::Result<Vec<_>>>()?;
    let group_limit = limit * 2;
    if groups.len() > group_limit {
        response.reason_codes.insert("candidate_limit");
    }
    let mut ranks = Vec::new();
    for entities in groups.iter().take(group_limit) {
        ranks.push(rank_seeds(
            snapshot,
            response,
            query,
            mode,
            limit + 1,
            Some(entities),
        )?);
    }
    Ok(interleave_subjects(&ranks, limit + 1))
}

fn rank_seeds(
    snapshot: &Snapshot,
    response: &mut Response,
    query: &str,
    mode: Mode,
    limit: usize,
    entities: Option<&str>,
) -> Result<Vec<String>> {
    let exact = snapshot.exact_names(query, limit, entities)?;
    if matches!(mode, Mode::Exact) {
        return Ok(exact);
    }
    let lexical = snapshot.lexical(query, limit, entities)?;
    if !response.retrieval_channels.contains(&"fts5_bm25") {
        response.retrieval_channels.push("fts5_bm25");
    }
    Ok(fuse(&exact, &lexical))
}

fn interleave_subjects(ranks: &[Vec<String>], limit: usize) -> Vec<String> {
    let mut selected = Vec::new();
    let mut seen = HashSet::new();
    // Preserve a first turn for each subject. A shared candidate already picked
    // for an earlier subject can satisfy this turn without spending another seed.
    for candidates in ranks {
        if selected.len() == limit {
            return selected;
        }
        if !candidates.iter().any(|id| seen.contains(id.as_str()))
            && let Some(id) = candidates.first()
        {
            selected.push(id.clone());
            seen.insert(id.as_str());
        }
    }
    // The remaining capacity is shared in rank order with duplicates skipped.
    let mut ranks = ranks.iter().map(|rank| rank.iter()).collect::<Vec<_>>();
    while selected.len() < limit {
        let before = selected.len();
        for rank in &mut ranks {
            if let Some(id) = rank.find(|id| seen.insert(id.as_str())) {
                selected.push(id.clone());
                if selected.len() == limit {
                    break;
                }
            }
        }
        if before == selected.len() {
            break;
        }
    }
    selected
}

fn fuse(exact: &[String], lexical: &[String]) -> Vec<String> {
    let mut scores = BTreeMap::<&str, (bool, f64)>::new();
    for (exact_channel, channel) in [(true, exact), (false, lexical)] {
        for (index, id) in channel.iter().enumerate() {
            let score = scores.entry(id).or_default();
            score.0 |= exact_channel;
            score.1 += 1.0 / (61 + index) as f64;
        }
    }
    let mut scores = scores.into_iter().collect::<Vec<_>>();
    scores.sort_by(|a, b| {
        b.1.0
            .cmp(&a.1.0)
            .then_with(|| b.1.1.total_cmp(&a.1.1))
            .then_with(|| a.0.cmp(b.0))
    });
    scores.into_iter().map(|(id, _)| id.to_owned()).collect()
}

#[derive(Default)]
struct Traversal {
    nodes: BTreeMap<String, Node>,
    relations: BTreeMap<String, crate::model::Edge>,
    paths: Vec<Path>,
}

impl Traversal {
    fn new_source_count(&self, path: &Path, context: &EvidenceContext) -> usize {
        path.nodes
            .iter()
            .flat_map(|id| &self.nodes[id].source_refs)
            .chain(
                path.steps
                    .iter()
                    .flat_map(|step| &self.relations[&step.id].source_refs),
            )
            .filter(|source| !context.sources.contains_key(*source))
            .collect::<HashSet<_>>()
            .len()
    }

    fn context_with_path(
        &self,
        snapshot: &Snapshot,
        context: &EvidenceContext,
        path: &Path,
    ) -> Result<EvidenceContext> {
        let mut candidate = context.clone();
        for id in &path.nodes {
            candidate.add_node(snapshot, &self.nodes[id])?;
        }
        for step in &path.steps {
            if !candidate.relations.contains_key(&step.id) {
                let edge = &self.relations[&step.id];
                candidate.relations.insert(
                    step.id.clone(),
                    json!({
                        "record": edge,
                        "source_variant_id": self.nodes[&edge.source].variant_id,
                        "target_variant_id": self.nodes[&edge.target].variant_id,
                        "source_revision": self.nodes[&edge.source].revision,
                        "target_revision": self.nodes[&edge.target].revision,
                        "scope_ref": format!("scope.java.vanilla.{}", snapshot.version),
                        "scope_match": "exact",
                    }),
                );
                candidate.add_sources(snapshot, &edge.source_refs)?;
            }
        }
        candidate.paths.push(path.clone());
        Ok(candidate)
    }
}

fn navigate(
    snapshot: &Snapshot,
    request: &Request,
    response: &mut Response,
    seeds: Vec<String>,
    target: Option<&String>,
    depth: usize,
    deadline: Instant,
) -> Result<()> {
    let budget = &request.budget;
    let mut graph = Traversal::default();
    let mut frontier = Vec::new();
    let mut unique_seeds = HashSet::new();
    for seed in seeds {
        if !unique_seeds.insert(seed.clone()) {
            continue;
        }
        if Instant::now() >= deadline {
            response.reason_codes.insert("timeout");
            break;
        }
        if graph.nodes.len() >= budget.node_budget {
            response.reason_codes.insert("node_budget");
            break;
        }
        if let Some(node) = snapshot.node(&seed)? {
            graph.nodes.insert(seed.clone(), node);
            frontier.push(Path {
                nodes: vec![seed],
                steps: Vec::new(),
            });
        }
    }

    let mut stopped_at_depth = false;
    for hop in 0..=depth {
        if frontier.is_empty() {
            break;
        }
        let mut next = Vec::new();
        for path in frontier {
            let id = path.nodes.last().context("empty search path")?;
            let matches_target = target == Some(id);
            if target.is_none() || matches_target {
                graph.paths.push(path.clone());
            }
            if matches_target {
                continue;
            }
            if hop == depth {
                stopped_at_depth = true;
                continue;
            }
            if Instant::now() >= deadline {
                response.reason_codes.insert("timeout");
                continue;
            }

            let remaining = budget.edge_budget - response.usage.edges_examined;
            let scan = snapshot.adjacent(
                id,
                request.direction,
                &request.relation_types,
                remaining + 1,
            )?;
            if scan.len() > remaining {
                response.reason_codes.insert("edge_budget");
            }
            for (edge, reversed) in scan.into_iter().take(remaining) {
                response.usage.edges_examined += 1;
                let neighbor = if reversed { &edge.source } else { &edge.target };
                if path.nodes.contains(neighbor) {
                    continue;
                }
                if !graph.nodes.contains_key(neighbor) {
                    if graph.nodes.len() >= budget.node_budget {
                        response.reason_codes.insert("node_budget");
                        continue;
                    }
                    let node = snapshot
                        .node(neighbor)?
                        .context("published edge endpoint missing")?;
                    graph.nodes.insert(neighbor.clone(), node);
                }
                let mut extended = path.clone();
                extended.nodes.push(neighbor.clone());
                extended.steps.push(Step {
                    id: edge.id.clone(),
                    reversed,
                });
                graph.relations.insert(edge.id.clone(), edge);
                next.push(extended);
            }
        }
        // A state displaced by the beam still contributes evidence at its current depth.
        // The beam bounds which states may trigger further reads.
        if hop + 1 < depth && next.len() > budget.beam_width {
            response.reason_codes.insert("beam_limit");
            for path in next.drain(budget.beam_width..) {
                if target.is_none() || path.nodes.last() == target {
                    graph.paths.push(path);
                }
            }
        }
        frontier = next;
    }

    response.usage.nodes_read = graph.nodes.len();
    if graph.paths.is_empty() && target.is_some() && stopped_at_depth {
        response.reason_codes.insert("depth_limit");
    }
    let multi_subject = response
        .subjects
        .groups
        .iter()
        .filter(|group| group.state != SubjectState::NotIndexed)
        .nth(1)
        .is_some();

    graph.paths.sort_by_key(|path| path.steps.len());
    'pack: for layer in graph.paths.chunk_by(|a, b| a.steps.len() == b.steps.len()) {
        let mut paths = layer.iter().collect::<Vec<_>>();
        if multi_subject && !layer[0].steps.is_empty() {
            // Within a hop, place paths that bring distinct sources ahead of paths
            // that repeat evidence already delivered. Seed order stays intact.
            paths.sort_by_cached_key(|path| {
                Reverse(graph.new_source_count(path, &response.context))
            });
        }
        for path in paths {
            if Instant::now() >= deadline {
                response.reason_codes.insert("timeout");
                break 'pack;
            }
            let candidate = graph.context_with_path(snapshot, &response.context, path)?;
            accept_context(response, candidate, budget)?;
        }
    }

    Ok(())
}

fn harvest_material(
    response: &mut Response,
    block: &str,
    enchantment: HarvestEnchantment,
    fortune_level: Option<u8>,
) -> Result<Option<String>> {
    let (id, chosen) = match harvest_binding(
        &response.context,
        enchantment.binding_key(),
        block,
        "item_id",
    ) {
        Ok(binding) => binding,
        Err(gap) => {
            response.stop_harvest_lookup(match gap {
                HarvestBindingGap::Missing => "recipe_harvest_evidence_missing",
                HarvestBindingGap::Conflicting => "recipe_harvest_ambiguous",
            });
            return Ok(None);
        }
    };

    let binding: HarvestOutput = serde_json::from_value(chosen.clone())?;
    let ingredient = registry_resource(&binding.item_id, "item")
        .context("invalid item identity in published harvest binding")?
        .to_owned();
    let (id, quantity) =
        match harvest_quantity(&response.context, block, enchantment, fortune_level)? {
            HarvestQuantityEvidence::Known { id, quantity } => (id, Some(quantity)),
            HarvestQuantityEvidence::Missing if enchantment != HarvestEnchantment::Fortune => {
                (id, None)
            }
            HarvestQuantityEvidence::Missing => {
                response.stop_harvest_lookup("recipe_harvest_yield_missing");
                return Ok(None);
            }
            HarvestQuantityEvidence::Conflicting => {
                response.stop_harvest_lookup("recipe_harvest_yield_ambiguous");
                return Ok(None);
            }
        };
    response.recipe_harvest = Some(RecipeHarvest {
        knowledge_id: id.clone(),
        enchantment,
        fortune_level,
        quantity,
        binding,
    });
    Ok(Some(ingredient))
}

enum HarvestQuantityEvidence<'a> {
    Missing,
    Conflicting,
    Known {
        id: &'a String,
        quantity: HarvestQuantity,
    },
}

fn harvest_quantity<'a>(
    context: &'a EvidenceContext,
    block: &str,
    enchantment: HarvestEnchantment,
    fortune_level: Option<u8>,
) -> Result<HarvestQuantityEvidence<'a>> {
    let mut chosen = None;
    for (id, node) in &context.knowledge {
        let record = &node["record"];
        if record[enchantment.binding_key()]["block_id"].as_str() != Some(block) {
            continue;
        }
        if let Some(profile) = record.get("harvest_yield") {
            let profile: HarvestYield = serde_json::from_value(profile.clone())?;
            let quantity = profile.quantity(enchantment, fortune_level);
            match chosen {
                Some((_, previous)) if quantity != previous => {
                    return Ok(HarvestQuantityEvidence::Conflicting);
                }
                None => chosen = Some((id, quantity)),
                _ => {}
            }
        }
    }
    Ok(match chosen {
        Some((id, quantity)) => HarvestQuantityEvidence::Known { id, quantity },
        None => HarvestQuantityEvidence::Missing,
    })
}

enum HarvestBindingGap {
    Missing,
    Conflicting,
}

fn harvest_binding<'a>(
    context: &'a EvidenceContext,
    field: &str,
    block: &str,
    value_key: &str,
) -> std::result::Result<(&'a String, &'a Value), HarvestBindingGap> {
    let mut candidates = context.knowledge.iter().filter_map(|(id, node)| {
        let record = &node["record"][field];
        (record["block_id"].as_str() == Some(block)).then_some((id, record))
    });
    let (id, chosen) = candidates.next().ok_or(HarvestBindingGap::Missing)?;
    if candidates.any(|(_, record)| record[value_key] != chosen[value_key]) {
        return Err(HarvestBindingGap::Conflicting);
    }
    Ok((id, chosen))
}

fn check_harvest_tool(
    snapshot: &Snapshot,
    response: &mut Response,
    block: &str,
    tool: &str,
) -> Result<bool> {
    let tier = match registry_resource(tool, "item") {
        Some("minecraft:wooden_pickaxe" | "minecraft:golden_pickaxe") => 0,
        Some("minecraft:stone_pickaxe") => 1,
        Some("minecraft:iron_pickaxe") => 2,
        Some("minecraft:diamond_pickaxe") => 3,
        Some("minecraft:netherite_pickaxe") => 4,
        _ => {
            response.stop_harvest_lookup("recipe_harvest_tool_unsupported");
            return Ok(false);
        }
    };
    if snapshot.entities(tool, 1)?.is_empty() {
        response.stop_harvest_lookup("recipe_harvest_tool_unsupported");
        return Ok(false);
    }

    let (id, chosen) =
        match harvest_binding(&response.context, "pickaxe_requirement", block, "min_tier") {
            Ok(binding) => binding,
            Err(gap) => {
                response.stop_harvest_lookup(match gap {
                    HarvestBindingGap::Missing => "recipe_harvest_gate_missing",
                    HarvestBindingGap::Conflicting => "recipe_harvest_gate_ambiguous",
                });
                return Ok(false);
            }
        };
    let gate: PickaxeRequirement = serde_json::from_value(chosen.clone())?;
    let eligible = tier >= gate.min_tier;
    response.harvest_tool_check = Some(HarvestToolCheck {
        knowledge_id: id.clone(),
        block_id: gate.block_id,
        tool_id: tool.to_owned(),
        tool_tier: tier,
        min_tier: gate.min_tier,
        eligible,
    });
    if !eligible {
        response.stop_harvest_lookup("recipe_harvest_tool_ineligible");
    }
    Ok(eligible)
}

#[derive(Serialize)]
struct HarvestToolCheck {
    knowledge_id: String,
    block_id: String,
    tool_id: String,
    tool_tier: u8,
    min_tier: u8,
    eligible: bool,
}

#[derive(Serialize)]
struct RecipeHarvest {
    knowledge_id: String,
    enchantment: HarvestEnchantment,
    #[serde(skip_serializing_if = "Option::is_none")]
    fortune_level: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    quantity: Option<HarvestQuantity>,
    #[serde(flatten)]
    binding: HarvestOutput,
}

enum RecipeJob<'a> {
    Get(&'a str),
    Source(&'a str),
    Find(RecipeFilters),
}

fn add_recipes(
    response: &mut Response,
    request: &Request,
    provider: Option<&RecipeProvider>,
    job: RecipeJob<'_>,
    deadline: Instant,
) -> Result<()> {
    let Some(provider) = provider else {
        response.providers.insert("recipe", "not_configured");
        response.reason_codes.insert("provider_not_configured");
        return Ok(());
    };
    let remaining = deadline.saturating_duration_since(Instant::now());
    if remaining.is_zero() {
        response.providers.insert("recipe", "timeout");
        response.reason_codes.insert("timeout");
        return Ok(());
    }
    let version = &request.scope.version;
    let found = match &job {
        RecipeJob::Get(id) => provider
            .get(version, id, remaining)
            .map(|r| r.into_iter().collect()),
        RecipeJob::Find(filters) => provider.find(version, filters, remaining),
        RecipeJob::Source(id) => provider
            .source(version, id, remaining)
            .map(|r| r.into_iter().collect()),
    };
    let records = match found {
        Ok(records) => records,
        Err(error)
            if error
                .downcast_ref::<crate::recipe::RecipeToolError>()
                .is_some_and(|err| err.code == "unknown_version") =>
        {
            response.providers.insert("recipe", "scope_not_indexed");
            if matches!(job, RecipeJob::Find(_)) {
                response.reason_codes.insert("recipe_scope_not_indexed");
            }
            if response.outcome == "no_match" {
                response.outcome = "scope_not_indexed";
            }
            return Ok(());
        }
        Err(error)
            if error
                .downcast_ref::<crate::recipe::RecipeTimeout>()
                .is_some()
                || matches!(
                    error.downcast_ref::<std::sync::mpsc::RecvTimeoutError>(),
                    Some(std::sync::mpsc::RecvTimeoutError::Timeout)
                ) =>
        {
            response.providers.insert("recipe", "timeout");
            response.reason_codes.insert("timeout");
            return Ok(());
        }
        Err(error) => {
            eprintln!("recipe provider: {error:#}");
            response.providers.insert("recipe", "failed");
            response.reason_codes.insert("provider_failed");
            return Ok(());
        }
    };
    response.providers.insert("recipe", "ok");
    if matches!(job, RecipeJob::Find(_)) {
        response.recipe_match_count = Some(records.len());
        if records.is_empty() {
            response.reason_codes.insert("recipe_no_match");
        }
    }
    for record in records {
        let mut context = response.context.clone();
        context.recipes.push(json!({
            "provider": "mc-recipe-kb",
            "scope_match": "exact",
            "record": record,
        }));
        accept_context(response, context, &request.budget)?;
    }
    Ok(())
}
