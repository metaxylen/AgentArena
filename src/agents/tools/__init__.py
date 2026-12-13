"""Tool registry (T-201): the tools an agent may call, looked up by name.

Every tool follows the `Tool` protocol of `src/agents/types.py`. `schemas` turns tools into the
OpenAI function shape that `ModelClient.complete` takes.
"""

from __future__ import annotations

from src.agents.types import TOOL_OUTPUT_LIMIT, Tool

from .calculator import Calculator
from .file_reader import FileReader
from .python_exec import PythonExec

TRUNCATED = "[truncated]"


def cap(text: str, limit: int = TOOL_OUTPUT_LIMIT) -> str:
    """Cut `text` at `limit` characters and mark the cut (the ToolResult contract)."""
    return text if len(text) <= limit else text[:limit] + TRUNCATED


REGISTRY: dict[str, Tool] = {tool.name: tool for tool in (Calculator(), FileReader(), PythonExec())}


def get_tools(names) -> list[Tool]:
    """The registered tools among `names`, in that order; unknown names are skipped."""
    return [REGISTRY[name] for name in names if name in REGISTRY]


def schemas(tools: list[Tool]) -> list[dict]:
    return [
        {
            "type": "function",
            "function": {
                "name": t.name,
                "description": t.description,
                "parameters": t.parameters,
            },
        }
        for t in tools
    ]
