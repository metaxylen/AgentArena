# Contracts

These interfaces are **frozen** (PLAN.md section 9). Backend (DORUK), frontend (YIGIT) and engine (ALP) are built against this page. Changing anything here needs one PR that updates this file, `src/agents/types.py`, `tests/fixtures/sample_stream.json` and every caller together, approved by ALP.

Sources of truth, in order: `src/agents/types.py` (code), this file (explanation and samples), `docs/plan/PLAN.md` section 9 (origin). `tests/test_types.py` checks that the code, the sample stream and the samples below agree.

## Engine types (`src/agents/types.py`)

| Type | Fields | Meaning |
|---|---|---|
| `ToolCall` | `id: str`, `name: str`, `arguments: dict` | One tool request from the model. `id` is the provider's call id, or `call_<n>` from the mock. `arguments` is already parsed from JSON. |
| `ModelResponse` | `text: str \| None`, `tool_calls: list[ToolCall]`, `input_tokens: int`, `output_tokens: int` | One model answer. `text` is `None` when the model only asked for tools. |
| `ModelClient` (Protocol) | `name: str`, `complete(messages, tools) -> ModelResponse` | `name` looks like `gemini:gemini-flash-latest` or `mock:echo`. `messages` use the OpenAI chat shape (`role` is `system`, `user`, `assistant` or `tool`). `tools` use the OpenAI function shape `{"type":"function","function":{"name","description","parameters"}}`. |
| `ToolResult` | `ok: bool`, `output: str` | `output` is cut at `TOOL_OUTPUT_LIMIT` (4000) characters, with `[truncated]` appended when cut. |
| `Tool` (Protocol) | `name`, `description`, `parameters` (JSON Schema), `run(arguments, ctx) -> ToolResult` | A tool the agent may call. |
| `ToolContext` | `task_files_dir: Path \| None`, `timeout_s: float` | `task_files_dir` is the only folder `file_reader` may read. |
| `Limits` | `max_steps=8`, `max_seconds=90`, `max_tokens=20_000` | Hard caps for one agent. |
| `AgentResult` | `status` (`done`, `error`, `limit`), `final_answer`, `steps`, `input_tokens`, `output_tokens`, `duration_ms`, `error` | What `run_agent` returns. |
| `Emit` | `Callable[[str, dict], None]` | `emit(event_type, payload)`: appends one event to the battle's list. |
| `Verdict` | `label`, `check_passed: bool \| None`, `judge_score: float \| None`, `reason` | One judge verdict (section 9.2). Defined in `types.py`; `judge.py` imports it. |

Functions with a fixed signature, implemented in later tasks:

```python
# src/agents/base.py (T-204)
def run_agent(
    model: ModelClient,
    tools: list[Tool],
    task_prompt: str,
    ctx: ToolContext,
    limits: Limits,
    emit: Emit,
) -> AgentResult: ...


# src/agents/runner.py (T-301): returns at once, the work runs in threads.
# The backend calls it through app.config["BATTLE_RUNNER"], so tests can pass a fake.
def start_battle(battle_id: int, store: Store) -> None: ...


# src/agents/judge.py (T-401)
def judge_battle(
    task: dict, answers: dict[str, str | None], judge_model: ModelClient | None
) -> list[Verdict]: ...
```

`types.py` also exports `BattleRunner` and `JudgeBattle` (type aliases of the two entry points), `EVENT_TYPES` and `EVENT_FIELDS`.

## Tools (`src/agents/tools/`, stretch engine)

| Name | Argument | Does |
|---|---|---|
| `calculator` | `expression` | Arithmetic by walking Python's `ast`; nothing else runs. |
| `file_read` | `path` | Reads a text file inside `ToolContext.task_files_dir`; `.` lists the files. |
| `python_exec` | `code` | Runs the code in a separate Python process (see below). |

**`python_exec` is not a security sandbox.** It runs the model's code as the same user as the app, in a fresh temporary folder, with an empty environment (no API keys), a timeout that kills the process group, and on Unix CPU, memory and file-size limits. It cannot stop the code from opening network connections or reading files the user can read. Run the app on localhost only and never expose it on a public network.

## Event types

Every SSE message is `id: <index of the event in the battle's list>`, `event: <type>`, `data: <payload as JSON>`. Every payload has `participant_label`; it is `null` for battle-level events (`battle_started`, `judging_started`, `judge_result`, `battle_finished`).

