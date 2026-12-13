"""docs/demo-backend.md lists exactly the routes the app serves (T-605)."""

from pathlib import Path

from src.api import create_app
from src.api.config import TestConfig

DOC = Path(__file__).resolve().parents[1] / "docs" / "demo-backend.md"


def test_route_table_matches_the_app():
    app = create_app(TestConfig)
    served = {
        f"{method} {rule.rule}"
        for rule in app.url_map.iter_rules()
        for method in rule.methods - {"HEAD", "OPTIONS"}
    }
    listed = {
        line.split("`")[1]
        for line in DOC.read_text(encoding="utf-8").splitlines()
        if line.startswith("| `") and line.split("`")[1].split(" ")[0] in {"GET", "POST"}
    }
    assert listed == served
