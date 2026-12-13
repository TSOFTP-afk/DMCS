use std::collections::{BTreeMap, BTreeSet};

use anyhow::Result;
use serde::Serialize;

use crate::store::{Snapshot, normalize, valid_resource};

#[derive(Default, Serialize)]
pub struct SearchSubjects {
    pub matched_entities: BTreeSet<String>,
    pub uncovered_entities: BTreeSet<String>,
    pub groups: Vec<SubjectGroup>,
}

#[derive(PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SubjectState {
    NotIndexed,
    NotDelivered,
    Delivered,
}

#[derive(Serialize)]
pub struct SubjectGroup {
    pub entity_ids: BTreeSet<String>,
    pub state: SubjectState,
    pub delivered_node_ids: Vec<String>,
}

#[derive(Default)]
struct Mention {
    current: BTreeSet<String>,
    seen_current: bool,
    other_versions: BTreeSet<String>,
}

impl SearchSubjects {
    pub fn is_empty(&self) -> bool {
        self.matched_entities.is_empty()
    }

    pub fn from_query(snapshot: &Snapshot, query: &str) -> Result<Self> {
        let query = normalize(&query.split_whitespace().collect::<Vec<_>>().join(" "));
        let mut spans: BTreeMap<(usize, usize), Mention> = BTreeMap::new();

        // Resource IDs are exact references. Retain an unresolved ID so it cannot
        // silently turn into a broader keyword search.
        let mut start = 0;
        for token in
            query.split_inclusive(|c: char| !c.is_ascii_alphanumeric() && !":/._-".contains(c))
        {
            let bare = token.trim_end_matches(|c: char| {
                (!c.is_ascii_alphanumeric() && !":/._-".contains(c)) || c == '.'
            });
            if is_explicit_entity(bare) {
                let ids = snapshot.entities(bare, 4)?;
                let mention = spans.entry((start, start + bare.len())).or_default();
                mention.seen_current = true;
                let candidates = &mut mention.current;
                if ids.is_empty() {
                    candidates.insert(bare.to_owned());
                } else {
                    candidates.extend(ids.into_iter().map(|entity| entity.id));
                }
            }
            start += token.len();
        }

        // Context mentions occupy their full span. A tool name such as stone
        // pickaxe can hide a shorter subject alias without becoming a subject.
        for (name, entity, current, is_subject) in snapshot.mentions(&query)? {
            for (start, _) in query.match_indices(&name) {
                let end = start + name.len();
                if has_name_boundaries(&query, start, end, &name) {
                    let mention = spans.entry((start, end)).or_default();
                    mention.seen_current |= current;
                    if is_subject {
                        if current {
                            mention.current.insert(entity.clone());
                        } else {
                            mention.other_versions.insert(entity.clone());
                        }
                    }
                }
            }
        }

        let mut spans = spans.into_iter().collect::<Vec<_>>();
        spans.sort_by_key(|((start, end), _)| (std::cmp::Reverse(end - start), *start));
        let mut accepted: Vec<(usize, usize)> = Vec::new();
        let mut groups = Vec::new();
        let mut subjects = Self::default();
        for ((start, end), mention) in spans {
            if accepted.iter().any(|(a, b)| start < *b && *a < end) {
                continue;
            }
            accepted.push((start, end));
            let entities = if mention.seen_current {
                mention.current
            } else {
                mention.other_versions
            };
            if entities.is_empty() {
                continue;
            }
            subjects.matched_entities.extend(entities.iter().cloned());
            groups.push((start, entities));
        }

        groups.sort_by_key(|(start, _)| *start);
        if !subjects.matched_entities.is_empty() {
            let covered = snapshot.covered_entities(&subjects.matched_entities)?;
            for entity_ids in distinct_mentions(groups.into_iter().map(|(_, ids)| ids)) {
                // Registry candidates at the same text span are alternatives.
                let state = if entity_ids.is_disjoint(&covered) {
                    subjects
                        .uncovered_entities
                        .extend(entity_ids.iter().cloned());
                    SubjectState::NotIndexed
                } else {
                    SubjectState::NotDelivered
                };
                subjects.groups.push(SubjectGroup {
                    entity_ids,
                    state,
                    delivered_node_ids: Vec::new(),
                });
            }
        }

        Ok(subjects)
    }
}

fn distinct_mentions(
    mentions: impl IntoIterator<Item = BTreeSet<String>>,
) -> Vec<BTreeSet<String>> {
    let mut groups: Vec<BTreeSet<String>> = Vec::new();
    for candidates in mentions {
        if groups.iter().any(|known| known.is_subset(&candidates)) {
            continue;
        }
        // A qualified or otherwise narrower repeat replaces its earlier
        // ambiguous mention. Disjoint qualified identities remain distinct.
        if let Some(index) = groups.iter().position(|known| candidates.is_subset(known)) {
            groups[index] = candidates;
        } else {
            groups.push(candidates);
        }
    }
    groups
}
fn is_explicit_entity(value: &str) -> bool {
    if value.starts_with("minecraft:") {
        return valid_resource(value);
    }
    value
        .strip_prefix("java:")
        .and_then(|key| key.split_once(':'))
        .is_some_and(|(registry, resource)| {
            matches!(registry, "block" | "item" | "entity_type") && valid_resource(resource)
        })
}

pub(crate) fn has_name_boundaries(query: &str, start: usize, end: usize, name: &str) -> bool {
    let word = |c: char| c.is_ascii_alphanumeric() || c == '_' || c == '-';
    let before = &query[..start];
    let after = &query[end..];
    let glued_left =
        before.ends_with(word) || before.strip_suffix(':').is_some_and(|s| s.ends_with(word));
    let glued_right =
        after.starts_with(word) || after.strip_prefix(':').is_some_and(|s| s.starts_with(word));
    (!name.starts_with(word) || !glued_left) && (!name.ends_with(word) || !glued_right)
}
