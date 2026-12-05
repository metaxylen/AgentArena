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
        page(
            '<script src="https://unpkg.com/react@18/umd/react.production.min.js"></script>'
        ),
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


def test_main_without_argument_uses_repo_root(cf):
    # The real repo must pass its own check.
    assert cf.main([]) == 0
