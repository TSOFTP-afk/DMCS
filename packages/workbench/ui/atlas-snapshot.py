"""Prepare an optional PRIVATE Forge/NeoForge lookup. Requires Python 3.11+.

Pass one or more mods directories. Only JAR metadata is examined. The resulting
atlas-private.json can identify installed mods; never commit or publish it.
"""
import json
import re
import sys
import tomllib
from pathlib import Path
from zipfile import BadZipFile, ZipFile

HERE = Path(__file__).resolve().parent
PLATFORM = {'minecraft', 'java', 'neoforge', 'forge', 'fml', 'javafml'}
RELATIONS = {'required', 'optional', 'incompatible'}


def read_text(jar, member):
    if jar.getinfo(member).file_size > 4 * 1024 * 1024:
        raise ValueError('Metadata too large')
    return jar.read(member).decode('utf-8-sig')


def read_version(jar, raw):
    version = str(raw).strip()
    if '${file.jarVersion}' in version:
        try:
            header = read_text(jar, 'META-INF/MANIFEST.MF').replace('\r\n', '\n')
        except (KeyError, ValueError):
            return ''
        header = header.replace('\n ', '').partition('\n\n')[0]
        match = re.search(r'^Implementation-Version: *(.+)$', header, re.I | re.M)
        if not match:
            return ''
        version = version.replace('${file.jarVersion}', match.group(1).strip())
    return '' if '${' in version else version


def relation(dep):
    if 'type' in dep:
        return str(dep['type']).lower()
    for flag in ('mandatory', 'required'):
        if isinstance(dep.get(flag), bool):
            return 'required' if dep[flag] else 'optional'
    return None  # Do not infer a type when the file provides no explicit flag.


def file_key(path):
    # Same lookup key as atlas.jsx. Size is part of the key, not a checksum.
    name = re.sub(r"\.disabled$", "", path.name, flags=re.I)
    value = 2166136261
    for char in name:
        value = ((value ^ ord(char)) * 16777619) & 0xffffffff
    return f"{value:x}.{path.stat().st_size}"


def declarations(path, metadata):
    with ZipFile(path) as jar:
        doc = tomllib.loads(read_text(jar, "META-INF/" + metadata))
        mods = [m for m in doc.get("mods", []) if m.get("modId") and m["modId"] not in PLATFORM]
        result = []
        for mod in mods:
            key = mod["modId"]
            version = read_version(jar, mod.get("version", ""))
            groups = doc.get("dependencies", {})
            deps = groups.get(key, []) if isinstance(groups, dict) else groups if len(mods) == 1 else []
            links = set()
            if isinstance(deps, list):
                for dep in deps:
                    target, kind = dep.get("modId"), relation(dep)
                    if target and target != key and target not in PLATFORM and kind in RELATIONS:
                        links.add((target, kind))
            result.append([key, mod.get("displayName") or key, version, sorted(links)])
        return result


def main():
    if len(sys.argv) < 2:
        raise SystemExit("Usage: python ui/atlas-snapshot.py <mods-dir> [other-mods-dir ...]")
    files = {}
    for folder in map(Path, sys.argv[1:]):
        if not folder.is_dir() or folder.is_symlink():
            raise SystemExit("Expected a local mods directory")
        for path in sorted(folder.iterdir()):
            if not re.search(r"\.jar(?:\.disabled)?$", path.name, re.I) or path.is_symlink() or not path.is_file():
                continue
            for metadata in ("neoforge.mods.toml", "mods.toml"):
                try:
                    rows = declarations(path, metadata)
                except (KeyError, BadZipFile, OSError, ValueError, TypeError, AttributeError):
                    continue
                if rows:
                    key = file_key(path)
                    if key in files and files[key] != rows:
                        raise ValueError("Ambiguous JAR lookup key")
                    files[key] = rows
                    break
    if not files:
        raise SystemExit("No readable mod declarations")
    sample = json.loads((HERE / "atlas-snapshot.json").read_text(encoding="utf8"))
    sample["files"].update(files)
    text = json.dumps(sample, ensure_ascii=False, separators=(",", ":"))
    if re.search(r"[A-Za-z]:[\\/]", text):
        raise ValueError("Unexpected absolute path in mod metadata")
    (HERE / "atlas-private.json").write_text(text + "\n", encoding="utf8", newline="\n")
    print(f"Prepared {len(files)} private declaration records")


if __name__ == "__main__":
    main()
