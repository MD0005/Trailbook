"""Periodic folder scan inside the API process.

One asyncio task that sleeps until the next scan is due; it costs no CPU while waiting.
The interval comes from the `scan_interval_min` setting (0 = off) and is counted from
the end of the last import run, so restarting the server does not trigger extra scans -
except after an update with a newer analysis or newer values to read from the files again:
that run starts right away.
"""

from __future__ import annotations

import asyncio
import logging
from contextlib import closing
from datetime import UTC, datetime, timedelta

from . import analysis, db, garmin, garminweb, importer, jobs

log = logging.getLogger("trailbook.scheduler")

DEFAULT_INTERVAL_MIN = 60
INTERVAL_CHOICES_MIN = (0, 15, 30, 60, 180, 360, 720, 1440)
NOTIFY_RETRY_MIN = 10  # next try when Home Assistant did not take a notification


def interval_min(conn) -> int:
    raw = db.get_setting(conn, "scan_interval_min")
    try:
        value = int(raw) if raw is not None else DEFAULT_INTERVAL_MIN
    except ValueError:
        value = DEFAULT_INTERVAL_MIN
    return max(0, value)


def next_scan_at(conn) -> datetime | None:
    """When the next automatic run is due (folder scan or Garmin download), or None."""
    minutes = interval_min(conn)
    if minutes == 0:
        return None
    # Nothing to run on a schedule without a watched folder, a Garmin Personal API entry or a
    # Garmin Connect sign-in (one that still needs the person's action does not count).
    if (
        not importer.folder_root(conn)
        and not conn.execute("SELECT 1 FROM garmin_accounts").fetchone()
        and not conn.execute(
            "SELECT 1 FROM garmin_web WHERE status IN ('new', 'ok', 'error')"
        ).fetchone()
    ):
        return None
    row = conn.execute(
        "SELECT finished_at FROM import_runs WHERE finished_at IS NOT NULL ORDER BY id DESC LIMIT 1"
    ).fetchone()
    ends = [row["finished_at"]] if row else []
    # A failed run leaves no import_runs row; count it too, or the run would be due again
    # right away and fail in a loop.
    progress = jobs.read_progress(conn)
    if progress.get("state") == "failed" and progress.get("finished_at"):
        ends.append(progress["finished_at"])
    if not ends:
        return datetime.now(UTC)
    # after an update with a new analysis (analysis.ANALYSIS_VERSION) or new values read from
    # the files (importer.METRICS_VERSION): the run that redoes it (country, zones, best
    # efforts, batteries...) at once, not an interval later
    if conn.execute(
        "SELECT 1 FROM activities WHERE analysis_version < ? OR metrics_version < ? LIMIT 1",
        (analysis.ANALYSIS_VERSION, importer.METRICS_VERSION),
    ).fetchone():
        return datetime.now(UTC)
    last = max(_parse(t) for t in ends)
    # a signed-in person still catching up on older days: the run comes round at least that often
    if minutes > garminweb.BACKLOG_EVERY_H * 60 and garminweb.has_backlog(conn):
        minutes = garminweb.BACKLOG_EVERY_H * 60
    return last + timedelta(minutes=minutes)


def _parse(t: str) -> datetime:
    return datetime.strptime(t, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=UTC)


class Scheduler:
    def __init__(self, db_path: str, job: jobs.ImportJob):
        self.db_path = db_path
        self.job = job
        self._wake = asyncio.Event()
        self._task: asyncio.Task | None = None
        self._notify_retry_at = datetime.min.replace(tzinfo=UTC)
        self._last_run_end = datetime.min.replace(tzinfo=UTC)

    def start(self) -> None:
        self._task = asyncio.create_task(self._run(), name="trailbook-scheduler")

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass

    def settings_changed(self) -> None:
        """Re-read the interval now (called after the user saves settings)."""
        self._wake.set()

    async def _run(self) -> None:
        while True:
            with closing(db.connect(self.db_path, apply_migrations=False)) as c:
                due = next_scan_at(c)
                if due is not None:
                    # Also when a run died without a trace: never more often than the interval.
                    due = max(due, self._last_run_end + timedelta(minutes=interval_min(c)))
                notify_at = garmin.next_ha_notification_at(c)
            if notify_at is not None and notify_at < self._notify_retry_at:
                notify_at = self._notify_retry_at  # Home Assistant did not answer: wait a bit
            # A Home Assistant notification for a refused Garmin key may be due before the
            # next run (or with automatic runs off).
            notify_first = notify_at is not None and (due is None or notify_at < due)
            wake_at = notify_at if notify_first else due
            if wake_at is None:
                timeout = None  # disabled: sleep until settings change
            else:
                timeout = max(0.0, (wake_at - datetime.now(UTC)).total_seconds())
            try:
                await asyncio.wait_for(self._wake.wait(), timeout)
                self._wake.clear()
                continue  # settings changed: recompute
            except TimeoutError:
                pass
            if notify_first:
                self._notify_retry_at = datetime.now(UTC) + timedelta(minutes=NOTIFY_RETRY_MIN)
                await asyncio.to_thread(self._notify)
                await asyncio.sleep(1)
                continue
            if self.job.running():
                await asyncio.sleep(60)
                continue
            log.info("starting scheduled import run")
            self.job.start(trigger="schedule")
            # Wait for the run to finish so the next due time is based on it.
            while self.job.running():
                await asyncio.sleep(5)
            self._last_run_end = datetime.now(UTC)
            await asyncio.sleep(1)

    def _notify(self) -> None:
        with closing(db.connect(self.db_path, apply_migrations=False)) as c:
            garmin.update_ha_notifications(c)
