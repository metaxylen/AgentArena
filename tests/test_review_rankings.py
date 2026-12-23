"""Fixes from the calm UI review (T-519): rankings, comparison, history and home.

The page scripts run in Node on `page_harness.js`, fed with real API answers, so a test can
hold an older answer back and deliver it after a newer one.
"""

import json
import shutil
import subprocess
from pathlib import Path

import pytest

from tests.demo_helpers import make_battle, read_stream

TESTS = Path(__file__).resolve().parent
STATIC = TESTS.parent / "src" / "frontend" / "static"

needs_node = pytest.mark.skipif(shutil.which("node") is None, reason="Node is not installed")


def _js(name):
    return (STATIC / "js" / name).read_text(encoding="utf-8").replace("\r\n", "\n")


def _node(script):
    out = subprocess.run(
        ["node"], input=script, capture_output=True, text=True, encoding="utf-8", check=False
    )
    assert out.returncode == 0, out.stderr
    return json.loads(out.stdout.splitlines()[-1])


def _page(scripts, data, body, search="", dataset=None, motion=False, setup=""):
    """Load main.js, chips.js and `scripts`, run `body` (async JS using `p` and `data`).
    `setup` is JS run before the scripts, to shape the stand-in DOM."""
    sources = [_js(name) for name in ("main.js", "chips.js", *scripts)]
    if setup:
        sources.insert(0, setup)
    return _node(
        f"const {{ page, El }} = require({json.dumps(str(TESTS / 'page_harness.js'))});\n"
        f"const data = {json.dumps(data)};\n"
        f"const p = page({json.dumps(sources)}, "
        f"{json.dumps({'search': search, 'dataset': dataset or {}, 'motion': motion})});\n"
        f"(async () => {{ {body} }})()"
        ".then((r) => console.log(JSON.stringify(r)), (e) => { console.error(e); "
        "process.exit(1); });\n"
    )


def _get(client, url):
    resp = client.get(url)
    assert resp.status_code == 200, url
    return resp.get_json()


def _finish(client, task_id=1, agent_ids=(1, 2, 3)):
    battle_id = make_battle(client, task_id=task_id, agent_ids=list(agent_ids))
    read_stream(client, battle_id)
    return battle_id


def _vote_for(client, battle_id, agent_slug_name):
    """Vote for the lane run by the agent with this display name; the reveal list."""
    store = client.application.config["STORE"]
    parts = store._battles[battle_id]["participants"]
    pick = next(x["id"] for x in parts if x["agent"]["display_name"] == agent_slug_name)
    resp = client.post(f"/api/battles/{battle_id}/vote", json={"participant_id": pick})
    assert resp.status_code == 201
    return resp.get_json()["reveal"]


# ---------- finding 3: the arrival shows the visitor's own vote ----------


def _arrival(client, battle_id):
    js = _js("elo-history.js")
    source = ""
    for name in ("valueAt", "arrival"):
        start = js.index(f"  function {name}(")
        source += js[start : js.index("\n  }\n", start) + 4]
    agents = _get(client, "/api/leaderboard/history")["agents"]
    return _node(
        f"{source}\nconsole.log(JSON.stringify(arrival({json.dumps(agents)}, {battle_id})))"
    )


@needs_node
def test_arrival_is_the_visitors_own_vote_among_other_votes(app):
    first, second, other = app.test_client(), app.test_client(), app.test_client()
    names = [a["display_name"] for a in _get(first, "/api/agents")["agents"]]
    slugs = {a["display_name"]: a["slug"] for a in _get(first, "/api/agents")["agents"]}
    shared = _finish(first)
    store = app.config["STORE"]
    lanes = [x["agent"]["display_name"] for x in store._battles[shared]["participants"]]

    elsewhere = _finish(other)  # another battle's vote lands before the first one here
    _vote_for(other, elsewhere, lanes[2])
    mine = _vote_for(first, shared, lanes[0])
    between = _finish(other, task_id=2)
    _vote_for(other, between, lanes[1])
    theirs = _vote_for(second, shared, lanes[1])
    after = _finish(other, task_id=3)
    _vote_for(other, after, lanes[2])

    assert set(lanes) <= set(names)
    for client, reveal in ((first, mine), (second, theirs)):
        got = _arrival(client, shared)
        assert sorted(got["slugs"]) == sorted(slugs[r["display_name"]] for r in reveal)
        for r in reveal:
            slug = slugs[r["display_name"]]
            assert (got["before"][slug], got["after"][slug]) == (r["elo_before"], r["elo_after"])
        for slug in set(got["before"]) - set(got["slugs"]):
            assert got["before"][slug] == got["after"][slug]  # nobody else moved in this vote


