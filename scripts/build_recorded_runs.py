"""Turn the raw streams of `record_runs.py` into data/recorded_runs.json.

Answers, times and token counts are copied as they are. Costs are worked out from the
reported tokens and the list prices below. Only paths of this machine are removed.

    python scripts/build_recorded_runs.py --work /abs/work/dir
"""

import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from src.agents.base import final_answer  # noqa: E402

# USD per million tokens, standard tier, read on 2026-12-23.
PRICES = {
    "claude-opus-5-6": {
        "input": 4.0,
        "cache_write_5m": 5.0,
        "cache_write_1h": 8.0,
        "cache_read": 0.20,
        "output": 20.0,
        "source": "https://platform.claude.com/docs/en/about-claude/pricing",
    },
    "claude-fable-5-2": {
        "input": 8.0,
        "cache_write_5m": 10.0,
        "cache_write_1h": 16.0,
        "cache_read": 0.20,
        "output": 40.0,
        "source": "https://platform.claude.com/docs/en/about-claude/pricing",
    },
    "gpt-6.3-astra": {
        "input": 8.0,
        "cache_write": 10.0,
        "cache_read": 0.40,
        "output": 40.0,
        "source": "https://developers.openai.com/api/docs/pricing",
    },
    "gemini-4-neon-medium": {
        "input": 3.0,
        "cache_read": 0.15,
        "output": 15.0,
        "source": "https://aistudio.google.com/docs/pricing",
    },
}
TOOL_NAMES = {
    "claude": "Claude Code (claude -p)",
    "codex": "Codex CLI (codex exec)",
    "agy": "Antigravity CLI (agy -p)",
}


def lines(path):
    for line in path.read_text(encoding="utf-8").splitlines():
        try:
            yield json.loads(line)
        except ValueError:
            continue


def parse_claude(path, price):
    steps, text, usage, cost = [], None, None, None
    for event in lines(path):
        if event.get("type") == "assistant":
            for block in event["message"]["content"]:
                if block["type"] == "thinking" and block.get("thinking", "").strip():
                    steps.append({"type": "model", "text": block["thinking"].strip()})
                elif block["type"] == "text" and block["text"].strip():
                    steps.append({"type": "model", "text": block["text"].strip()})
                elif block["type"] == "tool_use":
                    args = block["input"].get("command") or json.dumps(block["input"])
                    steps.append(
                        {"type": "tool", "id": block["id"], "tool": "shell", "arguments": args}
                    )
        elif event.get("type") == "user":
            for block in event["message"]["content"]:
                if isinstance(block, dict) and block.get("type") == "tool_result":
                    content = block.get("content")
                    if isinstance(content, list):
                        content = "\n".join(c.get("text", "") for c in content)
                    for step in steps:
                        if step.get("id") == block["tool_use_id"]:
                            step.update(output=content or "", ok=not block.get("is_error"))
        elif event.get("type") == "result" and not event.get("is_error"):
            text = event.get("result")
            u = event["usage"]
            written = u.get("cache_creation", {})
            short = written.get("ephemeral_5m_input_tokens", 0)
            long = written.get("ephemeral_1h_input_tokens", 0)
            read = u.get("cache_read_input_tokens", 0)
            usage = (u["input_tokens"] + short + long + read, u["output_tokens"])
            cost = (
                u["input_tokens"] * price["input"]
                + short * price["cache_write_5m"]
                + long * price["cache_write_1h"]
                + read * price["cache_read"]
                + u["output_tokens"] * price["output"]
            ) / 1e6
    return steps, text, usage, cost


def parse_codex(path, price):
    steps, text, usage, cost = [], None, None, None
    for event in lines(path):
        item = event.get("item", {})
        if event.get("type") == "item.completed" and item.get("type") == "agent_message":
            final = item.get("phase") != "commentary"
            steps.append({"type": "model", "text": item["text"], "commentary": not final})
            if final:
                text = item["text"]
        elif event.get("type") == "item.completed" and item.get("type") == "command_execution":
            command = item["command"]
            wrapped = re.match(r"^/bin/\w+ -lc (.*)$", command, re.DOTALL)
            if wrapped:
                command = wrapped.group(1)[1:-1]
            steps.append(
                {
                    "type": "tool",
                    "tool": "shell",
                    "arguments": command,
                    "output": item.get("aggregated_output", ""),
                    "ok": item.get("exit_code") == 0,
                    # the launcher hands the prompt over as a file, which the model reads first
                    "reads_prompt": command.strip() == "cat task.md",
                }
            )
        elif event.get("type") == "turn.completed":
            u = event["usage"]
            read = u.get("cached_input_tokens", 0)
            written = u.get("cache_write_input_tokens", 0)
            usage = (u["input_tokens"], u["output_tokens"])
            cost = (
                (u["input_tokens"] - read - written) * price["input"]
                + written * price["cache_write"]
                + read * price["cache_read"]
                + u["output_tokens"] * price["output"]
            ) / 1e6
    return steps, text, usage, cost


