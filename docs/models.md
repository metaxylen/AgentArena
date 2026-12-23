# Models and providers (stretch engine)

The demo needs no model and no key. This page is for the stretch engine (`AGENTARENA_MODE=live`), which calls real models through one OpenAI-compatible client (`src/agents/models/openai_compat.py`). Every provider below has a free tier; **never put a paid key in `.env`**, and never commit `.env`.

## Turning the real engine on

`ENGINE=demo` (the default) keeps the scripted battles. `ENGINE=real` makes every new battle run through the real engine (`src/agents/runner.py`): agent loop, tools, judge and scoring, streamed live. With `AGENTARENA_MODE=mock` (also the default) the agents are offline mock models, so `ENGINE=real` alone needs no key:

```bash
ENGINE=real python run.py
```

Real battles live in memory only; they are not written to `instance/battles.json`, because a model run cannot be replayed after a restart.

## From profile to client

How a contestant becomes a client (`src/agents/models/factory.py`):

- `AGENTARENA_MODE=mock` (the default) or `provider: "mock"` gives a `MockModel`: offline, deterministic, no key.
- Otherwise the provider's base URL and key below are used. A missing key raises `ModelUnavailable`, so that agent cannot run; the others still can.
- Keys are read only from `.env` through `src/api/config.py`.

| Provider | `provider` | Base URL | Key in `.env` | Tool calling | Free tier |
|---|---|---|---|---|---|
| Google Gemini | `gemini` | `https://generativelanguage.googleapis.com/v1beta/openai/` | `GEMINI_API_KEY` | yes | yes, rate-limited per model |
| Groq | `groq` | `https://api.groq.com/openai/v1` | `GROQ_API_KEY` | yes | yes, rate-limited per model |
| OpenRouter | `openrouter` | `https://openrouter.ai/api/v1` | `OPENROUTER_API_KEY` | model-dependent | `:free` model variants only |
| Ollama (local) | `ollama` | `OLLAMA_BASE_URL` + `/v1` (default `http://localhost:11434/v1`) | none | model-dependent (llama3.1 supports it) | runs on your machine |

Official pages to check before a live run (free-tier limits change often, so read the current numbers there instead of trusting a copy here):

- Gemini OpenAI compatibility: https://ai.google.dev/gemini-api/docs/openai, limits: https://ai.google.dev/gemini-api/docs/rate-limits, pricing: https://ai.google.dev/gemini-api/docs/pricing
- Groq OpenAI compatibility: https://console.groq.com/docs/openai, limits: https://console.groq.com/docs/rate-limits, pricing: https://groq.com/pricing
- OpenRouter quickstart: https://openrouter.ai/docs/quickstart, models and prices: https://openrouter.ai/models
- Ollama OpenAI compatibility: https://github.com/ollama/ollama/blob/main/docs/openai.md

These URLs and base URLs were written from the providers' documentation as known to the author on 2026-12-13 and were **not re-checked against a live API in the PR that added them** (no key was used). T-505, the real-model smoke run, is where they get confirmed.

## How to get a free key

- **Gemini**: sign in at Google AI Studio (https://aistudio.google.com), "Get API key", create a key in a new project. No billing account needed for the free tier.
- **Groq**: create an account at https://console.groq.com, then "API Keys" and "Create API Key".
- **OpenRouter**: create an account at https://openrouter.ai, then "Keys". Use only models whose id ends in `:free` so no credit is spent.
  The two OpenRouter model ids in `data/agents.json` do not end in `:free`. Do not run them live with a funded account as they are; change the id to a `:free` variant first, if OpenRouter offers one.
- **Ollama**: install from https://ollama.com, run `ollama pull llama3.1:8b`, keep `ollama serve` running; no key.

## Estimated cost

Free-tier calls cost the team nothing. `src/agents/models/pricing.py` keeps the paid list price per million tokens for each catalog model, so the cost column shows what the same run would cost at list price. Unknown models count as 0. Update the table there (with the date) when a provider changes its prices.

## Tests

Unit tests use a fake client and never touch the network. One test is marked `live`; it runs only with `python -m pytest -m live -k openai_compat` and a `GROQ_API_KEY` in the environment.
