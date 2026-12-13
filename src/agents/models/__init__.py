"""Model clients: the offline mock models (T-104); real providers come with T-205."""

from .mock import MOCK_STYLES, MockModel, ScriptedModel

__all__ = ["MOCK_STYLES", "MockModel", "ScriptedModel"]