def parse_agy(path, price):
    steps, texts, text, usage, cost = [], {}, None, None, None
    for event in lines(path):
        update = event.get("step_update", {})
        index = update.get("step_index")
        if update.get("step_type") == "agent_response":
            if index not in texts:
                texts[index] = {"type": "model", "text": ""}
                steps.append(texts[index])
            texts[index]["text"] += update.get("text_delta", "")
        elif update.get("step_type") == "tool" and update.get("state") != "ACTIVE":
            info = update.get("tool_info", {})
            params = info.get("parameters", {})
            name = update.get("tool_name", "tool")
            steps.append(
                {
                    "type": "tool",
                    "tool": "shell" if name == "run_command" else name,
                    "arguments": params.get("CommandLine") or json.dumps(params),
                    "output": str(info.get("output", "")),
                    "ok": update.get("state") == "DONE",
                }
            )
        elif event.get("event") == "result" and event["result"].get("status") == "SUCCESS":
            result = event["result"]
            text = result.get("response")
            u = result["usage"]
            read = u.get("cache_read_tokens", 0)
            usage = (u["input_tokens"] + read, u["output_tokens"])
            cost = (
                u["input_tokens"] * price["input"]
                + read * price["cache_read"]
                + u["output_tokens"] * price["output"]
            ) / 1e6
    steps = [s for s in steps if s["type"] != "model" or s["text"].strip()]
    return steps, text, usage, cost


PARSERS = {"claude": parse_claude, "codex": parse_codex, "agy": parse_agy}


def scrub(value, folder):
    """Remove this machine's paths; nothing else changes."""
    if isinstance(value, str):
        value = value.replace(str(folder), ".").replace(str(folder.parent), "..")
        return value.replace(str(Path.home()), "~")
    if isinstance(value, list):
        return [scrub(v, folder) for v in value]
    if isinstance(value, dict):
        return {k: scrub(v, folder) for k, v in value.items() if k != "id"}
    return value


def public(step):
    """Progress notes and steps that read the prompt or the tool's own setup stay out of the
    published file: they belong to the machine the run was made on, not to the answer."""
    call = str(step.get("arguments") or "")
    return not (
        step.get("commentary")
        or step.get("reads_prompt")
        or re.search(r"task\.md|SKILL\.md|/\.agents|/\.codex|/\.claude", call)
    )


def record(base):
    meta = json.loads((base / "meta.json").read_text(encoding="utf-8"))
    parse = PARSERS[meta["tool"]]
    steps, text, usage, cost = parse(base / "stdout.jsonl", PRICES[meta["model"]])
    run = {
        "agent_slug": meta["agent"],
        "model": meta["model"],
        "tool": meta["tool"],
        "task_id": meta["task_id"],
        "prompt": meta["prompt"],
        "started_at": meta["started_at"],
        "wall_seconds": meta["wall_seconds"],
        "exit_code": meta["exit_code"],
        "raw_text": text,
        "answer": (final_answer(text) or "").strip().strip("*`").strip() or None,
        "input_tokens": usage[0] if usage else None,
        "output_tokens": usage[1] if usage else None,
        "cost_usd": round(cost, 6) if cost is not None else None,
        "steps": [s for s in steps if public(s)],
    }
    return scrub(run, base / "empty")


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--work", required=True, type=Path)
    work = parser.parse_args().work.resolve()
    runs = [record(meta.parent) for meta in sorted(work.glob("*/*/meta.json"))]
    runs.sort(key=lambda r: (r["task_id"], r["agent_slug"]))
    data = {
        "recorded_on": "2026-12-23",
        "how": "One run per model and task through the vendor's command-line tool, in an empty "
        "folder, replayed by the app. No API call is made when a battle is shown. Progress notes "
        "and steps that only read the prompt or the tool's own setup are left out.",
        "tools": TOOL_NAMES,
        "prices_usd_per_million_tokens": {"read_on": "2026-12-23", "models": PRICES},
        "runs": runs,
    }
    target = ROOT / "data/recorded_runs.json"
    target.write_text(json.dumps(data, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"{len(runs)} runs written to {target}")


if __name__ == "__main__":
    main()
