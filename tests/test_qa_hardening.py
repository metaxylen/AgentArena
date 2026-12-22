"""Regression tests for QA-discovered edge cases across tools, judge, client, and API."""

from __future__ import annotations

from types import SimpleNamespace as NS

import pytest

from src.agents.judge import JUDGE_UNAVAILABLE, judge_battle, parse_verdicts
from src.agents.models.mock import ScriptedModel
from src.agents.models.openai_compat import OpenAICompatModel
from src.agents.tools.calculator import Calculator
from src.agents.tools.python_exec import PythonExec
from src.agents.types import ModelResponse, ToolContext


def test_python_exec_handles_utf8_unicode_output_on_every_os():
    tool = PythonExec()
    ctx = ToolContext(task_files_dir=None, timeout_s=5.0)
    result = tool.run({"code": "print('Sonuç: π ≈ 3.14 ✓')"}, ctx)
    assert result.ok
    assert "Sonuç: π ≈ 3.14 ✓" in result.output


@pytest.mark.parametrize("expr", ["(-1)**0.5", "(-2)**0.5", "abs((-1)**0.5)", "1e308 * 10"])
def test_calculator_refuses_complex_and_non_finite_results(expr):
    tool = Calculator()
    ctx = ToolContext(task_files_dir=None, timeout_s=5.0)
    result = tool.run({"expression": expr}, ctx)
    assert not result.ok
    assert result.output.startswith("Error:")


@pytest.mark.parametrize(
    "payload",
    [
        '{"verdicts": [{"label": "A", "score": "NaN", "reason": "bad"}]}',
        '{"verdicts": [{"label": "A", "score": "Infinity", "reason": "bad"}]}',
        '{"verdicts": [{"label": "A", "score": "-Infinity", "reason": "bad"}]}',
        '{"verdicts": [{"label": "A", "score": true, "reason": "bool"}]}',
        '{"verdicts": [{"label": "A", "score": false, "reason": "bool"}]}',
    ],
)
def test_judge_rejects_non_finite_and_boolean_scores(payload):
    assert parse_verdicts(payload, {"A"}) is None
    model = ScriptedModel(
        [
            ModelResponse(text=payload, tool_calls=[], input_tokens=5, output_tokens=5),
            ModelResponse(text=payload, tool_calls=[], input_tokens=5, output_tokens=5),
        ]
    )
    verdicts = judge_battle({"check_type": "judge_only", "prompt": "P"}, {"A": "ans"}, model)
    assert verdicts[0].judge_score is None
    assert verdicts[0].reason == JUDGE_UNAVAILABLE


def test_judge_normalizes_null_reason_to_empty_string():
    parsed = parse_verdicts('{"verdicts": [{"label": "A", "score": 8, "reason": null}]}', {"A"})
    assert parsed == {"A": (8.0, "")}


@pytest.mark.parametrize(
    "reply",
    [
        NS(choices=[], usage=None),
        NS(choices=None, usage=None),
        NS(choices=[NS(message=None)], usage=None),
    ],
)
def test_openai_compat_raises_clear_error_on_empty_completion(reply):
    fake = NS(chat=NS(completions=NS(create=lambda **kw: reply)))
    model = OpenAICompatModel("http://x/v1", "k", "deepseek/deepseek-r1-0528", client=fake)
    with pytest.raises(RuntimeError, match="no completion message"):
        model.complete([{"role": "user", "content": "hi"}], [])


@pytest.mark.parametrize("speed", ["nan", "NaN", "inf", "-inf", "Infinity"])
def test_stream_rejects_non_finite_speed(client, speed):
    bid = client.post("/api/battles", json={"task_id": 1, "agent_ids": [1, 2]}).get_json()[
        "battle_id"
    ]
    resp = client.get(f"/api/battles/{bid}/stream?speed={speed}")
    assert resp.status_code == 400
    assert resp.get_json()["error"]["code"] == "bad_request"


def test_register_rejects_whitespace_only_password(client):
    csrf = client.get("/api/auth/me").get_json()["csrf_token"]
    resp = client.post(
        "/api/auth/register",
        json={"username": "space_tester", "password": "        "},
        headers={"X-CSRFToken": csrf},
    )
    assert resp.status_code == 400
    assert resp.get_json()["error"]["code"] == "bad_request"
