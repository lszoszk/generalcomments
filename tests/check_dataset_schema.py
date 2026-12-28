"""Regression check for Google Dataset structured data on generated pages.

Run after: python3 build_static_pages.py --out <directory> --doc ccpr-c-gc-36
"""
import argparse
import json
from html.parser import HTMLParser
from pathlib import Path


class JsonLdParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.in_jsonld = False
        self.blocks = []
        self.pending = []

    def handle_starttag(self, tag, attrs):
        if tag == "script" and dict(attrs).get("type") == "application/ld+json":
            self.in_jsonld = True
            self.pending = []

    def handle_data(self, data):
        if self.in_jsonld:
            self.pending.append(data)

    def handle_endtag(self, tag):
        if tag == "script" and self.in_jsonld:
            self.blocks.append(json.loads("".join(self.pending)))
            self.in_jsonld = False


def read_jsonld(path):
    parser = JsonLdParser()
    parser.feed(path.read_text(encoding="utf-8"))
    return parser.blocks


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("site", type=Path)
    args = parser.parse_args()
    source = Path(__file__).resolve().parents[1] / "docs" / "index.html"
    graph = next(block["@graph"] for block in read_jsonld(source) if "@graph" in block)
    canonical = next(node for node in graph if node.get("@type") == "Dataset")
    by_id = {node["@id"]: node for node in graph if "@id" in node}
    names = {
        creator.get("name") or by_id[creator["@id"]]["name"]
        for creator in canonical["creator"]
    }
    for lang, suffix in (("en", "d/ccpr-c-gc-36/index.html"),
                         ("es", "es/d/ccpr-c-gc-36/index.html")):
        path = args.site / suffix
        work = next(block for block in read_jsonld(path) if "isPartOf" in block)
        dataset = work["isPartOf"]
        assert work["inLanguage"] == lang, path
        assert work["@type"] == "CreativeWork", path
        assert dataset["@type"] == "Dataset", path
        for key in ("@id", "name", "url", "identifier", "license"):
            assert dataset[key] == canonical[key], (path, key)
        assert 50 <= len(dataset["description"]) <= 5000, path
        assert "curation" in dataset["description"], path
        assert {creator["name"] for creator in dataset["creator"]} == names, path
        assert all(creator["@type"] == "Person" for creator in dataset["creator"]), path
        print(f"OK: complete Dataset structured data on {path}")


if __name__ == "__main__":
    main()
