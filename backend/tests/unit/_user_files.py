"""Where the preference and credential stores keep a user's files."""

from __future__ import annotations

from pathlib import Path

from ldaca_wordflow.infrastructure.storage.layout import user_root
from ldaca_wordflow.services.provider_credentials import _CREDENTIALS_FILENAME
from ldaca_wordflow.services.user_preferences import _PREFERENCES_FILENAME
from ldaca_wordflow.settings import Settings


def user_preferences_path(settings: Settings, user_id: str) -> Path:
    return user_root(settings, user_id) / _PREFERENCES_FILENAME


def user_provider_credentials_path(settings: Settings, user_id: str) -> Path:
    return user_root(settings, user_id) / _CREDENTIALS_FILENAME
