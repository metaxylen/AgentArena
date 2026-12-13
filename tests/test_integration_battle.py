"""The real engine behind the API (T-303): ENGINE=real, the real runner, mock agents."""

import json
import time

import pytest

from src.api import create_app
from src.api.config import Config, TestConfig
from src.api.live_battles import display_arguments

AGENTS = {"mock-solver": 4, "mock-guesser": 5}
ALL_TYPES = {
    "battle_started",
    "agent_started",
    "model_call",
    "tool_call",
    "tool_result",
    "agent_finished",
    "judging_started",
    "judge_result",
    "battle_finished",
}


@pytest.fixture()
def real_client(tmp_path):
    app = create_app(
        {
            **{k: getattr(TestConfig, k) for k in dir(TestConfig) if k.isupper()},
            "ENGINE": "real",
            "BATTLES_FILE": str(tmp_path / "battles.json"),
        }
    )
    return app.test_client()


def wait_finished(client, battle_id, timeout=10):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        state = client.get(f"/api/battles/{battle_id}").get_json()
        if state["battle"]["status"] == "finished":
            return state
        time.sleep(0.1)
    raise AssertionError(f"battle {battle_id} did not finish: {state['battle']['status']}")


def parse_sse(text):
    events = []
    for block in text.strip().split("\n\n"):
        fields = dict(line.split(": ", 1) for line in block.splitlines())
        events.append((int(fields["id"]), fields["event"], json.loads(fields["data"])))
    return events


def test_default_engine_is_the_scripted_demo():
    assert Config.ENGINE == "demo"
    app = create_app(TestConfig)
    assert app.config["STORE"].engine == "demo" and app.config["BATTLE_RUNNER"] is None


def test_unknown_engine_is_refused():
    with pytest.raises(ValueError, match="ENGINE"):
        create_app({"ENGINE": "turbo", "AGENTARENA_MODE": "mock", "BATTLES_FILE": None})


def test_a_real_battle_runs_through_the_api(real_client):
    created = real_client.post(
        "/api/battles", json={"task_id": 2, "agent_ids": list(AGENTS.values())}
    )
    assert created.status_code == 201
    battle_id = created.get_json()["battle_id"]
    state = wait_finished(real_client, battle_id)
    assert state["battle"]["winner_label"] is not None
    answers = sorted(p["final_answer"] for p in state["participants"])
    assert "277144" in answers  # the mock solver ran the real python tool and got it right
    assert all(p["display_name"] is None for p in state["participants"])  # still blind

    stream = real_client.get(f"/api/battles/{battle_id}/stream")
    events = parse_sse(stream.get_data(as_text=True))
    assert [i for i, _, _ in events] == list(range(len(events)))
    assert {kind for _, kind, _ in events} == ALL_TYPES
    assert events[0][2]["time_scale"] == 1 and events[-1][1] == "battle_finished"
    tool_call = next(data for _, kind, data in events if kind == "tool_call")
    assert isinstance(tool_call["arguments"], str)  # shown as code, like the demo

    resumed = real_client.get(
        f"/api/battles/{battle_id}/stream", headers={"Last-Event-ID": str(len(events) - 1)}
    )
    assert resumed.get_data(as_text=True) == ""

    winner = next(p for p in state["participants"] if p["label"] == state["battle"]["winner_label"])
    vote = real_client.post(
        f"/api/battles/{battle_id}/votes", json={"participant_id": winner["id"]}
    )
    assert vote.status_code == 201


def test_live_battles_are_not_saved(real_client, tmp_path):
    battle_id = real_client.post(
        "/api/battles", json={"task_id": 2, "agent_ids": [4, 5]}
    ).get_json()["battle_id"]
    wait_finished(real_client, battle_id)
    saved = json.loads((tmp_path / "battles.json").read_text())
    assert battle_id not in {b["id"] for b in saved["battles"]}  # warm-start battles stay


def test_the_live_stream_gives_up_after_a_quiet_period(tmp_path):
    config = {k: getattr(TestConfig, k) for k in dir(TestConfig) if k.isupper()}
    config.update(
        ENGINE="real", BATTLE_RUNNER=lambda battle_id, store: None, LIVE_STREAM_TIMEOUT_S=0.3
    )
    client = create_app(config).test_client()
    battle_id = client.post("/api/battles", json={"task_id": 2, "agent_ids": [4, 5]}).get_json()[
        "battle_id"
    ]
    started = time.monotonic()
    assert client.get(f"/api/battles/{battle_id}/stream").get_data(as_text=True) == ""
    assert time.monotonic() - started < 3
    assert client.get(f"/api/battles/{battle_id}").get_json()["battle"]["status"] == "pending"


@pytest.mark.parametrize(
    ("arguments", "shown"),
    [
        ({"code": "print(1)"}, "print(1)"),
        ({"a": 1, "b": 2}, '{"a": 1, "b": 2}'),
        ("raw", "raw"),
        ({"n": 3}, '{"n": 3}'),
    ],
)
def test_display_arguments(arguments, shown):
    assert display_arguments(arguments) == shown
