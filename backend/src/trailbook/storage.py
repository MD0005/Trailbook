"""Settings › General › Storage: how many files Trailbook keeps, where, and their size.

Counted when the page asks, nothing stored. Only the standard library.
"""

from __future__ import annotations

import os
from collections.abc import Iterable
from pathlib import Path

from . import backup


def _walk(folder: Path, skip: Iterable[Path] = ()) -> tuple[int, int]:
    """(files, bytes) under `folder`, without the folders in `skip`. Links are not followed;
    what cannot be read is left out."""
    skip = {str(p) for p in skip}
    files = size = 0
    todo = [str(folder)]
    while todo:
        try:
            with os.scandir(todo.pop()) as entries:
                for e in entries:
                    try:
                        if e.is_dir(follow_symlinks=False):
                            if e.path not in skip:
                                todo.append(e.path)
                        elif e.is_file(follow_symlinks=False):
                            size += e.stat(follow_symlinks=False).st_size
                            files += 1
                    except OSError:
                        continue
        except OSError:
            continue
    return files, size


def usage(db_path: str | Path, root: str | None = None) -> dict:
    """{items: [{key, path, files, bytes}], files, bytes}: the database (with its journal
    and copies), the files uploaded or downloaded, the watched folder `root`, the exports, the
    map tile cache and the rest of the data folder. Places without a file are left out."""
    db_path = Path(db_path).resolve()
    data = db_path.parent
    uploads = backup.uploads_dir(db_path)
    exports = backup.exports_dir(db_path).resolve()
    tiles = data / "tilecache"

    database = [p for p in data.glob(f"{db_path.name}*") if p.is_file()]
    found = [("database", data, (len(database), sum(p.stat().st_size for p in database)))]
    found.append(("uploads", uploads, _walk(uploads)))
    folder = Path(root).resolve() if root else None
    # a watched folder holding the data folder (or inside it) would be counted twice
    if folder and folder != data and data not in folder.parents and folder not in data.parents:
        found.append(("folder", folder, _walk(folder, [exports])))
    found.append(("exports", exports, _walk(exports)))
    found.append(("tiles", tiles, _walk(tiles)))
    files, size = _walk(data, [uploads, exports, tiles])
    found.append(("other", data, (files - len(database), size - found[0][2][1])))

    items = [
        {"key": key, "path": str(path), "files": n, "bytes": b} for key, path, (n, b) in found if n
    ]
    return {
        "items": items,
        "files": sum(x["files"] for x in items),
        "bytes": sum(x["bytes"] for x in items),
    }
