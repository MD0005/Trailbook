"""The HTTP side of the MCP server: `POST /mcp` (Streamable HTTP, plain JSON answers), the
download links `/mcp/file/{ticket}`, the settings API behind Settings > MCP, and the guard of
the extra port that serves nothing but these two."""

from __future__ import annotations

import contextlib
import hmac
import json
import os
import re
import tempfile
from contextlib import closing
from html import escape as html_escape
from pathlib import Path
from urllib.parse import quote

from starlette.concurrency import run_in_threadpool
from starlette.exceptions import HTTPException
from starlette.requests import ClientDisconnect, Request
from starlette.responses import HTMLResponse, JSONResponse, Response
from starlette.routing import Route

from .. import db, health, homeassistant, importer
from . import access, bundle, protocol
from .common import Ctx, ToolError

UPLOAD_PAGE = """<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Trailbook – add a file</title>
<style>
body{font:16px system-ui,sans-serif;margin:0;min-height:100vh;display:grid;place-items:center;
background:#f4f4f2;color:#222}
main{width:min(30rem,92vw)}
h1{font-size:1.1rem;margin:0 0 .25rem}
p{margin:.25rem 0 1rem;color:#666}
label{display:block;border:2px dashed #aaa;border-radius:12px;padding:2.5rem 1rem;
text-align:center;cursor:pointer;background:#fff}
label.over{border-color:#2a6;background:#eefaf2}
input{display:none}
ul{list-style:none;padding:0;margin:1rem 0 0}
li{padding:.35rem 0;border-bottom:1px solid #ddd}
.ok{color:#176b3a}.bad{color:#b3261e}
</style></head><body><main>
<h1>Add a file to the entry</h1>
<p>{{title}}</p>
<label id="drop"><input id="file" type="file" multiple>
Drop a file here or click to choose (PDF, photo or any file, up to 50 MB each)</label>
<p>Larger files: keep them on your own disk and give the assistant the folder path.</p>
<ul id="log"></ul>
</main>
<script>
const log = document.getElementById("log"), drop = document.getElementById("drop");
async function send(file) {
  const li = document.createElement("li");
  li.textContent = file.name + " …";
  log.prepend(li);
  try {
    const r = await fetch(location.pathname + "?name=" + encodeURIComponent(file.name),
      { method: "POST", body: file });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || r.status);
    li.textContent = file.name + " – added"; li.className = "ok";
  } catch (e) { li.textContent = file.name + " – " + e.message; li.className = "bad"; }
}
document.getElementById("file").onchange = (e) => { [...e.target.files].forEach(send); e.target.value = ""; };
["dragover", "dragenter"].forEach((n) => drop.addEventListener(n, (e) => { e.preventDefault(); drop.classList.add("over"); }));
["dragleave", "drop"].forEach((n) => drop.addEventListener(n, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
drop.addEventListener("drop", (e) => [...e.dataTransfer.files].forEach(send));
</script></body></html>
"""  # noqa: E501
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
    return path == "/mcp" or re.fullmatch(r"/mcp/(file|upload)/[^/]+", path) is not None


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
            yield Ctx(c, access.grants(c), data_dir, secret, base, db_path=Path(db_path))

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
            if not on or what is None or "op" in what:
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

    # ---- Health: attaching a file to an entry from the assistant's link ---------------------

    def upload_target(request: Request) -> tuple[str, str, int, str]:
        """(secret, person id, entry id, entry title) a valid upload link points to."""
        on, secret = state()
        what = access.open_ticket(secret, request.path_params["ticket"]) if secret else None
        if not on or not what or what.get("op") != "health_upload":
            raise HTTPException(404, "the link is not valid any more: ask for a new one")
        pid, eid = what["p"], what["e"]
        try:
            with context(base_url(request), secret) as ctx:
                if not ctx.has(pid, "health_write"):
                    raise ToolError("not shared for writing")
                row = health.get_row(ctx.conn, pid, eid)
        except (ToolError, health.HealthError) as exc:
            raise HTTPException(404, "the link is not valid any more") from exc
        return secret, pid, eid, f"{row['date']}  {row['title']}"

    async def upload_page(request: Request):
        _, _, _, title = await run_in_threadpool(upload_target, request)
        return HTMLResponse(
            UPLOAD_PAGE.replace("{{title}}", html_escape(title)),
            headers={
                "Cache-Control": "no-store",
                "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; "
                "script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; "
                "form-action 'none'",
                "Referrer-Policy": "no-referrer",
            },
        )

    async def upload_file(request: Request):
        _, pid, eid, _ = await run_in_threadpool(upload_target, request)
        if int(request.headers.get("content-length") or 0) > health.MAX_FILE:
            raise HTTPException(413, health.TOO_BIG)
        folder = data_dir / health.FILES_DIR
        folder.mkdir(parents=True, exist_ok=True)
        fd, tmp_name = tempfile.mkstemp(dir=folder, suffix=".part")
        tmp = Path(tmp_name)
        try:
            size = 0
            with os.fdopen(fd, "wb") as out:
                async for chunk in request.stream():
                    size += len(chunk)
                    if size > health.MAX_FILE:
                        raise HTTPException(413, health.TOO_BIG)
                    out.write(chunk)

            def store():
                upload_target(request)  # the link and the permission, once more before writing
                with closing(access.health_writer(db_path)) as w:
                    return health.add_file(
                        w, data_dir, pid, eid, request.query_params.get("name") or "", tmp
                    )

            try:
                info = await run_in_threadpool(store)
            except health.HealthError as exc:
                raise HTTPException(exc.status, str(exc)) from exc
            return JSONResponse(info, status_code=201)
        except ClientDisconnect:
            return Response(status_code=499)
        finally:
            tmp.unlink(missing_ok=True)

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
        Route("/mcp/upload/{ticket}", upload_page),
        Route("/mcp/upload/{ticket}", upload_file, methods=["POST"]),
        Route("/api/mcp", settings_get),
        Route("/api/mcp", settings_put, methods=["PUT"]),
        Route("/api/mcp/token", new_token, methods=["POST"]),
        Route("/api/mcp/extension", extension),
    ]
