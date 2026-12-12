"""Checks the seed data the demo runs on: data/tasks.json, data/agents.json and
data/leaderboard_seed.json (T-106).

A broken task used to show up only as a crashed battle. Each check below returns a list of
problems in plain words, so a failing test says which task and which field is wrong.
The format is explained in docs/tasks.md.
"""

import copy
import json
from pathlib import Path

import pytest

from src.api.demo_store import CATEGORIES, LEADERBOARD_CATEGORIES, SEED_FIELDS

DATA = Path(__file__).resolve().parent.parent / "data"

DIFFICULTIES = {"easy", "medium", "hard"}
CHECK_TYPES = {"exact", "numeric", "contains", "regex", "judge_only"}
PROVIDERS = {"mock", "gemini", "groq", "openrouter", "ollama"}
TASK_KEYS = {"id", "slug", "title", "category", "difficulty", "check_type", "prompt", "solution"}
SOLUTION_KEYS = {"plan", "steps", "wrap", "answer", "wrong", "guess"}
STEP_KEYS = {"tool", "arguments", "output"}
# The slug starts with its category's prefix (docs/tasks.md), so a slug tells the category.
SLUG_PREFIXES = {
    "math": "math-",
    "code": "code-",
    "file_qa": "fileqa-",
    "reasoning": "reason-",
    "arena_hard": "arenahard-",
}


def load(name):
    with open(DATA / name, encoding="utf-8") as handle:
        return json.load(handle)


def as_number(text):
    """The number in a numeric answer such as `$14,074.56` or `33.22%`, or None."""
    try:
        return float(str(text).replace("$", "").replace(",", "").replace("%", "").strip())
    except ValueError:
        return None


def task_problems(tasks, agents):
    """Everything wrong with a task list, as sentences; an empty list means it is fine.

    A field of the wrong type is reported too, so a hand-edited file never crashes the check.
    """
    problems = []
    ids = [t.get("id") for t in tasks]
    if ids != list(range(1, len(tasks) + 1)):
        problems.append(f"task ids must be 1..{len(tasks)} in order without gaps, got {ids}")
    slugs = [t.get("slug") for t in tasks]
    for slug in {s for s in slugs if slugs.count(s) > 1}:
        problems.append(f"slug {slug!r} is used more than once")
    # A tool counts only if an enabled agent offers it, otherwise no lane can ever use it.
    offered = {tool for a in agents if a.get("enabled") for tool in a.get("tools", [])}

    for task in tasks:
        where = f"task {task.get('id')} ({task.get('slug')})"
        missing = TASK_KEYS - task.keys()
        if missing:
            problems.append(f"{where}: missing {sorted(missing)}")
            continue
        if task["category"] not in CATEGORIES:
            problems.append(f"{where}: unknown category {task['category']!r}")
        elif not str(task["slug"]).startswith(SLUG_PREFIXES[task["category"]]):
            problems.append(
                f"{where}: slug must start with {SLUG_PREFIXES[task['category']]!r} "
                f"for category {task['category']!r}"
            )
        if task["difficulty"] not in DIFFICULTIES:
            problems.append(f"{where}: unknown difficulty {task['difficulty']!r}")
        if task["check_type"] not in CHECK_TYPES:
            problems.append(f"{where}: unknown check_type {task['check_type']!r}")
        if not str(task["prompt"]).strip():
            problems.append(f"{where}: empty prompt")

        solution = task["solution"]
        if not isinstance(solution, dict):
            problems.append(f"{where}: solution must be an object")
            continue
        missing = SOLUTION_KEYS - solution.keys()
        if missing:
            problems.append(f"{where}: solution is missing {sorted(missing)}")
            continue
        if solution["answer"] == solution["wrong"]:
            problems.append(f"{where}: answer and wrong are the same text")
        if task["check_type"] == "numeric" and as_number(solution["answer"]) is None:
            problems.append(f"{where}: numeric answer {solution['answer']!r} is not a number")
        if not isinstance(solution["steps"], list) or not solution["steps"]:
            problems.append(f"{where}: solution steps must be a non-empty list")
            continue
        for n, step in enumerate(solution["steps"], start=1):
            if not isinstance(step, dict):
                problems.append(f"{where}: step {n} must be an object")
            elif STEP_KEYS - step.keys():
                problems.append(f"{where}: step {n} is missing {sorted(STEP_KEYS - step.keys())}")
            elif step["tool"] not in offered:
                problems.append(f"{where}: step {n} uses {step['tool']!r}, no enabled agent has it")
        # demo_battles.py fills `{out}` in `wrap` with str.format, so any other brace crashes it.
        if not isinstance(solution["wrap"], str):
            problems.append(f"{where}: wrap must be text")
            continue
        try:
            solution["wrap"].format(out="42")
        except (KeyError, IndexError, ValueError) as err:
            problems.append(
                f"{where}: wrap cannot be formatted ({err!r}); write braces as {{{{ }}}}"
            )
    return problems


