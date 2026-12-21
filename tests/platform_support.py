"""What the OS running the tests can do (T-510), for skip marks that need a real probe."""

import os
import tempfile
from pathlib import Path

import pytest


def _can_symlink():
    """True when this process may create a symlink.

    `hasattr(os, "symlink")` is not enough: Windows has the function, but creating a link
    needs admin rights or developer mode (WinError 1314 otherwise).
    """
    if not hasattr(os, "symlink"):
        return False
    with tempfile.TemporaryDirectory() as folder:
        target = Path(folder) / "target"
        target.write_text("", encoding="utf-8")
        try:
            (Path(folder) / "link").symlink_to(target)
        except OSError:
            return False
    return True


needs_symlinks = pytest.mark.skipif(
    not _can_symlink(), reason="this OS user cannot create symlinks"
)
