# Trailbook — Specification

Status: draft v0.1 (2026-11-13)

Trailbook is a self-hosted Home Assistant add-on that imports FIT activity files
from a shared folder and turns them into training statistics, a map of every route
and per-activity charts. It is open source (MIT) and designed to run comfortably on
small ARM boards such as the Home Assistant Yellow (Raspberry Pi CM4).

---

## 1. Goals and non-goals

### Goals
- Import FIT files dropped into a folder by HA automations, Garmin exports or by hand.
- Support several people; each person is a subfolder.
- Statistics: totals and trends per sport, week, month, year.
- Map: every route of a person drawn as lines; overlapping routes produce a heatmap effect.
- Explorer tiles: visited zoom-14 tiles, max square, cluster.
- Per-activity analysis: route, charts of streams (HR, pace/speed, power, cadence,
  altitude), laps, best efforts.
- Fitness model: training load, fitness (CTL), fatigue (ATL), form (TSB); power and
  pace duration curves.
- A modern UI, shown inside Home Assistant (Ingress panel) or in an iframe.
- Near-zero CPU and small RAM footprint when idle.
- English UI first; the other languages are translation files (§10, Languages).

### Non-goals (for now)
- Syncing with Strava or other cloud services (Garmin Connect only through each person's
  own personal API key, see §3a).
- Showing sleep, HRV and other non-activity FIT data (Garmin Connect gives sleep and night
  data, §3a). The files are skipped as activities but their values are stored
  (`fit_wellness`, `fitwellness.py`, read on import and for older files by
  `importer.backfill_wellness`): the night (start, end, sleep stages, the sleep assessment's
  scores, stress, naps), the overnight HRV every 5 min with Garmin's HRV status, the night's
  skin temperature, sleep disruptions, VO2 max per sport, and from monitoring files the day's
  heart rate, respiration, SpO2 and stress each minute, the Body Battery every 3 min and the
  resting heart rate. They sit apart
  from Garmin Connect's data and never replace it. A day Garmin Connect has nothing of (before
  its data starts) is read from them in the shape of Garmin's answers (`fitrecords.py`, through
  `nights.records`): the sleep pages, Wellbeing › Stress & recovery (HRV, resting heart rate,
  heart rate, Body Battery and stress by hour), the text under an activity and the MCP; a day's values are never read
  from both. A night of Garmin Connect without some curve takes it from the files (Garmin keeps
  the curves only for months): the minute readings (heart rate, breathing, Pulse Ox, stress) and the
  Body Battery during its sleep, the stages and HRV only from the same night of the watch (both ends within 15 min);
  a day without Garmin Connect's heart rate, Body Battery or stress curve takes the watch's for
  that curve by hour (`recovery.hours`, `fitrecords.by_hour`), never hours of both. A file that
  cannot be read again keeps what was read from it before. The night page says where a night came from on its times. VO2 max is not used (the activity files give it).
  File types
  named by content: 44 metrics, 49 sleep, 68 hrv, 73 skin_temperature, 79 health_snapshot.
  Daily monitoring files also give the Calendar's steps, floors and stress (`daily_parts`,
  see docs/MANUAL.md); the Garmin API daily summary wins over them. Scale files (FIT type weight, e.g. Garmin Index) are
  read for Wellbeing › Body (`body_parts`: weight, fat %, water %, muscle and bone kg, BMI per
  weigh-in; files skipped before are read by `importer.backfill_body` on the next import run);
  Garmin Connect's weigh-ins come in too (§3a).
- Editing activities beyond category, name and deletion.

---

## 2. Target platform

| Item | Decision |
|---|---|
| Architectures | `aarch64` (HA Yellow, Raspberry Pi 4/5) and `amd64`. Both images built in CI. |
| Base image | HA `base-python` (Alpine). Possible because every dependency is pure Python; a native dependency would need musl wheels or a move to a Debian base. |
| Rule for dependencies | Every dependency must ship prebuilt `aarch64` wheels or be pure Python. Nothing is compiled on the device. |
| Excluded | pandas, pyarrow, vegafusion, GDAL and other heavy native stacks. |
| Distribution | Public GitHub repository usable as an HA add-on repository; images published to GHCR (`trailbook-{arch}` for HA, multi-arch `trailbook` for plain Docker); a Windows installer on each GitHub release (§12). |

---

## 3. Architecture

```
HA automation / user ──► /share/trailbook/<person>/*.fit
                                   │
         trigger (stdin / API / button / optional interval)
                                   ▼
┌──────────────────────── add-on container ────────────────────────┐
│  API server (Starlette + uvicorn, 1 worker)                         │
│   • serves the static frontend                                    │
│   • JSON API                                                      │
│   • map tile proxy + disk cache                                   │
│   • spawns the importer when there is work                        │
│                                                                   │
│  Importer (separate process, nice 19 / ionice idle)               │
│   • scans folders, parses FIT, writes SQLite, then exits          │
│                                                                   │
│  SQLite (WAL) in /data/trailbook.db                               │
└───────────────────────────────────────────────────────────────────┘
                                   ▲
Browser: static HTML/JS (MapLibre GL + ECharts) — all rendering client-side
```

### Key principles
- **For many users, never fitted to one** (decision, 2026-12-20): rules, limits and texts must hold
  for any person, whatever their sport, level, age, watch or amount of data. Limits come from
  published research, from what the metric means, or from the person's own history, computed the
  same way for everyone (their usual, their spread: `usual.py`). The data at hand while developing is a
  convenient example for finding errors and checking that a rule works; it never sets a limit and
  never decides alone that a relation exists or does not.
- **The server does not draw anything.** It returns data; the browser renders map and charts.
- **The importer is not resident.** It starts only when there is work and exits afterwards,
  so its memory (FIT SDK, numeric code) is released.
- **The API process stays lean.** No numeric libraries are imported in the API process.
  Target idle RSS: below 80 MB; idle CPU: ~0 (no polling loops).
- **Derived data is precomputed at import** (summaries, simplified tracks, best efforts,
  daily load), so page loads are cheap reads.

### Stack
| Layer | Choice | Reason |
|---|---|---|
| Backend | Python 3.12, Starlette, uvicorn (h11) | Pure Python, small: ~45 MB idle RSS measured for the API process (FastAPI/pydantic dropped to save memory). |
| Database | SQLite via stdlib `sqlite3`, WAL mode, hand-written migrations | No server process, single file, part of HA backups. |
| FIT parsing | Garmin FIT SDK for Python (`garmin-fit-sdk`) | Official, pure Python, knows all sports and fields. |
| Frontend | TypeScript + Vite, static build | Architecture-independent; served by the add-on. UI framework decided when UI design starts (Svelte is the default candidate). |
| Map | MapLibre GL JS, vector tiles | WebGL handles 1M+ line vertices. |
| Charts | ECharts (uPlot for dense time series if needed) | Fully stylable, modern look. |
| i18n | JSON translation files, English is the text in the code (§10, Languages) | Contributors can add languages without code changes. |

---

## 3a. Data connection

Settings › Data sources lists every source, top down: Garmin Connect (the preferred source),
Garmin extra data, Garmin ZIP upload, the watched folder, Strava ZIP upload, Intervals.icu. They
work side by side: the folder is scanned when one is set, Garmin is downloaded for every connected
account, queued uploads are processed in any case; the automatic run exists when a folder or a
Garmin account is set. Garmin Connect is
the recommended source and the UI says so: it gives the most complete data — the same
original FIT files as an export or a folder, plus the values only the Garmin Connect API has
(see [`GARMIN-DATA.md`](GARMIN-DATA.md)). Goal: import the full set of activity data and,
with the Wellbeing stage, the full set of lifestyle data (steps, sleep, stress, HRV, weight, …).

