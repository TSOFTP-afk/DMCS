CREATE TABLE node_variant (
    id TEXT PRIMARY KEY,
    knowledge_id TEXT NOT NULL,
    version TEXT NOT NULL,
    UNIQUE (knowledge_id, version)
) STRICT;

CREATE TABLE node_revision (
    variant_id TEXT NOT NULL REFERENCES node_variant(id),
    revision INTEGER NOT NULL CHECK (revision > 0),
    payload_sha256 TEXT NOT NULL,
    PRIMARY KEY (variant_id, revision)
) STRICT;

CREATE TABLE edge_revision (
    version TEXT NOT NULL,
    edge_id TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision > 0),
    payload_sha256 TEXT NOT NULL,
    PRIMARY KEY (version, edge_id, revision)
) STRICT;

CREATE TABLE evidence_identity (
    id TEXT PRIMARY KEY,
    payload_sha256 TEXT NOT NULL
) STRICT;


CREATE TABLE node_evidence (
    release_id TEXT NOT NULL,
    version TEXT NOT NULL,
    node_id TEXT NOT NULL,
    evidence_id TEXT NOT NULL,
    PRIMARY KEY (release_id, version, node_id, evidence_id),
    FOREIGN KEY (release_id, version, node_id) REFERENCES node,
    FOREIGN KEY (release_id, evidence_id) REFERENCES evidence
) STRICT;

CREATE TABLE edge_evidence (
    release_id TEXT NOT NULL,
    version TEXT NOT NULL,
    edge_id TEXT NOT NULL,
    evidence_id TEXT NOT NULL,
    PRIMARY KEY (release_id, version, edge_id, evidence_id),
    FOREIGN KEY (release_id, version, edge_id) REFERENCES edge,
    FOREIGN KEY (release_id, evidence_id) REFERENCES evidence
) STRICT;

CREATE INDEX node_evidence_reverse ON node_evidence(release_id, evidence_id);
CREATE INDEX edge_evidence_reverse ON edge_evidence(release_id, evidence_id);