def test_history_never_names_a_visitor(app):
    client = app.test_client()
    battle_id = _finish(client)
    client.post(f"/api/battles/{battle_id}/vote", json={"participant_id": None})
    for agent in _get(client, "/api/leaderboard/history")["agents"]:
        for point in agent["points"]:
            assert set(point) == {"seq", "battle_id", "at", "elo", "seed"}


# ---------- finding 5: a participant says how its run ended ----------


def test_participants_carry_their_status_once_judged(client):
    battle_id = make_battle(client, agent_ids=[1, 2, 3])
    before = _get(client, f"/api/battles/{battle_id}")["participants"]
    assert [p["status"] for p in before] == [None] * 3  # the result must not leak early
    events = read_stream(client, battle_id)
    ended = {
        e["data"]["participant_label"]: e["data"]["status"]
        for e in events
        if e["type"] in ("agent_finished", "agent_error")
    }
    after = _get(client, f"/api/battles/{battle_id}")["participants"]
    assert {p["label"]: p["status"] for p in after} == ended


# ---------- the compare page ----------


def _compare_data(client):
    data = {"/api/agents": _get(client, "/api/agents")}
    for category in ("all", "math", "code", "file_qa", "reasoning"):
        for url in (
            f"/api/leaderboard?category={category}",
            f"/api/leaderboard/matrix?category={category}",
        ):
            data[url] = _get(client, url)
    data["history"] = _get(client, "/api/battles/history?status=finished&limit=100&offset=0")
    data["tasks"] = _get(client, "/api/tasks")
    return data


SERVE = """
const serve = (url) => {
  if (url.startsWith("/api/battles/history")) return data.history;
  if (url === "/api/tasks") return data.tasks;
  return data[url];
};
const drain = async () => {
  for (let i = 0; i < 8 && p.open("/api/").length; i++) await p.answer(p.open("/api/"), serve);
};
const text = (id) => p.byId(id).textContent;
"""


@needs_node
def test_a_shared_battle_without_a_direct_vote_is_not_called_never_met(app):
    client = app.test_client()
    battle_id = _finish(client)
    parts = client.application.config["STORE"]._battles[battle_id]["participants"]
    pick = parts[0]["agent"]["display_name"]
    _vote_for(client, battle_id, pick)  # pairs the pick with the other two, never those two
    others = [x["agent"]["id"] for x in parts[1:]]
    everyone = [x["agent"]["id"] for x in parts]
    for ids, words in ((others, "No head-to-head votes yet"), (everyone, "No votes yet")):
        out = _page(
            ["compare.js"],
            _compare_data(client),
            SERVE + 'await drain(); return text("cmpH2h");',
            search="?agents=" + ",".join(map(str, ids)),
        )
        assert "Never met" not in out
        assert words in out


@needs_node
@pytest.mark.parametrize(
    ("costs", "expected"),
    [
        ((None, None), "CostNo data"),
        ((None, 0.0005), "Only one with data"),
    ],
)
def test_a_missing_measure_does_not_break_the_comparison(client, costs, expected):
    data = _compare_data(client)
    rows = {r["agent_id"]: r for r in data["/api/leaderboard?category=all"]["rows"]}
    for agent_id, cost in zip((1, 2), costs, strict=True):
        rows[agent_id]["avg_cost_usd"] = cost
    out = _page(
        ["compare.js"],
        data,
        SERVE + 'await drain(); return [text("cmpAtWhat"), text("cmpStatus")];',
        search="?agents=1,2",
    )
    assert out[1] == ""
    assert expected in out[0]
    assert "Level" not in out[0].split("Cost")[1].split("Wins")[0]


def _with_elo(data, figures):
    """`figures`: agent id -> (elo, low, high) on the "all" board."""
    for row in data["/api/leaderboard?category=all"]["rows"]:
        if row["agent_id"] in figures:
            row["elo"], row["elo_ci_low"], row["elo_ci_high"] = figures[row["agent_id"]]
    return data


ANSWER = SERVE + 'await drain(); return [text("cmpHeadline"), text("cmpConfidence")];'


@needs_node
def test_a_tie_at_the_top_names_who_is_tied_and_who_is_behind(client):
    data = _with_elo(
        _compare_data(client),
        {1: (1600, 1550, 1650), 2: (1600, 1550, 1650), 3: (1400, 1350, 1450)},
    )
    names = {a["id"]: a["display_name"] for a in data["/api/agents"]["agents"]}
    head, note = _page(["compare.js"], data, ANSWER, search="?agents=1,2,3")
    assert head == f"{names[1]} and {names[2]} are level on Elo"
    assert f"{names[3]} is 200 Elo behind" in note


