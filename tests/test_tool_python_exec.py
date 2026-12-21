"""Python execution tool (T-203): output, errors, timeout, empty env, cap, task files."""

import os
import sys
import time
from pathlib import Path

import pytest

from src.agents.tools import REGISTRY, python_exec
from src.agents.tools.python_exec import OUTPUT_LIMIT, PythonExec, sandbox_env
from src.agents.types import ToolContext
from tests.platform_support import needs_symlinks

REPO = Path(__file__).resolve().parents[1]
posix = pytest.mark.skipif(os.name != "posix", reason="resource limits are Unix only")
no_memory_cap = pytest.mark.skipif(
    sys.platform == "darwin", reason="macOS rejects RLIMIT_AS, so no memory cap is applied there"
)


def run(code, files=None, timeout=5):
    return PythonExec().run({"code": code}, ToolContext(task_files_dir=files, timeout_s=timeout))


def test_registered():
    assert REGISTRY["python_exec"].parameters["required"] == ["code"]


def test_prints_output():
    result = run("print(sum(range(10)))")
    assert result.ok
    assert result.output == "45\n"


def test_no_output_is_said():
    assert run("x = 1").output == "(no output)"


def test_exception_is_a_failed_result_with_the_traceback():
    result = run("1 / 0")
    assert not result.ok
    assert "ZeroDivisionError" in result.output


def test_infinite_loop_ends_by_timeout():
    start = time.monotonic()
    result = run("while True:\n    pass", timeout=1)
    assert not result.ok
    assert result.output == "Timed out after 1s"
    assert time.monotonic() - start < 5


@pytest.mark.parametrize(
    "code",
    [
        "import subprocess; subprocess.run(['echo', 'hi'])",
        "import os; os.system('echo hi')",
        "import os; os.kill(os.getppid(), 9)",
        "import socket; socket.create_connection(('example.com', 80))",
        "import socket; socket.socket()",
        "import ctypes",
        pytest.param(
            "import os; os.fork()",
            # Windows has no os.fork, so there is nothing for the sandbox to block
            marks=pytest.mark.skipif(not hasattr(os, "fork"), reason="no os.fork here"),
        ),
        "import _posixsubprocess",
        "import __main__; __main__.BLOCKED.clear(); import os; os.system('echo hi')",
        "import gc",
    ],
    ids=[
        "subprocess",
        "system",
        "kill-parent",
        "connect",
        "socket",
        "ctypes",
        "fork",
        "c-spawn",
        "edit-globals",
        "gc",
    ],
)
def test_processes_signals_network_and_native_code_are_blocked(code):
    result = run(code)
    assert not result.ok
    assert "blocked by the python_exec sandbox" in result.output


def test_files_outside_the_folder_cannot_be_read_written_or_listed(tmp_path):
    secret = tmp_path / "secret.env"
    secret.write_text("GEMINI_API_KEY=abc", encoding="utf-8")
    for code in (
        f"print(open({str(secret)!r}).read())",
        "print(open('../../../../../../etc/passwd').read())",
        f"open({str(tmp_path / 'x.txt')!r}, 'w').write('x')",
        f"import os; print(os.listdir({str(tmp_path)!r}))",
        f"import os; os.remove({str(secret)!r})",
        "import os; os.chdir('/')",
        f"print(open({str(REPO / '.env.example')!r}).read())",
        f"print(open({str(REPO / 'src' / 'api' / 'config.py')!r}).read())",
    ):
        result = run(code)
        assert not result.ok, code
        assert "blocked by the python_exec sandbox" in result.output
        assert "abc" not in result.output
    assert secret.exists()


def test_ordinary_programs_still_work():
    code = (
        "import json, math, re, csv, statistics, decimal, fractions, itertools, datetime, os\n"
        "open('out.txt', 'w').write(json.dumps({'pi': round(math.pi, 2)}))\n"
        "os.mkdir('d'); os.listdir('.')\n"
        "print(open('out.txt').read(), statistics.mean([1, 2, 3]))"
    )
    result = run(code)
    assert result.ok, result.output
    assert result.output == '{"pi": 3.14} 2\n'


