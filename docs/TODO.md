# TODO

Planned next step: review which data Trailbook skips, add it to the database (new migrations),
then extend the MCP (SPEC §12e) with it.

## Data not imported yet

Sleep, HRV, Body Battery, heart rate and Pulse Ox from Garmin Connect are stored
(`garmin_sleep`) and shown on the sleep pages; no MCP tool reads them yet. Sleep FIT files of
older exports are not read.

The files are kept (`files.status = 'skipped'`), so they can be read later without a new
download. Until then the MCP lists these metrics as unavailable (`mcp.metrics.UNAVAILABLE`);
`inspect_fit` already decodes the raw files.

- [ ] Review everything skipped: FIT file types `sleep`, `hrv`, `health_snapshot`,
      `skin_temperature`, `respiration`, unnamed types, and unused fields of activity and
      monitoring files; the unused fields of Garmin Connect's daily summary (Body Battery
      charged / drained, stress durations, hydration goal). Reference: `GARMIN-DATA.md`.
- [ ] Sleep: duration, stages, score. Rule for the day a night belongs to (proposed: the day
      of waking up), stated in every answer.
- [ ] HRV: nightly value, baseline, status.
- [ ] Training readiness, skin temperature.
- [ ] Monitoring files: resting heart rate, heart rate and intensity minutes for installs
      without a Garmin Connect key (today only from the daily summary).
- [ ] Name the source device per daily value (a change of watch visible per metric, not only
      per monitoring file).

## MCP: after the new data

- [ ] `get_daily_context`: the night's sleep and HRV on each row.
- [ ] `get_health_trends`, `correlate_metrics`, `evaluate_goals`, `analyze_event_response`:
      the new metrics (e.g. sleep after late intervals, HRV the next day).
- [ ] `list_people`: the new metrics in `available_metrics` once their import is verified.

## MCP: limits of the first version

- [ ] Plan adherence: store a lasting link between a planned workout and the activity that did
      it (today matched by day, sport, time and distance; removed plans are not seen).
- [ ] Access per data group (training, health, equipment, plan, files), not only per person.
- [ ] Comparable activities: also match direction of the route; correct for weather and wind.
- [ ] Elevation, weather and surface filters in `search_activities`.
- [ ] Size of the tool list (about 7 000 tokens) on a free plan: shorten if conversations run
      into limits.
- [ ] Access from the phone / claude.ai (needs public HTTPS and probably OAuth).
- [ ] HTTPS in the local network (a certificate Claude Desktop trusts without manual steps).
- [ ] ChatGPT and other clients: not tried.

## To check on real devices

- [ ] Claude Desktop (free plan): install `trailbook.mcpb`, connect, ask a multi-year
      marathon question.
- [ ] Home Assistant app: port 8100 closed after the update; once entered, reachable from the
      computer; Settings › MCP shows the right address.
- [ ] Windows app (PyInstaller build) and Docker image: extension download and connection.
- [ ] Speed on the Home Assistant Yellow with the full history (`compare_activity_sets` with
      a route, `compare_people` with *together*, `inspect_fit` of a long ride).