1. **Garmin Connect** — each person connects their own account with a Garmin *personal API
   key* (self-service in Garmin Connect, expires after 30/90/180/365 days). Module `garmin.py`
   (stdlib `urllib` only):
   - `POST personal.connectapi.garmin.com/personalapitoken-service/personal-api/personal-api-key/token`
     with `Authorization: ApiKey <key>` → access token (24 h, no refresh tokens; JSON or plain
     text accepted), stored in `garmin_accounts` and reused until it expires; then
     `Authorization: Bearer <token>`.
   - `GET /activitylist-service/activities/search/activities?start&limit&sortOrder=desc&startDate`
     (newest first, 50 per page) and `GET /download-service/files/activity/{id}` (original
     file, a ZIP with the FIT).
   - Runs inside the normal low-priority import process (phase `garmin` before the queue),
     on the same schedule as folder scans (`scan_interval_min`) or with *Download now* of the API
     card (`POST /api/garmin/run`, trigger `garmin-api`: no folder scan, no sign-in download).
   - Slow on purpose: one request every 3 s, at most 60 downloads per run. A run first fetches
     the new activities of the first list page, then continues the history from a stored
     offset (`backfill_offset`, re-reading 10 rows) until the end (`backfill_done`).
   - **No gaps**: while the first page has something new, the history pass is open from the
     top; it is closed again only when the page is in and reaches known activities (or ends
     the list). So more than a page of new activities, or a run cut short anywhere (the
     60 limit, an error, a power cut), is finished by the next runs, which read the whole list
     once (known activities are not downloaded again). Schema v52 reads it once for every
     account.
   - 429 and network errors stop the whole run (retried next run); a 5xx (a gateway timeout) is first asked again twice after 9 s and 30 s, then stops it, with the path in the message; 401/403 on the token
     marks the account `auth_error`; a single failing download (also a broken ZIP) is
     recorded (`garmin_activities.status = error`) and tried again once a day, at most 10 a
     run.
   - **Refused key** (expired, deleted, wrong): `auth_error_since` keeps the first refusal,
     `auth_checked_at` the last try. Scheduled runs try it again every 3 h with one token
     request only (never a key that is empty, e.g. after restoring an export without keys); an
     accepted token, a successful run or a new key clears both. After **12 h** every page shows
     a yellow banner under the header (`GET /garmin/alerts`, `garmin.key_alerts`) with a link to
     Settings. After **24 h** the add-on creates a Home Assistant persistent notification
     (`homeassistant.py`, Supervisor API, `homeassistant_api: true`; id
     `trailbook_garmin_key_<person>`), once per refusal, and dismisses it when the key works
     again or the account is removed. The open ones are kept in the setting `garmin_ha_notified`
     (not exported). The scheduler wakes for a due notification even with automatic runs off.
     Outside Home Assistant there is no notification.
   - Downloads are saved as `uploads/<person>/garmin-<id>.zip` and queued like uploads, so
     the FIT id dedup applies (activities already imported from a folder become `duplicate`).
     `garmin_activities` remembers every downloaded id → nothing is downloaded twice.
   - Its link to the local activity (`trailbook_id`) is a foreign key (`ON DELETE SET NULL`,
     schema v50): the id of a deleted activity is given to a later one, which must not get the
     old Garmin data. The row stays, so the activity is not downloaded again. A matched one
     (nothing downloaded) is linked again when an activity with its start is imported, and its
     details are asked for again; a downloaded one is linked by its file.
   - Optional *Download from* date per person limits the history.
   - The Garmin card says up front that downloading is slow on purpose and estimates the
     history time (`GET /garmin` → `estimate`, `garmin.history_estimate`): the pace is measured
     from what was downloaded (once it covers ≥ 30 days and ≥ 10 activities), otherwise assumed
     as 5 years with an activity every 3 days (≈ 608 activities); the history ends at
     *Download from* or 5 years back. Runs = remaining ÷ 60 (shared by all people), time = runs
     × (~3 min per run) + the interval between runs. With the default 1 hour: a typical
     history ≈ 11 runs ≈ 11 h. Each person row shows the activities left; *Automatic download*
     shows the total left or "history complete".
   - What starts a download: the automatic run every `scan_interval_min` (default 1 h,
     counted from the end of the last run; 0 = off), *Download now*, and later the HA stdin
     trigger of the add-on. After the history is complete each run only reads the first page of
     the activity list (one request when nothing is new).
   - The key is stored in the database (never returned by the API, only `…last4`).
   - Daily summaries (`GET /usersummary-service/v2/dailysummaries?startDate&endDate`, verified
     with the personal key): one JSON per day (steps, floors, stress, resting HR, Body Battery,
     calories, intensity minutes…) kept in `garmin_days` (person, day; a day asked for again
     is merged over its row, see *Nothing is lost* below). Each run asks for the last 3 days again (today is still counting) and
     for every day since the previous run's newest day (`days_to`: no gap after the server was
     off), then fills the history backwards, 31 days a request and 4 requests a run, down to
     *Download from* or the first activity, else a year (`days_from`; an earlier date later
     continues it, `days_done`). A key without access to the service skips it quietly. Used by the Calendar and Wellbeing.
   - Weigh-ins (`/weight-service/weight/range/{start}/{end}?includeAll=true`): every run the
     last 7 days and any days since the previous run (`weights_to`), then the history backwards
     180 days a request, two a run (`weights_from`), down to the same start as the daily
     summaries; stored in `garmin_weights` (kg, the composition NULL when not measured). Body
     merges them with the scale files' weigh-ins: the same minute counts once, Garmin
     Connect's values first.
   - Sleep and night data (`garminsleep.py`, for Wellbeing › Sleep; a day without a night here
     takes the sign-in's `dailySleepDTO`, same fields, `nights.records`), per day: the sleep
     summary (`/sleep-service/sleep/dailySleepSummariesByDate`: stages, score, sleep window,
     night averages, sleep need, breathing disruptions, naps), Body Battery
     (`/wellness-service/wellness/bodyBattery/reports/daily`, `chunks=96`), heart rate
     (`/wellness-service/wellness/dailyHeartRate`), HRV (`/hrv-service/hrv/{day}`), Pulse Ox
     (`/wellness-service/wellness/daily/spo2acclimation/{day}`) and the day's own summary
     (`/usersummary-service/usersummary/daily`: Body Battery at wake-up and in sleep). Stored in
     `garmin_sleep` (person, day, kind; Garmin's answer, zlib-compressed JSON, plus `contents`
     for the Imported list). Each run asks for the last 3 days again, then for 14 more days not
     done yet, **newest first**, down to the same start as the daily summaries (about 70
     requests, 3–4 minutes; `garmin_sleep_days` marks the days done, so an interrupted run, a
     server that was off or an earlier *Download from* date need no cursor). A day that gave
     nothing and is less than 14 days old is asked again at most every 12 h (a watch syncing
     late). Garmin keeps the curves only for the last months (observed: about 5; summaries
     much longer), so older days store the summaries only. A refused key stops the run; a server
     error (after the retries) leaves only that day for later (not settled, left alone for 12 h) and stops the run at the third one; 403 / 404 / 204 skip that kind quietly. Not in the API: stress,
     respiration and sleep stages over the night. Sleep FIT files fill only the days Garmin
     Connect has nothing of (`fitrecords.py`).
   - **Garmin Connect sign-in (optional, extra data)** (`garminweb.py`, Settings › Data sources, its own card between Garmin Connect and Other sources; per person). The personal API key does not give stress through the day, the night in detail (stages in time, breathing) or training readiness; a person who signs in with the e-mail and password of Garmin Connect (and the code, when Garmin asks for one: MFA) gets them too. Not an official interface (it works like Garmin's own apps; the library is the optional extra `web`, imported only here), so it is asked for as little as possible: **at most once a day per person** (`RUN_EVERY_H`), but every 3 h (`BACKLOG_EVERY_H`) while older days are still to be fetched, one request every 2 s, the last 3 days again and 90 older days a run, newest first, down to the same start as the API key (*Download from*, else the first activity, else a year), never before the first day of the watch once the API key has downloaded the daily summaries all the way back (`days_done`, first `garmin_days`). An answer without a measurement (Garmin answers days without a watch too) is not stored and not listed as imported; once per person (setting `garmin_web_cleared:<person>`) such empty answers kept from before the watch are removed - the history fills over hours (about 90 days a run). Garmin's answers (`/sleep-service/sleep/dailySleepData`, `/wellness-service/wellness/dailyStress/{day}`, `/metrics-service/metrics/trainingreadiness/{day}`) are kept as they came in `garmin_web_data` (zlib JSON, merged by `merge.keep_best`, per person, day and kind; `garmin_web_days` marks the days asked for; a day with an answer Garmin refused stays open - asked again while under 14 days old, an older one once more - counted in the setting `garmin_web_failed:<person>`; once per person, setting `garmin_web_reopened:<person>`, closed days lacking a kind the person has on other days are opened again, because older versions closed them despite errors), so they stay when Garmin deletes them and when the person signs out. Tokens and the password are stored (`garmin_web`, like the API key); the library renews the tokens on every run and they are saved, so the person signs in once; the password only signs in again when Garmin refuses the tokens. Status: `ok`, `error` (a failed run or a limit: tried again tomorrow), `auth_error` (e-mail or password refused) and `mfa` (Garmin wants a code, which cannot be given by itself): the last two wait for the person, are shown in the card and as a banner, and create a Home Assistant notification (dismissed once fixed); the API key's data goes on as before. It has runs of its own, apart from the API key and the folder scan: its own times (`garminweb.next_run_at`, whatever the scan interval, also when that is off; trigger `garmin-web-schedule`) and a run right after a sign-in; such a run asks only this source and imports the queue. Runs never overlap: a *Download now* or a sign-in during another import waits for its turn (`jobs.ImportJob.request`). Exports leave the tokens out and the password unless asked for. The card has one automatic download for everyone signed in (the people one after another; no interval choice, no times per person) and a **Download now** button (`POST /api/garmin-web/run`: a run with trigger `garmin-web-now`, which asks only this source, everyone at once, whatever the time). Endpoints: `GET /api/garmin-web`, `POST /api/garmin-web/{id}/login` and `/mfa`, `DELETE /api/garmin-web/{id}`; `/api/garmin/alerts` also lists the sign-ins that need the person (`web`). The data feeds the stress layer of the day by hour and the training readiness chart on Stress & recovery, and the stages, the stress and the breathing of the night page. Once a run it keeps the person's own numbers: the training status (VO2 max, load balance), the endurance score and the gear list under that day, and the histories Garmin keeps itself - race predictions, cycling FTP and the lactate threshold (pace and heart rate), the last 14 days every run and a year further back each run until the start of the days, also over years without a value (the oldest day asked is kept in the setting `garmin_web_asked:<person>:<kind>`) (`garmin_web_data`, kinds `race`, `ftp`, `lactate_speed`, `lactate_hr`; the profile only as the two ids the requests need). Every day also asks for the steps by quarter of an hour (kind `steps`, `garmin_web_days.extra`: days settled before it existed get only that request, 90 a run). They feed Fitness (FTP, Lactate threshold, Race predictions: `/api/fitness` adds `ftp_w`, `lt_speed`, `lt_hr`, `race_5k`/`race_10k`/`race_half`/`race_marathon` to each day, each standing until the next) and Movement (`/api/wellbeing/movement` adds `steps_quarters`: the average day by quarter of an hour); the training status, endurance score and gear list are kept, nothing shows them yet. **Fitness age**: kinds `fitness_age` (daily history, `/fitnessage-service/stats/daily/{a}/{b}`; Garmin refuses more than 28 days at once, so a year back a run takes 13 requests) and `fitness_age_now` (`/fitnessage-service/fitnessage/{day}`, with the person's age); `/api/fitness` adds `fitness_age`, `fitness_age_goal` per day and `age`. Shown as *Fitness age*, the last chart of Fitness (and its toggle), only when there are values; on Wellbeing › Body its tile takes the place of the VO2 max tile (without values VO2 max stays).
   - **Garmin badges and points** (`garminbadges.py`, with the sign-in; the personal API key answers 404): the list of earned badges (`/badge-service/badge/earned`) once a day into `garmin_badges` (points, category, difficulty, how many times). The list gives only the day of the last time, and every time counts its points again, so the earlier days of repeated badges are searched for day by day (`/badge-service/badge/{name}/earned/dailysummary/{day}`), newest first, 90 days a run, only days a badge with unknown times was available, back to the first badge ever or the start of the days above, the earlier one; it stops when every time has its day. `garmin_badge_days` holds the days, `garmin_badge_search` the days asked (a refused one once more). While days are left, the runs come every 3 h; so a new person gets this history together with the rest, after an update only this part is filled in. An empty answer changes nothing; a badge kept stays. Times whose day is not known are left out of the charts.
   - **ECG of the watch** (`garminecg.py`, with the sign-in, at the end of its run; a failure there changes nothing else): once a week (and on *Download now*; after a failure, on a later day) the list of recordings is asked for. Only recordings from the day of the first check, no history. Each new one becomes a Health **test**, kind *ECG / cardio*, area cardiology, title *ECG*, with the result, average heart rate, symptoms, time and watch in English notes (*Source: Garmin*) and Garmin's own PDF report (English) attached; source `garmin`. Added ids are kept (setting `garmin_web_ecg:<person>`), so a deleted entry does not come back. The name, birth date and sex printed on the report are read from the Garmin profile and not stored. The ECG service is Garmin's own host (`ghs.garmin.com`), unofficial.
   - **Nothing is lost** (`merge.py`): daily summaries, sleep and night data and the activity
     list entry are merged over what is stored. A value Garmin no longer sends (missing,
     empty, −1 / −2 = not measured) keeps the stored one, a series with fewer measurements
     never replaces one with more, and an answer holding less than the stored record only adds
     what was missing. A weigh-in keeps composition values a later answer lacks. A record
     that comes back unchanged is not written, so its date (`fetched_at`, *Processed* in
     Settings › Imported) is when its data last changed.
     Everything Garmin offers (activities and lifestyle, FIT vs API) is listed in
     [`GARMIN-DATA.md`](GARMIN-DATA.md).
2. **Upload a ZIP** — one-time import of a Garmin export / ZIP of FIT files / single .fit for a
   chosen person (`POST /api/uploads`). Uploads are kept in `uploads/` next to the database,
   tracked as `@uploads/<person>/<file>` and never touched by folder scans. Limits: one upload
   4 GB at most (413) and it must leave 256 MB of the disk free (507); a file is read into memory
   only up to 512 MB unpacked (`trackfile.MAX_UNPACKED_BYTES`: bigger FIT/GPX/TCX, ZIP members and
   `.gz` are refused with an error); a file reached through a link that leads out of the watched
   folder (or `uploads/`) is not read; a restore stops writing a file that is bigger than its
   manifest entry says.
   - **Garmin account export**: the watch's files sit in ZIPs inside the ZIP. On upload the stored
     ZIP is rewritten with those files themselves (`<inner ZIP>/<file>`, `importer._flatten_zip`,
     one level deep); its JSON files are not read nor kept. An unreadable inner ZIP is left out.
     Only uploads: a ZIP in the watched folder is read as it is.
   - Such an export only fills gaps. Garmin Connect's data (key and sign-in) is never changed and
     always wins; an activity starting within 120 s of one already there is a `duplicate` (only a
     copy that did not come from Garmin Connect, e.g. from Strava, is replaced as in §5.3), and an
     activity the person deleted stays deleted (`skipped`).
3. **Watch a folder** — watched folder, assigning files to people (with the watch table when
   "assign by watch" is chosen), automatic folder scan. Scheduled runs happen in folder and
   Garmin mode (never for uploads).

**Other sources: Intervals.icu** (Settings › Data sources, a card under the Strava one; `icufiles.py`,
`/api/icu-files`; the card says *Testing phase — not working yet*): for each person with an intervals.icu key (Settings › Workouts API) a *Check:
On/Off* badge (stored per person, `icu_accounts.files_on`, default Off). When on, the activity
list of today and the 2 days before is asked for (one request, no files) at 12:00–17:30 every
30 min and 18:00–23:00 every 15 min (local time), and once when switched on. Activities from
Garmin Connect or Strava (`source`) are never fetched. Any other is fetched once
(`/activity/{id}/file`) and kept only when its FIT `file_id` manufacturer is `virtualtraining`;
its recording device (manufacturer, product, serial in `file_id` and the creator's
`device_info`, product name emptied) becomes the Tacx training app (Android), same size, CRC
recomputed, nothing else changes. The file is **not imported**: it waits in
`icu-files/<person>/` as a *Download · <date> <name>* badge until it is downloaded (several can
wait). After the download the file is deleted and the activity is removed from intervals.icu
(retried at the next check when not reachable); the person puts the file into Garmin Connect,
and it comes back the normal way. `icu_files` keeps every activity looked at, so none is
fetched twice.

**Other sources: Strava** (Settings › Data sources, a card shown whatever the data connection is): one-time
imports of history kept elsewhere, uploaded for a chosen person through the same
`POST /api/uploads`, one file after another (several files can be picked; the running import
picks up files that arrive meanwhile). Files over 8 MB go in 8 MB parts (`POST /api/uploads/part?part=<id>&offset=<n>`,
appended in `upload-parts/` next to the database; unfinished ones dropped after a day), then
`POST /api/uploads?...&part=<id>` takes the joined file: Home Assistant's Ingress refuses big
requests (413). Today: **Strava** — the bulk export ZIP or single
files. Formats read everywhere (folder, ZIPs, uploads): `.fit`, `.gpx`, `.tcx`, each also
gzipped (`.gz`); the content decides the parser (`trackfile.kind`), not the name.
- GPX/TCX (`trackfile.py`): time, position, altitude, distance (TCX; summed from positions in
  GPX), heart rate, cadence (doubled on foot like FIT), power, temperature, speed (TCX; else
  over a 5 s window); TCX laps, calories and totals; title (GPX `name`, TCX `Notes`), sport
  (GPX `type`, TCX `Sport`). Ascent/descent from altitude with a 3 m dead band.
- Strava ZIP (`strava.py`): `activities.csv` gives each file its title, description
  (`activities.description`) and — for GPX/TCX without a sport or with one of
  another group — the Strava type (a run titled "Transport cycling" is a ride); totals the
  file lacks (calories, power) are taken from it. Activities entered by hand on Strava have
  only a CSV row: imported as activities without a route (file row `activities.csv#<id>`,
  id `strava:<id>`). Photos and other files in the ZIP are ignored. Optional **From / To**
  dates on the card (`from`, `to` on `POST /api/uploads`, both included): only the ZIP's
  activities whose date in `activities.csv` is in the range are queued (files without a CSV
  row are kept) — e.g. only the years before Garmin. The stored ZIP is then cut down to the
  queued files and `activities.csv` (photos and the activities left out are deleted); with
  nothing to import the upload is deleted. After each import run (`importer.prune_uploads`)
  the person's own uploads lose their duplicates (copies of activities already there), files
  and rows; skipped files and errors stay (a later version may read them); a ZIP keeps the rest
  and its activities.csv, an upload with nothing left is deleted. Strava's TCX files start with
  spaces before `<?xml`: white space and a BOM are dropped before parsing. Garmin downloads and watched-folder
  copies are never touched. Exports in another language (same columns, headers
  translated) are read by column place; Polish month names and activity types are translated.
- No time zone in GPX/TCX/CSV, or one outside UTC−12…+14 in a FIT file: estimated (see `MANUAL.md` › Imported files without a time zone).
- Duplicates: see 5.3.

**One archive for every source** (unified on the Garmin API model): every file Trailbook
reads is kept in `uploads/` next to the database. Garmin downloads and uploads are saved there
directly; files of the watched folder are copied there after the scan (phase `archive` of the
import process, `uploads/_folder/<path in the folder>`, mtime kept, written as `.part` and
renamed) — activities and also sleep, monitoring and other files skipped today. So every file
can be read again by a later importer version (more fields, wellness), even after it was
deleted from the folder or the folder was changed. `files.source_rel` is the path in the
watched folder, `files.rel_path` where the bytes are read (`@uploads/_folder/…` once archived).
A changed folder file is copied again. Cost: folder files take disk space twice (the folder
may be cleaned up at any time). Existing installs archive their folder files on the next run,
also when the data source is no longer the folder (as long as the folder exists).

## 4. Folders and people

The watched folder is configurable in Settings (absolute path; in the add-on it must lie
inside the folders shared with it, enforced via `TRAILBOOK_ALLOWED_ROOTS`).

FIT files carry **no Garmin account id** (`user_profile.friendly_name` is empty), but every
file — activities, sleep, monitoring — carries the **serial number of the watch**. Two
person modes (setting `person_mode`):

- **folders** (default): one subfolder per person, layout below. Watches are linked to the
  folder's person automatically.
- **devices**: one shared folder (any layout). Each file goes to the person linked to its
  watch; files of unknown watches go to *Unassigned* until the user links the watch on the
  People page, which moves its files and activities.

**Rule: settings apply to files imported from now on.** Switching the person mode or
re-linking a watch never moves activities that already have a person, and nothing is
imported twice (each activity is recognised by its FIT id = watch serial + creation time).
The one exception: activities still *Unassigned* (they never had a person) move to the
person a watch is linked to — so a first scan in shared-folder mode with several unlinked
watches simply waits in *Unassigned* until the watches are linked.

In folder mode, files lying directly in the watched folder (not in a person's subfolder) are
assigned by their watch. Two people sharing one watch need folder mode.

```
/share/trailbook/            ← root folder (configurable; must be inside an HA-mapped dir)
├── alice/                   ← person id = folder name
│   ├── 2024-05-01-run.fit
│   └── export.zip           ← Garmin bulk export, unpacked on import
└── bob/
```

- Allowed roots: `/share`, `/media`, `/config` or the add-on config dir (HA mapping limits).
- Each first-level subfolder is a person. Subfolders below that are scanned recursively.
- A new subfolder shows up in the app as "new person — configure".
- Folder renamed: the app does not silently create a new person; it asks whether to attach
  the folder to an existing person.
- Per-person settings in the app: label, color, and threshold values used in statistics
  (see 7.2). Thresholds are stored with a `valid_from` date, because they change over time.

---

## 5. Import manager

### 5.1 Triggers
1. **HA automation** → `hassio.addon_stdin` with `{"action": "scan"}` (optionally `"person": "alice"`).
2. **API** → `POST /api/import/scan`.
3. **Button** in the Import page.
4. **Automatic scan** every N minutes (setting `scan_interval_min`, default 60, 0 = off),
   counted from the end of the last run — a failed run counts too, so a run that fails is
   not restarted in a loop. One sleeping asyncio task in the API process; no
   CPU while waiting. The Import page shows the next scheduled scan and a *Scan folder now*
   button.

The very first import is started by the user from the Import page after choosing the root folder.

### 5.2 Scan (cheap)
- Walk folders with `os.scandir`; read only `stat` (size, mtime).
- Compare with the `files` table:
  - unknown path → `new`;
  - known path, same size and mtime → unchanged, nothing to do;
  - known path, changed size or mtime → re-hash, re-check;
  - path in DB but not on disk → `missing` (data kept) — only for files not archived yet;
    an archived file deleted from the folder needs nothing.
  - missing path that appears again → back to its previous status.
- A scan of several thousand files must take well under a few seconds on a CM4.
  Measured on a PC: 5 000 files 0.25 s, 20 000 files 1 s (first and repeated scan).
- Unchanged files cause no database writes, so frequent scans do not wear the eMMC/SD card.

### 5.3 Identity and duplicates
Three keys, from cheap to strong:
1. `rel_path + size + mtime` — fast change detection.
2. `sha256` of the file — the same file under a different name.
3. FIT `file_id` (`serial_number` + `time_created`, fallback: first `record` timestamp + sport)
   — the same activity exported twice. Second occurrence → `duplicate`.
4. GPX/TCX and manual Strava activities have no watch id (`gpx:<start>:<points>`,
   `tcx:…`, `strava:<id>`): one that starts within 120 s of an activity the person already
   has is a `duplicate` of it (a Strava copy of a watch activity imported from Garmin).
5. The FIT recording always wins, whatever arrives first: a FIT file that starts within
   120 s of such a copy of the same person replaces it in place (same activity id, so the
   user's changes stay; the copy's files become `duplicate`). The copy's title and
   description stay unless the FIT brings its own. A Strava file that is a `duplicate` still
   gives the activity its `activities.csv` title and description.

### 5.4 Statuses (`files.status`)
| Status | Meaning |
|---|---|
| `new` | Detected, waiting in queue. |
| `imported` | Parsed, activity stored. |
| `skipped` | Not an activity (sleep, monitoring, settings, …). Reason stored. |
| `duplicate` | Activity already exists from another file. |
| `error` | Could not be parsed. Error message stored; can be retried. |
| `missing` | File gone from disk before it was archived. **Activity data stays** until the user deletes it. |
| `removed` | The user deleted the activity. The file is not imported again by later scans. |

For every processed file the manager stores the FIT `file_id` (`fit_uid` = device serial +
creation time, file type, creation time) and the processing time, also for skipped files.

### 5.5 Missing files and user actions
Missing files are only flagged. The Import page lists them with two actions:
"keep data" (dismiss) and "delete activity". Nothing is removed automatically.

**Remove from history** (any file): deletes the file's row from the import history, so the
next scan treats the file as new and processes it again. If the file created an activity,
that activity is deleted too and rebuilt on re-import (manual type changes are lost); files
that were duplicates of it are queued again.

### 5.6 Processing order and load
- Queue ordered oldest-first by mtime; one file at a time.
- Importer runs under `nice -n 19` and `ionice -c3`.
- Commits after each file, so an interrupted import resumes where it stopped.
- Progress (done / total / current file / errors) exposed at `GET /api/import/status`.
- ZIP files are read in place (members streamed), never unpacked to disk.

---

## 6. Importer pipeline

Each file goes through stages. Each stage writes its own table.

| # | Stage | Output |
|---|---|---|
| 1 | Read `file_id` only | `type != activity` → `skipped` and stop (sleep files are cheap to skip). |
| 2 | Detect sport | `sport` + `sub_sport` → Trailbook category via mapping table (7.1). Unknown → `other`. |
| 3 | Summary | Row in `activities`. |
| 4 | Track | Simplified polyline in `tracks` (only if GPS present). |
| 5 | Streams | Compressed per-channel arrays in `streams`. |
| 6 | Laps | Rows in `laps`. |
| 7 | Best efforts | Power / pace / HR bests in `best_efforts`. |
| 8 | Load | Training load on the activity; `daily_load` recomputed from that date on. |

**Activity name**, first that exists: the name the user set (`name_overridden`, never
replaced) → the title in a GPX/TCX file or Strava's `activities.csv` → the Garmin Connect
title (`activityName`, kept in `garmin_activities`). `activities.name_source` says where it
came from (`file` / `garmin`). FIT files carry no title, so an activity from a folder or
upload has no name and the UI shows its type until Garmin delivers or matches the same
activity. Clearing the name falls back to the Garmin Connect title.

Every activity stores `importer_version`. When a later version adds a metric, activities
whose file still exists can be reprocessed in the background; others keep their data and
are recomputed from stored streams where possible.

### 6.1 Track simplification
- Douglas–Peucker with ~5 m tolerance (configurable); typical 1 h activity: 3600 → 200–400 points.
- Stored as an encoded polyline (precision 1e-5).
- Bounding box and start point stored on the activity for filtering.
- Full-resolution lat/lon kept in `streams` for the activity detail map.

### 6.2 Streams storage
- One row per activity per channel, never one row per sample.
- Channels: `time`, `distance`, `lat`, `lon`, `altitude`, `hr`, `speed`, `power`,
  `cadence`, `temperature` (when present).
- Encoding: little-endian float32/int32 array, zlib-compressed. Missing values as NaN / sentinel.
- Time base: seconds from activity start; gaps (pauses) preserved.

---

## 7. Domain rules

### 7.1 Activity groups and types
Two levels, both defined in `backend/src/trailbook/sports.py` with EN and PL names:
- **Group** (`activities.category`) for totals and filters: `run`, `ride`, `swim`, `walk`,
  `hike`, `winter`, `water`, `fitness`, `mind_body`, `climbing`, `racket`, `team`, `combat`,
  `multisport`, `other`.
- **Type** (`activities.activity_type`) for detailed analysis, ~120 types covering the Garmin
  sport list: e.g. `trail_run`, `treadmill_run`, `gravel_ride`, `virtual_ride`, `pool_swim`,
  `ski_skate`, `yoga`, `pilates`, `strength`, `hiit`, `padel`, `bouldering`.

Mapping from FIT `sport`/`sub_sport`: exact pair → sub-sport that means the same under any
sport (yoga, strength_training, padel, …) → sport default → `other`. A test checks that every
FIT sport known to the SDK has a type. Each activity also has an `indoor` flag (a type the person picks sets it from that type).
A ride or run without a sub-sport recorded by a virtual training app (the file creator's maker
is Zwift, Tacx, Rouvy, Bkool, TrainerRoad…) is virtual: files edited by tools often lose the
sub-sport.
Users can change the type of an activity (the group follows); the override survives
reprocessing. When the importer version increases, `trailbook reprocess` rebuilds older
activities from files still on disk.

### 7.2 Thresholds per person (with `valid_from`)
`hr_max`, `hr_rest`, `lthr` (lactate threshold HR), `ftp` (W), `threshold_pace` (s/km),
`swim_css` (s/100 m), `weight` (kg). All optional.

Each field, in this order:
1. **Own value** — set with the pencil in the People table (Settings › People), as rows with
   a *valid from* date; each field comes from the latest row that sets it, so older
   activities keep older values. An own value replaces the watch value.
2. **Watch** — what the watch had set when the activity was recorded, read from each
   activity FIT file: HR max, threshold HR, FTP (`zones_target`), resting HR, weight
   (`user_profile`), with the session's `time_in_zone` as a fallback; 0 / out-of-range
   values are ignored. Stored per activity (`activities.watch_*`); an activity uses its own
   values, otherwise those of the person's nearest activity (latest before, else first
   after). **FTP is per sport**: a run file carries the running-power FTP (~1.6× the cycling
   one on a Garmin), so rides borrow FTP only from rides and runs only from runs; other
   groups take none from the watch, and Settings shows the cycling one. **Threshold HR is per
   sport** too (a watch keeps its own heart rate zones for running, cycling, swimming): an
   activity without one in its file (ride apps) takes the latest of its sport, and another
   sport's only when its sport has none (`analysis.sport_lthr`). The value is the sport's own
   when no other sport has it at that time (within 60 days); a sport's share of the threshold
   HR (§ Training types) applies only to a value that is not its own. A running FTP of 200 W
   (`analysis.DEFAULT_RUN_FTP`), or any first value that stays the same for at least 20 runs over
   180 days (`analysis.run_default_ftp`; a measured one moves within weeks), before the person's
   first run with another value is the watch's default and no threshold (no FTP, none borrowed;
   used only for a load with no other method, then `load_estimated`). An activity whose
   file has no FTP or a wrong one (e.g. Rouvy with a substituted device) can get its own in
   its Edit panel (`activities.ftp_override`, kept on reimport; empty = automatic); load and
   workout kind are recomputed. Activities imported before this are read once more in the
   `thresholds` phase (`watch_version`). Garmin API values (lactate threshold pace, FTP
   history) may follow.
3. **Estimate** — HR max = highest plausible max HR recorded (100–230 bpm), resting HR
   = 60 bpm, threshold HR = 90 % of HR max.

An activity whose load used an estimated or default value is flagged
(`activities.load_estimated`). Estimates are normal (threshold HR = 90 % of the watch HR max
is no warning), so the Fitness page warns only about what can really distort the load of
the period's activities — one ⚠ icon after the page title, a short list on click, link to
Settings › People:
- a value the load method needs has no basis in the person's data: resting HR default, or
  HR max from the highest recorded HR (no watch value, none set);
- a year whose activities borrow a watch value more than a year away (no watch data that
  year).
In the editor, a field with such an estimate has *Use estimate*: accepting it stops the
warning for that field (stored per person in settings, `accepted_estimates:<person>`;
clicking again turns the warning back on). Saving or deleting an own value recomputes the
load of that person's activities in the background. The People table shows the values in
use (estimated ones marked); threshold HR from the watch as running and cycling apart when
the two differ (`lthr_by_sport`, each sport's own). The pencil opens an editor under the row
with the value in use, its source (Watch / Set / Estimated) and the watch value per field.

### 7.3 Training load
Computed after import by `analysis.py` from the stored streams (phase `analysis` of the
importer process; `activities.analysis_version` marks what is done, 0 = to do — set on
(re)import, type change and threshold change). Chosen per activity, first available:
1. Power: weighted power (4th-power mean of the 30 s rolling power) + FTP,
   load = h × intensity² × 100 with intensity = weighted power / FTP. Only when the power
   covers at least 75 % of the timer time (`analysis.POWER_MIN_SHARE`); with less and no other
   method, from the weighted power of the measured seconds.
2. Running pace: runs with threshold pace, intensity = avg speed / threshold speed.
3. Heart rate: Banister TRIMP per second (HRr × 0.64 e^(1.92 HRr); women HRr × 0.86
   e^(1.67 HRr), by `persons.sex`, not set = men's; a change resets the person's analysis), scaled so that one hour
   at threshold HR = 100; timer time the HR stream does not cover counts at the average HR;
   average HR × the timer time when there is no HR stream.
4. None (activity counts in totals but not in load).
The method used is stored with the value (`load`, `load_method`).

### 7.4 Fitness model
Daily load per person (by the activity's local day) → CTL (42-day exponential average),
ATL (7-day), TSB = CTL − ATL (yesterday's values). Computed on request (`GET /api/fitness`,
a few ms for ten years), so it can never be stale; the `daily_load` table stays unused. The
Time filter only picks the days sent (chosen years only, their lines broken over the years
left out); activities excluded from the statistics count.
Form zones: > 25 transition, 5…25 fresh, −10…5 grey zone, −30…−10 optimal, < −30 high risk.

### 7.5 Best efforts
- Power: 5 s, 15 s, 30 s, 1 min, 5 min, 10 min, 20 min, 60 min (any activity with power;
  Statistics filters cycling / running).
- Pace (running group): 400 m, 1 km, 1 mile, 5 km, 10 km, half marathon, marathon —
  fastest time within any run from the distance stream (the stretch starts or ends on a
  sample, the other end interpolated), not only races.
- HR: max average over 1, 5, 20, 60 min.
- Longest (runs and rides, each on its own: same category): the activity's distance. Not
  stored — added to the stored efforts in the queries (`api.EFFORTS_SQL`, kind `longest`, key
  0, higher is better), so it gets records, YTD and the previous best like the others. Shown
  on the activity page after the distances as **Distance** (tooltip: longest distance in one
  activity), the distance in each column; hovering highlights the whole activity.
- Top speed (rides, kind `speed`, key 60, m/s): the best mean speed over 1 min from the
  distance stream, only over seconds the data can be trusted (`analysis.top_speed_at`): samples
  at most 5 s apart, at most 80 km/h, the speed changing by at most 3 m/s per second (more is
  a jump of the position, not riding), agreeing with the device's own speed (Doppler or a
  sensor) within 1,5 m/s or 15 %, 5 s around a doubtful second dropped too, and the window's
  distance agreeing with the track's length within 10 %. Shown as **Speed1m** after Distance.
- Distance within a time (kind `within`, key = s, value = m, higher is better): the longest
  distance covered in 12 min on runs (the Cooper test) and in 1 h on rides (the hour), two
  pointers over the distance stream with one end interpolated (`analysis.best_distance_in_at`).
  Best efforts only (no curve). Activity page: **Cooper** / **Hour** after Distance.
- Elevation gain (kind `ascent`, key 0): the activity's whole elevation gain, added in the
  queries like `longest`. Activity page: **Ascent** after Distance; Records: Max elevation gain.
- Biggest climb (kind `climb`, key 0, m) and steepest 1 km (kind `grade`, key 1000, % average
  grade), runs and rides; the biggest climb in Records only, the steepest 1 km also on the activity page (**Steepest**, after Ascent). The altitude is cleaned first (`analysis.clean_altitude`:
  a change faster than 4 m/s between samples is a jump and is taken out). A climb runs from a low
  point to its top; dips on the way allowed while each is at most 25 % as long as the rise before
  it and loses at most a third of the height gained (as the climbs on the altitude chart), at
  least 20 m. The steepest 1 km (the measure climb databases use, e.g. CyclingCols) counts only
  when the height was gained at most 1,5 m/s, the grade is at most 40 % and no 50 m of it is
  steeper than 30 % (a distance jump, or the altitude drifting while hardly moving).
- **Indoor rides are records of their own** (virtual rides, trainer): their distances, times
  over a distance, longest distance, distance in 1 h, top speed, elevation gain, biggest climb
  and steepest 1 km are ranked apart (`v = 1` in
  `records.EFFORTS_SQL`, a trainer's speed is no road speed); their power counts with every
  ride.
Streams are resampled to 1 s; gaps > 10 s break a window. Stored in `best_efforts`; shown on
the activity page and in Statistics › Records. On the activity page each effort is compared
with the person's best **in the same category** (running power is no record for a ride; indoor
and outdoor rides apart as above), and the power curve tooltip shows the date that best was
set. The middle column is the best of the activity's **whole year**: YTD for this year, the
year's number (e.g. 2025) for an older activity (all activities of that year count, also the
later ones).

### 7.6 Training type
In the UI "training type" (Edit row, activity tile, Help tab); `workout` in the code and
the database.
Three groups of sports (`workout.PROFILES`; the thresholds in `workout.RULES` — the code and
Help › Training types read the same values, served in `/api/types`):
- **Endurance sports** get one of **Easy · Long · Tempo · Intervals · Hills · Race · Commute**,
  detected: running, cycling (not downhill / BMX), cross-country skiing (also skitour, ski
  erg), skating (inline, ice), rowing (also the erg), paddling (kayak, canoe, SUP), swimming,
  cardio machines (elliptical, stair stepper). Each family has its share of the threshold HR
  (rides, skating, rowing, machines 95 %, paddling 93 %, swimming 92 %), its shortest Long
  (run 75, ride 150, ski 120, skate 90, row 75, paddle 120, swim 60, machines 75 min), Hills
  only where terrain counts (run, ride, ski) and Commute only for rides and skates. Walks and
  hikes (also snowshoe) are always Commute.
- **Team and racket sports** get **Match · Training · Recreation**, from the heart rate over the
  whole game (pauses included — a game is all stop-and-go): Match when 45 %+ of it is at 85 %+
  of threshold HR, Recreation when the average is under 70 %, else Training; none without HR.
- **Everything else** (strength, yoga, climbing, motor, multisport…) — no kind.
Detected after import (`workout.py`, `activities.workout`, the reason and interval bouts in
`workout_detail`); the person can pick another kind of the sport in the activity's Edit panel
(`workout_override`, kept on reimport, "Automatic" goes back). Shown in the activity header
after the place; statistics per kind and calendar charts come later. Interval workouts get
section lines on the activity charts (`GET /api/activities/{id}/intervals`, computed on request;
CHARTS.md › Activity page, MANUAL › Interval sections). Lines the person moves on Intervals or
Hills are saved per activity (`activities.section_lines`, schema v22: `{"kind", "splits": [s]}`,
`PATCH /api/activities/{id}` with `section_lines`, null = back to the detected ones; kept on
reimport, dropped when the training type no longer matches the kind). Interval channel per
sport: power (bike, running, erg), speed (runs without power — grade-adjusted on hilly runs —,
skating, paddling, skiing), pool swims: speed from the laps (rests at the wall; the HR drop is
not checked, wrist HR under water is unreliable), estimated power (rides without a power meter),
heart rate alone (machines). Everything is relative to the person — HR as a share of the sport's threshold HR,
power as a share of FTP, "typical" = median of their own activities of the group (in-motion
power, speed, estimated power, time; per-activity medians in `workout_stats`). FTP as
in §7.2 (per sport, correctable per activity). First rule that fits:
1. **Commute** — walks and hikes always; rides that are easy (little time at 90 %+ threshold
   HR, intensity < 0.7) and under 45 min or from A to B (end > 1 km from start).
2. **Intervals** — at least 3 work bouts (or 2 of 5+ min), each cycle bout / recovery / bout
   clearly above its recovery (power ×1.25, running power or speed ×1.2), work at least 8 %
   above the person's typical (else it is the normal pace with stops), heart rate falling in
   the recoveries by 10 %+ of threshold HR (in a race with surges it stays up), bouts alike
   (length within ×3, intensity CV ≤ 15 %), 3+ min of work (5+ on a bike; bike bouts under
   60 s only above 120 % FTP — starts after a stop are not intervals). Bouts up a hill or
   clearly steeper than the recoveries around them do not count. Channel: power (running
   power too) → speed (grade-adjusted on hilly runs, Minetti) → power estimated from speed and
   grade (rides without a power meter; heart rate must rise through each bout, recoveries
   ridden, stricter ratios) → heart rate alone (bouts of 3+ min only).
3. **Hills** — the same climb repeated 3+ times (bouts start within 60 m), or a hilly
   activity: run 25+ m/km (200+ m), ride 15+ m/km (500+ m).
4. **Race** — 60 %+ of the time at 95 %+ threshold HR in every sport (rides with power: and
   intensity ≥ 0.9; no heart rate, no race), at least 95 % of
   the person's best intensity for a similar duration (±25 %, ±365 days) and 3 %+ above
   typical, few stops.
5. **Long** — time ≥ 1.5× the person's median, at least 75 min (run) / 150 min (ride).
6. **Tempo** — 40 %+ of the time at 90 %+ threshold HR with a 12+ min block (dips ≤ 60 s),
   or 50 %+ of the time there in any stretches (a steady ride whose HR hovers at the line,
   broken by junctions), or (rides with power) half the time at 80 %+ FTP with a 15+ min block.
7. **Easy** — the rest.
Re-detected when the version changes, the type is changed, the activity is reimported or the
person's thresholds change.
The same pass stores the **durability** of a long session (`workout.durability`,
`activities.durability_drift` / `durability_ef`, schema v68; MANUAL › Durability): runs and rides
with a power meter, 45+ min moving with heart rate, warm-up left out. Computed whatever the
type; the activity page shows it only under Easy and Long (a tile in the column with fewer tiles: under Calories or under Training type, "Maunder et al.
(2021)" → Manual › Fitness › Durability; the scale of the drift in its tooltip). Fitness has a
Durability chart (shown by default; between sessions its tooltip shows the last session and median with their date, `hold` in CHARTS.md): runs and rides apart (speed and power give different scales), the drift of each session as a dot and the median of the
last 5 of its sport as a line — one sport in the colour of its zone (under 5 % / 5–10 % / over 10 %), two each in its sport's colour, the zones as bands. Its activity icons open the same list as under Fitness and fatigue (click; the dots when crowded on hover). The text under it names the air temperature of the sessions (their weather; none indoors) and whether heat explains a high drift or not, indoor against outdoor sessions, and, with Garmin's HRV, whether drift was higher on mornings under its usual range (a hint).
It also stores the **heart rate recovery** of an Intervals session (`workout.hrr`,
`activities.hrr_drop` / `hrr_bouts` / `hrr_bout_s`, schema v69, `WORKOUT_VERSION` 10; MANUAL ›
Heart rate recovery): the median drop in the 60 s after each work bout of 60 s or more with 60 s
of rest after it (2 bouts or more). The activity page shows it only under Intervals, a tile
placed like Durability: "Daanen et al. (2012)" → Manual › Fitness › Heart rate recovery, "31 bpm
in 60 s", "Median of 6 bouts · usual 28 bpm" (usual: the median of the last 5 similar Intervals
sessions of the sport, bouts within ±30 %, at least 3; else "no similar sessions yet").
Fitness has a **Heart rate recovery** chart after Durability (shown by default): running and
cycling as two series (as VO2 max), each session a dot with its sport icon under the axis (opens
the activity), the line the median of the last 5 sessions of the sport (from the 3rd); pills: the
latest median and the highest per sport; "Based on Daanen et al. (2012)".

---

## 8. Database schema (v1, outline)

```
schema_version(version)

persons(id TEXT PK /* folder name */, label, color, created_at, archived)
person_thresholds(person_id, valid_from DATE, hr_max, hr_rest, lthr, ftp,
                  threshold_pace, swim_css, weight)

files(id PK, person_id, rel_path /* read from */, source_rel /* path in folder */,
      zip_member, size, mtime, sha256,
      status, skip_reason, error, activity_id,
      first_seen, last_seen, missing_since, imported_at)

activities(id PK, person_id, fit_uid UNIQUE, start_time_utc, utc_offset_s,
           sport, sub_sport, category, indoor, category_overridden,
           name, device,
           elapsed_s, time_s (= timer), distance_m, ascent_m, descent_m,
           avg_hr, max_hr, avg_speed, max_speed,
           avg_power, max_power, np_power, avg_cadence, calories,
           load, load_method, has_gps,
           start_lat, start_lon, bbox_min_lat, bbox_min_lon, bbox_max_lat, bbox_max_lon,
           importer_version, created_at)

tracks(activity_id PK, polyline, point_count)
streams(activity_id, channel, encoding, data BLOB, PK(activity_id, channel))
laps(activity_id, idx, start_offset_s, elapsed_s, timer_s, distance_m,
     avg_hr, max_hr, avg_speed, avg_power, avg_cadence, ascent_m,
     target /* hr|power|speed|cadence: workout step target */, target_low, target_high)
best_efforts(activity_id, kind /* power|pace|ride|hr */, key /* seconds or metres */, value,
             start_s, end_s /* where: seconds from the start */)
daily_load(person_id, date, load, ctl, atl, tsb, PK(person_id, date))
import_runs(id, started_at, finished_at, trigger, scanned, new, imported,
            skipped, duplicates, errors, missing)
settings(key PK, value)
segments(id PK, name, category /* NULL = any */, polyline, point_count, distance_m, ascent_m,
         start_lat, start_lon, end_lat, end_lon, bbox_*, source, source_activity_id,
         match_version, created_at)
segment_efforts(id PK, segment_id, activity_id, start_time_utc, start_s, end_s, elapsed_s,
                avg_speed, avg_hr, max_hr, avg_power, avg_cadence)
day_cache(person_id, kind /* night | beside | day | hours | steps */, day, stamp, data /* JSON; null: no value */)
                               -- daycache.py: what Sleep, Wellbeing and the MCP read of a day, worked out
                               -- once. Triggers on garmin_days, garmin_sleep, garmin_web_data, fit_wellness
                               -- and files.person_id delete a day whose source changed; an import run
                               -- fills what is missing. Values count for one app version (daycache.STAMP)
activity_cache(activity_id, kind /* tile | levels */, stamp, data /* JSON */)
                               -- actcache.py: the small chart of an activity's tile and its time easy,
                               -- moderate and hard, worked out of the streams once. Triggers on activities,
                               -- streams and laps delete them; the stamp holds the app version and the
                               -- thresholds they were worked out with
together_cache(a_id, b_id, radius_m, signature, result /* JSON; NULL: never together */,
               PK(a_id, b_id, radius_m))  -- §10a, worked out again when a recording changes
equipment_states(entity PK, data /* JSON: HA state + attributes */, fetched_at)  -- §12d
equipment_days(entity, day, state_km, change_km, PK(entity, day))               -- §12d
equipment_sync(entity PK, asked_at, full_at)                                    -- §12d
```

Indexes on `activities(person_id, start_time_utc)`, `activities(person_id, category)`,
`files(status)`, `best_efforts(kind, key, value)`.

---

## 9. API (v1, outline)

All JSON, prefix `/api`. Read endpoints accept `person`, `from`, `to`, `category`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/persons` | People with labels, colors, current thresholds. |
| GET/POST | `/goals/{person}` | The person's goals with their progress on `?today=` and what a goal can be made of / add one (`sport`, `measure`, `period`, `target`, `monthly`). |
| PUT/DELETE | `/goals/{person}/{id}` | Change or remove a goal. |
| PATCH | `/persons/{id}` | Label, color. |
| POST | `/persons/{id}/thresholds` | New threshold set with `valid_from`. |
| GET | `/activities` | Paged list with summary fields. |
| GET | `/together?person=a,b&share&radius&track` | The activities two people did together (§10a), newest first, with totals and type counts; the Activities filters (one of the two activities passing is enough), `share` (%) and `radius` (m). |
| GET | `/together/{a}/{b}?share&radius` | One shared activity: when and where together (seconds from the first moment together), both lines, the shared activities before and after (within the filters); 404 when the two never met. |
| GET | `/activities/{id}` | Summary + laps + best efforts. |
| GET | `/activities/{id}/streams?channels=…` | Streams for charts (optionally downsampled). |
| PATCH | `/activities/{id}` | Name, type, training type, FTP, section lines; `fix` (`altitude` / `speed`: fixes.py, the streams are rewritten); `excluded` (true / false). |
| GET | `/activities/{id}/export?format=fit\|gpx` | Activity › Options › Export: FIT = the whole activity (the own FIT file; one written from the stored data when the activity was corrected or came as GPX/TCX/Strava); GPX = the route only (positions and altitude, no times or heart rate). |
| DELETE | `/activities/{id}` | Delete activity (used for missing files). |
| GET | `/tracks` | All simplified tracks for a filter, as compact binary/GeoJSON, cacheable (ETag). |
| GET | `/fitness?person&from&to` | Daily load, CTL, ATL, TSB, ramp rate (CTL change in 7 days); methods; thresholds in use; threshold warnings of the period. |
| GET | `/calendar?from&to&person&chart` | Activities by local day (`chart=1`: with the small chart of each), and for one person the day's steps, floors, ascent and average stress; two people (`person=a,b`): their steps, floors and ascent added up, no plans. |
| GET | `/forecast?person` | 16-day forecast (Open-Meteo, cached 3 h) and the latitude for the day length, at the start of the person's latest activity with a route. |
| GET | `/stats/totals?person&by&type&year` | Totals per year / month / week and per group. |
| GET | `/stats/badges?person` | Garmin points and badges by day, all time; `undated`: times whose day is not known. |
| GET | `/stats/records?person&from&to&last&years` | Records per sport and best effort, and per segment: 3 best of all time, the best in the Time filter; `critical`: critical speed and power from those bests. |
| GET/PUT | `/thresholds/{person}` | Threshold rows, values in use (set / auto / default). |
| DELETE | `/thresholds/{person}/{valid_from}` | Delete a threshold row. |
| PUT | `/thresholds/{person}/accept` | Accept (or not) the estimate of HR max / resting HR: `{field, accepted}`. |
| GET | `/segments?person` | Segments with effort count, best and last effort (for a person or everyone). |
| POST | `/segments` | Create from an activity slice (`activity_id`, `start_s`, `end_s`, `name`, `any_type`). |
| POST | `/segments/snap` | Pins → slice of the best matching own activity (preview, nothing stored). |
| GET/PATCH/DELETE | `/segments/{id}` | Detail with stats, top 10, trend, per person / rename / delete. |
| GET | `/segments/{id}/efforts?person&offset` | All efforts, fastest first. |
| GET | `/import/status` | Queue progress, last run. |
| POST | `/import/scan` | Start scan + import. |
| GET | `/garmin` | Garmin account state per person (key hint, status, counts; never the key). |
| PUT | `/garmin/{person}` | Save a key and/or *Download from* date, then test it. |
| POST | `/garmin/{person}/test` | Get a token and read the newest activity. |
| DELETE | `/garmin/{person}` | Disconnect (delete the key; imported activities stay). |
| GET | `/garmin/alerts` | Keys refused for 12 h or more (person, label, since): the banner. |
| GET | `/import/files?status=…` | Import manager list. |
| GET | `/backup` | Running job, export / restore progress, exports list (with manifest summary), exports folder, whether the install is empty, default folder for restored files. |
| POST | `/export` | Start an export (`files`, `secrets`). |
| GET/DELETE | `/export/{name}` | Download / delete an export. |
| POST | `/restore?name|confirm&root` | Restore an export from the exports folder (`name`) or from the request body (upload); `confirm=1` needed when the install has data. |
| POST | `/import/files/{id}/retry` | Retry an errored file. |
| POST | `/import/files/{id}/dismiss` | Acknowledge a missing file, keep data. |
| GET | `/tiles/...` | Map tile / style / glyph proxy with disk cache. |
| GET | `/ha/records` | What the add-on pushes as `sensor.trailbook_records` (§12a). |
| GET | `/activities/{id}/equipment` | The equipment paired with an activity (§12d). |
| GET | `/equipment?person&from&to` | Gear › Equipment (§12d): the person's equipment with distance, use and paired activities; with `from`/`to` (the Time filter) only what was used in that period (distance, activities, time, types and use marks of it; no limit; equipment not used then is left out). |
| GET | `/equipment/sensors` | Home Assistant's gear sensors that can be added. |
| GET / PUT | `/thumbs`, `/thumbs/settings`, `/thumbs/{theme}/{id}` | Activity thumbnails (`thumbs.py`): their look (one for everyone, light and dark apart) and the images the browser drew. |
| GET | `/lang.js` | The interface's texts in the chosen language, a script `index.html` loads first, by the address of the language and its content (`?lang=…&v=<hash>`): a cache on the way (e.g. Cloudflare keeps `.js`) never gives another language. The language itself is `language` of `/settings`. |
| GET | `/storage` | Settings › General › Storage: files and bytes by place, and the totals. |
| GET/PUT | `/ha/sensors` | The sensors of §12c with their values and what *Add summary sensor* and *Add activity sensor* offer / switch one on or off (`person`, `key`, `enabled`). |
| POST/DELETE | `/ha/sensors` | Add a sensor (`person`, `sport` and `measure`, `period` or, an activity sensor, `activity`, `map`, or, a metric sensor, only `metric`; 409: it is there already) / remove an added one (`?person=&key=`). |
| GET | `/ha/sensors/metrics` | What *Add metric sensor* offers (`?person=`): key, name, group of each metric with data. |
| GET | `/ha/sensors/preview` | The sensor these choices make: name, entity id, value now, `exists`. |
| GET | `/ha/setup` | Add-on or not, what the last install of the dashboard card did, the card's resource URL (§12b). |
| GET/POST | `/ha/cards` | Dashboard cards / make one (`name`, `kind`, `config`; the id comes from the name). |
| GET/PUT/DELETE | `/ha/cards/{id}` | One card / change its name, kind or config (the id stays) / delete it. |

---

## 10. Frontend

The visual design is defined by the project owner; the technical preview follows these rules.

### UI rules (apply everywhere)
- **One button style: the badge** (`button.badge`) — every button (Reset, Delete activity as
  `badge danger`, Summary, Options). A button with nothing to do is hidden.
- **One control style.** Choices in a page or card header are badges like the Map filters
  ("Colour: None", "Markers: Every 1 km", "Group: 1 lap"), with a panel of radio items
  (`pickList`) — metric choices show their icon. Option/edit panels look like Map › Options
  (`opt-panel` rows). Badge labels are text only; buttons inside panels are plain text buttons
  (`button.small`, `.danger`), no decorative icons. No plain `<select>` in headers.
- **Maps**: zoom buttons bottom right; distance scale bottom left on every map (a plain line
  with a label, no box); the small attribution bottom right under the buttons; a full-screen
  button top right (maps that are not already full screen); the colour legend of the activity route stays top left on a
  semi-transparent block.
- **One level below a tab** (an activity, a segment, the segment creator): a square back button
  with a left arrow, separate from the page header but framed like it and sticky with it, in
  the left margin. When the screen is too narrow for the margin it folds above the header as
  the text link "← Activities", scrolling away as before. Use `backLink(href, label)`.
  On the activity and shared activity pages the button goes **back to the page it was opened
  from** (Activities, Calendar, Gear, Statistics, a segment…) and names it; Previous / Next stay
  on the same level, so it still leads there. That page's state is kept meanwhile. Opened by a
  direct link or after a reload it leads to Activities. Use `backFrom(own, href, label)`.
  The activity page has **‹ Next · Previous ›** (newer left, older right, like the newest-first
  list) at the right end of its header, in the style
  of the view switch (Tiles / List): the previous / next activity of the same person (of the
  two compared, §10a; on a shared activity the previous / next shared one); a missing one is
  left out. Use `prevNextHtml(prev, next)`.
  They stay within the filters set on the Activities list, and the arrow keys press them
  (← Next, → Previous; not while typing). The list's filters and sort are kept for the tab:
  coming back (back button, tab link) restores them; another tab or a reload forgets them.
- **List tables** (`tableHtml`: activities, files; also laps): each column as wide as its content; the
  spare width becomes equal visible gaps between neighbouring columns' contents (text is
  left-aligned, numbers right-aligned, so each gap goes to the free side; number → text gets
  left padding). The gap after the first column stays small (`gapPlan`, `spreadColumns`,
  redone on resize and when rows load). Segment effort tables
  (segment page, segment cards on an activity) follow the same rule (`fitEffortCols`); tables
  with the same columns share one set of widths, so tables one under another line up.
- **Linked views.** When a page shows the same items in several places (a table and its chart,
  cards and rows), hovering one lights it in the others, both ways.
- **Colour has one job at a time.** (1) A **measured quantity** keeps its family colour
  everywhere (`--m-*` in `preview.css`: power violet, heart red, sleep gold, stress orange,
  pace and speed blue, steps and cadence turquoise, height green, oxygen indigo, weight steel;
  a year keeps its colour by the year, `yearColor`). (2) A **status or zone** (good / watch /
  alarm, stress levels) uses the status colours and never a quantity's colour; a value far over
  a goal turns deeper, not red. (3) The **accent** is for the app itself (selection, controls),
  never for data. A value falls in a zone by one rule everywhere (stress: 0–25, 26–50, 51–75,
  76–100, `slStressZone`).
- **Charts** follow `docs/CHARTS.md`. Distance is always shown with two decimals.
- **Numbers**: decimal comma and a space between thousands (`1 234,56`) everywhere (`num()`).
- **Waiting**: one loader everywhere (`loaderHtml()`): a small moving figure, its sports gear in
  the accent colour and the person in a darker shade of it, over a small "Loading…". Nine
  figures: road bike, run, treadmill, walk, uphill hike, football, indoor trainer, rowing
  machine, kayak. An opened activity (or shared activity) shows its sport's one (`sportLoader()`, the
  sport asked first from `/api/activities/{id}/sport`): runs → run; treadmill, indoor and
  virtual runs → treadmill; rides → road bike; indoor, spin and virtual rides → trainer; walks
  (also speed, indoor and loaded walking, not wheelchair) → walk; kayak, canoe, paddling →
  kayak; hikes, mountaineering, climbing, stair and floor climbing → uphill hike; soccer →
  football; rowing (also indoor) → rowing machine. Any other sport and every other page: one
  picked at random per page (all its loaders the same). The road bike is drawn in `preview.js`
  (rider leaning to the bar, wheels turning, legs pedalling round the crank — knee from thigh and
  shin length, the far leg faint —, a slight bob; still with reduced motion except the legs), the
  others are `static/loader-<name>.svg`, put inline to take the accent colour and theme. At the
  end of lists that load more on scroll (activities, segments, efforts…) and, on the page
  background (no card) in the middle, in place of the page when a page or a tab takes over 0,4 s
  to load (only while the old page is still shown).
- **Durations**: no space between a number and its unit, two digits after the first unit —
  `1h 05min`, `45min 07s` (`dur()`).
- **Defaults vs user settings.** Two kinds, decided per setting with the owner:
  - *Fixed every visit* — reset whenever the tab is entered (`TAB` state in `preview.js`):
    first view of a tab (Activities → Tiles, Map → Heatmap), Summary off, filters Time: All /
    Type: All, activity route Colour: None and km markers on (1 km, 5 km for rides and
    activities ≥ 40 km), lap grouping 1 / 5, chart x axis Distance. Options panels open on
    their first section.
  - *Remembered user settings* — saved on the server per person (`ui_settings`, 'all' =
    shared by all pairs of people, §10a; `GET /api/ui-settings?person=`, `PUT
    /api/ui-settings/{key}?person=`), so they follow the person to every device: Map › Options
    (base map, tone, heatmap and tiles style), Gear › Options (retired devices, joined lines)
    and the devices and equipment marked retired.
  - When a new default comes up, ask the owner which kind it is.
- Turning Summary on scrolls the page to the top, where the summary appears.

### Languages
- One language for the whole install: Settings › General › Appearance › **Language** (setting
  `language`). Until someone chooses, each browser gets its own language (`Accept-Language`),
  English when there is none like it. English, Danish, Dutch, French, German, Italian, Polish,
  Portuguese (Brazil) and Spanish; all but English are AI translations, corrections welcome.
- **English is the text in the code**: `tt("{0} of {1}", a, b)`; a text that depends on a number
  `ttn(n, "{0} day", "{0} days", …)`; a word with two meanings `tt("Light##theme")` (`static/i18n.js`).
- `trailbook/lang/<code>.json`: `{"name": own name, "strings": {English: translation}}`. A key
  `one|other` has the forms of the language split by `|` (Polish: one, few, many). A text that is
  missing shows in English. `lang/errors.json`: the server's messages people can meet.
- **A new or changed text goes into every language file** (`tests/test_languages.py` checks: nothing
  missing, the same `{0}` and tags, plural forms). **A new language** is one new file, no code.
- Months, weekdays and countries come from the browser. Numbers look the same everywhere
  (`1 234,56`).
- English for now: the Manual, the written analyses (`summaries.js`), the log, technical errors,
  names of Home Assistant sensors and their attributes, Garmin's badge names, region names.

### Navigation
- The app opens on **Home** (`#/home`); the logo (icon or name) leads to it from every page.
- Main header: **Activities · Calendar · Map · Segments · Fitness · Statistics**, then on the right
  the **person picker** (the only coloured icon), the light/dark switch, a **question mark** for
  the Manual and a **gear** for
  Settings.
- **Phones** (screens up to 760 px; wider ones are unchanged): the top bar shows the app icon
  on the left, the page title centred (an activity's name cut short, its date small under
  it) and a hamburger on the right; the hamburger opens a menu with the tabs one under another
  and the person picker, theme switch, Manual and Settings under them (the picker's list opens
  inside the menu, under its button). The page header is one
  row: the view switch (Tiles / Charts / List, the Settings tabs…) as buttons, scrolling
  sideways when it does not fit, and an icon at the right that shows or hides the header's
  badges (filters, options); a page with neither has no header frame. Badge panels open across the whole screen
  under the top bar. A tap outside the open menu only closes it. Tables keep values and dates
  on one line and scroll sideways inside their card (Statistics › Records with the names column
  fixed), never the whole page. The activity tiles span the
  full width (the small cards in two equal columns).
- Person picker: one person, or two to compare (§10a): under the people one **Compare** entry
  per pair, after the two people's circles (their colours, icon or first letter) with a
  two-way arrow between them. There is no *Everyone*. The first person in the configured order
  is the default (never a pair). The choice is remembered per browser.
- With a pair selected only **Activities**, **Calendar**, **Map** and **Statistics** are in the navigation (Manual, Home Assistant and
  Settings stay); the other tabs lead back to Activities until they are built for two.
- Settings has tabs: **General** (appearance, road surface, storage), **Data** (data connection and its
  options, other sources), **People** (label, icon, colour, drag & drop order, watches,
  thresholds via the pencil), **Workouts** (the intervals.icu API key per person, §11b),
  **Imported** (status card + file table), **Backup**. Read-only lists are not shown (the activity type list was removed;
  types are changed per activity).
- Settings rules: different settings one below the other, the options of one setting side by
  side; selects and radio choices save on change (only free text such as the folder path has a
  *Save* button); a card that cannot be used yet is hidden, not shown with a warning; short
  notes go into the title (grey, in brackets) or into a numbered step, never as a loose line.
- Imported status card: one tile per automatic process side by side (*Garmin Connect: API*,
  *Garmin Connect: extra data*, *Watched folder* only when on; the API key and the folder share
  one schedule): a bar of the time passed towards the next run, *Next in … · every …*, *Last
  run*; the running or failed state and missing files below. No download or scan button (they
  are in Data sources), only *Import N queued files* when uploads wait.
- Imported file table: a **Source** column (filter and sort): *Garmin API* (activity files of the
  key, daily summaries, weigh-ins, sleep), *Garmin extended* (a row per day of what the Garmin
  Connect sign-in kept: sleep stages and breathing, stress, readiness, steps, and the fitness and
  gear snapshots and histories on their days, as icons), *Watched folder*, *Upload*.
- Imported file table: a file that is not an activity but gave data (sleep, HRV, monitoring, scale
  files: rows in `fit_wellness`, `daily_parts` or `body_parts`) has the status *health data*
  (`api.FILE_STATUS_SQL`; stored as `skipped`, §5); *skipped* are only files nothing was read from.
- Imported file table: one line per row. There is no File column (it repeated Source): the
  path of a file (and the ZIP member) is the tooltip of Source. Besides files it lists Garmin
  Connect's daily summaries, one row per day (`garmin_days`, Source *Garmin API*, Recorded =
  the day, Processed = when its data last changed; a day that comes back unchanged keeps its
  place): the
  content is *Daily summary* and an icon in the metric colour for each part the day holds
  (`garmin.day_contents`: steps, floors, resting heart rate, stress, Body Battery, respiration,
  Pulse Ox, intensity minutes, calories, hydration), the value on hover. Likewise a row per
  weigh-in from Garmin Connect (`garmin_weights`, no file of its own; Recorded = the time of
  the weigh-in, content *Weigh-in*, the weight and the body fat); scale files are listed as
  files. Likewise a row per day of sleep and night data (`garmin_sleep`, only days with
  more than the day's own summary; Recorded = the day, content *Sleep* and an icon for each
  part held, `garminsleep.day_contents`: sleep time, score, heart rate curve, HRV, Body
  Battery, Pulse Ox, Body Battery at wake-up). The status card counts the days asked while a
  run goes (*sleep of N days*). Sorting, filters and paging cover all of them together
  (`IMPORT_ITEMS_SQL`).

### Views
| View | Content |
|---|---|
| Home | No page header, tiles only (`home.js`); a tile's title opens its tab. On 20 columns: **Latest activities** (6, as on Activities › Tiles, smaller, one line of values; full width; with goals 4 of them, as wide as the calendar, and beside them **Goals**, see Goals below), **Calendar** (70 %; next week, this one and the two before, lower days with their charts and the week column, goals without any of it that week left out, the week numbers of wide screens inside the tile), beside it one under another (30 %) **Fitness and fatigue** (30 days, every day named or every second one, and so on, where they do not fit, no activity or health icons), **Intensity** (easy / moderate / hard of 7 days as a pyramid, the model's share dashed), **Polarization** (30 days; the index on a bar with its limit; the shares are Intensity's) and **Fatigue** (as in Next workout, with the usual load named and marked), both without the "Based on" line; then in one row **Sleep** (35 %; the last night, named "Night from … to …": score, time asleep, difference to the need, resting heart rate with its range of 30 days; on one clock the stages in four lanes and the stress in the colours of its zones), **HRV** (35 %; 30 days, 7-day average, status; a person without HRV gets **Sleep** of 30 days there instead: a bar a night, deep, light and REM on one another, so the bar is the time asleep; a night opens its page), **VO2 max** (15 %; running and cycling over 6 months on one chart) and **Garmin badges** (15 %; points, count, as many of the latest as fill the tile, at least 5), the last two never over 25 %. A tile without data is left out and the others close the gap (`homeArrange`). The order is fixed. Up to 1200 px two a row, phones one under another (the calendar: this week). Without activities, or with a pair of people, Activities opens instead. **Loading:** everything is asked for at once, for the person of the last visit, together with what every page needs (`askEarly` in `preview.js`, `askHome`; asked again when that person is gone), and each tile is drawn when its own answer comes. Until then an empty card keeps its place, as high as on the last visit (browser storage `home-tiles:<person>`: only which tiles and their heights, no data). |
| Activities | KPI row (count, distance, time, ascent, calories for the current filters); Tiles / Charts / List switch (Charts: a rounded card with four bars as its icon). Tile names stay on one line, a long one cut with "…". **Tiles**: the route on a static map, the stats under the title; the map's background is one image per theme (*Activity thumbnails* below). **Charts**: tiles about 17 % narrower (one more tile per row), the box 25 % lower (120 px), under it only the title and date with the distance and the time (timer) in two bold lines on the right (no labels); hovering the tile shows the averages in a lighter frame at the top centre, in one row with the training type (left) and the segment (right), cut with "…" when space is short (heart rate, pace on foot or speed, power on rides; no speed for team and racket sports); and in the box a **chart** (`tilechart.py`, no numbers, fills the box, the activity charts' colours; the training type sits in its top left corner on the frame of the map weather widget — translucent surface, blur, soft shadow — instead of in the line under the title). Heart rate blocks — side by side without gaps, width = time, height = average heart rate on a scale from the resting HR (watch, else the person's, else the default) to the maximum HR (Garmin's top zone limit), colour = its Garmin HR zone (green → red; grey below zone 1) under a light vertical gloss (lighter at the top) with a faint shadow along each block's left edge, so two blocks of one zone side by side read as two, a dashed line at the activity's average heart rate (no heart rate but power, e.g. a bike computer without an HR strap: the same blocks from power — height from 0 W to the top of Garmin's power zones, an open last zone ending 10 % above its start; colour = the power zone in the power zone colours, hysteresis 3 % of the top): **Intervals** — a block per section between the interval lines (the saved ones, else the detected); **Easy, Tempo, Race, team and racket sports** — a block per phase of the session: stretches of one zone (15 s means; the zone changes only when the heart rate is 3 bpm past its limit, so hovering at a limit stays one block; a stretch shorter than 1/12 of the activity, at least 1 min, merged into the neighbour closer in heart rate); **Long** — the same, less sensitive: at least 1/20. **Hills** — the altitude profile along the distance in the altitude green, the climbs between the profile's turning points darker. **Commute and sports without a training type** (motor sports, other, multisport…) — the route alone (no map) as a thick line in the HR zone colours (below zone 1 in the zone 1 colour; no heart rate: one plain zone 1 green) on a plain tinted background, in proportion; without a route the heart rate blocks, else speed, else the sport's icon large and faint. Without the data a kind needs: speed over time. The switch sits at the right of the page title, Tiles first; sortable columns (no filter row; filters are the badges). |
| Activity | Back button; header with type icon, name, start date (smaller, lighter), place (Garmin Connect's location name), country (of the route: `countries.py`, `activities.country`, set by the analysis; virtual = the app route's country; none without GPS or in a made-up world) (the training type is a tile, §7.6), Charts and Options badges (Options: X-axis, power averaging), an **Edit** badge (panel like Map › Options: name — empty = back to the Connect title or the type —, type, kind — Automatic (the detected one) or one of the seven, §7.6 —, FTP for this activity — activities with power, empty = automatic, the automatic value as placeholder, §7.2 —, delete) and, in **Options**, **Create segment** (activities with a route; opens the segment creator on this activity) and **Export** (a FIT and a GPX button), each a description and a button; **Go to** (sleep and travel day) holds plain buttons. FIT activity files carry no surface type, so the route has no surface colouring. Tiles at the top, each its own card, side by side (flex, wrapping on narrow screens, as low and as even as possible; columns have different widths — power widest, best efforts narrow): first column four small tiles one under another — **Distance** (on foot and in team and racket sports the **steps** under it: 2 × the session's cycles of the FIT file, `fit_metrics.steps`), **Time** (timer) with the **Elapsed time** under it, **Calories** (active / total; active = total − the resting share the watch writes) — each with a title like a chart title (same font, 18 px icon) and the value below; **Gear** (icon in the title; small pictures; from the FIT `device_info`: the watch or bike computer and the sensors — HR strap, power meter, radar, lights…; a drawing per kind, or the owner's own photo from `<data>/device-images/<product>.png|jpg|webp`, e.g. `edge_850.png`; unknown or older devices show a generic picture; no battery status); **Heart rate in zones** and under it, in the same column, **Surface** (its own tile: a stacked bar in the surface hatching and the share of paved / gravel / dirt / unknown); heart rate zones: (Garmin's time in HR zones from the FIT `time_in_zone` message — one bar per zone with its share; time and zone range on hover; a grey row for the time below zone 1; files without it — virtual rides: apps write none — get it counted from the HR and power streams at analysis time with the zone limits of the person's activity of the same sport nearest in time, `analysis.stream_zones`, stored in `activities.zones` marked `computed`, so Calendar and Activities › Charts get them too; a tooltip on the title says so); **Power curve** (rides only, i.e. a power meter, not running power): the power curve (a chart of the standard filling the tile: best average power 5 s … 5 h on a log axis — every duration labelled, a stop counts as 0 W —, this activity filled, the comparison dashed and lightly filled, crosshair with the values; hovering a point highlights that effort on the charts and the map); **Power in zones** a small tile of its own under the heart rate zones (with the Surface tile when that has no other place): the time in power zones as **one bar** (as high as the surface bar; each zone its share of the width in fixed colours — Z1 grey, Z2 blue, Z3 green, Z4 yellow, Z5 red, Z6 violet, Z7 black; the share in % over a zone and its name under it only for a zone of at least 15 % and where they fit with a little room, so a bar may show one or no label; hovering a zone: its range, share and time, and where it was on the charts and the map). **Power zone colours** are the same everywhere (this bar, the route coloured by power, the zone in the chart flag, the power blocks of Activities › Charts, the workout creator): Z1 grey, Z2 blue, Z3 green, Z4 yellow, Z5 red, Z6 violet, Z7 black; **Best efforts** (laurel icon; fastest time per distance — runs 400 m … marathon, rides 5, 10, 20, 30, 40, 50, 100 km and the best 20 min and 1 h power — in columns: distance, time, average speed (rides) or pace (runs) and the best of the comparison under a short header (ATH, YTD, 12 mo…), a laurel there when this activity is the best; hovering highlights the stretch on the charts and the map). Best efforts columns: Activity | YTD (best from 1 January to today; for an activity of an earlier year that year's number and its best of the whole year) | the comparison. Rides also show **Speed1m** (top speed over 1 min, §7.5). Row names: the distances, **Distance** (the longest), Speed1m, **Power20m**, Power1h. On an indoor ride (virtual, trainer) the tile is titled **Best efforts virtual** (its distances and top speed compare with indoor rides only). Indoor runs and walks (treadmill, indoor track) have no best efforts over a distance or a climb (a treadmill's distance is no road distance): no rows in the tile, nothing in Records; their heart rate stays. Options › **Compare with** (the last column): All time (default, ATH) | Last 12 months | Last 3 months | Last 30 days, saved per person (`ui_settings` key `activity-compare`); used by the power curve and the best efforts. Zone colours are fixed: HR zones green → red and power zones grey, blue, green, yellow, red, violet, black, the same scales as the route colouring. Titles of all tiles and of the Route card use the chart title font with an icon; the route map is 414 px high. Under the Route card (or the tiles without a route) a card with a text in columns (the middle one 1,2 × as wide, as it runs longest; one column on narrow screens), no title of its own: **The session** (why the training type and how near the next one was, a workout from a plan against its targets, the load and its effect against your usual, a ride's power and best stretch, the day's form (efficiency at a similar heart rate, with the watch's performance condition as the second witness), the same route before, cadence, the conditions when they matter, what the charts show; each stretch it names lights up on the charts and the map when pointed at; MANUAL › Chart summaries › The session). Its first column is **Before** (the hour, the day's stress and Body Battery, earlier sessions, the night before with a link ↗ to it in Sleep, the morning's HRV, resting heart rate and readiness, the days before, a recent illness or flight; what stood out first, the ordinary readings in one sentence, no forecast of the session; MANUAL › Chart summaries › Before). The third is **After** (new records, the rest of the day, the night after with a link ↗, the next two mornings and what was behind them, the watch's recovery time, the next session; with several sessions in a day this belongs to the one with the highest load and the others link to it; MANUAL › Chart summaries › After). Commutes and walks get two or three sentences. The **Effort** tile (second column) holds the activity's **Load** (tooltip: training load from the method, one hour at threshold = 100), Garmin's training load, the Body Battery change and the **Recovery** time the watch showed after the activity (earlier training included). Training effect and Garmin's load come from Garmin Connect; without it from the FIT file (`fitfile.garmin_metrics`: the session's training effect and `training_load_peak`, the recovery time from Garmin's undocumented message 140 field 9, minutes, and the VO2 max after the activity from its field 7, × 3,5 / 65536, shown in the Effect tile under the training effect), read once per activity in the background (`importer.backfill_metrics`, `activities.fit_metrics`); the Body Battery change and the training effect label only come from Garmin Connect. Options › **Route lines**: where the route runs twice (out and back) the lines are drawn side by side (default) or on top; saved per person (`ui_settings` key `activity-route-offset`). FIT activity files (Edge included) carry no road surface and no gear (bike, shoes: those live in Garmin Connect only); it comes from OpenStreetMap (`surface.py`): the route is cut into ~1 km boxes, the ways with a highway tag in them are fetched from an Overpass server (`overpass_url` setting; without it overpass.openstreetmap.fr (several times faster) and, when it does not answer, overpass-api.de and a third mirror (`surface.OVERPASS_MIRRORS`), the one that answered last first for an hour; when all refuse, a pause of 10 min, doubled in a row up to 1 h, starting over after an answer.de; only these boxes are sent), each track point (every 20 m) takes the surface of the nearest way within 25 m (surface tag; without it roads count as paved, tracks by their grade, paths unknown) and the result is cached in `activities.surface` as runs along the distance with shares. Runs shorter than 80 m join their neighbours (no flicker when a few points catch a road beside a gravel path; the stored runs stay point by point, the page gets them smoothed). Settings › General › Road surface: when an activity is opened or all activities in the background (default; newest first, in batches of 10 activities 20 s apart, then a 10 min pause; the end of an import starts a batch at once, so new activities get theirs right away; setting `surface_mode`). One request covers at most ~30 km of the route (30 boxes; longer routes in several, 2 s apart), so a long ride does not time out on the server. A server that refuses (HTTP 429 / 5xx, no answer) is left alone for 10 min, doubled with each further refusal up to 6 h (or as long as its Retry-After says), a success takes one step back (no reset); meanwhile an opened activity does not ask either. An activity that failed waits 1 h, then 4 h, then a day before its next try (the others go on meanwhile) and is then asked in half-size requests. Shown for every activity with a route outdoors; never for virtual rides and runs (no tile, no strip on the chart, no map layer, not computed in the background). Hovering a surface kind in its tile highlights all its stretches on the charts and the map. With at most one device the Surface tile shares the Devices column and heart rate zones take a full column; without a device tile the Surface tile goes under the heart rate zones (no column of its own taking room from the power curve). Best efforts rows: the distances, then Distance, Ascent, Steepest, Speed1m, Hour (Cooper on runs), Power20m, Power1h. When there is no power tile, a **Heart rate curve** tile (same chart as the power curve: best average HR for 10 s … 1 h, this activity and the comparison) takes its place. Tiles without a value are hidden, and values that belong to a chart (HR, pace, power, cadence, ascent…) live only next to it, even when it is hidden. Route card: Data badge (single colour, speed, heart rate, power / cadence / altitude when recorded, surface — one colour per kind with a legend of the kinds, intervals — interval workouts only: the sections between the chart lines, work orange and recovery grey (work = faster than halfway between the slowest and the fastest section), following the lines as they are moved; 5–95 % range, legend with the scale on the map; HR green → red, power → violet, altitude green → brown like a relief map) and Markers badge (numbered dot in the accent colour: None or every 1, 5, 10 or 25 km — rides from 5 km, only steps giving at least two markers; default every 25 km from 125 km, every 10 km from 50 km, else every 5 km for rides and activities ≥ 40 km and every 1 km for the rest); a distance scale is always on the map; a reset view button (refresh pictogram, in a block like Fullscreen, under it) appears only after the map was moved, zoomed or rotated. Charts right below the map (docs/CHARTS.md), laps (Group badge: every 1, 2, 5 or 10 km — default 1 km, 5 km for rides and activities ≥ 40 km — built from the device auto-laps when they are 1 km long, else cut from the streams; device laps of another kind — manual laps, workout steps — as the extra choice Device laps; rides show speed, runs pace), best efforts. Indoor and virtual activities show no weather on the map; virtual rides and runs show a small **Virtual** frame in its place (top left, the weather frame's style, smaller). **New tiles** (last card, above Source files; only when the route visited a tile no earlier activity of the person had, virtual included): a map with the route line and those tiles, a **Size** badge (only the sizes with new tiles, the largest first and default) and the count top right in the Virtual frame's style ("9 new squares"); computed in the browser from the earlier routes near the activity (`/api/activities/{id}/earlier-tracks`). Gear from a training app's file lists its sensors too (they carry no source type there). |
| Calendar | Weeks down the page, newest on top (always one whole week ahead, one after the last planned workout; §11b); older weeks load while scrolling down, after **Go to** (date panel like Time: slider, editable date, Today, years) newer ones also while scrolling up. Day: number, then steps, floors (else ascent) and average stress of the whole day (Garmin daily summary, else the watch's monitoring files); today (not over yet: no values) and the days after it show the day length (8:37) and the forecast on the same line (latitude and place of the latest activity's start; narrower days drop the rain, the wind unit, then the wind). The day's values and the forecast each stay on one line: narrower days switch to short forms (12k steps, 8:47), the narrowest show coloured numbers without icons. Activity: header (type icon, distance or time, training type) over the small chart of Activities › Charts. Hovering the activity shows over the chart, in the middle, its values on a soft pill (the style of the values over the activity charts): time or distance (the one the header does not show), pace or power / speed, load — one line; a narrow day drops the load. A day is at least as high as one with two activities. Today: accent tint (8 %) and an accent frame; Saturday and Sunday: one lighter accent tint (4 %). The week on the right is plain text in a narrower column (no rule, no tile, no column label): distance (big), time and load, the activity count with a dot per day (filled = active), time per sport with a bar of its target (8 px high, all of one width over the calendar; the value column only as wide as the longest time), and the week's steps, floors and average stress; on screens wide enough (as the back button of an activity) the ISO week number and year as plain text in the left margin, moving with the week and hidden under the header and at the bottom edge. **Summary** (off on each visit) shows the month of the first week row under the header (its Thursday; the weeks ahead count as the current month, so on 30 November it is still November): month name and year first, then activities, distance, time, elevation, load, steps, floors, stress. **Plan workouts** (one person only, off on each visit) shows the tray of workout templates under the header (§11b). **Next workout** (one person only, between Plan workouts and Summary, off on each visit) shows a panel like the workouts tray — the title *Next workout* with the **Model** badge on its right, the strip under it: the last 7 days and the workouts planned for the next 3 days (title *Last 7 days + next 3 planned*) split into Easy / Moderate / Hard by the thresholds — under LT1 (89 % of LTHR, Garmin records none) / up to LTHR / over it, from the heart rate stream; Garmin's zones 1–2 / 3–4 / 5 as the backup — (a bar each: done solid, planned hatched, the model's share as a mark), a segment *Polarization · last 4 weeks* (Treff et al. 2019: the polarization index of the sessions done in 28 days, "Polarized" over 2, the easy / moderate / hard shares under it; MANUAL › Next workout), the fatigue, the form now (value and what its zone means, e.g. "Neutral: neither fresh nor tired"; the tooltip says planned workouts do not count) and under it *Estimated after plan* (the form the day after the last planned workout, from their estimated loads), and the suggested next session under *Next training · today | tomorrow* (today, or tomorrow when something is done today: rest, easy, long, tempo or intervals, its sport and length, with the reasons) and notes on which planned workout pulls the week away from the model; the **Model** badge (Polarized default | Pyramidal | Threshold, saved per person, `ui_settings` key `training-model`); `GET /api/suggest`, `suggest.py`, Manual › Next workout. Opening Summary, Next workout or Plan workouts scrolls the page to the top. The switch on the right: **Weeks** (this view) · Year. On phones (≤ 760 px) one day a row — weekday and date, the day's values, then the activities as one-line cards (no charts) — and each week starts with its number and its sums. Wider than a phone the Summary stays under the page header with the weekday names under it (other months can be read while scrolling); Next workout and Workouts scroll away; on phones all of them scroll away and the weekday names are not shown; planned workouts sit in the days like activities. Year view: 12 small month grids coloured by time; a month opens the weeks at its end. With Everyone: a person dot on each activity, no daily values. |
| Heatmap | All routes as low-opacity lines; explorer tiles, max square, cluster. |
| Fitness | Header: Time filter (opens on the last 6 months, fixed for everyone; All time is kept as `last=all`, Clear filter goes back to 6 months), Options (activity icons under the fitness chart, fitness filled / line, fatigue, form zones; saved per person) and an **Analysis** toggle (the texts under the charts; on every time the tab is entered, off until it is left); after Time a **Charts** badge ("8 of 9", as on the activity page) with a checkbox per chart there is data for, each shows or hides its chart: all on by default, a chart switched off is kept per person on the server (`ui_settings` key `fitness-charts`), a chart added later starts on. **Monotony and strain** after Form (Foster 1998; MANUAL › Monotony and strain): over the last 7 days of each day, monotony = the mean daily load ÷ its standard deviation (rest days 0; the line in the colour of its zone, bands under 1,5 / 1,5–2 / over 2), strain = the 7-day load × monotony (a grey line on the right axis; pills Strain and Max strain). A ⚠ icon after the title only when thresholds can distort the load (§7.2). No summary strip (the pills give the values at the end of the period); charts per docs/CHARTS.md (Fitness page): fitness and fatigue lines, and form (fresher = higher), zone bands and the line coloured by its zone; no ramp rate chart (fitness change in 7 days; above 8 too fast), as it is the slope of the fitness line: the text under the chart names a week over 8. Under Fitness and fatigue, Form, Monotony and strain and Durability a short text says what the chart shows in the days in view (Time filter and zoom; hidden by Analysis; not a link; hovering a date draws the cursor line on that day, hovering a stretch shades it, on every chart; MANUAL.md › Chart summaries). How it is computed lives in Manual › Fitness (no explanation card on the page). **VO2 max** under Form (the same height, linked to the others): the watch's estimate after each run and ride from the FIT file (`fit_metrics`), running and cycling as two lines, each day the latest estimate of its sport (`/api/fitness` `vo2_run`, `vo2_ride`); pills: the latest value and the highest of the period per sport. **Cycling FTP** (Garmin Connect, the optional sign-in) has a **Unit** badge on the right of its title (like Group on Laps): W/kg (every visit, kept while on the tab) or W; W/kg = the FTP ÷ the weight of the day (the latest weigh-in up to it, as Wellbeing › Body, else the weight set in Settings or read from the watch); W/kg greyed out ("Needs your weight") without any. |
| Wellbeing | One person. Header: the title, then **Time** (on every visit: the last 3 months on Stress & recovery, else 1 year, the last 12 months; a period chosen goes along when the tab changes; the time filter also offers "2 years" everywhere), on Movement **X-axis** (Mixed, the default: by day, the columns by week | Weeks | Months; kept while on the page) and **Options** with the goals, saved per person (`ui_settings` key `wellbeing-goals`): steps a day (10 000), floors a day (empty: no goal), intensity minutes a week (150); top right the tabs **Movement**, **Stress & recovery**, **Body**. **Sleep** is a tab of its own (below). **Stress & recovery** (`/api/wellbeing/recovery`, `recovery.py`: the Garmin Connect daily summaries and the stored curves, §3a; Manual › Stress & recovery; charts: CHARTS.md › Wellbeing › Stress & recovery): five linked charts in the frame of Sleep overview (one left and right edge, the pills in one side column) — **HRV** (a dot per night in the colour of its state against Garmin's baseline, the baseline as a band, Garmin's 7-day average as a line), **Resting heart rate** (dots and a trend), **Body Battery** (a column per day from its lowest to its highest level; charged and drained in the tooltip), **Body Battery by hour** or **Heart rate by hour** (*Show*, kept while on the page; a row per column, a cell per hour; the sleep and the activities drawn on the rows as two lanes of thin bars; a click on a cell under one opens it) and **Stress** (the time in rest and in low, medium and high stress, stacked); under HRV a text in three columns — Now (or This period), What was behind it, What to take from it: the period's dips each with its likely cause, then the person's own patterns, learnt from up to two years of nights, those that explain the period first (Manual › Chart summaries) — with **Analysis** in the header to hide it, as on Fitness. Columns: a day up to 60 days, then weeks up to 52 of them (371 days), then months, always the average of their days; no Options. *Additional series* on HRV and resting heart rate: the training load a day on its own axis on the right (kept while on the page, off by default). Pointing at a column or row marks the same days on every chart; a click on a column opens its night (several: a list); the pills mark a night, a day, an hour or one part (a click keeps it), e.g. Out of balance, Most stressful day, Biggest drain. Not shown: training readiness and recovery time (not imported), stress and steps by hour (not in the Garmin Connect API). **Sleep** (its own tab after Fitness, `#/sleep` and `#/sleep/list`, one person; header: Time — on every visit the last month on Overview, All time on List, a chosen period goes along when the tab changes — and the tabs **Overview** | **List**; the old `#/wellbeing/sleep*` addresses redirect; `/api/wellbeing/sleep`, `nights.py`: the nights Garmin Connect gave, §3a; a night belongs to the day of waking up, clock times are the watch's local time; Manual › Sleep; charts: CHARTS.md › Wellbeing › Sleep). **Overview**: three linked charts, one under another with one left and right edge — **Sleep score** (one row of circles with the score, the more golden the higher; pointing at a circle unrolls the seven parts of the score out of it as lines of four heights; on a touch screen the first tap does, the second opens), **Sleep stages** (deep, light, REM and awake stacked, the sleep need dashed) and **Bedtime and wake-up** (a thin line per night, a smooth trend of both). When the nights do not fit, the first two show a week per column, and when the weeks do not fit either, a month (averages; the title says so); the third always shows every night. Pointing at a column or night marks the same nights on all three; pills on the right show their night, part or line while pointed at (a click keeps it). A click on a night opens its page, on an averaged column a small list of its nights. **List**: a table of the nights of the period, in the order of the Activities list: date (`2026-11-25`), score (the golden circle, centred), sleep time, sleep need, bedtime, wake-up, deep, light, REM, awake, average heart rate, stress; every column sorts (date, newest first, by default; kept in the address); the date and the score open the night. **Night page** (`#/sleep/night/<day>`, `/api/wellbeing/sleep/<day>`): back button (to where it was opened from; a direct link: Sleep list), date and times, **Next** / **Previous** night (also the arrow keys); cards — **Sleep score** (as in the overview with its lines out; the night before and after faint beside it, named *night before* / *night after*), **Sleep time** (large; beside it faint the share of the nights around that it was longer and shorter than; those nights as ticks on one scale, this night a tall mark in the colour of sleep length; how many before and after), **Sleep need** (one bar for need and sleep: the shortfall dashed, what came on top light; level with the Sleep time bar), **Bedtime and wake-up** (every night around as a dot, filled before and hollow after, when asleep across and when awake up, this night marked, the middle half shaded, faint words in the corners; fills the card); **Sleep stages** (a column per stage: time, share of the night against Garmin's ideal range, awakenings), **Stress** (a half circle of the four levels with Garmin's ideal range, the nights before and after as columns), **Respiration** (with the breathing disruptions), **Pulse Ox** and, with the Garmin Connect sign-in, **Skin temperature** and **Restlessness**. A value with a curve over the night has its card beside that chart instead of on top; a card without data is left out and the grid refills with no gap and no card stretched (CHARTS.md › Night card grid). The score, time, need, bedtime and stress show up to 30 nights before and 30 after. A **range card** (Respiration, Pulse Ox, Heart rate) shows up to 30 nights beside this one (15 before and 15 after, else more of one side): each a thin line from its lowest to its highest value with a dot at the average, this night bold with both numbers; the chart fills the card. **Linking, both ways**: a part of the score (a line, a stage, the Sleep time or Stress card) lights up everywhere it shows; a night pointed at in any card (score, tick, dot, column, line) is marked in all of them. Under them the rows, each a narrow card and its chart over the night, the charts on one time scale and linked: the sleep stages (sign-in; chart only), **Heart rate** (a range card; pills Max, Avg, Min, Resting), **HRV** (the card against the balanced range, in the chart's colours; columns of every reading, red below the range), **Stress**, **Respiration** and **Pulse Ox** (all three sign-in) and **Body Battery** (a large battery: left at bedtime, charged, at wake-up, each shown on the chart while pointed at; the curve, from the first to the last minute of the night). The pills of the values a curve passes through stand in the order of the y axis, the highest on top; shares (Below range, Charged) under them. A night whose curves Garmin no longer gives shows the cards and says so. **Movement** (`/api/wellbeing/movement`, daily data: steps and floors from monitoring files or Garmin Connect, intensity minutes and active calories from Garmin Connect): **Steps a day** and **Floors a day** — each Dots or Columns, a switch with two icons in the chart's header (steps: Dots, floors: Columns by default; kept while on the page). **Dots**: Mixed a row per month (newest on top, from the first month with data), the days across; Weeks / Months a row per year, its weeks or months across (the average day); size and colour against the goal (full colour at it, turning red from 1,5 to 2,5 × the goal, fading and shrinking towards none; without a goal up to the busiest tenth); each row's average right of the plot (hovering it marks the row); stats Avg, Goal met, Best, Streak, Best day, Worst day (the weekdays with the highest and lowest average; also on floors and active calories; hovering marks those days, by week or month each point shows that weekday alone). **Columns**: steps by day in Mixed, the years compared (a line per year over W1 … W53 or Jan … Dec) when Weeks / Months span several years, else by week or month. Then columns per week or month: **Intensity minutes a week** (vigorous count twice; the activities as icons under the x axis, as on Fitness) and **Active calories a day**. All charts are linked: a day, week or month hovered shows its week or month on every other chart; one left and right edge for all. A set goal is always a faint dashed line on the columns and lines. Intensity icons that would touch shrink, then become dots that open the list on hover. Goal met marks every period at the goal; a click on a stat keeps its marking. **Body** (`/api/wellbeing/body`; X-axis: Measurements, the default: every weigh-in | Weeks | Months: their averages; Options: weight goal kg and body fat goal %, none by default): on top, about a sixth of the width, the **silhouette** of the last full body composition (female or male by the person's Sex in Settings › People, male when not set; a smooth outline with a soft light, no table): fat, muscle and bone fill it from the feet up in their share of the weight, the rest stays empty; the fat goal dashed. Beside it **Weight**: a dot per weigh-in, its trend (a locally fitted line, smoother the longer the period), the goal dashed grey, value pills on the right; **Additional series** (a badge in the chart's header: None | Training load) adds a series on its own y axis on the right — training load: the 30-day moving average of the daily load, then a point every day. Two columns, so both charts have one width: the silhouette over two tiles in the style of the activity's tiles — **BMI** (the last weigh-in's, max and min of the period) and **Fitness age** (Garmin's, with the person's age and the achievable one on a small scale) or, without it, **VO2 max** (running and cycling side by side, max and min of the period) — beside the weight over **Composition**: fat, muscle and bone as a share of the weight, stacked (fat at the bottom), the y range from the data (not 0–100); pills in the order of the layers; a click on one leaves that layer alone as a line with its own y range (again: all); the fat goal dashed; linked with the weight chart; the same x axis as it (range, ticks, zoom), also when fewer weigh-ins have a composition. |
| Gear | Its own tab (not with a pair or Everyone). In the Home Assistant app a switch **Electronics** · **Equipment**, the one used last opens (`ui_settings` key `gear-tab`); elsewhere Electronics only, with no switch (`#/stats?tab=gear` leads here). **Electronics** (header: **Time**, **on every visit the last 6 calendar years, as Statistics** (all time with fewer years of data; All time is kept as `last=all`; Equipment the same), and **Options** › Retired devices: Shown (default) | Hidden — hidden ones leave the chart and the table as well —, **remembered per person** (`ui_settings` key `gear-view`), and **One line in the chart**: pick devices and **Join** — they share one row of In use under the first one's picture (×n), one bar per unbroken stretch, each device in its colour, the height shared where they overlap; **Separate** undoes it (`ui_settings` key `gear-groups`); `GET /stats/gear`, `gear.py`, Manual › Gear; excluded activities left out): the devices that recorded the activities — watch, bike computer, app, sensors —, told apart by their serial numbers (two of one model are two devices; their names carry the end of the serial number), and the **scale**. Only devices with a serial number: entries without one, and a watch sending its heart rate, are counted for the device they belong to; unknown sensors and devices with fewer than 5 uses none in the last 61 days are not shown on this tab; the activity page's Gear tile lists whatever the file names (Manual › Gear). The scale has no card and no activities, time or distance: its row names the number of weigh-ins (in the Time filter) and its bars are the days weighed. Each device keeps one colour, given by the order of first use. Pictures: the drawing per kind (or the owner's own file), as on the activity page. On top **one row of square cards**, as many as fit, retired devices left out: the picture inside a **ring** — only its filled part, no track or border —, the time under it and the name; the most time on the left with a full ring, the others filled in proportion to it. Time, not distance: every device and sport has it (strength, indoor and apps have no comparable distance). In a card's top right corner the **battery** as of the last activity that tells (whatever the Time filter): an icon with the percentage under it where the files give one (watch, bike computer), else the icon filled by the status (new, good, ok, low, critical) with no number; low in the warning colour, critical in the danger colour; the date on hover. **In use**: the devices' pictures on the y axis, the days of the Time filter on the x axis (All time: from the first day a shown device was used to today), a thick bar over each stretch of use, a break of 30 days or more left empty, the first used on top (docs/CHARTS.md). **Devices**: a table, the last used first — device (picture, name, maker and kind), serial number, activities, distance, time, elevation gain, activity type icons (the most frequent first, the count on hover), first and last used (a click opens that activity) and a **Retired** badge, a toggle remembered per person (`ui_settings` key `gear-retired`): a retired device stays in the table and in the chart, strongly faded and moved below the others in both (each group keeps its order; the toggle stays clear), and has no card; under the table the number of activities without device information, if any. Hovering a device — its card, its row in the chart or in the table — lights it in all three (accent tint). A click on a card or a device's name opens **Activities** filtered to it (and to the Time filter): `?device=<key>`, shown as a *Device: <name> ×* badge that takes it off; kept with the other list filters, also by Next / Previous on an activity. **Equipment** (§12d; Home Assistant app only): the look of Electronics. Cards: the distance now (the sensor's state), the ring against the one with the most, the number of activities when the sensor tells it; **In use** from the first day Home Assistant has statistics of to today; a table, the most distance first: distance, limit (% used), activities, paired activities, time, activity types, first and last used. **Options**: Retired (Shown | Hidden; retired = retired in Garmin Connect, faded, no card), each equipment's name, **Remove** and **Type** (a badge opening Auto | Shoes | Bike | E-bike | Trainer | Equipment; Auto, the default, names the type found), and the gear sensors to add (tick and **Add**). A click on a card or a name opens **Activities** with its paired activities (`?equipment=<entity>`). |
| Statistics | Header: **Time** and **Type** (as on Activities) and **X-axis**; on the right the switch **Compare years** · **Timeline** · **Records**. Compare years and Timeline open on the last 6 calendar years when there are more years of data (else all time; All time is kept as `last=all`, Clear filter keeps all time) and share Time, Type and X-axis while on the tab (an X-axis the other view lacks falls back to its default); Records opens on all time. Year column charts with narrow columns label every k-th year (the newest always) and show the totals only when they fit (else on the hovered or clicked year). X-axis: Compare years **Mixed** (default: each per-period chart by month, each running total by week) | Weeks | Months; Timeline Weeks (default) | Months | Years (the style of Activities › Tiles / Charts / List; the filters stay when switching). *Compare years*: each year one series over its weeks (the server's `%W` weeks, week 0 counted in week 1) or months; on top **Distance / Activities / Elevation gain per year** (three column charts, a third of the width each, each year split into running, cycling and other; hovering a year marks it on all three and on the charts below, a click keeps it marked until clicked again or a reload; `stats/totals?parts=1`); then one pair, each chart the full width, one under the other — the metric per period, cumulative and per period — a dot per value, the metric picked in the **Data** badge at the right of the first chart's head: Distance (on entering the tab, kept while on it, `TAB.statMetric`) | Activities | Elevation gain | Time | **Steps** (daily data, `stats/totals?steps=1`) | **Garmin points** (badges, `stats/totals?badges=1`; only with data); the titles and icons follow it; a year covers only the filtered days (the current year ends today; its running total goes on dashed and level to the end of the year); every chart of the page has the same left and right edge (docs/CHARTS.md). *Timeline* (`GET /stats/activities`: one short row per activity, everything worked out in the browser; Manual › Statistics): a summary strip always on top (Activities, Distance, Avg distance, Avg speed with pace, Around the world ×, To the Moon ×, Steps of the period from the daily data); then half-width cards two per row — **Time of day** | **Day of the week** (chart kind as two icons in each card's head — Columns (default, one colour) | Pie —, each card its own choice; framed plot, axis titles, dashed grid, small points; an activity counts in every hour it spans, so the hours add up to more than the activities; tooltips: count, avg distance, avg elevation, avg pace on foot else avg speed), **Activity types** | **Countries** (two icons in each card's head, each card its own choice: Pie (default: a ring in the middle of the card, the biggest slice centred on the right, a label with the share and the count — "Poland 54% (181)" — beside each slice of at least 1 % on a leader line (smaller ones: tooltip only), the card higher with many slices; in the middle of Countries the number of countries, of Activity types the number of types; nothing in the middle of the time of day and day of the week rings) | Columns; every activity type and country its own slice (no Other); Countries has a *Virtual* badge: Included — virtual routes count in their route's country — | Excluded — they are not counted, the shares are of the other activities —; Indoor = no route and indoor, No route = no route outdoors), then three cards in a row: **Distance breakdown** (Running and Cycling each a table of its own, its icon and name in the first column head, both with the same column widths; runs: under 5 km, 5–10, 10 km–half, half–marathon, marathon +; rides: under 25 km, 25–50, 50–100, 100–200, 200 +) | **Weather breakdown** (kinds from the weather code, each with its sky icon as on the route map; the most common first, Unknown last) | **Temperature breakdown** (bands; the temperature of the activity's weather — Open-Meteo, the hour and the area —, not the watch's sensor); weather and temperature for outdoor activities only (a route, not marked indoor, not virtual), Unknown = weather not fetched yet; tables: activities, distance, share. Then **Garmin points, cumulative** (`GET /stats/badges`, only with data; the Type filter does not apply): one filled line as the cumulative tiles chart, the same size, x axis and left and right edge, in raspberry (`--m-badge`), points from before the Time filter count from its start; two icons in its head: Points (default, on every visit; not a saved setting) | Badges, kept while on the tab (`TAB.tlBadges`). At the bottom **Explorer tiles**: size icons (Squares | Explorer tiles) in the head of the summary card and of both charts, one choice for all three, for its summary strip (Tiles, Max square, Max cluster, Cluster tiles, Cluster span, Connected tiles, Longest column, Longest row, Most visited, One activity — the tiles of the routes in the period) and its two charts on the date axis (X-axis Weeks | Months | Years): tiles visited by the end of each period, cumulative as a filled line (tiles from before the Time filter count from its start), and new tiles per period as columns (pills: Most and the average per period). The choices are kept while on the tab. All Statistics charts (docs/CHARTS.md › Statistics): a pill per series at its last value with the label and the value inside (the charts per week or month of Compare years: the year's average week or month at its height, under a small "Avg per month", and hovering the pill marks the whole line); a click on a pill hides / shows that series on every chart of the page (the pill stays, grey); hovering a dot shows its value and lights the same series' dot on the other charts. *Records* (header: Time only; `GET /stats/records`): tiles in the style of the activity's top tiles, in one grid — a table tile (one width for all, as wide as its content needs on one line — each result column as wide as its widest cell in any table, `fitRecordTables`; the curves beside give way) beside its curve tile, each pair one height: **Running best efforts** | Running speed curve; **Cycling power best efforts** | Power curve; **Cycling best efforts** (outdoor) | Cycling speed curve; then, without a curve, **Cycling virtual best efforts** (indoor rides, records of their own), **Walking & hiking best efforts** (walks and hikes together, no speeds: Max distance, Most steps — from the cadence —, Max elevation gain, Biggest climb, Steepest 1 km), **Segment best efforts** (one row per segment the person has an effort on, the name links to the segment; the time and pace or speed by the activity's group) — these three side by side, as wide as the other tables, as many as fit and wrapping, so a sport without results leaves no empty place. A table tile's title: the sport icon and name, then the laurel and BEST EFFORTS in capitals. Tables in the rows of the activity's Best efforts tile, with fixed columns (the same in every tile, so the solid vertical dividers run at the same places through every row and tile) and full names (Max distance, Top speed 1 min): with a Time filter the best in that time and the best of all time (when the best in that time is the all-time best itself, its cell shows the laurel, centred, instead of the same value twice), without one the 3 best of all time (Best, 2nd, 3rd); each cell the result, its pace or speed (the time for the longest) and the date (both in the small muted font), the activity on hover, a click opens it. Running: 400 m … marathon, Max distance, Cooper 12 min, Max elevation gain, Biggest climb, Steepest 1 km. Cycling: 5 … 100 km, Max distance, Max in 1 h, Top speed 1 min, Max elevation gain, Biggest climb, Steepest 1 km. A value without a speed (power, top speed, elevation, grade) sits in the middle of its value and speed columns. Power: 5 s … 2 h (the curve every duration, all rides). Curves: the activity's duration curve with a dot per value, the main series the best in the Time filter (or of all time), the all-time best dashed; the series pills of the chart standard on the right (label and value inside, at the height of the last value, in a column of one width so the curves end evenly); hovering shows the values, a click on a point opens its activity. Under the running speed curve **Max critical speed** and **D′**, under the power curve **Max critical power** and **W′** ("Max critical speed 4:14 /km · D′ 115 m": the peak of the period, not today's value, a "Based on …" caption under it to Manual › Fitness › Critical speed and power), each also a dashed line on its curve with a pill; from the best efforts the curve shows (the Time filter's period), `–` with too few (MANUAL › Critical speed and power). Heart rate and segments have no records here. |
| Manual (?) | A knowledge base of how Trailbook computes things and how to read them, tabs like Settings: **Training types** (what a training type is, the types with what they do and the recovery, sports and their settings, the detection rules, intervals in detail, relative to you, changing the type, terms) and **Training effect** (what it is, Garmin's aerobic / anaerobic scale, primary benefit with the codes, how to read it, how it relates to the training type, where it is shown). **Weather help** (what the meter shows, which activities, how it is counted with the levels, weights per sport, examples, limits; the weights come from `HELP_PROFILES`, the values the meter uses). **Fitness** (what the charts show, load per activity by method, the fitness model, form and ramp zones, thresholds and the ⚠, terms; constants from `/api/types` › `fitness_rules`, zones from the charts' own tables). **Next workout** (what the Calendar panel shows, the easy / moderate / hard split, models, the rules for the next session, sport and length, form and plan notes; constants from `/api/types` › `next_rules`). Every table is fitted to its content: when every cell fits on one line, the columns keep their natural width and only the last column takes the rest (measured in `fitManualTables`, again on resize); otherwise short columns stay on one line and the text columns share the rest and wrap; row lines run across the card; rules and terms are tables too. A section's text and tables sit 16 px in from its title (the first column without cell padding, so text and tables line up); tiles inside a section are not indented. Built only from the app's existing pieces (grey tiles, ranked rows and panel titles, plain data tables), no colours of its own; the first card holds the contents as tiles that jump to the sections. All of Trailbook's own numbers come from the server (`/api/types`), the same values the code uses; new topics get a tab of their own. |
| Settings | Tabs: General (Support Trailbook on top, appearance, **Activity thumbnails**, road surface, **Temperature and air sensors** (§12f, Home Assistant app only), **Storage**: a table of the files kept — database, uploaded and downloaded files, watched folder, exports, map tile cache, activity thumbnails, other —, each with the number of files, their size and the folder, then the total; under it the **records in the database**, a **Source** column (activity files, watch files, Garmin API, Garmin sign-in, Home Assistant, computed or entered in Trailbook) and a column per person, rows grouped (activities, sleep and night, daily, body, other), each row one plain count (Garmin's gear is unpacked to be counted; `storage.RECORDS`, a new kind of data gets a line there), empty rows left out; **Activities** also by origin (Garmin API, Strava export, watched folder, upload), read off the path of the first file each came from, no schema change; counted when the page asks, `GET /api/storage`, `storage.py`), **Data** (data connection, Garmin Connect / upload / watched folder cards, automatic download or scan, other sources), People, Workouts, Imported, Backup, **Log** (last: the app log, newest first — time, level, area, message; info green, warnings yellow, errors red, a traceback folded under its first line; Show: All / Warnings and errors / Errors, fixed on every visit; refreshed every 10 s while open). The log (`applog.py`): every process (server and import / export jobs) logs the same lines to stdout — the add-on's log in Home Assistant — and to `<data>/trailbook.log` (1 MB, two older files), `GET /api/log?limit`. Line: `2026-11-20T08:15:02Z WARNING garmin: …` (UTC). Trailbook's own loggers from INFO, libraries (uvicorn…) warnings and errors. Logged: import runs (start, summary, failure with traceback), every file that failed to import, Garmin (refused key, failed sync, activities not downloaded, daily summaries or details not available, the run's summary), intervals.icu sends that failed, road surface and weather servers not available, the background fetching of road surface and of weather and air quality (start, every 30 min how much is left, end), Home Assistant calls that failed, export / restore failures, unexpected errors of the background loops and of API requests. |
| Settings › Backup | Export (with / without FIT files, optionally with the API keys), list of exports (download, restore, delete), restore from an uploaded export (one file picker, no folder choice: every file goes into the archive); progress while a job runs, page reloads after a restore. |

### Page structure
Every tab has the same header: the **title**, then **badges** in one row (order: Filter,
Options, Summary; the per-tab badge is called *Options* to keep it apart from the app
Settings behind the gear) (rectangular, slightly
rounded, clearly interactive). A badge either toggles something (e.g. KPIs) or opens a panel
with settings; panels stay open while settings change. A main switch (e.g. Heatmap | Explorer
tiles) is slightly larger than the other badges. Tab-specific tools (e.g. list/tile view) sit
at the right end of the row.

The header row is a **frame** (translucent surface, thin border, soft shadow) in exactly the
same place on every tab, the map included. It stays below the top bar while the page scrolls;
content scrolling up to it fades out over a short strip (~18 px) just below the frame. On the
map the same frame floats over the map without the fade.

### Style rules
- Light theme by default, dark theme via a toggle (remembered per browser).
- Accent colour: sky by default; Settings › General offers sky, teal, indigo, violet, rose,
  amber, green, graphite (saved per browser, applied before first paint). Logo icon before
  “Trailbook” uses the accent.
- **Filters are the same on every tab** that has them (Activities, Map, Segments and a
  segment, Statistics › Totals and Records, Compare): first **Time**, then **Type**, then the
  tab's own badges (Options, Summary, …). Activities also has **Training type** after Type
  (URL `workouts`: comma list of training type keys, `none` = not set; counts under the other
  filters). Each opens its own panel; nothing changes until
  **Apply**, and **Clear filter** (next to Apply, only while that filter is set) removes just
  that filter (Clear filter and Apply side by side on the right, the same outlined button like
  the badges). URL parameters `from` / `to` (local days, inclusive; left out at the ends of
  the data), `last` (`1m`, `3m`, `6m`, `ytd`, `1y`: a period up to today), `years` (comma
  list, gaps allowed) and `types` (comma list of type keys; `g:<group>` = a whole group),
  handled by one function on the server (`activity_filters`) for every endpoint.
  - *Time*: a range slider with a dot at each end, from the first activity (`GET
    /api/time-range?person=`) to today; under the dots the two dates in small muted numbers
    (no dash between them) — a click on the year, month or day makes that number editable in
    place, without a box (digits only, Enter keeps it, Escape cancels, the day is clipped to
    the month). Under that two rows of chips:
    1. *All time · 1 month · 3 months · 6 months · YTD · 1 year* — one choice. A period up to
       today, kept relative in the URL (`last=3m`), so a saved link or the kept filter stays
       "the last 3 months". Months are calendar months back from today (the day clipped to
       the month), YTD from 1 January, 1 year = 12 months.
    2. One chip per year — several can be on, also with a gap (2023 and 2025).
    Choosing one kind clears the others: a period clears the years, a year clears the period,
    moving the slider or typing a date is a range of your own and clears both. The slider
    shows the choice; years with a gap cannot be one range, so the slider shows their span
    dashed and "*n* years selected". The badge shows *All time*, *Last 3 months*, *Year to
    date*, *Last 12 months*, a year, `2023–2025` (side by side), `2023, 2025`, *n years* (more
    than three with gaps), or `from – to`. Fitness shows the whole span from the first to the
    last chosen year (fitness is a continuous model; a cut year would be a jump in the line).
  - *Type*: the panel is the list itself — a checkbox per type with its icon and count,
    under a small heading per group; the heading of a group with more than one type is itself
    a checkbox that selects the whole group (half-checked when only some types are); only types with
    activities of the selected person. The badge shows *All*, the group, one or two type
    names, or *n types*. In Records › Running pace the type is fixed (running) and the badge
    is hidden.
  Action buttons in Settings have the same size (30 px high, 13 px semibold): the primary ones
  stay blue, the others are outlined like the filter buttons; selects and the file picker
  line up at 30 px.
  Calendar and Fitness have no filters: their time is the page navigation (Go to / year,
  range switch). Name and person stay as column filters in the Activities list.
- The main switch (e.g. Heatmap | Explorer tiles, List | Tiles | Large tiles, settings tabs)
  looks like the main navigation: no box, the selected option on a light tint in the accent
  colour.
- The vertical scrollbar is always shown (`html { overflow-y: scroll }`), so nothing jumps
  when a page gets long and the header ends at the scrollbar; the full-screen map has no
  scrollbar and shifts header and bar by the measured scrollbar width to line up.
- Scrollbars are thin, without arrow buttons, a rounded thumb in the theme colours (all
  scroll areas, the page included).
- The heatmap / explorer tiles page is called **Map** in the navigation and its title.
- A click on a route opens a small window over it: one flat row per activity under the click
  (up to 6) — its type icon, type and date (and the person with Everyone) — a link to it.
- The full-screen look of the Map page (no page padding, the floating header) is switched in the
  same moment the page content is replaced, entering and leaving, so nothing jumps meanwhile.
- Map start view: fit all routes, then zoom out 4 levels — but never further than a view of
  central Europe (lon 2…24°, lat 40…52°: about zoom 5 on a laptop
  screen, where Malta gets its label) on the current screen. If the routes do not fit even
  there (activities on several continents), the map starts at that level centred on the 10°
  area with most activities.
- **Activity type icons** (“Trailbook B” set, `assets/icons/`, served from `static/icons/`,
  `TrailbookIcons.render(key, {size})`, unknown → `other`): small (18 px) next to activity
  names and types in every list and filter, larger (28 px) only on Segments cards; Activities › tiles use the standard size too.
  The Type filter (see *Filters* above) lists only types with activities of the selected
  person, each with its count (`GET /api/types/counts?person=`).
- **Metric icons** (`assets/metric-icons/`, served from `static/icons/`, 20 or 32 px) coloured
  by metric group — sets, colours and usage in `docs/ICONS.md`. Used so far in
  Settings › Imported in front of FIT files that are not activities.
- Lists load **50 rows at a time** while scrolling (no page buttons) — the rule for every
  list (activities, tiles, import files, later calendar lists).
- Summary instead of big KPI cards: one compact strip (label, value, small note), e.g.
  activities + active days, distance + average, time + per week, elevation gain, longest,
  calories.
- Every section is a card with a background (no borders).
- Descriptions always use the same small muted style; states (next scan, saved, running,
  errors, file statuses) always the same small size in a state colour.
- **Numbers are always shown with their unit** (km, m, bpm, W, spm/rpm, kcal, h, /km).
- Works inside the HA Ingress panel and in an iframe; usable on phone width.

---

## 10a. Two people (Compare)

A pair selected in the person picker. Everything built for this view compares **exactly two
people**; with more people there are more pairs to choose from. The first person of the pair is
the one higher in Settings › People. Code: `together.py`, `static/together.js`; the rules and
formulas are in the Manual document (docs/MANUAL.md › Together).

The *Everyone* behaviour described elsewhere (person dots, a colour per person, tables per
person) is now only used by Home Assistant cards with several people (§12b, unchanged) until
Segments and the other tabs are built for pairs. The old Compare tab (everyone's
totals) is not in the navigation. An activity page opened with a pair selected has no *Create
segment* and no segment cards (a pair has no segment pages).

- **Shared activity**: one activity of each of the two, recorded at the same time (up to 5 min
  apart at any point), within the *Accuracy* of each other, going the same way, over at least
  the *Shared route* share of the shorter route. Activities without a route never count.
- **Activities** is titled *Activities together* and shows **only shared activities**, with
  the switch **Tiles** (default on every visit) | **List**; no Charts. Badges: Time, Type,
  Training type (a shared activity passes when one of its two activities does), **Options**,
  **Summary**. Newest first, 50 at a time. Options: **Shared route** (5, 10 default, 20, 30,
  50, 75 %) and **Accuracy** (20, 30, 50 default, 75, 100 m), remembered on the server and
  shared by all pairs (`ui_settings` 'all', key `together-match`); a change reloads the
  activities under the open panel.
  - **List**: one row a shared activity: date, type, training type (both when they differ),
    name; distance, time and share together (these and the first four sort); then each
    person's own distance, time, pace or speed, average heart rate and ascent, one line a
    person, with their circles.
  - Summary: Together (count, active days), Distance together, Time together, Longest
    together, Shared route (average), then one item per person (their circle and name): the
    distance of their activities in the list with time, ascent and average heart rate.
  - **Tile**: one static map with both routes in the people's colours — the second beside the
    first, never on top — each with the start (green) and end (red) dots of an activity map;
    name, date, training type; distance together and share on the right; a row of values per
    person (distance, time, pace or speed, average heart rate, ascent).
- **Calendar**: the Calendar tab with every activity of both, without Targets, Plan workouts
  and Next workout (planned workouts are not shown either). An activity's header is tinted with
  its person's colour. The week column and the Summary are sums of the two: distance, time,
  load, activities, steps and floors (a day shows no steps or floors, stress is left out: an
  average of two people means nothing). Time per sport is a bar as long as its share of the
  week's longest sport, split into the two people's colours (hover: the time of each). The
  forecast is for the start of the latest activity of either. **Year**: a day with an activity
  is cut across, the upper left half the first person's, the lower right the second's, each in
  its colour and by its own time.
- **Map**: the Map tab (§11) with **every** activity of both, not only the shared ones; only
  *Sports heatmap* and *Sports tiles*, no travel layers. Options › Heatmap has a **Line colour**
  for each of the two (default: the person's colour) instead of *A colour per person*, kept per
  person id for all pairs (`ui_settings` 'all', `map-settings` › `heatmap.colors`); the gradient
  is one for both. Tiles, countries and the Summary are of both put together: a tile both
  visited counts once, its visits add up.
- **Statistics**: Time and Type as with one person (the same default period); **Compare years**
  | **Timeline** | **Records**, no X-axis badge. One vertical line runs down the middle of the page from under the
  header to a little below the last card, the first person's name and circle on its left, the second's on its right.
  - **Distance per year** (`stats/totals?by_group=1`): bars growing from the line to both
    sides in the people's colours, all on one scale, the value and the year (or the sport's
    icon) at the end of each. **Group by**: Total (default: a row per year, the bar split into running — at
    the line —, cycling and other in three shades, as the columns per year of one person) |
    Year (a block per year, a row per sport group;
    the icons on the left mirrored, so both sides face the line) | Activity type (a block per
    sport group, a row per year); **Data**: Distance (default) | Activities | Elevation gain |
    Time. The 6 largest sport groups of the metric, the rest
    as Other. The choices are kept while on the tab.
  - **… per week, cumulative** and under it **… per month**: the charts of Compare years, one
    of each person in a card, on one value scale; the **Data** badge (all metrics of Compare
    years) changes both cards, a click on a year's pill hides the year on all four charts; one grip a
    card changes the height of both its charts. The four charts are linked: hovering a point
    shows the same place of that year on the other three — the same week or month at the other
    person, a week's month (the one most of its days are in) and a month's last week. Up
    to 900 px wide the two go one under the other with the names above them.
  - Hovering a row of the bars: one tooltip under the middle with both people, a divider between
    them (Total: also each part and its share).
  - **Timeline**: the same line and names; a card per chart with one person's chart in each half:
    Time of day, Day of the week, Activity types, Countries, Distance breakdown, Garmin points
    (or badges), cumulative — the charts, choices and defaults of one person's Timeline, without
    its summary strip, weather and temperature breakdowns and Explorer tiles. Both halves on one
    scale; a type or country has one colour on both sides and, as columns, one order. Hovering an
    hour, day, type, country or distance band marks the same one at the other person with its
    values; on the points chart (always by week) the same date.
  - **Records** (Time filter only): the same line and names; one under the other, each card with
    both people: Running best efforts, Running speed curve, Cycling power best efforts, Power
    curve, Cycling best efforts, Cycling speed curve, then Cycling virtual, Walking & hiking and
    Segment best efforts; no travel distances. Both tables have the same rows (`–` where a person
    has no result), both curves the same x values and one y scale. Hovering a row or a point of a
    curve lights that row in both tables and shows the point on both curves. Halves too narrow
    for a table scroll sideways together.
- **Shared activity page** (`#/together/{a}/{b}`): back button, header (name, date, distance and
  time together, share), **Charts** and **Options** (Smoothing, only with power or cadence)
  acting on both sides, ‹ Next · Previous › among the shared activities. Two columns, one a
  person (their activity's own data, nothing mixed): a head (circle, name, link to the activity
  page), the top tiles, then — under the full-width **Route** card, the only thing across
  both — charts and laps. The top tiles are smaller and have fixed places, the same on both
  sides and in rows shared by them, so they start and end level: values, gear with surface,
  zones (beside the gear from 1360 px, else a row of their own), then the power or heart rate
  curve beside the best efforts (compared with the all-time best; no *Compare with* here).
  Charts both people have come first, so they line up.
  Segments, New tiles, source files and Edit stay on each activity's own page. Up to 900 px
  wide the columns go one under the other (both heads and tiles, the route, then each
  person's charts and laps).
  - **Route**: both lines in the people's colours side by side, the start and end dots of the
    activity map, the two people's circles at the right of the card head (their names on
    hover), the weather widget; no legend, no Data or Markers badges.
  - **Charts** share one clock (docs/CHARTS.md › Shared activity).

---

## 11. Map

- Library: MapLibre GL JS 4.7.1 (BSD), shipped in `static/vendor/` and loaded only on map
  pages — the browser never calls a CDN.
- Base map: OpenStreetMap raster tiles fetched by the add-on (`/api/basemap/{z}/{x}/{y}.png`)
  with a proper User-Agent and a disk cache next to the database, as the OSMF tile policy
  requires; a tile is downloaded once while it stays in the cache. The cache is limited to
  256 MB (`TRAILBOOK_TILE_CACHE_MB`, 0 = no limit): after every 8 MB of new tiles the least
  recently used ones are deleted down to 80 % of the limit (a tile read again counts as used,
  marked at most once a day). Backups and exports (made on request) and the originals of
  deleted activities in the archive have their own lifetime, not touched by this.
  Source configurable (setting `basemap_url`).
  Dark theme: desaturated and darkened tiles. Vector tiles (as in HA 2026.10) are a later
  option.
- The Heatmap page is full screen: the map fills the page and the header row (title, badges
  Settings · Filter · Summary, and the Heatmap | Explorer tiles switch with icons on the right)
  floats above it, aligned with the content column of the other tabs.
  Settings is one panel with three columns, always all of them: Map, Heatmap, Explorer tiles
  (the base map is shared; settings of the hidden mode are kept for when you switch):
  - Base map: OpenStreetMap, OpenTopoMap, CyclOSM, Humanitarian (HOT, default) or none (CARTO
    was tried: it needs an API key now; a base map no longer offered falls back to the default); Trails: None (default) | Hiking | Cycling | MTB — the marked routes of Waymarked
    Trails drawn over it (transparent tiles, `basemap.OVERLAYS` `trails-<kind>`); colours (faded light, original,
    muted, grayscale, soft dark, slate, dusk, dark (high contrast)) chosen for the light and the
    dark theme apart — the row is for the theme shown, saved as `toneLight` / `toneDark`; defaults
    muted in light, dusk in dark (`MAP_TONE`); a choice saved before for both themes goes to the
    theme it suits. The soft dark tones lift blacks and lower contrast so routes stand out without
    a harsh map. The chosen colours belong to the Map tab only. Route maps (activity, segment,
    segment creator) always have fixed colours per theme: faded light in light, soft dark in
    dark (`ROUTE_TONE`).
  - Activity thumbnails (Settings › General, one setting for everyone, light and dark theme
    apart): base map, colours (Pale / Pale dark, the defaults, or a Map tone) and relief; the
    Map tab's options do not touch them. The browser draws the background (JPEG, `thumbs.js`)
    and the server keeps it for the newest 100 activities with a route of each person
    (`thumbs.py`, `<data>/thumbs/`); changing a theme's look deletes that theme's images. The
    route stays SVG on top.
  - Pointing at a route on the Map tab: the one under the pointer is drawn on top, wide and
    yellow with a dark halo, the others fade; a click still lists the activities there.
  - The activity route coloured by data has a halo and never loses pieces when zoomed out;
    kilometre dots hide when they would sit closer than their size.
  - Time filter: a range of one day says in the panel, on Fitness, Statistics, Sleep and
    Wellbeing, that trends need a longer period.
  - Relief: On (default) | Off — hills shaded over the base map (under the routes) on every
    map, the static route maps too (remembered with the other map settings). Elevation from
    Terrain Tiles (open data on AWS, Terrarium encoding, up to zoom 15; `basemap.OVERLAYS`,
    fetched and cached by the server like the base maps): interactive maps shade them with a
    MapLibre hillshade layer, static maps get the shading drawn in the browser (sun from the
    north-west, slopes 3× steeper so gentle hills show).
  - Dark theme on maps: outlines of lines, dots and km markers are near black (`--map-halo`)
    instead of white; map buttons, attribution and scale dark; road surface colours lighter.
  - Heatmap: style (density, coverage, heat glow), colour (presets or any colour from a
    colour wheel; gradient for heat glow; a colour per person for Everyone), line width,
    overlap strength.
  - Explorer tiles: size (zoom 13 squares, 14 explorer tiles), style (coverage / by visits), colours, display (single tiles / one area),
    highlights (max square, cluster, routes on top of tiles), **Regions coverage
    statistics**: a Choose badge opens a small window with a searchable list of countries,
    each expandable to its regions; any number can be ticked, OK applies them. The chosen
    ones are listed under the badge (a region with its country), each with × to remove it (saved per person with the
    other options). Each chosen country / region adds an item to
    Summary: its name, share of visited tiles, "visited of all" (`regions.js`).
  Colour, width and strength changes only update paint properties (instant); the map starts
  directly at the data bounds (no world-view jump).
- All choices are saved per browser and separately per mode, so switching between heatmap
  and tiles restores each mode's colours.
- Tiles, max square and cluster on this page are computed **in the browser** from the route
  polylines for the chosen tile size; the server stores zoom-14 tiles per activity for
  statistics. MapLibre has no blend modes, so overlapping people are not colour-mixed.
- Region boundaries: Natural Earth 1:10m admin-0 / admin-1 (public domain), built by
  `tools/build_regions.py` into `static/regions/` (index + one file per country, ~5,8 MB in
  all, kept under 6 MB; Antarctica left out). A country file is fetched only when that
  country or one of its regions is chosen.

---

## 11c. Travels (Google Maps Timeline)

- **Source** (`travel.py`): the Timeline export of an Android phone (`Timeline.json`), uploaded
  in Settings › Data sources › Google Maps for one person. Only `semanticSegments` is read
  (moves, stays at hierarchy level 0, route points); raw signals and Wi-Fi scans never are.
  The file is read a segment at a time. Only the last file is kept
  (`uploads/<person>/google-timeline.json`); the importer process reads it.
- **Merging:** by local day, adding only: days not stored yet. A stored day is not read again,
  except the latest one when the new file reaches further into it. A file that cannot be read
  changes nothing. After an upload the page says how many new days were added.
- **Changing the way of travel:** on the day page a click on a trip in "The day hour by hour"
  opens a pick list with Save. Kept in `travel_segments.set_mode` (v59, `mode` holds it too),
  so every page counts it and a later upload keeps it.
- **Storage:** `travel_segments` (migration v56), one row per move or stay;
  `travel_weather` (v57), the weather samples of a day.
- **One colour and icon per way of travel**, everywhere (walk, run, cycle, ski: the activity
  icons).
- **Travels tab** (only for a person with such data; not for Everyone or pairs), between
  Activities and Calendar: Overview and List. Time counts back from the last day with data
  ("Last 6 months available", the default). Header: Measure (distance or time) and Summary.
  Overview: rings of ways of travel (the total km or hours inside) and countries (biggest
  first, none put together, labels from 0,5 %), one narrow column of where the time goes
  (home / work / other places / on the way), hours of the day, then distance or time
  per column (stacked by way of travel, a pill per way; by distance flights only as a plane
  with their number) and the map. The value axis ends just above the tallest column. Hours of
  the day has no legend (its tooltip names the parts). Both travel maps carry their ways as a
  small bar of icons top left (pointing at one lights it) and can be dragged taller. Columns are days up to five months, then weeks, months,
  years; a day opens its page, a longer column offers its days to pick from or to be shown
  alone on the chart ("Whole period" goes back). The rings and the chart light each other.
- **Day page:** first row distance, time, Garmin steps (when there are any), each against up
  to 30 days before and after, and the weather; second a ring of the time by way, places
  visited, and activities and sleep (the night that ended that day on top, then the activities,
  newest first); third a small tile per
  way, a sixth of the width each (narrower when more), with every other day as dots. Then the
  day hour by hour and the routes. A way or a stay pointed at is lit everywhere.
- **Day weather** (`weather.travel_day`): Open-Meteo at 8, 12, 16 and 20 where the person was;
  kept in the database, filled in the background after the activities' weather.
- **Air quality** (`weather.activity_air`, `travel_air`; v58): a pill filled and coloured by
  the European AQI, on the activity map's weather badge and on the day's weather card; its
  tooltip has six pollutant bars up to 150 % of the EU 2030 daily limit (one dashed line).
- **Grouped ways:** bus, train, tram, subway and ferry are one way ("transit"), walking,
  running and skiing another ("foot"), in the overview, the list, the map and the records; the
  day page shows each. Stored as Google names them.
- **Map:** Sports heatmap · Sports tiles · Travel map · All tiles (the last two only with
  travel data; All tiles takes activities and travels). Travel map has Type (grouped, all
  ticked until narrowed) and Colour by type (off by default). Countries (every layer, off on
  each visit) fills the countries visited in what the layer shows. Flights are drawn
  thinner. Tiles take no flights and fill nothing across gaps over 2 km.
- **Statistics › Records:** one table, days / weeks / months by a switch: the longest
  distances per way of travel
  ("Other" left out).
- **Home and Work** (`travel.place_labels`): worked out when read, per place; what Google
  wrote stays stored.
- **Town names:** the nearest GeoNames town of 1000+ people within 20 km, set at import for
  stays (`static/places.tsv.gz`, `tools/build_places.py`).
- **Not yet:** Everyone, MCP, Home Assistant cards.

## 11a. Segments

A segment is a piece of route (a climb, a sprint, a lap of the park). Every activity that
covers it gets an *effort* with its time; the Segments tab ranks and tracks them.

- **Shared by the install.** Segments belong to no person; everyone's activities are matched.
  With one person selected, only segments that person has ridden appear (with their efforts);
  with **Everyone**, all segments with any effort and leaderboards across people. Segments
  still being matched always show (state *matching…*), so a new one gives feedback at once.
- **Two creators**, both ending in a slice of one recorded activity (full-resolution
  `lat`/`lon` from `streams`, simplified to 2 m, at least 100 m long):
  1. *From an activity* — choose an activity, pick start and end with one two-thumb slider
     right under the elevation profile (along the distance, so the thumbs line up with it);
     the map highlights the slice; below: length, time, climb, name, any type, Create.
  2. *From the map* — place pins in riding order on a map that shows your routes; the server
     snaps them to **your own tracks**: the activity that passes all pins in order (within
     50 m) is cut between the first and the last pin (closest match wins, then the newest).
     No routing engine and no external service.
  A segment matches activities of its group (the source activity's group) unless *any type*
  is chosen.
- **Matching** (`segments.py`, phase `segments` of the importer process, after analysis):
  1. Prefilter in SQL: activity bbox contains the segment start and end (+ ~50 m, more with a
     wider corridor), group fits.
  2. Checkpoints every 25 m along the segment. An effort starts where the track crosses the
     start (within 25 m, interpolated along the segment direction, so waiting before the
     start does not count), passes **every checkpoint in order** within 30 m (edge distance,
     so sparse GPS works; at most 200 m of track between two checkpoints, so detours and the
     opposite direction fail) and ends at the first crossing of the end (within 25 m).
  3. Travelled distance must be 0.8–1.3× the segment length (+100 m). One activity can have
     several efforts (laps); the search continues after each end.
  4. **Both directions on flat segments**: when the end is at most 30 m and at most 3 % of the
     length above or below the start (`segments.net_climb_m`, set at creation; older segments
     take it from their source activity), the segment is also matched reversed. Those efforts
     share the leaderboard and are marked `reverse` (⇄ next to the date, explained on hover). A short
     steep ramp stays one way even under 30 m. Edit › Direction overrides it per segment:
     Automatic (default) | Both ways | One way (`segments.two_way_mode`).
  5. **How loosely, per segment** (Edit, sliders at the top of their labels; saved on release,
     the segment is matched again): **Match width** — the corridor's half width, 15–75 m in steps of 5 (default 30 m;
     the start and end lines grow with it: 25 m × width / 30), e.g. the other side of the
     street (`segments.match_width_m`); a width other than the default shows on the route map
     as a soft shadow around the dashed line, live while the slider moves. **One detour** —
     0–500 m in steps of 25 (default none): once per effort the checkpoints along up to that
     many metres of the segment may be missed (around a block, a closed path), when the track
     comes back within twice the detour + 200 m of track; the allowed length grows by twice
     the detour (`segments.match_detour_m`). NULL = the default. A checkpoint counts where the
     track first enters its corridor; over a switchback a wide corridor catches checkpoints of
     the lane after the turn already on the lane before it, so the track falls behind the
     segment — that lag (segment metres passed minus track metres travelled) is added to the
     track allowed to the next checkpoint, so a wider corridor never loses an effort.
  6. Effort values: elapsed time (the ranking; the only time shown), average speed, max speed (from
     the speed stream), average / max HR, average power and cadence over the slice, start time.
  `segments.match_version` / `activities.segments_version` (0 = to do) say what is done; a new
  or changed segment is matched against all activities, a new or reimported activity (or a
  type change) against all segments. ~ms per candidate on the CM4.
- **List** (`#/segments`): *New segment* (from map / from activity), cards in three columns
  (two on a tablet, one on a phone). A card has a small static map (OSM tiles from the tile
  cache as `<image>` elements + the line in SVG — never one WebGL map per card, browsers allow
  ~16), name, distance, ascent, group and the number of efforts (bold), then **Best** and
  **Last** side by side with a divider (no grey boxes): icon and label, the date on the right,
  the time big, then speed or pace, average HR and power with their icons (and the person with
  Everyone). Options: show segments without efforts of the selected person.
- **Segment lines** are dashed on every map (cards, detail), so a segment never looks like an
  activity. A segment counted in both directions has both ends yellow and a ⇄ mark (top right
  of the card map, next to the Route title on the detail page); one way: green start, red end.
- **Detail** (`#/segment/{id}`): header like an activity — group icon, name, then the date
  and place of the source activity (small, links to it); badges Time, Type (only the types
  of this segment's efforts in the period, with counts), **Edit** (name, Counts: *<group>
  only* — every type of the group — or *Any activity type*, Direction: Automatic | Both ways |
  One way, Delete segment) and **Summary**
  (shows the strip above the Route card: distance, ascent, grade, direction (one way / both ways
  with the end vs start altitude), efforts, both ways also **By direction** (efforts this way ·
  the other way), best, average, median, most recent;
  on by default, saved per person, `ui_settings` key `segment-summary`). Route card (title
  with icon, 414 px map, a **Data** badge: None | Altitude | Surface — altitude and surface
  of an effort ridden in the segment's own direction, its activity cut to the segment, drawn
  like the activity route; None shows the dashed segment line), Most recent effort and Best
  effort cards one under the other (title, date and activity on the left, the values as small
  tiles in one row; a value neither effort has — a ride without cadence — is left out, both
  cards have the same set, so the columns line up), **Trend** chart
  (docs/CHARTS.md: every effort's time over the Time filter, faster higher, a dashed trend
  curve — robust local regression, Manual › Segments: trend line; value pills Most recent, Trend,
  Best, Avg on the right at the height of their values), top 10 (fastest
  first) and all efforts (newest first by default, 50 at a time; Date and Time headers sort) with the activity list's icon headers: Avg speed and Max
  speed (on foot: Avg pace, Best pace), Avg HR, Max HR, Avg power only when an effort has it. With Everyone also a table per person (best, average, efforts, most recent).
  The route map has the height grip like the activity route.
- **On an activity** every segment it covers gets a card: title "Segment: <name>" (route
  icon, the name links to the segment) and a **Show segment** badge on the right, then three
  separate full-width tables like the one on the segment page, each with its own title in
  the text colour and space between them: **Last** (this effort and the two before it),
  **Best**, **Best · last 12 months**. This activity's row says "This activity" in the
  Activity column in orange (apart from the blue links); rows are not tinted.
- **Weather of an effort** (last column of the effort tables on the segment page and in the
  segment card on an activity): sky icon, temperature, wind arrow (where it blows) and speed,
  then a small diverging meter: from the middle to the right when the weather helped, to the
  left when it held back (a full half at 15 points); hovering it shows this case's breakdown
  in the style of the air quality tooltip (verdict and sum; a block per part with its points, a
  scale of its own with named ends and one line saying why; on every scale the green stretch
  costs nothing and a dot marks this case — green gained points, red lost, grey neither). Data: the activity's weather (Open-Meteo,
  hourly for the area, see the Activity page); an activity without it is looked up when the
  table is shown (one at a time, cached). Rides and runs outdoors only, each with its own
  weights; indoor and virtual activities leave the cell empty. The same meter
  sits under the weather widget on an activity's route map (whole route, no background).
  The formula, the sport profiles and examples: `docs/MANUAL.md` › Weather help.
- **VO2 max** of the period is shown only once it is stored (Garmin API, Wellbeing stage);
  until then nothing is shown.

---

## 11b. Planned workouts (Calendar › Plan workouts)

Own structured workouts sent to the Garmin watch without Garmin's business API: through
**intervals.icu** (free), which the person connects to Garmin Connect with *Upload planned
workouts* on. Code: `planner.py` (workouts, estimates, text), `icu.py` (key, sync), `workouts.js`.

- **Settings › Workouts API**: numbered steps (account and Garmin connection in intervals.icu,
  Upload planned workouts, threshold heart rate, API key) and one key field per person, in the
  style of the Garmin keys (Connect / Save, Test, Disconnect; state chip). Athlete `0` = the
  key's own athlete, so no athlete ID is asked for.
- **Templates** are per person (`workout_templates`). Starters, each added once (the setting
  `workouts_seeded:<person>` counts them, so later starters reach people who have the first
  ones): 5 × 1 km VO2max, 3 × 10 min threshold, Tempo 25 min, Long run 90 min (run, heart
  rate); 2 × 20 min FTP, 5 × 3 min VO2max, Tempo 30 min, Endurance 2 h (ride, power).
- **Tray**: a frame under the Summary strip (both as wide as the page header and plain like
  the Activities summary), scrolling sideways: one tile per template (like an activity tile: sport icon, expected
  time, kind — Intervals, Tempo, Long, Easy — and a chart of the steps; the header in the plan
  colour `--plan`, yellow, not the accent; hovering the chart shows the name, the header the
  time, distance and load), edit (pencil) and delete (bin) at the top right on hover, order by
  dragging, and an **Add new** tile with a dashed frame at the end. A tile dragged onto today
  or a later day plans it there.
- **Step chart** (tiles and creator): a block per step, width = its time; on the zone scale a
  solid block up to the bottom of its zone and the zone itself 30 % opaque, both in the colour
  of its top zone (a range: from the bottom of its lowest zone to the top of its highest; a
  bpm / watt range: its values; no target: a low grey block).
- **Creator** (a window, fading in): workout name (a normal-size field; left empty, it shows a
  suggested name — the kind and the main part, "Intervals 5 × 1 km", or the kind and the whole
  length, "Easy 45 min" — which Save uses), *Sport* badge (Run /
  Ride), *Target* badge (Run: Heart rate or Pace; Ride: Heart rate or Power). Under it the canvas
  across the whole width (fixed height; only the text "Drop the first step here" while empty,
  the zone grid once there are steps): the step chart; on each block, centred in its solid
  part, the zone and under it the length (white, semi-bold, small); the steps take a share of the width that grows with their number and with the
  workout's length (0,3 + 0,05 per step + 0,6 · (1 − e^(−time / 90 min)), at most 96 %: a short
  workout with a few steps stands in the middle, a long one fills the width), centred; blocks move and grow animated. A repeat is a
  frame around its steps (its count as ×N, the copies follow lighter); the frame's edges are
  dragged over neighbouring steps to take them in or leave them out, its ×N tag drags the
  whole repeat. **Repeat** from the column is only a dashed frame: dropped on a step it frames
  that step (×4; not a step already in a repeat — one level only), dropped on empty space it
  is an empty frame ("Drop a step") that takes the first step or ready set dropped into it
  (empty frames are never saved); clicked, it frames the selected step or adds an empty frame
  after the selection. While dragging (a step, a repeat, a new one from the columns, a frame's edge)
  the canvas shows the result live — the blocks make room, the new step sits in its place, the
  frame takes in or leaves out steps — and nothing changes until the mouse is let go. Steps may mix time
  and distance lengths (Garmin keeps a length type per step).
  Under the canvas, inside its frame, one centred line of fields — Time, Distance, Load, Kind,
  Watch steps — the labels grey, the values semi-bold.
  Below three framed columns: **Steps** (Warm-up, Interval, Recovery, Rest, Cool-down, Repeat),
  **Ready steps** (repeats per sport: run 5 × 1 km, 3 × 10 min, 8 × 400 m, 4 × 4 min,
  6 × 800 m, 2 × 15 min; ride 2 × 20 min, 5 × 3 min, 3 × 12 min, 10 × 1 min, 4 × 8 min,
  2 × 30 min — once added they are ordinary steps; the Steps and Ready steps columns have a
  very light tint behind their tiles) and
  **Step settings** (the widest, empty until a step is clicked; the three columns have a fixed
  height, so the window does not jump; one row under another, the label on the left and its
  control to the right, all controls 28 px high:
  Type, the target — Zone (click one, drag across several for a range; the limits from the
  latest activity of the sport; small zone buttons) or a bpm / watt range or None —, Length —
  a Time | Distance switch and a slider (time 15 s … 6 h, distance 100 m … 50 km, finer steps
  at short lengths; switching keeps about the same time at the step's speed; **Rest** takes a
  time only, so it has no switch — a distance step saved as Rest becomes Recovery); its value
  is a field too (15, 15:30, 1:05:00, 90s; 1,6 or 800 m) —, Cue on the
  watch; Duplicate and Remove at the bottom right; for a repeat its count and Remove repeat). Steps are added by clicking (after the selected one) or dragging onto the canvas,
  and moved by dragging. **Delete** (outside a field) removes the selected step, or the
  selected repeat with its steps. **Undo** at the bottom left (also Ctrl+Z outside a text field) takes
  back the last change of the steps, repeats, sport or target, one at a time (up to 100).
  Cancel / Save at the bottom right.
- **Only what reliably reaches the watch**: lengths in time or distance (no lap button),
  heart rate, power or (runs, on trial) pace targets — pace as a min/km range (fast – slow),
  sent as % of intervals.icu's threshold pace, its own form for pace (without a threshold pace
  intervals.icu gives Garmin "no target"; to be checked on a Forerunner 965 and a Venu 3S) —
  no cadence, no ramps, one target kind per workout, repeats one level
  deep, at most 50 watch steps. Default lengths: time; a running interval: distance.
- **Planned workouts** (`planned_workouts`) keep a copy of the template as it was placed. A
  placed one waits 1 minute (it may still be moved or removed) and then goes to intervals.icu
  as a WORKOUT event on its day (description in intervals.icu's text syntax, zones sent as
  numbers: % of intervals.icu's LTHR — else % of its max HR — and watts, so the watch shows
  Garmin's limits). Moving it (drag to another day, today or later) updates the event; the
  pencil edits this one entry in the creator (its template in the tray stays as it is) and
  sends it again; the bin removes it here at once and from intervals.icu (and so Garmin) on the next send. A background
  task sleeps until the next send is due (idle: one look an hour).
  The calendar may change while a request is on its way: each row is read again just before it
  is sent, every change counts up `rev`, and an answer settles the row only for the `rev` that
  was sent (the event's id is kept either way). A row being sent (`sending`) is not deleted at
  once, so its event is removed by the next send.
- **In the calendar** a planned workout looks like an activity tile with the plan header; on
  hover the kind gives way to edit and remove at the right. A struck-through sync icon (right
  after the time) (hover: the reason) when it cannot reach the watch: no key, key
  refused, an error; nothing when all is well. Up to today a planned workout goes with an
  activity of its sport on its day: the activity gets a small calendar icon (hover: what was
  planned) and the plan tile is hidden. A past plan without an activity is hidden (kept in the
  database: the watch may sync weeks later).
- **The week on the right**: a week ahead with plans has the same lines as a week done, from
  the plan's estimates in the plan colour: ≈ distance (big), time · ≈ load, the activity count
  with its day dots (planned days in the plan colour), then the bars. Bars have one width
  whether or not a sport has time yet. Steps, floors and stress sit a little lower, without a rule. Estimates: docs/MANUAL.md › Planned workouts.
- **Targets** (Calendar badge left of Plan workouts and Summary, one person; saved per person,
  `ui_settings` key `week-targets`): a compact panel, one line each with a − value + stepper
  (saved at once; − and + in the accent colour; the value can also be typed: time as 2:30,
  2h 30min or minutes) — *Weekly targets*: time per sport (step 30 min; the person's sports
  first); *Daily targets*: steps (step 500), floors (step 5). An empty field = no target.
  The activity count keeps its plain form (count and a dot per day). In the week on the
  right a target is a bar: done in the accent colour, what the open planned workouts add in
  the plan colour (so one sees whether the plan reaches the target), red past the target, the
  value beside it; hovering: done, planned, target and the share done (with the plan).
  Without a target: the activity count with the day dots, sports only as icon + time side by
  side (planned time in the plan colour), steps and floors as compact icons, as before.

- **Settings › General › Activity thumbnails:** right of the choices, the newest activity with
  a route drawn as in the light and in the dark theme.
- **Settings › General › Storage:** a small `+x` before a record count (same column) = more than a day ago; the
  counts are noted every 6 h (setting `record_snapshots`), no migration. While none is a day
  old yet, the oldest one is compared with; the tooltip of `+x` says since when.

## 12. Add-on packaging

- Repository layout: `repository.yaml` at root, add-on in `trailbook/` (`config.yaml`,
  `Dockerfile`, `build.yaml`, `DOCS.md`). The Dockerfile is built from the repository root
  (`docker build -f trailbook/Dockerfile .`) so it can install `backend/`.
- `config.yaml`: `arch: [aarch64, amd64]`, `ingress: true` (port 8099, not published), `ports:
  8100/tcp: null` (serves only the MCP, §12e; closed until the person enters a port),
  `panel_icon`, `map: share (rw), media (ro), addon_config (rw)`,
  `image: ghcr.io/md0005/trailbook-{arch}`. No add-on options yet: everything is set in the UI
  and stored in the database.
- Image: HA `base-python` (Alpine), `pip install backend` (pure Python), one process
  `trailbook serve`; `init: true` reaps the job subprocesses. Environment: `TRAILBOOK_DB=
  /data/trailbook.db`, `TRAILBOOK_ALLOWED_ROOTS=/share:/media:/config`, `TRAILBOOK_EXPORT_DIR=
  /share/trailbook-exports`, `TRAILBOOK_VERSION` (= add-on version, shown in the UI).
- The UI works under Ingress because every URL is relative and routing uses `#`; static files
  are sent with `Cache-Control: no-cache`, and `index.html` (`no-store`) names every local script and stylesheet (also the map library, loaded later) as `file?v=<first 12 hex of its SHA-1>`: an update gives changed files new addresses, so no cache on the way (browser, Ingress, the companion app, a proxy) keeps an old UI. A file asked for by its current address is `immutable` (kept a year): no request on the next load, which every Home Assistant card profits from. Fonts are kept a week.
- **Shipping a change:** commit to `main` with a bumped `version` in `trailbook/config.yaml`.
  GitHub Actions (`.github/workflows/addon.yml`) runs lint + tests on every push and builds both
  images only when that version is not on GHCR yet. When the run is green: HA › Settings ›
  Apps › Install app › ⋮ › Check for updates → Update. Commits without a bump are not
  shipped.
- Database changes ship by themselves: migrations (`db.MIGRATIONS`) run on start. They only go
  forward — an older version refuses a newer database — so a rollback is an HA backup of the
  add-on taken before the update.
- **Without Home Assistant (plain Docker):** the same image runs with `docker run` /
  `docker-compose.yml` (repository root): port 8099, volumes `/data` and `/share`. CI also
  pushes `ghcr.io/md0005/trailbook:{version|latest}`, a manifest list over the two arch images
  (HA keeps using `trailbook-{arch}`). Outside HA there is no Ingress login, so
  `TRAILBOOK_PASSWORD` turns on Trailbook's own login (`auth.py`, middleware installed only when
  the variable is set — never in the add-on): login page on any unauthenticated page, `401
  {"error", "login": true}` from the API (the UI reloads to the login page), `POST /login`,
  `GET /logout`. Every login gets its own random session token (cookie: HttpOnly,
  SameSite=Lax, Secure behind an HTTPS proxy); the server keeps only the token's SHA-256 and
  expiry in `<data>/sessions.json` (30 days after last use, survives a restart); logout ends the
  session on the server; a new password ends all sessions (the file holds an HMAC of the
  password under the random key in `<data>/session.key`). Wrong passwords are checked one at a
  time, each waits 1 s; 5 in a row lock the login for 60 s (300 s from the 10th), counted
  globally, answer 429. Outside the home network put it behind an HTTPS reverse proxy.
  In the add-on (`SUPERVISOR_TOKEN`, no password) `ingress.IngressGuard` lets only the
  Supervisor (172.30.32.2, or wherever the name `supervisor` resolves to, asked again at most
  every 30 s for a stranger's address; `TRAILBOOK_INGRESS_IPS` to change; the TCP address,
  never a header) and the container itself reach the app's port; others get 403, so another
  add-on cannot open `http://<add-on>:8099`. The MCP paths (own token) and the MCP port are not
  affected, nor are the sensors (Trailbook calls Home Assistant, not the other way round).
  Notifications to HA are off (no `SUPERVISOR_TOKEN`).
- **Windows app (no Docker, no HA):** `windows/build.py` freezes the backend with PyInstaller
  (one folder, `windows/trailbook.spec`, entry `trailbook.desktop`) and wraps it in an Inno
  Setup installer (`windows/trailbook.iss`): per user, no admin rights, installed in
  `%LOCALAPPDATA%\Programs\Trailbook`, Start menu entry, optional desktop icon and start with
  Windows (`--background`, no browser tab); uninstalling asks whether to delete the data in
  `%LOCALAPPDATA%\Trailbook` too (default No; not asked when silent). Free: the exe is not signed, so SmartScreen warns
  once on the first download. `Trailbook.exe` without arguments serves on `127.0.0.1:8099`
  (another free port when 8099 is taken by something else; a second start only opens the
  window), shows a tray icon (Open / Quit, pystray + Pillow, only in the exe) and opens
  `http://trailbook.localhost:<port>/` (browsers send *.localhost to this computer) in a
  window of its own: Microsoft Edge with `--app` (no address bar or tabs; found through App
  Paths in the registry or its usual folders; its taskbar icon is the page icon,
  `static/app-icon.png` with `manifest.json`), without Edge the default browser; with arguments it is the CLI, so the job subprocesses run the same exe. Data in
  `%LOCALAPPDATA%\Trailbook` (database, archive, log, exports), apart from the program. No
  login (only this PC reaches it). `TRAILBOOK_DESKTOP=1` marks the app: the API reports
  `desktop: true`.
- **Windows build in CI:** the `windows` job of `addon.yml` runs with the image builds (a new
  version), builds the installer on `windows-latest` and creates the GitHub release
  `v<version>` with `Trailbook-Setup-<version>.exe` and the changelog section as its notes;
  the older releases and their tags are deleted (only the newest is kept).
- **Windows updates, one click** (`update.py`): `GET /api/update` compares this version with
  the newest GitHub release (asked at most once a day, an hour after a failure; `?check=1`
  asks now). A newer one shows a line in the header bar and the Updates card in Settings ›
  General with its notes and *Update to <version>*. `POST /api/update` (refused while a job
  runs) downloads the installer to `<data>/updates`, checks its size and SHA-256 (the release
  asset's digest), starts it silently (`/VERYSILENT`) and ends the process; the installer
  replaces the program and starts it again; the open page reloads when `/api/info` reports the
  new version. Migrations run on start as in the add-on.
- To do: `hassio.addon_stdin` trigger (5.1), add-on icon/logo.
- Local development: backend and frontend run on a PC against a sample folder; no HA needed.

---

## 12a. Record notifications in Home Assistant

- Trailbook decides everything; HA only shows it. After every import run (`records.py`,
  `cli.cmd_import`) new records become **record events**, and each new event is pushed once as
  the state of `sensor.trailbook_records` through the Supervisor API
  (`homeassistant.set_state`). Outside HA nothing is sent; `GET /api/ha/records` shows the
  latest event.
- **Record:** a new activity (`activities.records_seen = 0`) that is fully processed (analysis
  and segments at the current version), started at most **14 days** ago, and took a top-3 place
  on a list (all time, or this year) by beating a result already there (rank ≤ the list's length
  without the new activities). Only runs and rides (`SPORTS`; a segment counts by the
  activity's group). Lists: per person, group and best effort (`pace` for runs, `ride` for
  rides, `power`: every duration of all time, only 20 min and 1 h for the year), the longest
  distance (`longest`), the top speed over 1 min (`speed`, rides) — indoor rides' distances,
  times and top speed on lists of their own ("virtual ride 20 km"), indoor runs and walks none — and per segment (the faster effort when ridden twice). No heart rate. Each activity is checked once, then `records_seen = 1`; one still
  unprocessed after 3 days is marked seen without events. Not a record: adding or editing a
  segment, analysing again, deleting an activity, importing history (older than 14 days), the
  first results on a list.
- **Event = one record** (`record_events`, last 100 kept): who, the activity, what, the result,
  `scope` (`all` when it placed of all time, else `year`), `rank`, the result it beat (`beaten`:
  value, label, date), `delta_label`, and a ready notification in the style of the other home
  notifications: `title` (`ALL-TIME RECORD`, `ALL-TIME 2ND BEST`, `2026 RECORD`, `2026 3RD
  BEST`), `message` (two lines: `Asia · run 5 km · 21:20 (4:16 /km)` / `20 s better than 21:40
  on 2024-05-01`), `icon` (`mdi:trophy` all-time record, `mdi:trophy-variant-outline` all-time
  2nd/3rd, `mdi:medal` / `mdi:medal-outline` for this year), `color` `#E8B86D`. English only.
- **Push:** state = the event id, attributes = the event (about 1 KB). Events go out oldest
  first, each as its own state change; `pushed_at` is set only when HA accepted it. Events HA
  missed (restart, away) are sent again every 5 min (`HA_RECORDS_RETRY_S`); one older than
  2 days is dropped unsent. A pushed state does not survive an HA restart, so on start and every
  5 min the server checks the sensor and creates it with state `0` (no new record) when it is
  missing; the automation ignores `0`, so a restart never repeats a notification.
- **No false notifications:** a record always arrives as a change from a number — before
  pushing, `publish` creates the sensor with `0` when HA does not have it. So the automation
  can ignore every change that does not start from a number (the sensor appearing after an HA
  restart, `unavailable`, `unknown`); an event pushed again after a restart cannot notify twice.
- **In HA** (set up by hand, not shipped): automation *Trailbook - record notification*
  (`automation.notification_trailbook_record`): state trigger on the sensor (`not_from` /
  `not_to` unavailable, unknown; `not_to` 0), conditions `from_state` exists and is a number,
  state above 0 → `custom_log_event` with the event's title, message, icon, color.

---

## 12b. Home Assistant dashboard cards

- **Home Assistant app only:** the house icon in the header, this page (§12a–§12c) and Gear ›
  Equipment (§12d) exist only there (`GET /api/info` `ha`); the Windows app and plain Docker
  show none of them, except Gear › Equipment with gear of the Garmin Connect sign-in (`gear`).

- **Made in Trailbook, shown in Home Assistant.** The house icon in the header (beside Settings)
  opens *Home Assistant* with three tabs: **Cards** (the card creator, first), **Sensors**
  (§12c) and **Record
  automation** (what §12a sends, and the automation to paste in YAML: a persistent
  notification per record, a comment for a phone).
- **A card** (`ha_cards`, `hacards.py`): id (from the first name, ASCII; it never changes, the
  dashboard names it), name, kind, config (JSON, up to 20 KB). The dashboard holds only:
  ```yaml
  type: custom:trailbook-card
  card: <id>
  ```
  so a change made in Trailbook shows on the dashboard without editing it.
- **Cards tab:** *New card* in the page header (a badge, like Create segment on an activity);
  the page lists a frame for each card made: name (type), a small preview at half size, the
  dashboard text in a grey box with a copy icon inside it (no background), Edit and Duplicate (a new card with the
  same type and settings, named "name copy") (no cards: a short hint). New card and Edit open the
  **creator in a window** over the page (as the workout creator): title (New card / Edit
  card: name), a "Label: value" badge each, the preview under them (it shows every change at
  once: `#/embed/_creator` reads the creator's card), then the buttons: *Delete card* (editing,
  left), *Cancel* and *Create card* / *Save*. Nothing is saved before Create card / Save;
  Cancel or Esc drops the changes. `#/ha/cards?card=<id>` opens that card's window.
- **Theme** (every kind): Light / Dark, the card's own, whatever theme Trailbook or Home
  Assistant shows (a new card starts with Trailbook's; it stays when the type changes). Map ›
  Options › Colours edits the colours of the card's theme.
- **Background** (every kind but Map, which covers its card): Theme / Transparent / Custom colour
  (then a *Colour* badge: a few calm colours per theme or any). Stored as `background`
  (`"transparent"` or `"#rrggbb"`; none = Theme). A colour takes the place of the card's surface,
  Transparent clears the page and its inner cards; the page sends `background` and `scheme` with its
  size, and the Lovelace card gives them to its `ha-card` and frame.
- **Kinds and their settings:**
  - *Map*: People (any, none = everyone), Period (All time or the time filter's last periods),
    Sport (a group), Layer (Heatmap / Explorer tiles / Squares / Cluster), View (where the map
    starts: All routes / Home area: the routes starting in the half-degree square with the most
    starts / Last activity / Fixed place: the preview's view, set with a button), Zoom (Fit to
    the view's routes, or a level 3–16), Colours (the base map's colours for the card's theme,
    the same as Options › Colours), Move and zoom (on / off), Map buttons (on / off), People button (with Map buttons, default
    off: one person or all — the card's people when it has several, else everyone; a card of one
    person starts on them),
    Height (250–800 px), Options (as Map › Options: base map, colours per theme, relief,
    trails, heatmap, explorer tiles; no regions). A new card starts from the Map tab's options.
    **Map buttons**: icon buttons on the right, in the middle, one under another — what the map
    shows (Heatmap, Explorer tiles, Squares, Cluster), the base map, its colours (and People
    when set); each opens a
    list to its left. They change only what the card shows now; opened again it is back to the
    card's settings.
  - *Activity*: Person (or everyone), Activity (latest, 2nd, 3rd latest), Sport, Values (any of
    distance, time, elapsed time, pace / speed, max speed, avg / max HR, ascent, avg power,
    normalized power, cadence, calories, load, training type, in the order picked), Map
    (the route on a map that does not move, on / off; Base map, Colours (default: the route maps' colours of
    the card's theme) and Shading of its own, and
    the base map and colours buttons on it, for the moment, as on the map card),
    Chart (the tile chart of the training type, on / off). The values in an even grid.
  - *Activity detailed*: Person (or everyone), Activity (latest, 2nd, 3rd latest), Sport, Base
    map, Colours (as on the Activity card; base map and colours also as buttons on its map, for the moment), Shading, Route colour (the page's Data:
    single colour, speed, heart rate, power, cadence, altitude, surface, intervals; single
    colour when the activity has no such data). The activity's page as a phone shows it (laid out 420 px wide; the Lovelace
    card zooms it to a wider card, up to 1,6 ×, with CSS zoom so nothing is cut, not while the
    loader shows; a card given a fixed height scrolls inside), dense: the route map on top edge to edge, 5:4 (no Route
    card, no attribution: it covered the scale), then the name, then a small line with the date
    and time (type; person for everyone), then the small cards in rows (the n-th card of each
    column side by side, starting level, small gaps), then the bigger cards and charts clearly
    apart; no header controls, no source files, links do nothing. **Parts**, beside the preview
    (above it on a phone): a tick shows or hides a part (map, name and date, each small card, gear, surface,
    zones, curve, best efforts, description, summary, each chart, segments, laps), its handle moves it (dragged,
    or the arrow keys; the small cards among themselves), the map has its height (120–800 px at
    420 px width; without a choice 5:4), and every chart shown its height (80–480 px, default 240) and
    **Values**: off hides the pills beside the chart and the values above it, for a compact chart.
    The sliders look like the Time filter's (`.slim`: a thin line filled up to a ring). The preview follows at once. The list has the parts of the activity
    shown and always the map; *Show all* adds the others (grey), *Reset* brings back the default: the look above, with
    the charts and their order as the person has them on the activity page. Stored in the
    card's config: `parts` (`order`, `tiles`: the small cards' order, `show`: only what was ticked or unticked) and
    `mapHeight`, `charts` (`{altitude: {height, values}}`, only what was set). With a choice of its own the card's parts stand one under another and the small cards fill the
    rows one after another; a part that is new later takes its default place. A map switched off is not loaded.
  - *Records*: Person, Records (any tables of Statistics › Records, in the order picked: running,
    cycling power, cycling, cycling virtual, walking & hiking, segments), Columns (1–3), Period (all time: the 3 best; a
    period: its best and the best of all time).
  - *Calendar*: Person (or everyone), Weeks (1–6, up to this one), Next week (on / off), Week
    summary (on / off). The Calendar's weeks without its header and panels.
- **The card's page** `#/embed/<id>`: in the card's theme (dark: Home Assistant's neutral greys,
  card `#1c1c1c`, not the app's blue ones), no header, the card's surface, links do
  nothing. While it loads (from the first paint, `html.embed-page`): no header, a clear
  background (the dashboard card's own), the loader in the middle of the whole card. It tells the frame around it its height (`postMessage` `{trailbook: "size", height,
  fill}`): the map fills the card (at least its Height), the others are as tall as they are.
- **The Lovelace card** (`static/ha/trailbook-card.js`, no dependencies) finds the add-on
  (`supervisor/api` `/addons`, slug `trailbook` or `*_trailbook`), opens an Ingress session
  as the add-on's panel does (`/ingress/session`, cookie `ingress_session`) and shows
  `ingress_url#/embed/<id>` in a frame. The cards on the screen load first, the others right
  after them (their page says it is drawn, `ready` in the size message; at the latest after
  4 s, at once when scrolled to). The card's page asks for no update check and draws no New
  tiles. The session is checked (and put in the cookie again)
  before every load of a frame, every 60 s and when the page shows again; a card put back on the
  page loads anew; a refused frame or request (401, the page posts `{trailbook: "auth"}`) loads
  again with a checked, then a new session (3 tries a minute). A card with a fixed height scrolls
  without a scroll bar (and the card's page keeps no room for one): the scrolling box is wider than
  the card, so a bar a phone or tablet draws anyway is cut off, and the frame itself never scrolls
  (`scrolling="no"`). It works wherever Home Assistant opens
  (also remotely and in the app), for **administrators only** (Supervisor API); others see a
  short message.
- **Install** (add-on only, at start; `config.yaml` maps `homeassistant_config`): the card file
  is copied to `/homeassistant/www/trailbook/` when it changed, and registered as a dashboard
  resource `/local/trailbook/trailbook-card.js?v=<hash>` over Home Assistant's websocket API
  (Supervisor proxy, `lovelace/resources` create / update). Dashboards in YAML mode or a failed
  call: Cards shows the resource URL to add by hand. A `www` folder made by Trailbook needs one
  restart of Home Assistant before `/local` serves it; Cards says so.

## 12c. Home Assistant sensors

- The add-on makes sensors for every person who has activities (`hasensors.py`), pushed like
  §12a (`homeassistant.set_state`, so without a unique id: not editable in HA's UI): VO2 max
  running, running and cycling distance of 28 days, running + cycling distance of the year and
  the distance of all activities of the year and of all time. Values and rules: Manual › Sensors.
- **Home Assistant › Sensors:** a card per person, a row per sensor — name, entity id, value,
  an **On / Off** badge; the row's tooltip says what it counts. A sensor is **on when it
  appears** (also when it comes back); only the person switches it off (setting
  `ha_sensors_off`).
- **Added summary sensors:** *Add summary sensor* under each person's table opens a window with three badges —
  Sport (all, then the groups with their types under them as in the Type filter: those the person has
  activities of), Measure, Period — and shows the
  sensor they make (name, entity id, value now) before it is added. The name and the entity id
  come from the choices, by the pattern of the built-in ones; a choice that is on the list
  already, built in too, cannot be added. An added sensor is on, has *Remove* next to On / Off
  and cannot be edited (another choice is another entity). Setting `ha_sensors_custom`: person,
  sport, measure, period. An average or a maximum of nothing measured is `unknown`, a sum is 0. The
  window says when the sensor shows up: within seconds, after a restart of HA within 5 minutes.
- **Activity sensors:** *Add activity sensor* next to it opens the same window with Sport,
  Activity (Latest, 2nd latest, 3rd latest) and Map (On / Off; opens with On). State = the
  activity's name, attributes = its values under Garmin Connect's names (Manual › Sensors), with
  Map also `polyline` ([{lat, lon}]), simplified to fit the recorder's 16 KiB (a pushed state
  cannot mark an attribute as unrecorded). The same choice with and without the map is one
  sensor. No history in the statistics. In `ha_sensors_custom`: person, sport, activity (0–2), map.
- **Metric sensors:** *Add metric sensor*, the third button, opens the same window with one badge,
  Metric: single values the app keeps (`hasensors.METRICS`: fitness, sleep, stress & recovery, body,
  movement, badges), under the names of the pages that show them, only those the person has a value
  of (asked when the window opens). Named and computed as in the app (Manual › Sensors);
  `vo2max_run` is built in, so it is not offered. State = the latest value, attribute `date` = its
  day; history as the other sensors, except a text (HRV status). In `ha_sensors_custom`: person,
  metric. The group **Equipment** has the person's equipment (§12d): the distance of each
  (`equipment.distances`), metric `equipment:<entity>`, saved with the `key` made of the name it had
  (`equipment_<name>`), so a rename keeps the entity; the name shown follows the rename.
  Its attribute `notes_and_service` (always there, empty without entries) is the list of Gear ›
  *Notes and service*, the newest first, up to 13 kB (the recorder drops attributes over 16 KiB);
  adding or deleting an entry sends it at once.
- **When:** after each import run (`cli.cmd_import`), at once after a switch, and every 5 min
  from the API process (new day, edits, deletions, an HA restart). Only changed or lost states
  are sent; removed ones are deleted (`DELETE /api/states/<id>`). What was sent is the setting
  `ha_sensors_sent` (not exported).
- **History:** one value a day into HA's long-term statistics over the websocket API
  (`recorder/import_statistics`, source `recorder`, `mean_type` arithmetic), a calendar year
  per call, only the years that changed and only days before the sensor appeared (`from` in
  `ha_sensors_sent`) that HA has no record of its own of (`recorder/statistics_during_period`: a
  day with any hour but 12:00 UTC is HA's). An entry without `from` was sent by a version up to
  0.3.2, which wrote into recorded days: its jumps are put right once (`_spikes`).


## 12d. Equipment from Home Assistant sensors and Garmin Connect gear

- **Second source: the Garmin Connect sign-in** (§ sign-in, `garminweb.py` kinds `gear`, `gear_use`).
  Each run asks for the gear list, then per gear its own numbers (`/gear-service/gear/stats/{uuid}`:
  distance, activities) and the activities given to it (`/activitylist-service/activities/{uuid}/gear`,
  paged; checked: the count equals the gear's). Once a day (the 3-hour catch-up runs skip it). The
  activity list is read **in small parts**: nothing when the gear's count and distance are as
  before; only the newest pages (the list is newest first) when activities came; all of it when the
  count fell or the distance moved with the same count (a move to other gear changes both of two
  gears), and for gear in use at least every 7 days (`GEAR_RELIST_DAYS`); the day's record is replaced, so an
  activity moved away leaves.
  Read only: nothing is written to Garmin. In Gear › Equipment a gear is **added by hand**
  (Options › Add, `gear:<uuid>` in the `equipment` setting) unless a Home Assistant sensor with
  the same `gear_uuid` already brings it: then it is **one item** and Garmin's numbers win
  (distance, activities, limit, retired, and the use and pairing from its activities, mapped by
  `garmin_activities.trailbook_id`); without the sign-in, or when it fails, the sensor alone
  works as before. A gear of the sign-in alone needs no Home Assistant (Windows, Docker): the tab
  shows when `GET /api/info` has `ha` or `gear`. A small icon per source in the table (Home
  Assistant, Garmin Connect). The limit and the date of retirement are shown as information.
- **Retired** (Equipment): the same toggle, look and Options row as in Electronics. Garmin's
  retirement is the default; the person's choice wins over it and is kept only where it differs
  (`ui_settings` key `equipment-retired`, {key: true | false}). Nothing is sent to Garmin.

- **Gear › Equipment** (`equipment.py`, add-on only): shoes, bikes and the like, each a Home
  Assistant gear sensor of a Garmin Connect integration (a distance with `gear_uuid`; the
  attributes give activities, time, limit and retired). Only these are offered to add — not the
  other distance sensors; one added before stays. Options names the integration
  (cyberjunky/home-assistant-garmin_connect, with a link), so it is clear where the sensors come
  from. Picked, named and typed per person (`ui_settings` key `equipment`:
  `[{entity, label, kind?}]`). A set `kind` gives the drawing and the sport paired (shoes: on
  foot; bike, e-bike, trainer: cycling; equipment: found out).
- **Read on demand, nothing in the background, kept in the database:** the states over the REST API and the daily
  change over the websocket (`recorder/statistics_during_period`, `state` and `change`, in km;
  the change is the difference of the states, as HA's own takes a large fall for a new meter) when the page
  or its activities are asked for and what is kept is 3 hours old: the states (one call for all
  of them) and the last 90 days of the statistics, where new activities and changes show
  (further back when the last answer is older, so no gap stays). The whole history is read once,
  for a sensor new here. Everything read is stored (schema v49: `equipment_states` the last state
  with a value of each distance sensor, `equipment_days` a row per sensor and day,
  `equipment_sync` when they were asked for), so it survives restarts and goes into exports.
  Nothing kept is replaced by nothing: a sensor unknown, unavailable or gone keeps its last
  value and attributes, days read are put over the kept ones, and without an answer the kept
  data is used (asked again after 2 min, also with nothing kept yet, so a silent HA is not
  waited for by every request; a picked sensor without a value too). Nothing is
  deleted when a sensor is removed in Options. No integration of its own:
  `homeassistant_api: true` is enough. The activity list and an activity run in a worker
  thread, so their equipment filter never holds up other requests.
- **Pairing** of each growth with activities, after the falls are taken back (an activity moved
  to other gear in Garmin Connect, followed up to 60 days): worked out on every read over the
  whole kept history, the pairs themselves not stored. Rules: Manual › Gear › Equipment.
- **On the activity page** the paired equipment follows the devices in the Gear tile (drawing,
  name, kind; in its person's own view a link to its activities). Asked apart
  (`/activities/{id}/equipment`), so the page does not wait for Home Assistant.

---
---

Notes and service (`gearnotes.py`, table `gear_notes`, `/api/gear-notes`): a wrench badge in
the Electronics and Equipment tables (before Retired) opens a window with the entries of that
device or equipment: Date, Use up to that day (time for a device, km for an equipment), Use
since, Note; a row below adds one (date can be chosen). Notes and service events are one
list. The badge is marked when there are entries, with their number as a small superscript.

## 12e. MCP: read-only access for an AI assistant (Health can be written, §12g)

Package `trailbook/mcp/`. An assistant (first target: **Claude Desktop** on a computer in the
local network, free plan) asks Trailbook for the data; Trailbook computes, the assistant
interprets. No model is called by Trailbook, no new dependency, nothing runs when idle.

- **Off by default.** Settings › MCP: On / Off, what each person shares (nothing at first; see
  *Data groups*), a warning that the data leaves the private environment, the address, the token (hidden until *Show token*; *New token* ends the old one and
  every download link), *Download extension*.
- **Port note (Home Assistant app):** *On* first shows, in bold, that the port is closed and
  where to enter it; MCP is switched on (and the address and token appear) only after **OK**.
  The note stays, in bold, above the token. An MCP already on is not asked again.
- **Transport:** `POST /mcp`, MCP Streamable HTTP with plain JSON answers, no sessions, the
  initialize-handshake revisions (2024-11-05 … 2025-11-25). A client of the stateless
  2026-07-28 revision gets an empty `400` for its probe and falls back. Tools only.
- **Access:** `Authorization: Bearer <token>`; requests with an `Origin` header (web pages)
  are refused. Every tool checks the person, also behind `activity_id`, `planned_id` and
  `file_id`, and on every record joined to them (files, Garmin summaries: a duplicate of a
  shared recording links one person's file to another's activity). A call runs on one
  database snapshot and only while its token is still the current one. The token is a
  transient setting: never in an export, new after a restore.
- **Not encrypted:** plain HTTP, meant for the owner's own network (a certificate for a
  local address would have to be trusted by Claude Desktop by hand); the settings page and
  the app's docs say so.
- **Files:** given out only from inside the archive or the watched folder (links resolved),
  only FIT / GPX / TCX content, at most 40 MB (checked while reading, also unpacking ZIP
  and gzip), one large read or decode at a time. Import error texts are not passed on.
- **Read-only by construction:** a separate SQLite connection opened with `mode=ro` and
  `PRAGMA query_only`. Tools use stored data and compute in memory: Home Assistant, Garmin,
  weather or map servers are never asked, no cache is filled (`equipment.stored`,
  `together.between`).
- **Where it answers:**

| Version | Address |
|---|---|
| Home Assistant app | own port **8100**, which serves only `/mcp` and its download links (`mcp.web.PortGuard`, `TRAILBOOK_MCP_PORT`). **Closed by default** (`8100/tcp: null`): the person enters 8100 under Configuration › Network; clearing it closes it again. The app stays behind Ingress |
| Docker | `/mcp` on port 8099, beside the password login (own token); 8100 works too when published |
| Windows app | `http://127.0.0.1:<port>/mcp`, this computer only, while Trailbook runs; the port differs when 8099 is taken |

- **Claude Desktop extension** (`GET /api/mcp/extension?url=`): `trailbook.mcpb`, a manifest
  and `bridge.js` (Node's standard library, Node ships with Claude Desktop) that passes the
  stdio messages to the server. It asks for the address and the token; the token is not inside.
- **Data groups** (`access.GROUPS`, setting `mcp_persons`: person → groups), each switched on
  its own per person; a person with none is not visible. **Health** (§12g) is a pick list:
  Off / Read / Write / Read + Write, off by default (groups `health`, `health_write`; the only
  group that can be written, in two steps with a preview).

  | Group | What it gives |
  |---|---|
  | Activities | activities, records, training, plans, equipment, activity files; load, fitness / form, VO2 max, endurance, FTP, thresholds, race predictions |
  | Sleep | nights, night metrics, HRV, Body Battery at wake-up and charged, skin temperature, sleep files |
  | Travel | `get_travel`: Google Maps Timeline per day (ways, km, towns, countries, home / work); no coordinates, routes or place ids |
  | Fitness | recovery and readiness, stress, resting heart rate, steps, calories, daily Body Battery, weight and body composition, scales, monitoring and weight files |

  A tool of one group is listed only when someone shares it; tools over several groups check
  every metric, activity and file (HRV in `get_recovery` needs Sleep, its activities
  Activities). A file of an unknown kind needs Activities, Sleep and Fitness. A list saved
  before there were groups counts as Activities, Sleep and Fitness (not Travel).
- **Tools** (25): `list_people`, `get_health_trends`, `get_daily_context`, `get_travel`, `get_sleep` (the
  nights of a period as on Sleep list; one night with its score parts, HRV, Body Battery,
  curves and, from the Garmin Connect sign-in, the stages in time and the respiration and stress
  curves), `get_data_coverage`, `get_recovery` (readiness, HRV, Body Battery, stress per day; one
  day with the parts of readiness, hour by hour curves, steps by quarter of an hour and the
  day's activities), `get_training_status` (Garmin's status, acute / chronic load, load
  balance), `get_fitness_markers` (Garmin's VO2 max, endurance score and level, FTP, lactate
  threshold, race predictions), `get_training_summary`, `search_activities`, `get_activity`,
  `compare_activity_sets`, `get_records`, `get_equipment_usage`, `get_training_calendar`,
  `suggest_training`, `get_plan_adherence`, `evaluate_goals`, `correlate_metrics`,
  `analyze_event_response`, `compare_people`, `list_source_files`, `inspect_fit`,
  `download_activity`. Calculations: `docs/MANUAL.md` › MCP.
- **Night metrics** (`garmin_sleep`, the day of waking up): sleep time, need and balance,
  score, stages, awakenings, bedtime and wake-up (hours from midnight), naps, stress, heart
  rate, respiration and SpO2 of the sleep, skin temperature change, HRV, Body Battery at wake-up and
  charged; usable in
  every tool that takes daily metrics.
- **Extended metrics** (`mcp/garminext.py`, from the Garmin Connect sign-in `garmin_web_data`
  and the daily summary; usable in every tool that takes daily metrics; no sign-in = not
  measured): `training_readiness`, `recovery_h`, `stress_rest_min` / `_low_` / `_medium_` /
  `_high_min`, `stress_max`, `garmin_vo2max_run` / `_ride`, `acute_load`, `chronic_load`,
  `load_ratio`, `load_aerobic_low` / `_high`, `load_anaerobic`, `endurance_score`, `ftp_w`,
  `lt_speed_ms`, `lt_hr`, `race_5k_s` / `_10k_` / `_half_` / `_marathon_s`. They count on the
  day Garmin was asked (a snapshot); the thresholds and race predictions on the day Garmin
  gives for them. Source `garmin_connect_extended`.
- **Common contract:** answers carry the period used, the day rule, units, sources and
  coverage; null = not measured; estimates and forecasts are named; aggregates and rankings
  use every matching record (activities excluded from statistics are left out of them), lists
  and samples come in pages; an answer over 90 000 characters is refused with a request to
  narrow it; no server paths, only file names.
- **Downloads:** `GET /mcp/file/<ticket>`: signed with the token, 30 minutes, bound to the
  record's owner and identity (SQLite may give an id again); the person is checked again.
  Making a link reads only the start of a file. The link's address is the one the request
  came to.
- Not done yet: `docs/TODO.md`.

## 12f. Indoor conditions from Home Assistant sensors

`room.py`, only in the Home Assistant app. One set of sensors for the home (setting `room`):
temperature, humidity, CO₂, PM2.5, PM10, NO₂, O₃, SO₂, CO, each optional, any combination.
Offered: `sensor.*` with the matching device class and `state_class: measurement` (only those
have long-term statistics). Settings › General › **Temperature and air sensors**: one badge
per field Home Assistant has a sensor for, **Activity types** (indoor types; default treadmill
run, indoor ride, virtual ride, indoor row) and **Save**. Saving asks **All history** (every
activity is read again, as far back as the statistics go) or **From now on** (only activities
added after that, whatever their date).

Per activity (`activity_room`, schema v60): the mean over its time from five-minute statistics,
else hourly ones; nothing when the person's Google Timeline puts them more than 300 m from home
(no history of that time = at home). Read 15 minutes after the activity ended (a sensor with
only hourly statistics: two hours): when it is opened or by a background task (200 at a time). What was read is never replaced by an empty answer.
`GET /api/room`, `PUT /api/room` (`sensors`, `types`, `history`),
`GET /api/activities/{id}/room`.

Activity page: a badge like the weather one (temperature range, CO₂, European AQI,
what there is; humidity in the temperature tooltip) with the indoor meter under it (runs and rides). With a route: on the map, above
the Virtual label. Without one: the **Indoor conditions** tile under the heart rate zones. Kept
data shows outside Home Assistant too (a restored backup). Formulas: Manual › Indoor
conditions.

On an activity, hovering a tile title whose content is not obvious says what it shows and where
it comes from (`TILE_TIPS`, like the Sleep tiles).

## 12g. Health (personal medical log)

A tab of its own, **Health**, right after Wellbeing (one person; not with a pair). A medical log
kept by hand, by pasted JSON and by an AI assistant over MCP. Trailbook stores and
shows; it never interprets (no diagnoses, no advice). **Phase 1 is described here; phases 2–3
are at the end.** Blood pressure and weight are Wellbeing metrics already and are **not**
duplicated here.

### Layout
Header (§10 Page structure), the same on both pages: title, then **Time** (All time on every
visit, fixed — decided with the owner; the slider spans the person's entries), **Type**
(the Activities checkbox panel: group heads with counts, leaves with icons; visits by area —
*Doctor visits › Orthopedics*, *Dentistry* — tests by kind, then *Vaccinations* and
*Infections, illnesses, injuries*; URL `htypes` = leaves like `visit:orthopedics`,
`test:blood`, `vaccination`, `illness`), **Add** (an `opt-panel` of rows with a hint and a badge:
*Form*, *JSON*, *AI prompt*); on the List also **Group related** (Off | On, URL `hgroup=on`: what belongs to an illness is shown under it, indented, with a connector line, ordered by date among themselves); at the right the switch **Overview** · **List**. An entry page has **Add file** next to *Edit* (a small window: drop or *Browse*); the *Teeth* cards show the date of the state. No other header
badges. What waits for review (proposed catalog items, unclassified results) is a **To review**
card at the top of List, not a badge. **List** is the Activities table (date, type with icon,
area, doctor, place, summary, files, delete; sortable); a row opens the **entry page** (`#/health/entry/<id>`, like an activity: Edit in the header, Previous / Next at the right; cards: first the type (icon and name in capitals, then *Visit date* / *Results date*, *Added date*, *Last revision*), *Doctor and place* (with how many visits there), *Attachments*; then *Reason*, *Findings*, *Recommendations* in one row, notes, *Results*, one row of **tiles of the parameters read more than once** (the current value, a mini plot of the readings around it with the printed range, the previous and next reading as links; a qualitative parameter is a row of dated chips instead), *Teeth* and dental records, related; no big Entry card). The timeline sits in one
card. Forms and windows reuse `wo-dialog`, `wo-board` and `wo-field`; icons are drawn like the
activity icons (`HE_ICON`, 24 px grid, 2.1 stroke, a few solid parts). A form has no title
field: the stored title is derived (area, kind, vaccine, or the illness's symptoms).

### Entry types
| Type | Time | Planned | Notes |
|---|---|---|---|
| Doctor visit | a day | yes | area (specialty), doctor, facility and its address, reason (only when stated or plain from the text), findings, **recommendations** (referrals always as the last lines, each starting `Referral: `); dental visits carry **procedures** (below) |
| Procedure | a day | yes | a surgery or other procedure (septum, mole removal, tonsils, appendix): **exactly the fields of a doctor visit**, no more; own colour and timeline row; a visit and a procedure can be changed into each other (app and MCP `update_health_entry`), no other type change |
| Test / exam | a day | yes | a test kind and its results (below) and / or a descriptive exam; an **open referral** for a test is a planned test (date of the referral, its code or validity in notes) |
| Vaccination | a day | yes | vaccine, target disease, dose number, batch (optional), **next dose due**: creates a planned vaccination entry |
| Infection / illness / injury | a day, or start … end (no end = a single occurrence, e.g. a flu from that day) | no | name, body area, notes; an **episode** |

**Who and where** (all types but illness): `doctor` = title and full name as printed ("lek. med. Jan Kowalski"; no licence number), `place` = the facility (the branch, not the owner company), `place_address` = its address when the document gives one. Never stored: the patient's name, ID or insurance numbers, birth date, home address.

*Planned* = a date in the future or the flag `planned` (a done entry is the same entry with
`planned` cleared: *Mark done*). A planned visit, test or vaccination may have **no date yet** (`date_tbd`, form: Planned › *Yes, date to be set*): it is listed with "date to be set" and sits at today; *Mark done* makes it today. **Episodes**: a visit or a test may point at one illness /
injury entry (`episode_id`); the illness card lists the entries pinned to it. Any entry may belong to an illness, **a doctor visit or a procedure** (a preventive test to the visit that ordered it; a histopathology result to the surgery; a visit to another visit; form field *Belongs to*, MCP `episode` {title, date}); an illness only to another illness. Pinning to itself or in a circle is refused.

### Catalog (open, in the database, seeded, then grows)
Everything below is data in the database, not code; a seed (migration) fills it and users and
imports extend it. Nothing is hard-coded in the UI except the icons of the kinds.
- **Test kinds** (`health_kinds`, each with its own icon in the app's line icon set in
  `preview.js`): blood, hormones, urine, imaging, ECG / cardio, functional, endoscopy, microbiology, stool, other.
- **Areas / specialties** (`health_areas`): orthopedics, cardiology, neurology, endocrinology,
  dentistry, … (seeded; open).
- **Parameters** (`health_params`): stable `code` (lowercase `a-z0-9_`, e.g. `ldl_cholesterol`,
  immutable), name, kind, area, canonical unit, `value_type` (`numeric` | `text` |
  `qualitative`), aliases (names as printed on documents, other languages), unit conversions
  (`from unit → factor / offset to the canonical unit`), default reference range (optional).
- **Descriptive exams** (imaging and the like): `modality` (X-ray, MRI, CT, ultrasound, …),
  `region` (body region), `side` (`L` | `R` | `both` | none), plus findings text. They have no
  parameters; they link by *modality + region + side*.
- **Growth rules.** A name or code the catalog does not know comes in as a **proposed**
  catalog entry (`status = proposed`) only when its code follows the strict rule; an item that
  cannot be classified at all is stored as **unclassified, to review** (raw name, value, unit
  kept). Review panel actions: **Accept** (as is or edited), **Edit**, **Merge into…** (picks
  an existing parameter; the proposed name becomes an alias of it and its results move over).
  Accepting never deletes results; an empty answer never overwrites stored data.
- **Series and links.** Results of one parameter form a series (by `code`); imaging links by
  modality + region + side; everything links by area (and by episode).

**Summary** (`summary`, every entry, optional): what the entry is about in at most 6 words; the List shows it
(falls back to a text made from the entry). The AI prompt asks for it.

### Names and groups
A test belongs to a **group** (its *kind*: blood, hormones, urine, stool, microbiology, serology,
imaging, …; predefined, the AI picks one) and each catalog parameter lives in a group. Names are
the **standard international names** (English; Latin for organisms), the way a laboratory
dictionary such as LOINC names the component, never the language of the document: `name` is that
name, `printed` the name as the document prints it (kept as an alias, so the next document with
the same wording matches). Names are never stored in capitals (`tidy`: *HEMOGLOBIN* →
*Hemoglobin*, doctors and places in Title Case; acronyms of up to 5 letters stay). A name the
catalog does not know leaves the result *unclassified*; on the entry page the person assigns it
to a parameter **of the entry's group**, or adds it to that group with one click (*Add as new*:
code made from the name, unit from the result). There are no LOINC codes in the catalog: the standard names and the printed-name aliases do the matching (decided with the owner).

### Results and units
A numeric result stores **value + unit as on the document** (`value`, `unit`) plus the value
converted to the canonical unit (`value_canon`) by the server; the original is always kept. A
unit without a known conversion keeps `value_canon = NULL` and the result is flagged *unit to
review*. Optional per result: reference range as printed (`ref_low`, `ref_high`, `ref_text`),
a flag (`low` / `high` / `normal` computed from the range when both numbers exist, else as
given), a comment. Qualitative values (`negative`, `positive`, `trace`, …) and text values are
stored as text.

### Data model (migration appended to `db.MIGRATIONS`)
```
health_kinds(code PK, name, icon, sort)
health_areas(code PK, name, sort)
health_params(code PK, name, kind, area, unit, value_type, ref_low, ref_high,
              status /* accepted|proposed */, created_at)
health_param_aliases(alias PK /* lowercase, folded */, code)
health_param_units(code, unit, factor, shift, PK(code, unit))    -- unit → canonical unit
health_entries(id PK, person_id, type /* visit|procedure|test|vaccination|illness */, date, end_date,
               planned, area, kind, title, doctor, place, place_address, reason, findings,
               recommendations, notes, summary,
               episode_id /* → illness entry */, modality, region, side,
               vaccine, disease, dose, batch, due_entry_id /* the planned next dose */,
               source /* manual|json|mcp */, review /* NULL|unclassified */,
               import_key, created_at, updated_at)
health_results(id PK, entry_id, code /* NULL = unclassified */, raw_name, value_num, value_text,
               unit, value_canon, ref_low, ref_high, ref_text, flag, comment)
health_dental_codes(code PK, scope /* surface|tooth */, group /* state|mark */, name, color,
                    sort)                                  -- the catalog of §Dental chart
health_dental(id PK, entry_id, tooth /* FDI 11–48 */, surfaces /* subset of "MDOBL" */,
              code, material, note, baseline /* 1 = state as of */)
health_files(id PK, entry_id, name /* original file name */, ext, size, mime, created_at)
```
Indexes: `health_entries(person_id, date)`, `health_results(code)`,
`health_entries(person_id, type, date)`. Duplicates (JSON import, MCP): same
**person + date + code + value + unit** (tests, per result; value and unit ignoring case,
`1,0` = `1`), person + date + type + title (other types). A result whose parameter has another
value stored that day (a second measurement, a correction) is stored, the entry marked `review`.

### API (`/api/health/…`, `person` as everywhere)
| Method | Path | Purpose |
|---|---|---|
| GET / POST | `/health/entries` | List (filters `types`, `kinds`, `picks` = Type-filter leaves, the Time filter `from` / `to` / `last` / `years`; an illness counts by its whole duration) with `span` (first / last day, years) / create (409 when already stored) |
| GET / PUT / DELETE | `/health/entries/{id}` | One entry with results, dental records, files, pinned entries / replace (files stay) / delete (files go too) |
| POST | `/health/entries/{id}/done`, `/confirm` | Mark a planned entry done / mark an entry flagged for review as reviewed |
| POST | `/health/entries/{id}/files` | Upload: the file is the request body, `name` the file name (any file, ≤ 50 MB) |
| GET / DELETE | `/health/files/{id}` | Serve inline / delete |
| PUT | `/health/entries/{id}/files-note` | `{text}`: where files kept outside the app are; empty removes it |
| GET | `/health/catalog` | Kinds, areas, parameters (aliases, units), dental codes, the review lists, counts per type and kind |
| POST / PUT | `/health/catalog/params`, `/health/catalog/params/{code}` | Add / edit a parameter |
| POST | `/health/catalog/params/{code}/accept`, `/merge` | Accept a proposed parameter (optionally edited) / `{into}`: it becomes an alias, its results move |
| POST | `/health/results/{id}/assign` | `{code}`: an unclassified result gets a parameter (its name becomes an alias) |
| POST | `/health/import/preview`, `/health/import` | JSON (schema v1) → per entry `new` / `duplicate` / `review` / `invalid` with reasons, nothing stored / store `{doc, only}` (the entry numbers to import) |
| GET | `/health/series?code=`, `/health/prompt` | The results of a parameter in its canonical unit / the generated AI prompt (text) |

### JSON schema v1
One object; the AI prompt (below) tells the assistant to return exactly this and nothing else.
`schema_version` is required (`1`). Dates `YYYY-MM-DD`. Unknown fields are refused in the
preview (listed, nothing guessed).
```json
{
  "schema_version": 1,
  "entries": [
    {
      "type": "test",
      "date": "2026-03-14",
      "planned": false,
      "title": "Lipid panel",
      "kind": "blood",
      "area": "cardiology",
      "doctor": "lek. med. Jan Kowalski",
      "place": "Lab name, branch",
      "place_address": "1 Example Street, Town",
      "episode": null,
      "notes": null,
      "results": [
        { "code": "ldl_cholesterol", "name": "LDL cholesterol", "value": 3.1,
          "unit": "mmol/L", "ref_low": null, "ref_high": 3.0, "ref_text": "< 3,0",
          "flag": "high", "comment": null },
        { "code": null, "name": "Anti-XYZ", "value": "negative", "unit": null }
      ],
      "exam": null,
      "files": ["lipid-panel.pdf"]
    },
    {
      "type": "test", "date": "2026-02-02", "kind": "imaging", "title": "Knee MRI",
      "area": "orthopedics",
      "exam": { "modality": "MRI", "region": "knee", "side": "L", "findings": "…" },
      "results": []
    },
    {
      "type": "visit", "date": "2026-04-20", "area": "dentistry", "title": "Check-up",
      "doctor": "lek. stom. Jan Nowak", "reason": null,
      "recommendations": "Replace the filling in 47 at the next visit.",
      "dental": [
        { "tooth": 16, "surfaces": "OD", "code": "filling", "material": "composite" },
        { "tooth": 26, "surfaces": "", "code": "crown", "material": "ceramic" },
        { "tooth": 36, "surfaces": "", "code": "root_canal" }
      ]
    },
    {
      "type": "vaccination", "date": "2026-05-10", "title": "Tetanus",
      "vaccine": "Td", "disease": "tetanus", "dose": 2, "batch": null,
      "next_due": "2027-05-10"
    },
    { "type": "illness", "date": "2026-01-05", "end_date": null, "title": "Sprained ankle",
      "area": "orthopedics", "notes": null }
  ]
}
```
Rules: `code` null = the server matches `name` by alias, else proposes a catalog item (strict
code rule) or marks the result unclassified; `value` is a number or a string; `kind` and `area`
must be catalog codes (unknown → proposed / to review in the preview); `planned` defaults to
false; `episode` = the `title` + `date` of an illness entry in the same JSON or the stored one;
`files` lists file names that the user attaches in the preview (matched by name, or by the
**Entry: …** badge on each dropped file when the JSON holds several entries); `import_key`
is computed by the server (`person + date + code`, §Data model).

### AI prompt (**Copy prompt**)
Generated by the server from the **live** catalog (`/api/health/prompt`): the role (extract,
do not interpret), the schema v1 above with the example, the list of kind and area codes, every
parameter with code, canonical unit and aliases, the unit and flag rules, the dental notation
(FDI numbers, surfaces M D O B L), "return only the JSON, no comments, no extra fields,
`null` for what the document does not say, never invent a value". It carries `schema_version`;
a changed catalog changes the prompt.

### Eyes card tags
Each field of the Eyes card reads one parameter (`sphere_od` … `iop_os`). Its **tag** is a
built-in synonym (`sph|cyl|ax|va|iop` + `od|os`), listed at the top of *Test names*: lit when a
test of the person has it, else a badge that gives it to a test chosen from a list. Only an eye
measurement of their own can take a tag, and not while another of their tests holds the field.
Giving a tag moves **that person's** results into the field's parameter; removing it (× on the
test's row) moves them into a test of their own. The catalog is shared, so names, comments and
synonyms move along only when nobody else uses the parameter (else the removed test is named
"… (not on the card)"). Codes do not change, so the MCP and the AI prompt need nothing new. A
rename cannot join two parameters the app knows; built-in synonyms left on another known
parameter by such a join return at start (`health.seed`).

### Attachments
Any file, at most 50 MB each (a choice with a larger one is not taken at all). Images, PDF and DICOM are recognised by content and shown, a ZIP is opened for the pictures in it (by its `.zip` name), everything else is only downloaded. Stored in
`<data>/health-files/<person>/<entry id>/<file id>.<ext>` next to the database; the folder is
in `backup.EXTRA_DIRS`, so Settings › Backup (export / restore) covers it. The original name
is kept in `health_files.name` (never in the path); images and PDF are checked by signature, not by
extension; files are served only through `/api/health/files/{id}` after the person check.
Deleting an entry (or a file) deletes the files from disk; the Storage table in Settings › General
gets a *Health files* line. UI: on the entry page's Attachments card image **thumbnails** (click: the
picture viewer), **PDF** in a window with *Open in a tab*, a **drag-and-drop zone** on the card, the same
zone in the manual form and in the JSON import preview.

**Files kept outside the app** (e.g. a CT scan on a home server): `health_entries.files_note`, one
text per entry (up to 1000 characters; quotes around a copied path are taken off), not for an
illness. Only the text is stored: nothing at that place is read, copied, moved or deleted, no
sign-in is kept, and a backup holds the text, not the files. A browser gives a page neither the
path of a chosen file nor a link into Explorer, so the person pastes the path (Add files, the
field under the drop zone) and copies it from the entry: a row on the Attachments card like a
file's (tooltip: how to open it; View, see the picture viewer; Copy; Remove). It counts as one file for the paperclip of the
list. An edit of the entry that does not send `files_note` keeps it.

**Picture viewer** (`dicom.js`; everything is read and drawn in the browser, nothing is converted
or unpacked on the server). DICOM is recognised by content (`DICM` at byte 128; files stored
earlier when their entry is opened).
- **Stack:** the images and DICOM files of an entry together, ordered by name; a slider, ‹ ›, arrow
  keys and the wheel page through it. A file with many frames takes that many places.
- **ZIP:** its own stack: DICOM by series number and instance number, then the other images; a
  *Series* badge when there is more than one. Other files in it are skipped; encrypted entries
  too; more than 4 GB unpacked or 5000 files is not opened; a file is unpacked only when shown. One ZIP of slices is the way to
  keep a CT series within the 50 MB limit.
- **Mouse:** left drag moves, right drag sets brightness and contrast (grey DICOM; kept while
  paging pictures with the same defaults), the wheel pages (Ctrl: zoom; one picture: zoom),
  Reset. Touch: drag moves, no brightness.
- **Full screen:** fills the window, and the screen where the browser allows it.
- **Files kept outside the app:** the eye button of the saved location opens the system's file
  window; the chosen ZIP, or DICOM files and images, are read by the browser only (nothing is
  uploaded or stored; no Download). A browser cannot open that window at the saved path.
- Always shown under the picture: *Not for diagnosis. A simple preview, not a medical device.*
- **DICOM shown:** uncompressed little endian, JPEG Lossless (own decoder), JPEG 2000 (OpenJPEG
  as WebAssembly in `static/vendor/`, about 320 kB, fetched only for such a picture) and 8-bit
  JPEG; JPEG-LS, RLE and big endian say so. No 3D, no reslicing.

### Overview
Top to bottom, one card each, one left and right edge (CHARTS.md):
1. **Timeline** — time across, the period of the Time filter; a row per entry type (visits,
   procedures, tests, vaccinations, illness). An entry = an icon in the app's line SVG set in `preview.js`:
   visit by its specialty (area; the stethoscope when it has none), procedure (scalpel), vaccination (syringe), test by kind (blood drop, hormone, urine cup,
   scan, ECG line, gauge, endoscope, flask), planned = **dashed outline**, **paperclip** badge
   on an entry with attachments, illness / injury = its icon **at the start**, and when it lasted, a
   barely visible dashed capsule to its end. Hover: a tooltip with the title and date; click: opens the entry.
   Icons that would touch go side by side when they fit, else one under another, up to 4 rows for visits, 3 for tests, 2 for procedures and 1 for vaccinations and illnesses; past that they overlap, spread over all rows (at least 2/5 of each circle stays visible). The timeline has an x axis line, and a vertical line at the pointer with the exact date on the axis (over an icon: from under it down; always behind the icons).
   Five colour groups everywhere: visits teal, procedures purple, tests blue, vaccinations yellow, illnesses and
   injuries orange.
   The timeline is as wide as the screen and scrolls only for histories over ~4 years.
   Overview and List open on the last 6 years (all time when the record is shorter); the Time panel of Health also offers 6 years, and All time stays as chosen (`last=all`). Dragging with the mouse across the timeline (not from an icon) zooms into those days (at least two weeks; the other cards do not change), with the Reset button of the charts in its top right corner. Icons that overlap because their kind has no more rows are kept at least 15 px apart. Hovering an entry that belongs to an illness (or the illness) draws thin right-angle lines from each related entry to the illness, behind the icons. Hovering any icon dims every icon not related to it. Under it three cards: **Visits by specialty** (ranked bars by area), **Illnesses and injuries
   per year** (stacked filled areas, bottom to top: other specialisations, general practice, orthopedics; no legend and no names on the chart, the tooltip names them) and **Doctor visits per year** (columns). On the timeline an illness of orthopedics or general practice shows that area's icon, the others the illness icon.

   The Edit window of an entry has **Delete** on the left of its foot (asks first; then back to where the entry was opened from).

   **Test names** (a badge in the header of Overview and List) opens a window with a table of every measured name of the person, alphabetical: name (editable), count, results (date, value, unit; each opens its entry) and comment (editable). Saved on leaving a field (`GET` / `PUT /api/health/names`). A new name changes all results of the parameter; a name another parameter is called now puts the two together (the code the app ships with stays); aliases do not count, and the new name becomes this parameter's alias. Under each name are its aliases (removable unless built in; `PUT` with `remove_synonym`), and a chart icon marks a test with two or more numbers. A comment (`health_params.comment`) takes the place of the MedlinePlus description beside a result. The catalog is shared by everyone, so names and comments are too.
2. **Dental chart** (below).
3. **Entries per period** — stacked columns of visits, procedures, tests, vaccinations and illnesses per
   day, week, month or year (the unit follows the range, as Travels › Overview); the usual height grip; key figures
   on the right.
**Health in other modules** (`GET /api/health/brief?from&to`: the done entries that overlap a period, an illness over its whole duration): *Fitness* › *Fitness and fatigue* and *Wellbeing* › *Stress & recovery* › *HRV* show a second strip of icons under the axis (under the sport icons on Fitness): an illness on the day it began and a procedure, each a link to its entry; the strip exists only when there is something in the period. HRV's strip also has a plane on a day with flights of 3 000 km or more together (`recovery.js` `RC_FLIGHT_KM`), a link to that day in Travels; icons closer than 20 px share one with a count, a click lists them. *Fitness* › *Monotony and strain* has the same strip with illnesses and injuries only (Foster's outcome; a procedure is planned), and its text says how high strain was in the 10 days before each; the texts under Fitness and fatigue and Form name an illness or injury during a break (MANUAL › Chart summaries). *Travels* › a day › *Activities and sleep* lists every visit, procedure, test, vaccination and illness of the day (an illness on each of its days) in the same form as the activities.

4. **Teeth** and **Eyes** appear below *Entries per period* when they have data. Eyes shows two circular diagrams (OD and OS) with the recorded cylinder axis drawn as a meridian. Sphere, cylinder, visual acuity and intraocular pressure sit below each eye. Each reading links to its exam and shows its date and previous reading on hover. The data comes from `GET /api/health/eyes?upto=`. On wide screens Eyes shares the row with Teeth when both have data, or with *Test results* when only the eyes have data. On narrow screens the cards stack.
5. **Test results** — one numeric parameter with at least two readings (a *Parameter* badge at
   the right of the head picks it; kept while on the tab): a line with a dot per reading (click
   opens the entry), a fine dense grid in both directions, and the range printed with each reading as one neutral grey band
   that steps where the range changed (no grades; one colour as the tiles of an entry; Manual › Health). The usual height grip. Qualitative results are not charted.

The timeline scrolls sideways when its entries would crowd one another (up to 12 times the
screen width), the row names staying on the left.

### Dental chart
The *Teeth* card of a dentistry visit shows the teeth as of that visit (`GET /api/health/dental?upto=`):
for every surface the latest record, tooth marks (crown, implant, missing, to extract, root
canal…) on the crown or the root; the teeth treated at this visit have a frame. FDI numbers,
upper jaw above, lower below, roots drawn towards the outside; no legend: pointing at a tooth shows its records and visits, pointing at a record in the table lights its tooth and surfaces (and the other way round). The dental codes (37: states of a surface and marks of a tooth, each with a short description shown as a tip in the records table) are seeded by `health.seed`; a code added later reaches every database at the next start.

### List
Newest first (planned on top, dashed): one **entry card** each — type icon, date, title, area
and kind badges, planned / *from AI, to review* marks, the results as a compact table (flag
coloured, series sparkline optional later), findings, files (thumbnails / tiles), pinned
entries of an episode, **Edit**, **Mark done**, **Delete** (plain text buttons in the card's
options panel). Filters are the header badges. A result row links to its series.

### Manual form
A panel in the style of Map › Options: type (badge + pick list), date, planned, title, area,
kind, then the fields of the type; for tests rows of *parameter · value · unit* (parameter
picked from the catalog or typed: unknown ones go to review), for dental visits rows of
*tooth · surfaces · state or mark*; a file drop zone; **Save**. The same validation as the JSON
import; the entry goes through the same *new / duplicate / to review* check.

### Dental chart
FDI numbering in two rows like a dentist's chart: upper 18 … 11 | 21 … 28, lower 48 … 41 |
31 … 38. Each tooth is own SVG in the app's style (not a copy of a picture): a **crown in
occlusal view with five surfaces** (mesial, distal, occlusal / incisal, buccal, lingual) over
its **root outline** (1, 2 or 3 roots by position). The owner's legend is stored as catalog
codes (`health_dental_codes`, table below), never as strings in the UI; names are English, Polish
through translations. Colours are the owner's (tokens in CSS, light and dark).

**States** (`scope = surface`: colour of one surface; `scope = tooth`: the whole tooth / roots):

| Code | Colour | PL |
|---|---|---|
| `caries` | red | próchnica |
| `filling` | green | wypełnienie |
| `needs_endo` | light beige | do leczenia endodontycznego |
| `root_canal` | yellow-green (roots) | leczony endodontycznie |
| `resected` | grey-blue | po resekcji |
| `in_treatment` | pink-violet | w trakcie leczenia |
| `sealant` | yellow | lak szczelinowy |
| `observe` | orange | do obserwacji |
| `non_carious_defect` | blue | ubytek niepróchnicowy |
| `missing_fragment` | brown | brak fragmentu zęba |
| `secondary_caries` | magenta | próchnica wtórna |
| `to_treat` | pale mint | ząb do leczenia |

**Marks** (`scope = tooth`, drawn over the tooth, at most one per tooth unless noted):

| Code | Drawing | PL |
|---|---|---|
| `crown` | grey filled crown shape | korona |
| `bridge_pontic` | grey frame with a white crown inside | przęsło mostu |
| `implant` | grey screw in place of the root | implant |
| `denture` | grey crown shape with a pointed bottom | proteza |
| `cast_post` | thick grey line in the root | wkład koronowo-korzeniowy |
| `missing` | nothing drawn (only the number) | brak zęba |
| `missing_bud` | empty grey circle | brak zawiązka |
| `temp_crown` | light pink crown shape | korona tymczasowa |
| `standard_post` | thin grey post with two crossbars at the top | wkład standardowy |
| `veneer` | grey circle with "L" | licówka |
| `fibre_post` | thin outlined grey post | wkład z włókna szklanego |
| `impacted` | grey circle with "Z" | ząb zatrzymany |
| `periapical_lesion` | small red ring at the root apex | zmiana okołowierzchołkowa |
| `to_extract` | red filled circle with a white × | ząb do usunięcia |
| `calculus` | small blue wavy line | kamień i osad nazębny |

Posts, a periapical lesion and calculus may combine with a crown or a state; the rest exclude
each other (the newest wins). A legend card under the chart lists the codes in use plus all
states (drawn from the catalog).
- **Records** belong to a dentistry visit: `tooth`, `surfaces` (subset of `MDOBL`, empty for a
  tooth-wide state or a mark), a `code` from `health_dental_codes`, optional `material` and
  `note`. A tooth's **current look** is the newest record per surface and per mark group
  (`missing`, `to_extract` after the visit that removed it; an implant replaces the root).
- A tooth without history can get a **baseline record** (`baseline = 1`, dated *state as of*).
  Any later record overrides it.
- **Hover** a tooth: a tooltip with its number and the visits that touched it (date, code,
  surfaces). **Click**: a small window listing all linked visits, each opening its entry.
- Teeth are a view of the data: nothing is stored per tooth besides `health_dental`.

### MCP (the one place the MCP writes; everything else stays read-only, §12e)
Health gets a **per-person permission** in Settings › MCP, a *Health* badge with a pick list
**Off | Read | Write | Read + Write** (default Off); stored as the groups `health` (read) and
`health_write` (add and change entries) of `mcp_persons`.
- *Clear and unpin* — `update_health_entry` never empties a field by an empty value; the fields named in `clear` are emptied (not type, date, title), `episode` unpins the entry. Shown in the preview like every change.
- *Read* — `get_health_file` (one attached file by `file_id`: image or PDF up to 3.5 MB as a content block, and a signed download link; needs `health`).
- *Read* — `list_health_tests` (every test the person has results of: code, name, count, first and last day, units, comment); all results of one: `get_health_entries` with `parameter`.
- *Read* — `get_health_catalog` (types, kinds, areas, parameters with canonical units and
  aliases, dental codes with meanings; with Write also the JSON format and an example) and
  `get_health_entries` (period, type, kind, area, one entry, or `parameter` for one
  measurement over time in its canonical unit with each reading's range).
- *Write* — `add_health_entries` and `update_health_entry`, both in **two steps**:
  1. A call **without `confirm`** stores nothing. It answers with a readable **preview** (what
     is added; for an update, per field *was → will be*; skipped duplicates and problems) and a
     short-lived signed **token** bound to the exact request.
  2. The tool descriptions and the server instructions tell the assistant to **show the preview
     to the person in the chat and wait for their OK**, then repeat the call with
     `confirm = token`. The server cannot force the display, but it refuses a `confirm` that does
     not match the request (or has expired, 15 min), so nothing is stored without a preview of
     exactly that request.
- *Update* replaces a given value and adds what is missing (results matched by parameter,
  dental records by tooth and code); a field left out or sent empty changes nothing; **an entry is
  never deleted**. A file can be renamed (`rename_files`; an extension in the new name replaces the old one,
  without one the old stays; for a file not recognised by content the extension on disk follows,
  so a ZIP that came without one opens) or **deleted for
  good** (`remove_files`), both shown in the preview; the tool is marked destructive. A wrong result or dental record is removed with `remove_results`
  / `remove_dental` (shown in the preview as *removed*, and a right one can be added in the
  same call); `notes` replaces, `append_notes` appends; the type cannot change.
- **No review of what an assistant stores** (the entry's source is `mcp`, only bookkeeping).
  The only review stays the existing one: a result of an unknown parameter waits in *To
  review*. A wrong value is corrected by the owner with Edit.
- **Files:** every stored or updated entry comes back with a **signed upload link**
  (`/mcp/upload/{ticket}`, about 30 minutes, bound to person and entry, no state kept;
  public path of the MCP port). `GET` is a small self-contained page with a drop zone (the
  person opens the link from the chat and drops the file), `POST …?name=` takes the file body
  (any type, at most 50 MB each). For larger files the assistant saves the path or note the
  person gives in the chat as `files_note` (add / update, with the usual preview). The link dies when the person stops sharing Health writing.
- The write path is a **separate short-lived connection** whose SQLite authorizer allows
  writing only `health_*` tables; the connection of every other tool stays read-only.

### Phases
1. **Phase 1** (now): migration and seed catalog, API (entries, catalog with accept / merge,
   JSON import with preview, attachments), the tab with List, manual form, JSON import with
   file drop zones, entry card with attachments, the AI prompt, Overview › Timeline.
2. **Phase 2**: dental chart, parameter charts with reference bands, vaccination follow-ups,
   Manual › Health, Storage line, Settings › Backup check.
3. **Phase 3** (done): MCP permission, read tools, two-step write tools, upload links.

**Privacy.** No private data and no names of clinics, hospitals or providers anywhere in the
repository: code, seed catalog, docs, tests, commits. Tests and examples use synthetic data
only. Fetching the owner's records from any provider is not part of Trailbook.

Formulas (unit conversion, flags) go to `docs/MANUAL.md` when built.

## 13. Migration to another device (export / restore)

Moving Trailbook to a new server (new HA box, different architecture, fresh install) must be
a single, documented operation.

### Export
- One ZIP archive (`backup.py`):
  ```
  trailbook-export-2026-11-13-201500.zip
  ├── manifest.json        ← format version, Trailbook + schema version, date, people, counts,
  │                          size + sha256 + mtime of every entry, source folder and data source
  ├── trailbook.db         ← consistent snapshot (SQLite online backup API, not a raw file copy)
  └── files/
      ├── root/...         ← watched-folder files not archived yet, same structure (.fit, .gpx,
      │                      .tcx, .gz, .zip: activities, sleep, monitoring and every other FIT)
      ├── uploads/...      ← the whole archive, every file: uploads, Garmin downloads, folder
      │                      copies (_folder/), Google Timeline files
      ├── icu-files/...    ← virtual rides waiting for their download
      └── device-images/... ← own device photos
  ```
- Settings (people, watches, thresholds, accent, data source...) live in the database, so there
  is no separate `app/` folder. Transient state (import progress) is removed from the snapshot.
- **Secrets:** Garmin access tokens are never exported. API keys (Garmin, intervals.icu; every
  table in `backup.KEY_TABLES`) only with *Include API keys*; otherwise they and their hints are
  cleared and the restored accounts show *key refused* until the key is entered again. The
  snapshot is rebuilt (`VACUUM`), so no cleared or earlier deleted key stays in its bytes.
- Started from Settings › Backup, `POST /api/export` or `trailbook export [--no-files]
  [--include-secrets] [--out DIR]`. Runs as the low-priority job process (only one job — import,
  export or restore — at a time) and streams to disk in 1 MB chunks (ZIP64; FIT deflated, ZIP
  members stored); written as `.part` and renamed when complete.
- Saved in `TRAILBOOK_EXPORT_DIR` (add-on: a folder in `/share`, e.g. `/share/trailbook-exports`),
  default `exports/` next to the database; downloadable and deletable in the UI.
- Everything is always exported (no choice of modules: they share one database).
- Option to export without the activity and Timeline files (database, settings and the two
  small folders only) for a small archive.
- Not exported, made again by the new device: thumbnails, map tiles, logs, login sessions.
- Progress goes to `export-progress.json` / `restore-progress.json` next to the database (a
  restore replaces the database itself, so it cannot hold the progress).

### Restore
- Settings › Backup: upload an export or pick one from the list; `trailbook restore ZIP
  [--yes]` from the CLI.
- Steps: validate `manifest.json` → refuse an export from a newer format or schema → refuse an
  install with data unless confirmed, unsafe paths rejected → check the free space (the files
  that are not here byte for byte + 3 × the database) → unpack those files and the database
  into `.restore-staging/`, each checked against its size + sha256 and given back its mtime →
  prepare that database: `PRAGMA integrity_check`, migrations if the export is older, the
  restored folder rows pointed at the archive, the watched-folder setting kept only if that
  folder exists on this device (otherwise it is cleared and chosen in Settings › Data sources)
  (the paths of waiting virtual rides too; cached thumbnails are dropped) → move the files into place (`files/uploads/…` into `uploads/`, watched-folder files not
  archived on the old install `files/root/…` into `uploads/_folder/…`) → copy the database
  into the live one with the backup API → scan (Garmin downloads wait for the next run).
  Nothing depends on a folder of the old device.
- **All or nothing:** an export that cannot be restored completely changes nothing. Replaced
  files wait in `.restore-previous/` and the moves are listed in `.restore-journal.json` until
  the live database holds the restore's id (setting `restore_id`); a failure before that puts
  the files back, an interruption (power cut, killed) at the server's next start. A lock
  (`.restore.lock`) allows one restore at a time.
- **Folders tied to database rows** (`health-files/`, `icu-files/`; `backup.REPLACED_DIRS`) are
  swapped whole, before the database: the old folder waits in `.restore-previous-dirs/` (in the
  journal too) and the archive's folder, or none, takes its place, so no file of the old install
  is left at a path a restored row points to. `device-images/` is merged as before.
- Restoring onto a non-empty install requires explicit confirmation and replaces the database.
  Non-empty: any activity, file, Health entry, travel segment or planned workout
  (`backup.DATA_TABLES`).
- SQLite files and FIT files are architecture-independent, so `amd64` ↔ `aarch64` moves are fine.

### Relation to HA backups
The database lives in the add-on `/data` dir and is part of HA backups of the add-on; the FIT
folder in `/share` is only included if the HA backup includes the share folder. The Trailbook
export is the self-contained way to move everything at once.

API: `GET /api/backup`, `POST /api/export`, `GET/DELETE /api/export/{name}`, `POST /api/restore`
(see section 9).

---

**First run.** While there are no activities, Activities shows only **Add your first data**. It
leads through Settings with a strip of three steps on top: **Add a person** (People) → **Choose
one source** (Data sources) → **See the result** (Imported; the page refreshes when the first
activity is in, then **Show my activities**). Opening Activities ends it; kept for the browser tab.

---

## 14. Milestones

1. **Importer core** *(done)* — FIT parsing, skip non-activities, sport mapping, summary, SQLite,
   import manager (scan, statuses, duplicates, missing), CLI to run it on a PC. Tested on a
   real Garmin export.
2. **API + minimal UI** — activity list and detail with streams. *(done: `trailbook serve`, technical preview UI)*
3. **Map / Heatmap** *(done)* — all routes, heatmap effect, tile proxy, explorer tiles (visited tiles, max square, cluster).
4. **Statistics** *(done)* — thresholds, training load, CTL/ATL/TSB (Fitness), best efforts and
   record curves, totals (Statistics), Calendar.
5. **Add-on** — packaging, Ingress, stdin trigger, multi-arch CI, install on HA Yellow.
6. **Export / restore** *(done; the move to HA Yellow is tested with milestone 5)* — migration ZIP
   (section 13), Settings › Backup, CLI `export` / `restore`.
6a. **Segments** *(done)* — two creators, matching in the importer, list and detail (11a).
7. **UI design pass** — owner's design, docs and screenshots, first public release.

---

## 15. Known gaps (people & files)

- **Folder renamed / files moved** (folder mode): old rows become *missing*, the same files in
  the new place become *duplicates*, and activities stay with the old person. Planned fix:
  treat a *missing* file whose content (sha256) reappears elsewhere as a **move** — transfer
  the row and re-resolve the person.
- **Mode switch / watch re-link does not re-assign** existing activities (by design, see
  section 4). Possible later: an explicit "re-apply rules" action the user starts on purpose.
- **No per-activity person override** yet (needed for a shared watch in shared-folder mode).

## 16. Open questions

- UI framework (Svelte vs. plain TS) — decide at milestone 2 with the design.
- Open work on the MCP and on data not imported yet: `docs/TODO.md`.
- Exact OSMF vector tile/style endpoint and its usage policy for many installations.
- Units: metric only at first, or imperial from the start?
- Should HA receive sensors (weekly distance, last activity, form) — milestone 5 or later?

---

## Credits

Training-load concepts follow publicly documented models
(power-based load, Banister TRIMP and impulse-response model, CTL/ATL/TSB; form zone limits
after Joe Friel). Trailbook uses its own names for them: "load", "weighted power", "intensity".


### Goals

`goals.py`, table `goals` (schema v77), `goals.js`. A person's goal is an amount (`target`) of a
measure (distance, time, elevation gain, activities, calories) in a sport group or all sports,
every calendar week, month or year; a yearly one can also be checked monthly. It repeats by
itself. One goal per sport, measure and period, at most 20 a person. Excluded activities do not
count. Set in Settings › People: the column **Goals** has the count and *Add goal*, both open one
window over the page (the goals with Edit and Remove, the form under them).

On Home the tile **Goals** stands right of Latest activities, as high as they are; up to 1200 px
under them. A goal: sport and period, percent, a bar in the measure's colour with a tick at an
even pace, done / target, and *ahead* / *behind* / *On track* / *Reached* (a weekly one: what is
left and the days). With the monthly check a strip of 12 months and this month against a
twelfth of the target. When they do not fit (more than two, a monthly check counting for more)
each goal is one line and its bar, the rest in the tooltip; still more scroll inside the tile.
Without goals the tile is left out and Latest activities stay as they were.

### Garmin Connect data beyond the FIT file

Activities already here from a FIT file (e.g. from a folder) are matched to Connect activities
by start time (±120 s) and not downloaded again, unless the durations are far apart (the shorter
under half of the longer and more than 5 min apart; an unknown duration does not count); a GPX/TCX or manual copy (e.g. from Strava)
is not matched, so the FIT is downloaded and replaces it (5.3). The activity-list entry is
kept (`garmin_activities.summary`): title (becomes the name only when the activity has no
title of its own, see Activity name), location, training effect (aerobic /
anaerobic, label), Garmin's training load, Body Battery change, elevation-corrected flag,
BMR calories, intensity minutes. Activity details (one request per activity, within the
download budget) give extra streams kept in `connect_streams` (not dropped on a FIT
reimport): Body Battery, grade adjusted speed and Garmin's elevation, which replaces the
altitude chart when Garmin corrected the elevation. The page shows location after the date,
Training effect and Body Battery as small cards (two columns when there are more than four).
Since mid-December 2026 Garmin answers 404 to every request of details (the path is not in its
documentation of the personal API). Those activities stay to be asked for: 3 requests a day
(`garmin._fetch_details`), all of them again once Garmin answers; an activity older than 30 days
is given up. **Fallback**: for a person with the Garmin Connect sign-in, while the key gets none,
the sign-in's scheduled run asks for them (`garminweb._fetch_details`): one request per activity,
newest first, at most 20 a run, not with *Download now*, and no runs of its own. A refusal there
too is given up when other activities were answered or the activity is older than 30 days.
Gear (bike, shoes) is not available through the personal API key (gear-service: 404) and is
not in FIT files.

### Export, corrections and Exclude (activity page)

- **Go to** (only in the person's own view): the night before and the night after the activity
  and the travel day of its date; with more than one, a list (name and hint left, **Open**
  right), else one button ("Go to night before" / "… night after" / "… travel day").
- **Export** (badge before Create segment, a pick list): *FIT · the whole activity* (the
  activity's own FIT file; written from the stored records, laps and session when it was
  corrected or came as GPX/TCX/Strava) and *GPX · the route only* (positions and altitude, no
  times or heart rate: to send to someone). The file is downloaded, named
  `<local date>-<name>.<fit|gpx>` (ASCII).
- **Edit panel**, at the bottom, rows like the others (label with a short hint, a badge):
  *Altitude › Correct altitude* (spikes smoothed out), *Speed › Correct speed* (GPS jumps
  taken out of positions, speed and distance), *Statistics › Exclude from statistics /
  Include again*. Each asks first; the corrections say the values are replaced for good (only
  a reimport of the file brings them back). How they work: MANUAL › Corrections.
- Corrections are kept in `activities.fixes` (JSON list) and applied again when the file is
  imported again; load, best efforts, segments and the training type are computed again.
- **Excluded** (`activities.excluded`): the activity stays in Activities, Calendar, Map and
  Fitness, but is left out of Statistics (totals, Timeline), records and best efforts (Records,
  the activity page's YTD / ATH columns, record notifications) and has no segment efforts. The
  header shows "Excluded from statistics".

### Segments on the activity page

Segment colour: a dark indigo (`--segment`), used for everything segment-related. Activity
tiles show a small **SEGMENT** badge after the name when the activity rides a segment. Each
segment ridden gets a card before the laps: its static map, a link to the segment and a table
(rank, date, time, speed or pace, avg HR, avg power, behind best) with this activity, the 3
best, the 3 best of the last 12 months and the 2 efforts before this one. The segments are
also rows in Best efforts (time, best this year, all-time best; hover highlights the stretch).
A segment ridden more than once in the activity (laps, there and back) has one row there, the
fastest effort; each effort keeps its own card.
Best efforts: power values span both columns of their group; the tile keeps its natural
width. Small cards: Effect (aerobic / anaerobic training effect on two lines) and Body
Battery whenever Garmin Connect data exists. The height handle of chart and map cards is a
small lozenge with a bar on the card's bottom edge.

### Weather on the activity map

FIT files and the Garmin personal API carry no weather (no weather messages in the files; the
Connect weather service answers 404). It comes from Open-Meteo (`weather.py`, no key): the hour
of the activity at the start point, and for routes over 30 km also the middle and the end
(coordinates rounded to 0.01°; forecast API for the last ~80 days, the archive before), cached
in `activities.weather`. Every activity outdoors (a route, not indoor, not virtual) gets it in
the background too, newest first: 20 activities 3 s apart, then a 2 min pause; a failing server
is left alone for 10 min, doubled with each further failure up to 6 h, a success takes one step
back (`weather.cooldown_left`), and meanwhile an opened activity does not ask either. A small one-line widget top left of the route map: a small sky icon
(by WMO code), the temperature (range when the points differ), rain in mm when there was some,
and the wind: an arrow pointing exactly where it blows, and the speed (no compass letters;
details in the tooltip). The colour legend sits under the widget. Model data for the hour and
the area (~10 km).
On activity maps the © OpenStreetMap attribution sits under the +/- buttons.
Best efforts: the Year and ATH values link to the activity that set them; the tooltip gives
its date.

Small cards: one **Time** card — the timer time (what pace and speed use; Trailbook has no
moving time anywhere), and under it, small, the elapsed time when the two differ by a minute
or more.
Small cards, final order: column 1 Distance, Time, Calories; column 2 Training type (the
workout kind, no longer in the page title), Effect (only Garmin's primary benefit, e.g. "Tempo"; the tooltip
explains just that benefit and gives the aerobic and anaerobic scores), Body Battery.
- Town names: [GeoNames](https://www.geonames.org/) cities1000, CC BY 4.0.
