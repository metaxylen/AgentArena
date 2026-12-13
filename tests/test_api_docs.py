"""docs/api.md lists every /api route the app serves (T-507)."""

from pathlib import Path

from src.api import create_app
from src.api.config import TestConfig

DOC = Path(__file__).resolve().parents[1] / "docs" / "api.md"


def api_rules():
    app = create_app(TestConfig)
    return sorted(
        {
            (rule.rule, method)
            for rule in app.url_map.iter_rules()
            if rule.rule.startswith("/api")
            for method in rule.methods - {"HEAD", "OPTIONS"}
        }
    )


def test_every_api_route_is_in_the_reference():
    text = DOC.read_text(encoding="utf-8")
    missing = [f"{m} {r}" for r, m in api_rules() if f"`{m} {r}`" not in text]
    assert missing == []


def test_the_reference_lists_no_route_the_app_lacks():
    text = DOC.read_text(encoding="utf-8")
    served = {f"{m} {r}" for r, m in api_rules()}
    listed = {
        line.split("`")[1]
        for line in text.splitlines()
        if line.startswith("| `") and line.split("`")[1].split(" ")[0] in {"GET", "POST"}
    }
    assert listed <= served
