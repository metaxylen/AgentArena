"""Contract tests for src/agents/types.py, docs/contracts.md and the sample stream (T-103).

The expected names below are copied from docs/plan/PLAN.md sections 8 and 9, on purpose
not imported from the code under test, so a renamed field fails here.
"""

import dataclasses
import json
import re
from pathlib import Path

import pytest

from src.agents import types as t

ROOT = Path(__file__).resolve().parent.parent
FIXTURE = ROOT / "tests" / "fixtures" / "sample_stream.json"
CONTRACTS_MD = ROOT / "docs" / "contracts.md"

# PLAN.md 9.3, table order and payload fields.
PLAN_EVENT_FIELDS = {
    "battle_started": ("participant_label", "task_title", "labels"),
    "agent_started": ("participant_label",),
    "model_call": ("participant_label", "step", "input_tokens", "output_tokens", "text"),
    "tool_call": ("participant_label", "step", "tool", "arguments"),
    "tool_result": ("participant_label", "step", "tool", "ok", "output"),
    "agent_finished": (
        "participant_label",
        "status",
        "final_answer",
        "steps",
        "duration_ms",
        "cost_usd",
    ),
    "agent_error": ("participant_label", "error"),
    "judging_started": ("participant_label",),
    "judge_result": ("participant_label", "verdicts", "winner_label"),
    "battle_finished": ("participant_label", "status", "winner_label"),
}
BATTLE_LEVEL = {"battle_started", "judging_started", "judge_result", "battle_finished"}


def field_names(cls):
    return [f.name for f in dataclasses.fields(cls)]


# --- 9.1 engine types -------------------------------------------------------------------


def test_dataclass_fields_match_plan_9_1():
    assert field_names(t.ToolCall) == ["id", "name", "arguments"]
    assert field_names(t.ModelResponse) == ["text", "tool_calls", "input_tokens", "output_tokens"]
    assert field_names(t.ToolResult) == ["ok", "output"]
    assert field_names(t.ToolContext) == ["task_files_dir", "timeout_s"]
    assert field_names(t.Limits) == ["max_steps", "max_seconds", "max_tokens"]
    assert field_names(t.AgentResult) == [
        "status",
        "final_answer",
        "steps",
        "input_tokens",
        "output_tokens",
        "duration_ms",
        "error",
    ]
    assert field_names(t.Verdict) == ["label", "check_passed", "judge_score", "reason"]


def test_limits_defaults_match_plan():
    limits = t.Limits()
    assert (limits.max_steps, limits.max_seconds, limits.max_tokens) == (8, 90, 20_000)


def test_tool_output_limit_is_4000_chars():
    assert t.TOOL_OUTPUT_LIMIT == 4000


def test_a_plain_class_satisfies_model_client_and_tool_protocols():
    class FakeModel:
        name = "mock:echo"

        def complete(self, messages, tools):
            return t.ModelResponse(None, [], 0, 0)

    class FakeTool:
        name = "calculator"
        description = "Evaluate arithmetic"

        def __init__(self):
            self.parameters = {"type": "object", "properties": {}}

        def run(self, arguments, ctx):
            return t.ToolResult(True, "4")

    assert isinstance(FakeModel(), t.ModelClient)
    assert isinstance(FakeTool(), t.Tool)
    assert not isinstance(object(), t.ModelClient)
    assert not isinstance(object(), t.Tool)


# --- 9.3 event types --------------------------------------------------------------------


def test_event_types_match_plan_9_3_in_order():
    assert t.EVENT_TYPES == tuple(PLAN_EVENT_FIELDS)


def test_event_fields_table_matches_plan_9_3():
    assert {k: tuple(v) for k, v in t.EVENT_FIELDS.items()} == PLAN_EVENT_FIELDS


# --- sample stream ----------------------------------------------------------------------


@pytest.fixture(scope="module")
def stream():
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


