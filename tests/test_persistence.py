"""Saved battles and votes survive a restart; reset and warm start (T-211, T-208)."""

import atexit
import functools
import json
import logging
import re
import shutil
import tempfile
from pathlib import Path

import pytest

from src.api import create_app, persistence
from src.api.config import ROOT, TestConfig
from src.api.demo_store import DEMO_VISITOR
from tests.demo_helpers import make_battle, read_stream


@functools.cache
def cold_data():
    """A copy of data/ without demo_battles.json, so a missing battles file starts empty.

    data/demo_battles.json (T-212) would otherwise warm-start every app below; the warm-start
    tests pass their own folder.
    """
    data = Path(tempfile.mkdtemp()) / "data"
    shutil.copytree(ROOT / "data", data, ignore=shutil.ignore_patterns("demo_battles.json"))
    atexit.register(shutil.rmtree, data.parent, ignore_errors=True)
    return data


def app_on(battles_file, data_dir=None):
    """A test app (instant stream) that saves to `battles_file`; a second call is a restart."""
    overrides = {
        "BATTLES_FILE": str(battles_file) if battles_file else None,
        "DATA_DIR": data_dir if data_dir is not None else cold_data(),
    }
    return create_app(type("SavingConfig", (TestConfig,), overrides))


def finished_battle(client, task_id=1, agent_ids=(1, 2, 3)):
    battle_id = make_battle(client, task_id=task_id, agent_ids=agent_ids)
    read_stream(client, battle_id)  # the judge's verdict marks it finished
    return battle_id


def vote(client, battle_id, pick=0):
    """Vote for the participant at index `pick`, or a tie with pick=None."""
    participants = client.get(f"/api/battles/{battle_id}").get_json()["participants"]
    participant_id = None if pick is None else participants[pick]["id"]
    resp = client.post(f"/api/battles/{battle_id}/vote", json={"participant_id": participant_id})
    assert resp.status_code == 201
    return participant_id


def same_visitor(old, new):
    """Give `new` the session cookie of `old`: the same browser after a server restart."""
    new.set_cookie("session", old.get_cookie("session").value)
    return new


def leaderboard(client, category="all"):
    return client.get(f"/api/leaderboard?category={category}").get_json()["rows"]


def latest_ids(client):
    return [b["id"] for b in client.get("/api/battles").get_json()["battles"]]


@pytest.fixture()
def battles_file(tmp_path):
    return tmp_path / "instance" / "battles.json"


@pytest.fixture()
def warm_data(tmp_path):
    """A copy of data/ that the test can add a demo_battles.json to."""
    data = tmp_path / "data"
    shutil.copytree(ROOT / "data", data)
    return data


def test_restart_keeps_battles_votes_leaderboard_and_next_id(battles_file):
    client = app_on(battles_file).test_client()
    first = finished_battle(client, task_id=1, agent_ids=(1, 2, 3))
    vote(client, first, pick=1)
    second = finished_battle(client, task_id=4, agent_ids=(4, 5))
    before = {
        "first": client.get(f"/api/battles/{first}").get_json(),
        "second": client.get(f"/api/battles/{second}").get_json(),
        "all": leaderboard(client),
        "math": leaderboard(client, "math"),
        "latest": latest_ids(client),
    }

    restarted = same_visitor(client, app_on(battles_file).test_client())
    assert restarted.get(f"/api/battles/{first}").get_json() == before["first"]
    assert restarted.get(f"/api/battles/{second}").get_json() == before["second"]
    assert leaderboard(restarted) == before["all"]
    assert leaderboard(restarted, "math") == before["math"]
    assert latest_ids(restarted) == before["latest"]
    assert latest_ids(restarted)[0] == f"b-{first}"
    # the counter continues after the saved battles instead of reusing id 1
    assert make_battle(restarted) == second + 1


def test_a_finished_battle_without_a_vote_can_still_be_voted_after_a_restart(battles_file):
    client = app_on(battles_file).test_client()
    battle_id = finished_battle(client)

    restarted = app_on(battles_file).test_client()
    assert restarted.get(f"/api/battles/{battle_id}").get_json()["battle"]["voted"] is False
    vote(restarted, battle_id, pick=None)
    resp = restarted.post(f"/api/battles/{battle_id}/vote", json={"participant_id": None})
    assert resp.status_code == 409  # still one vote per battle


