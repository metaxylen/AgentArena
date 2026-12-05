"""Fail when the frontend breaks the course rule: only HTML, CSS, JS and Bootstrap.

Usage: python scripts/check_frontend.py [ROOT]

ROOT is the repository root (default: the parent of this scripts/ folder). Checks:
  1. Templates (src/frontend/templates, any of .html .htm .jinja .jinja2 .j2, any case):
     every <script src> and every <link href> whose rel loads something (stylesheet, preload,
     modulepreload, prefetch) must be Bootstrap 5.3 or bootstrap-icons from jsDelivr, or a
     local file (`/static/...`, `url_for('static', filename='rel/path')`, or a relative path).
     <link rel=preconnect|dns-prefetch> may only point at cdn.jsdelivr.net; other rels
     (canonical, icon, ...) load no code and are not checked. No ".." anywhere in a URL.
  2. Code: inline <script>/<style> blocks and static *.js, *.mjs, *.css files may only import
     (`import`, `import()`, `export ... from`, `@import`, `importScripts`) allowed URLs or
     relative files, and may not contain any other http(s):// URL (the SVG namespace
     http://www.w3.org/... and comments are ignored). Non-JS script types (JSON-LD) are skipped.
  3. Names: no package.json, no npm lock file, no node_modules folder, no .jsx .tsx .ts .vue
     .svelte file under src/frontend, and no file or folder named after a forbidden library:
     react, vue, jquery, tailwind, alpine, htmx, svelte (also reactdom, vue3, jquery3,
     alpinejs, ...). "chart" and "three" are ordinary words, so they only count when the
     name looks like the library: chartjs/threejs, chart.umd.js, chart.min.js, three.module.js,
     three.core.js, or chart.js / three.js inside a vendor/, lib/ or libs/ folder. A hand-written
     static/js/chart.js, chart-card.css or three-column.css is fine.
Each violation is printed as `file:line: reason`. Exit code 1 if any, else 0. A missing or
empty frontend folder is fine (nothing to check). A file that is not UTF-8 is reported.

Known gaps (not checked): <iframe src>, <embed src>, <object data>, <img srcset>, dynamic
import(variable), and code that builds a URL from pieces.
"""

from __future__ import annotations

import re
import sys
from html.parser import HTMLParser
from pathlib import Path

FRONTEND = Path("src") / "frontend"
TEMPLATE_SUFFIXES = {".html", ".htm", ".jinja", ".jinja2", ".j2"}
CODE_SUFFIXES = {".js", ".mjs", ".css"}
FORBIDDEN_SUFFIXES = {".jsx", ".tsx", ".ts", ".vue", ".svelte"}
FORBIDDEN_FILES = {"package.json", "package-lock.json", "yarn.lock", "pnpm-lock.yaml"}
VENDOR_DIRS = {"vendor", "lib", "libs"}
LOADING_RELS = {"stylesheet", "preload", "modulepreload", "prefetch"}
CODE_SCRIPT_TYPES = {"", "module", "text/javascript", "application/javascript"}

_LIBRARY = re.compile(r"^(react|vue|jquery|tailwind|alpine|htmx|svelte)(js|dom|css)?\d*$")
_AMBIGUOUS = (
    "chart",
    "three",
)  # ordinary words: only flagged when the name looks like the lib
_LIBRARY_PARTS = {"js", "mjs", "cjs", "min", "umd", "esm", "bundle", "module", "core"}

# Bootstrap 5.3.x and bootstrap-icons on jsDelivr; ".." is rejected before this runs.
_CDN_ALLOWED = re.compile(
    r"^https://cdn\.jsdelivr\.net/npm/(bootstrap@5\.3(\.\d+)?|bootstrap-icons@\d[^/]*)/[^?#]*$",
    re.IGNORECASE,
)
_CDN_ORIGIN = re.compile(r"^https://cdn\.jsdelivr\.net/?$", re.IGNORECASE)
_URL_FOR_STATIC = re.compile(
    r"^\{\{\s*url_for\(\s*(['\"])static\1\s*,\s*filename\s*=\s*(['\"])(?!/)[^'\":]*\2[^)]*\)\s*\}\}$"
)
_SCHEME = re.compile(r"^[a-z][a-z0-9+.-]*:", re.IGNORECASE)

