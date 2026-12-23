"""The agent loop (T-204): model call, tool calls, repeat, until an answer or a limit.

`run_agent` never raises. Every path returns an `AgentResult`: `done` when the model answers
without asking for a tool, `limit` when a step, time or token cap is hit, `error` when the model
call fails (that one is also emitted as `agent_error`). Events carry no participant label; the
runner's `emit` adds it.
"""

from __future__ import annotations

import json
import logging
import re
import time
from collections.abc import Callable

from src.agents.tools import cap, schemas
from src.agents.types import (
    AgentResult,
    Emit,
    Limits,
    ModelClient,
    Tool,
    ToolCall,
    ToolContext,
    ToolResult,
)

log = logging.getLogger(__name__)

# What a spectator reads when a run breaks. The stream of a blind battle must not say which
# provider or model is behind a lane, so the detail stays in the server log.
STREAM_ERROR = "The model could not be reached. The agent stopped without an answer."

SYSTEM_PROMPT = (
    "You are a careful problem solver. Use tools when they help. End with `FINAL ANSWER: <answer>`."
)
FINAL_MARKER = re.compile(r"FINAL ANSWER\s*:\s*", re.IGNORECASE)


def final_answer(text: str | None) -> str | None:
    """The text after the last `FINAL ANSWER:` marker, or the whole text without one."""
    if not text or not text.strip():
        return None
    parts = FINAL_MARKER.split(text)
    answer = parts[-1].strip() if len(parts) > 1 else text.strip()
    return answer or None


def run_tool(tools: dict[str, Tool], call: ToolCall, ctx: ToolContext) -> ToolResult:
    """Run one tool call; an unknown tool, bad arguments or an exception is a failed result."""
    tool = tools.get(call.name)
    if tool is None:
        return ToolResult(False, f"Error: unknown tool {call.name!r}; use one of {sorted(tools)}")
    if not isinstance(call.arguments, dict):
        return ToolResult(False, "Error: the tool arguments must be a JSON object")
    try:
        result = tool.run(call.arguments, ctx)
    except Exception as err:  # a broken tool must not end the agent
        return ToolResult(False, f"Error: {call.name} failed: {type(err).__name__}: {err}")
    return ToolResult(bool(result.ok), cap(str(result.output)))


def _assistant_message(text: str | None, calls: list[ToolCall]) -> dict:
    message: dict = {"role": "assistant", "content": text}
    if calls:
        message["tool_calls"] = [
            {
                "id": c.id,
                "type": "function",
                "function": {"name": c.name, "arguments": json.dumps(c.arguments)},
            }
            for c in calls
        ]
    return message


def run_agent(
    model: ModelClient,
    tools: list[Tool],
    task_prompt: str,
    ctx: ToolContext,
    limits: Limits,
    emit: Emit,
    *,
    system_prompt: str = SYSTEM_PROMPT,
    clock: Callable[[], float] = time.monotonic,
) -> AgentResult:
    start = clock()
    state = {"steps": 0, "in": 0, "out": 0}

    def result(status, answer=None, error=None):
        return AgentResult(
            status=status,
            final_answer=answer,
            steps=state["steps"],
            input_tokens=state["in"],
            output_tokens=state["out"],
            duration_ms=max(0, int((clock() - start) * 1000)),
            error=error,
        )

    try:
        return _loop(
            model, tools, task_prompt, ctx, limits, emit, system_prompt, clock, start, state, result
        )
    except Exception as err:  # emit or anything else broke: still return a result
        log.exception("Agent run failed")
        return result("error", error=f"{type(err).__name__}: {err}")


def _loop(model, tools, task_prompt, ctx, limits, emit, system_prompt, clock, start, state, result):
    def out_of_time():
        return clock() - start >= limits.max_seconds

    def time_limit():
        return result("limit", error=f"Stopped at the {limits.max_seconds:g} s time limit")

    by_name = {t.name: t for t in tools}
    tool_schemas = schemas(tools)
    messages = [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": task_prompt},
    ]
    while True:
        if state["steps"] >= limits.max_steps:
            return result("limit", error=f"Stopped at the {limits.max_steps}-step limit")
        if out_of_time():
            return time_limit()
        try:
            response = model.complete(messages, tool_schemas)
        except Exception as err:
            message = f"Model call failed: {type(err).__name__}: {err}"
            log.warning(message)
            emit("agent_error", {"error": STREAM_ERROR})
            return result("error", error=message)
        state["steps"] += 1
        state["in"] += max(0, int(response.input_tokens))
        state["out"] += max(0, int(response.output_tokens))
        step = state["steps"]
        emit(
            "model_call",
            {
                "step": step,
                "input_tokens": state["in"],
                "output_tokens": state["out"],
                "text": response.text,
            },
        )
        # checked before the answer is accepted: a reply past a cap does not count
        if out_of_time():
            return time_limit()
        if state["in"] + state["out"] > limits.max_tokens:
            return result("limit", error=f"Stopped at the {limits.max_tokens}-token limit")
        if not response.tool_calls:
            return result("done", answer=final_answer(response.text))
        messages.append(_assistant_message(response.text, response.tool_calls))
        for call in response.tool_calls:
            if out_of_time():
                return time_limit()
            emit("tool_call", {"step": step, "tool": call.name, "arguments": call.arguments})
            outcome = run_tool(by_name, call, ctx)
            emit(
                "tool_result",
                {"step": step, "tool": call.name, "ok": outcome.ok, "output": outcome.output},
            )
            messages.append({"role": "tool", "tool_call_id": call.id, "content": outcome.output})