def test_votes_are_replayed_in_the_order_they_were_cast(battles_file):
    # Elo depends on the order, and the second battle was voted on first.
    client = app_on(battles_file).test_client()
    one = finished_battle(client, task_id=1, agent_ids=(1, 2))
    two = finished_battle(client, task_id=2, agent_ids=(1, 2))
    vote(client, two, pick=0)
    vote(client, one, pick=1)
    expected = leaderboard(client)

    assert leaderboard(app_on(battles_file).test_client()) == expected


def test_the_file_holds_only_inputs_and_votes(battles_file):
    client = app_on(battles_file).test_client()
    battle_id = finished_battle(client, task_id=3, agent_ids=(3, 1))
    participant_id = vote(client, battle_id, pick=0)

    saved = json.loads(battles_file.read_text(encoding="utf-8"))
    assert saved["version"] == 1
    assert saved["next_id"] == battle_id + 1
    [entry] = saved["battles"]
    assert entry["id"] == battle_id
    assert entry["task_id"] == 3
    assert entry["agent_ids"] == [3, 1]  # pick order: the rebuild shuffles from it
    assert entry["finished"] is True
    [saved_vote] = entry["votes"]
    assert saved_vote["participant_id"] == participant_id
    assert re.fullmatch(r"[0-9a-f]{16}", saved_vote["visitor"])  # the session id (T-208)
    # written through a temp file, which is gone afterwards
    assert sorted(p.name for p in battles_file.parent.iterdir()) == ["battles.json"]


@pytest.mark.parametrize(
    "content",
    ["{not json", "[]", '{"version": 2, "next_id": 3, "battles": []}', '{"version": 1}'],
)
def test_a_corrupt_file_starts_clean_with_a_warning(battles_file, caplog, content):
    battles_file.parent.mkdir(parents=True)
    battles_file.write_text(content, encoding="utf-8")
    with caplog.at_level(logging.WARNING, logger="src.api.persistence"):
        client = app_on(battles_file).test_client()
    assert "Ignoring" in caplog.text
    assert client.get("/api/battles/1").status_code == 404
    assert make_battle(client) == 1


def test_a_bad_saved_battle_is_skipped_and_the_rest_load(battles_file, caplog):
    client = app_on(battles_file).test_client()
    good = finished_battle(client, agent_ids=(1, 2))
    saved = json.loads(battles_file.read_text(encoding="utf-8"))
    saved["battles"].append(
        {"id": 9, "task_id": 999, "agent_ids": [1, 2], "finished": True, "votes": []}
    )
    saved["next_id"] = 10
    battles_file.write_text(json.dumps(saved), encoding="utf-8")

    with caplog.at_level(logging.WARNING, logger="src.api.demo_store"):
        restarted = app_on(battles_file).test_client()
    assert "Skipping saved battle" in caplog.text
    assert restarted.get(f"/api/battles/{good}").status_code == 200
    assert restarted.get("/api/battles/9").status_code == 404
    assert make_battle(restarted) == 10


def test_demo_reset_deletes_the_file(battles_file):
    app = app_on(battles_file)
    finished_battle(app.test_client())
    assert battles_file.exists()

    result = app.test_cli_runner().invoke(args=["demo-reset"])
    assert result.exit_code == 0
    assert result.output.strip() == "reset"
    assert not battles_file.exists()
    assert make_battle(app_on(battles_file).test_client()) == 1


def test_test_config_never_writes_and_starts_empty(monkeypatch):
    def refuse(*_args, **_kwargs):
        raise AssertionError("TestConfig must not write battles to disk")

    monkeypatch.setattr(persistence, "write_battles", refuse)
    client = create_app(TestConfig).test_client()
    assert client.get("/api/battles/1").status_code == 404
    battle_id = finished_battle(client)
    assert battle_id == 1
    vote(client, battle_id, pick=0)


