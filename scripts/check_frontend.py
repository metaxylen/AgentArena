"""Fail when the frontend breaks the course rule: only HTML, CSS, JS and Bootstrap.

Usage: python scripts/check_frontend.py [ROOT]

ROOT is the repository root (default: the parent of this scripts/ folder). Checks:
  1. Every <script src> and <link href> in src/frontend/templates/**/*.html is Bootstrap 5.3
     (or bootstrap-icons) from jsDelivr, or a local static file.
  2. src/frontend has no package.json, no node_modules folder and no file named after a
     known framework (react, vue, jquery, tailwind, chart, three, alpine, htmx, svelte).
Each violation is printed as `file:line: reason`. Exit code 1 if any, else 0. A missing or
empty frontend folder is fine (nothing to check).
"""

from __future__ import annotations

import re
import sys
from html.parser import HTMLParser
from pathlib import Path

FRONTEND = Path("src") / "frontend"
FRAMEWORKS = {
    "react", "vue", "jquery", "tailwind", "chart", "three", "alpine", "htmx", "svelte",
}  # fmt: skip

# Bootstrap 5.3.x and bootstrap-icons on jsDelivr; the path after the version has no "..".
_CDN_ALLOWED = re.compile(
    r"^https://cdn\.jsdelivr\.net/npm/(bootstrap@5\.3(\.\d+)?|bootstrap-icons@\d[^/]*)/[^?#]*$"
)
_URL_FOR_STATIC = re.compile(r"^\{\{\s*url_for\(\s*(['\"])static\1\s*,")


def url_is_allowed(url: str) -> bool:
    url = url.strip()
    if _URL_FOR_STATIC.match(url) or url.startswith("/static/"):
        return True
    return bool(_CDN_ALLOWED.match(url)) and ".." not in url


class _AssetFinder(HTMLParser):
    """Collects (line, tag, url) for every <script src> and <link href>."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.found: list[tuple[int, str, str]] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        wanted = {"script": "src", "link": "href"}.get(tag)
        if wanted is None:
            return
        for name, value in attrs:
            if name == wanted and value is not None:
                self.found.append((self.getpos()[0], tag, value))


def _check_templates(root: Path) -> list[str]:
    violations = []
    templates = root / FRONTEND / "templates"
    if not templates.is_dir():
        return violations
    for path in sorted(templates.rglob("*.html")):
        finder = _AssetFinder()
        finder.feed(path.read_text(encoding="utf-8"))
        rel = path.relative_to(root).as_posix()
        for line, tag, url in finder.found:
            if not url_is_allowed(url):
                attr = "src" if tag == "script" else "href"
                violations.append(
                    f"{rel}:{line}: <{tag} {attr}> '{url}' is not Bootstrap 5.3 on jsDelivr "
                    "or a local /static file"
                )
    return violations


def _check_tree(root: Path) -> list[str]:
    violations = []
    frontend = root / FRONTEND
    if not frontend.is_dir():
        return violations
    for path in sorted(frontend.rglob("*")):
        rel = path.relative_to(root).as_posix()
        if path.name == "node_modules" and path.is_dir():
            violations.append(f"{rel}:1: node_modules is not allowed (no npm packages)")
        elif path.is_file():
            if path.name == "package.json":
                violations.append(
                    f"{rel}:1: package.json is not allowed (no npm packages)"
                )
            tokens = set(re.split(r"[^a-z0-9]+", path.name.lower()))
            for name in sorted(tokens & FRAMEWORKS):
                violations.append(
                    f"{rel}:1: file named after the forbidden library '{name}'"
                )
    return violations


def check(root: Path) -> list[str]:
    """Return all violations under root, as `file:line: reason` strings."""
    return _check_templates(root) + _check_tree(root)


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    root = Path(args[0]) if args else Path(__file__).resolve().parent.parent
    violations = check(root)
    for violation in violations:
        print(violation)
    if violations:
        print(f"check_frontend: {len(violations)} violation(s)", file=sys.stderr)
        return 1
    print("check_frontend: ok")
    return 0


if __name__ == "__main__":
    sys.exit(main())
