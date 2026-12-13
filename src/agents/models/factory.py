"""Build a model client from a contestant profile of data/agents.json (T-205)."""

from __future__ import annotations

from collections.abc import Mapping

from .mock import MOCK_STYLES, MockModel
from .openai_compat import OpenAICompatModel

# provider -> (base URL, config key holding its API key); see docs/models.md
PROVIDERS = {
    "gemini": ("https://generativelanguage.googleapis.com/v1beta/openai/", "GEMINI_API_KEY"),
    "groq": ("https://api.groq.com/openai/v1", "GROQ_API_KEY"),
    "openrouter": ("https://openrouter.ai/api/v1", "OPENROUTER_API_KEY"),
    "ollama": (None, None),  # OLLAMA_BASE_URL + /v1, no key
}


class ModelUnavailable(Exception):
    """The profile needs a provider that is not configured (no key, unknown provider)."""


def mock_style(profile: Mapping) -> str:
    """`mock-guesser` -> `guesser`; any other profile plays the solver."""
    style = str(profile.get("slug", "")).removeprefix("mock-")
    return style if style in MOCK_STYLES else "solver"


def build_model(profile: Mapping, config: Mapping, solution: dict | None = None, client=None):
    """A MockModel in mock mode or for a mock profile, else an OpenAI-compatible client.

    `config` is the Flask config (or any mapping with the same keys). `solution` is the task's
    solution block, used only by the mock. Raises ModelUnavailable when a key is missing.
    """
    provider = profile.get("provider")
    if config.get("AGENTARENA_MODE", "mock") == "mock" or provider == "mock":
        return MockModel(mock_style(profile), solution)
    if provider not in PROVIDERS:
        raise ModelUnavailable(f"unknown provider {provider!r}")
    base_url, key_name = PROVIDERS[provider]
    api_key = "ollama"
    if provider == "ollama":
        base_url = str(config.get("OLLAMA_BASE_URL") or "http://localhost:11434").rstrip("/")
        base_url += "/v1"
    else:
        api_key = config.get(key_name) or ""
        if not api_key:
            raise ModelUnavailable(f"{key_name} is not set in .env")
    return OpenAICompatModel(
        base_url,
        api_key,
        profile["model"],
        temperature=float(profile.get("temperature", 0.2)),
        provider=provider,
        client=client,
    )
