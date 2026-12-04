"""Background jobs: run the importer (or export / restore) as a low-priority process.

The importer is not resident. The API starts it when there is work; it scans, imports and
exits, so its memory is released. Progress is written to the `settings` table under
`import_progress` (JSON) and read by the API.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import threading
from pathlib import Path

from . import db

PROGRESS_KEY = "import_progress"

# What a run does besides importing the queue, by its trigger (see cli.cmd_scan). Each
# download source has its own runs; runs of other triggers (upload, retry…) download nothing.
FOLDER_ONLY_SKIPPED = frozenset({"garmin-api", "garmin-web", "garmin-web-now",
                                 "garmin-web-schedule"})  # fmt: skip
API_TRIGGERS = frozenset({"schedule", "manual", "cli", "garmin-api"})
WEB_TRIGGERS = frozenset({"manual", "cli", "garmin-web", "garmin-web-now", "garmin-web-schedule"})


class ImportJob:
    """Starts at most one background process at a time: import, export or restore."""

    def __init__(self, db_path: str | Path):
        self.db_path = str(db_path)
        self._proc: subprocess.Popen | None = None
        self._kind: str | None = None
        self._trigger: str | None = None
        self._queue: list[str] = []  # triggers of runs waiting for the current one
        self._lock = threading.Lock()

    def running(self) -> bool:
        with self._lock:
            return self._proc is not None and self._proc.poll() is None

    def running_kind(self) -> str | None:
        """'scan', 'match-segments', 'export' or 'restore' while a process runs, else None."""
        with self._lock:
            alive = self._proc is not None and self._proc.poll() is None
            return self._kind if alive else None

    def start(self, trigger: str = "api") -> bool:
        """Start scan + import of the stored root folder. False if a job is already running."""
        started = self._spawn("scan", ["--trigger", trigger])
        if started:
            self._trigger = trigger
        return started

    def request(self, trigger: str) -> str:
        """Start a run, or queue it behind the import running now: 'started', 'queued',
        'running' (the same run is already under way) or 'busy' (export or restore)."""
        if self.start(trigger):
            return "started"
        with self._lock:
            if self._kind not in ("scan", "match-segments"):
                return "busy"
            if self._kind == "scan" and self._trigger == trigger:
                return "running"
            if trigger not in self._queue:
                self._queue.append(trigger)
                if len(self._queue) == 1:
                    threading.Thread(target=self._drain, daemon=True).start()
            return "queued"

    def _drain(self) -> None:
        """Start the queued runs one after another (the thread sleeps while one runs)."""
        while True:
            self.wait()
            with self._lock:
                if not self._queue:
                    return
                trigger = self._queue[0]
            if self.start(trigger):
                with self._lock:
                    self._queue.remove(trigger)
                    if not self._queue:
                        return

    def start_segments(self) -> bool:
        """Match new segments / activities only (no scan, no downloads)."""
        return self._spawn("match-segments", [])

    def start_export(self, include_files: bool = True, include_secrets: bool = False) -> bool:
        args = [] if include_files else ["--no-files"]
        if include_secrets:
            args.append("--include-secrets")
        return self._spawn("export", args)

    def start_restore(self, archive: str | Path, delete_archive: bool) -> bool:
        args = [str(archive), "--yes"]
        if delete_archive:
            args.append("--delete-archive")
        return self._spawn("restore", args)

    def _spawn(self, command: str, args: list[str]) -> bool:
        with self._lock:
            if self._proc is not None and self._proc.poll() is None:
                return False
            # The Windows exe is its own interpreter: with arguments it runs the CLI.
            entry = [] if getattr(sys, "frozen", False) else ["-m", "trailbook.cli"]
            cmd = [
                sys.executable, *entry, "--db", self.db_path,
                command, *args, "--low-priority", "--quiet",
            ]  # fmt: skip
            # stdout stays the server's: the job's log lines reach the add-on's log too
            # (applog); its own crash is logged there already, so no stderr
            kwargs: dict = {"stdout": None, "stderr": subprocess.DEVNULL}
            if os.name == "nt":
                kwargs["creationflags"] = subprocess.IDLE_PRIORITY_CLASS
            else:
                ionice = shutil.which("ionice")
                if ionice:
                    cmd = [ionice, "-c3", *cmd]  # idle I/O class
            self._proc = subprocess.Popen(cmd, **kwargs)
            self._kind = command
            return True

    def wait(self, timeout: float | None = None) -> int | None:
        proc = self._proc
        return proc.wait(timeout) if proc else None


def write_progress(conn, **progress) -> None:
    db.set_setting(conn, PROGRESS_KEY, json.dumps(progress))


def read_progress(conn) -> dict:
    raw = db.get_setting(conn, PROGRESS_KEY)
    return json.loads(raw) if raw else {"state": "idle"}
