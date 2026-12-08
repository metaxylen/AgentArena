"""Shared pytest fixtures, following the Flask testing docs (T-101)."""

import pytest

from src.api import create_app
from src.api.config import TestConfig


@pytest.fixture()
def app():
    """A fresh app per test: TestConfig, a new in-memory store, no persistence."""
    return create_app(TestConfig)


@pytest.fixture()
def client(app):
    return app.test_client()


@pytest.fixture()
def runner(app):
    return app.test_cli_runner()
