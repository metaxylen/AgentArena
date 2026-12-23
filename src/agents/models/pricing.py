"""List prices in USD per million tokens (T-205), for the "estimated cost" column.

Free-tier calls cost us nothing; these numbers show what the same run would cost at the
provider's paid list price. Sources are in docs/models.md. Unknown models cost 0.
"""

from __future__ import annotations

# model id -> (input USD per 1M tokens, output USD per 1M tokens)
PRICES: dict[str, tuple[float, float]] = {
    "gemini-2.5-flash": (0.30, 2.50),
    "llama-3.3-70b-versatile": (0.59, 0.79),
    "qwen/qwen-2.5-coder-32b-instruct": (0.07, 0.16),
    "deepseek/deepseek-r1-0528": (0.50, 2.15),
    "llama3.1:8b": (0.0, 0.0),  # Ollama runs locally
}


def estimate_cost(model: str, input_tokens: int, output_tokens: int) -> float:
    price_in, price_out = PRICES.get(model, (0.0, 0.0))
    return round((input_tokens * price_in + output_tokens * price_out) / 1_000_000, 6)