# Things in code that load other code or styles, and any absolute URL.
_IMPORT_FROM = re.compile(r"\b(?:import|export)\s*(?:[^'\"();]*?\bfrom\s*)?(['\"])([^'\"\n]*)\1")
_DYNAMIC_IMPORT = re.compile(r"\bimport\s*\(\s*(['\"`])([^'\"`\n]*)\1")
_CSS_IMPORT = re.compile(r"@import\s+(?:url\(\s*)?(['\"]?)([^'\")\s;]+)\1")
_IMPORT_SCRIPTS = re.compile(r"\bimportScripts\s*\(([^)]*)\)")
_STRING = re.compile(r"(['\"])([^'\"\n]*)\1")
_ABSOLUTE_URL = re.compile(r"\bhttps?://[^\s'\"`<>)]+", re.IGNORECASE)
_W3C_NAMESPACE = re.compile(r"^https?://www\.w3\.org/", re.IGNORECASE)


def url_is_allowed(url: str) -> bool:
    """True for Bootstrap 5.3 / bootstrap-icons on jsDelivr and for local static files."""
    url = url.strip()
    if ".." in url or "%2e" in url.lower():
        return False
    if _URL_FOR_STATIC.match(url) or url.startswith("/static/"):
        return True
    if _CDN_ALLOWED.match(url):
        return True
    return _is_plain_relative(url)


def _is_plain_relative(url: str) -> bool:
    """A path such as js/x.js: no scheme, not protocol-relative, not an absolute path or jinja."""
    return bool(url) and not _SCHEME.match(url) and url[0] not in "/{"


def _code_url_is_allowed(url: str) -> bool:
    if url.startswith(("./", "../")):
        return True
    if _is_plain_relative(url):  # a bare specifier such as 'react' is a package, not a file
        return False
    return url_is_allowed(url) or bool(_W3C_NAMESPACE.match(url))


def _strip_comments(text: str) -> str:
    """Remove /* */ and // comments but keep the line count (and `https://`)."""
    text = re.sub(r"/\*.*?\*/", lambda m: "\n" * m.group().count("\n"), text, flags=re.DOTALL)
    return re.sub(r"(?<![:\w'\"`/\\])//[^\n]*", "", text)


def scan_code(text: str) -> list[tuple[int, str]]:
    """Return (line_offset, url) for every disallowed import or absolute URL in JS/CSS text.

    line_offset counts from 0, so the first line of the text is offset 0.
    """
    text = _strip_comments(text)
    found: dict[tuple[int, str], None] = {}

    def add(match: re.Match[str], url: str, position: int | None = None) -> None:
        if not _code_url_is_allowed(url):
            found[
                (
                    text.count("\n", 0, match.start() if position is None else position),
                    url,
                )
            ] = None

    for pattern in (_IMPORT_FROM, _DYNAMIC_IMPORT, _CSS_IMPORT):
        for m in pattern.finditer(text):
            add(m, m.group(2))
    for m in _IMPORT_SCRIPTS.finditer(text):
        for s in _STRING.finditer(m.group(1)):
            add(m, s.group(2))
    for m in _ABSOLUTE_URL.finditer(text):
        add(m, m.group())
    return sorted(found)


