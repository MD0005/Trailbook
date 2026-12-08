"""HTTP routes of Health (SPEC §12g): `/api/health/…`. Logic lives in `health.py`."""

from __future__ import annotations

import os
import tempfile
from collections.abc import Callable
from contextlib import closing
from pathlib import Path

from starlette.exceptions import HTTPException
from starlette.requests import Request
from starlette.responses import FileResponse, JSONResponse, PlainTextResponse, Response
from starlette.routing import Route

from . import db, health


def routes(db_path: str) -> list[Route]:
    base = Path(db_path).resolve().parent

    def conn():
        return db.connect(db_path, apply_migrations=False)

    def person_of(c, request: Request) -> str:
        pid = request.query_params.get("person") or ""
        if not c.execute("SELECT 1 FROM persons WHERE id = ?", (pid,)).fetchone():
            raise HTTPException(400, "choose a person")
        return pid

    def guarded(fn: Callable):
        async def handler(request: Request):
            try:
                return await fn(request)
            except health.HealthError as exc:
                raise HTTPException(exc.status, str(exc)) from exc

        return handler

    async def body_json(request: Request):
        try:
            return await request.json()
        except ValueError as exc:
            raise HTTPException(400, "the body must be JSON") from exc

    def split(request: Request, key: str) -> list[str]:
        return [v for v in (request.query_params.get(key) or "").split(",") if v]

    # ---- entries -------------------------------------------------------------------------

    async def entries_get(request: Request):
        from .api import last_since, years_of

        q = request.query_params
        since = max(filter(None, [q.get("from"), last_since(q.get("last"))]), default=None)
        with closing(conn()) as c:
            pid = person_of(c, request)
            rows = health.entries(
                c, pid, types=split(request, "types"), kinds=split(request, "kinds"),
                picks=split(request, "picks"),
                since=since, until=q.get("to"), years=years_of(q),
                text=q.get("q"),
            )  # fmt: skip
            return JSONResponse({"entries": rows, "span": health.span(c, pid)})

    async def brief_get(request: Request):
        q = request.query_params
        since, until = q.get("from") or "0000-01-01", q.get("to") or q.get("from") or "9999-12-31"
        with closing(conn()) as c:
            return JSONResponse({"entries": health.brief(c, person_of(c, request), since, until)})

    async def entry_get(request: Request):
        with closing(conn()) as c:
            pid = person_of(c, request)
            health.spot_dicom(c, base, pid, int(request.path_params["id"]))
            rows = health.entries(c, pid, entry_id=int(request.path_params["id"]))
            if not rows:
                raise HTTPException(404, "entry not found")
            return JSONResponse({**rows[0], **health.neighbours(c, pid, rows[0]["id"])})

    async def entry_create(request: Request):
        raw = await body_json(request)
        e, errors = health.normalize(raw)
        if errors:
            raise HTTPException(400, "; ".join(errors))
        with closing(conn()) as c:
            pid = person_of(c, request)
            dup = health.duplicate_of(c, pid, e)
            if dup["entry_id"]:
                raise HTTPException(409, "This entry is already stored (same date and results).")
            eid = health.store(c, pid, e, source="manual")
            return JSONResponse(health.entries(c, pid, entry_id=eid)[0], status_code=201)

    async def entry_update(request: Request):
        e, errors = health.normalize(await body_json(request))
        if errors:
            raise HTTPException(400, "; ".join(errors))
        eid = int(request.path_params["id"])
        with closing(conn()) as c:
            pid = person_of(c, request)
            health.update(c, pid, eid, e)
            return JSONResponse(health.entries(c, pid, entry_id=eid)[0])

    async def entry_delete(request: Request):
        with closing(conn()) as c:
            health.delete_entry(c, base, person_of(c, request), int(request.path_params["id"]))
        return Response(status_code=204)

    async def entry_done(request: Request):
        with closing(conn()) as c:
            health.mark_done(c, person_of(c, request), int(request.path_params["id"]))
        return Response(status_code=204)

    async def entry_confirm(request: Request):
        with closing(conn()) as c:
            health.confirm(c, person_of(c, request), int(request.path_params["id"]))
        return Response(status_code=204)

    # ---- catalog -------------------------------------------------------------------------

    async def catalog_get(request: Request):
        with closing(conn()) as c:
            pid = person_of(c, request)
            return JSONResponse(
                {
                    **health.catalog(c),
                    "review": health.review_list(c, pid),
                    "counts": health.counts(c, pid),
                }
            )

    async def param_create(request: Request):
        with closing(conn()) as c:
            person_of(c, request)
            return JSONResponse(
                health.save_param(c, None, await body_json(request)), status_code=201
            )

    async def param_update(request: Request):
        with closing(conn()) as c:
            person_of(c, request)
            return JSONResponse(
                health.save_param(c, request.path_params["code"], await body_json(request))
            )

    async def param_accept(request: Request):
        raw = await request.body()
        with closing(conn()) as c:
            person_of(c, request)
            body = await body_json(request) if raw else None
            return JSONResponse(health.accept(c, request.path_params["code"], body))

    async def param_info(request: Request):
        """Look up a description of the parameter at MedlinePlus (the owner asked for it)."""
        import asyncio

        from . import healthinfo

        with closing(conn()) as c:
            person_of(c, request)
            p = health.param(c, request.path_params["code"])
            if p is None:
                raise HTTPException(404, "parameter not found")
        search = healthinfo.search_url(p["name"])
        try:
            info = await asyncio.to_thread(healthinfo.lookup, p["name"])
        except OSError:  # not reached: nothing is kept, it is tried again next time
            return JSONResponse({"found": False, "failed": True, "search": search})
        with closing(conn()) as c:
            health.set_info(c, p["code"], info)
        return JSONResponse(
            {"found": bool(info), **(info or {}), "search": healthinfo.search_url(p["name"])}
        )

    async def param_merge(request: Request):
        body = await body_json(request)
        with closing(conn()) as c:
            person_of(c, request)
            return JSONResponse(
                health.merge(c, request.path_params["code"], str(body.get("into") or ""))
            )

    async def result_assign(request: Request):
        body = await body_json(request)
        with closing(conn()) as c:
            pid = person_of(c, request)
            health.assign_result(
                c, int(request.path_params["id"]), str(body.get("code") or ""), pid
            )
        return Response(status_code=204)

    async def result_new_param(request: Request):
        raw = await request.body()
        body = await body_json(request) if raw else {}
        with closing(conn()) as c:
            pid = person_of(c, request)
            return JSONResponse(
                health.new_param_for_result(
                    c, pid, int(request.path_params["id"]), str(body.get("name") or "") or None
                )
            )

    async def names_get(request: Request):
        with closing(conn()) as c:
            return JSONResponse(health.names(c, person_of(c, request)))

    async def names_put(request: Request):
        body = await body_json(request)
        with closing(conn()) as c:
            pid = person_of(c, request)
            health.edit_name(c, pid, body)
            return JSONResponse(health.names(c, pid))

    async def series_get(request: Request):
        with closing(conn()) as c:
            return JSONResponse(
                health.series(c, person_of(c, request), request.query_params.get("code") or "")
            )

    async def entry_history(request: Request):
        with closing(conn()) as c:
            pid = person_of(c, request)
            return JSONResponse(health.history(c, pid, int(request.path_params["id"])))

    async def dental_get(request: Request):
        upto = request.query_params.get("upto") or "9999-12-31"
        with closing(conn()) as c:
            return JSONResponse(health.dental_state(c, person_of(c, request), upto))

    async def eyes_get(request: Request):
        upto = request.query_params.get("upto") or "9999-12-31"
        with closing(conn()) as c:
            return JSONResponse(health.eyes_state(c, person_of(c, request), upto))

    # ---- import --------------------------------------------------------------------------

    async def import_preview(request: Request):
        doc = await body_json(request)
        with closing(conn()) as c:
            return JSONResponse(health.preview(c, person_of(c, request), doc))

    async def import_store(request: Request):
        body = await body_json(request)
        if not isinstance(body, dict):
            raise HTTPException(400, "send {doc, only}")
        only = body.get("only")
        if only is not None and not (
            isinstance(only, list) and all(isinstance(i, int) for i in only)
        ):
            raise HTTPException(400, "only must be a list of entry numbers")
        with closing(conn()) as c:
            done = health.import_doc(c, person_of(c, request), body.get("doc"), only)
            return JSONResponse({"stored": done})

    async def prompt_get(request: Request):
        with closing(conn()) as c:
            return PlainTextResponse(health.prompt(c))

    # ---- files ---------------------------------------------------------------------------

    async def file_upload(request: Request):
        """The file is the request body; its name comes in `name`."""
        eid = int(request.path_params["id"])
        with closing(conn()) as c:
            pid = person_of(c, request)
            health.get_row(c, pid, eid)
        declared = int(request.headers.get("content-length") or 0)
        if declared > health.MAX_FILE:
            raise HTTPException(413, health.TOO_BIG)
        folder = base / health.FILES_DIR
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
            with closing(conn()) as c:
                info = health.add_file(
                    c, base, pid, eid, request.query_params.get("name") or "", tmp
                )
            return JSONResponse(info, status_code=201)
        finally:
            tmp.unlink(missing_ok=True)

    async def files_note_put(request: Request):
        body = await body_json(request)
        if not isinstance(body, dict):
            raise HTTPException(400, "send {text}")
        with closing(conn()) as c:
            health.set_files_note(
                c, person_of(c, request), int(request.path_params["id"]), body.get("text")
            )
        return Response(status_code=204)

    async def file_get(request: Request):
        with closing(conn()) as c:
            path, info = health.file_path(
                c, base, person_of(c, request), int(request.path_params["id"])
            )
        return FileResponse(
            path,
            media_type=info["mime"],
            headers={
                "Content-Disposition": "inline"
                if info["mime"].startswith("image/") or info["mime"] == "application/pdf"
                else "attachment",
                "X-Content-Type-Options": "nosniff",
                # a PDF is shown in a frame of the page; anything else cannot run in the browser
                **(
                    {}
                    if info["mime"] == "application/pdf"
                    else {"Content-Security-Policy": "sandbox"}
                ),
                "Cache-Control": "private, max-age=3600",
            },
        )

    async def file_delete(request: Request):
        with closing(conn()) as c:
            health.delete_file(c, base, person_of(c, request), int(request.path_params["id"]))
        return Response(status_code=204)

    wrap = guarded

    return [
        Route("/api/health/entries", wrap(entries_get)),
        Route("/api/health/entries", wrap(entry_create), methods=["POST"]),
        Route("/api/health/entries/{id:int}", wrap(entry_get)),
        Route("/api/health/entries/{id:int}", wrap(entry_update), methods=["PUT"]),
        Route("/api/health/entries/{id:int}", wrap(entry_delete), methods=["DELETE"]),
        Route("/api/health/entries/{id:int}/done", wrap(entry_done), methods=["POST"]),
        Route("/api/health/entries/{id:int}/confirm", wrap(entry_confirm), methods=["POST"]),
        Route("/api/health/entries/{id:int}/files", wrap(file_upload), methods=["POST"]),
        Route("/api/health/entries/{id:int}/files-note", wrap(files_note_put), methods=["PUT"]),
        Route("/api/health/files/{id:int}", wrap(file_get)),
        Route("/api/health/files/{id:int}", wrap(file_delete), methods=["DELETE"]),
        Route("/api/health/catalog", wrap(catalog_get)),
        Route("/api/health/names", wrap(names_get)),
        Route("/api/health/names", wrap(names_put), methods=["PUT"]),
        Route("/api/health/catalog/params", wrap(param_create), methods=["POST"]),
        Route("/api/health/catalog/params/{code}", wrap(param_update), methods=["PUT"]),
        Route("/api/health/catalog/params/{code}/accept", wrap(param_accept), methods=["POST"]),
        Route("/api/health/catalog/params/{code}/info", wrap(param_info), methods=["POST"]),
        Route("/api/health/catalog/params/{code}/merge", wrap(param_merge), methods=["POST"]),
        Route("/api/health/results/{id:int}/assign", wrap(result_assign), methods=["POST"]),
        Route("/api/health/results/{id:int}/new-param", wrap(result_new_param), methods=["POST"]),
        Route("/api/health/entries/{id:int}/history", wrap(entry_history)),
        Route("/api/health/dental", wrap(dental_get)),
        Route("/api/health/eyes", wrap(eyes_get)),
        Route("/api/health/brief", wrap(brief_get)),
        Route("/api/health/series", wrap(series_get)),
        Route("/api/health/import/preview", wrap(import_preview), methods=["POST"]),
        Route("/api/health/import", wrap(import_store), methods=["POST"]),
        Route("/api/health/prompt", wrap(prompt_get)),
    ]
