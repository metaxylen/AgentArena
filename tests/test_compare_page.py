"""The compare screen (T-513): the page, its safety rules and the figures it derives.

The pure helpers of compare.js are run in Node; those tests are skipped without Node.
"""

import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest

from src.api import create_app

STATIC = Path(__file__).resolve().parent.parent / "src" / "frontend" / "static"
JS = (STATIC / "js" / "compare.js").read_text(encoding="utf-8").replace("\r\n", "\n")

needs_node = pytest.mark.skipif(shutil.which("node") is None, reason="Node is not installed")


def run(call, *names):
    """`call` evaluated in Node with the named functions of compare.js."""
    source = ""
    for name in names:
        start = JS.index(f"  function {name}(")
        source += JS[start : JS.index("\n  }\n", start) + 4]
    script = f"{source}\nconsole.log(JSON.stringify({call}));\n"
    out = subprocess.run(
        ["node", "-e", script], capture_output=True, text=True, encoding="utf-8", check=True
    )
    return json.loads(out.stdout)


def test_page_has_the_picker_the_answer_and_the_proof_section(client):
    html = client.get("/compare?agents=1,2").get_data(as_text=True)
    for needle in (
        'id="cmpCategories"',
        'id="cmpAdd"',
        'id="cmpHeadline"',
        'id="cmpScorecard"',
        'id="cmpCats"',
        'id="cmpH2h"',
        'id="cmpSame"',
        "css/compare.css",
        "js/compare.js",
    ):
        assert needle in html


def test_every_category_button_is_one_the_api_accepts(client):
    html = client.get("/compare").get_data(as_text=True)
    categories = re.findall(r'data-category="(\w+)"', html)
    assert categories == ["all", "math", "code", "file_qa", "reasoning"]
    for category in categories:
        assert client.get(f"/api/leaderboard?category={category}").status_code == 200
        assert client.get(f"/api/leaderboard/matrix?category={category}").status_code == 200


def test_page_reads_only_public_endpoints_that_keep_blind_battles_blind():
    urls = set(re.findall(r'"(/api/[a-z/-]+)', JS))
    assert urls == {
        "/api/leaderboard",
        "/api/leaderboard/matrix",
        "/api/battles/history",
        "/api/battles/",
        "/api/battles",
        "/api/tasks",
        "/api/tasks/",
    }
    # the only write is the side-by-side start, which takes no vote
    assert JS.count('method: "POST"') == 1 and 'mode: "side"' in JS


@needs_node
@pytest.mark.parametrize(
    ("search", "ids", "dropped"),
    [
        ("", None, False),
        ("?agents=2,1", [2, 1], False),
        ("?agents=1,1,abc,99", [1], True),
        ("?agents=99,x", None, True),
        ("?agents=1,2,3,4,5", [1, 2, 3, 4], True),
        ("?agents=", [], False),
    ],
)
def test_address_keeps_known_ids_once_and_at_most_four(search, ids, dropped):
    out = run(f'parseQuery("{search}", [1, 2, 3, 4, 5])', "parseQuery")
    assert out["ids"] == ids and out["dropped"] is dropped


@needs_node
def test_address_category_falls_back_to_all():
    assert run('parseQuery("?category=code", [])', "parseQuery")["category"] == "code"
    assert run('parseQuery("?category=zzz", [])', "parseQuery")["category"] == "all"


@needs_node
def test_lower_is_better_names_the_smaller_figure():
    out = run("compare([3100, 2300], -2, true)", "round", "compare")
    assert out["best"] == [1] and out["margin"] == 800 and out["gaps"] == [800, 0]


@needs_node
def test_margin_is_the_difference_of_the_printed_figures():
    # 70.44 prints as 70.4 and 51.86 as 51.9, so the margin is 18.5 and not 18.6
    out = run("compare([70.44, 51.86], 1, false)", "round", "compare")
    assert out["best"] == [0] and out["margin"] == 18.5


@needs_node
def test_figures_that_print_alike_are_level_and_nobody_is_marked_best():
    out = run("compare([0.00061, 0.00064], 4, true)", "round", "compare")
    assert out["best"] == [] and out["leaders"] == [0, 1] and out["margin"] == 0


