"""Python execution tool (T-203): output, errors, timeout, empty env, cap, task files."""

import os
import time

import pytest

from src.agents.tools import REGISTRY
from src.agents.tools.python_exec import OUTPUT_LIMIT, PythonExec, sandbox_env
from src.agents.types import ToolContext

posix = pytest.mark.skipif(os.name != "posix", reason="resource limits are Unix only")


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


def test_child_processes_die_with_the_timeout(tmp_path):
    marker = tmp_path / "alive"
    code = (
        "import subprocess, sys\n"
        "subprocess.Popen([sys.executable, '-c', "
        f'\'import time; time.sleep(2); open({str(marker)!r}, "w").write("x")\'])\n'
        "while True: pass\n"
    )
    assert not run(code, timeout=1).ok
    time.sleep(2.5)
    assert not marker.exists()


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


@pytest.mark.skipif(not hasattr(os, "symlink"), reason="needs symlinks")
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
def test_memory_limit_stops_a_huge_allocation():
    result = run("x = bytearray(2 * 1024 ** 3)\nprint('allocated')")
    assert not result.ok
    assert "allocated" not in result.output


@pytest.mark.parametrize("code", ["", "   ", None, "x" * 30_000, "print(1)\0"])
def test_bad_code_argument(code):
    assert not PythonExec().run({"code": code}, ToolContext(None, 5)).ok


@posix
def test_a_killed_process_says_so():
    result = run("import os, signal; os.kill(os.getpid(), signal.SIGKILL)")
    assert not result.ok
    assert "Killed by signal 9" in result.output
