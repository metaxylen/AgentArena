"""Python execution tool (T-203): runs the model's code in a separate, limited process.

This is a classroom sandbox, NOT a security boundary: the code runs as the same user as the
app (docs/security.md). It starts under `sandbox_guard.py`, whose audit hook refuses network
sockets, new processes and signals, ctypes and file access outside its folder. It also gets
a fresh temporary folder as working directory (holding a copy of the task's files), an
environment with nothing but a minimal PATH (so no API key), Python's isolated mode (`-I`),
a wall-clock timeout that kills the whole process group, output read back only up to the
cap, and on Unix CPU-time, memory and file-size limits (no memory cap on macOS, which rejects
RLIMIT_AS). Run the app on localhost only.
"""

from __future__ import annotations

import functools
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


# macOS rejects every finite RLIMIT_AS / RLIMIT_DATA value with EINVAL, so the memory cap
# cannot be set there. Only darwin is exempt: on Linux a failing setrlimit still aborts the
# launch (fail closed), so the sandbox is never weakened by accident.
MEMORY_LIMIT_SUPPORTED = sys.platform != "darwin"


@functools.cache
def _warn_no_memory_cap() -> None:  # once per process, not once per tool call
    if not MEMORY_LIMIT_SUPPORTED:
        log.warning(
            "python_exec: macOS rejects RLIMIT_AS, so the 512 MB memory cap is not applied; "
            "only the CPU, file-size and timeout limits apply",
        )


def _limits(cpu_seconds: int):
    def apply():  # pragma: no cover - runs in the child between fork and exec
        resource.setrlimit(resource.RLIMIT_CPU, (cpu_seconds, cpu_seconds))
        if MEMORY_LIMIT_SUPPORTED:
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


GUARD = Path(__file__).with_name("sandbox_guard.py")


def _read_capped(handle) -> str:
    """At most OUTPUT_LIMIT characters (+1 to detect a cut), never the whole file."""
    handle.seek(0)
    return handle.read(OUTPUT_LIMIT + 1)


def run_code(code: str, ctx: ToolContext) -> ToolResult:
    # the output goes to a file outside the working dir (the guard blocks it for the code) and
    # only its start is read back, so a print loop cannot fill the app's memory (T-501)
    with (
        tempfile.TemporaryDirectory(prefix="agentarena-") as workdir,
        tempfile.TemporaryFile("w+", encoding="utf-8", errors="replace") as out,
    ):
        copy_task_files(ctx.task_files_dir, Path(workdir))
        options = {}
        if resource is not None:
            options["preexec_fn"] = _limits(int(ctx.timeout_s) + 1)
            _warn_no_memory_cap()
        else:  # pragma: no cover
            log.warning("python_exec: no resource limits on this platform (only the timeout)")
        process = subprocess.Popen(
            [sys.executable, "-I", "-X", "utf8", str(GUARD), workdir, code],
            cwd=workdir,
            env=sandbox_env(workdir),
            stdin=subprocess.DEVNULL,
            stdout=out,
            stderr=subprocess.STDOUT,
            start_new_session=True,
            **options,
        )
        try:
            process.wait(timeout=ctx.timeout_s)
        except subprocess.TimeoutExpired:
            _kill(process)
            process.wait()
            return ToolResult(False, f"Timed out after {ctx.timeout_s:g}s")
        output = _cap(_read_capped(out) or "(no output)")
        if process.returncode < 0:
            output += f"\nKilled by signal {-process.returncode} (a CPU or memory limit)"
        return ToolResult(process.returncode == 0, output)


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
