"""Calculator tool (T-201): arithmetic only, evaluated by walking Python's `ast`.

Nothing is ever passed to `eval`. Only numbers, the operators `+ - * / // % **`, parentheses,
unary plus and minus, and the functions `abs round min max sqrt log` are accepted; a name,
an attribute, a call to anything else or a too large power is refused with `ok=False`.
"""

from __future__ import annotations

import ast
import math
import operator

from src.agents.types import ToolContext, ToolResult

MAX_EXPRESSION_CHARS = 500
MAX_EXPONENT = 1000  # 9**9**9 would take minutes; 2**1000 is instant
MAX_RESULT_BITS = 100_000  # stops (2**1000)**1000**... from filling memory

BINARY = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.FloorDiv: operator.floordiv,
    ast.Mod: operator.mod,
    ast.Pow: operator.pow,
}
UNARY = {ast.UAdd: operator.pos, ast.USub: operator.neg}
FUNCTIONS = {
    "abs": abs,
    "round": round,
    "min": min,
    "max": max,
    "sqrt": math.sqrt,
    "log": math.log,
}


class CalculatorError(ValueError):
    pass


def _power(base, exponent):
    if abs(exponent) > MAX_EXPONENT:
        raise CalculatorError(f"exponent above {MAX_EXPONENT} is not allowed")
    if isinstance(base, int) and isinstance(exponent, int) and exponent > 0:
        if base.bit_length() * exponent > MAX_RESULT_BITS:
            raise CalculatorError("the result of this power is too large")
    result = operator.pow(base, exponent)
    if isinstance(result, complex):
        raise CalculatorError("complex results are not supported")
    return result


def _eval(node):
    if isinstance(node, ast.Expression):
        return _eval(node.body)
    if isinstance(node, ast.Constant) and type(node.value) in (int, float):
        return node.value
    if isinstance(node, ast.BinOp) and type(node.op) in BINARY:
        left, right = _eval(node.left), _eval(node.right)
        if isinstance(node.op, ast.Pow):
            return _power(left, right)
        return BINARY[type(node.op)](left, right)
    if isinstance(node, ast.UnaryOp) and type(node.op) in UNARY:
        return UNARY[type(node.op)](_eval(node.operand))
    if (
        isinstance(node, ast.Call)
        and isinstance(node.func, ast.Name)
        and node.func.id in FUNCTIONS
        and not node.keywords
    ):
        return FUNCTIONS[node.func.id](*[_eval(arg) for arg in node.args])
    raise CalculatorError(f"{type(node).__name__} is not allowed; use numbers and + - * / ** only")


def evaluate(expression: str):
    """The value of `expression`, or CalculatorError / ArithmeticError."""
    if len(expression) > MAX_EXPRESSION_CHARS:
        raise CalculatorError(f"expression is longer than {MAX_EXPRESSION_CHARS} characters")
    try:
        tree = ast.parse(expression.strip(), mode="eval")
    except SyntaxError as err:
        raise CalculatorError(f"not a valid expression: {err.msg}") from None
    value = _eval(tree)
    if isinstance(value, float) and not math.isfinite(value):
        raise CalculatorError("result is not a finite number")
    return value


def _format(value) -> str:
    if isinstance(value, float) and value.is_integer() and abs(value) < 1e15:
        return str(int(value))
    return str(value)


class Calculator:
    name = "calculator"
    description = (
        "Evaluate an arithmetic expression exactly. Supports + - * / // % **, parentheses "
        "and abs, round, min, max, sqrt, log. Example: (1 + 0.055) ** 24 * 1000"
    )
    parameters = {
        "type": "object",
        "properties": {"expression": {"type": "string", "description": "e.g. 2 * (3 + 4)"}},
        "required": ["expression"],
    }

    def run(self, arguments: dict, ctx: ToolContext) -> ToolResult:
        expression = arguments.get("expression")
        if not isinstance(expression, str) or not expression.strip():
            return ToolResult(False, "Error: 'expression' must be a non-empty string")
        try:
            value = evaluate(expression)
        except ZeroDivisionError:
            return ToolResult(False, "Error: division by zero")
        except (CalculatorError, ArithmeticError, TypeError, ValueError) as err:
            return ToolResult(False, f"Error: {err}")
        return ToolResult(True, _format(value))
