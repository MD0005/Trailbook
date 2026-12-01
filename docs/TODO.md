# TODO

Planned next step: review which data Trailbook skips, add it to the database (new migrations),
then extend the MCP (SPEC §12e) with it.

## Data not imported yet

Sleep, HRV, Body Battery, heart rate and Pulse Ox from Garmin Connect are stored
(`garmin_sleep`), shown on the sleep pages and read by the MCP. Sleep FIT files of older exports
are not read.

The files are kept (`files.status = 'skipped'`), so they can be read later without a new
download. The MCP lists metrics not imported at all as unavailable (`mcp.metrics.UNAVAILABLE`);
`inspect_fit` already decodes the raw files.

- [ ] Review everything skipped: FIT file types `sleep`, `hrv`, `health_snapshot`,
      `skin_temperature`, `respiration`, unnamed types, and unused fields of activity and
      monitoring files; the unused fields of Garmin Connect's daily summary (Body Battery
      charged / drained, stress durations, hydration goal). Reference: `GARMIN-DATA.md`.
- [ ] Sleep and HRV from FIT files, for installs without a Garmin Connect key.
- [ ] Training readiness, skin temperature. (The optional Garmin Connect sign-in stores the
      answers, see SPEC §3a; what remains is to show them: stress by hour, the night's stages in
      time and breathing, readiness. Check first what Garmin really returns, and whether the
      sleep score parts come as numbers.)
- [ ] Monitoring files: resting heart rate, heart rate and intensity minutes for installs
      without a Garmin Connect key (today only from the daily summary).
- [ ] Name the source device per daily value (a change of watch visible per metric, not only
      per monitoring file).

## MCP: after the new data

- [ ] `suggest_training`: take sleep and HRV into account (today training load and heart rate
      only).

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