@needs_node
def test_headline_ranks_by_elo_and_reads_the_intervals():
    low = {"elo": 1500, "elo_ci_low": 1450, "elo_ci_high": 1540}
    high = {"elo": 1600, "elo_ci_low": 1560, "elo_ci_high": 1640}
    out = run(f"verdict({json.dumps([low, high])})", "verdict")
    assert out["lead"]["elo"] == 1600 and out["margin"] == 100 and out["settled"] is True
    overlap = dict(high, elo_ci_low=1530)
    assert run(f"verdict({json.dumps([low, overlap])})", "verdict")["settled"] is False
    assert run(f"verdict({json.dumps([low, low])})", "verdict")["level"] is True


@needs_node
def test_shared_tasks_never_match_a_blind_battle():
    def battle(number, task, *ids):
        return {
            "id": number,
            "task": {"id": task, "category": "code"},
            "participants": [{"agent_id": i} for i in ids],
        }

    battles = json.dumps(
        [battle(4, 7, None, None), battle(3, 7, 1, 2), battle(2, 7, 2, 1), battle(1, 8, 1, 3)]
    )
    picked = run(f'sharedBattles({battles}, [1, 2], "all")', "sharedBattles")
    assert [b["id"] for b in picked] == [3]
    # three agents and no task with all of them: tasks with two of them, one battle each
    picked = run(f'sharedBattles({battles}, [1, 2, 3], "all")', "sharedBattles")
    assert [b["id"] for b in picked] == [3, 1]
    assert run(f'sharedBattles({battles}, [1, 2], "math")', "sharedBattles") == []


@needs_node
@pytest.mark.parametrize(
    ("score", "word"),
    [
        ({"check_passed": True, "judge_score": 2}, "Passed"),
        ({"check_passed": False, "judge_score": 9}, "Failed"),
        ({"check_passed": None, "judge_score": 8}, "Judged 8/10"),
    ],
)
def test_result_word_follows_the_check_before_the_judge(score, word):
    assert run(f"resultOf({json.dumps({'score': score})})", "resultOf")["word"] == word


def run_pick(order, battles, kinds, category="all"):
    call = f'pickPair({order}, {json.dumps(battles)}, {json.dumps(kinds)}, "{category}")'
    return run(f"(LOOKUPS = 8, {call})", "sharedBattles", "pickPair")


def a_battle(number, *ids, category="code"):
    return {
        "id": number,
        "task": {"id": number, "category": category},
        "participants": [{"agent_id": i} for i in ids],
    }


@needs_node
def test_opening_pair_prefers_different_results_then_rank():
    battles = [a_battle(3, 3, 4), a_battle(2, 1, 2), a_battle(1, 3, 1)]
    same = {"1": {"3": "pass", "1": "pass"}, "2": {"1": "pass", "2": "fail"}}
    # 3 and 1 rank higher but agree; 1 and 2 disagree, and rank above 3 and 4
    same["3"] = {"3": "pass", "4": "fail"}
    assert run_pick([3, 1, 2, 4], battles, same) == [1, 2]
    # nobody disagrees: the highest-ranked pair with a task in common
    assert run_pick([3, 1, 2, 4], battles, {}) == [3, 1]


@needs_node
def test_opening_pair_ignores_blind_battles_and_other_categories():
    blind = [a_battle(1, None, None)]
    assert run_pick([1, 2], blind, {"1": {"null": "pass"}}) is None
    math = [a_battle(1, 1, 2, category="math")]
    assert run_pick([1, 2], math, {}, "code") is None
    assert run_pick([1, 2], math, {}, "math") == [1, 2]


@needs_node
def test_seeded_arena_opens_on_the_two_who_disagree():
    """The demo opens Compare from the menu: the seed must give it something to show."""
    client = create_app({"TESTING": True, "BATTLES_FILE": None, "DEMO_HISTORY": True}).test_client()
    history = client.get("/api/battles/history?status=finished&limit=100").get_json()["battles"]
    kinds = {}
    for item in history:
        ids = {p["label"]: p["agent_id"] for p in item["participants"]}
        if None in ids.values():
            continue
        words = {True: "pass", False: "fail", None: "judged"}  # as resultOf names them
        kinds[str(item["id"])] = {
            str(ids[p["label"]]): words[p["score"]["check_passed"]]
            for p in client.get(f"/api/battles/{item['id']}").get_json()["participants"]
        }
    order = [r["agent_id"] for r in client.get("/api/leaderboard").get_json()["rows"]]
    assert run_pick(order, history, kinds) == [1, 2]
