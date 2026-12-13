CREATE TABLE IF NOT EXISTS release (
    id TEXT PRIMARY KEY,
    digest TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS active_release (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    release_id TEXT NOT NULL REFERENCES release(id)
) STRICT;

CREATE TABLE IF NOT EXISTS scope (
    partition_id INTEGER PRIMARY KEY,
    release_id TEXT NOT NULL REFERENCES release(id),
    version TEXT NOT NULL,
    UNIQUE (release_id, version)
) STRICT;

CREATE TABLE IF NOT EXISTS evidence (
    release_id TEXT NOT NULL REFERENCES release(id),
    id TEXT NOT NULL,
    payload TEXT NOT NULL,
    PRIMARY KEY (release_id, id)
) STRICT;

CREATE TABLE IF NOT EXISTS entity (
    release_id TEXT NOT NULL,
    version TEXT NOT NULL,
    id TEXT NOT NULL,
    payload TEXT NOT NULL,
    PRIMARY KEY (release_id, version, id),
    FOREIGN KEY (release_id, version) REFERENCES scope(release_id, version)
) STRICT;

CREATE TABLE IF NOT EXISTS entity_name (
    release_id TEXT NOT NULL,
    version TEXT NOT NULL,
    name TEXT NOT NULL,
    id TEXT NOT NULL,
    PRIMARY KEY (release_id, version, name, id),
    FOREIGN KEY (release_id, version, id) REFERENCES entity
) STRICT;

CREATE TABLE IF NOT EXISTS node (
    release_id TEXT NOT NULL,
    version TEXT NOT NULL,
    id TEXT NOT NULL,
    variant_id TEXT NOT NULL,
    payload TEXT NOT NULL,
    PRIMARY KEY (release_id, version, id),
    UNIQUE (release_id, variant_id),
    FOREIGN KEY (release_id, version) REFERENCES scope(release_id, version)
) STRICT;

CREATE TABLE IF NOT EXISTS node_name (
    release_id TEXT NOT NULL,
    version TEXT NOT NULL,
    name TEXT NOT NULL,
    id TEXT NOT NULL,
    PRIMARY KEY (release_id, version, name, id),
    FOREIGN KEY (release_id, version, id) REFERENCES node
) STRICT;

CREATE TABLE IF NOT EXISTS node_entity (
    release_id TEXT NOT NULL,
    version TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    node_id TEXT NOT NULL,
    PRIMARY KEY (release_id, version, entity_id, node_id),
    FOREIGN KEY (release_id, version, entity_id) REFERENCES entity,
    FOREIGN KEY (release_id, version, node_id) REFERENCES node
) STRICT;

CREATE TABLE IF NOT EXISTS edge (
    release_id TEXT NOT NULL,
    version TEXT NOT NULL,
    id TEXT NOT NULL,
    source TEXT NOT NULL,
    target TEXT NOT NULL,
    kind TEXT NOT NULL,
    payload TEXT NOT NULL,
    PRIMARY KEY (release_id, version, id),
    CHECK (source <> target),
    FOREIGN KEY (release_id, version, source) REFERENCES node,
    FOREIGN KEY (release_id, version, target) REFERENCES node
) STRICT;

CREATE INDEX IF NOT EXISTS edge_out ON edge(release_id, version, source, id, kind);
CREATE INDEX IF NOT EXISTS edge_in ON edge(release_id, version, target, id, kind);
