"""Validate the public graph, then exercise a fresh disposable SQLite import."""
from collections import Counter
import argparse
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parent
SNAPSHOT = ROOT / "data/dmcs-v16.json"
SHA = "d5a2ff4b62703692c8ab8b0ef0808b73d57636ccd31fb059409666761f56dd3d"
RELEASE = "dmcs-vanilla-16"
EXE = "mc-kb-draft" + (".exe" if os.name == "nt" else "")
EXPECTED = {"1.20.1": (1117, 1577, 590), "1.16.5": (15, 7, 16)}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def validate():
    raw = SNAPSHOT.read_bytes()
    require(hashlib.sha256(raw).hexdigest() == SHA, "wrong snapshot digest; retain LF endings")
    data = json.loads(raw)
    require(data["release_id"] == RELEASE, "wrong release")
    for key in ("nodes", "edges", "entities"):
        actual = Counter(row["version"] for row in data[key])
        index = ("nodes", "edges", "entities").index(key)
        require(actual == {v: numbers[index] for v, numbers in EXPECTED.items()}, key)
    sources = {s["id"] for s in data["evidence"]}
    require(len(sources) == len(data["evidence"]) == 1677, "evidence identity mismatch")
    nodes = {(n["version"], n["id"]) for n in data["nodes"]}
    entities = {(e["version"], e["id"]) for e in data["entities"]}
    require({(n["version"], e) for n in data["nodes"] for e in n["entity_refs"]} == entities,
            "broken or unreferenced entity")
    for record in data["nodes"] + data["edges"]:
        require(record["source_refs"] and set(record["source_refs"]) <= sources, record["id"])
    for edge in data["edges"]:
        for key in ("source", "target"):
            require((edge["version"], edge[key]) in nodes, edge["id"])


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--binary", type=Path, default=ROOT / "target/debug" / EXE)
    cli.add_argument("--data-only", action="store_true")
    args = cli.parse_args()
    validate()
    print(f"{RELEASE}: digest, counts, references and scopes OK")
    if args.data_only:
        return
    with tempfile.TemporaryDirectory() as temp:
        db = Path(temp) / "check.sqlite3"
        def call(*args_, request=None):
            command = [args.binary.resolve(), "--db", db, *args_]
            p = subprocess.run(command, input=json.dumps(request).encode() if request else None,
                               stdout=subprocess.PIPE, check=True, timeout=90)
            return json.loads(p.stdout)
        first = call("import", SNAPSHOT)
        require(first["active_release"] == RELEASE and first["imported"], "fresh import")
        require(not call("import", SNAPSHOT)["imported"], "non-idempotent import")
        graph = call("query", "--input", ROOT / "fixtures/hopper-graph.json")
        ctx = graph["context"]
        require(graph["release_id"] == RELEASE and len(ctx["knowledge"]) == 3
                and len(ctx["relations"]) == 2, "hopper graph")
        for version in EXPECTED:
            request = {"op": "get_node", "id": "mechanism.end_journey_chain.ship",
                       "scope": {"edition": "java", "version": version, "mod_environment": "vanilla"}}
            result = call("query", request=request)
            require(result["release_id"] == RELEASE, "release changed")
            if version == "1.20.1":
                require(request["id"] in result["context"]["knowledge"]
                        and result["context"]["sources"], "missing source references")
            else:
                require(result["outcome"] == "no_match" and not result["context"]["knowledge"],
                        "version leak")
        with sqlite3.connect(db.as_uri() + "?mode=ro", uri=True) as conn:
            require(conn.execute("PRAGMA integrity_check").fetchall() == [("ok",)], "SQLite")
            require(not conn.execute("PRAGMA foreign_key_check").fetchall(), "foreign keys")
        conn.close()
        print("Fresh import, idempotency, directed graph, version isolation and SQLite OK")


if __name__ == "__main__":
    main()