@needs_node
def test_the_interval_sentence_says_which_rivals_it_covers(client):
    data = _with_elo(
        _compare_data(client),
        {1: (1600, 1560, 1640), 2: (1580, 1540, 1620), 3: (1400, 1350, 1450)},
    )
    names = {a["id"]: a["display_name"] for a in data["/api/agents"]["agents"]}
    _, note = _page(["compare.js"], data, ANSWER, search="?agents=1,2,3")
    assert names[2] in note and names[3] in note
    assert "not settled" in note


# ---------- finding 10: a late answer never replaces a newer choice ----------


@needs_node
def test_history_ignores_the_answer_of_an_older_filter(client):
    def page_of(category):
        task = {"id": 1, "title": f"{category} task", "category": category}
        item = {"id": 1, "task": task, "status": "finished", "mode": "side", "my_vote": None}
        item.update(winner_label=None, participants=[], created_at="2026-12-23T10:00:00Z")
        return {"battles": [item], "total": 1}

    out = _page(
        ["history.js"],
        {"math": page_of("math"), "code": page_of("code")},
        """
        const select = p.byId("categorySelect");
        const pick = (v) => { select.value = v; select.fire("change"); };
        await p.answer(p.open("history"), data.code);
        pick("math"); pick("code");
        await p.answer(p.open("category=code"), data.code);
        await p.answer(p.open("category=math"), data.math);
        const late = p.byId("historyList").textContent;
        pick("math"); pick("code");
        await p.answer(p.open("category=code"), data.code);
        await p.answer(p.open("category=math"), {}, 500);
        return [late, p.byId("historyList").textContent];
        """,
    )
    for shown in out:
        assert "code task" in shown and "math task" not in shown
        assert "could not be loaded" not in shown


def _leaderboard_data(client):
    data = {"reference": _get(client, "/api/arena-reference")}
    for category in ("all", "math", "code"):
        data[category] = {
            "rows": _get(client, f"/api/leaderboard?category={category}"),
            "history": _get(client, f"/api/leaderboard/history?category={category}"),
            "matrix": _get(client, f"/api/leaderboard/matrix?category={category}"),
        }
    for i, row in enumerate(data["math"]["rows"]["rows"]):
        row["display_name"] = f"Math{i}"
    for i, agent in enumerate(data["math"]["matrix"]["agents"]):
        agent["display_name"] = f"Math{i}"
    return data


@needs_node
@pytest.mark.parametrize("late", ["answer", "error"])
def test_leaderboard_ignores_the_answer_of_an_older_category(client, late):
    out = _page(
        ["elo-history.js", "leaderboard.js"],
        _leaderboard_data(client),
        f"""
        const of = (cat) => (url) => url.includes("matrix") ? data[cat].matrix
          : url.includes("history") ? data[cat].history : data[cat].rows;
        const ofCat = (cat) => p.open("category=" + cat);
        await p.answer(p.open("arena-reference"), data.reference);
        await p.answer(ofCat("all"), of("all"));
        await p.chip("leaderboardTabs", "data-category", "math");
        await p.chip("leaderboardTabs", "data-category", "code");
        await p.answer(ofCat("code"), of("code"));
        if ({json.dumps(late)} === "answer") await p.answer(ofCat("math"), of("math"));
        else await p.answer(ofCat("math"), {{}}, 500);
        return [p.byId("leaderboardBody").textContent, p.byId("matrixWrap").textContent];
        """,
    )
    for shown in out:
        assert "Math0" not in shown and "could not be loaded" not in shown and shown


@needs_node
def test_agent_card_ignores_the_error_of_an_older_history_request(client):
    card = _get(client, "/api/agents/1")
    data = {
        "card": card,
        "board": _get(client, "/api/leaderboard?category=all"),
        "history": _get(client, "/api/leaderboard/history"),
    }
    out = _page(
        ["elo-history.js", "agent.js"],
        data,
        """
        await p.answer(p.open("/api/agents/1"), data.card);
        await p.answer(p.open("history"), data.history);
        await p.answer(p.open("/api/leaderboard?"), data.board);
        await p.answer(p.open("history"), data.history);
        await p.chip("agentEloTabs", "data-category", "math");
        await p.chip("agentEloTabs", "data-category", "code");
        await p.chip("agentEloTabs", "data-category", "math");
        const math = p.open("category=math");
        await p.answer(math.slice(1), data.history);
        await p.answer(math.slice(0, 1), {}, 500);
        return [math.length, p.byId("agentEloChart").textContent];
        """,
        dataset={"agentPage": {"agentId": "1"}},
    )
    assert out[0] == 2
    assert "could not be loaded" not in out[1]


