"""Offline model clients (T-104): ScriptedModel order and end, MockModel styles."""

import hashlib

import pytest

from src.agents.models import MockModel, ScriptedModel
from src.agents.models.mock import SLOW_DELAY_S, count_tokens
from src.agents.types import ModelClient, ModelResponse, ToolCall


def tools(*names):
    return [
        {"type": "function", "function": {"name": n, "description": "", "parameters": {}}}
        for n in names
    ]


def chat(prompt, *tool_outputs):
    messages = [{"role": "system", "content": "Be careful."}, {"role": "user", "content": prompt}]
    for output in tool_outputs:
        messages.append({"role": "tool", "tool_call_id": "call_1", "content": output})
    return messages


SOLUTION = {
    "plan": "Compute it in Python.",
    "steps": [{"tool": "python_exec", "arguments": "print(6 * 7)", "output": "42"}],
    "wrap": "The loop gives {out}.",
    "answer": "42",
    "wrong": "41",
    "guess": "Feels like 41.",
}


def test_scripted_model_returns_responses_in_order_then_raises():
    first = ModelResponse("one", [], 1, 1)
    second = ModelResponse(None, [ToolCall("call_1", "calculator", {"expression": "1+1"})], 2, 2)
    model = ScriptedModel([first, second])
    assert isinstance(model, ModelClient)
    assert model.complete(chat("q"), []) is first
    assert model.complete(chat("q", "2"), []) is second
    assert len(model.calls) == 2 and model.calls[1][-1]["content"] == "2"
    with pytest.raises(RuntimeError, match="no response left"):
        model.complete(chat("q"), [])


def test_scripted_model_waits_its_delay():
    waits = []
    model = ScriptedModel([ModelResponse("x", [], 1, 1)], delay_s=0.5, sleep=waits.append)
    model.complete(chat("q"), [])
    assert waits == [0.5]


def test_solver_calls_the_solution_tool_then_answers_from_its_output():
    model = MockModel("solver", SOLUTION)
    first = model.complete(chat("What is 6*7?"), tools("python_exec", "calculator"))
    assert first.text == "Compute it in Python."
    assert first.tool_calls == [ToolCall("call_1", "python_exec", {"code": "print(6 * 7)"})]
    second = model.complete(chat("What is 6*7?", "42\n"), tools("python_exec"))
    assert second.tool_calls == []
    assert second.text == "The loop gives 42.\nFINAL ANSWER: 42"
    assert first.input_tokens > 0 and second.output_tokens > 0


def test_solver_without_a_solution_uses_the_calculator_on_the_prompt():
    model = MockModel("solver")
    first = model.complete(chat("How much is (12 + 30) * 2 today?"), tools("calculator"))
    assert first.tool_calls[0].name == "calculator"
    assert first.tool_calls[0].arguments == {"expression": "(12 + 30) * 2"}
    second = model.complete(chat("x", "84"), tools("calculator"))
    assert second.text == "FINAL ANSWER: 84"


def test_solver_skips_tools_it_was_not_given():
    model = MockModel("solver", SOLUTION)
    response = model.complete(chat("Name a colour."), tools("calculator"))
    assert response.tool_calls == []
    assert "FINAL ANSWER:" in response.text


def test_guesser_answers_at_once_and_is_sometimes_wrong():
    model = MockModel("guesser", SOLUTION)
    answers = set()
    for n in range(12):
        prompt = f"question {n}"
        response = model.complete(chat(prompt), tools("python_exec"))
        assert response.tool_calls == []
        lucky = int(hashlib.sha256(prompt.encode()).hexdigest(), 16) % 3 == 0
        assert response.text.endswith("FINAL ANSWER: " + ("42" if lucky else "41"))
        answers.add(response.text)
    assert len(answers) == 2  # both right and wrong answers happen
    assert MockModel("guesser").complete(chat("q"), []).text.endswith("FINAL ANSWER: 42")


def test_slow_solver_waits_on_every_call():
    waits = []
    model = MockModel("slow", SOLUTION, sleep=waits.append)
    model.complete(chat("q"), tools("python_exec"))
    model.complete(chat("q", "42"), tools("python_exec"))
    assert waits == [SLOW_DELAY_S, SLOW_DELAY_S]
    assert model.name == "mock:slow"


def test_unknown_style_and_token_count():
    with pytest.raises(ValueError, match="style"):
        MockModel("genius")
    assert count_tokens("") == 1
    assert count_tokens("x" * 40) == 10
