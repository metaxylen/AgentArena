"""Model clients: offline mocks (T-104) and the OpenAI-compatible client (T-205)."""

from .factory import ModelUnavailable, build_model
from .mock import MOCK_STYLES, MockModel, ScriptedModel
from .openai_compat import OpenAICompatModel
from .pricing import estimate_cost

__all__ = [
    "MOCK_STYLES",
    "MockModel",
    "ModelUnavailable",
    "OpenAICompatModel",
    "ScriptedModel",
    "build_model",
    "estimate_cost",
]
