"""In the Home Assistant add-on the app is reached only through Ingress.

Home Assistant's Ingress logs the person in and forwards the request from the Supervisor
(172.30.32.2, or wherever the name `supervisor` resolves to). The app has no login of its own
there, so without this guard any other add-on or container on the same Docker network could
open `http://<add-on>:8099` and see everything. The guard answers 403 to a connection from any
other address. The MCP keeps working: its own paths check a token or a signed link, and its
extra port is limited to them (`mcp.web.PortGuard`).

The address is the one of the TCP connection, never a header, so it cannot be talked around.
`TRAILBOOK_INGRESS_IPS` (comma separated) replaces the default if Home Assistant ever changes it.
"""

from __future__ import annotations

import asyncio
import ipaddress
import logging
import os
import socket
import time

from starlette.responses import PlainTextResponse

from .mcp.web import is_public_path

ENV = "TRAILBOOK_INGRESS_IPS"
DEFAULT_IPS = "172.30.32.2"
SUPERVISOR_HOST = "supervisor"  # the Supervisor's name on the add-on network
RESOLVE_EVERY_S = 30.0
log = logging.getLogger("trailbook.ingress")


def supervisor_ips() -> set[str]:
    """Where the Supervisor (which carries Ingress) is on this network, asked by name, so a
    different address than the usual one still works."""
    try:
        found = socket.getaddrinfo(SUPERVISOR_HOST, None, type=socket.SOCK_STREAM)
    except OSError:
        return set()
    return {str(i[4][0]) for i in found}


def allowed_ips() -> set[str]:
    raw = os.environ.get(ENV) or DEFAULT_IPS
    return {p.strip() for p in raw.split(",") if p.strip()}


def _allowed(host: str | None, ips: set[str]) -> bool:
    try:
        addr = ipaddress.ip_address(host or "")
    except ValueError:
        return False
    if addr.is_loopback:  # the container itself (a health check, `docker exec`)
        return True
    return str(addr) in ips


class IngressGuard:
    """ASGI middleware: the app's own port answers only Ingress (see the module text)."""

    def __init__(self, app, mcp_port: int | None = None):
        self.app = app
        self.mcp_port = mcp_port
        self.ips = allowed_ips()
        self._warned: set[str] = set()
        self._resolved_at = float("-inf")

    async def _is_supervisor(self, host: str | None) -> bool:
        """A stranger's address may be the Supervisor under another address: ask by name (not
        more often than every RESOLVE_EVERY_S) and remember what it says."""
        if time.monotonic() - self._resolved_at < RESOLVE_EVERY_S:
            return False
        self._resolved_at = time.monotonic()
        self.ips |= await asyncio.to_thread(supervisor_ips)
        return _allowed(host, self.ips)

    async def __call__(self, scope, receive, send):
        if scope["type"] == "lifespan":
            return await self.app(scope, receive, send)
        server = scope.get("server")
        if self.mcp_port and server and server[1] == self.mcp_port:
            return await self.app(scope, receive, send)  # PortGuard limits it to the MCP
        if scope["type"] == "http" and is_public_path(scope.get("path", "")):
            return await self.app(scope, receive, send)  # the MCP checks its own token
        client = scope.get("client")
        host = client[0] if client else None
        if _allowed(host, self.ips) or await self._is_supervisor(host):
            return await self.app(scope, receive, send)
        if host not in self._warned and len(self._warned) < 20:
            self._warned.add(host)
            log.warning(
                "refused a connection from %s: only Home Assistant Ingress may connect", host
            )
        if scope["type"] != "http":
            return await send({"type": "websocket.close", "code": 1008})
        return await PlainTextResponse("Open Trailbook through Home Assistant.", 403)(
            scope, receive, send
        )
