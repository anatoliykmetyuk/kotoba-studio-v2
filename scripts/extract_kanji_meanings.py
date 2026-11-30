"""Extract English glosses from a KANJIDIC2 XML gzip for the reader's kanji list."""

import argparse
import gzip
import json
from pathlib import Path
from xml.etree import ElementTree


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path, help="upstream kanjidic2.xml.gz")
    args = parser.parse_args()
    with gzip.open(args.archive, "rb") as source:
        root = ElementTree.parse(source).getroot()
    if root.tag != "kanjidic2":
        raise ValueError("Expected a KANJIDIC2 dictionary")

    entries = {}
    for character in root.findall("character"):
        literal = character.findtext("literal")
        glosses = [
            meaning.text.strip()
            for meaning in character.findall("reading_meaning/rmgroup/meaning")
            if meaning.get("m_lang", "en") == "en" and meaning.text
        ]
        if glosses:
            entries[literal] = ", ".join(glosses)

    if not entries:
        raise ValueError("No English glosses found")
    output = Path(__file__).resolve().parents[1] / "web/src/kanji-meanings.json"
    output.write_text(json.dumps(entries, ensure_ascii=False, sort_keys=True, indent=2) + "\n", encoding="utf-8")
    print(f"{len(entries)} kanji from KANJIDIC2 {root.findtext('header/database_version')}")


if __name__ == "__main__":
    main()
