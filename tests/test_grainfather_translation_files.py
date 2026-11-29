"""Check consistency of Home Assistant Grainfather language files."""

from __future__ import annotations

import json
from pathlib import Path

TRANSLATIONS = (
    Path(__file__).resolve().parents[1]
    / "custom_components"
    / "grainfather"
    / "translations"
)


def _paths(obj: object, prefix: str = "") -> dict[str, str]:
    if isinstance(obj, dict):
        result: dict[str, str] = {}
        for key, value in obj.items():
            result.update(_paths(value, f"{prefix}.{key}" if prefix else key))
        return result
    assert isinstance(obj, str)
    return {prefix: obj}


def test_language_files_match_english_source_keys() -> None:
    base = json.loads((TRANSLATIONS / "en.json").read_text(encoding="utf-8"))
    expected = _paths(base)
    assert expected
    for language in ("sv", "pl", "de"):
        translated = json.loads(
            (TRANSLATIONS / f"{language}.json").read_text(encoding="utf-8")
        )
        paths = _paths(translated)
        assert paths.keys() == expected.keys(), f"Missing keys in {language}"
        assert all(value.strip() for value in paths.values()), language


def test_source_strings_and_english_translation_match() -> None:
    strings = TRANSLATIONS.parent / "strings.json"
    assert _paths(json.loads(strings.read_text(encoding="utf-8"))) == _paths(
        json.loads((TRANSLATIONS / "en.json").read_text(encoding="utf-8"))
    )