def agent_problems(agents):
    """Everything wrong with the agent list, as sentences."""
    problems = []
    for key in ("id", "slug"):
        values = [a.get(key) for a in agents]
        for value in {v for v in values if values.count(v) > 1}:
            problems.append(f"agent {key} {value!r} is used more than once")
    for agent in agents:
        if agent.get("provider") not in PROVIDERS:
            problems.append(
                f"agent {agent.get('slug')}: unknown provider {agent.get('provider')!r}"
            )
    return problems


def leaderboard_problems(seed, agents):
    """Everything wrong with the leaderboard seed, as sentences."""
    problems = []
    slugs = {a["slug"] for a in agents}
    for board, rows in seed.items():
        if board not in LEADERBOARD_CATEGORIES:
            problems.append(f"leaderboard {board!r} is not one of {LEADERBOARD_CATEGORIES}")
        for slug, values in rows.items():
            if slug not in slugs:
                problems.append(f"leaderboard {board!r}: {slug!r} is not an agent slug")
            if len(values) != len(SEED_FIELDS):
                problems.append(
                    f"leaderboard {board!r}, {slug}: {len(values)} values, "
                    f"expected {len(SEED_FIELDS)}"
                )
    return problems


@pytest.fixture(scope="module")
def tasks():
    return load("tasks.json")


@pytest.fixture(scope="module")
def agents():
    return load("agents.json")


def test_tasks_are_valid(tasks, agents):
    assert task_problems(tasks, agents) == []


def test_agents_are_valid(agents):
    assert agent_problems(agents) == []


def test_leaderboard_seed_names_real_agents(agents):
    assert leaderboard_problems(load("leaderboard_seed.json"), agents) == []


def test_every_category_has_a_task(tasks):
    assert {t["category"] for t in tasks} == set(CATEGORIES)


@pytest.mark.parametrize("key", sorted(SOLUTION_KEYS))
def test_a_missing_solution_key_is_caught(tasks, agents, key):
    broken = copy.deepcopy(tasks)
    del broken[0]["solution"][key]
    assert task_problems(broken, agents) == [
        f"task 1 (math-compound-loan): solution is missing {[key]}"
    ]


@pytest.mark.parametrize(
    "change, expected",
    [
        (lambda t: t[1].update(id=5), "task ids must be 1.."),
        (lambda t: t[1].update(slug=t[0]["slug"]), "is used more than once"),
        (lambda t: t[0].update(category="poetry"), "unknown category 'poetry'"),
        (lambda t: t[0].update(check_type="fuzzy"), "unknown check_type 'fuzzy'"),
        (lambda t: t[0]["solution"].update(wrong=t[0]["solution"]["answer"]), "are the same"),
        (lambda t: t[0]["solution"]["steps"][0].update(tool="web_search"), "no enabled agent"),
        (lambda t: t[0]["solution"].update(wrap="Total {total}"), "wrap cannot be formatted"),
        (lambda t: t[0].update(slug="loan-compound"), "slug must start with 'math-'"),
        (lambda t: t[0]["solution"].update(answer="about 14k"), "is not a number"),
        # Wrong types are reported instead of crashing the check.
        (lambda t: t[0]["solution"].update(wrap=None), "wrap must be text"),
        (lambda t: t[0]["solution"].update(wrap=42), "wrap must be text"),
        (lambda t: t[0]["solution"]["steps"].append("python_exec"), "step 2 must be an object"),
        (lambda t: t[0]["solution"].update(steps={}), "steps must be a non-empty list"),
        (lambda t: t[0].update(solution=[]), "solution must be an object"),
    ],
)
def test_other_mistakes_are_caught(tasks, agents, change, expected):
    broken = copy.deepcopy(tasks)
    change(broken)
    assert any(expected in p for p in task_problems(broken, agents))


def test_agent_and_leaderboard_mistakes_are_caught(agents):
    twins = copy.deepcopy(agents) + [dict(agents[0])]
    assert any("used more than once" in p for p in agent_problems(twins))
    assert leaderboard_problems({"all": {"no-such-agent": [1500] * len(SEED_FIELDS)}}, agents)
