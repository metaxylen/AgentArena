"""Demo history at start, the latest-battles links, Elo text and low-sample metrics (T-604-B)."""

import re

import pytest

from src.api import ROOT, create_app
from src.api.config import TestConfig
from src.api.services.scoring import MIN_AGREEMENT_VOTES
from tests.demo_helpers import make_battle, read_stream


class SeededConfig(TestConfig):
    """What `python run.py` does by default, minus the disk: history seeded in memory."""

    DEMO_HISTORY = True


@pytest.fixture()
def seeded():
    return create_app(SeededConfig).test_client()


def _listed_ids(client):
    return [
        int(b["id"].removeprefix("b-")) for b in client.get("/api/battles").get_json()["battles"]
    ]


def test_every_latest_battle_opens_as_a_page_and_through_the_api(seeded):
    ids = _listed_ids(seeded)
    assert ids, "the home list is empty"
    for battle_id in ids:
        assert seeded.get(f"/battle/{battle_id}").status_code == 200, battle_id
        assert seeded.get(f"/api/battles/{battle_id}").status_code == 200, battle_id
        assert seeded.get(f"/api/battles/{battle_id}/stream").status_code == 200, battle_id


def test_latest_links_stay_valid_after_new_votes(seeded):
    battle_id = make_battle(seeded)
    read_stream(seeded, battle_id)
    seeded.post(f"/api/battles/{battle_id}/vote", json={"participant_id": None})
    ids = _listed_ids(seeded)
    assert ids[0] == battle_id
    assert all(seeded.get(f"/api/battles/{i}").status_code == 200 for i in ids)


def test_no_static_seed_list_of_battles_remains():
    assert not (ROOT / "data" / "latest_battles.json").exists()


def test_a_first_load_has_history_votes_and_a_moving_leaderboard(seeded):
    stats = seeded.get("/api/stats").get_json()["stats"]
    assert stats["battles"] >= 10 and stats["votes"] >= 10
    history = seeded.get("/api/battles/history?limit=100").get_json()
    assert history["total"] >= 10
    assert len({b["task"]["category"] for b in history["battles"]}) >= 4
    moved = [
        a
        for a in seeded.get("/api/leaderboard/history").get_json()["agents"]
        if any(not p["seed"] for p in a["points"])
    ]
    assert len(moved) >= 5, "the votes should have moved the Elo of most agents"


def test_the_seeded_history_is_deterministic():
    def snapshot():
        client = create_app(SeededConfig).test_client()
        rows = client.get("/api/leaderboard").get_json()["rows"]
        return [(r["slug"], r["elo"], r["battles"], r["wins"]) for r in rows]

    assert snapshot() == snapshot()


def test_tests_still_get_a_clean_store(client):
    stats = client.get("/api/stats").get_json()["stats"]
    assert stats["battles"] == 0 and stats["votes"] == 0
    assert client.get("/api/battles").get_json()["battles"] == []


def _vote(client, battle_id):
    participants = client.get(f"/api/battles/{battle_id}").get_json()["participants"]
    return client.post(
        f"/api/battles/{battle_id}/vote", json={"participant_id": participants[0]["id"]}
    )


def _rows(client):
    return client.get("/api/battles").get_json()["battles"]


def test_a_blind_seeded_battle_can_still_be_voted_on_by_a_new_visitor(seeded):
    blind = [int(b["id"].removeprefix("b-")) for b in _rows(seeded) if b["hidden"]]
    assert blind
    assert _vote(seeded, blind[0]).status_code == 201


def test_a_battle_the_home_list_already_revealed_takes_no_vote(seeded):
    shown = [int(b["id"].removeprefix("b-")) for b in _rows(seeded) if not b["hidden"]]
    assert shown, "the seed shows no result on the home list"
    for battle_id in shown:
        page = seeded.get(f"/api/battles/{battle_id}").get_json()
        assert all(p["display_name"] for p in page["participants"])
        resp = _vote(seeded, battle_id)
        assert resp.status_code == 409, battle_id


def test_the_vote_response_says_how_each_elo_moved(client):
    battle_id = make_battle(client)
    read_stream(client, battle_id)
    participants = client.get(f"/api/battles/{battle_id}").get_json()["participants"]
    before = {
        r["display_name"]: r["elo"] for r in client.get("/api/leaderboard").get_json()["rows"]
    }
    resp = client.post(
        f"/api/battles/{battle_id}/vote", json={"participant_id": participants[0]["id"]}
    )
    reveal = resp.get_json()["reveal"]
    after = {r["display_name"]: r["elo"] for r in client.get("/api/leaderboard").get_json()["rows"]}
    for item in reveal:
        name = item["display_name"]
        assert item["elo_before"] == before[name]
        assert item["elo_after"] == after[name]
        assert item["elo_change"] == after[name] - before[name]
    assert reveal[0]["elo_change"] > 0 > min(r["elo_change"] for r in reveal)


def test_leaderboard_rows_count_the_votes_behind_judge_agreement(client):
    rows = client.get("/api/leaderboard").get_json()["rows"]
    assert all(r["judge_agreement_votes"] == 0 for r in rows)
    battle_id = make_battle(client)
    read_stream(client, battle_id)
    client.post(f"/api/battles/{battle_id}/vote", json={"participant_id": None})
    rows = {r["agent_id"]: r for r in client.get("/api/leaderboard").get_json()["rows"]}
    assert all(rows[i]["judge_agreement_votes"] == 1 for i in (1, 2, 3))
    assert MIN_AGREEMENT_VOTES == 5
    assert all(r["judge_agreement_min_votes"] == MIN_AGREEMENT_VOTES for r in rows.values())


def test_about_page_matches_the_elo_scale_of_the_code():
    text = (ROOT / "src" / "frontend" / "templates" / "about.html").read_text(encoding="utf-8")
    assert "start 1000" not in text
    assert re.search(r"K\s*=\s*16", text)
    assert re.search(r"1500", text)


def test_agent_card_labels_a_metric_with_too_few_votes():
    js = (ROOT / "src" / "frontend" / "static" / "js" / "agent.js").read_text(encoding="utf-8")
    assert "judge_agreement_min_votes" in js and "needs" in js
    assert not re.search(r">= 5\b", js)


def test_leaderboard_table_hides_agreement_below_the_vote_minimum():
    js = (ROOT / "src" / "frontend" / "static" / "js" / "main.js").read_text(encoding="utf-8")
    assert "judge_agreement_min_votes" in js
    assert not re.search(r">= 5\b", js)


def test_history_reports_side_for_a_battle_whose_result_is_public(seeded):
    rows = seeded.get("/api/battles/history?limit=50").get_json()["battles"]
    shown = {int(b["id"].removeprefix("b-")) for b in _rows(seeded) if not b["hidden"]}
    by_id = {r["id"]: r for r in rows}
    assert shown
    for battle_id in shown:
        assert by_id[battle_id]["mode"] == "side"
        assert all(p["display_name"] for p in by_id[battle_id]["participants"])
    assert any(r["mode"] == "blind" for r in rows)