WARM = [
    {
        "task_slug": "math-compound-loan",
        "agent_slugs": ["gemini-flash", "mock-guesser"],
        "vote_slug": "gemini-flash",
    },
    {
        "task_slug": "math-prime-sum",
        "agent_slugs": ["qwen-coder", "mock-solver", "mock-slow"],
        "vote_slug": None,
    },
    {"task_slug": "math-markov-steps", "agent_slugs": ["llama-33-70b", "mock-solver"]},
    {
        "task_slug": "no-such-task",
        "agent_slugs": ["gemini-flash", "mock-solver"],
        "vote_slug": "gemini-flash",
    },
]


def test_warm_start_loads_the_demo_battles_when_nothing_was_saved(battles_file, warm_data, caplog):
    (warm_data / "demo_battles.json").write_text(json.dumps(WARM), encoding="utf-8")
    plain = {r["slug"]: r for r in leaderboard(app_on(None, warm_data).test_client())}

    with caplog.at_level(logging.WARNING, logger="src.api.demo_store"):
        client = app_on(battles_file, warm_data).test_client()
    assert "Skipping warm-start battle" in caplog.text  # the unknown task slug

    battles = [client.get(f"/api/battles/{i}").get_json()["battle"] for i in (1, 2, 3)]
    assert [b["status"] for b in battles] == ["finished"] * 3
    assert [b["voted"] for b in battles] == [False] * 3  # a new visitor has not voted yet
    store = client.application.config["STORE"]
    assert [store.battle(i, DEMO_VISITOR)["battle"]["voted"] for i in (1, 2, 3)] == [
        True,
        True,
        False,
    ]
    assert client.get("/api/battles/4").status_code == 404
    assert latest_ids(client)[:2] == ["b-2", "b-1"]  # newest vote first

    rows = {r["slug"]: r for r in leaderboard(client)}
    assert rows["gemini-flash"]["wins"] == plain["gemini-flash"]["wins"] + 1
    assert rows["mock-guesser"]["losses"] == plain["mock-guesser"]["losses"] + 1
    assert rows["qwen-coder"]["ties"] == plain["qwen-coder"]["ties"] + 1
    assert rows["llama-33-70b"]["battles"] == plain["llama-33-70b"]["battles"]  # no vote

    assert not battles_file.exists()  # loading never writes; the next battle does
    assert make_battle(client) == 4
    assert battles_file.exists()


def latest_by_id(client):
    return {b["id"]: b for b in client.get("/api/battles").get_json()["battles"]}


def test_showcase_battles_show_their_result_to_a_new_visitor(battles_file, warm_data):
    entries = [dict(e) for e in WARM]
    entries[0]["showcase"] = True
    (warm_data / "demo_battles.json").write_text(json.dumps(entries), encoding="utf-8")
    client = app_on(battles_file, warm_data).test_client()

    rows = latest_by_id(client)
    assert rows["b-1"]["hidden"] is False
    assert rows["b-1"]["winner"] == "Gemini Flash"
    assert sorted(rows["b-1"]["agents"]) == ["Gemini Flash", "Mock Guesser"]
    assert rows["b-2"]["hidden"] is True and rows["b-2"]["winner"] is None
    # the result is public, so the battle page names the agents and takes no vote
    state = client.get("/api/battles/1").get_json()
    assert state["battle"]["voted"] is False and state["battle"]["showcase"] is True
    assert sorted(p["display_name"] for p in state["participants"]) == sorted(
        rows["b-1"]["agents"]
    )
    assert client.post("/api/battles/1/vote", json={"participant_id": None}).status_code == 409
    assert client.get("/api/battles/2").get_json()["battle"]["showcase"] is False

    make_battle(client)  # the first write saves the file; a restart must keep the flag
    again = latest_by_id(app_on(battles_file, warm_data).test_client())
    assert again["b-1"]["hidden"] is False
    assert again["b-2"]["hidden"] is True


def test_the_shipped_demo_data_reveals_three_battles_and_keeps_the_rest_blind():
    config = type("DemoConfig", (TestConfig,), {"BATTLES_FILE": None, "DEMO_HISTORY": True})
    client = create_app(config).test_client()
    shown = [b for b in latest_by_id(client).values() if not b["hidden"]]
    assert len(shown) == 3
    assert all(b["winner"] and b["agents"] for b in shown)
    assert any(b["hidden"] for b in latest_by_id(client).values())