| type | payload fields | Frontend shows |
|---|---|---|
| `battle_started` | `participant_label` (null), `task_title`, `labels` | header, columns |
| `agent_started` | `participant_label` | column turns "running", timer starts |
| `model_call` | `participant_label`, `step`, `input_tokens`, `output_tokens`, `text` (may be null) | "Thinking" card with text, token counters |
| `tool_call` | `participant_label`, `step`, `tool`, `arguments` (object) | "Calls `tool`" card with arguments |
| `tool_result` | `participant_label`, `step`, `tool`, `ok`, `output` | output block, red if `ok` is false |
| `agent_finished` | `participant_label`, `status` (`done` or `limit`), `final_answer`, `steps`, `duration_ms`, `cost_usd` | final answer card, column done |
| `agent_error` | `participant_label`, `error` | error card, column red |
| `judging_started` | `participant_label` (null) | "Judging..." banner |
| `judge_result` | `participant_label` (null), `verdicts`: list of `{label, check_passed, judge_score, reason, final_score}`, `winner_label` (null on a tie) | score panel, winner highlight, vote buttons |
| `battle_finished` | `participant_label` (null), `status`, `winner_label` | stream closes |

Rules the sample stream follows (and the engine must too):

- **`step`** counts one agent's actions from 1: every `model_call` and every `tool_call` takes the next number, and a `tool_result` carries the number of the `tool_call` it answers. `agent_finished.steps` is the highest step used. This is how the frontend prototype counts, and `Limits.max_steps` caps it.
- **An agent ends with exactly one** of `agent_finished` (status `done` or `limit`) or `agent_error` (status `error`), never both.
- **A failing tool is not an agent error**: it is a `tool_result` with `ok: false`, and the agent carries on. `agent_error` is for a run that ends without an answer (model failure, crash).
- `judge_result.verdicts` has one entry per label, also for an agent that errored (`check_passed` false, `judge_score` null, `final_score` 0). `final_score` comes from the scoring service (PLAN.md section 10).
- **`duration_ms`** is the time in milliseconds from this agent's own `agent_started` to its own `agent_finished` or `agent_error` (not from `battle_started`). Agent A in the sample: 10:00:00.120 to 10:00:02.680 is 2560.
- **An errored agent's numbers** (`steps`, `duration_ms`, `input_tokens`, `output_tokens`) are not in the `agent_error` event; the backend takes them from the `AgentResult` that `run_agent` returns, and stores them on the participant.
- The event's `id` is its index in the list (0, 1, 2...), which is also the SSE `id:` and what `Last-Event-ID` refers to.

## Sample stream

A 2-agent battle on a math task. Agent A computes the answer with `python_exec` and wins. Agent B calls `calculator` with `^` (not allowed), gets a failed `tool_result`, and then its model call fails with a rate limit, so it ends with `agent_error`. Each entry is `{id, type, created_at, payload}`: the `id` and `type` become the SSE `id:` and `event:` lines, the `payload` is the `data:` line. The same list is in `tests/fixtures/sample_stream.json`.

