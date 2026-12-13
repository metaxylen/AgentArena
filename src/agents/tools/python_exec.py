"""Python execution tool (T-203): runs the model's code in a separate, limited process.

This is a classroom sandbox, NOT a security boundary: the code runs as the same user as the
app. What it does get: a fresh temporary folder as working directory (holding a copy of the
task's files), an environment with nothing but a minimal PATH (so no API key), Python's
isolated mode (`-I`), a wall-clock timeout that kills the whole process group, and on Unix
CPU-time, memory and file-size limits. Run the app on localhost only (docs/contracts.md).
"""

from __future__ import annotations

import logging
import os
import shutil
import signal
import subprocess
import sys
import tempfile
from pathlib import Path

from src.agents.types import ToolContext, ToolResult

try:  # Unix only
    import resource
except ImportError:  # pragma: no cover - Windows
    resource = None

log = logging.getLogger(__name__)

OUTPUT_LIMIT = 4000
MEMORY_BYTES = 512 * 1024 * 1024
FILE_BYTES = 10 * 1024 * 1024
MAX_CODE_CHARS = 20_000


def _limits(cpu_seconds: int):
    def apply():  # pragma: no cover - runs in the child between fork and exec
        resource.setrlimit(resource.RLIMIT_CPU, (cpu_seconds, cpu_seconds))
        resource.setrlimit(resource.RLIMIT_AS, (MEMORY_BYTES, MEMORY_BYTES))
        resource.setrlimit(resource.RLIMIT_FSIZE, (FILE_BYTES, FILE_BYTES))
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))

    return apply


def sandbox_env(workdir: str) -> dict[str, str]:
    """The child's whole environment: a minimal PATH and a temp dir, never the app's keys."""
    env = {"PATH": os.defpath, "TMPDIR": workdir, "PYTHONDONTWRITEBYTECODE": "1"}
    if os.name == "nt":  # pragma: no cover - Windows needs it to start Python at all
        env["SYSTEMROOT"] = r"C:\Windows"  # only config.py reads the app's environment
    return env


def copy_task_files(source: Path | None, workdir: Path) -> None:
    """Copy the task's regular files into `workdir`; links that point outside are skipped."""
    if source is None or not Path(source).is_dir():
        return
    root = Path(source).resolve()
    for item in root.rglob("*"):
        if item.is_file() and item.resolve().is_relative_to(root):
            target = workdir / item.relative_to(root)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(item.resolve(), target)


def _cap(text: str) -> str:
    return text if len(text) <= OUTPUT_LIMIT else text[:OUTPUT_LIMIT] + "[truncated]"


def _kill(process: subprocess.Popen) -> None:
    try:
        if os.name == "posix":
            os.killpg(process.pid, signal.SIGKILL)  # the child and anything it started
        else:  # pragma: no cover
            process.kill()
    except ProcessLookupError:  # pragma: no cover - already gone
        pass


def run_code(code: str, ctx: ToolContext) -> ToolResult:
    with tempfile.TemporaryDirectory(prefix="agentarena-") as workdir:
        copy_task_files(ctx.task_files_dir, Path(workdir))
        options = {}
        if resource is not None:
            options["preexec_fn"] = _limits(int(ctx.timeout_s) + 1)
        else:  # pragma: no cover
            log.warning("python_exec: no resource limits on this platform (only the timeout)")
        process = subprocess.Popen(
            [sys.executable, "-I", "-c", code],
            cwd=workdir,
            env=sandbox_env(workdir),
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            errors="replace",
            start_new_session=True,
            **options,
        )
        try:
            output, _ = process.communicate(timeout=ctx.timeout_s)
        except subprocess.TimeoutExpired:
            _kill(process)
            process.communicate()
            return ToolResult(False, f"Timed out after {ctx.timeout_s:g}s")
        if process.returncode < 0:
            output += f"\nKilled by signal {-process.returncode} (a CPU or memory limit)"
        return ToolResult(process.returncode == 0, _cap(output or "(no output)"))


class PythonExec:
    name = "python_exec"
    description = (
        "Run a short Python 3 program and get what it prints (stdout and stderr). Use print() "
        "for results. The task's files are in the working directory. No network, no input()."
    )
    parameters = {
        "type": "object",
        "properties": {"code": {"type": "string", "description": "Python source to run"}},
        "required": ["code"],
    }

    def run(self, arguments: dict, ctx: ToolContext) -> ToolResult:
        code = arguments.get("code")
        if not isinstance(code, str) or not code.strip():
            return ToolResult(False, "Error: 'code' must be a non-empty string")
        if len(code) > MAX_CODE_CHARS or "\0" in code:
            return ToolResult(False, "Error: the code is too long or contains NUL bytes")
        return run_code(code, ctx)
