"""Trailbook — self-hosted training log."""

import os
import re
from pathlib import Path

try:  # written by the Windows build (windows/build.py), not in the repository
    from ._version import VERSION as _BUILT
except ImportError:
    _BUILT = None


def _source_version() -> str | None:
    """The add-on version of a run from the repository (trailbook/config.yaml)."""
    try:
        config = Path(__file__).resolve().parents[3] / "trailbook" / "config.yaml"
        text = config.read_text("utf-8")
    except (OSError, IndexError):
        return None
    m = re.search(r'^version:\s*"([^"]+)"', text, re.M)
    return m.group(1) if m else None


# The add-on image sets its version, so the UI shows which update is running.
__version__ = os.environ.get("TRAILBOOK_VERSION") or _BUILT or _source_version() or "0.1.0"

# Bump when the importer starts producing different or additional data,
# so older activities can be reprocessed.
# v2: activity types; v3: more stream channels; v4: workout targets;
# v5: time in zones, metabolic calories; v6: devices; v7: stamina fields
IMPORTER_VERSION = 9
