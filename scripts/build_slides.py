"""Build the presentation deck (T-519) from docs/slides/src.

    python scripts/build_slides.py            # HTML and the backup PDF
    python scripts/build_slides.py --no-pdf   # HTML only

The HTML holds its fonts, styles, script and screenshots, so it runs from a double click
with no server and no network. The PDF is printed by a local Chrome or Chromium; set
CHROME to its path if the script does not find it. Standard library only.
"""

import base64
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "docs" / "slides" / "src"
FONTS = ROOT / "src" / "frontend" / "static" / "fonts"
HTML = ROOT / "docs" / "slides" / "agentarena-demo.html"
PDF = HTML.with_suffix(".pdf")

FACES = [
    ("Barlow Condensed", "700", "barlow-condensed-latin-700-normal.woff2"),
    ("Inter Variable", "100 900", "inter-latin-wght-normal.woff2"),
    ("JetBrains Mono Variable", "100 800", "jetbrains-mono-latin-wght-normal.woff2"),
]
CHROMES = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
]


def data_uri(path: Path, mime: str) -> str:
    return f"data:{mime};base64,{base64.b64encode(path.read_bytes()).decode()}"


def font_faces() -> str:
    # latin-ext glyphs (the Turkish names) come from the system font stack
    return "\n".join(
        f'@font-face{{font-family:"{family}";font-weight:{weight};'
        f'src:url({data_uri(FONTS / name, "font/woff2")}) format("woff2")}}'
        for family, weight, name in FACES
    )


def build_html() -> str:
    page = (SRC / "deck.html").read_text(encoding="utf-8")
    parts = {
        "/*{{fonts}}*/": font_faces(),
        "/*{{css}}*/": (SRC / "deck.css").read_text(encoding="utf-8"),
        "/*{{js}}*/": (SRC / "deck.js").read_text(encoding="utf-8"),
        "/*{{shots}}*/{}": (SRC / "shots.json").read_text(encoding="utf-8"),
    }
    for key, value in parts.items():
        page = page.replace(key, value)
    return re.sub(
        r"\{\{img:(\w+)\}\}",
        lambda m: data_uri(SRC / "img" / f"{m[1]}.jpg", "image/jpeg"),
        page,
    )


def find_chrome() -> str | None:
    for candidate in [os.environ.get("CHROME"), *CHROMES]:
        if candidate and Path(candidate).exists():
            return candidate
    for name in ("google-chrome", "chromium", "chromium-browser", "chrome", "msedge"):
        if found := shutil.which(name):
            return found
    return None


def print_pdf(chrome: str) -> None:
    with tempfile.TemporaryDirectory() as profile:
        subprocess.run(
            [
                chrome,
                "--headless=new",
                f"--user-data-dir={profile}",
                "--no-pdf-header-footer",
                "--virtual-time-budget=5000",
                f"--print-to-pdf={PDF}",
                f"{HTML.as_uri()}?print",
            ],
            check=True,
            capture_output=True,
            timeout=120,
        )


def main() -> int:
    HTML.write_text(build_html(), encoding="utf-8", newline="\n")
    print(f"wrote {HTML.relative_to(ROOT)}")
    if "--no-pdf" in sys.argv:
        return 0
    chrome = find_chrome()
    if chrome is None:
        print("no Chrome found: set CHROME to print the PDF", file=sys.stderr)
        return 1
    print_pdf(chrome)
    print(f"wrote {PDF.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
