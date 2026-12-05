"""Tests for .githooks/commit-msg (AGENTS.md Rule 2).

Seam: the hook's command-line interface. The hook is run as git runs it
(`sh .githooks/commit-msg <message-file>`) inside a throwaway git repo, so
`git config user.email` is real. We assert on the exit code and stderr only.
"""

import os
import shutil
import subprocess
from pathlib import Path

import pytest

HOOK = Path(__file__).resolve().parent.parent / ".githooks" / "commit-msg"
GOOD_EMAIL = "alpxylene@gmail.com"

pytestmark = pytest.mark.skipif(
    shutil.which("sh") is None or shutil.which("git") is None,
    reason="needs sh and git",
)


@pytest.fixture
def repo(tmp_path):
    """A temp git repo with a human email configured."""
    env = _env()
    subprocess.run(["git", "init", "-q", str(tmp_path)], check=True, env=env)
    subprocess.run(["git", "config", "user.email", GOOD_EMAIL], cwd=tmp_path, check=True, env=env)
    return tmp_path


def _env():
    env = dict(os.environ)
    # Ignore the developer's own git config so tests are reproducible.
    env["GIT_CONFIG_GLOBAL"] = os.devnull
    env["GIT_CONFIG_NOSYSTEM"] = "1"
    return env


def run_hook(repo, message):
    msg_file = repo / "COMMIT_EDITMSG"
    msg_file.write_text(message, encoding="utf-8")
    return subprocess.run(
        ["sh", str(HOOK), str(msg_file)],
        cwd=repo,
        env=_env(),
        capture_output=True,
        text=True,
    )


@pytest.mark.parametrize(
    "subject",
    [
        "feat(store): add battle save and load to instance/battles.json (T-102)",
        "fix(api): return 404 for unknown battle id (T-110)",
        "docs(plan): add Yigit's GitHub username (T-006-ALP)",
        "chore(tools): pin pytest version (S-03)",
        "refactor(agents): split runner into two modules (R-01)",
        "test(judge): cover tie-breaking rule (T-203)",
        "style(ui): align leaderboard columns (T-301)",
    ],
)
def test_valid_subjects_pass(repo, subject):
    result = run_hook(repo, subject + "\n")
    assert result.returncode == 0, result.stderr


def test_scope_is_optional(repo):
    result = run_hook(repo, "feat: add health endpoint (T-101)\n")
    assert result.returncode == 0, result.stderr


def test_body_and_comment_lines_are_ignored(repo):
    msg = (
        "# Please enter the commit message\n"
        "\n"
        "feat(api): add health endpoint (T-101)\n"
        "\n"
        "Why: the load balancer needs a cheap probe.\n"
        "# Changes to be committed:\n"
    )
    assert run_hook(repo, msg).returncode == 0


@pytest.mark.parametrize(
    "subject",
    [
        "Merge branch 'main' into feature/12-ui",
        "Merge pull request #4 from team/feature/12-ui",
        'Revert "feat(api): add health endpoint (T-101)"',
        "fixup! feat(api): add health endpoint (T-101)",
        "squash! feat(api): add health endpoint (T-101)",
    ],
)
def test_merge_revert_fixup_squash_are_allowed(repo, subject):
    assert run_hook(repo, subject + "\n").returncode == 0


def test_missing_task_id_is_rejected(repo):
    result = run_hook(repo, "feat(api): add health endpoint\n")
    assert result.returncode == 1
    assert "AGENTS.md" in result.stderr
    assert "feat(store): add battle save and load to instance/battles.json (T-102)" in result.stderr
    assert "add health endpoint" in result.stderr  # shows the offending subject


def test_uppercase_after_colon_is_rejected(repo):
    assert run_hook(repo, "feat(api): Add health endpoint (T-101)\n").returncode == 1


def test_bad_type_is_rejected(repo):
    assert run_hook(repo, "update(api): add health endpoint (T-101)\n").returncode == 1


def test_uppercase_scope_is_rejected(repo):
    assert run_hook(repo, "feat(API): add health endpoint (T-101)\n").returncode == 1


@pytest.mark.parametrize(
    "subject",
    [
        "chore: update (T-101)",
        "fix: wip (T-101)",
        "chore: changes (T-101)",
        "chore: asdf (T-101)",
        "test: test (T-101)",
        "chore: final version (T-101)",
        "chore: stuff (T-101)",
        "chore: minor (T-101)",
        "feat(api): single (T-101)",  # one word
    ],
)
def test_junk_or_one_word_summary_is_rejected(repo, subject):
    result = run_hook(repo, subject + "\n")
    assert result.returncode == 1
    assert "AGENTS.md" in result.stderr


def test_two_word_summary_that_starts_with_junk_word_is_fine(repo):
    # "update" alone is junk; "update dependency pins" is a real summary.
    assert run_hook(repo, "chore(deps): update dependency pins (T-101)\n").returncode == 0


def test_subject_over_90_chars_is_rejected(repo):
    long_part = "add " + "very " * 20 + "long thing"
    subject = f"feat(api): {long_part} (T-101)"
    assert len(subject) > 90
    assert run_hook(repo, subject + "\n").returncode == 1


def test_subject_of_exactly_90_chars_passes(repo):
    prefix = "feat(api): "
    suffix = " (T-101)"
    filler = "add " + "x" * (90 - len(prefix) - len(suffix) - 4)
    subject = prefix + filler + suffix
    assert len(subject) == 90
    assert run_hook(repo, subject + "\n").returncode == 0


@pytest.mark.parametrize(
    "trailer",
    [
        "Co-Authored-By: Claude <noreply@anthropic.com>",
        "co-authored-by: Someone <a@b.c>",
        "Generated with Claude Code",
        "generated WITH an assistant",
    ],
)
def test_ai_trailers_anywhere_are_rejected(repo, trailer):
    msg = "feat(api): add health endpoint (T-101)\n\nWhy it changed.\n\n" + trailer + "\n"
    result = run_hook(repo, msg)
    assert result.returncode == 1
    assert "AGENTS.md" in result.stderr


def test_empty_message_is_rejected(repo):
    assert run_hook(repo, "# only a comment\n\n").returncode == 1


def test_empty_email_is_rejected(repo):
    subprocess.run(["git", "config", "user.email", ""], cwd=repo, check=True, env=_env())
    result = run_hook(repo, "feat(api): add health endpoint (T-101)\n")
    assert result.returncode == 1
    assert "Rule 2" in result.stderr


def test_unset_email_is_rejected(repo):
    subprocess.run(["git", "config", "--unset", "user.email"], cwd=repo, check=True, env=_env())
    result = run_hook(repo, "feat(api): add health endpoint (T-101)\n")
    assert result.returncode == 1
    assert "Rule 2" in result.stderr


@pytest.mark.parametrize(
    "email",
    [
        "noreply@anthropic.com",
        "bot@example.com",
        "codex@openai.com",
        "claude@example.com",
        "Claude-Agent@example.com",
    ],
)
def test_ai_or_bot_email_is_rejected(repo, email):
    subprocess.run(["git", "config", "user.email", email], cwd=repo, check=True, env=_env())
    result = run_hook(repo, "feat(api): add health endpoint (T-101)\n")
    assert result.returncode == 1
    assert "Rule 2" in result.stderr


def test_bad_email_blocks_even_merge_commits(repo):
    subprocess.run(
        ["git", "config", "user.email", "noreply@anthropic.com"], cwd=repo, check=True, env=_env()
    )
    assert run_hook(repo, "Merge branch 'main'\n").returncode == 1
