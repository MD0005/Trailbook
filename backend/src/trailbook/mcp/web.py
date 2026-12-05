"""The HTTP side of the MCP server: `POST /mcp` (Streamable HTTP, plain JSON answers), the
download links `/mcp/file/{ticket}`, the settings API behind Settings > MCP, and the guard of
the extra port that serves nothing but these two."""

from __future__ import annotations

import contextlib
import hmac
import json
import os
import re
from contextlib import closing
from pathlib import Path
from urllib.parse import quote

from starlette.concurrency import run_in_threadpool
from starlette.exceptions import HTTPException
from starlette.requests import ClientDisconnect, Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

from .. import db, homeassistant, importer
from . import access, bundle, protocol
from .common import Ctx, ToolError

PORT_ENV = "TRAILBOOK_MCP_PORT"  # set in the container: an extra port with only the MCP
MAX_BODY = 1_000_000


def extra_port() -> int | None:
    try:
        return int(os.environ.get(PORT_ENV) or 0) or None
    except ValueError:
        return None


def is_public_path(path: str) -> bool:
    """The paths with their own access check (the MCP token or a signed link): exactly the
    two MCP routes. One segment after /mcp/file/: a longer path (`x/../..`) matches no route
    and would reach the app's files."""
    return path == "/mcp" or re.fullmatch(r"/mcp/file/[^/]+", path) is not None


class PortGuard:
    """ASGI middleware: a request that came in on the MCP port reaches only the MCP paths. The
    port is the connection's own (not the Host header), so it cannot be talked around."""

    def __init__(self, app, port: int):
        self.app = app
        self.port = port

    async def __call__(self, scope, receive, send):
        if scope["type"] != "lifespan":
            server = scope.get("server")
            if server and server[1] == self.port and not is_public_path(scope.get("path", "")):
                if scope["type"] != "http":
                    return await send({"type": "websocket.close", "code": 1008})
                return await Response("Not found", status_code=404)(scope, receive, send)
        return await self.app(scope, receive, send)


