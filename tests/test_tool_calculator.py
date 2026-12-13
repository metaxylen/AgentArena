"""Calculator tool and the tool registry (T-201)."""

import time

import pytest

from src.agents.tools import REGISTRY, cap, get_tools, schemas
from src.agents.tools.calculator import Calculator
from src.agents.types import TOOL_OUTPUT_LIMIT, Tool, ToolContext

CTX = ToolContext(task_files_dir=None, timeout_s=5)


def calc(expression):
    return Calculator().run({"expression": expression}, CTX)


@pytest.mark.parametrize(
    ("expression", "expected"),
    [
        ("2 + 3 * 4", "14"),
        ("(2 + 3) * 4", "20"),
        ("7 / 2", "3.5"),
        ("7 // 2", "3"),
        ("7 % 4", "3"),
        ("2 ** 10", "1024"),
        ("-3 + +5", "2"),
        ("abs(-4) + round(2.6) + min(1, 2) + max(3, 4)", "12"),
        ("sqrt(16) + log(1)", "4"),
        ("0.1 + 0.2", "0.30000000000000004"),
        ("round(24000 * (1 + 0.066 / 12) ** 24, 2)", "27376.7"),
    ],
)
def test_correct_results(expression, expected):
    result = calc(expression)
    assert result.ok, result.output
    assert result.output == expected


def test_division_by_zero_is_a_failed_result():
    result = calc("1 / 0")
    assert not result.ok
    assert "division by zero" in result.output


@pytest.mark.parametrize(
    "expression",
    [
        "__import__('os').system('ls')",
        "os.environ",
        "x + 1",
        "open('a')",
        "(1).real",
        "[1, 2]",
        "'a' * 3",
        "round(2.5, ndigits=1)",
        "lambda: 1",
    ],
)
def test_names_attributes_and_other_calls_are_rejected(expression):
    result = calc(expression)
    assert not result.ok
    assert result.output.startswith("Error:")


def test_huge_exponent_is_refused_quickly():
    start = time.monotonic()
    result = calc("9 ** 9 ** 9")
    assert not result.ok and "exponent" in result.output
    assert time.monotonic() - start < 1


def test_huge_integer_result_is_refused():
    result = calc("(2 ** 1000) ** 1000 ** 1")
    assert not result.ok and "too large" in result.output
    assert calc("2 ** 64").output == "18446744073709551616"


def test_bad_input_shapes():
    assert not Calculator().run({}, CTX).ok
    assert not calc("   ").ok
    assert not calc("1 +").ok
    assert not calc("1" * 600).ok
    assert not calc("sqrt(-1)").ok
    assert calc("2.0 * 1e20").output == "2e+20"


def test_registry_and_schemas():
    assert isinstance(REGISTRY["calculator"], Tool)
    assert get_tools(["web_magic", "calculator"]) == [REGISTRY["calculator"]]
    (schema,) = schemas(get_tools(["calculator"]))
    assert schema["type"] == "function"
    assert schema["function"]["name"] == "calculator"
    assert schema["function"]["parameters"]["required"] == ["expression"]


def test_cap_marks_cut_output():
    assert cap("abc") == "abc"
    long = "x" * (TOOL_OUTPUT_LIMIT + 5)
    assert cap(long) == "x" * TOOL_OUTPUT_LIMIT + "[truncated]"
