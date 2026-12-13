"""Offline model clients (T-104). Neither one calls a network or needs a key.

`ScriptedModel` plays back a fixed list of responses, for tests. `MockModel` is a small
deterministic demo agent: it reads the conversation and answers in one of three styles, so a
battle between mock agents runs the real engine (loop, tools, judge) with no provider.
"""

from __future__ import annotations

import hashlib
import re
import time
from collections.abc import Callable

from src.agents.types import ModelResponse, ToolCall

MOCK_STYLES = ("solver", "guesser", "slow")
SLOW_DELAY_S = 1.0
# the argument name each tool takes (the schemas in src/agents/tools use the same names)
TOOL_ARGUMENT = {"python_exec": "code", "calculator": "expression", "file_read": "path"}
ARITHMETIC = re.compile(r"[\d.(][\d.\s+\-*/()%]*[\d)]")


def count_tokens(text: str) -> int:
    """Rough token count: one token per four characters, at least one."""
    return max(1, len(text) // 4)


def _message_text(messages: list[dict]) -> str:
    return "".join(str(m.get("content") or "") for m in messages)


class ScriptedModel:
    """Returns `responses` in order, one per call; a call past the end raises RuntimeError."""

    def __init__(
        self,
        responses: list[ModelResponse],
        delay_s: float = 0,
        name: str = "mock:scripted",
        sleep: Callable[[float], None] = time.sleep,
    ):
        self.name = name
        self._responses = list(responses)
        self._delay_s = delay_s
        self._sleep = sleep
        self.calls: list[list[dict]] = []  # the messages of every call, for assertions

    def complete(self, messages: list[dict], tools: list[dict]) -> ModelResponse:
        if len(self.calls) >= len(self._responses):
            raise RuntimeError(f"ScriptedModel has no response left for call {len(self.calls) + 1}")
        self.calls.append([dict(m) for m in messages])
        if self._delay_s:
            self._sleep(self._delay_s)
        return self._responses[len(self.calls) - 1]


class MockModel:
    """A deterministic demo agent.

    Styles: `solver` calls one tool, then answers from its output; `guesser` answers at once
    and is sometimes wrong; `slow` is `solver` with `SLOW_DELAY_S` of waiting per call.
    `solution` is the task's `solution` block from data/tasks.json (plan, steps, answer,
    wrong, guess); without it the mock works from the prompt alone.
    """

    def __init__(
        self,
        style: str = "solver",
        solution: dict | None = None,
        sleep: Callable[[float], None] = time.sleep,
    ):
        if style not in MOCK_STYLES:
            raise ValueError(f"style must be one of {MOCK_STYLES}, got {style!r}")
        self.style = style
        self.name = f"mock:{style}"
        self._solution = solution or {}
        self._sleep = sleep

    def complete(self, messages: list[dict], tools: list[dict]) -> ModelResponse:
        if self.style == "slow":
            self._sleep(SLOW_DELAY_S)
        offered = [t["function"]["name"] for t in tools]
        tool_outputs = [str(m.get("content") or "") for m in messages if m.get("role") == "tool"]
        prompt = next((str(m["content"]) for m in messages if m.get("role") == "user"), "")
        if self.style == "guesser":
            text = self._guess(prompt)
        elif tool_outputs:
            text = self._answer_from(tool_outputs[-1])
        else:
            call = self._pick_call(prompt, offered)
            if call is None:
                text = self._guess(prompt)
            else:
                plan = self._solution.get("plan") or f"I will use {call.name} to check this."
                return self._respond(messages, plan, [call])
        return self._respond(messages, text, [])

    def _respond(self, messages, text, calls):
        out = text + "".join(str(c.arguments) for c in calls)
        return ModelResponse(
            text=text,
            tool_calls=calls,
            input_tokens=count_tokens(_message_text(messages)),
            output_tokens=count_tokens(out),
        )

    def _pick_call(self, prompt: str, offered: list[str]) -> ToolCall | None:
        for step in self._solution.get("steps", []):
            if step.get("tool") in offered:
                argument = TOOL_ARGUMENT.get(step["tool"], "input")
                return ToolCall("call_1", step["tool"], {argument: step["arguments"]})
        expressions = [e.strip() for e in ARITHMETIC.findall(prompt) if re.search(r"[-+*/%]", e)]
        if expressions and "calculator" in offered:
            return ToolCall("call_1", "calculator", {"expression": max(expressions, key=len)})
        return None

    def _answer_from(self, output: str) -> str:
        if "answer" in self._solution:
            wrap = self._solution.get("wrap") or "The tool says {out}."
            return (
                f"{wrap.replace('{out}', output.strip())}\nFINAL ANSWER: {self._solution['answer']}"
            )
        lines = [line for line in output.strip().splitlines() if line.strip()]
        return f"FINAL ANSWER: {lines[-1].strip() if lines else output}"

    def _guess(self, prompt: str) -> str:
        """Answer without tools. With a solution, right one time in three (by prompt hash)."""
        if "answer" not in self._solution:
            return "I will go with my first instinct.\nFINAL ANSWER: 42"
        lucky = int(hashlib.sha256(prompt.encode()).hexdigest(), 16) % 3 == 0
        answer = self._solution["answer"] if lucky else self._solution.get("wrong", "42")
        guess = self._solution.get("guess") or "I will go with my first instinct."
        return f"{guess}\nFINAL ANSWER: {answer}"