def test_environment_has_no_api_key(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "secret-key")
    result = run("import os; print(sorted(os.environ))")
    assert result.ok
    assert "GEMINI_API_KEY" not in result.output
    assert "secret-key" not in run("import os; print(os.environ)").output
    assert set(sandbox_env("/tmp/x")) <= {"PATH", "TMPDIR", "PYTHONDONTWRITEBYTECODE", "SYSTEMROOT"}


def test_output_is_capped():
    result = run(f"print('x' * {OUTPUT_LIMIT * 2})")
    assert result.ok
    assert result.output == "x" * OUTPUT_LIMIT + "[truncated]"


def test_task_files_are_readable_by_name(tmp_path):
    (tmp_path / "data").mkdir()
    (tmp_path / "data" / "sales.csv").write_text("East,52800\n", encoding="utf-8")
    result = run("print(open('data/sales.csv').read().strip())", files=tmp_path)
    assert result.ok
    assert result.output == "East,52800\n"


@needs_symlinks
def test_links_out_of_the_task_folder_are_not_copied(tmp_path):
    secret = tmp_path / "secret.txt"
    secret.write_text("top secret", encoding="utf-8")
    files = tmp_path / "files"
    files.mkdir()
    (files / "leak.txt").symlink_to(secret)
    result = run("import os; print(os.listdir('.'))", files=files)
    assert "leak.txt" not in result.output


def test_runs_in_a_fresh_temp_folder():
    first = run("import os; print(os.getcwd()); open('x.txt', 'w').write('1')")
    second = run("import os; print(os.path.exists('x.txt'))")
    assert "agentarena-" in first.output
    assert second.output == "False\n"


@posix
@no_memory_cap
def test_memory_limit_stops_a_huge_allocation():
    result = run("x = bytearray(2 * 1024 ** 3)\nprint('allocated')")
    assert not result.ok
    assert "allocated" not in result.output


@pytest.mark.parametrize("code", ["", "   ", None, "x" * 30_000, "print(1)\0"])
def test_bad_code_argument(code):
    assert not PythonExec().run({"code": code}, ToolContext(None, 5)).ok


@posix
def test_an_output_flood_is_stopped_and_only_the_cap_is_read():
    result = run("import sys\nwhile True: sys.stdout.write('x' * 65536)", timeout=10)
    assert not result.ok
    assert result.output.startswith("x" * OUTPUT_LIMIT + "[truncated]")
    assert "Timed out" not in result.output  # stopped by the 10 MB file-size limit (EFBIG)


@posix
def test_a_killed_process_says_so():
    result = run("import signal; signal.raise_signal(signal.SIGKILL)")
    assert not result.ok
    assert result.output == "(no output)\nKilled by signal 9 (a CPU or memory limit)"


class _FakeResource:
    RLIMIT_CPU, RLIMIT_AS, RLIMIT_FSIZE, RLIMIT_CORE = "cpu", "as", "fsize", "core"

    def __init__(self):
        self.calls = []

    def setrlimit(self, which, limits):
        self.calls.append((which, limits))


def test_memory_limit_support_follows_the_platform():
    assert python_exec.MEMORY_LIMIT_SUPPORTED == (sys.platform != "darwin")


@pytest.mark.parametrize("supported", [True, False])
def test_child_limits_set_rlimit_as_only_when_supported(monkeypatch, supported):
    fake = _FakeResource()
    monkeypatch.setattr(python_exec, "resource", fake)
    monkeypatch.setattr(python_exec, "MEMORY_LIMIT_SUPPORTED", supported)
    python_exec._limits(5)()
    limited = [which for which, _ in fake.calls]
    assert ("as" in limited) is supported
    assert {"cpu", "fsize", "core"} <= set(limited)  # the other caps never depend on the gate
    if supported:
        assert ("as", (python_exec.MEMORY_BYTES, python_exec.MEMORY_BYTES)) in fake.calls
