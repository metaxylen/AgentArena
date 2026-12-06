"""Frozen engine contracts (PLAN.md section 9, explained in docs/contracts.md).

Standard library only. Changing anything here needs a PR that updates docs/contracts.md,
tests/fixtures/sample_stream.json and every caller together, approved by ALP.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from pathlib import Path
from types import MappingProxyType
from typing import TYPE_CHECKING, Literal, Protocol, runtime_checkable

if TYPE_CHECKING:
    from src.api.store import Store

# Tools cut their output at this many characters and append "[truncated]".
TOOL_OUTPUT_LIMIT = 4000


# --- 9.1 engine types -------------------------------------------------------------------


@dataclass
class ToolCall:
    id: str  # provider's call id, or "call_<n>" from the mock
    name: str  # tool name, e.g. "python_exec"
    arguments: dict  # already parsed from JSON


@dataclass
class ModelResponse:
    text: str | None  # final or intermediate text; None when only tool calls
    tool_calls: list[ToolCall]
    input_tokens: int
    output_tokens: int


@runtime_checkable
class ModelClient(Protocol):
    name: str  # "gemini:gemini-flash-latest", "mock:echo"

    def complete(self, messages: list[dict], tools: list[dict]) -> ModelResponse:
        """messages: OpenAI chat shape; tools: OpenAI function shape."""
        ...


@dataclass
class ToolResult:
    ok: bool
    output: str  # capped at TOOL_OUTPUT_LIMIT chars, "[truncated]" appended when cut


@dataclass
class ToolContext:
    task_files_dir: Path | None  # only folder file_reader may read
    timeout_s: float


@runtime_checkable
class Tool(Protocol):
    name: str
    description: str
    parameters: dict  # JSON Schema

    def run(self, arguments: dict, ctx: ToolContext) -> ToolResult: ...


@dataclass
class Limits:
    max_steps: int = 8
    max_seconds: float = 90
    max_tokens: int = 20_000


@dataclass
class AgentResult:
    status: Literal["done", "error", "limit"]
    final_answer: str | None
    steps: int
    input_tokens: int
    output_tokens: int
    duration_ms: int
    error: str | None


Emit = Callable[[str, dict], None]  # emit(event_type, payload)

# run_agent(model, tools, task_prompt, ctx, limits, emit) -> AgentResult lives in
# src/agents/base.py (T-204); its signature is in docs/contracts.md.


# --- 9.2 runner and judge entry points --------------------------------------------------


@dataclass
class Verdict:
    label: str
    check_passed: bool | None
    judge_score: float | None
    reason: str


# src/agents/runner.py: start_battle(battle_id, store) -> None. Stored at
# app.config["BATTLE_RUNNER"] so tests can swap in a fake.
BattleRunner = Callable[[int, "Store"], None]

# src/agents/judge.py: judge_battle(task, answers, judge_model) -> list[Verdict].
JudgeBattle = Callable[[dict, dict[str, str | None], ModelClient | None], list[Verdict]]


# --- 9.3 event types --------------------------------------------------------------------

EVENT_TYPES = (
    "battle_started",
    "agent_started",
    "model_call",
    "tool_call",
    "tool_result",
    "agent_finished",
    "agent_error",
    "judging_started",
    "judge_result",
    "battle_finished",
)

# Required payload fields per event type. Every payload carries participant_label,
# which is None for battle-level events. Read-only: this is a frozen contract.
EVENT_FIELDS: Mapping[str, tuple[str, ...]] = MappingProxyType(
    {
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
)