class _TemplateScanner(HTMLParser):
    """Collects (line, url, what) for disallowed assets and inline code in one template."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.bad: list[tuple[int, str, str]] = []
        self._inline: str | None = None  # "script" or "style" while inside an inline code block

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        a = {name: value for name, value in attrs if value is not None}
        line = self.getpos()[0]
        if tag == "script" and "src" in a:
            self._check_asset(line, tag, "src", a["src"])
        elif tag == "script" and a.get("type", "").strip().lower() in CODE_SCRIPT_TYPES:
            self._inline = "script"
        elif tag == "style":
            self._inline = "style"
        elif tag == "link" and "href" in a:
            rels = set(a.get("rel", "").lower().split())
            if rels & LOADING_RELS:
                self._check_asset(line, tag, "href", a["href"])
            elif rels & {"preconnect", "dns-prefetch"}:
                href = a["href"].strip()
                if not (_CDN_ORIGIN.match(href) or url_is_allowed(href)):
                    self.bad.append((line, href, f"<link rel={'/'.join(sorted(rels))} href>"))

    def handle_endtag(self, tag: str) -> None:
        if tag in ("script", "style"):
            self._inline = None

    def handle_data(self, data: str) -> None:
        if self._inline:
            start = self.getpos()[0]
            for offset, url in scan_code(data):
                self.bad.append((start + offset, url, f"inline <{self._inline}>"))

    def _check_asset(self, line: int, tag: str, attr: str, url: str) -> None:
        if not url_is_allowed(url):
            self.bad.append((line, url, f"<{tag} {attr}>"))


def _read(path: Path, rel: str, violations: list[str]) -> str | None:
    try:
        return path.read_bytes().decode("utf-8")
    except UnicodeDecodeError:
        violations.append(f"{rel}:1: not valid UTF-8, save the file as UTF-8")
        return None


def _check_code_files(root: Path) -> list[str]:
    violations: list[str] = []
    frontend = root / FRONTEND
    if not frontend.is_dir():
        return violations
    for path in sorted(frontend.rglob("*")):
        if not path.is_file():
            continue
        suffix = path.suffix.lower()
        rel = path.relative_to(root).as_posix()
        is_template = (
            suffix in TEMPLATE_SUFFIXES and "templates" in path.relative_to(frontend).parts
        )
        if not is_template and not (
            suffix in CODE_SUFFIXES and "static" in path.relative_to(frontend).parts
        ):
            continue
        text = _read(path, rel, violations)
        if text is None:
            continue
        if is_template:
            scanner = _TemplateScanner()
            scanner.feed(text)
            scanner.close()
            found = scanner.bad
        else:
            found = [(offset + 1, url, "code") for offset, url in scan_code(text)]
        for line, url, what in found:
            violations.append(
                f"{rel}:{line}: {what} '{url}' is not Bootstrap 5.3 on jsDelivr or a local file"
            )
    return violations


def _library_named(name: str, in_vendor_dir: bool) -> str | None:
    tokens = [t for t in re.split(r"[^a-z0-9]+", name.lower()) if t]
    for token in tokens:
        if match := _LIBRARY.match(token):
            return match.group(1)
        if token in ("chartjs", "threejs"):
            return token[:-2]
    for word in _AMBIGUOUS:
        rest = set(tokens) - {word}
        if word in tokens and rest <= _LIBRARY_PARTS and (rest - {"js"} or in_vendor_dir):
            return word
    return None


def _check_names(root: Path) -> list[str]:
    violations: list[str] = []
    frontend = root / FRONTEND
    if not frontend.is_dir():
        return violations
    for path in sorted(frontend.rglob("*")):
        rel = path.relative_to(root).as_posix()
        name = path.name.lower()
        if path.is_dir():
            if name == "node_modules":
                violations.append(f"{rel}:1: node_modules is not allowed (no npm packages)")
                continue
        elif name in FORBIDDEN_FILES:
            violations.append(f"{rel}:1: {path.name} is not allowed (no npm packages)")
            continue
        elif path.suffix.lower() in FORBIDDEN_SUFFIXES:
            violations.append(f"{rel}:1: {path.suffix} files are not allowed (plain JS only)")
            continue
        library = _library_named(path.name, path.parent.name.lower() in VENDOR_DIRS)
        if library:
            violations.append(f"{rel}:1: name belongs to the forbidden library '{library}'")
    return violations


def check(root: Path) -> list[str]:
    """Return all violations under root, as `file:line: reason` strings."""
    return _check_code_files(root) + _check_names(root)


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