@needs_node
def test_compare_the_top_two_does_not_override_a_later_pick(client):
    out = _page(
        ["compare.js"],
        _compare_data(client),
        SERVE
        + """
        const add = (id) => {
          p.byId("cmpAdd").value = String(id);
          p.byId("cmpAdd").fire("change");
        };
        await drain();
        await p.chip("cmpCategories", "data-category", "math");
        const top = p.byId("cmpStatus").all().find((n) => n.textContent === "Compare the top two"
          && n.handlers.click);
        top.fire("click");
        add(4);
        await drain();
        return p.byId("cmpChips").children.length;
        """,
        search="?agents=",
    )
    assert out == 1


@needs_node
def test_the_opening_pair_follows_a_category_picked_while_it_loads(client):
    data = _compare_data(client)
    data["history"] = {"battles": [], "total": 0}
    rows = data["/api/leaderboard?category=math"]["rows"]
    for row in rows:
        row["elo"] = 1000 + row["agent_id"]  # math's top two are the two highest ids
    best = sorted((r["agent_id"] for r in rows), reverse=True)[:2]
    out = _page(
        ["compare.js"],
        data,
        SERVE
        + """
        await p.answer(p.open("/api/agents"), serve);
        await p.answer(p.open("category=all"), serve);
        await p.chip("cmpCategories", "data-category", "math");
        await drain();
        return p.byId("cmpScorecard").all().filter((n) => n.href).map((n) => n.href);
        """,
    )
    assert out == [f"/agents/{i}" for i in best]


# ---------- finding 15: the Arena figures keep their meaning ----------


@needs_node
def test_arena_reference_headers_say_median_per_task(client):
    out = _page(
        ["arena-reference.js"],
        {"reference": _get(client, "/api/arena-reference")},
        """
        await p.answer(p.open("arena-reference"), data.reference);
        return p.byId("arenaHead").textContent;
        """,
    )
    assert "Median cost per task" in out
    assert "Median output tokens per task" in out


# ---------- last fix round: the arrival after a vote ----------


def _pure_arrival(agents, battle_id):
    js = _js("elo-history.js")
    source = ""
    for name in ("valueAt", "arrival"):
        start = js.index(f"  function {name}(")
        source += js[start : js.index("\n  }\n", start) + 4]
    return _node(
        f"{source}\nconsole.log(JSON.stringify(arrival({json.dumps(agents)}, {battle_id})))"
    )


@needs_node
@pytest.mark.parametrize("oldest", [7, 9])
def test_no_arrival_once_the_history_no_longer_reaches_behind_the_vote(oldest):
    """The server keeps a limited number of points: without the one before the vote there is
    no figure for "before" (7), and a lane whose point is gone would be left out (9)."""

    def point(seq, elo, battle=None):
        return {"seq": seq, "battle_id": battle, "elo": elo}

    agents = [
        {"slug": "a", "elo": 1530, "points": [point(0, 1500), point(7, 1510, 3)]},
        {"slug": "b", "elo": 1470, "points": [point(oldest, 1490, 3 if oldest == 7 else None)]},
    ]
    assert _pure_arrival(agents, 3) is None


def _voted_board(app):
    """A visitor's vote on the all board, then another visitor's, on the same agents."""
    mine, other = app.test_client(), app.test_client()
    battle_id = _finish(mine)
    store = app.config["STORE"]
    lanes = [x["agent"]["display_name"] for x in store._battles[battle_id]["participants"]]
    reveal = _vote_for(mine, battle_id, lanes[0])
    return mine, other, battle_id, lanes, reveal


def _elo_cells(client, battle_id, motion_body=""):
    data = _leaderboard_data(client)
    return _page(
        ["elo-history.js", "leaderboard.js"],
        data,
        """
        const of = (cat) => (url) => url.includes("matrix") ? data[cat].matrix
          : url.includes("history") ? data[cat].history : data[cat].rows;
        await p.answer(p.open("arena-reference"), data.reference);
        await p.answer(p.open("category=all"), of("all"));
        const rows = () => p.byId("leaderboardBody").querySelectorAll("tr.lb-row");
        const elos = () => Object.fromEntries(
          rows().map((tr) => [tr.dataset.slug, tr.querySelector(".lb-elo").textContent]));
        """
        + (motion_body or "return elos();"),
        search=f"?from=battle/{battle_id}",
        motion=True,
    )


