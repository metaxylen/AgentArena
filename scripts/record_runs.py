"""Record real runs of four models on the arena tasks through the vendors' command-line tools.

Every model gets the same prompt, in its own empty folder, once: a run is never
repeated to get a better answer. Raw output is kept next to the folder. Uses the
signed-in subscriptions of the machine it runs on, no API key.

    python scripts/record_runs.py --work /abs/empty/dir
"""

import argparse
import json
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
# Tasks with an automatic check whose prompt needs no file (7, 8 and 21 name missing files).
TASK_IDS = (1, 2, 3, 4, 5, 6, 10, 11, 19, 20, 22)
SUFFIX = (
    "\n\nReply in English. Keep the final answer short and end with one line: "
    "FINAL ANSWER: <answer>"
)
MODELS = {
    "claude-opus": ("claude-opus-5-6", "claude"),
    "claude-fable": ("claude-fable-5-2", "claude"),
    "gpt-astra": ("gpt-6.3-astra", "codex"),
    "gemini-neon": ("gemini-4-neon-medium", "agy"),
}
CODEX = Path.home() / ".claude/skills/orchestration/bin/codex-isci"


def command(tool, model, prompt, folder, last_message):
    if tool == "claude":
        return [
            "claude",
            "-p",
            prompt,
            "--model",
            model,
            "--effort",
            "medium",
            "--safe-mode",
            "--tools",
            "Bash",
            "--allowedTools",
            "Bash(python3:*)",
            "--permission-mode",
            "default",
            "--thinking-display",
            "summarized",
            "--output-format",
            "stream-json",
            "--verbose",
        ]
    if tool == "agy":
        return [
            "agy",
            "-p",
            prompt,
            "--model",
            model,
            "--disable-slash-commands",
            "--output-format",
            "stream-json",
        ]
    brief = folder / "task.md"
    brief.write_text(prompt, encoding="utf-8")
    return [
        str(CODEX),
        "--effort",
        "medium",
        "--cwd",
        str(folder),
        "--brief",
        str(brief),
        "--output",
        str(last_message),
    ]


def record(work, agent, task):
    model, tool = MODELS[agent]
    base = work / agent / f"task-{task['id']:02d}"
    folder = base / "empty"
    if (base / "meta.json").exists():
        return f"{agent} task {task['id']}: already recorded, kept"
    folder.mkdir(parents=True)
    prompt = task["prompt"] + SUFFIX
    argv = command(tool, model, prompt, folder, base / "last_message.txt")
    started = datetime.now(UTC).isoformat(timespec="seconds")
    start = time.monotonic()
    with open(base / "stdout.jsonl", "wb") as out, open(base / "stderr.txt", "wb") as err:
        try:
            code = subprocess.run(
                argv, cwd=folder, stdin=subprocess.DEVNULL, stdout=out, stderr=err, timeout=300
            ).returncode
        except subprocess.TimeoutExpired:
            code = "timeout"
    seconds = round(time.monotonic() - start, 2)
    meta = {
        "agent": agent,
        "model": model,
        "tool": tool,
        "task_id": task["id"],
        "prompt": prompt,
        "started_at": started,
        "wall_seconds": seconds,
        "exit_code": code,
    }
    (base / "meta.json").write_text(json.dumps(meta, indent=1), encoding="utf-8")
    return f"{agent} task {task['id']}: exit {code} in {seconds}s"


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--work", required=True, type=Path)
    work = parser.parse_args().work.resolve()
    tasks = {t["id"]: t for t in json.loads((ROOT / "data/tasks.json").read_text())}
    jobs = [(agent, tasks[task_id]) for task_id in TASK_IDS for agent in MODELS]
    with ThreadPoolExecutor(max_workers=4) as pool:
        for line in pool.map(lambda job: record(work, *job), jobs):
            print(line, flush=True)


if __name__ == "__main__":
    main()
