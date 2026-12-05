"""Tests for scripts/check_frontend.py (T-005): the course rule that the frontend uses
only HTML, CSS, JS and Bootstrap. Every test builds its own tree in tmp_path."""

import importlib.util
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parent.parent / "scripts" / "check_frontend.py"


@pytest.fixture(scope="module")
def cf():
    spec = importlib.util.spec_from_file_location("check_frontend", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def write(root: Path, rel: str, text: str = "") -> Path:
    path = root / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    return path


def page(*head_lines: str) -> str:
    return (
        "<!doctype html>\n<html>\n<head>\n"
        + "\n".join(head_lines)
        + "\n</head>\n<body></body>\n</html>\n"
    )


BOOTSTRAP_CSS = (
    '<link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" '
    'rel="stylesheet">'
)
BOOTSTRAP_JS = (
    '<script src="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/js/bootstrap.bundle.min.js">'
    "</script>"
)


def test_clean_template_passes(cf, tmp_path):
    write(
        tmp_path,
        "src/frontend/templates/base.html",
        page(
            BOOTSTRAP_CSS,
            "<link rel=\"stylesheet\" href=\"{{ url_for('static', filename='css/main.css') }}\">",
            '<link rel="icon" href="/static/img/logo.svg">',
            "<script>console.log('inline is fine')</script>",
            BOOTSTRAP_JS,
            "<script src=\"{{ url_for('static', filename='js/main.js') }}\"></script>",
        ),
    )
    assert cf.check(tmp_path) == []


def test_bootstrap_icons_are_allowed(cf, tmp_path):
    tag = (
        '<link href="https://cdn.jsdelivr.net/npm/bootstrap-icons@1.11.3/font/'
        'bootstrap-icons.min.css" rel="stylesheet">'
    )
    write(tmp_path, "src/frontend/templates/a.html", page(tag))
    assert cf.check(tmp_path) == []


def test_jquery_cdn_script_is_a_violation_with_file_and_line(cf, tmp_path):
    write(
        tmp_path,
        "src/frontend/templates/index.html",
        page(
            BOOTSTRAP_CSS,
            '<script src="https://code.jquery.com/jquery-3.7.1.min.js"></script>',
        ),
    )
    violations = cf.check(tmp_path)
    assert len(violations) == 1
    assert violations[0].startswith("src/frontend/templates/index.html:5: ")
    assert "jquery" in violations[0]


def test_other_bootstrap_major_version_is_a_violation(cf, tmp_path):
    tag = (
        '<link href="https://cdn.jsdelivr.net/npm/bootstrap@4.6.2/dist/css/'
        'bootstrap.min.css" rel="stylesheet">'
    )
    write(tmp_path, "src/frontend/templates/a.html", page(tag))
    assert len(cf.check(tmp_path)) == 1


def test_path_escape_out_of_bootstrap_is_a_violation(cf, tmp_path):
    tag = '<script src="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/../jquery/dist/jquery.js"></script>'
    write(tmp_path, "src/frontend/templates/a.html", page(tag))
    assert len(cf.check(tmp_path)) == 1


def test_external_stylesheet_is_a_violation(cf, tmp_path):
    tag = '<link rel="stylesheet" href="https://cdn.tailwindcss.com/3.4.0/x.css">'
    write(tmp_path, "src/frontend/templates/a.html", page(tag))
    assert len(cf.check(tmp_path)) == 1


def test_protocol_relative_url_posing_as_static_is_a_violation(cf, tmp_path):
    write(
        tmp_path,
        "src/frontend/templates/a.html",
        page('<script src="//evil.example/static/x.js"></script>'),
    )
    assert len(cf.check(tmp_path)) == 1


def test_violations_in_nested_templates_are_found(cf, tmp_path):
    write(
        tmp_path,
        "src/frontend/templates/pages/deep/x.html",
        page('<script src="https://unpkg.com/react@18/umd/react.production.min.js"></script>'),
    )
    violations = cf.check(tmp_path)
    assert len(violations) == 1
    assert "pages/deep/x.html:4:" in violations[0]


def test_uppercase_tags_and_single_quotes_are_still_checked(cf, tmp_path):
    write(
        tmp_path,
        "src/frontend/templates/a.html",
        page("<SCRIPT SRC='https://code.jquery.com/jquery.js'></SCRIPT>"),
    )
    assert len(cf.check(tmp_path)) == 1


def test_package_json_is_a_violation(cf, tmp_path):
    write(tmp_path, "src/frontend/templates/a.html", page())
    write(tmp_path, "src/frontend/package.json", "{}")
    assert any("package.json" in v for v in cf.check(tmp_path))


def test_node_modules_directory_is_a_violation(cf, tmp_path):
    write(tmp_path, "src/frontend/static/js/node_modules/left-pad/index.js", "")
    assert any("node_modules" in v for v in cf.check(tmp_path))


@pytest.mark.parametrize(
    "name",
    [
        "react.min.js",
        "vue.global.js",
        "jquery-3.7.1.min.js",
        "tailwind.css",
        "chart.umd.js",
        "three.module.js",
        "alpine.js",
        "htmx.min.js",
        "svelte.js",
    ],
)
def test_framework_named_files_are_violations(cf, tmp_path, name):
    write(tmp_path, f"src/frontend/static/js/{name}", "")
    violations = cf.check(tmp_path)
    assert len(violations) == 1
    assert name in violations[0]


@pytest.mark.parametrize(
    "name", ["main.js", "charts.js", "leaderboard.css", "battle-stream.js", "arena.css"]
)
def test_our_own_file_names_are_not_flagged(cf, tmp_path, name):
    write(tmp_path, f"src/frontend/static/js/{name}", "")
    assert cf.check(tmp_path) == []


def test_missing_frontend_folder_is_clean(cf, tmp_path):
    assert cf.check(tmp_path) == []


def test_empty_templates_folder_is_clean(cf, tmp_path):
    (tmp_path / "src/frontend/templates").mkdir(parents=True)
    assert cf.check(tmp_path) == []


def test_main_exit_0_on_clean_tree_and_prints_nothing_bad(cf, tmp_path, capsys):
    write(tmp_path, "src/frontend/templates/a.html", page(BOOTSTRAP_CSS))
    assert cf.main([str(tmp_path)]) == 0
    assert capsys.readouterr().err == ""


def test_main_exit_0_when_there_is_nothing_to_check(cf, tmp_path):
    assert cf.main([str(tmp_path)]) == 0


def test_main_exit_1_and_prints_file_line_reason(cf, tmp_path, capsys):
    write(
        tmp_path,
        "src/frontend/templates/a.html",
        page('<script src="https://code.jquery.com/jquery.js"></script>'),
    )
    assert cf.main([str(tmp_path)]) == 1
    out = capsys.readouterr()
    assert "src/frontend/templates/a.html:4: " in out.out + out.err


def test_main_without_argument_checks_the_repo_root(cf, monkeypatch):
    # Only the default root is tested, so legit files added to the repo cannot break this.
    seen = []
    monkeypatch.setattr(cf, "check", lambda root: seen.append(root) or [])
    assert cf.main([]) == 0
    assert seen == [SCRIPT.parent.parent]


# --- review fixes (80-1 .. 80-7): the reviewer's probe inputs, one test each ---------------


def run(cf, tmp_path, rel, text, encoding="utf-8"):
    path = tmp_path / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(text.encode(encoding))
    return cf.check(tmp_path)


TEMPLATE = "src/frontend/templates/a.html"


@pytest.mark.parametrize(
    "body",
    [
        "<script type=\"module\">const r = await import('https://esm.sh/react');</script>",
        "<script type=\"module\">import $ from 'https://esm.sh/jquery'</script>",
        "<script type=\"module\">import 'https://esm.sh/jquery'</script>",
        "<script>import('https://esm.sh/react')</script>",
        "<script>importScripts('https://unpkg.com/x.js')</script>",
        "<script>import {a} from 'react'</script>",
        "<style>@import url('https://cdn.tailwindcss.com/x.css');</style>",
        "<style>@import 'https://cdn.tailwindcss.com/x.css';</style>",
        "<script>var s = document.createElement('script'); s.src = 'https://unpkg.com/x.js'</script>",
    ],
)
def test_inline_code_loading_a_cdn_is_a_violation(cf, tmp_path, body):
    violations = run(cf, tmp_path, TEMPLATE, page(body))
    assert len(violations) == 1
    assert violations[0].startswith(f"{TEMPLATE}:4: ")


def test_inline_violation_reports_the_line_inside_the_script(cf, tmp_path):
    body = "<script>\n// ok\nconst x = 1;\nimport('https://esm.sh/react');\n</script>"
    violations = run(cf, tmp_path, TEMPLATE, page(body))
    assert len(violations) == 1
    assert f"{TEMPLATE}:7: " in violations[0]


@pytest.mark.parametrize(
    "body",
    [
        "<script>import('/static/js/chart-view.js')</script>",
        "<script>import {a} from './util.js'</script>",
        "<script>const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg')</script>",
        "<script>// see https://developer.mozilla.org/en-US/docs/Web\nfetch('/api/battles')</script>",
        '<script type="application/ld+json">{"@context": "https://schema.org"}</script>',
        "<style>body { background: url(/static/img/bg.svg) }</style>",
    ],
)
def test_harmless_inline_code_is_clean(cf, tmp_path, body):
    assert run(cf, tmp_path, TEMPLATE, page(body)) == []


@pytest.mark.parametrize(
    ("rel", "text"),
    [
        ("src/frontend/static/js/main.js", "import('https://esm.sh/react')"),
        ("src/frontend/static/js/main.mjs", "import x from 'https://esm.sh/vue'"),
        ("src/frontend/static/js/main.js", "importScripts('https://cdn.example/x.js')"),
        (
            "src/frontend/static/css/main.css",
            "@import url(https://cdn.jsdelivr.net/npm/tailwindcss@3/x.css)",
        ),
        (
            "src/frontend/static/css/main.css",
            "@font-face { src: url('https://fonts.example/a.woff') }",
        ),
    ],
)
def test_static_js_and_css_files_are_scanned(cf, tmp_path, rel, text):
    violations = run(cf, tmp_path, rel, text)
    assert len(violations) == 1
    assert violations[0].startswith(f"{rel}:1: ")


def test_clean_static_files_pass(cf, tmp_path):
    write(
        tmp_path,
        "src/frontend/static/js/main.js",
        "import {a} from './a.js'\nfetch('/api/x')",
    )
    write(
        tmp_path,
        "src/frontend/static/css/main.css",
        "@import './base.css';\nbody{margin:0}",
    )
    assert cf.check(tmp_path) == []


@pytest.mark.parametrize(
    "rel",
    [
        "static/js/ReactDOM.js",
        "static/js/chartjs.js",
        "static/js/vue3.js",
        "static/js/jquery3.min.js",
        "static/js/alpinejs.js",
        "static/vendor/react/index.js",
        "static/vendor/Vue/app.js",
        "static/vendor/chart.js",
        "static/lib/three.js",
        "static/js/chart.min.js",
        "static/js/three.core.js",
        "static/js/App.jsx",
        "static/js/App.TSX",
        "static/js/util.ts",
        "static/js/App.vue",
        "static/js/App.svelte",
        "package-lock.json",
        "yarn.lock",
        "pnpm-lock.yaml",
    ],
)
def test_review_bypasses_of_the_name_rule_are_violations(cf, tmp_path, rel):
    violations = run(cf, tmp_path, f"src/frontend/{rel}", "")
    assert len(violations) == 1
    flagged = violations[0].split(":")[0]  # the file, or the folder that carries the name
    assert f"src/frontend/{rel}".startswith(flagged)
    assert violations[0].startswith(f"{flagged}:1: ")


@pytest.mark.parametrize(
    "rel",
    [
        "static/css/three-column.css",
        "static/css/chart-card.css",
        "static/css/chart-card.min.css",
        "static/js/chart.js",
        "static/js/three.js",
        "static/js/charts.js",
        "static/css/reactions.css",
        "static/js/overview.js",
        "static/vendor/bootstrap-helpers.js",
    ],
)
def test_legit_names_are_not_flagged(cf, tmp_path, rel):
    assert run(cf, tmp_path, f"src/frontend/{rel}", "") == []


@pytest.mark.parametrize(
    "tag",
    [
        '<link rel="canonical" href="/">',
        '<link rel="canonical" href="https://agentarena.example/">',
        '<link rel="icon" href="data:,">',
        '<link rel="preconnect" href="https://cdn.jsdelivr.net">',
        '<link rel="dns-prefetch" href="https://cdn.jsdelivr.net">',
        '<script src="js/x.js"></script>',
        '<script src="HTTPS://CDN.JSDELIVR.NET/npm/bootstrap@5.3.3/dist/js/bootstrap.bundle.min.js">'
        "</script>",
        '<link rel="stylesheet preload" href="/static/css/a.css">',
        "<link rel=\"stylesheet\" href=\"{{ url_for('static', filename='css/a.css') }}\">",
    ],
)
def test_legit_tags_are_not_flagged(cf, tmp_path, tag):
    assert run(cf, tmp_path, TEMPLATE, page(tag)) == []


@pytest.mark.parametrize(
    "tag",
    [
        '<link rel="preconnect" href="https://evil.example">',
        '<link rel="preload" href="https://unpkg.com/react.js" as="script">',
        '<link rel="modulepreload" href="https://esm.sh/react">',
        '<link rel="prefetch" href="https://unpkg.com/react.js">',
    ],
)
def test_link_rels_that_load_or_connect_to_other_hosts_are_violations(cf, tmp_path, tag):
    assert len(run(cf, tmp_path, TEMPLATE, page(tag))) == 1


@pytest.mark.parametrize("name", ["A.HTML", "a.htm", "a.jinja", "a.jinja2", "a.j2", "A.Html"])
def test_every_template_extension_is_scanned(cf, tmp_path, name):
    tag = '<script src="https://code.jquery.com/jquery.js"></script>'
    assert len(run(cf, tmp_path, f"src/frontend/templates/{name}", page(tag))) == 1


@pytest.mark.parametrize(
    "url",
    [
        "/static/../../evil.js",
        "/static/js/../../x.js",
        "/static/%2e%2e/x.js",
        "{{ url_for('static', filename='../x.js') }}",
        "{{ url_for('static', filename='https://evil.example/x.js') }}",
        "{{ url_for('static', filename='/etc/x.js') }}",
        "{{ url_for('static', filename=name) }}",
        "{{ url_for('index') }}",
        "../x.js",
        "//evil.example/static/x.js",
    ],
)
def test_static_and_url_for_values_cannot_leave_the_allowlist(cf, tmp_path, url):
    assert len(run(cf, tmp_path, TEMPLATE, page(f'<script src="{url}"></script>'))) == 1


def test_non_utf8_template_is_a_violation_not_a_crash(cf, tmp_path):
    text = page("<title>Sıralama</title>")
    violations = run(cf, tmp_path, TEMPLATE, text, encoding="cp1254")
    assert len(violations) == 1
    assert violations[0].startswith(f"{TEMPLATE}:1: ")
    assert "UTF-8" in violations[0]


def test_non_utf8_static_file_is_a_violation_not_a_crash(cf, tmp_path):
    rel = "src/frontend/static/js/main.js"
    violations = run(cf, tmp_path, rel, "// Sıralama\nvar a = 1", encoding="cp1254")
    assert len(violations) == 1
    assert "UTF-8" in violations[0]
