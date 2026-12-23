"""Battles and votes on disk (T-211), so a server restart keeps the leaderboard and old links.

Battles are deterministic (`build_battle` depends only on the battle id, the task, the agents
and the battle's secret `seed`), so the file holds only the inputs and the votes; the store
rebuilds the rest:

    {"version": 1, "next_id": 7,
     "battles": [{"id": 6, "task_id": 3, "agent_ids": [1, 2, 3], "seed": "9c2f...",
                  "finished": true, "mode": "blind", "votes": [
                      {"visitor": "3f9a0c1b7e2d4a65", "participant_id": 61, "at": 1765000000.0},
                      {"visitor": "c04e8b2f19d7a3e0", "participant_id": null, "at": 1765000060.0}
                  ]}]}

`visitor` is the session id of the visitor who voted (T-208): one vote per visitor and battle.
Warm-start votes, and votes saved before T-208, use the visitor "demo". `mode` is "blind" or
"side" (T-411); a battle saved without it is blind. `"showcase": true` marks a warm-start battle
whose result the home list shows to every visitor. `seed` is null for warm-start battles and
missing in files saved before it: those battles come from the public ids alone.
Tasks visitors submitted (S-03) go in an optional `"tasks"` list of
`{"id", "title", "prompt", "category", "difficulty"}`; the store adds the rest on load.

This module only reads and writes files; `DemoStore` decides what goes in them.
"""

import json
import logging
import os
import tempfile
from pathlib import Path

VERSION = 1

log = logging.getLogger(__name__)


def read_battles(path):
    """The saved state as a dict, or None when the file is missing or unreadable.

    A corrupt file is logged and ignored, so a bad save never keeps the demo from starting.
    """
    path = Path(path)
    try:
        with open(path, encoding="utf-8") as handle:
            data = json.load(handle)
    except FileNotFoundError:
        return None
    except (OSError, ValueError) as err:
        log.warning("Ignoring unreadable battles file %s: %s", path, err)
        return None
    if (
        not isinstance(data, dict)
        or data.get("version") != VERSION
        or not isinstance(data.get("battles"), list)
        or not isinstance(data.get("next_id"), int)
    ):
        log.warning("Ignoring battles file %s: not a version %s battles file", path, VERSION)
        return None
    return data


def write_battles(path, next_id, battles, tasks=None):
    """Write the state atomically (see `write_json`)."""
    data = {"version": VERSION, "next_id": next_id, "battles": battles}
    if tasks:  # the tasks visitors submitted (S-03); older files have no "tasks" key
        data["tasks"] = tasks
    write_json(path, data)


def write_json(path, data):
    """Write `data` atomically: a temp file in the same folder, then `os.replace`.

    A crash in the middle leaves the old file in place instead of half a JSON document.
    The users store (S-06) saves through this too.
    """
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=path.name, suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(data, handle, separators=(",", ":"))
        os.replace(tmp, path)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise


def read_warm_start(path):
    """The warm-start list from `data/demo_battles.json` (T-212), or None when there is none.

    Shape: `[{"task_slug": ..., "agent_slugs": [...], "vote_slug": ...}]`; `vote_slug` null is
    a tie, no `vote_slug` key means the battle was not voted on.
    """
    path = Path(path)
    try:
        with open(path, encoding="utf-8") as handle:
            data = json.load(handle)
    except FileNotFoundError:
        return None
    except (OSError, ValueError) as err:
        log.warning("Ignoring unreadable warm-start file %s: %s", path, err)
        return None
    if not isinstance(data, list):
        log.warning("Ignoring warm-start file %s: expected a list", path)
        return None
    return data


def delete_battles(path):
    """Remove the saved file; True when there was one."""
    try:
        Path(path).unlink()
    except FileNotFoundError:
        return False
    return True
