"""PORT and STREAM_TIME_SCALE come from the environment through Config (T-308)."""

import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
READ = (
    "import json; from src.api.config import Config; "
    "print(json.dumps([Config.PORT, Config.STREAM_TIME_SCALE]))"
)


def read_config(**env):
    """Import Config in a fresh interpreter, so the module reads this environment once."""
    clean = {k: v for k, v in os.environ.items() if k not in ("PORT", "STREAM_TIME_SCALE")}
    out = subprocess.run(
        [sys.executable, "-c", READ],
        cwd=ROOT,
        env={**clean, **env},
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(out.stdout)


def test_defaults_when_the_environment_is_empty():
    assert read_config() == [5000, 2.2]


def test_both_values_follow_the_environment():
    assert read_config(PORT="5057", STREAM_TIME_SCALE="0") == [5057, 0.0]


def test_only_config_reads_the_environment():
    """T-101's verify: os.environ appears in config.py only, not in run.py or another module."""
    files = [ROOT / "run.py", *sorted((ROOT / "src").rglob("*.py"))]
    readers = [f.relative_to(ROOT).as_posix() for f in files if "os.environ" in f.read_text()]
    assert readers == ["src/api/config.py"]
