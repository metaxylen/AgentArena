"""The agent loop (T-204), driven by ScriptedModel and small fake tools."""

import pytest

from src.agents.base import STREAM_ERROR, SYSTEM_PROMPT, final_answer, run_agent
from src.agents.models import MockModel, ScriptedModel
from src.agents.tools import get_tools
from src.agents.types import Limits, ModelResponse, ToolCall, ToolContext, ToolResult

CTX = ToolContext(task_files_dir=None, timeout_s=5)


class Echo:
    name = "echo"
    description = "Echo the text."
    parameters = {"type": "object", "properties": {"text": {"type": "string"}}}

    def run(self, arguments, ctx):
        return ToolResult(True, "echo: " + arguments.get("text", ""))


class Broken(Echo):
    name = "broken"

    def run(self, arguments, ctx):
        raise OSError("disk on fire")


def say(text, tokens=10):
    return ModelResponse(text, [], tokens, tokens)


def calls(*pairs, text=None, tokens=10):
    tool_calls = [ToolCall(f"call_{n}", name, args) for n, (name, args) in enumerate(pairs, 1)]
    return ModelResponse(text, tool_calls, tokens, tokens)


def run(model, tools=None, limits=None, clock=None):
    tools = [Echo()] if tools is None else tools
    events = []
    kwargs = {"clock": clock} if clock else {}
    result = run_agent(
        model,
        list(tools),
        "What is 2+2?",
        CTX,
        limits or Limits(),
        lambda kind, payload: events.append((kind, payload)),
        **kwargs,
    )
    return result, events


def kinds(events):
    return [k for k, _ in events]


def test_direct_answer():
    model = ScriptedModel([say("Easy.\nFINAL ANSWER: 4")])
    result, events = run(model)
    assert result.status == "done" and result.final_answer == "4"
    assert (result.steps, result.input_tokens, result.output_tokens) == (1, 10, 10)
    assert result.error is None
    assert kinds(events) == ["model_call"]
    assert events[0][1] == {
        "step": 1,
        "input_tokens": 10,
        "output_tokens": 10,
        "text": "Easy.\nFINAL ANSWER: 4",
    }
    assert model.calls[0][0] == {"role": "system", "content": SYSTEM_PROMPT}
    assert model.calls[0][1] == {"role": "user", "content": "What is 2+2?"}


def test_one_tool_round():
    model = ScriptedModel(
        [calls(("echo", {"text": "hi"}), text="Let me check."), say("FINAL ANSWER: hi")]
    )
    result, events = run(model)
    assert result.status == "done" and result.final_answer == "hi" and result.steps == 2
    assert kinds(events) == ["model_call", "tool_call", "tool_result", "model_call"]
    assert events[1][1] == {"step": 1, "tool": "echo", "arguments": {"text": "hi"}}
    assert events[2][1] == {"step": 1, "tool": "echo", "ok": True, "output": "echo: hi"}
    assert events[3][1]["input_tokens"] == 20  # totals so far
    second = model.calls[1]
    assert second[2]["role"] == "assistant"
    assert second[2]["tool_calls"][0]["function"] == {"name": "echo", "arguments": '{"text": "hi"}'}
    assert second[3] == {"role": "tool", "tool_call_id": "call_1", "content": "echo: hi"}


def test_two_tools_in_one_response():
    model = ScriptedModel(
        [calls(("echo", {"text": "a"}), ("echo", {"text": "b"})), say("FINAL ANSWER: ab")]
    )
    result, events = run(model)
    assert result.final_answer == "ab"
    assert kinds(events) == [
        "model_call",
        "tool_call",
        "tool_result",
        "tool_call",
        "tool_result",
        "model_call",
    ]
    assert [m["role"] for m in model.calls[1]][-2:] == ["tool", "tool"]


def test_unknown_tool_is_a_failed_result_and_the_loop_goes_on():
    model = ScriptedModel([calls(("rm_rf", {})), say("FINAL ANSWER: 4")])
    result, events = run(model)
    assert result.status == "done"
    assert events[2][1]["ok"] is False and "unknown tool" in events[2][1]["output"]


def test_tool_exception_and_bad_arguments_are_failed_results():
    model = ScriptedModel([calls(("broken", {}), ("echo", "not a dict")), say("FINAL ANSWER: 4")])
    result, events = run(model, tools=(Echo(), Broken()))
    assert result.status == "done"
    outputs = [p for k, p in events if k == "tool_result"]
    assert "OSError: disk on fire" in outputs[0]["output"] and not outputs[0]["ok"]
    assert "JSON object" in outputs[1]["output"]


def test_max_steps():
    model = ScriptedModel([calls(("echo", {"text": "x"}))] * 3)
    result, _ = run(model, limits=Limits(max_steps=3))
    assert result.status == "limit" and result.final_answer is None
    assert result.steps == 3 and "3-step" in result.error


def test_max_tokens():
    model = ScriptedModel([calls(("echo", {"text": "x"}), tokens=600)])
    result, events = run(model, limits=Limits(max_tokens=1000))
    assert result.status == "limit" and "1000-token" in result.error
    assert kinds(events) == ["model_call"]  # the tool is not run after the cap


def test_time_limit_with_a_fake_clock():
    now = [0.0]

    def clock():
        return now[0]

    class Slow(Echo):
        def run(self, arguments, ctx):
            now[0] += 60
            return super().run(arguments, ctx)

    model = ScriptedModel([calls(("echo", {"text": "x"}))] * 3)
    result, _ = run(model, tools=(Slow(),), limits=Limits(max_seconds=90), clock=clock)
    assert result.status == "limit" and "90 s" in result.error
    assert result.steps == 2 and result.duration_ms == 120_000


def test_model_exception_is_an_error_result_and_event():
    model = ScriptedModel([])  # raises on the first call
    result, events = run(model)
    assert result.status == "error" and result.steps == 0
    assert "Model call failed: RuntimeError" in result.error
    assert events == [("agent_error", {"error": STREAM_ERROR})]  # no provider detail


def test_missing_marker_uses_the_whole_text():
    result, _ = run(ScriptedModel([say("  The answer is 4.  ")]))
    assert result.final_answer == "The answer is 4."


def test_a_broken_emit_still_returns_a_result():
    def emit(kind, payload):
        raise ValueError("stream closed")

    result = run_agent(ScriptedModel([say("4")]), [], "q", CTX, Limits(), emit)
    assert result.status == "error" and "stream closed" in result.error


@pytest.mark.parametrize(
    ("text", "answer"),
    [
        ("FINAL ANSWER: 4", "4"),
        ("x\nfinal answer : 7 apples\n", "7 apples"),
        ("FINAL ANSWER: 1\nFINAL ANSWER: 2", "2"),
        ("FINAL ANSWER:", None),
        (None, None),
        ("   ", None),
    ],
)
def test_final_answer(text, answer):
    assert final_answer(text) == answer


def test_mock_solver_with_the_real_calculator():
    result, events = run(MockModel("solver"), tools=get_tools(["calculator"]))
    assert result.status == "done" and result.final_answer == "4"
    assert [p["output"] for k, p in events if k == "tool_result"] == ["4"]