```json
[
  {
    "id": 0,
    "type": "battle_started",
    "created_at": "2026-12-05T10:00:00.000Z",
    "payload": {
      "participant_label": null,
      "task_title": "Compound Interest & Early Payoff",
      "labels": [
        "A",
        "B"
      ]
    }
  },
  {
    "id": 1,
    "type": "agent_started",
    "created_at": "2026-12-05T10:00:00.120Z",
    "payload": {
      "participant_label": "A"
    }
  },
  {
    "id": 2,
    "type": "agent_started",
    "created_at": "2026-12-05T10:00:00.140Z",
    "payload": {
      "participant_label": "B"
    }
  },
  {
    "id": 3,
    "type": "model_call",
    "created_at": "2026-12-05T10:00:00.920Z",
    "payload": {
      "participant_label": "A",
      "step": 1,
      "input_tokens": 132,
      "output_tokens": 48,
      "text": "Let me compute the exact amortization schedule in Python: monthly rate r = 0.066 / 12 = 0.0055, iterate 24 payments of $520."
    }
  },
  {
    "id": 4,
    "type": "model_call",
    "created_at": "2026-12-05T10:00:00.980Z",
    "payload": {
      "participant_label": "B",
      "step": 1,
      "input_tokens": 140,
      "output_tokens": 52,
      "text": null
    }
  },
  {
    "id": 5,
    "type": "tool_call",
    "created_at": "2026-12-05T10:00:01.150Z",
    "payload": {
      "participant_label": "A",
      "step": 2,
      "tool": "python_exec",
      "arguments": {
        "code": "bal = 24000.0\nr = 0.066 / 12\nfor _ in range(24):\n    bal = bal * (1 + r) - 520.0\nprint(f'{bal:.2f}')"
      }
    }
  },
  {
    "id": 6,
    "type": "tool_call",
    "created_at": "2026-12-05T10:00:01.200Z",
    "payload": {
      "participant_label": "B",
      "step": 2,
      "tool": "calculator",
      "arguments": {
        "expression": "24000 * (1 + 0.0055) ^ 24 - 520 * ((1 + 0.0055) ^ 24 - 1) / 0.0055"
      }
    }
  },
  {
    "id": 7,
    "type": "tool_result",
    "created_at": "2026-12-05T10:00:01.310Z",
    "payload": {
      "participant_label": "B",
      "step": 2,
      "tool": "calculator",
      "ok": false,
      "output": "Error: '^' is not allowed. Use '**' for powers."
    }
  },
  {
    "id": 8,
    "type": "tool_result",
    "created_at": "2026-12-05T10:00:01.710Z",
    "payload": {
      "participant_label": "A",
      "step": 2,
      "tool": "python_exec",
      "ok": true,
      "output": "14074.56"
    }
  },
  {
    "id": 9,
    "type": "model_call",
    "created_at": "2026-12-05T10:00:02.310Z",
    "payload": {
      "participant_label": "A",
      "step": 3,
      "input_tokens": 196,
      "output_tokens": 34,
      "text": "The loop gives 14074.56 after 24 monthly compounding cycles. FINAL ANSWER: $14,074.56"
    }
  },
  {
    "id": 10,
    "type": "agent_finished",
    "created_at": "2026-12-05T10:00:02.680Z",
    "payload": {
      "participant_label": "A",
      "status": "done",
      "final_answer": "$14,074.56",
      "steps": 3,
      "duration_ms": 2560,
      "cost_usd": 0.0006
    }
  },
  {
    "id": 11,
    "type": "agent_error",
    "created_at": "2026-12-05T10:00:03.050Z",
    "payload": {
      "participant_label": "B",
      "error": "Model call failed: provider returned HTTP 429 (rate limit). The agent stopped without an answer."
    }
  },
  {
    "id": 12,
    "type": "judging_started",
    "created_at": "2026-12-05T10:00:03.400Z",
    "payload": {
      "participant_label": null
    }
  },
  {
    "id": 13,
    "type": "judge_result",
    "created_at": "2026-12-05T10:00:04.200Z",
    "payload": {
      "participant_label": null,
      "verdicts": [
        {
          "label": "A",
          "check_passed": true,
          "judge_score": 10.0,
          "reason": "Exact numeric match (14074.56). Verified with python_exec in 3 steps.",
          "final_score": 100.0
        },
        {
          "label": "B",
          "check_passed": false,
          "judge_score": null,
          "reason": "No answer: the agent stopped on a model error.",
          "final_score": 0.0
        }
      ],
      "winner_label": "A"
    }
  },
  {
    "id": 14,
    "type": "battle_finished",
    "created_at": "2026-12-05T10:00:04.300Z",
    "payload": {
      "participant_label": null,
      "status": "finished",
      "winner_label": "A"
    }
  }
]
```

## Sample `GET /api/battles/<id>` response

The same battle after the last event, for a visitor who has not voted yet: `display_name` and `model` stay `null` until the visitor has voted (blind voting). `last_event_id` is the index of the newest event (`-1` before the first). `score` is the participant score dict of PLAN.md section 7.

```json
{
  "battle": {
    "id": 7,
    "status": "finished",
    "task": {
      "id": 1,
      "title": "Compound Interest & Early Payoff",
      "category": "math"
    },
    "created_at": "2026-12-05T09:59:59.800Z",
    "finished_at": "2026-12-05T10:00:04.300Z",
    "winner_label": "A",
    "voted": false
  },
  "participants": [
    {
      "id": 13,
      "label": "A",
      "status": "done",
      "steps": 3,
      "input_tokens": 328,
      "output_tokens": 82,
      "cost_usd": 0.0006,
      "duration_ms": 2560,
      "final_answer": "$14,074.56",
      "score": {
        "check_passed": true,
        "judge_score": 10.0,
        "judge_reason": "Exact numeric match (14074.56). Verified with python_exec in 3 steps.",
        "correctness": 1,
        "speed_points": 1.0,
        "cost_points": 1.0,
        "final_score": 100.0
      },
      "display_name": null,
      "model": null
    },
    {
      "id": 14,
      "label": "B",
      "status": "error",
      "steps": 2,
      "input_tokens": 140,
      "output_tokens": 52,
      "cost_usd": 0.0,
      "duration_ms": 2910,
      "final_answer": null,
      "score": {
        "check_passed": false,
        "judge_score": null,
        "judge_reason": "No answer: the agent stopped on a model error.",
        "correctness": 0,
        "speed_points": 0.0,
        "cost_points": 0.0,
        "final_score": 0.0
      },
      "display_name": null,
      "model": null
    }
  ],
  "last_event_id": 14
}
```