def test_no_warm_start_when_a_file_exists_or_saving_is_off(battles_file, warm_data):
    (warm_data / "demo_battles.json").write_text(json.dumps(WARM), encoding="utf-8")
    battles_file.parent.mkdir(parents=True)
    battles_file.write_text("{not json", encoding="utf-8")
    assert app_on(battles_file, warm_data).test_client().get("/api/battles/1").status_code == 404
    assert app_on(None, warm_data).test_client().get("/api/battles/1").status_code == 404


@pytest.mark.parametrize("content", ["{not json", '{"task_slug": "math-prime-sum"}'])
def test_an_unusable_warm_start_file_is_ignored(tmp_path, caplog, content):
    path = tmp_path / "demo_battles.json"
    path.write_text(content, encoding="utf-8")
    with caplog.at_level(logging.WARNING, logger="src.api.persistence"):
        assert persistence.read_warm_start(path) is None
    assert "Ignoring" in caplog.text
    assert persistence.read_warm_start(tmp_path / "missing.json") is None


def test_a_failed_write_keeps_the_old_file_and_leaves_no_temp_file(battles_file, monkeypatch):
    persistence.write_battles(battles_file, 2, [])
    old = battles_file.read_text(encoding="utf-8")

    def broken_replace(*_args):
        raise OSError("disk full")

    monkeypatch.setattr(persistence.os, "replace", broken_replace)
    with pytest.raises(OSError):
        persistence.write_battles(battles_file, 3, [])
    assert battles_file.read_text(encoding="utf-8") == old
    assert sorted(p.name for p in battles_file.parent.iterdir()) == ["battles.json"]


def test_a_failed_save_is_logged_and_the_battle_still_works(battles_file, monkeypatch, caplog):
    def broken_write(*_args):
        raise OSError("disk full")

    monkeypatch.setattr(persistence, "write_battles", broken_write)
    client = app_on(battles_file).test_client()
    with caplog.at_level(logging.ERROR, logger="src.api.demo_store"):
        battle_id = finished_battle(client)
    assert "Could not save battles" in caplog.text
    vote(client, battle_id, pick=0)


def test_delete_battles_reports_whether_there_was_a_file(battles_file):
    assert persistence.delete_battles(battles_file) is False
    persistence.write_battles(battles_file, 1, [])
    assert persistence.delete_battles(battles_file) is True


def test_a_second_saved_vote_from_one_visitor_is_ignored(battles_file):
    client = app_on(battles_file).test_client()
    battle_id = finished_battle(client, agent_ids=(1, 2))
    vote(client, battle_id, pick=0)
    before = leaderboard(client)
    saved = json.loads(battles_file.read_text(encoding="utf-8"))
    entry = next(b for b in saved["battles"] if b["id"] == battle_id)
    entry["votes"].append({**entry["votes"][0], "participant_id": None})  # a later tie
    battles_file.write_text(json.dumps(saved), encoding="utf-8")

    assert leaderboard(app_on(battles_file).test_client()) == before


def test_a_saved_vote_for_someone_outside_the_battle_skips_that_battle(battles_file, caplog):
    client = app_on(battles_file).test_client()
    good = finished_battle(client, agent_ids=(1, 2))
    bad = finished_battle(client, agent_ids=(1, 3))
    vote(client, bad, pick=0)
    saved = json.loads(battles_file.read_text(encoding="utf-8"))
    entry = next(b for b in saved["battles"] if b["id"] == bad)
    entry["votes"][0]["participant_id"] = 999_999
    battles_file.write_text(json.dumps(saved), encoding="utf-8")

    with caplog.at_level(logging.WARNING, logger="src.api.demo_store"):
        restarted = app_on(battles_file).test_client()
    assert "Skipping saved battle" in caplog.text
    assert restarted.get(f"/api/battles/{good}").status_code == 200
    assert restarted.get(f"/api/battles/{bad}").status_code == 404
