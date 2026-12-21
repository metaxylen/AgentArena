"""One client for every provider that speaks the OpenAI chat API (T-205).

Gemini, Groq, OpenRouter and Ollama all accept `chat.completions.create(..., tools=...)` at
their own base URL (docs/models.md), so one class covers them. The `openai` package is only
imported when a real client is built; tests pass a fake `client`.
"""

from __future__ import annotations

import json

from src.agents.types import ModelResponse, ToolCall


def parse_arguments(raw) -> dict | str:
    """Tool arguments as a dict; anything that is not a JSON object comes back as the raw text,
    which the agent loop reports as a failed tool call."""
    if isinstance(raw, dict):
        return raw
    try:
        value = json.loads(raw or "{}")
    except (TypeError, ValueError):
        return str(raw)
    return value if isinstance(value, dict) else str(raw)


class OpenAICompatModel:
    def __init__(
        self,
        base_url: str,
        api_key: str,
        model: str,
        temperature: float = 0.2,
        timeout: float = 30,
        provider: str = "openai",
        client=None,
    ):
        self.name = f"{provider}:{model}"
        self.model = model
        self.temperature = temperature
        if client is None:  # pragma: no cover - needs the network; see the live test
            from openai import OpenAI

            client = OpenAI(base_url=base_url, api_key=api_key, timeout=timeout, max_retries=1)
        self._client = client

    def complete(self, messages: list[dict], tools: list[dict]) -> ModelResponse:
        options = {"tools": tools} if tools else {}
        reply = self._client.chat.completions.create(
            model=self.model, messages=messages, temperature=self.temperature, **options
        )
        choices = getattr(reply, "choices", None)
        if not choices or getattr(choices[0], "message", None) is None:
            raise RuntimeError(f"{self.name} returned no completion message")
        message = choices[0].message
        calls = [
            ToolCall(
                id=call.id or f"call_{n}",
                name=call.function.name,
                arguments=parse_arguments(call.function.arguments),
            )
            for n, call in enumerate(message.tool_calls or [], 1)
        ]
        usage = getattr(reply, "usage", None)
        return ModelResponse(
            text=message.content,
            tool_calls=calls,
            input_tokens=int(getattr(usage, "prompt_tokens", 0) or 0),
            output_tokens=int(getattr(usage, "completion_tokens", 0) or 0),
        )
