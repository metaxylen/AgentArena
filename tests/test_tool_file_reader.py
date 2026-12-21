"""File reader tool (T-202): reads inside the task folder only."""

import os

import pytest

from src.agents.tools import REGISTRY
from src.agents.tools.file_reader import MAX_FILE_BYTES, READ_LIMIT, FileReader
from src.agents.types import ToolContext


@pytest.fixture()
def task_dir(tmp_path):
    root = tmp_path / "task"
    (root / "data").mkdir(parents=True)
    # bytes, so Windows does not turn "\n" into "\r\n" (the tool returns the file as is)
    (root / "data" / "sales.csv").write_bytes(b"region,revenue\nEast,52800\n")
    (root / "notes.txt").write_text("hello", encoding="utf-8")
    (tmp_path / ".env").write_text("GEMINI_API_KEY=secret", encoding="utf-8")
    return root


def read(root, path):
    return FileReader().run({"path": path}, ToolContext(task_files_dir=root, timeout_s=5))


def test_registered_under_the_catalog_name():
    assert REGISTRY["file_read"].name == "file_read"


def test_normal_read(task_dir):
    result = read(task_dir, "data/sales.csv")
    assert result.ok
    assert result.output == "region,revenue\nEast,52800\n"


def test_dot_lists_the_files(task_dir):
    result = read(task_dir, ".")
    assert result.ok
    assert result.output == "data/sales.csv\nnotes.txt"
    assert read(task_dir, "data").output == "data/sales.csv"


@pytest.mark.parametrize("path", ["../.env", "../../.env", "data/../../.env", "/etc/passwd"])
def test_paths_outside_the_folder_are_refused(task_dir, path):
    result = read(task_dir, path)
    assert not result.ok
    assert "inside the task folder" in result.output
    assert "secret" not in result.output


def test_absolute_path_inside_the_folder_is_refused_too(task_dir):
    result = read(task_dir, str(task_dir / "notes.txt"))
    assert not result.ok


@pytest.mark.skipif(not hasattr(os, "symlink"), reason="needs symlinks")
def test_symlink_escape_is_refused_and_not_listed(task_dir):
    (task_dir / "link.txt").symlink_to(task_dir.parent / ".env")
    result = read(task_dir, "link.txt")
    assert not result.ok and "secret" not in result.output
    assert "link.txt" not in read(task_dir, ".").output


def test_missing_file(task_dir):
    result = read(task_dir, "nope.csv")
    assert not result.ok
    assert "no such file" in result.output


def test_size_cap(task_dir):
    (task_dir / "big.txt").write_text("x" * (READ_LIMIT + 10), encoding="utf-8")
    result = read(task_dir, "big.txt")
    assert result.ok
    assert result.output == "x" * READ_LIMIT + "[truncated]"
    (task_dir / "huge.txt").write_bytes(b"x" * (MAX_FILE_BYTES + 1))
    assert "too large" in read(task_dir, "huge.txt").output


def test_binary_files_are_refused(task_dir):
    (task_dir / "img.png").write_bytes(b"\x89PNG\r\n\x00\x00")
    (task_dir / "latin.txt").write_bytes(b"caf\xe9")
    assert read(task_dir, "img.png").output == "Error: not a text file"
    assert not read(task_dir, "latin.txt").ok


def test_no_task_folder():
    result = FileReader().run({"path": "a.txt"}, ToolContext(task_files_dir=None, timeout_s=5))
    assert not result.ok
    assert "no files" in result.output


@pytest.mark.parametrize("arguments", [{}, {"path": ""}, {"path": 3}, {"path": "a\0b"}])
def test_bad_arguments(task_dir, arguments):
    result = FileReader().run(arguments, ToolContext(task_files_dir=task_dir, timeout_s=5))
    assert not result.ok


def test_empty_folder_listing(tmp_path):
    assert read(tmp_path, ".").output == "(no files)"