def routes(db_path: str, port: int | None = None) -> list[Route]:
    data_dir = Path(db_path).resolve().parent

    def base_url(request: Request) -> str:
        scheme = request.headers.get("x-forwarded-proto", "").split(",")[0].strip()
        if scheme not in ("http", "https"):
            scheme = request.url.scheme
        host = request.headers.get("host") or request.url.netloc
        if not re.fullmatch(r"[\w.\-\[\]:]+", host):
            raise HTTPException(400, "invalid Host header")
        return f"{scheme}://{host}"

    @contextlib.contextmanager
    def context(base: str, secret: str):
        """The Ctx of one call, for the token the request was let in with: refused when that
        was replaced meanwhile, so it never gets the people shared with a newer one."""
        with closing(access.read_only(db_path)) as c:
            c.execute("BEGIN")  # one snapshot: the token checked and everything read after it
            current = access.token(c) or ""
            same = hmac.compare_digest(current.encode(), secret.encode())
            if not access.enabled(c) or not same:
                raise ToolError("MCP is off or the token was replaced")
            yield Ctx(c, access.grants(c), data_dir, secret, base)

    def state() -> tuple[bool, str | None]:
        with closing(access.read_only(db_path)) as c:
            return access.enabled(c), access.token(c)

    async def endpoint(request: Request):
        on, secret = await run_in_threadpool(state)
        if not on or not secret:
            return JSONResponse({"error": "MCP is off (Trailbook > Settings > MCP)"}, 403)
        # a web page in a browser sends Origin; the assistants' own clients do not
        if "origin" in request.headers:
            return JSONResponse({"error": "browser requests are not accepted"}, 403)
        given = request.headers.get("authorization", "")
        if not hmac.compare_digest(given.encode(), f"Bearer {secret}".encode()):
            return JSONResponse(
                {"error": "wrong or missing token (Trailbook > Settings > MCP)"},
                401,
                headers={"WWW-Authenticate": "Bearer"},
            )
        if request.method != "POST":
            return Response(status_code=405, headers={"Allow": "POST"})
        body = bytearray()
        try:
            async for chunk in request.stream():
                body += chunk
                if len(body) > MAX_BODY:
                    return JSONResponse({"error": "request too large"}, 413)
        except ClientDisconnect:  # the assistant gave up on the request: nobody to answer
            return Response(status_code=499)
        try:
            message = json.loads(bytes(body))
        except ValueError:
            return JSONResponse({"error": "invalid JSON"}, 400)
        version = request.headers.get("mcp-protocol-version")
        method = message.get("method") if isinstance(message, dict) else None
        # A client of the stateless revision probes first: an empty 400 makes it fall back
        # to initialize, which every revision before it uses.
        if method == "server/discover" or (
            version and version not in protocol.VERSIONS and method != "initialize"
        ):
            return Response(status_code=400)
        base = base_url(request)

        def make():
            return context(base, secret)

        def answer():
            if isinstance(message, list):  # batches of the 2025-03-26 revision
                found = [protocol.handle(m, make) for m in message[:20]]
                return [f for f in found if f is not None] or None
            return protocol.handle(message, make)

        try:
            result = await run_in_threadpool(answer)
        except ToolError as exc:
            return JSONResponse({"error": str(exc)}, 403)
        if result is None:
            return Response(status_code=202)
        return JSONResponse(result)

    async def download(request: Request):
        from .files import fetch

        def work():
            on, secret = state()
            what = access.open_ticket(secret, request.path_params["ticket"]) if secret else None
            if not on or what is None:
                raise HTTPException(404, "the link is not valid any more: ask for a new one")
            try:
                with context(base_url(request), secret) as ctx:
                    return fetch(ctx, what)
            except ToolError as exc:
                raise HTTPException(404, str(exc)) from exc

        body, name = await run_in_threadpool(work)
        return Response(
            body,
            media_type="application/octet-stream",
            headers={
                "Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}",
                "Cache-Control": "no-store",
            },
        )

    # ---- Settings > MCP (the app's own API, behind its login) -----------------------------

    def settings(c) -> dict:
        return {
            "enabled": access.enabled(c),
            "persons": access.grants(c),
            "token": access.token(c),
            "addon": homeassistant.available(),
            "port": port,
        }

    async def settings_get(request: Request):
        with closing(db.connect(db_path, apply_migrations=False)) as c:
            if access.enabled(c) and not access.token(c):  # after a restore
                access.new_token(c)
            return JSONResponse(settings(c))

    async def settings_put(request: Request):
        data = await request.json()
        on, chosen = data.get("enabled"), data.get("persons")
        if on is not None and not isinstance(on, bool):
            raise HTTPException(400, "enabled must be true or false")
        with closing(db.connect(db_path, apply_migrations=False)) as c:
            if chosen is not None:
                known = {
                    r["id"]
                    for r in c.execute("SELECT id FROM persons WHERE id != ?",
                                       (importer.UNASSIGNED,))
                }  # fmt: skip
                if not isinstance(chosen, dict) or not all(
                    p in known
                    and isinstance(groups, list)
                    and all(g in access.GROUPS for g in groups)
                    for p, groups in chosen.items()
                ):
                    wanted = ", ".join(access.GROUPS)
                    raise HTTPException(400, f"persons: {{person id: [{wanted}]}}")
            access.save(c, on, chosen)
            return JSONResponse(settings(c))

    async def new_token(request: Request):
        with closing(db.connect(db_path, apply_migrations=False)) as c:
            access.new_token(c)
            return JSONResponse(settings(c))

    async def extension(request: Request):
        url = request.query_params.get("url", "")
        if not re.fullmatch(r"https?://[\w.\-\[\]:]+/mcp", url):
            raise HTTPException(400, "url must look like http://host:port/mcp")
        return Response(
            bundle.build(url),
            media_type="application/octet-stream",
            headers={"Content-Disposition": 'attachment; filename="trailbook.mcpb"'},
        )

    return [
        Route("/mcp", endpoint, methods=["GET", "POST", "DELETE"]),
        Route("/mcp/file/{ticket}", download),
        Route("/api/mcp", settings_get),
        Route("/api/mcp", settings_put, methods=["PUT"]),
        Route("/api/mcp/token", new_token, methods=["POST"]),
        Route("/api/mcp/extension", extension),
    ]
