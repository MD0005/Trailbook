"""Automatic runs inside the API process.

One asyncio task that sleeps until the next run is due; it costs no CPU while waiting. There
are two schedules: the scan run (folder and Garmin API key) and the run of the Garmin Connect
sign-in (extra data, see `garminweb.next_run_at`). The interval of the scan run comes from the
`scan_interval_min` setting (0 = off) and is counted from the end of the last such run, so
restarting the server does not trigger extra scans - except after an update with a newer
analysis or newer values to read from the files again: that run starts right away.
"""

from __future__ import annotations

import asyncio
import logging
from contextlib import closing
from datetime import UTC, datetime, timedelta

from . import analysis, db, garmin, garminweb, importer, jobs, workout

log = logging.getLogger("trailbook.scheduler")

DEFAULT_INTERVAL_MIN = 60
INTERVAL_CHOICES_MIN = (0, 15, 30, 60, 180, 360, 720, 1440)
NOTIFY_RETRY_MIN = 10  # next try when Home Assistant did not take a notification
# A sign-in run that failed before it could note its time is not repeated sooner than this.
WEB_RETRY_MIN = 60
# Runs the scan interval is counted from (the others download nothing the interval is for).
SCAN_TRIGGERS = ("schedule", "manual", "cli", "garmin-api")


def interval_min(conn) -> int:
    raw = db.get_setting(conn, "scan_interval_min")
    try:
        value = int(raw) if raw is not None else DEFAULT_INTERVAL_MIN
    except ValueError:
        value = DEFAULT_INTERVAL_MIN
    return max(0, value)


def next_scan_at(conn) -> datetime | None:
    """When the next automatic scan run is due (folder scan or Garmin API download), or
    None."""
    minutes = interval_min(conn)
    if minutes == 0:
        return None
    # Nothing to run on this schedule without a watched folder or a Garmin Personal API entry.
    if (
        not importer.folder_root(conn)
        and not conn.execute("SELECT 1 FROM garmin_accounts").fetchone()
    ):
        return None
    row = conn.execute(
        f"""SELECT finished_at FROM import_runs WHERE finished_at IS NOT NULL
            AND trigger IN ({", ".join("?" * len(SCAN_TRIGGERS))}) ORDER BY id DESC LIMIT 1""",
        SCAN_TRIGGERS,
    ).fetchone()
    ends = [row["finished_at"]] if row else []
    # A failed run leaves no import_runs row; count it too, or the run would be due again
    # right away and fail in a loop.
    progress = jobs.read_progress(conn)
    if progress.get("state") == "failed" and progress.get("finished_at"):
        ends.append(progress["finished_at"])
    if not ends:
        return datetime.now(UTC)
    # after an update with a new analysis (analysis.ANALYSIS_VERSION), training type detection
    # (workout.WORKOUT_VERSION: also durability) or new values read from the files
    # (importer.METRICS_VERSION): the run that redoes it (country, zones, best efforts,
    # batteries...) at once, not an interval later
    if conn.execute(
        """SELECT 1 FROM activities
           WHERE analysis_version < ? OR workout_version < ? OR metrics_version < ? LIMIT 1""",
        (analysis.ANALYSIS_VERSION, workout.WORKOUT_VERSION, importer.METRICS_VERSION),
    ).fetchone():
        return datetime.now(UTC)
    last = max(_parse(t) for t in ends)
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
        self._last_web_end = datetime.min.replace(tzinfo=UTC)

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
                web_due = garminweb.next_run_at(c) if garminweb.available() else None
                if web_due is not None:
                    web_due = max(web_due, self._last_web_end + timedelta(minutes=WEB_RETRY_MIN))
                trigger = "schedule"
                if web_due is not None and (due is None or web_due < due):
                    due, trigger = web_due, "garmin-web-schedule"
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
            if not self.job.start(trigger=trigger):
                continue
            # Wait for the run to finish so the next due time is based on it.
            while self.job.running():
                await asyncio.sleep(5)
            if trigger == "schedule":
                self._last_run_end = datetime.now(UTC)
            else:
                self._last_web_end = datetime.now(UTC)
            await asyncio.sleep(1)

    def _notify(self) -> None:
        with closing(db.connect(self.db_path, apply_migrations=False)) as c:
            garmin.update_ha_notifications(c)
