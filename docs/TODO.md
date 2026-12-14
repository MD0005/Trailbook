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
- [ ] Skin temperature from FIT files (today only from the Garmin Connect sign-in).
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
- [ ] Comparable activities: also match direction of the route; correct for weather and wind.
- [ ] Elevation, weather and surface filters in `search_activities`.
- [ ] Size of the tool list (about 7 000 tokens) on a free plan: shorten if conversations run
      into limits.
- [ ] Access from the phone / claude.ai (needs public HTTPS and probably OAuth).
- [ ] HTTPS in the local network (a certificate Claude Desktop trusts without manual steps).
- [ ] ChatGPT and other clients: not tried.

## Metrics from published research

Each one: formula and source in `MANUAL.md`, decisions in `SPEC.md`; prototype on the sample data
first and check it against real results (races, tests), not only Garmin's estimates.

- [x] **Durability on the activity page** (Maunder et al. 2021, Sports Med): drift and
      efficiency in the tiles, Easy and Long (MANUAL › Durability).
- [x] **Durability on Fitness**: the drift of each session and the median of the last 5
      (MANUAL › Durability).
- [x] **Critical speed and critical power on Records** (Smyth & Muniz-Pumares 2020, MSSE; Jones
      et al. 2010, MSSE): under the running speed curve and the power curve, from the best
      efforts of the Time filter's period (MANUAL › Critical speed and power).
- [ ] **Critical speed and power over time**: Fitness beside FTP and the lactate threshold; MCP
      `get_fitness_markers` as an own estimate. Later: W′ balance on the activity chart (Skiba et
      al. 2012, MSSE).
- [x] **Monotony and strain on Fitness** (Foster 1998, MSSE): the last 7 days of each day
      (MANUAL › Monotony and strain). No acute:chronic ratio as an injury risk (Impellizzeri et
      al. 2020, IJSPP).
- [x] **Polarization index in Next workout** (Treff et al. 2019, Front Physiol): its own segment,
      the last 4 weeks done (MANUAL › Next workout).
- [x] **Heart rate recovery after interval bouts** (Daanen et al. 2012, IJSPP): activity tile
      with the usual of similar sessions (MANUAL › Heart rate recovery).
- [x] **Heart rate recovery on Fitness**: runs and rides as two series (as VO2 max).

## Analysis models (rule-based texts, as under the Fitness charts)

Each one: the rules and sources in `MANUAL.md` › Chart summaries, shown before it is built.

- [ ] **Activity assessment**: one text on the activity page from all its data (load, zones,
      drift, heart rate recovery, weather, the usual of similar sessions) together with the
      sleep before it and the sleep after it (and the HRV of both mornings). Before, The session and
      After are done (the text under the route).
- [ ] **VO2 max, FTP and lactate threshold in one**: a single text over the three markers (and
      critical speed / power), whether they move together and with fitness, what leads.
- [ ] **HRV with resting heart rate** (Wellbeing): days under the usual range, against the load
      before them, illnesses (Health) and travels; the two moving apart.
- [ ] **Heart rate recovery** (Fitness): a text on the Durability model (runs and rides apart,
      the median of 5, temperature, morning HRV, groups of sessions on hover); a faster drop on
      mornings with low HRV can mean overreaching, not better form (Le Meur et al. 2014); one
      sentence with Durability only when both get worse in the same weeks.

## Gear

- [ ] **Notes on gear**: a free-text note per device and per piece of equipment (Gear ›
      Electronics and Equipment), e.g. a repair, a part swapped, where it was bought.

## To check on real devices

- [ ] Claude Desktop (free plan): install `trailbook.mcpb`, connect, ask a multi-year
      marathon question.
- [ ] Home Assistant app: port 8100 closed after the update; once entered, reachable from the
      computer; Settings › MCP shows the right address.
- [ ] Windows app (PyInstaller build) and Docker image: extension download and connection.
- [ ] Speed on the Home Assistant Yellow with the full history (`compare_activity_sets` with
      a route, `compare_people` with *together*, `inspect_fit` of a long ride).