@needs_node
def test_the_board_never_counts_up_from_a_rating_that_did_not_exist(app):
    mine, other, battle_id, lanes, reveal = _voted_board(app)
    fresh = _elo_cells(mine, battle_id)
    slugs = {a["display_name"]: a["slug"] for a in _get(mine, "/api/agents")["agents"]}
    for r in reveal:  # nothing voted since: the count starts at the real figure before the vote
        assert fresh[slugs[r["display_name"]]] == f"{r['elo_before']:,}"
    later = _finish(other, task_id=2)
    _vote_for(other, later, lanes[1])
    rows = _get(mine, "/api/leaderboard?category=all")["rows"]
    ranked = [r for r in rows if not r.get("unranked")]
    assert _elo_cells(mine, battle_id) == {r["slug"]: f"{r['elo']:,}" for r in ranked}


@needs_node
@pytest.mark.parametrize(
    "change",
    [
        'await p.chip("leaderboardTabs", "data-category", "math");',
        'await p.chip("rankByTabs", "data-rank", "bt");',
    ],
)
def test_the_arrival_leaves_with_the_board_it_belongs_to(app, change):
    mine, _, battle_id, _, _ = _voted_board(app)
    shown = _elo_cells(
        mine,
        battle_id,
        f"""
        const box = p.byId("ehArrival");
        const before = box.hidden;
        {change}
        return [before, box.hidden, box.textContent];
        """,
    )
    assert shown == [False, True, ""]


@needs_node
def test_a_duplicate_request_cannot_throw_away_a_good_board(client):
    out = _page(
        ["elo-history.js", "leaderboard.js"],
        _leaderboard_data(client),
        """
        const of = (url) => url.includes("history") ? data.math.history
          : url.includes("matrix") ? data.math.matrix : data.math.rows;
        await p.chip("leaderboardTabs", "data-category", "math");
        const first = p.open("category=math");
        await p.answer(p.open("arena-reference"), data.reference);
        await p.answer(first, of);
        await p.answer(p.open("category=math"), {}, 500);
        return p.byId("leaderboardBody").textContent;
        """,
    )
    assert "Math0" in out and "could not be loaded" not in out
    assert "Arena " in out  # the reference chips still join the rows


# ---------- last fix round: Compare while it is still loading ----------


@needs_node
def test_compare_keeps_a_category_picked_before_the_agents_arrive(client):
    out = _page(
        ["compare.js"],
        _compare_data(client),
        SERVE
        + """
        await p.chip("cmpCategories", "data-category", "math");
        await drain();
        return [text("cmpScope"), text("cmpHeadline")];
        """,
        search="?agents=1,2",
    )
    assert out[0] == "Math tasks only" and out[1]


@needs_node
def test_a_failed_opening_request_does_not_block_a_newer_category(client):
    data = _compare_data(client)
    data["history"] = {"battles": [], "total": 0}
    out = _page(
        ["compare.js"],
        data,
        SERVE
        + """
        await p.answer(p.open("/api/agents"), serve);
        await p.answer(p.open("category=all"), serve);
        await p.chip("cmpCategories", "data-category", "math");
        await p.answer(p.open("history"), data.history);
        await p.chip("cmpCategories", "data-category", "code");
        await p.answer(p.open("category=math"), {}, 500);
        await drain();
        return [text("cmpStatus"), text("cmpScope"), text("cmpHeadline")];
        """,
    )
    assert out[0] == "" and out[1] == "Code tasks only" and out[2]


# ---------- last fix round: one name for one figure ----------


@needs_node
def test_the_agent_card_says_what_its_counts_count(client):
    card = _get(client, "/api/agents/2")
    data = {"card": card, "board": _get(client, "/api/leaderboard?category=all")}
    data["history"] = _get(client, "/api/leaderboard/history")
    out = _page(
        ["elo-history.js", "agent.js"],
        data,
        """
        await p.answer(p.open("/api/agents/2"), data.card);
        await p.answer(p.open("/api/leaderboard?"), data.board);
        await p.answer(p.open("history"), data.history);
        const t = (id) => p.byId(id).textContent;
        return [t("agentFigures"), t("agentAverages"), t("agentEloNote")];
        """,
        dataset={"agentPage": {"agentId": "2"}},
    )
    o = card["overall"]
    assert f"of {o['battles']} rated games" in out[0]
    assert "seeded season" in out[0]
    assert "Vote win rate" not in out[1]
    assert "on this board" not in out[2]
