# Trailbook — a personal training, travel and health log for Home Assistant

**Your Garmin training log, at home.** Trailbook is a Home Assistant app (formerly add-on)
built around Garmin Connect: connect your account once and every activity you have ever recorded — and
every new one — lands in Home Assistant as maps, charts and statistics, together with your
sleep and recovery. Add your Google Maps Timeline and it shows your travels too, and keep a
medical log of visits, tests and vaccinations next to it. Everything runs on
your own Home Assistant box, even a small one like the Home Assistant Yellow, and your data
stays there (unless you connect an [AI assistant](#ai-assistant-mcp)).

Trailbook gets the most out of a Garmin watch or bike computer. Other sources (a Strava
export, FIT/GPX/TCX files) are there to bring in older history or a second device.

> Trailbook is an independent open-source project, not affiliated with or endorsed by Garmin.
> Data marked as Garmin's (training effect, Body Battery, stamina…) comes from Garmin devices
> and Garmin Connect. See [Trademarks](#trademarks).

![Supports aarch64](https://img.shields.io/badge/aarch64-yes-green.svg)
![Supports amd64](https://img.shields.io/badge/amd64-yes-green.svg)
![Stage](https://img.shields.io/badge/stage-stable-green.svg)
![License](https://img.shields.io/badge/license-MIT-blue.svg)

## Contents

- [Features](#features)
- [Languages](#languages)
- [Installation](#installation)
  - [Home Assistant app](#home-assistant-app)
  - [Windows app](#windows-app)
  - [Docker](#docker)
- [First steps](#first-steps)
- [Cards, sensors and records in Home Assistant](#cards-sensors-and-records-in-home-assistant)
- [AI assistant (MCP)](#ai-assistant-mcp)
- [Updating](#updating)
- [Privacy](#privacy)
- [Development](#development)
- [Support](#support)
- [Trademarks](#trademarks)
- [License](#license)

<p align="center"><a href="docs/screenshots/activity.webp"><img src="docs/screenshots/activity.webp" alt="Activity page" width="640"></a><br><sub><em>Activity page</em></sub></p>

## Features

**Activities**
- Every activity as tiles with its route, as small charts or as a sortable table.
- 100+ sport types with their own icons; easy, tempo, intervals, hills, long or race is
  detected for each run and ride.

<table><tr><td align="center" valign="top"><a href="docs/screenshots/activities.png"><img src="docs/screenshots/activities.png" alt="Activities as a list" width="640"></a><br><sub><em>Activities as a list</em></sub></td></tr></table>

**Activity page**
- The route coloured by pace, heart rate, power or gradient, with the road surface of every
  stretch, the weather that helped or held you back and the air quality.
- Charts linked to the map, with intervals and categorised climbs marked; the targets of a
  planned workout drawn in.
- Zones, heart rate and power curves, training effect and load, and best efforts against
  your year and all-time bests.

<table><tr><td align="center" valign="top"><a href="docs/screenshots/heart-rate.png"><img src="docs/screenshots/heart-rate.png" alt="Activity › heart rate of an interval workout" width="520"></a><br><sub><em>Activity › heart rate of an interval workout</em></sub></td></tr></table>

<table><tr><td align="center" valign="top"><a href="docs/screenshots/zones.png"><img src="docs/screenshots/zones.png" alt="Activity › zones, surface and power curve" width="330"></a><br><sub><em>Activity › zones, surface and power curve</em></sub></td><td align="center" valign="top"><a href="docs/screenshots/weather.png"><img src="docs/screenshots/weather.png" alt="Activity › weather on the route" width="210"></a><br><sub><em>Activity › weather on the route</em></sub></td></tr></table>

**Calendar**
- Your weeks at a glance: each day's activities, steps, stress and forecast, the week's
  totals per sport against your targets, and a year view.
- **Next workout**: what to do next, from the last 7 days, your form and a training model
  (polarized, pyramidal or threshold).
- Build structured workouts and send them to your Garmin watch through intervals.icu.

<table><tr><td align="center" valign="top"><a href="docs/screenshots/calendar.png"><img src="docs/screenshots/calendar.png" alt="Calendar with Next workout and workouts" width="430"></a><br><sub><em>Calendar with Next workout and workouts</em></sub></td><td align="center" valign="top"><a href="docs/screenshots/workout.png"><img src="docs/screenshots/workout.png" alt="Calendar › workout builder" width="300"></a><br><sub><em>Calendar › workout builder</em></sub></td></tr></table>

**Map**
- A heatmap of every route, per person or all together.
- Explorer tiles: every square you have visited, your biggest square and cluster, and how
  much of a region you have covered.
- With a Google Maps Timeline: a travel map, all tiles (activities and travels together) and
  the countries you visited.
- Several base maps with shaded relief and marked hiking, cycling or MTB trails.

<table><tr><td align="center" valign="top"><a href="docs/screenshots/map.webp"><img src="docs/screenshots/map.webp" alt="Map › Heatmap" width="390"></a><br><sub><em>Map › Heatmap</em></sub></td><td align="center" valign="top"><a href="docs/screenshots/tiles.webp"><img src="docs/screenshots/tiles.webp" alt="Map › Explorer tiles" width="390"></a><br><sub><em>Map › Explorer tiles</em></sub></td></tr></table>

**Travels** (from Google Maps Timeline)
- Upload the Timeline file from your phone: distance and time by car, public transport, flight,
  bike and on foot, the countries you visited and how your hours split between home, work, other
  places and the road.
- A page for every day: the places, the day hour by hour, the routes, weather and air quality,
  and that day's activities and sleep.
- Correct a wrong way of travel; a newer file only adds the new days.

<table><tr><td align="center" valign="top"><a href="docs/screenshots/travels.webp"><img src="docs/screenshots/travels.webp" alt="Travels › Overview" width="430"></a><br><sub><em>Travels › Overview</em></sub></td><td align="center" valign="top"><a href="docs/screenshots/travel-day.webp"><img src="docs/screenshots/travel-day.webp" alt="Travels › one day" width="390"></a><br><sub><em>Travels › one day</em></sub></td></tr></table>

<table><tr><td align="center" valign="top"><a href="docs/screenshots/travel-map.webp"><img src="docs/screenshots/travel-map.webp" alt="Map › Travel map" width="640"></a><br><sub><em>Map › Travel map</em></sub></td></tr></table>

**Segments**
- Create them from an activity or by placing pins on the map; every activity that passes is
  matched, in both directions if you like.
- Best, average and latest effort, the trend over the years and a top 10 with the weather.

<table><tr><td align="center" valign="top"><a href="docs/screenshots/segments.png"><img src="docs/screenshots/segments.png" alt="Segments" width="430"></a><br><sub><em>Segments</em></sub></td><td align="center" valign="top"><a href="docs/screenshots/segment.png"><img src="docs/screenshots/segment.png" alt="Segment" width="330"></a><br><sub><em>Segment</em></sub></td></tr></table>

**Fitness**
- Training load of every activity from power, pace or heart rate.
- Fitness, fatigue and form over time, with the form zones from fresh to overreaching.

<table><tr><td align="center" valign="top"><a href="docs/screenshots/fitness.png"><img src="docs/screenshots/fitness.png" alt="Fitness › fitness, fatigue and form" width="520"></a><br><sub><em>Fitness › fitness, fatigue and form</em></sub></td></tr></table>

**Health** (entered by hand or by an AI assistant over MCP)
> **Not medical advice.** Trailbook only stores and shows what you or your AI assistant enter;
> it diagnoses and recommends nothing, and the flags (low / high) only compare a value with the
> range printed on the document. For your health ask a doctor, not an AI. You use it at your own
> risk; the software comes without any warranty (see [LICENSE](LICENSE)).

- A medical log of visits, procedures, tests, vaccinations and illnesses; attach the original
  PDF or photo.
- **Overview**: a timeline of everything on one screen, visits by specialty, illnesses and
  doctor visits per year, and entries per month.
- **List**: filter by time and type or search (e.g. a drug name); related entries (the visits
  and imaging of one illness) can be grouped under it.
- Lab results are matched to parameters with their own units; each result shows its value
  against the reference range printed on the document and a link to look the parameter up;
  charts show it over time, and repeated tests get a tile of their own.
- A dental chart of the teeth, built from the records of each visit, and eye exams with
  prescription, axis, acuity and eye pressure.
- Add entries by hand, paste JSON (the app writes the prompt for your assistant) or let an
  [AI assistant](#ai-assistant-mcp) add them: it shows you what it will store and waits for
  your OK. It never deletes an entry; it can remove a wrong result or tooth record, and rename or delete an attached file, all shown in the same preview.

<table><tr><td align="center" valign="top"><a href="docs/screenshots/health-overview.png"><img src="docs/screenshots/health-overview.png" alt="Health › Overview" width="640"></a><br><sub><em>Health › Overview</em></sub></td></tr></table>

<table><tr><td align="center" valign="top"><a href="docs/screenshots/health-list.png"><img src="docs/screenshots/health-list.png" alt="Health › List with related entries grouped" width="520"></a><br><sub><em>Health › List with related entries grouped</em></sub></td><td align="center" valign="top"><a href="docs/screenshots/health-result.png"><img src="docs/screenshots/health-result.png" alt="Health › a blood test" width="430"></a><br><sub><em>Health › a blood test</em></sub></td></tr></table>

<table><tr><td align="center" valign="top"><a href="docs/screenshots/health-teeth-eyes.png"><img src="docs/screenshots/health-teeth-eyes.png" alt="Health › Teeth, Eyes and a test over time" width="640"></a><br><sub><em>Health › Teeth, Eyes and a test over time</em></sub></td></tr></table>

**Wellbeing**
- **Movement**: steps, floors and intensity minutes against your goals, with the best and
  worst day of the week.
- **Stress & recovery**: HRV against its baseline, resting heart rate, Body Battery, the day by
  hour with your sleep and activities on it, and the time in each level of stress.
- **Body**: weight and its trend, body composition, BMI and VO2 max.
- **Sleep**: the score and its parts, the stages, bedtime and wake-up of every night, and a page
  for each night.

<table><tr><td align="center" valign="top"><a href="docs/screenshots/wellbeing.png"><img src="docs/screenshots/wellbeing.png" alt="Wellbeing › Movement" width="330"></a><br><sub><em>Wellbeing › Movement</em></sub></td><td align="center" valign="top"><a href="docs/screenshots/stress-recovery.png"><img src="docs/screenshots/stress-recovery.png" alt="Wellbeing › Stress &amp; recovery" width="330"></a><br><sub><em>Wellbeing › Stress &amp; recovery</em></sub></td></tr></table>

<table><tr><td align="center" valign="top"><a href="docs/screenshots/body.png"><img src="docs/screenshots/body.png" alt="Wellbeing › Body" width="430"></a><br><sub><em>Wellbeing › Body</em></sub></td></tr></table>

<table><tr><td align="center" valign="top"><a href="docs/screenshots/sleep-bedtime.png"><img src="docs/screenshots/sleep-bedtime.png" alt="Wellbeing › Sleep: bedtime and wake-up of every night" width="520"></a><br><sub><em>Wellbeing › Sleep: bedtime and wake-up of every night</em></sub></td><td align="center" valign="top"><a href="docs/screenshots/sleep-night.png"><img src="docs/screenshots/sleep-night.png" alt="Wellbeing › Sleep: the page of one night" width="430"></a><br><sub><em>Wellbeing › Sleep: the page of one night</em></sub></td></tr></table>

**Statistics**
- **Compare years**: distance, activities and elevation per year, and every year as a line
  with its running total.
- **Timeline**: when, where and in what weather you train, and your explorer tiles growing.
- **Records**: your best efforts and their curves for running, cycling, walking and hiking,
  and segments, of all time or in any period.

<table><tr><td align="center" valign="top"><a href="docs/screenshots/statistics.png"><img src="docs/screenshots/statistics.png" alt="Statistics › Compare years" width="260"></a><br><sub><em>Statistics › Compare years</em></sub></td><td align="center" valign="top"><a href="docs/screenshots/timeline.png"><img src="docs/screenshots/timeline.png" alt="Statistics › Timeline" width="260"></a><br><sub><em>Statistics › Timeline</em></sub></td><td align="center" valign="top"><a href="docs/screenshots/records.png"><img src="docs/screenshots/records.png" alt="Statistics › Records" width="260"></a><br><sub><em>Statistics › Records</em></sub></td></tr></table>

**Gear**
- **Electronics**: how much each watch, bike computer, sensor and your scale has been used,
  and since when; several of a kind can share one line of the chart.
- **Indoor conditions** (Home Assistant app): temperature, humidity, CO₂ and air quality of the
  room on trainer and treadmill activities, from your sensors
- **Equipment** (Home Assistant app): your shoes and bikes from Home Assistant gear sensors
  (e.g. of a Garmin Connect integration): distance, wear, when they were used and the
  activities that used them.

<table><tr><td align="center" valign="top"><a href="docs/screenshots/gear.png"><img src="docs/screenshots/gear.png" alt="Gear › Electronics" width="450"></a><br><sub><em>Gear › Electronics</em></sub></td><td align="center" valign="top"><a href="docs/screenshots/equipment.png"><img src="docs/screenshots/equipment.png" alt="Gear › Equipment" width="330"></a><br><sub><em>Gear › Equipment</em></sub></td></tr></table>

**And more**
- [Nine languages](#languages).
- Goals per week, month or year on Home.
- Several people in one install; pick two to see the activities they did together.
- Home Assistant sensors per person: VO2 max, running and cycling distance, with history.
- Home Assistant [dashboard cards](#dashboard-cards): maps, activities, records and your
  calendar.
- New records as Home Assistant notifications and a sensor for your dashboards.
- A built-in manual that explains every number.
- Ask an [AI assistant](#ai-assistant-mcp) about your training: read-only access through
  MCP, off by default.
- Garmin Connect as the main source: the whole history, then every new activity on its own.
- Older history from a Strava export, a folder or an upload; duplicates are skipped.
- One-click backup and move to another device.
- Light on resources: near-zero CPU when idle.
- See when each source runs next and every file it brought in.

<table><tr><td align="center" valign="top"><a href="docs/screenshots/imported.png"><img src="docs/screenshots/imported.png" alt="Settings › Imported" width="520"></a><br><sub><em>Settings › Imported</em></sub></td></tr></table>

## Languages

Trailbook starts in your browser's language, or in English when it does not have it. Change it
for everyone in **Settings › General › Appearance**.

English · Dansk · Deutsch · Español · Français · Italiano · Nederlands · Polski ·
Português (Brasil)

All but English are translated by AI. Found a mistake? Collect what you find and
[open an issue](https://github.com/MD0005/Trailbook/issues). The manual and the written comments
on your training are in English only for now. To add a language see the
[specification](docs/SPEC.md#languages).

## Installation

Trailbook runs in three ways; the app is the same in all of them.

- [Home Assistant app](#home-assistant-app) (recommended) — Home Assistant OS or
  Supervised.
- [Windows app](#windows-app) — one Windows PC, without Docker or Home Assistant.
- [Docker](#docker) — any other machine, also Home Assistant Container or Core (they have no
  apps).

### Home Assistant app

[![Add repository to my Home Assistant](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2FMD0005%2FTrailbook)

1. Click the button above, or in Home Assistant open **Settings › Apps › Install app**,
   click **⋮ › Repositories**, click **Add**, paste `https://github.com/MD0005/Trailbook` and
   confirm with **Add**. If Trailbook does not show up, refresh the page.
2. Find **Trailbook** in the list and click **Install**.
3. Click **Start**, then **Open web UI** (or turn on *Show in sidebar*).

- **Data:** inside the app; it is part of Home Assistant backups.
- **Updates:** Home Assistant offers them (see [Updating](#updating)).
- **Access:** through Home Assistant, with its login.

### Windows app

1. Download `Trailbook-Setup-<version>.exe` from the newest
   [release](https://github.com/MD0005/Trailbook/releases/latest) and run it. Windows may warn
   about an unknown publisher (the installer is not signed): click **More info › Run anyway**.
   No administrator rights are needed.
2. Trailbook starts in a window of its own (Microsoft Edge as an app, else your browser) at
   `http://trailbook.localhost:8099`. Its icon next to the clock opens it again or quits it.

- **Data:** `%LOCALAPPDATA%\Trailbook`. Updating keeps it; uninstalling asks whether to delete
  it too (No keeps it for a later install).
- **Updates:** **Settings › General › Updates** — one click downloads, installs and restarts.
- **Access:** this PC only. Imports and downloads run while Trailbook runs; the installer can
  start it with Windows.

### Docker

The same image runs on any machine with Docker (amd64 or arm64, e.g. a Raspberry Pi or a NAS).

1. Download [`docker-compose.yml`](docker-compose.yml).
2. Put a password next to it and start:

   ```bash
   echo "TRAILBOOK_PASSWORD=pick-a-password" > .env
   docker compose up -d
   ```

3. Open `http://<this machine>:8099`.

- **Data:** the database in `./data`; FIT files go to `./share/trailbook` (choose
  `/share/trailbook` as the watched folder); exports land in `./share/trailbook-exports`.
- **Updates:** `docker compose pull && docker compose up -d`.
- **Access:** a login with that password (log out at `/logout`). The compose file does not
  start without it; a plain `docker run` without a password has no login at all, so use that
  only if nobody else can reach the port.
- [Cards, sensors and records in Home Assistant](#cards-sensors-and-records-in-home-assistant)
  are only in the Home Assistant app.

## First steps

1. **Settings › People** — add the people whose training you keep.
2. **Settings › Data** — choose **Garmin Connect** (recommended) and paste each person's
   personal API key. Old history from Strava goes in under *Other sources*; for Travels upload
   your Google Maps Timeline there too (Google Maps card).
3. Wait for the first import; progress is shown in **Settings › Imported**.
4. **Settings › People** — check the heart rate and power thresholds; training load and
   zones depend on them.

In Home Assistant the watched folder must be inside a folder the app can see: `/share` (for example
`/share/trailbook`), `/media` (read only) or the app's own config folder.

## Cards, sensors and records in Home Assistant

Only in the Home Assistant app: the house icon in Trailbook's header opens all three.

### Dashboard cards

You make a card in Trailbook and show it on any Home Assistant dashboard.

| Card | Shows |
|---|---|
| Map | A heatmap, explorer tiles, squares or the cluster of one, several or all people |
| Activity | The latest (or 2nd or 3rd latest) activity: the values you pick, its map and a chart |
| Activity detailed | The whole activity page, laid out as on a phone |
| Records | The record tables you pick, of all time or a period |
| Calendar | 1 to 6 weeks of your calendar, with next week and week summaries if you like |

<table><tr><td align="center" valign="top"><a href="docs/screenshots/ha-card.png"><img src="docs/screenshots/ha-card.png" alt="Activity card on a dashboard" width="300"></a><br><sub><em>Activity card on a dashboard</em></sub></td></tr></table>

1. Open **Home Assistant › Cards**, click **New card**, set it up with the live preview and
   click **Create card**.
2. Copy the card's text:

   ```yaml
   type: custom:trailbook-card
   card: <id>
   ```

3. In your dashboard add a **Manual** card and paste it.

- Later changes made in Trailbook show on the dashboard without editing it.
- Every card has its own light or dark theme.
- Cards are shown to Home Assistant **administrators** only.
- Trailbook adds the card's dashboard resource itself. If it cannot (e.g. dashboards in YAML
  mode), the **Cards** tab shows the address to add by hand, and says when Home Assistant needs
  one restart.

### Sensors

Trailbook creates sensors for every person by itself, for example
`sensor.trailbook_anna_run_distance_28d`: VO2 max (running), running and cycling over the last
4 weeks, running and cycling this year, and the distance of all activities this year and of all
time. Their
history since the first activity goes into Home Assistant's long-term statistics. See the list,
with what each one counts, under **Home Assistant › Sensors**, and switch off the ones you do
not want. Three buttons make more:

- **Add summary sensor**: pick the sport, the measure and the period.
- **Add activity sensor**: the latest, 2nd or 3rd latest activity, with its values as attributes.
- **Add metric sensor**: one value, such as weight, FTP, fitness age, sleep score, HRV, Garmin
  points or the distance of a bike or shoes from Gear › Equipment.

### Records

When a new activity sets a record, Trailbook tells Home Assistant through one sensor,
`sensor.trailbook_records`. A record is a top-3 place of all time or of this year: the best
efforts of runs and rides (fastest 5 km, best 20 min power…), the longest distance and your
segments. Only activities from the last 14 days count, so importing old history never fires.

- Each new record is **one new state** of the sensor: the state is the record's id, `0` means
  "no new record". Each record is sent once.
- The attributes carry a ready notification: `title` (e.g. `ALL-TIME RECORD`, `2026 2ND BEST`),
  `message` (who, what, the result and the result it beat), `icon` (`mdi:trophy`,
  `mdi:medal`…) and `color`, plus the details (`person`, `activity_id`, `scope`, `rank`…).
- After a Home Assistant restart the sensor comes back as `0`, so a record is always a change
  from a number — the condition below makes sure nothing is announced twice.

Example: a notification for every new record.

```yaml
alias: Trailbook - record notification
triggers:
  - trigger: state
    entity_id: sensor.trailbook_records
    not_from: [unavailable, unknown]
    not_to: [unavailable, unknown, "0"]
conditions:
  # only a change from a number (0 or the previous record), never the sensor appearing
  - condition: template
    value_template: >-
      {{ trigger.from_state is not none and is_number(trigger.from_state.state) }}
actions:
  - action: persistent_notification.create  # or notify.mobile_app_<your phone>
    data:
      title: "{{ trigger.to_state.attributes.title }}"
      message: "{{ trigger.to_state.attributes.message }}"
mode: queued
max: 30
```

## AI assistant (MCP)

Trailbook has a built-in [MCP](https://modelcontextprotocol.io) server, so an assistant can
answer questions such as *“Compare my marathon preparations of the last 5 years.”* Trailbook
computes the numbers, the assistant interprets them; Trailbook itself calls no AI model. It is
**read-only** and **off by default**. It is made for Claude Desktop on a computer in your
network; other clients have not been tried.

1. **Settings › MCP** — switch it on and pick the people the assistant may read.
2. Home Assistant app only: the port is closed at first. Under **Settings › Apps › Trailbook ›
   Configuration › Network** enter `8100`, save and restart the app.
3. **Download extension**, then in Claude Desktop open **Settings › Extensions › Advanced
   settings › Install extension** and pick the file (not *Connectors*: they cannot reach a local
   address).
4. Check the address, paste the token from **Settings › MCP** and switch the extension on.

| Parameter | Value |
|---|---|
| Address, Home Assistant app | `http://homeassistant.local:8100/mcp` (this port serves only the MCP) |
| Address, Docker | `http://<this machine>:8099/mcp` |
| Address, Windows app | `http://127.0.0.1:8099/mcp` — this PC only, while Trailbook runs (another port when 8099 is taken) |
| Transport | Streamable HTTP: `POST`, plain JSON answers, no sessions |
| Protocol revisions | `2024-11-05` to `2025-11-25` |
| Authentication | `Authorization: Bearer <token>`; **New token** ends the old one and its download links |
| Browser requests | refused (any request with an `Origin` header) |
| Limits | an answer up to 90 000 characters, a file up to 40 MB, a download link valid 30 minutes |

The assistant gets 24 tools, and 4 more for Health when you share it:

| Area | Tools |
|---|---|
| People and daily data | `list_people`, `get_data_coverage`, `get_daily_context`, `get_health_trends`, `get_sleep`, `get_recovery`, `get_training_status`, `get_fitness_markers` |
| Training | `get_training_summary`, `search_activities`, `get_activity`, `compare_activity_sets`, `get_records`, `get_equipment_usage` |
| Plan | `get_training_calendar`, `suggest_training`, `get_plan_adherence` |
| Analysis | `evaluate_goals`, `correlate_metrics`, `analyze_event_response`, `compare_people` |
| Files | `list_source_files`, `inspect_fit`, `download_activity` |
| Health (own switch: Read, Write) | `get_health_catalog`, `list_health_tests`, `get_health_entries`, `get_health_file` (an attached scan or PDF); `add_health_entries`, `update_health_entry` (preview first, stored only after your OK) |

Sleep, HRV and Body Battery of the night come from Garmin Connect; training readiness, the
sleep stages in time, stress through the day, Garmin's training status, endurance score, FTP,
lactate threshold and race predictions need the optional Garmin Connect sign-in (the
sleep stages and stress also come with the watch's files of a Garmin export). Skin
temperature is not imported yet. The connection is plain HTTP: use it only in a network you trust and do not forward the port on your router.
**What the assistant reads is sent to its provider.** How its numbers are worked out:
[manual](docs/MANUAL.md#mcp-answers-to-an-ai-assistant).

## Updating

Home Assistant shows when a new version is out (**Settings › Apps › Trailbook**); the
update dialog lists what changed ([changelog](trailbook/CHANGELOG.md)).
The database is upgraded on start. An older version cannot open a database a newer one has
upgraded, so tick *Create backup* in the update dialog if you may want to go back.

## Privacy

Your activities, routes and health data stay in Home Assistant. Trailbook only talks to the
internet for:

- map tiles (OpenStreetMap, Humanitarian, OpenTopoMap, CyclOSM, Waymarked Trails) and
  elevation tiles for the relief (Terrain Tiles on AWS Open Data),
- weather and air quality for the time and place of an activity or a travel day (Open-Meteo),
- road surface along a route (OpenStreetMap Overpass receives the lookup area and the activity
  owner's profile name in the `User-Agent` header),
- Garmin Connect, when you connect an account,
- intervals.icu, when you add its API key: planned workouts are sent there and, if you switch
  it on, virtual-ride files are fetched from it.

The Google Maps Timeline file stays with your data; town names come from a list that ships
with Trailbook ([GeoNames](https://www.geonames.org/), CC BY 4.0).

An [AI assistant](#ai-assistant-mcp), when you connect one, sends what it reads to its
provider.

## Development

Trailbook runs on a PC without Home Assistant:

```bash
python -m venv .venv
.venv/Scripts/python -m pip install -e "backend[dev]"   # Linux/macOS: .venv/bin/...
.venv/Scripts/trailbook serve --root sample-data        # http://127.0.0.1:8099
```

Tests: `cd backend && ../.venv/Scripts/python -m pytest`. How it is built:
[specification](docs/SPEC.md); how the numbers are calculated: [manual](docs/MANUAL.md).

## Support

Trailbook is free and open source. If it helps you, you can support its development:

<a href="https://buymeacoffee.com/md0005"><img src="backend/src/trailbook/static/bmc-button.svg" alt="Buy me a coffee" height="48"></a>

## Trademarks

Garmin, Garmin Connect, Body Battery and Training Effect are trademarks of Garmin Ltd. or its
subsidiaries. Strava, Home Assistant, OpenStreetMap and other names are trademarks of their
owners. They are used here only to say what Trailbook works with; Trailbook is not affiliated
with, sponsored or endorsed by any of them.

## License

[MIT](LICENSE).
Screenshots show generated demo data.
