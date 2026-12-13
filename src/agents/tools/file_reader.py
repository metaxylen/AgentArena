"""File reader tool (T-202): reads text files inside the task's folder and nowhere else.

The path the model sends is resolved (symlinks followed) and must still lie inside
`ctx.task_files_dir`; `..`, absolute paths and links that point outside are refused. `.` (or a
folder) lists the files. Output is text only and capped like every tool output.
"""

from __future__ import annotations

from pathlib import Path, PurePosixPath, PureWindowsPath

from src.agents.types import ToolContext, ToolResult

MAX_FILE_BYTES = 1_000_000
READ_LIMIT = 4000


def _cap(text: str) -> str:
    return text if len(text) <= READ_LIMIT else text[:READ_LIMIT] + "[truncated]"


def _inside(root: Path, path: str) -> Path | None:
    """`path` resolved under `root`, or None when it is absolute or ends up outside."""
    if PurePosixPath(path).is_absolute() or PureWindowsPath(path).is_absolute():
        return None
    target = (root / path).resolve()
    return target if target == root or target.is_relative_to(root) else None


def _listing(root: Path, folder: Path) -> str:
    names = []
    for item in sorted(folder.rglob("*")):
        # a link inside the folder that points outside is not shown either
        if item.is_file() and item.resolve().is_relative_to(root):
            names.append(item.relative_to(root).as_posix())
    return "\n".join(names) if names else "(no files)"


class FileReader:
    name = "file_read"
    description = (
        "Read a text file that belongs to the task. Pass a path relative to the task folder, "
        "e.g. 'data/q3_sales.csv'; pass '.' to list the available files."
    )
    parameters = {
        "type": "object",
        "properties": {"path": {"type": "string", "description": "relative path, or '.'"}},
        "required": ["path"],
    }

    def run(self, arguments: dict, ctx: ToolContext) -> ToolResult:
        if ctx.task_files_dir is None:
            return ToolResult(False, "Error: this task has no files")
        path = arguments.get("path")
        if not isinstance(path, str) or not path.strip() or "\0" in path:
            return ToolResult(False, "Error: 'path' must be a relative file path")
        root = Path(ctx.task_files_dir).resolve()
        target = _inside(root, path.strip())
        if target is None:
            return ToolResult(False, "Error: only files inside the task folder can be read")
        if target.is_dir():
            return ToolResult(True, _cap(_listing(root, target)))
        if not target.is_file():
            return ToolResult(False, f"Error: no such file: {path}. Pass '.' to list the files.")
        if target.stat().st_size > MAX_FILE_BYTES:
            return ToolResult(False, "Error: the file is too large to read")
        data = target.read_bytes()
        try:
            if b"\0" in data:
                raise UnicodeDecodeError("utf-8", data, 0, 1, "NUL byte")
            text = data.decode("utf-8")
        except UnicodeDecodeError:
            return ToolResult(False, "Error: not a text file")
        return ToolResult(True, _cap(text))
