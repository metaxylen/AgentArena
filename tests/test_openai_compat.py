"""OpenAI-compatible client, pricing and the model factory (T-205). No network: a fake client."""

import os
from types import SimpleNamespace as NS

import pytest

from src.agents.models import (
    MockModel,
    ModelUnavailable,
    OpenAICompatModel,
    build_model,
    estimate_cost,
)
from src.agents.models.factory import mock_style
from src.agents.models.openai_compat import parse_arguments
from src.agents.types import ModelClient, ToolCall


class FakeClient:
    def __init__(self, reply):
        self.reply = reply
        self.sent = []
        self.chat = NS(completions=NS(create=self.create))

    def create(self, **kwargs):
        self.sent.append(kwargs)
        return self.reply


def reply(content=None, tool_calls=None, usage=(12, 5)):
    message = NS(content=content, tool_calls=tool_calls)
    return NS(
        choices=[NS(message=message)],
        usage=NS(prompt_tokens=usage[0], completion_tokens=usage[1]) if usage else None,
    )


def call(name, arguments, id_="abc"):
    return NS(id=id_, function=NS(name=name, arguments=arguments))


def model(fake, **kw):
    return OpenAICompatModel("http://x/v1", "k", "m-1", provider="groq", client=fake, **kw)


def test_text_reply_maps_to_a_model_response():
    fake = FakeClient(reply("FINAL ANSWER: 4"))
    client = model(fake, temperature=0.5)
    assert isinstance(client, ModelClient) and client.name == "groq:m-1"
    response = client.complete([{"role": "user", "content": "2+2"}], [])
    assert response.text == "FINAL ANSWER: 4" and response.tool_calls == []
    assert (response.input_tokens, response.output_tokens) == (12, 5)
    assert fake.sent == [
        {"model": "m-1", "messages": [{"role": "user", "content": "2+2"}], "temperature": 0.5}
    ]


def test_tool_calls_are_parsed_and_tools_are_sent():
    tools = [{"type": "function", "function": {"name": "calculator"}}]
    fake = FakeClient(
        reply(None, [call("calculator", '{"expression": "2+2"}'), call("x", "{", None)])
    )
    response = model(fake).complete([], tools)
    assert response.text is None
    assert response.tool_calls == [
        ToolCall("abc", "calculator", {"expression": "2+2"}),
        ToolCall("call_2", "x", "{"),
    ]
    assert fake.sent[0]["tools"] == tools


def test_missing_usage_counts_zero():
    response = model(FakeClient(reply("hi", usage=None))).complete([], [])
    assert (response.input_tokens, response.output_tokens) == (0, 0)


@pytest.mark.parametrize(
    ("raw", "parsed"),
    [
        ('{"a": 1}', {"a": 1}),
        ("", {}),
        (None, {}),
        ({"a": 1}, {"a": 1}),
        ("[1]", "[1]"),
        ("{bad", "{bad"),
    ],
)
def test_parse_arguments(raw, parsed):
    assert parse_arguments(raw) == parsed


def test_estimate_cost():
    assert estimate_cost("gemini-2.5-flash", 1_000_000, 0) == 0.30
    assert estimate_cost("llama-3.3-70b-versatile", 1000, 1000) == 0.00138
    assert estimate_cost("unknown-model", 10**6, 10**6) == 0


LIVE = {"AGENTARENA_MODE": "live", "GROQ_API_KEY": "k", "OLLAMA_BASE_URL": "http://box:11434/"}


def test_factory_mock_mode_and_mock_profiles():
    built = build_model({"slug": "mock-guesser", "provider": "mock"}, LIVE)
    assert isinstance(built, MockModel) and built.style == "guesser"
    in_mock_mode = build_model(
        {"slug": "llama-33-70b", "provider": "groq"}, {"AGENTARENA_MODE": "mock"}
    )
    assert isinstance(in_mock_mode, MockModel) and in_mock_mode.style == "solver"
    assert mock_style({"slug": "mock-slow"}) == "slow"


def test_factory_real_providers():
    fake = FakeClient(reply("x"))
    groq = build_model({"provider": "groq", "model": "llama-3.3-70b-versatile"}, LIVE, client=fake)
    assert isinstance(groq, OpenAICompatModel) and groq.name == "groq:llama-3.3-70b-versatile"
    assert groq.temperature == 0.2
    ollama = build_model({"provider": "ollama", "model": "llama3.1:8b"}, LIVE, client=fake)
    assert ollama.name == "ollama:llama3.1:8b"


def test_factory_refuses_a_missing_key_or_provider():
    with pytest.raises(ModelUnavailable, match="GEMINI_API_KEY"):
        build_model({"provider": "gemini", "model": "gemini-2.5-flash"}, LIVE)
    with pytest.raises(ModelUnavailable, match="unknown provider"):
        build_model({"provider": "skynet", "model": "t-800"}, LIVE)


@pytest.mark.live
@pytest.mark.skipif(not os.environ.get("GROQ_API_KEY"), reason="needs GROQ_API_KEY in the env")
def test_live_openai_compat_groq():  # pragma: no cover - only with -m live and a free key
    from src.api.config import Config

    client = build_model(
        {"provider": "groq", "model": "llama-3.3-70b-versatile"},
        {"AGENTARENA_MODE": "live", "GROQ_API_KEY": Config.GROQ_API_KEY},
    )
    response = client.complete([{"role": "user", "content": "Reply with the word ok."}], [])
    assert response.text and response.input_tokens > 0
