"""Enrich only the 606 referenced IDs from user-supplied files. No downloads or Java execution."""
import argparse
import hashlib
import json
from pathlib import Path
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parent
# SHA-1 identifiers from each Mojang version manifest and the corresponding asset index.
PINS = {
    "1.20.1": ("0c3ec587af28e5a785c0b4a7b8a30f9a8f78f838", "a89aca01fd0955d28441b062821040acb7233902"),
    "1.16.5": ("37fd3c903861eeff3bc24b71eed48f828b5269c8", "fcf58a18628f65bff9407e9004414a246e053a91"),
}


def checked(path, expected):
    if hashlib.sha1(path.read_bytes()).hexdigest() != expected:
        raise ValueError(f"Wrong input: {path.name}. Expected SHA-1 {expected}")


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--client", type=Path, required=True, help="Java 1.20.1 client JAR")
    cli.add_argument("--zh", type=Path, required=True, help="1.20.1 asset-index zh_cn.json")
    cli.add_argument("--legacy-client", type=Path, help="Optional 1.16.5 client JAR")
    cli.add_argument("--legacy-zh", type=Path, help="Optional 1.16.5 asset-index zh_cn.json")
    args = cli.parse_args()
    pairs = {"1.20.1": (args.client, args.zh)}
    if bool(args.legacy_client) != bool(args.legacy_zh):
        cli.error("--legacy-client and --legacy-zh must be specified together")
    if args.legacy_client:
        pairs["1.16.5"] = (args.legacy_client, args.legacy_zh)
    data = json.loads((ROOT / "data/dmcs-v16.json").read_bytes())
    for version, (jar, locale) in pairs.items():
        client_id, locale_id = PINS[version]
        checked(jar, client_id)
        checked(locale, locale_id)
        with ZipFile(jar) as archive:
            en = json.loads(archive.read("assets/minecraft/lang/en_us.json"))
        translations = [json.loads(locale.read_bytes()), en]
        count = 0
        for entity in data["entities"]:
            if entity["version"] != version:
                continue
            reg = entity["registry"]
            suffix = entity["resource_id"].replace(":", ".").replace("/", ".")
            key = ("entity" if reg == "entity_type" else reg) + "." + suffix
            additional = []
            for language in translations:
                label = language.get(key)
                if not label and reg == "item":
                    label = language.get("block." + suffix)
                if label:
                    additional.append(label)
            count += bool(additional)
            entity["names"] = list(dict.fromkeys(entity["names"] + additional))
        print(f"{version}: {count} referenced entities matched")
    suffix = "both" if len(pairs) == 2 else "1201"
    data["release_id"] = f"dmcs-vanilla-16-local-{suffix}"
    path = ROOT / "var" / (data["release_id"] + ".json")
    path.parent.mkdir(exist_ok=True)
    blob = (json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n").encode()
    if not path.exists():
        with path.open("xb") as stream:
            stream.write(blob)
    if blob != path.read_bytes():
        raise ValueError("Local file already exists with different contents; move it before retrying.")
    print(f"Local use only; do not commit: var/{path.name}")


if __name__ == "__main__":
    main()