def test_every_event_has_a_known_type_and_its_required_fields(stream):
    assert stream, "sample stream is empty"
    for i, event in enumerate(stream):
        assert event["type"] in t.EVENT_TYPES, f"event {i}: unknown type {event['type']!r}"
        missing = [f for f in PLAN_EVENT_FIELDS[event["type"]] if f not in event["payload"]]
        assert not missing, f"event {i} ({event['type']}): missing {missing}"


def test_event_ids_are_list_indexes(stream):
    assert [e["id"] for e in stream] == list(range(len(stream)))


def test_stream_uses_every_event_type(stream):
    assert {e["type"] for e in stream} == set(t.EVENT_TYPES)


def test_battle_level_events_have_null_label_and_agent_events_a_real_one(stream):
    labels = set(stream[0]["payload"]["labels"])
    assert len(labels) == 2
    for e in stream:
        label = e["payload"]["participant_label"]
        if e["type"] in BATTLE_LEVEL:
            assert label is None, e["type"]
        else:
            assert label in labels, e["type"]


def test_stream_starts_and_ends_like_a_battle(stream):
    assert stream[0]["type"] == "battle_started"
    assert stream[-1]["type"] == "battle_finished"
    assert [e["type"] for e in stream].count("battle_started") == 1
    assert [e["type"] for e in stream].count("battle_finished") == 1


def test_timestamps_never_go_backwards(stream):
    stamps = [e["created_at"] for e in stream]
    assert stamps == sorted(stamps)


def test_each_tool_call_is_answered_by_a_tool_result_with_same_step_and_tool(stream):
    for i, e in enumerate(stream):
        if e["type"] != "tool_call":
            continue
        p = e["payload"]
        assert isinstance(p["arguments"], dict)
        answers = [
            r
            for r in stream[i + 1 :]
            if r["type"] == "tool_result"
            and r["payload"]["participant_label"] == p["participant_label"]
            and r["payload"]["step"] == p["step"]
        ]
        assert answers, f"no tool_result for event {i}"
        assert answers[0]["payload"]["tool"] == p["tool"]


def test_agent_ends_with_finished_or_error_never_both(stream):
    for label in stream[0]["payload"]["labels"]:
        ends = [
            e["type"]
            for e in stream
            if e["payload"]["participant_label"] == label
            and e["type"] in ("agent_finished", "agent_error")
        ]
        assert len(ends) == 1, f"agent {label}: {ends}"
    for e in stream:
        if e["type"] == "agent_finished":
            assert e["payload"]["status"] in ("done", "limit")


def test_judge_result_has_one_verdict_per_agent_and_a_valid_winner(stream):
    labels = set(stream[0]["payload"]["labels"])
    result = next(e for e in stream if e["type"] == "judge_result")["payload"]
    assert {v["label"] for v in result["verdicts"]} == labels
    for v in result["verdicts"]:
        assert set(v) == {"label", "check_passed", "judge_score", "reason", "final_score"}
    assert result["winner_label"] in labels | {None}


# --- docs/contracts.md must show the same data as the fixture ---------------------------


def json_block_after(heading: str):
    text = CONTRACTS_MD.read_text(encoding="utf-8")
    start = text.index(heading)
    match = re.search(r"```json\n(.*?)\n```", text[start:], re.DOTALL)
    assert match, f"no json block after {heading!r}"
    return json.loads(match.group(1))


def test_contracts_md_sample_stream_equals_the_fixture(stream):
    assert json_block_after("## Sample stream") == stream


def test_contracts_md_sample_battle_response_has_the_section_8_shape():
    body = json_block_after("## Sample `GET /api/battles/<id>` response")
    assert set(body) == {"battle", "participants", "last_event_id"}
    assert set(body["battle"]) == {
        "id",
        "status",
        "task",
        "created_at",
        "finished_at",
        "winner_label",
        "voted",
    }
    assert set(body["battle"]["task"]) == {"id", "title", "category"}
    for p in body["participants"]:
        assert set(p) == {
            "id",
            "label",
            "status",
            "steps",
            "input_tokens",
            "output_tokens",
            "cost_usd",
            "duration_ms",
            "final_answer",
            "score",
            "display_name",
            "model",
        }
