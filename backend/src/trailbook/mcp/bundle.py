"""The Claude Desktop extension (`trailbook.mcpb`): a zip of a manifest and the bridge, which
asks for the server's address and the token when it is installed. The token is not inside."""

from __future__ import annotations

import io
import json
import zipfile
from pathlib import Path

from .. import __version__

BRIDGE = Path(__file__).parent / "bridge.js"


def manifest(url: str) -> dict:
    return {
        "manifest_version": "0.3",
        "name": "trailbook",
        "display_name": "Trailbook",
        "version": __version__ if __version__[:1].isdigit() else "0.0.0",
        "description": "Read-only access to your Trailbook training log in the local network.",
        "author": {"name": "Trailbook"},
        "server": {
            "type": "node",
            "entry_point": "server/index.js",
            "mcp_config": {
                "command": "node",
                "args": ["${__dirname}/server/index.js"],
                "env": {
                    "TRAILBOOK_URL": "${user_config.url}",
                    "TRAILBOOK_TOKEN": "${user_config.token}",
                },
            },
        },
        "user_config": {
            "url": {
                "type": "string",
                "title": "Trailbook MCP address",
                "description": "Shown in Trailbook > Settings > MCP.",
                "default": url,
                "required": True,
            },
            "token": {
                "type": "string",
                "title": "Token",
                "description": "Copy it from Trailbook > Settings > MCP.",
                "sensitive": True,
                "required": True,
            },
        },
        "tools_generated": True,
        "compatibility": {"platforms": ["win32", "darwin", "linux"]},
    }


def build(url: str) -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("manifest.json", json.dumps(manifest(url), indent=2))
        z.writestr("server/index.js", BRIDGE.read_bytes())
    return out.getvalue()
