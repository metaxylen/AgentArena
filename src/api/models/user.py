"""Accounts (S-06): usernames and salted password hashes in a JSON file next to the battles.

    {"version": 1,
     "users": {"ada_l": {"password_hash": "scrypt:32768:8:1$...", "created_at": 1765000000.0}}}

Passwords are hashed with `werkzeug.security` (scrypt with a random salt); the plain password
is never stored or logged. `path=None` keeps the accounts in memory only (tests).
"""

import functools
import json
import logging
import threading
import time
from pathlib import Path

from werkzeug.security import check_password_hash, generate_password_hash

from .. import persistence

VERSION = 1

log = logging.getLogger(__name__)


@functools.cache
def _dummy_hash():
    """A hash to check against when the username is unknown, so a failed login takes as long
    whether or not the account exists (no user enumeration by timing)."""
    return generate_password_hash("no-such-user-placeholder")


def _read(path):
    try:
        with open(path, encoding="utf-8") as handle:
            data = json.load(handle)
    except FileNotFoundError:
        return {}
    except (OSError, ValueError) as err:
        log.warning("Ignoring unreadable users file %s: %s", path, err)
        return {}
    if (
        not isinstance(data, dict)
        or data.get("version") != VERSION
        or not isinstance(data.get("users"), dict)
    ):
        log.warning("Ignoring users file %s: not a version %s users file", path, VERSION)
        return {}
    return data["users"]


class UserStore:
    def __init__(self, path=None):
        self._path = Path(path) if path else None
        self._lock = threading.Lock()
        self._users = _read(self._path) if self._path else {}

    def exists(self, username):
        with self._lock:
            return username in self._users

    def password_hash(self, username):
        with self._lock:
            return self._users[username]["password_hash"]

    def create(self, username, password):
        """Add the account; False when the username is taken."""
        password_hash = generate_password_hash(password)  # slow on purpose: outside the lock
        with self._lock:
            if username in self._users:
                return False
            self._users[username] = {"password_hash": password_hash, "created_at": time.time()}
            self._save()
            return True

    def check(self, username, password):
        """True when `password` matches the account's hash."""
        with self._lock:
            user = self._users.get(username)
        if user is None:
            check_password_hash(_dummy_hash(), password)
            return False
        return check_password_hash(user["password_hash"], password)

    def _save(self):
        """Write every account; the caller holds the lock."""
        if self._path is None:
            return
        try:
            persistence.write_json(self._path, {"version": VERSION, "users": self._users})
        except OSError as err:
            # the account still works until a restart; the log says why it did not persist
            log.error("Could not save users to %s: %s", self._path, err)
