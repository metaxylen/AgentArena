"""App configuration: defaults and limits (PLAN.md section 5), read from `.env` and the environment.

`create_app()` loads `Config`, then applies an optional override (a dict or another class).
Tests use `TestConfig`.
"""

import os
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[2]

# Values already in the environment win over the ones in .env.
load_dotenv(ROOT / ".env")

MODES = ("mock", "live")
ENGINES = ("demo", "real")


def _env_int(name, default):
    return int(os.environ.get(name, default))


def _env_float(name, default):
    return float(os.environ.get(name, default))


class Config:
    # Signs the session cookie and the CSRF tokens. Set a long random value in .env for any
    # shared deployment: `python -c "import secrets; print(secrets.token_hex(32))"`.
    SECRET_KEY = os.environ.get("SECRET_KEY", "dev-only-not-a-secret")
    PORT = _env_int("PORT", 5000)
    DEBUG = os.environ.get("FLASK_DEBUG") == "1"

    # Finished battles are saved here (T-102); None turns persistence off.
    BATTLES_FILE = os.environ.get("BATTLES_FILE", str(ROOT / "instance" / "battles.json"))
    # Accounts (S-06): usernames and password hashes; None keeps them in memory only.
    USERS_FILE = os.environ.get("USERS_FILE", str(ROOT / "instance" / "users.json"))
    DATA_DIR = ROOT / "data"
    # Seed the demo history from data/demo_battles.json at start, also when nothing is saved to
    # disk (BATTLES_FILE empty), so a first load never shows 0 battles and 0 votes (T-604-B).
    DEMO_HISTORY = os.environ.get("DEMO_HISTORY", "1") != "0"

    # "demo" (default): scripted battles, no engine runs. "real": the agent engine of src/agents
    # runs every new battle (stretch, T-303); with AGENTARENA_MODE=mock it uses mock models only.
    ENGINE = os.environ.get("ENGINE", "demo")
    # The function that starts a real battle; None means src.agents.runner.start_battle.
    BATTLE_RUNNER = None
    # Seconds the SSE stream of a real battle waits for its next event before it gives up.
    LIVE_STREAM_TIMEOUT_S = _env_int("LIVE_STREAM_TIMEOUT_S", 300)

    # "mock" never calls a model provider; "live" uses the keys in .env.
    AGENTARENA_MODE = os.environ.get("AGENTARENA_MODE", "mock")
    JUDGE_AGENT_SLUG = os.environ.get("JUDGE_AGENT_SLUG", "")

    # Free-tier provider keys for the stretch engine (T-205); empty = that provider is off.
    GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY", "")
    GROQ_API_KEY = os.environ.get("GROQ_API_KEY", "")
    OPENROUTER_API_KEY = os.environ.get("OPENROUTER_API_KEY", "")
    OLLAMA_BASE_URL = os.environ.get("OLLAMA_BASE_URL", "http://localhost:11434")

    # Limits, PLAN.md section 5 (hard caps in code).
    MIN_AGENTS = 2
    MAX_AGENTS = 4
    MAX_STEPS = _env_int("MAX_STEPS", 8)
    AGENT_WALL_TIME_S = _env_int("AGENT_WALL_TIME_S", 90)
    MAX_TOKENS_PER_AGENT = _env_int("MAX_TOKENS_PER_AGENT", 20_000)
    TOOL_TIMEOUT_S = _env_int("TOOL_TIMEOUT_S", 5)
    TOOL_OUTPUT_CHARS = _env_int("TOOL_OUTPUT_CHARS", 4_000)
    BATTLES_PER_SESSION_PER_HOUR = _env_int("BATTLES_PER_SESSION_PER_HOUR", 100)
    TASKS_PER_SESSION_PER_HOUR = _env_int("TASKS_PER_SESSION_PER_HOUR", 5)  # S-03
    DAILY_BUDGET_USD = _env_float("DAILY_BUDGET_USD", 1.00)
    WORKER_THREADS = _env_int("WORKER_THREADS", 8)

    # Demo stream: real milliseconds waited per millisecond of agent time; 0 = no waiting.
    STREAM_TIME_SCALE = _env_float("STREAM_TIME_SCALE", 2.2)

    SESSION_COOKIE_HTTPONLY = True
    SESSION_COOKIE_SAMESITE = "Lax"
    # CSRF tokens for the account routes (Flask-WTF, S-06) last as long as the session, so a
    # login form left open for an hour still works.
    WTF_CSRF_TIME_LIMIT = None
    # largest request body Flask accepts; larger ones get the JSON 413 (T-502)
    MAX_CONTENT_LENGTH = 16 * 1024


class TestConfig(Config):
    TESTING = True
    SECRET_KEY = "test-only"
    BATTLES_FILE = None
    USERS_FILE = None
    DEMO_HISTORY = False  # tests start from an empty store
    AGENTARENA_MODE = "mock"
    ENGINE = "demo"
    GEMINI_API_KEY = GROQ_API_KEY = OPENROUTER_API_KEY = ""
    STREAM_TIME_SCALE = 0
