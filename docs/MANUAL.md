# Trailbook — manual

How the numbers Trailbook works out are computed: what goes in, the formulas and the
limits. The specification (`SPEC.md`) says what is shown where; this manual says how it is
calculated.

## Weather help

Did the weather help or hold back a ride or a run? A small meter answers it:

- in the **Weather** column of the effort tables (segment page: Top 10 and All efforts;
  segment card on an activity: Last, Best, Best · last 12 months) — for that effort on that
  segment;
- on an **activity's route map**, under the weather widget, without a background — for the
  whole route.

The meter grows from its middle axis: to the right (green) when the weather helped, to the
left (orange to red) when it held back; a full half is 15 points. Hovering it shows the
breakdown for that case: each part with its points and the sum.

### Where the meter appears

| Activity | Meter | Weather shown |
|---|---|---|
| Rides outdoors (road, gravel, MTB, e-bike…) | yes, ride weights | yes |
| Runs outdoors (road, trail…) | yes, run weights | yes |
| Indoor or virtual (trainer, spinning, Zwift, treadmill, indoor run…) | no | no (the cell stays empty): the model weather is not theirs, and virtual routes have positions in a game world |
| Other sports (walking, hiking, swimming, skiing…) | no | yes |

### Inputs

- **Weather of the activity** (Open-Meteo, see `weather.py`): hourly model values for the
  area (~10 km) of the start (for long routes also the middle and the end): temperature,
  wind speed (km/h, 10 m above ground) and the direction it comes from, rain or
  precipitation (mm), the WMO weather code. One set per activity: on a long activity the
  wind on the segment may differ from the hour of the start.
- **The line**: the segment's line in the riding direction (reversed for efforts ridden the
  other way, ⇄), or the activity's whole route.
- **The sport profile** (below).

### Formula

Points: 1 point ≈ 1 km/h of tailwind on a bike.

1. **Wind along the line.** For every piece *i* of the line (length *lᵢ*, direction
   *dᵢ*) and the direction the wind blows to (*u*, opposite to where it comes from):

   ```
   along = Σ lᵢ · cos(dᵢ, u)          (signed: + with the wind, − against it)
   both  = Σ lᵢ · |cos(dᵢ, u)|
   tail  = wind_speed · along / Σ lᵢ   (km/h; + tailwind, − headwind)
   wind  = tail · W                    (W: the sport's wind weight)
   ```

   Each piece counts by its length, so a loop or an out-and-back line cancels out by
   itself; crosswind pieces count zero.
2. **Wind both ways.** A loop is not quite neutral: the headwind parts take longer than the
   tailwind parts save (more time is spent in them, and drag grows with the square of the
   air speed). The share of the line where tail and head parts cancel out costs a little:

   ```
   mixed = 1 − |along| / both          (0: all one way to the wind, 1: a full loop)
   loop  = −min(L_max, L · wind_speed · mixed)
   ```
3. **Temperature** outside the sport's comfortable range [lo, hi]:

   ```
   temp = −min(T_max, (lo − t) · C)    below lo
   temp = −min(T_max, (t − hi) · H)    above hi
   temp = 0                            inside
   ```
4. **Rain or snow** (one value, the worst applies): snow (WMO 71–77, 85, 86), thunderstorm
   (WMO ≥ 95), rain ≥ 3 mm, rain ≥ 0,5 mm; else 0.
5. **Sum** `score = wind + loop + temp + wet` and the level:

   | Score | Level | Meter |
   |---|---|---|
   | ≥ 10 | helped a lot | dark green |
   | ≥ 4 | helped | green |
   | ≥ 1,5 | helped a little | light green |
   | −1,5 … 1,5 | about neutral | grey |
   | > −4 | held back a little | light orange |
   | > −10 | held back | orange |
   | ≤ −10 | held back a lot | red |

### Sport profiles

| Parameter | Ride | Run | Why it differs |
|---|---|---|---|
| Wind weight W | 1 | 0,35 | Runners are slower: the wind changes their air speed and drag far less in relative terms than at 25–35 km/h. |
| Wind both ways L / L_max | 0,1 per km/h / 3 | 0,035 per km/h / 1 | Scaled like W. |
| Comfortable range lo–hi | 12–24 °C | 8–18 °C | Running makes more heat per minute and cools less by airflow, so cooler is better. |
| Cold C (per °C below lo) | 0,5 | 0,3 | Cold hurts a cyclist more (wind chill at speed). |
| Heat H (per °C above hi) | 0,6 | 0,8 | Heat hurts a runner more. |
| Temperature cap T_max | 8 | 10 | |
| Rain ≥ 0,5 mm / ≥ 3 mm | −3 / −5 | −1 / −2 | Rain makes roads slippery and corners slow on a bike; a runner mostly gets wet. |
| Snow / thunderstorm | −5 / −4 | −3 / −2 | |

### Examples

- Ride, segment straight north, wind 20 km/h from the south, 18 °C, dry: tail +20, mixed 0
  → **+20, helped a lot**.
- The same segment ridden south: **−20, held back a lot**.
- Ride, a closed loop, same wind and weather: tail 0, mixed 1 → loop −2 → **−2, held back
  a little**.
- Ride, 4 °C, 0,5 mm of rain, tailwind 3 km/h along the segment: +3 − 4 − 3 → **−4, held
  back**.
- Run, the straight segment north with the 20 km/h tailwind, 22 °C: wind +7, temperature
  −(22 − 18) · 0,8 = −3,2 → **+3,8, helped a little**.

### Limits

- Model weather for the hour and the area, not the street: trees, buildings and valleys
  change the wind a rider feels; gusts are not in it.
- Wind is taken 10 m above ground; near the ground it is weaker.
- One weather set per activity (the start's hour), not per segment effort.
- The points are a rule of thumb for ranking conditions, not a physical time correction.

## Indoor conditions

Temperature and air of the room, from Home Assistant sensors, for the activity types chosen in
Settings (Home Assistant app).

### Values

- The mean of each sensor over the activity's time, weighted by the time each statistics period
  overlaps it: five-minute statistics (Home Assistant keeps them about 10 days), else hourly
  long-term ones. Read 15 minutes after the activity ends; a sensor with only hourly
  statistics waits two hours, until its last hour is written.
- Temperature range: the lowest and highest of those period means.
- NO₂, O₃, SO₂ and CO in ppm or ppb are turned into µg/m³ at 25 °C.
- **AQI**: European AQI, the worst of PM2.5, PM10, NO₂, O₃ and SO₂, linear between the band
  limits (µg/m³ at index 0 / 20 / 40 / 60 / 80 / 100): PM2.5 0 / 10 / 20 / 25 / 50 / 75;
  PM10 0 / 20 / 40 / 50 / 100 / 150; NO₂ 0 / 40 / 90 / 120 / 230 / 340; O₃ 0 / 50 / 100 / 130 /
  240 / 380; SO₂ 0 / 100 / 200 / 350 / 500 / 750. Above 100 the last band goes on. The mean of
  the activity is used, not the 24-hour mean of official indexes. CO₂ and CO are not part of it.
- **At home**: with Google Timeline history of the time, the longest stay in it (else any move's
  start) must be within 300 m of home — the Google Home stay nearest in time, else Home
  Assistant's home zone. Without history of the time: at home.

### Indoor meter

Runs and rides only; needs temperature or CO₂. There is no wind indoors, so it never says
"helped": the best is neutral. Levels and bar as in Weather help.

| | Ride | Run |
|---|---|---|
| Comfortable range | 14–20 °C | 12–18 °C |
| Per °C below | 0,3 | 0,3 |
| Per °C above | 1 | 1 |
| Temperature cap | 12 | 12 |

- The heat cost is multiplied by `1 + (humidity − 50) / 100` above 50 % (the cap still holds).
- CO₂ above 1 200 ppm: 1 point; then 1 more for every 100 ppm above 1 350 (above 1 350: 2,
  above 1 450: 3 and so on), 10 at most. A sign of a room without fresh air more than a
  measured effect on performance.
- PM and gases do not change the meter; they are in the AQI.

## Segments: both directions

A segment counts in both directions (efforts ridden the other way share its leaderboard,
marked ⇄) when Edit › Direction says so:

| Direction | Counted |
|---|---|
| Automatic (default) | both ways when the end is at most 30 m and at most 3 % of the length above or below the start (end altitude − start altitude, the mean of the first and last five samples of the source activity); otherwise one way |
| Both ways | always both ways |
| One way | only the direction it was created in |

Changing it matches the segment again against every activity.

## Segments: match width and one detour

How close an effort must follow the segment (Edit, per segment; changing it matches the
segment again against every activity):

| Setting | Range | Default | Means |
|---|---|---|---|
| Match width | 15–75 m, steps of 5 | 30 m | every checkpoint (one per 25 m of the segment) must have the track within this distance; the start and end lines are 25 m × width / 30 wide (25 m by default) |
| One detour | 0–500 m, steps of 25 | none | once per effort the checkpoints along up to this many metres of the segment may be missed, when the track comes back to the segment within 2 × detour + 200 m of track |

- The travelled distance may be 0,8–1,3 × the segment length + 100 m, plus 2 × the detour.
- Example: a 1 km segment along a street, run on the other side 40 m away: no effort with
  30 m, one with 45 m. A block walked around (150 m of the segment missed, 200 m away from it
  on each side): one effort with a detour of 150 m or more, none with less; two such blocks
  in one effort: none (one detour only).
- A wide corridor can let a parallel road in: keep it as narrow as the place allows.
- A checkpoint counts where the track first enters its corridor. Over a switchback (two lanes
  closer than the corridor) checkpoints of the lane after the turn are caught already on the lane
  before it, so the track falls behind the segment; that lag (segment metres passed minus track
  metres travelled) is added to the 200 m allowed to the next checkpoint. So a wider corridor
  never loses an effort a narrower one found.

## Top speed over 1 minute (rides)

The best mean speed over 60 s, from the distance between samples, counting only seconds the
data can be trusted:

| Check | Limit |
|---|---|
| samples apart | at most 12 s (smart recording writes a sample every 1–10 s) |
| speed | at most 80 km/h |
| change of speed | at most 3 m/s per second (more is a jump of the position) |
| the device's own speed (Doppler or a sensor) | within 1,5 m/s or 15 % |
| next to a doubtful second | 5 s on each side dropped too |
| the minute's distance vs the track's length | within 10 % |

- A GPS jump of 150 m in one second makes the minutes around it count not at all, so it never
  becomes a record. Rides recorded without a distance stream get no top speed.
- Biggest climb: from a low point to its top; a dip on the way is allowed while it is at most
  25 % as long as the rise before it and loses at most a third of the height gained so far;
  at least 20 m. Steepest 1 km: the highest average grade over 1 km of distance. Both also for
  walks and hikes (Records › Walking & hiking).
- Steps of a walk or a hike: the cadence (steps per minute) times the time of each sample; a
  gap of more than 10 s between samples (a pause) counts no steps.
- Altitude jumps (more than 4 m/s between two samples) are taken out before. A 1 km stretch
  counts only when the height was gained at most 1,5 m/s, its grade is at most 40 % and no 50 m
  of it is steeper than 30 % (the distance jumped, or the barometer drifted while standing).
- Fastest time over a distance, and distance within a time (the longest distance covered in
  12 min on runs, the Cooper test, and in 1 h on rides): from the distance stream. The stretch
  starts or ends on a sample, its other end is interpolated between two samples.
- Indoor rides (virtual, trainer) have records of their own for distances, times, longest
  distance, distance in 1 h and top speed; their power counts with all rides.

## Segments: trend line

The dashed curve on the Trend chart is a robust local regression of the effort times over
the date (LOESS):

- **Local linear fit** around each effort, over the 60 % of efforts nearest in time,
  weighted by distance in days with the tricube kernel `(1 − u³)³`.
- **Robust**: two more passes weight each effort by its residual (bisquare
  `(1 − (e / 6·median|e|)²)²`), so single slow efforts — traffic, a group ride, a bad day —
  barely move it.
- **Over time, not over the effort number**: weeks without riding do not bend it.

Fitness changes over weeks, not from one ride to the next, so the curve shows the level you
are at; the Trend pill is where it ends now. Drawn from 4 efforts on.

## Interval sections (lines on the activity charts)

Shown only while the activity's training type is **Intervals** (detected or chosen in Edit).
`workout.interval_splits`, computed on each visit (about 15 ms) while the person has not moved
any line; moved lines are saved per activity and shown instead (Edit › Reset lines drops them).

1. **Signal**: runs use their speed (what the runner sees as pace; running power drops on a
   fast downhill); other sports their interval channel (power → speed → power estimated from
   speed and grade → heart rate as a share of threshold HR; pool swims: speed from the laps).
   Gaps carry the last value.
2. **Bins**: means over `step` s = a quarter of the channel's shortest bout or recovery
   (power 5 s, speed 6 s, estimated power 7 s, heart rate 11 s, pool 2 s).
3. **Levels**: the split between the two levels of the activity (Otsu on the bins). Needs a
   contrast: high level ≥ 1.1 × the low one (heart rate: 7 % of threshold HR apart).
4. **Pieces**: the bins cut into pieces of steady level — the cut that minimises the squared
   error plus a penalty per piece (optimal partitioning, PELT). Each piece is at least 4 bins
   long; the penalty = 4 × (0.35 × (high − low))² / 2, so a step of a third of the contrast
   held for 4 bins is always a cut.
5. **Work or recovery**: a piece whose mean is above the split is work; neighbours of the same
   kind join. Work shorter than the channel's shortest bout (power and speed 20–25 s, heart
   rate 60 s) is dropped; a dip shorter than half the shortest recovery stays inside the bout.
   Needs 2 bouts.
6. **Edges**: each start and end moves to the sharpest step of the signal (3 s mean) within
   `step` + 5 s: the mean of the next k s against the previous k s, k = a quarter of the bout,
   3–15 s.
7. **30 s minimum**: no detected section is shorter than 30 s — shorter bouts are dropped,
   shorter recoveries join the bouts around them, a warm-up or cool-down under 30 s becomes
   part of the first (last) bout (no line there). Lines the person adds or moves are free.
8. **Lines**: every bout's start and end. When
   nothing is found, the bouts stored by the training type detection are used.

Section values on the strip above each chart: time-weighted averages of the samples between
two lines (power and cadence without the chart's smoothing). Pace / speed of a section =
distance / time where there is distance. When more than half of the sections with values are
narrower than 34 px, the strip closes and the values show in the value flag of the section under
the cursor (Hills too). Zone = Garmin's zone limits from the FIT file.

## Training type Race

`workout.classify`, thresholds in `workout.RULES`; Help › Training types prints the same values.
Checked after Intervals, before Hills, Long, Tempo. All conditions must hold:

| Condition | Formula | Value |
|---|---|---|
| Long enough | time | ≥ 10 min |
| Few pauses | elapsed ÷ time | ≤ 1,25 |
| Heart rate at threshold (every sport) | share of the time with HR ≥ 95 % of the sport's threshold HR | ≥ 60 % |
| Rides with power: race intensity | weighted power ÷ FTP | ≥ 0,90 |
| Close to your best | intensity ÷ your best intensity in activities of the family ±25 % as long, within 365 days | ≥ 95 % |
| Above your typical | intensity ÷ your median of the family | ≥ 1,03 |

- **Intensity** = the median power while in motion when the family's history has power, else
  the median speed while in motion (per-activity medians in `workout_stats`).
- **Threshold HR of the sport** = the sport's own threshold HR from the watch as it is (the
  activity's, else the latest of the same sport); any other (running or default zones, yours, or
  90 % of max HR) × the sport's share (cycling 0,95, running 1,0; Help › Training types › Sports).
  A watch value is the sport's own when no other sport had it within 60 days.
- Without heart rate an activity is never a Race. The heart rate condition keeps hard group
  rides and solo efforts with high power but a moderate heart rate out (they become Tempo or
  Long); a hot treadmill run has the heart rate of a race but not the intensity.

## Easy on the charts (above the tempo line)

**Limit** = the tempo line of the training type detection: 90 % of the sport's threshold HR
(as in Training types: the sport's own from the watch, else × the sport's share, e.g. cycling
0,95). The
same line decides Tempo, so the stat and the training type never disagree. Garmin's zones are not
used here: they are often set from % of max HR, and their zone 2 ends far lower (e.g. 136 bpm
with max HR 191, while the tempo line at threshold HR 173 is 156 bpm), so an easy run would show
"90 % above Z2".

**Above tempo** = time with heart rate ≥ the limit ÷ time with heart rate (samples weighted by
the time to the previous one, at most 30 s). Drawn thick: stretches at or over the limit at least
30 s long, gaps under 20 s joined.

## Climbs (lines on the altitude chart)

Computed in the page from the altitude line of the charts (`climbSections`, `climbCategory` in
`preview.js`). Moved Hills lines are saved per activity like interval lines; the thick climbs
of other activities are not saved.

**Categories** — the cycling scale (Tour de France, Strava): score = length (m) × average grade
(%), which is simply the gain × 100, so the category is set by the metres climbed; the climb
must average at least 3 % over at least 500 m. Every sport uses it. On foot (run, walk, hike)
there is one more class below Cat 4, because Cat 4 is rare on a run.

| Class | Gain | Also needs | Example |
|---|---|---|---|
| Hill (on foot only) | ≥ 30 m | ≥ 5 % average, ≥ 200 m | 300 m × 10 %, 600 m × 5 % |
| Cat 4 (easiest) | ≥ 80 m | ≥ 3 %, ≥ 500 m | 2 km × 4 % |
| Cat 3 | ≥ 160 m | | 4 km × 4 % |
| Cat 2 | ≥ 320 m | | 5 km × 6,4 % |
| Cat 1 | ≥ 640 m | | 8 km × 8 % |
| HC (hors catégorie, hardest) | ≥ 800 m | | 10 km × 8 % |

**What a climb is** (`chartClimbs`): from a low point to its highest point; wiggles under 3 m
ignored; a dip on the way stays part of the climb while it is at most a quarter as long as the
rise just before it and loses at most a third of the height gained so far.

**Every activity except Hills**: no lines. The climbs that have a class are drawn thick on
the altitude line in the class's colour, with their values in a small tag above the climb's
highest point. Hovering a climb shows a circle at its start and its end; dragging one moves that
end along the line and the values (the class too) recompute. Not saved.

**Hills**: lines at the turning points of the profile — a top or a foot counts once the
altitude has moved away from it by 12 % of the activity's altitude range, at least 15 m (a
500 m range: 60 m); smaller wiggles stay inside a climb or a descent. A climb that has no class
as a whole (a long gentle approach to a steep wall) gets lines around its part that has one:
of all its stretches, the one with a class and the most gain × grade, so the stretch takes in
what is around it only while that is at least half as steep; a rest that gains less than the
turning-point step joins it while it keeps a class, and the rest is searched the same way. No turning point inside the activity:
the hill repeat bouts the training type detection stored. Every climb gets
values, with its class when it has one.

**Values of a climb** (in the strip on Hills, in the tag elsewhere): the gain and the class
(both in the class's colour; without a class the gain in the altitude colour), the length and
the time (elapsed, pauses included). On Hills descents stay empty, and the lines can be moved,
added and removed like interval lines.

## Laps (table on the activity page)

Rows of 1, 2, 5 or 10 km. They are built from 1 km laps:

- **Device auto-laps** when every lap but the last is 1 km long (± 25 m): their own values.
- **Otherwise cut from the streams** (the 1 500 points the page loads): a lap ends at the first
  point at or past each whole kilometre. Time is the timer time (a gap over 30 s is a pause); heart rate, power and cadence are averages weighted by time (gaps count at
  most 30 s; power zeros count, heart rate and cadence zeros do not); a last piece under 50 m
  is dropped.

Grouped rows: distance and time are sums, speed is distance ÷ time, the averages are weighted
by time. Device laps of another kind (manual laps, workout steps) are the choice *Device laps*.

## Activity charts (Activities › Charts)

Shown in Manual › Activity charts; the numbers come from `/api/types` (`tile_chart_rules`) and
`TILE_CLIMB` in `preview.js`. Code: `tilechart.py`, drawn by `tileChart()` in `preview.js`.

One small chart per tile, chosen by the training type; the first one the activity has the data
for, else speed over time:

- **Intervals** — heart rate blocks over the interval sections (the person's saved lines, else
  the detected ones); none: the phases.
- **Easy, Tempo, Race** (1/12 of the time), **Long** (1/20), **games** (1/12) — heart rate
  blocks over the phases, each at least that share of the time and at least 60 s.
- **Hills** — the altitude profile (80 points along the distance), climbs darker: a rise
  between turning points of at least 5 m and 12 % of the profile's height.
- **Commute, no type** — the route alone (~160 points, north up), each piece in the heart rate
  zone there; no route: heart rate blocks.

Blocks: width = time, height = average heart rate between resting HR and HR max (the top of
Garmin's zones, else the activity's max), colour = the zone of that average; a dashed line at
the activity's average. Averages are weighted by time, gaps count at most 30 s. Without heart
rate the same from power: 0 W to the top of Garmin's power zones (an open last zone ends 10 %
above its start).

Phases: 15 s means of the heart rate; the zone changes only 3 bpm past a limit (power: 3 % of
the scale); neighbours in one zone are joined; the shortest block under the minimum joins the
neighbour closer in heart rate, until none is shorter.

## Heart rate and power in zones (activity page, Calendar, Activities › Charts)

- From the activity file: Garmin's time in zones (`time_in_zone`), with the zone limits the
  watch used.
- Files without it (virtual rides: training apps write none): counted from the heart rate and
  power lines when the activity is analysed, and kept with the activity, so the zone tiles, the
  heart rate blocks of Calendar and Activities › Charts and the route colours all have them.
  Zone limits = Garmin's of the person's activity of the same sport nearest in time that has
  them in its file (heart rate: else of any sport; power: only the same sport, running and
  cycling power differ; zones counted this way are never borrowed). Each sample lasts until the
  next one; a gap over 10 s (a pause) counts 1 s. Below the first limit = "below zone 1", above
  the last = the top zone. The tile's title says which activity's zones were used.
- No line or no activity with zones yet: no tile.

## Country (activity header)

- The country of the route, from the country outlines the app ships (Natural Earth 1:10m),
  nothing asked of a server: the start point, else the first of ~24 points along the track that
  lies in a country (a start on a beach can fall just outside the simplified outline).
- A route crossing a border shows the start's country.
- Virtual: the country of the app's route (riding at home on a route from New Zealand = New
  Zealand). Apps with a made-up world placed at sea (Zwift): none.
- Without GPS: none.

## Visited tiles (Map › Explorer tiles, everywhere tiles count)

- A tile is visited when the route line passes through it: the tile of every route point and
  every tile on the straight line between two points, also when the line only cuts a corner
  (a walk along the line from one tile edge to the next, `walkTiles` / `explorer.walk_tiles`).
  Between two points on both sides of 180° longitude the line goes the short way.
- Where the GPS signal is missing (no position), no line is drawn across the gap.

## New tiles (activity page)

- The tiles of each size (as on Map › Explorer tiles) this activity's route touched before any
  earlier activity of the same person did; virtual routes count, as on the map.
- Counted in the browser from the stored routes (the same simplified lines the map uses), so it
  matches Map › Explorer tiles; only earlier routes that come near the activity are loaded.
- The card shows only when there is a new tile; the Size badge lists only sizes with new
  tiles, the largest first.

## Together (two people)

Code: `together.py`. Activities (*Activities together*) and the shared activity page, with
two people selected.

**Which activities are compared.** One of each person, both with a route, whose recordings
overlap in time (give or take 5 minutes) and whose route boxes come within about 200 m. A watch
clock is set by GPS, so the times of two watches are compared as they are.

**When two people are together.**

1. Each route is sampled every 20 m, with the clock time of every point. A jump of more than
   500 m between two samples (lost signal, a lift) is no route.
2. A point of one route is *together* when the other person was within the **accuracy** of it
   (Options, 50 m), at most **5 minutes** earlier or later, going the same way (the directions
   over about ±40 m less than 90° apart). People passing each other are therefore not together,
   and neither are two who use one road at different times of the day.
3. A gap shorter than 100 m inside a stretch together is filled; a stretch shorter than 100 m
   is dropped.

**Shared route** = length of the stretches together ÷ length of the route, both measured on the
shorter of the two routes. The two activities are a shared activity when it is at least the
**Shared route** option (10 %). A 5 km run inside a 40 km ride is 100 % of the shorter route.

**Values.**

- *Distance together* and *Time together*: on the shorter route; the time is the sum of each
  stretch's duration (stops inside it count).
- *Meeting*: the first moment both are on a stretch together (the later of the two arrival
  times). It is 0 on the charts.
- *Summary*: sums over the shared activities in the list; the shared route is their average.
  The item of a person adds up their whole activities (together and apart), each once, with the
  average heart rate weighted by time.
- *Filters*: a shared activity passes when one of its two activities passes.

**On the map** the second person's line follows the first one's where they are together and is
drawn beside it, so both stay visible (within the accuracy, it is not exactly where they were).

**Limits.** No GPS, no shared activity (treadmill, gym). A recording stopped and started again
gives two shared activities with the same activity of the other person. Virtual routes of the
same app world ridden at the same time count. Results are cached in the database and worked out
again when a recording changes; the first visit after many new activities or a new accuracy
takes longer.

## Statistics › Timeline

- **Time of day**: an activity counts once in every hour it spans (start to start + elapsed
  time, local time), so a ride from 17:30 to 19:10 counts at 17, 18 and 19.
- **Day of the week**: the day the activity started (local).
- Tooltip averages: distance and elevation per activity; pace (all activities on foot) or speed
  = total distance / total moving time of the activities with a distance.
- **Avg speed** in the summary the same; **Around the world** = distance / 40 075 km, **To the
  Moon** = distance / 384 400 km; **Steps** = the daily steps of the days in the period (only
  the chosen years; Compare years counts the same days in its weeks and months).
- **Compare years, weeks**: week 1 runs from 1 January to the first Sunday after the year's
  first Monday, so it has 7 to 13 days, and the last week of a year may be short. The value
  flag shows each year's dates (a month's only when the filter or today cuts it).
- **Compare years, Avg per month (week)** beside a year: the average of the year's points on the
  chart = the year's total / its months (weeks) in the Time filter, months without activities as
  0, the current unfinished one included.
- **Countries**: the route's country (Manual › Country); without one: Indoor (marked indoor or
  virtual) or No route. Virtual excluded: virtual activities are not counted at all, so the
  shares are of the other activities.
- **Weather breakdown**: outdoors for sure only — a recorded route, not marked indoor, not
  virtual. Kinds from the hour's WMO weather code: Clear 0–1, Cloudy 2–3, Fog 45–48, Rain 51–67
  and 80–82, Snow 71–77 and 85–86, Thunderstorm 95+. Unknown: the weather is fetched when the
  activity is opened, not yet for this one.
- **Garmin points** (with the Garmin Connect sign-in): the points Garmin gives for its badges (1, 2, 4
  or 8 by difficulty). A repeated badge counts its points every time, so the total is the one in
  Garmin Connect; **Badges** counts every time too, so it can be more than the number of different
  badges. Garmin's list gives only the last day of a repeated badge: its earlier days are looked
  for 90 days at a time, every 3 hours, so after the sign-in (or the update that added this) the
  older years fill in over some days. Points without a known day are not on the chart; its title's
  tooltip says how many. The Type filter does not apply.
- **Explorer tiles** strip (the tiles of the routes in the period, chosen size): Max square and
  Max cluster as on Map › Explorer tiles; Cluster tiles = tiles whose four neighbours are visited;
  Cluster span = the max cluster's width or height in tiles, the larger; Connected tiles = the
  largest group of visited tiles touching side by side; Longest column / row = the longest
  unbroken vertical / horizontal line of visited tiles; Most visited = the visits of the most
  visited tile; One activity = the most tiles one activity visited.

## Gear › Electronics

- **Source**: the devices each activity's FIT file names (`device_info`): the watch or bike
  computer or app that recorded it and the connected sensors; built-in sensors are not listed.
  Activities left out of the statistics are not counted; activities without device information
  (GPX and TCX files, also those in a Strava export: Trailbook reads no device from them) are
  only counted under the table.
- **One device = one serial number**, whatever the files call it (a training app lists sensors
  under its own maker, sometimes as another kind or without a model). Shown as an entry that
  names a model, else one of a known kind, else the most common; a watch model given for a
  sensor or a trainer is a misread product number, not a name. Two devices of one model with
  two serial numbers stay two.
- **Entries without a serial number** (some files leave it out) are counted for a device with
  one: a watch sending its heart rate (by its model, or listed as "Watch") for the watch of
  that model; else for a device of the same product; an entry that names no model for a device
  of the same kind (a recording watch, bike computer or app: of the same maker too; never an
  unknown sensor). Of several candidates the one used closest in time. Without a candidate the
  entry is left out.
- **A watch sending its heart rate under a number of its own** (listed as a heart rate strap
  with a watch's name) is counted for the watch of that model.
- **Left out** of this tab (the activity page's Gear tile lists whatever the file names):
  anything without a serial number, unknown sensors (no model: just "Sensor") and a device with
  fewer than 5 activities none of which is in the last 61 days (a test or a mistake in a file). A new device shows from its
  first activity. The scale from Garmin Connect is the exception to the serial number rule.
- A device listed twice in one activity (a watch recording and sending its heart rate) counts
  once.
- **Activities, distance, time, elevation gain**: sums over the activities with the device in
  the Time filter; time is the activity's time as on Compare years. An activity counts in full
  for every device in it, so the sums of the devices add up to more than the activities, and a
  sensor connected for only a part of an activity gets all of it. Which entries are one device
  and its colour always come from the whole history.
- **Scale**: weigh-ins from the scale's FIT files (with its serial number) and from Garmin
  Connect (those marked as from an Index scale; entered by hand ones are not counted); one per
  minute. Connect names no serial number: its weigh-ins belong to the only scale of the files,
  else to an "Index scale" of their own. The Time filter takes the weigh-ins of its days (UTC).
- **Rings**: time of the device / time of the most used device that has a card (retired devices
  have none).
- **First and last used**: the local days of its first and last activity in the Time filter.
- **In use**: with All time the axis starts on the first day a shown device was used, not
  with the first activity. A stretch of use runs from an activity to the next as long as fewer than 30 days
  without the device lie between them; 30 days or more start a new stretch.
- **Battery**: from the last activity (whole history) whose file says something. The watch or
  bike computer that recorded it logs its own level; the value is the last one, at the end of
  the activity. A watch sending its heart rate to a bike computer gives a level too. Other
  sensors send no percentage, only a status — new, good, ok, low, critical — drawn as the
  icon's filling (100, 80, 60, 25 and 8 %) without a number. Red: critical or 10 % and less;
  warning colour: low or 25 % and less. Apps and trainers usually say nothing: no icon.
  Activities imported before this was read are read again once, in the next import run.

## Gear › Equipment (Home Assistant app, or the Garmin Connect sign-in)

- **Notes and service** (wrench badge in the table with the number of entries, Electronics and
  Equipment alike): one list
  of entries per device or equipment, each a date (chosen when adding, today by default) and a
  text; a service is just an entry. The window shows, oldest first, the date, the use up to
  that day, the use since and the text. Use is time for a device (the time of the activities
  it recorded) and kilometres for an equipment (the paired activities); use since = the use
  of the activities after that day, use up to the day = the total now minus that. Equipment
  total is the one in the table (Garmin or Home Assistant), so entries older than the data
  show the part Trailbook cannot see as use up to the day.

- **Time filter**: like Gear › Electronics. With a period, distance, activities, time, types and use are only those of the paired activities in it; the limit is not shown and equipment not used in the period is left out.
- **Garmin gear**: with the sign-in (Settings › Data sources) Options › Add also lists the gear
  of your Garmin Connect account (shoes, bikes, other); add it by hand. If a Home Assistant
  sensor already brings the same gear it is one item and **Garmin's numbers win** (distance,
  activities, limit, retired, and the use and paired activities from the activities Garmin
  gave to that gear, so the history is there at once). Without the sign-in, or when it stops
  working, the sensor alone is used. Nothing is ever changed in Garmin.
- **Moved to other gear**: when you give an activity other gear in Garmin Connect the next run
  sees it (the gear's number or distance changed; at the latest within a week) and the pairing
  follows. Small icons in the table show where an item's numbers come from.

- **Retired**: as in Electronics — the equipment is faded and listed last, or hidden (Options),
  and has no card. Gear retired in Garmin Connect is marked at once; what you choose here wins
  over it and changes nothing in Garmin.
- **How fresh**: Home Assistant is asked at most every 3 hours, for the last 90 days (a new
  sensor: its whole history, once), so a new activity or a change of gear can take up to 3
  hours to show here.
- **Kept**: what Home Assistant gave is stored in Trailbook's database, also through restarts
  and in exports. A sensor that is unknown, unavailable or gone keeps its last values, and
  when Home Assistant does not answer the stored data is shown.
- **Distance**: the sensor's state (m and mi converted to km). **Activities**, **time**,
  **limit** and retired: the sensor's attributes, as Garmin Connect counts them; a sensor
  without them shows none.
- **Use**: Home Assistant's long-term statistics of the sensor, day by day since it records
  them: the difference between the distance at the end of a day and of the day before. A day
  with a growth of 0,3 km or more is a day of use. In use joins days into stretches as for
  devices (30 days).
- **Gear changed later**: moving an activity to other gear in Garmin Connect lowers one
  distance and raises another. A drop takes back the growth of the 60 days before it that adds
  up to it within 50 m (up to 4 days together, or one activity out of a day with several): that
  day no longer counts for this equipment. A drop nothing explains (a distance corrected by
  hand, an older activity) is ignored.
- **Pairing**: every growth is matched with activities of that day or the days before, in this
  order: exactly (within 50 m) one activity of the last 3 days, up to 4 together, the same
  within 14 days, then one activity of the last 60 days (moved to this gear later); then
  roughly (within 3 %, at least 0,2 km) one or up to 4 of the last 3 days, then of 14 days (a
  sensor updated late). The closest pairs are taken first; an activity counts once for one
  equipment, and can belong to several (shoes aside, Garmin can give a ride two bikes).
  Everything is worked out anew each time, so changes made later show on the next visit.
- A change of gear within one day nets out in that day's distance; when it meets another
  change of the same gear that day, the day may stay unpaired.
- **Sport and type**: each equipment is paired with the activities of the one sport that
  explains most of its growth (running and walking, cycling, winter, water, swimming); its type
  and drawing follow: shoes; cycling: trainer when more than half of the paired activities are
  virtual or indoor, e-bike when more than half are e-bike rides, else bike. Options › Type
  sets it by hand: shoes are then paired with activities on foot, bike, e-bike and trainer
  with cycling.
- A growth with no matching activity still counts as use; days before the statistics begin
  show nothing.
- The activity page shows the equipment paired with it in its Gear tile, so a new activity
  gets it only after the sensor has grown.

## Next workout (Calendar › Next workout)

- **Window**: the last 7 days (today included) and the workouts planned for the next 3 days
  (today's only while no activity of its sport is done today). Only the next few days: a plan
  further ahead is an intention, and it would weigh as much as the week already done.
- **Split** by the two thresholds the models are defined by: easy below the aerobic threshold
  (LT1), moderate between it and the lactate threshold (LTHR), hard above LTHR. LTHR is the
  activity's (the watch's, yours, or 90 % of the max HR; without one in its file, e.g. a ride app,
  the latest of the same sport); Garmin records no aerobic threshold, so
  LT1 = 89 % of LTHR (LTHR 167 → LT1 149 bpm). The time comes from every second of the heart rate.
  Each sport is split by its own threshold (a run's LTHR is usually higher than a ride's); the
  tooltip lists the bpm per sport. Garmin's zone 5 often starts below LTHR, so the hard time
  here can be shorter than the activity's zone 5.
  Backup, for an activity without a heart rate stream or a threshold: Garmin's time in zones —
  zones 1–2 and below easy, 3–4 moderate, 5 hard. Activities without heart rate do not count.
- A planned step by its target: heart rate by the middle of its range in bpm against the same
  thresholds; pace (read as a zone from your usual speed, as in the workout estimate) and heart
  rate without thresholds by zone 1–2 / 3–4 / 5; power zones 1–2 / 3–4 / 5–7; no target or
  rest = easy.
- **Form**: now, from the training done (planned workouts not counted). Under it the estimated
  form after the planned workouts of the window: the fitness model run on with their estimated
  loads, going into the day after the last one. The vertical scale beside it:
  fresher up, more tired down, from −40 to +30 (beyond that the bar stops at its end), over the
  form zones of Fitness › Form, 0 marked inside; the solid line is the form now, the dashed line
  the estimate after the plan.
- **Fatigue**: the 7-day average of the daily load (Fitness › Fatigue) against your usual load,
  the 42-day average (Fitness › Fitness). Up to 1,3 × the usual load: within it; 1,3–1,5 ×: high
  (yellow), the load rises faster than the body adapts; over 1,5 ×: excessive (red). The line is
  the limit (1,3 ×); the bar ends at 1,6 × (further when the value goes past it). Hatched: the
  estimated fatigue on the day of the last planned workout, with their estimated loads (only
  when it is higher than now), coloured by its own level. Shown before the form: fatigue says
  whether the load is too much, the form whether you are rested today. The limits are Gabbett's
  (2016, Br J Sports Med 50: 273–280); later work questions the ratio as an injury predictor
  (Impellizzeri et al. 2020, IJSPP 15: 907–913), so the tile speaks of load only.
- Why not Garmin's zones alone: their zone 4 ends near the lactate threshold, so it is mostly
  between the thresholds (moderate), and most of zone 3 is below the aerobic threshold (easy).
- **Models** (easy / moderate / hard): Polarized 80 / 5 / 15, Pyramidal 75 / 20 / 5, Threshold
  55 / 35 / 10.
- **Polarization** (`suggest.polarization_index`, `PI_DAYS`, `POLARIZED_PI`): its own segment
  after the split, from the sessions done in the last 30 days (today included; no
  plan), split the same way. Treff et al. (2019, Front Physiol 10: 707): PI = log₁₀(easy ÷
  moderate × hard × 100), the shares as fractions; over 2,00 polarized. No hard time: 0; more
  hard than easy: no value (not valid in the study); no moderate time: 0,01 for it and 0,01 off
  hard, as in the study (80 / 0 / 20 → 3,18). The polarized model (80 / 5 / 15) gives 2,38.
- **The next session**, the first rule that fits:
  1. Form below −30: rest.
  2. A hard day (≥ 10 min hard) yesterday or today and form below +5: easy (rest with form below
     −20).
  3. No session of 90 min or more in the 7 days and none planned, form −20 or higher: long.
  4. Hard time short of the model by the most (at least 3 points), form −20 or higher: intervals.
  5. Moderate time short of the model (at least 3 points), form −20 or higher: tempo.
  6. Otherwise easy.
- **Sport**: of the endurance sports done at least twice in the last 4 weeks (run, ride, swim,
  walk, hike, winter, water), the one whose share of the time fell most in this window (plan
  included) against those 4 weeks.
- **Length**: the sport's usual session (median of 4 weeks), long = 1,5 × that and at least
  90 min; to 5 minutes.
- **Plan notes**: when the plan puts an intensity more than 10 points past the model, the
  planned workout with the most of it is named (make it easier, or add hard work when easy is
  too much).

## Goals (Home, Settings › People)

- **Done**: the sum of the measure over the activities of the sport in the running calendar week
  (from Monday), month or year, by the activity's local day. Excluded activities do not count. A
  goal added during the year counts from 1 January.
- **Even pace** (the tick on the bar; months and years): target × days that are over ÷ days of
  the period. Today is not over yet.
- **Ahead / behind**: done − even pace. Under one day of the pace: *On track*. A week has no
  pace, only what is left.
- **Monthly check** (yearly goals): each month against target ÷ 12, on its own; a surplus or a
  shortfall does not move to the next month.

## Calendar: steps, floors, stress, day length

Code: `fitfile.parse_monitoring`, `analysis.daily_values`, `dayLength()` in `training.js`,
`weather.forecast`.

The day values are for the whole day, not only the activities. They come from Garmin
Connect's daily summary (fetched with the Garmin downloads: steps, floors ascended, average
stress as Garmin shows them). Days Garmin has no summary for take them from the watch's
monitoring files (export folder or uploads), computed like this:

- **Steps** — the watch keeps a running total per kind (walking, running) that starts again
  at local midnight; the day's value is the largest total of each kind, added up.
- **Floors** — the day's ascent (an undocumented running total in mm, also reset at midnight)
  ÷ 3.048 m (10 ft), rounded down. No floors but an ascent: the ascent in metres.
- **Stress** — the average of the day's readings (one a minute, 0–100); readings the watch
  marks as not valid (during activities, off the wrist) are left out.
- A total written exactly at midnight belongs to the day that ends. Local days use the file's
  own time zone. Several files of one day: running totals take the largest value, stress
  readings are pooled.

From today on, days without these values show:

- **Day length** — sunrise to sunset at the latitude of the latest activity's start: the sun's
  declination of the day, −23.44° × cos(360°/365 × (day of year + 10)), and the sun 0.833°
  below the horizon (refraction and its radius). Within a few minutes of the published times.
- **Forecast** — Open-Meteo daily forecast (16 days) at the same start, rounded to 0.01°:
  sky of the day, lowest–highest temperature, rain, strongest wind and its main direction.
  Kept for 3 hours.

Month summary: sums of the month's activities; steps and floors as totals with the average of
the days that have them; stress as the average of the days' averages.

## Wellbeing › Movement

- **Days**: steps and floors as in the Calendar (monitoring files; Garmin Connect's daily summary
  wins); intensity minutes and active calories only from Garmin Connect.
- **Goals** (Options, per person): steps a day 10 000, floors a day none, intensity minutes a week
  150 — the same every day, Garmin's own goals are not used.
- **Dot**: size grows with the square root of the share of the goal, up to 120 %; colour opacity is
  7 % + 93 % × share² below the goal, full at the goal and above; from 1,5 × the goal the colour turns
  towards red, fully red at 2,5 ×. Without a goal the 90th percentile of the values stands in for it
  (no Goal met, Streak, red). Weeks and months: the average day of the days with data.
- **Goal met**: share of the days (weeks, months) at the goal or above. **Streak**: the longest run
  of days in a row at the goal.
- **Best day / Worst day** (steps, floors, active calories): the days of the period grouped by
  weekday; the weekday with the highest and with the lowest average (days with data only).
  Hovering marks those days; a chart by week or month shows that weekday alone in each (its
  average).
- **Weeks** as in Statistics: they start on Monday, the days before the first Monday of a year
  belong to week 1. A column stands at the middle of its week or month.
- **Intensity minutes**: moderate + 2 × vigorous, as Garmin counts them; a week or month shows the
  average day × 7 (a week).
- **Floors** and **active calories** (burned by moving, without the resting part): the average day
  of the week or month.

## Sleep

Everything comes from Garmin Connect. A night belongs to the day you wake up, and times are the
watch's local time. The Garmin key's night is used; for a day it has none, the night of the
optional Garmin Connect sign-in is shown (such a night may lack the heart rate, HRV and Body
Battery curves, which come from the key).

- **Nights from the watch's files**: a day Garmin Connect has nothing of (before its data starts)
  is read from the sleep, HRV and monitoring files of a Garmin export; a day is never taken from
  both. A night of Garmin Connect without curves (Garmin keeps them only for months) keeps its
  numbers and takes the missing curves from the watch: heart rate, breathing, Pulse Ox, stress and
  Body Battery during its sleep, the stages and HRV only when the watch has the same night (start and end within
  15 minutes). Heart rate, Body Battery and stress by hour take the watch's curve the same way,
  each on its own and only for a day Garmin Connect has no readings of. The night page says
  where a night came from when you point at its times. A night of the files has no sleep need
  and no Body Battery charged. The watch rates the score's parts as numbers; they become Garmin's words at
  Excellent from 90, Good from 80, Fair from 60 (restlessness from 80, 70 and 60, as Garmin
  Connect rates the same nights), and the stage shares are the stage's time against the time
  asleep. The night's heart rate, breathing and Pulse Ox are the average, lowest and highest
  of the watch's minute readings during the sleep (Pulse Ox comes out 1–2 % below Garmin's).
  The resting heart rate is the watch's value of that day.

- **Garmin account export** (Settings › Data sources, the whole ZIP as Garmin sends it): its files
  only fill gaps in the same way. What Garmin Connect gave is never changed, activities already
  there are skipped and activities you deleted do not come back. The JSON files of the export
  (daily summaries) are not read. In Settings › Imported a file that gave sleep, heart rate,
  stress or other daily values is marked *health data*; *skipped* are files nothing was read from.

- **Sleep score** (0–100) and the ratings of its parts are Garmin's. Garmin gives the parts only as
  words, so a line has four heights: Poor 1, Fair 2, Good 3, Excellent 4. Poor ends right after
  the bend and each rating above it is one equal step higher. A column of several
  nights shows their average (also between the steps).
- **Averaging**: when the nights of the period do not fit, a column shows the average of a week
  (Monday to Sunday), and when the weeks do not fit either, of a month, over the nights that have
  data. How many columns fit depends on the width of the screen. Bedtime and wake-up always show
  every night.
- **Scale of bedtime and wake-up**: from 20:00 to 12:00. It widens only when more than one night in
  ten starts earlier or ends later; fewer such nights (a change of time zone, say) are cut at the
  edge. Their times still count in the averages, the trend and the earliest and latest value.
- **Stages**: deep + light + REM is the time asleep; the time awake is shown on top and not
  counted. **Sleep need** is the amount Garmin recommended for that night.
- **Trend of bedtime and wake-up**: at each night a straight line is fitted to the nights around
  it, the near ones counting most (the same fit as the weight trend), so single late nights do
  not bend it much.
- **Sleep time on a night page**: "longer than 43 %" is the share of the nights around (up to 30
  before and 30 after) that were shorter than this one, "shorter than" the share that were longer.
- **Cloud of bedtimes and wake-ups**: the shaded box holds the middle half of the nights around,
  in both times.
- **Heart rate, respiration, Pulse Ox cards**: each line is one night from its lowest to its
  highest value, the dot its average; up to 30 nights beside this one, 15 before and 15 after,
  else more of one side. **Resting heart rate** is the value Garmin gives for that day.
- **Night page**: the heart rate card's lowest and highest come from the heart rate readings
  during the sleep, the average from Garmin. HRV columns are 5-minute values, red when below the
  lower end of your balanced range. Body Battery charged is Garmin's value for the sleep, at
  bedtime = the value at wake-up less what was charged. Where a Body Battery reading does not
  fall on the first or last minute of the night, that point lies on the line between the readings
  on both sides.
- **With the Garmin Connect sign-in**: the stages come as stretches of deep, light, REM or awake
  (their totals equal Garmin's), drawn as a column a minute; the breathing is a reading about every
  2 minutes (0 and below are not shown); the stress through the night about every 3 minutes
  (unmeasured stretches are left out).
- **Restlessness marks**: the colour comes from Garmin's movement level in the minute of
  the restless moment: light below 0,7, medium below 1,3, strong from 1,3. The three steps are
  Trailbook's own, not Garmin's.
- **Skin temperature card**: the dots are the other nights around with a value; "on average" is
  their mean. **Restlessness card**: "usually" is the mean number of restless moments of the
  other nights around (up to 30 before and 30 after).
- Garmin keeps the curves (heart rate, HRV, Body Battery) only for the last months; older nights
  show the tiles without them, unless the watch's files of those nights were imported. The
  stress, breathing and sleep stages over the night need the sign-in or the watch's files.

## Wellbeing › Stress & recovery

Everything comes from Garmin Connect. A night belongs to the day you wake up; days are the watch's
local days. A day Garmin Connect has nothing of takes HRV with its baseline, the resting heart
rate and the heart rate, Body Battery and stress by hour from the watch's files (see Sleep); the
day's Body Battery (low, high, charged, drained) and time in each stress level stay empty there.

- **Averaging**: a column is a day up to 60 days, a week (Monday to Sunday) up to 52 of them, then
  a month. Every value is the average of the days in it that have it; HRV, the baseline, resting
  heart rate, Body Battery and stress alike.
- **HRV**: the night's average (ms), Garmin's 7-day average and its balanced range (baseline) for
  that night. A night is *balanced* inside the range, *unbalanced* between the low limit and the
  range or above it, *low* under the low limit (Garmin's own status when it gives one). A column of
  several nights takes the state of its average. The plane under the axis: a day with flights of
  3 000 km or more together (the day of departure). Distance stands for a hard travel day, not
  for the time zones crossed: a long flight south crosses few of them.
- **Resting heart rate**: Garmin's value for the day. The trend is the same fit as the weight's:
  a line fitted to the days around each one, the near ones counting most.
- **Body Battery**: the lowest and the highest level of the day, what it charged and drained
  (Garmin's values). The highest is mostly the level at wake-up.
- **Stress**: Garmin's time in rest and in low, medium and high stress (levels 0–25, 26–50,
  51–75, 76–100). A level Garmin leaves out counts as no time. The time it could not tell
  (activity, off the wrist) is not drawn. *Average level* is Garmin's 0–100 value.
  *Stressful weekday* is the weekday with the highest average level.
  An average level is put in its level after rounding (25 is *rest*, 26 *low*), the same on the
  tiles, the gauge and the lines.
- **By hour**: the average of the readings in each local hour (heart rate about every 2 minutes,
  Body Battery every quarter of an hour); a row of weeks or months averages the same hour of
  its days. Garmin keeps these curves for the last months only: earlier rows come from the
  watch's files (Body Battery every 3 minutes) or stay blank.
  *Biggest drain* is the awake hour in which the average Body Battery fell most against the hour
  before; *Heaviest hours* marks the cells (an hour of a row) whose Body Battery fell, against the hour before, by at
  least the upper quartile of all falls while awake (at least 8 falls are needed); *Peak hour* and *Calmest hour* count the awake hours only (hours inside a sleep window
  are left out); an hour needs readings on a quarter of the rows. The sleep frames are Garmin's
  sleep windows (the evening part on the row before); on weeks and months the average window.
- **Stress by hour** (from the Garmin Connect sign-in, else the watch's files, a reading a minute): Garmin measures stress about every 3 minutes;
  the readings of an hour are averaged (activity and other times it could not tell are left out).
  *Most stressful hour* and *Calmest hour* count the awake hours only; *Heaviest hours* marks the
  awake cells in the top quarter of all of them (at least 8 are needed).
- **Training readiness** (with the sign-in): Garmin's score of the morning (else the first of the day);
  the levels are Garmin's (Prime from 95, High from 75, Moderate from 50, Low from 25). The parts in
  the tooltip are Garmin's percentages (sleep, HRV, stress history, load, recovery time, sleep
  history). *Recovery time* is read as minutes from the day's last entry and shown in hours; the
  meaning was guessed from the values, compare it with Garmin Connect.
- **Steps by time of day** (with the sign-in): Garmin gives the steps of a day by quarter of an hour;
  the strip shows the average of the days of the period that have them. The quarter data is
  downloaded from the first sign-in on, 90 days a day, so older days fill in over the next days; until
  then the strip counts fewer days than the Steps a day chart does.
- **How far back the sign-in goes:** to *Download from*, else the first activity, else a year - but
  never before the first day of your watch, once the API key has downloaded the daily summaries all
  the way back. For a day without a watch Garmin still sends an answer with nothing in it; it is
  not stored and not listed under Imported.
- **ECG:** with the sign-in, once a week (or on *Download now*) new recordings of the watch's ECG
  app are added to Health as tests with Garmin's PDF report. Recordings made before the first check
  are not fetched; a deleted one does not come back. The result is Garmin's, not a diagnosis.
- **Training load** (Additional series): Fitness's daily load, the average over the days of the
  column (rest days count as 0). The load of a day is felt in the nights after it, so it may show
  one column before an HRV dip - a coincidence in time, not proof of a cause.
- Not available: training readiness and recovery time (not imported), stress and steps by hour
  (not in Garmin Connect's API).

## Fitness › FTP, lactate threshold, race predictions

With the Garmin Connect sign-in, from what Garmin keeps itself (the history is read back to the
*Download from* date, then a day at a time). Each value stands until the next one Garmin gives.

- **FTP**: Garmin's cycling functional threshold power. This is the value Garmin keeps; the training load is
  computed from the threshold of the watch, the one entered in Settings or the activity's own
  corrected FTP, so the two can differ.
- **Lactate threshold**: Garmin's running threshold, shown as pace (min/km) with the heart rate at
  the threshold. Garmin keeps the speed tenfold (0,4 for 4,0 m/s); it was checked against the
  pace of the runs.
- **Race predictions**: the time Garmin predicts for 5 km, 10 km, a half marathon and a marathon
  from your recent training and fitness; Garmin gives one for every day. The trend is the same fit as
  the weight's. *Progress* is the change of the predicted time over the period (negative: faster).

## Fitness age

With the Garmin Connect sign-in, Garmin's own number, taken as it is (not computed by Trailbook):
the age your body performs like, from vigorous activity, resting heart rate and body fat or BMI.
Lower is younger. *Achievable* is Garmin's own value too; it can be above your current fitness
age. *Your age* is the age in Garmin Connect. Not every account or watch has it.

## Wellbeing › Body

- **Weigh-ins** come from a scale's FIT files and from Garmin Connect (scale and manual entries);
  a value not measured (0) is left out. One weigh-in from both (the same minute) counts once, with Garmin Connect's
  values; the file adds what those lack.
  A full body composition has the fat %; muscle and bone are the scale's kg.
- **Layers** (share of the weight): fat = fat %; muscle = muscle kg ÷ weight; bone = bone kg ÷
  weight. The rest of the weight (organs, skin, water outside the muscles) is not drawn.
- **Silhouette**: the last weigh-in with a full composition (any time), the layers stacked from
  the feet up in their share of the height.
- **Weeks / Months**: each value is the average of the weigh-ins of that week or month that have
  it.
- **Trend** of the weight: at each weigh-in (or period) a straight line is fitted to the weigh-ins
  around it, weighted by their distance in time (Gaussian, width *h* = the shown span ÷ 16, at
  least 10 days; further than 4 *h* left out), and its value on that day is the trend. A longer
  period so gives a smoother line, and its end does not lag behind. Where the weigh-ins around
  bunch together the slope is held back (ridge (h ÷ 4)²). The change over the period: the trend
  at its last weigh-in minus at its first.
- **Training load** (Additional series): the daily load of Fitness as a 30-day moving average (the
  mean of the 30 days up to each day; a week or month: up to its last day).
- **BMI**: the scale's value of each weigh-in; the tile shows the last one of the period, and its
  highest and lowest.
- **VO2 max**: the watch's estimate after a run and after a ride (each sport its own, from the
  activity's file), standing until the next one; the tile shows the last one of the period per
  sport, with the period's lowest and highest.
- **Days** of the weigh-ins are UTC days (a scale file has no time zone).

## Time of an activity: timer and elapsed

Trailbook uses no moving time. An activity has two times, both from the watch's file:

- **Time** (timer time) — while the watch was running: pauses on the watch left out, standing
  still with the watch running counted. Used everywhere: lists, calendar, weeks, totals,
  targets, pace and speed, load. Files without a timer (GPX, TCX, Strava): the elapsed time.
- **Elapsed time** — from start to finish, pauses included (the activity page, under Time).

The activity charts can also run on the timer time: a gap over 30 s in the samples is a pause
(the watch records nothing while paused) and counts 1 s.

## Planned workouts: estimates and what goes to the watch

Code: `planner.py` (`estimate`, `icu_text`, `RULES`), `icu.py`.

- **Zones** are Garmin's zones of the person's latest activity of the sport: heart rate zones
  1–5 (zone *z* = from its lower limit to the next zone's), power zones 1–7 (from 0 W; an open
  last zone ends 10 % above its start).
- **Usual speed**: the median average speed of the latest 10 activities of the sport longer than
  10 min and 1 km (none: run 2,8 m/s, ride 7 m/s). A step's speed = usual speed × a share by
  zone (heart rate 0,85 / 0,93 / 1,00 / 1,07 / 1,13; power 0,80 … 1,15); a zone range uses its
  middle, a rest step stands still.
- **Rest** takes a time only; a distance is covered moving, so it is a **Recovery** step.
- **Time and distance**: a time step's distance = time × speed; a distance step's time =
  distance ÷ speed. Repeats count every time.
- **Load** (as for an activity): per step hours × intensity² × 100, intensity by zone — heart rate 0,55 / 0,70 / 0,82 /
  0,92 / 1,02; power 0,50 / 0,65 / 0,82 / 0,97 / 1,12 / 1,30 / 1,50.
- **Kind**: Intervals — a repeat with an interval step in zone 4 or higher; Tempo — an interval
  step of at least 10 min in zone 3 or higher; Long — at least 90 min; else Easy.
- **Pace targets** (runs) have no Garmin zones: the step's speed (the middle of its range)
  against the usual speed is read as a heart rate zone through the speed shares backwards
  (between two shares in proportion), for the chart, the load and the kind; the step's time /
  distance uses its own pace. Sent as % of intervals.icu's threshold pace (speed ÷ threshold
  speed, rounded to 1 %). A new pace range for a zone: usual speed × the zone's share, ±2 %,
  to 5 s.
- **Steps on the watch**: each step and each repeat counts one (at most 50).
- **Sent to intervals.icu** as text: warm-up and cool-down under their headings, a repeat as
  `Main set Nx`, each step `- cue length target`. Heart rate targets as % of intervals.icu's
  threshold heart rate (LTHR; without it % of its max HR), rounded to 1 %, so the watch gets
  Garmin's limits whatever zones intervals.icu uses; power targets in watts. Digits are left
  out of cues (they would be read as the length).
- A placed workout is sent 1 minute after it was placed or moved; intervals.icu not reachable
  or a server error: again 10 minutes later.

## Fitness: training load, fitness, fatigue, form

Shown in Manual › Fitness; the constants come from `/api/types` (`fitness_rules`), the zones
from `FORM_ZONES` / `RAMP_ZONES` in `training.js`. Code: `analysis.py`.

### Load per activity (no unit, one hour at threshold = 100)

Every sport. The first method the activity has data for; duration = the timer time.

1. **Power** — h × intensity² × 100, intensity = weighted power ÷ FTP (weighted power: 4th-power
   mean of the 30 s rolling power, stops = 0 W). Needs a power stream and an FTP: the watch's per sport (cycling FTP
   for rides, running FTP for runs with running power), or the person's own for any sport,
   or the activity's corrected FTP. The power has to cover at least 75 % of the timer time: a
   meter that dropped out would count as 0 W, so the next method is used instead. With no other
   method, the weighted power of the measured seconds counts for the whole time.
2. **Running pace** — h × intensity² × 100, intensity = average speed ÷ threshold speed. Outdoor runs, only
   with a threshold pace set by the person.
3. **Heart rate** — TRIMP per second: HRr = (HR − rest) ÷ (max − rest), weight =
   HRr × 0,64 × e^(1,92 × HRr) for men, HRr × 0,86 × e^(1,67 × HRr) for women (Banister's
   constants, Morton, Fitz-Clarke & Banister 1990; the sex from Settings › People, not set: the
   men's; changing it recomputes the person's load), summed per minute and divided by 60 min × the weight at
   threshold HR, × 100. Needs ≥ 60 s of heart rate; without a stream: the average HR over the
   timer time. A second has heart rate from its own sample or the one at most 10 s before; timer
   time without it (sparse recording, a strap that dropped out) counts at the activity's average
   HR (without one, at the average of the measured seconds). Then the load is an estimate.
4. **None** — no power and no heart rate: in totals, not in fitness.

### Fitness model (daily)

- Daily load = sum of the day's activities (local date); no training = 0. Activities excluded
  from the statistics count too.
- The Time filter only picks the days shown: fitness and fatigue always run over the whole
  history. With years that are not side by side the lines break over the years left out.
- Fitness (CTL) += (load − CTL) × (1 − e^(−1/42)) ≈ 2,35 %; Fatigue (ATL) the same with 7 days
  ≈ 13,31 %. Both start at 0 on the first day with a load.
- Form (TSB) = yesterday's CTL − yesterday's ATL. Ramp rate = CTL − CTL 7 days ago.
- Pills on the Fitness chart: **Max fitness** = the highest CTL of the shown period; **Max
  fatigue** = the highest average ATL over 7 days in a row in the shown period (one day's peak
  says little), placed at the last day of that week.
- The activity page's **Load** tile shows the activity's own load (the one the calendar adds up
  and fitness and fatigue are built from), next to Garmin's training load (its own scale) and
  the Body Battery change (both from Garmin Connect, not computed here).
- The model is Banister's impulse-response model (fitness and fatigue as decaying sums of
  training load), in the 42 / 7-day form used by performance-management charts.
- Form zones: Detraining > 25, Fresh 5 to 25, Neutral −10 to 5, Productive −30 to −10,
  Overreaching < −30 (limits after Joe Friel). Ramp: Too fast > 8, Building 0 to 8, Losing fitness < 0.

### Thresholds, per value

1. The person's own (Settings › People, pencil; rows with a *valid from* date).
2. The watch's, from the activity's FIT file; missing: the nearest activity's (latest before,
   else first after). FTP only within the sport (rides, runs). A **running FTP of 200 W**, or the
   person's first running FTP when it stays the same for at least 20 runs over 180 days, up to
   the person's first run with another value is the watch's default, not a measured one (some
   models never measure it; a measured one moves within weeks): it is left out, so those runs take their load from the pace or the
   heart rate, and their training type does not use it. With neither, the load still comes from
   the power and that value, as an estimate. After another value it counts, and so does one the
   person set. Cycling keeps its 200 W.
3. Estimate: HR max = highest recorded max HR (100–230 bpm), resting HR = 60 bpm, threshold
   HR = 90 % of HR max.

A changed threshold recomputes all of the person's activities. The ⚠ on the Fitness page:
resting HR default or HR max from the recordings (not accepted with *Use estimate*), or a
year using watch values more than 365 days away.

### Chart summaries (Fitness and fatigue, Form, Monotony and strain, Durability, HRV)

A few sentences under each of these charts about the days in view (Time filter and zoom),
written in the browser from the chart's own data and the period's activities (`summaries.js`;
rules, not AI: the same days always give the same text).

- **Facts.** Each fact has a condition it must meet in the data and a priority. Priority 0-1
  always (the shape of the line, its cause, the state at the end, the last 7 days), 2-3 while
  the text stays under ~650 characters, 4-5 only to reach ~330; at most 6 sentences, told in
  order: shape → cause → details → fatigue → the last 7 days. What counts, in this order:
  quality, accuracy, depth, length; no sentence is added only to fill.
- **Shape of fitness.** Phases of at least 21 days (rise, fall, hold: a change under 8 % of the
  period's range, at least 2,5), found at weekly turning points and moved to the real high or
  low within 6 days; told as a path of at most 4 moves, the high and the low always on it.
- **Cause.** The 6 weeks before the last turn against the time after it: activities a week,
  weekly load, the sport that changed most (≥ 30 a week and ≥ 30 % of the change), the longest
  break (≥ 5 days without load). With a load within 12 % of before: the model's own reason
  (fitness rises while the weekly load is above 7 × fitness). "Most of the drop" only when
  ≥ 60 % of it came after the turn and no similar drop came before.
- **Other facts.** Ramp rate over 8 (only with fitness ≥ 10), the heaviest week (> 1,4 × the
  usual), the busiest and the quietest month (periods ≥ 120 days), sports' share of the load,
  rest days, the biggest session. Form: the zone at the end and its meaning, the change in 7
  days, time in each zone, overreaching days, the most tired and the freshest day with their
  cause (a session the day before, a break, a lighter week), the biggest one-day drop, the
  rhythm of hard blocks and easier weeks.
- **Reading hints**, at most two per text, only where they explain what is in view: the gap
  between the lines is the form below; a fatigue peak that fitness barely shows; what a
  fitness of 45 means in load a week; form shows a session the day after; below zero is normal
  while building; the colour of the bands (not when they are hidden).
- **Edge cases.** Under 3 days: no text. No load in the period, or too little training for a
  trend (under one activity in two weeks, or fitness under 8): the activities themselves and
  the fade since, no trends. History starting inside the period, a period ending in the past
  ("on 31 Oct" and the past tense instead of "now"), Fatigue hidden (nothing about it), years
  that are not side by side (the last stretch only).
- **Columns.** The sentences go into columns by topic: Fitness (shape, cause, details) ·
  Fatigue (with the gap to fitness) · Last 7 days, and Now (or the last day of a past period:
  the zone, the last 7 days) · In this period (time in zones, the rhythm) · Notable days. In a
  column a sentence leaves out what its title says ("You were fresh…", "A light week: …").
- **The last 7 days** are compared with the average of the 6 weeks before them (7 × fitness a
  week earlier: what fitness stands for), and what follows is said as the model's rule ("a
  week under that average lowers fitness"), not as something found in the data.
  When only one column would have text, the text stays one paragraph.
- **Monotony and strain.** A column per line, as both are little known: Monotony (the daily
  loads of the last 7 days with their zone and why: rest days, similar loads; that it compares
  the days' loads only, whatever the sport or session type, and that the bands are for this
  line only; the period) · Strain (what it is and that it is read on the right axis; the latest
  against the person's typical, the median of the period; no bands, as Foster found the limit
  personal: most minor illnesses came when an athlete went over their own strain level; the
  highest) · Notable weeks (the week of the highest strain against the heaviest week, when that
  one carried at least 15 % more load: rest days or less alike days kept its strain lower; days
  when both were high, monotony over 2 and strain over 1,5 × the typical: Trailbook's rule, not
  the study's, like the bands; the last two illnesses or injuries from Health in the period,
  each with the highest strain in the 10 days before it: "came 4 days after strain peaked at
  1 655 (3,7 × your typical)" from 1,5 × the typical, else "did not follow a high strain". The
  10 days are Trailbook's choice; the sentence says when, not why, and is no medical reading).
  The same illnesses and injuries are icons under the chart. A trend only from the typical
  of months (weeks under 120 days), at least 6 of them, the first and last third apart by more
  than half the usual spread and the middle between them; a month (week) whose monotony
  stands out is told apart and left out of the trend; never from the first and last day, as
  both lines jump from day to day. Little training: one paragraph. A little more room than
  the other two (up to ~1 050 characters, 9 sentences), as each line needs explaining.
- **Illnesses and injuries** from Health explain breaks: a break during one (under way then, or
  begun at most 2 days before; an entry without an end date counts as its first day) names it —
  "with a 7-day break from 22 Sep, when you logged “Cold”", "the longest break was 7 days, from
  22 Sep, during “Cold”", on Form "the freshest day … after a 7-day break during “Cold”: rested,
  but not from easy training". When form is fresh (or detraining) after an illness under way or
  over in the last 7 days, with a break of 3 days or more in it, the text says the break made
  the form, not easy training, instead of "ready for a race". No single session is linked to an
  illness.
- **Durability.** Two columns, runs and rides apart: Now (the median of the last 5 of each
  sport with its zone, "was … to 7 Oct" when that is over 30 days old; the last session with
  its air temperature or "indoors" — over 5 % at 22 °C or more "heat alone raises drift", at
  under 15 °C "so not the heat" — and a note when the morning HRV was under its usual range;
  what the dots and lines are) · In this period (the sessions over the zones, from 5 of a
  sport; **heat**: with 4 sessions or more at 22 °C or more and 4 cooler, their medians — over
  3 points apart "heat raises drift on its own" (Coyle and González-Alonso 2001), adding when
  half or more of the sessions over 5 % were cooler that heat is not the whole story; else
  "heat does not explain" it; without enough hot sessions, when 60 % or more of the sessions
  over 5 % were cooler, that heat does not explain them; **indoor against outdoor** with 5 of
  each and medians over 4 points apart; a trend only from months with 3 sessions or more, by
  the rule of Monotony and strain, saying whether the later months were also warmer (5 °C or
  more) or not; else the month that stands out most, with its average temperature (warm from
  20 °C, cool under 15 °C: "heat does not explain it"), or the note that hills, wind and heat
  raise drift too; **morning HRV** (Garmin's, under the low end of its usual range or not) with
  4 cooler sessions in each group: more drift on low mornings by over 2 points is a hint, not a
  rule; a drift below 0 explained once). Under 5 sessions of each sport: "too few to read a
  trend". One session is never a finding: drift is noisy. Temperatures are the hourly weather
  of the place (Activity › Weather), not the watch's sensor, which the wrist warms.
- **What is ordinary for you** (`usual.py`; the columns under Route and the HRV text). The limits
  are the same rule for everyone, applied to each person's own history, never fixed numbers taken
  from one person:
  - **A reading** (resting heart rate, sleep, stress): its usual is the median of the 28–30 days
    before, its swing a robust standard deviation (median deviation × 1,48, from 14 days).
    Outside one swing it is raised, outside two clearly raised (about 1 day in 6 and 1 in 40 by
    chance). At least 2 bpm, 40 min of sleep and 5 points of stress, as less is within the
    reading's own precision. With fewer days nothing is said about it. Under 6 h a night is short
    for anyone who usually sleeps 40 min more than that.
  - **HRV from one night to the next:** the swing of the person's own night-to-night changes over
    the last year, else half the width of Garmin's range for them.
  - **Training load:** 100 is an hour at the threshold for everyone, but what it asks depends on
    fitness (CTL going into the day; in the first weeks corrected for starting from zero): an easy
    day is under 0,5 × fitness (or 20), a hard one from 1,5 × (at least 40), a very hard one from
    2,5 × (at least 80).
  - **Form:** tired from −30 % of fitness (at least −10), fresh from +25 % (at least 5); not told
    in the first 42 days of data, when form falls for everyone.
  - Scales of Garmin keep Garmin's own words: Body Battery very low up to 25, readiness low under
    50, stress medium over 50, sleep score poor under 60 and good from 80.
- **The three columns under Route** (activity page; facts from `/api/activities/<id>/session`,
  `session.py`, wording and limits in `summaries.js`): Before · The session · After. Each starts
  from what mattered; plain figures fill a side column up to about 320 characters and the middle
  one up to about 520. Commutes and walks get two or three sentences. Sentences that come often
  have several phrasings, taken in turn by the sessions of a sport, so neighbours differ.
- **Before** (`session.before`): what was true going in, against the person's own usual of the
  28 days before. What stood out gets its own sentence, the ordinary readings share one. It does
  not foretell the session: how much such readings say about one session differs from person to
  person, so the verdict on the day comes from the session itself.
  - **The day so far:** the hour; stress from waking to the start against the usual at those
    hours (heavy or calm outside the person's swing), Body Battery in the hour before the start
    (low up to 25); the time since waking under 2 h.
  - **Earlier sessions** of the day (2 min or longer) and how long ago the last one ended.
  - **The night before** (↗ opens it in Sleep): short under the person's own limit, with
    the need the watch gave; restless with a score under 60.
  - **The morning:** HRV under its normal range (Garmin's baseline), resting heart rate raised
    (alone only when clearly so); the watch's readiness (low under 50), recovery time left from 24 h.
  - **The days before:** a hard yesterday (for this person), a rest day (a day without any
    activity) or an activity whose load is not known (no heart rate or power), the days with an
    activity in a row (from the 4th), form (tired or fresh for this person), an illness in the last 14 days, 500 km or
    more of flights in the 2 days before.
- **The session**: everything against the person's own. Heart rate is a share of the sport's
  threshold HR; "usual" is the median of their earlier sessions of the sport and type in the last
  365 days, from 5 of them.
  - **Type, and how near the next one was**, from the rules of the type detection: Easy with
    the share at tempo heart rate (90 % of threshold) and the longest block against Tempo's 40 %
    with 12 min; Long as × the usual time, "not an easy one" with 30 % at tempo; Tempo, also one
    made of pieces or by power only, close to a race from 45 % at race heart rate (95 %);
    Intervals: bouts, their length and the work; Hills: m per km; team and racket sports: the
    share of the time hard (85 % of threshold or more, a match from 45 %) and the average (casual
    under 70 %); a type set by hand against the detected one.
  - **Effort:** this app's load against the usual of the type (light under 60 % or the lightest
    10 %, heavy from 1,4 × or the heaviest 10 %; a difference under 10 is never a finding).
    Garmin's training load (its own scale) speaks up when it says something else (1,5 × apart
    from this app's verdict). The aerobic training effect: its label harder or lower than the
    type should bring (Easy and Commute: base or recovery; Tempo: tempo or threshold; Intervals:
    VO2 max, anaerobic, threshold or speed), or 0,4 from the usual; anaerobic effect from 2;
    VO2 max changing by 0,5 or more.
  - **A workout from a plan** (`session.plan`; laps with a target from the watch's workout,
    warm-up and cool-down left out): work steps = the band with the highest target, the rest
    recoveries. Per step the share of the time in, over and under the range (heart rate from
    the second minute of a step, as it lags; power and speed as 10-s means); a step is on
    target from 60 % in it. Then the recoveries: whether heart rate came under their ceiling,
    and how late, or for power and speed whether they were harder than planned.
  - **Power** (rides with a power meter): the average as a share of FTP, the normalized power
    when it is 5 % or more over the average, in words (light under 55 %, endurance to 75 %, tempo
    to 90 %, around threshold to 105 %); the best 5, 20 or 60 min when nothing matched it for
    6 weeks and three rides.
  - **Conditions** (the activity's weather): warm from 22 °C (very hot from 27), freezing under 0
    (very cold under −8), wind from 20 km/h (very windy from 30), rain from 0,5 mm/h; the extreme
    ones always, the others while there is room or when they explain a lower efficiency. Ideal:
    runs 7–15 °C, rides 10–20 °C (Ely et al. 2007) with wind under 12 km/h. Over 1 500 m: less
    oxygen. Into the wind against with it (stretches of 2 min or more heading within 60° of the
    wind, wind from 15 km/h): only where it cost 4 % or more, not in intervals.
  - **The day's form:** efficiency (pace per heartbeat for runs, power per heartbeat for rides
    with power, else speed) against the last 20 sessions of a similar length (±25 %) **at a
    similar average heart rate** (±5 %), from 5 of them; an easier session gives less speed for
    each heartbeat by itself, so a wider comparison would call a slow run a weak one. It counts
    from 4 % and from 1,3 × the person's own swing between sessions (median deviation × 1,48).
    A lower one is first put down to heat (6 °C warmer), hills (1,5 × the m/km + 5) or the
    weather. Else the second witness decides: the watch's **performance condition** in the first
    quarter of the session. Only when it is −1 or lower too is it called a weaker day; from 0 up
    the route or the pacing is named instead. A good day likewise from +1.
  - **The hour of the start:** outdoor sessions of the last 365 days (20 or more), efficiency with
    the heart rate taken out against the hour; told only when the trend is clear (2,2 × its
    error) and worth 2 % at this hour, and only as a possible reason.
  - **The same route:** earlier sessions (2 or more in 2 years) with the start within 300 m, the
    length within 5 % and 90 % of the line within about 60 m. Speed 3 % apart counts, with the
    heart rate taken into account (speed goes up about in step with the heart rate over the
    resting one). Over 35 % apart
    nothing is said: a recording left running, not a result.
  - **The charts** (each stretch named lights up on the charts and the map): the durability
    limit (sessions of an hour or more: the second from which the 10-min mean efficiency stays
    5 % under that of the 20 min after the warm-up, for 80 % of the rest), against the person's
    last 5 Easy and Long sessions of an hour or more; performance condition falling by 4 or more
    from the first to the last quarter and 2 more than usual; a fast start (heart rate at the
    threshold in the first 10 min of an Easy or Long); the second half, when its efficiency is
    5 % lower and 4 points past the person's usual drop (the median drift of their last 20
    sessions); a negative split, unless the wind made it; climbs, only where they made most of
    the time at tempo heart rate; stops (3 or more, or 5 min) and how much lower heart rate
    restarted; stamina at 20 % or less at the end.
  - **Cadence and technique:** runs: cadence down 4 or more a minute in the last 20 min; ground
    contact 3 % longer at the end at the same speed (within 5 %). Rides with power: cadence 3 %
    and 3 rpm lower in the last third at the same power (within 15 %). Else the average against
    the last 20 sessions of the type, indoor and outdoor apart: from 4 % and 1,5 × their spread,
    and for runs whether the pace explains it, for rides whether each turn took more force.
  - **Evenness:** power varying (normalized ÷ average) 8 % or more with 5 surges over 120 % of
    FTP, or very even; a Tempo or race block: even or not (30-s means within 8 % for power, 5 %
    for speed), heart rate creeping 5 bpm or more, a first 5 min 5 % harder; intervals: short
    recoveries (under half the bout), heart rate falling under 80 % of the usual in the minute
    after the bouts, the last bouts 4 % weaker than the first, a bout standing out by 6 %, heart
    rate reaching the threshold only from bout 3 in bouts of 3 min or less.
- **After** (`session.after`): what followed.
  - **Records:** new all-time bests of the activity as the Best efforts tile shows them, with
    what they beat and when; the heat (22 °C) or frost named.
  - **Several sessions in a day:** the night and the next morning belong to the one with the
    highest load; the others only link to it.
  - **The next morning:** HRV against its normal range and resting heart rate against the usual.
    When something is off, the cause named is the first that fits: an illness (under way, or ended
    in the 7 days before), 500 km or more of flights around it, an HRV already low that morning, a
    short night, and only then the session. It is said to have taken its toll only when it
    was hard for this person and both signs are there, HRV under the range and resting heart rate
    raised; a low HRV alone is told as a mild sign, since HRV swings from night to night. "More
    than your … usually cost": one ordinary step past the usual change after 8 or more sessions
    of the type.
  - **The second morning**, when the first was off: back to normal or not; a hard session
    in between is named. After hard aerobic work HRV comes back within 24–48 h, later after
    harder work (Stanley et al. 2013).
  - **The night after** (↗ opens it in Sleep) as in Before, not in yet until it is fetched; stress
    from the end to bed (over 50), Body Battery going to bed (25 or less).
  - **The watch's recovery time** as a plain fact, without a verdict, as it is the
    watch's estimate. A hard session before it was over is named. Form falling to tired.
  - **The next session**, within 7 days. After a walk or a hike only when nothing else is known.

- **On the chart.** Each date and stretch the text names is underlined with dots: pointing at
  a date shows that day on the charts (the line and its values), pointing at a stretch (a rise
  or drop of the line, a break, a week, the last 7 days) shades its days, pointing at a group of
  sessions (Durability: "14 were steady", "cooler ones") rings their dots and dims the other
  dots and icons until the pointer leaves the chart, so the icon under a dot can be clicked.
  **Analysis** in the header hides the texts.
- **Wording.** Several phrasings for the sentences that come nearly every time, chosen by the
  period, so a different period reads differently and the same one the same.
- **HRV** (Wellbeing › Stress & recovery, under the HRV chart; from 14 nights with HRV in the
  period). Three columns: where HRV stands, what was behind its dips, what to take from it. The
  text starts from what happened in the period; a pattern of the person's history backs it up. A
  night is low when its HRV is under Garmin's balanced range. Findings come first, plain figures
  fill a column up to about 300 characters, and the sentences that come often have several
  phrasings. Limits: `HRV_*` in `summaries.js`.
  - **Now** (the period ends within 7 days of today; else **This period**): last night and the
    last 7 nights against the range, the nights in range against the person's usual share (told
    as more or fewer from 10 points; until it is known 84 %, the share expected of a range of one
    standard deviation), the average against as many days before (the same within 0,2 of the
    person's swing), the best month of the 7 before when it is half a swing higher.
  - **What was behind it**: the longest dip and the latest one. A dip is two low nights or more,
    at most one night between, read from its real start. Each gets one cause, the first that
    fits: an illness (logged up to 2 days after the dip's end, or ended up to 7 days before its
    start); a vaccination or procedure in the 2 days before; a trip (between two days of
    3 000 km of flights at most 30 days apart, or one at most 2 days before it or in it); resting
    heart rate raised for this person (What is ordinary for you; here over all their nights) on two
    nights or half of them; a day hard for them before it, and from 4 nights on the hard days
    inside it; a short night; else no clear cause.
    With a hard day before the dip a raised resting heart rate is weighed: training can raise
    it a little, so the text leaves training and something else open; once it is clearly raised it
    says an illness or stress is more likely, with how seldom the person's own rose that much
    after hard days - unless it does so after more than 10 % of them (from 20 such days). A dip after hard days only *fits* the training, as many come without any;
    after a very hard day the training is named as the likely reason, and when hard days make no
    clear difference for the person the text says so.
    For an illness also: a low night in the 3 days before the entry, the days until HRV and
    resting heart rate were back, the training in between and how long it took after earlier ones
    (from two). A dip of 4 nights or more is set against all earlier ones. Single low nights are
    told together. Then the training load a week and the sleep against the time before (10 % and
    20 minutes), and the same months a year before when they were low 1,25 × as often as the rest.
    Over more than 366 days: the months among the two lowest of every year.
  - **What to take from it**: the person's patterns, learnt from up to two years of nights up to
    the period's end (from 60 nights): resting heart rate raised, a hard day against an easy
    one (both for this person), a short night, the night before a flight of 500 km or more, a hard session
    ending less than 4 hours before falling asleep (later and harder exercise goes with lower
    HRV of the night, and sleep is unchanged from 4 hours on: Leota et al. 2025, Nat Commun). Those that explain the period
    come first, the others take turns. A pattern holds when both groups have 10 nights or more,
    the first is low at least 10 points more often (flights: 6 nights, 20 points) and chance
    alone would give such a split in under 5 % of cases (Fisher's exact test, one side). Nights
    in a row resemble each other, so the real chance is somewhat higher. For hard days and late
    sessions the text also says when they make no clear difference. This column keeps to the causes
    named in the second: no "took the training worse than usual" and no "one easy day is enough"
    when a dip had more behind it than training, and a dip of 4 nights or more is set against it.

  **Analysis** in the header hides the text.

## Durability (activity page tiles, Fitness › Durability)

Code: `workout.durability`, run by the training type detection (stored in
`activities.durability_drift` / `durability_ef`); shown only for Easy and Long.

- **Activities**: runs, and rides with a power meter (a ride's speed depends too much on the
  wind); at least 45 min of moving seconds with heart rate (`DURABILITY_MIN_S`).
- **Seconds**: moving (the training type detection's motion), with heart rate and the value;
  the first 10 min of them are the warm-up and left out (`DURABILITY_WARMUP_S`); the rest is
  split into two halves of the same number of seconds.
- **Efficiency**: runs — the mean grade-adjusted speed (m/min; Minetti, grade over the next
  100 m) ÷ the mean heart rate; rides — the weighted power of those seconds ÷ the mean heart
  rate. The tile shows the efficiency of both halves together.
- **Drift** = (efficiency of the first half − of the second) ÷ of the first; positive = each
  heartbeat gave less speed or power later on. Heat raises it.
- **Scale** (tooltip and Manual): drift under 5 % steady, 5–10 % tiring or hot, over 10 % much —
  a common coaching rule, not from the study. Efficiency has no fixed scale (it depends on the
  person): compare it with similar sessions.
- **Fitness › Durability** (`/api/fitness`: `drift_run`, `drift_run_median`, `drift_run_id`,
  `drift_run_type`, `drift_run_indoor`, `drift_run_temp` (°C, the activity's weather; none
  indoors), `drift_run_hrv` (`low` / `ok`: the morning HRV against Garmin's usual range) per
  day, the same for `ride`): runs and rides apart, as speed and power give
  different scales; a dot per Easy or Long session with a drift (a day with several of a sport
  keeps the longest), the sport icon under the axis opens it; a line per sport is the median
  drift of its last 5 sessions (`DRIFT_MEDIAN_N`; one odd session does not move it; those
  before the shown range included; none before the 5th). One sport: its line coloured by the
  scale above; two: each in its sport's colour. The zones are bands behind.
- Source: Maunder et al. (2021), Sports Med 51: 1619–1628 (durability as the change over a long
  session); the half-to-half drift is a common way to measure it, not the study's protocol.

## Monotony and strain (Fitness)

Code: `analysis.add_monotony` (`/api/fitness`: `monotony`, `strain` per day).

- **Days**: for each day the last 7 (`MONOTONY_DAYS`), rest days with a load of 0; none for the
  first 6 days of the history and for 7 days without any load.
- **Monotony** = the mean daily load ÷ its standard deviation (population); 7 days all alike
  (no spread) take `MONOTONY_MAX` = 4. Zones: under 1,5 varied, 1,5–2 uniform, over 2
  monotonous — a common coaching rule, not from the study.
- **Strain** = the load of the 7 days × monotony; no fixed zones (the study found thresholds
  individual): the pills show the latest and the highest of the period.
- Source: Foster (1998), MSSE 30: 1164–1168 (weekly monotony and strain; illness mostly when
  an athlete went past their own strain threshold). Trailbook takes the last 7 days of each day
  instead of calendar weeks.

## Heart rate recovery (activity page tile, Fitness › Heart rate recovery)

Code: `workout.hrr` (stored by the training type detection: `activities.hrr_drop`, `hrr_bouts`,
`hrr_bout_s`), the usual value in `api.activity` (`hrr_usual`).

- **Bouts**: the detected work bouts of an Intervals session, `HRR_MIN_BOUT_S` (60 s) or longer,
  with at least `HRR_S` (60 s) before the next bout or the end of the activity.
- **Drop** = the mean heart rate of the last `HRR_AVG_S` (5) s of the bout − the mean of the 5 s
  around 60 s later. The session's value: the median of at least `HRR_MIN_BOUTS` (2) bouts.
- **Usual**: the median of the last `HRR_USUAL_N` (5) earlier Intervals sessions (the type in
  force) of the same sport whose median bout length is within ±`HRR_SIMILAR` (30 %) of this
  one's; at least `HRR_USUAL_MIN` (3), else "no similar sessions yet".
- Shown only under Intervals, in the column with fewer tiles (as Durability).
- **Fitness › Heart rate recovery** (`/api/fitness`: `hrr_run`, `hrr_ride` with `_median`,
  `_id`): runs and rides apart, each session a dot (the day's last), the line the median of the
  last `HRR_MEDIAN_N` (5) sessions of the sport, from the 3rd one on (interval sessions are few);
  earlier sessions than the shown range count too.
- Source: Daanen et al. (2012), IJSPP 7: 251–260 (a systematic review: HRR mostly rose with the
  training status; age, heat and the intensity and duration before it make values hard to
  compare, hence similar sessions only).

## Critical speed and power (Statistics › Records)

Code: `analysis.critical_model`, called by `/api/stats/records` (`critical`: `run` {cs m/s,
d_prime m, n}, `power` {cp W, w_prime J, n}, `min_points`).

- **Model**: distance = critical speed × time + D′ (rides: work = critical power × time + W′),
  a least-squares line through the best efforts; None (shown as –) with fewer than 3 points
  (`CRITICAL_MIN_POINTS`) or a slope or intercept not above 0.
- **Efforts**: the bests the curve beside shows — of the Time filter's period, else of all time.
  Runs: 400 m, 1 km, 1 mile, 5 km (`CS_DISTANCES_M`; time = the best time). Rides: 2, 5, 10,
  20 min of power (`CP_DURATIONS_S`; work = power × time), outdoor and indoor.
- **Shown**: a dashed line at CS (as speed) or CP on the curve with its pill, and under the
  curve "Max critical speed 4:14 /km · D′ 115 m" or "Max critical power 258 W · W′ 15,3 kJ"
  ("Max": the peak of the period, not today's value).
- Source: Smyth & Muniz-Pumares (2020), MSSE 52: 2637–2645 (CS from raw training data,
  400 m–5 km); Jones et al. (2010), MSSE 42: 1876–1890 (the CP model). Using training bests
  for CP instead of tests is Trailbook's choice.

## Imported files without a time zone (GPX, TCX, Strava, some FIT)

FIT files say how far local time is from UTC; GPX, TCX and Strava's `activities.csv` give UTC
only. Some FIT files (e.g. from virtual training apps) give a local time that is no time zone
(outside UTC−12…+14); it is ignored. In all these cases Trailbook picks the offset in this order:

1. The person's activity nearest in time that has an offset, if it is at most 120 days away
   and in the same summer-time season (EU rule: last Sunday of March to last Sunday of
   October, 01:00 UTC).
2. From the start position (not for indoor and virtual activities): `round(longitude / 15)` hours, plus one hour in the summer-time
   season when the longitude is between −25° and 45° (Europe).
3. No position (manual Strava activity): the nearest activity's offset, shifted by one hour
   when the seasons differ.
4. Nothing known: UTC.

Example: a run in Warsaw (21° E) on 1 June with no Garmin activity nearby → 1 h + 1 h summer
time = UTC+2.

Limits: countries without summer time or with other rules east of 45° get the plain
longitude estimate; places far from their time zone's meridian (e.g. Spain) can be an hour
off. The time can be corrected only by editing the file today.

## Explorer tiles in a country or region (Map › Summary)

- **All tiles** of a country or region: every tile of the chosen size whose **centre** lies
  inside its boundary (holes such as enclaves are left out). Counted row by row in the browser.
- **Visited**: those of them that are among your visited tiles (same filters as the map).
- **Share** = visited ÷ all × 100, two decimals below 10 %, one above; below 0,01 % it shows
  "< 0,01 %".
- Boundaries: Natural Earth 1:10m, simplified to about 0,5 km. Along a border a tile can fall
  on either side, so the count of all tiles can differ from an exact boundary by about 1 %
  (more in small regions with long borders). Example: Poland has about 139 000 explorer tiles
  (zoom 14).

## Sleep: breathing disruptions and skin temperature

- **Breathing disruptions:** Garmin's rating of a night (None, Low, Medium, High) from the changes
  of Pulse Ox. Not measurable nights are left out. An estimate from the wrist, not a diagnosis.
- **Skin temperature change:** the night's average difference from your own usual, as Garmin
  gives it (only with the Garmin Connect sign-in, after some nights of calibration). The shaded
  ±0,5 °C and "Outside usual" are Trailbook's own guide, not a medical limit or a Garmin one.
- Both charts show every night, never averaged by week or month.

## Travels (Google Maps Timeline)

- **Your own way of travel:** click a trip in "The day hour by hour" and save another one. It
  counts everywhere from then on.
- **A newer file** only adds days that are not stored yet (the latest day is completed).
- **Distance and way of travel** are Google's. A trip faster on average than its way can be
  (walk 15, run 25, cycling 60, car 220, bus 150, train 350 km/h, …) becomes a flight when it
  is at least 150 km at 200 km/h or more, else "Other"; so is a trip Google does not name.
- **Also a flight:** a trip at 150 km/h or more whose route is mostly (80 %) one straight leap
  of 500 km or more.
- **Day page, longer / shorter than:** against up to 30 days before and 30 after that have
  the value.
- **Public transport** (bus, train, tram, subway, ferry) and **On foot** (walking, running,
  skiing) count as one way each, except on the page of a day.
- **Weather of a day:** at 8, 12, 16 and 20 local time, where you were then (between two
  records: where the last one ended). Open-Meteo, the hour and the area (~10 km); the place is
  sent rounded to about 1 km. Fetched slowly in the background from noon UTC of the next day,
  and at once for a day you open, as soon as its 20:00 is past.
- **Air quality:** European AQI (0–20 good, 20–40 fair, 40–60 moderate, 60–80 poor, 80–100
  very poor, above extremely poor; CO does not count into it) and PM2.5, PM10, NO₂, O₃, SO₂,
  CO from Open-Meteo (CAMS models; Europe from 2013, elsewhere from 2022). An activity: at the
  middle of its route; a travel day: at the hours of its weather. The bars compare the hourly
  value with the EU daily limits from 2030 (25, 45, 50, 120 (8 h), 50, 4000 µg/m³), so they
  are a guide, not a verdict on the limit.
- **Time spent, a day on average:** the time of the part over the days with data.
- **Day** of a trip or stay: the local day it started on.
- **Distance totals and columns leave flights out**; flights are counted apart.
- **Place names:** the nearest town of 1000 people or more within 20 km (data: GeoNames,
  CC BY 4.0); further away only the country.
- **Countries** come from where a trip starts and ends and where a stay was, never from the
  line of a flight. A layover counts. UN countries: 193 members and 2 observer states; world
  regions: the 22 UN sub-regions.
- **Home and Work:** Google labels visit by visit. A place it ever called Home or Work counts
  as that for all its visits, older ones too (called both: the more frequent).
- **Hours of the day:** each stay and trip split over the clock hours it covers; shares of the
  recorded time only.
- **Routes** are as dense as the phone recorded them; some trips are straight lines.
- **Records:** sums per day, week (from Monday) and month for each way of travel.

## Corrections (activity › Edit)

Both rewrite the stored streams: the values taken out are gone (a reimport of the file brings
them back, and then the corrections are applied again). Load, best efforts, segments and the
training type are computed again afterwards.

**Correct altitude** (`fixes.smooth_altitude`):
1. Jumps out: a change faster than 4 m/s between two samples shifts the rest back by that step
   (as for the climbs, `analysis.clean_altitude`).
2. Spikes out: a sample further than max(8 m, 4 × the usual spread) from the median of the 31
   samples around it takes that median (the usual spread: the median distance from the median,
   × 1,4826).
3. A light rolling mean over 5 samples.
4. Total ascent and descent (and per lap) counted again: a change counts once it reaches 2 m.

**Correct speed** (`fixes.fix_positions`, `fix_distance`, `fix_speed`). The fastest the sport
can go: run 12 m/s, walk and hike 6, ride 30, swim 4, water 15, winter 40, others 6–50 (fixes.MAX_SPEED_MS).
1. Positions: a point reached faster than that from the last good one (within 60 s; later the
   signal is taken as it came back elsewhere), and a point that jumps out and straight back
   (the way there and back more than 3 × the direct way + 50 m), is moved onto the line
   between its good neighbours. The route, the map box and the explorer tiles follow.
2. Distance: a step faster than the limit, or more than 3 × the median speed of the 31
   samples around it and over it by more than 4 m/s, is replaced by the way between the
   corrected positions (when that is within the limit) or by the speed before it.
3. Speed samples with the same test: the speed from the corrected distance there.
4. Distance, average and top speed of the activity and its laps computed again.

## Treadmill distance corrected on the watch

After a treadmill or indoor run the watch can correct the distance (Calibrate and save). The
FIT file then has the new total, but its samples still run to the old distance. Without a
route, when the total and the last distance sample differ by more than 2 %
(`fitfile.CALIBRATE_MIN`), every distance and speed sample is multiplied by total / last sample
— evenly over the activity — so the charts, the laps cut from the line, the best efforts and
the intervals match the total. Activities imported earlier are scaled once from their stored
streams (`importer.backfill_calibration`) and analysed again. Activities with a route are never
scaled.

## Sensors (Home Assistant)

Home Assistant › Sensors (in the Home Assistant app) lists them. Every person with
at least one activity (not archived, not the unassigned ones) has their own, on until switched
off. Entity id: `sensor.trailbook_<person>_<key>`, the person's id in small letters, digits and
underscores (`Michał Nowak` → `michal_nowak`); renaming the person changes only the shown name.

| Key | Value |
|---|---|
| `vo2max_run` | The watch's VO2 max estimate after the latest run that has one (ml/kg/min, as Fitness shows it for running); attribute `date`. No estimate ever: no sensor. |
| `run_distance_28d` | Running distance (km) of the last 28 local days, today included. |
| `ride_distance_28d` | Cycling distance (km) of the last 28 days; virtual and e-bike rides count. |
| `run_ride_distance_year` | Running + cycling distance (km) since 1 January; attributes `run_km`, `ride_km`. |
| `distance_year` | Distance (km) of every activity since 1 January, whatever its type (motor sports too). |
| `distance_all_time` | Distance (km) of every activity since the first one, whatever its type. |

- The sports are the activity groups of the app (running includes treadmill, trail and virtual
  runs). Activities excluded from the statistics add no distance. Values have one decimal.
- **Add summary sensor** (under each person's list) makes more of them, for that person: a sport, a
  measure and a period. The key is `<sport>_<measure>_<period>` (`ride_ascent_year`; all
  activities: no sport part). **Remove** takes an added one off the list; off or removed, its
  statistics stay in Home Assistant.

| Measure | Value over the period |
|---|---|
| Distance (km), Time (h, without pauses), Elevation gain (m), Calories (kcal), Training load, Activity count | The sum; 0 without activities. |
| Average heart rate, power, speed | The activities' averages weighted by their time; activities without the measurement are left out. |
| Maximum heart rate | The highest of the activities. |

- Periods: this week (from Monday), this month, this year, the last 7, 28 or 365 days with
  today included, all time, or the latest activity of the sport (its own value; attribute `date`; not
  for the activity count). An average, a maximum or a latest activity with nothing measured is
  `unknown`, and its history has no value on such days.
- **Add activity sensor** makes a sensor of one activity: the latest, the 2nd or the 3rd latest,
  of every sport or of one. Key: `<sport>_latest_activity`, then `_2` or `_3`. Activities excluded
  from the statistics are skipped. The state is the activity's name (its type when it has none);
  the values are attributes with Garmin Connect's names and units, those not measured left out:
  - `activityId` (Trailbook's), `activityName`, `activityType` (Garmin's name of the type, or
    Trailbook's when Garmin has none), `startTime`, `startLatitude`, `startLongitude`;
  - `distance`, `elevationGain`, `elevationLoss` (m), `duration` (without pauses),
    `elapsedDuration` (s), `averageSpeed`, `maxSpeed` (m/s), `calories`;
  - `averageHR`, `maxHR`, `hrTimeInZone_1`–`5` (s; above the last zone counts to it), `avgPower`,
    `maxPower`, `normPower`, cadence (steps or turns a minute), `steps`, `avgStrideLength` (cm,
    distance / steps);
  - `aerobicTrainingEffect`, `anaerobicTrainingEffect`, `activityTrainingLoad` (Garmin's); from
    the Garmin Connect sign-in also `trainingEffectLabel`, the effect messages and
    `moderateIntensityMinutes`, `vigorousIntensityMinutes`.
  - With **Map** on, `polyline`: the route as `{lat, lon}` points, empty without GPS. Home
    Assistant's history drops attributes over 16 KB, so a long route is simplified until it takes
    at most 13 000 bytes (about 400 points).

  It has no long-term statistics.
- **Add metric sensor** makes a sensor of one value of the person, the same the app shows. The list
  has only those the person has data of (many need the Garmin Connect sign-in). The key is in the
  table; `date` (attribute) is the day the value is from.

| Group | Keys |
|---|---|
| Fitness | `vo2max_ride`, `vo2max_run_ride`, `fitness`, `fatigue`, `form`, `fitness_age` (attribute `achievable`), `ftp` (W), `ftp_per_kg`, `endurance_score`, `threshold_hr`, `threshold_speed` (km/h, attribute `pace`), `race_5k`, `race_10k`, `race_half`, `race_marathon` (minutes, attribute `time`) |
| Sleep | `sleep_score`, `sleep_time`, `sleep_need`, `sleep_deep`, `sleep_light`, `sleep_rem` (hours) |
| Stress & recovery | `resting_hr`, `hrv`, `hrv_7d`, `hrv_status` (a word), `stress`, `body_battery_high`, `body_battery_low`, `readiness`, `recovery_time` (hours) |
| Body | `weight`, `body_fat`, `muscle_mass`, `bone_mass`, `body_water`, `bmi` |
| Movement | `steps`, `floors`, `intensity_minutes`, `active_calories` |
| Badges | `garmin_points`, `garmin_badges` |
| Equipment | `equipment_<name>`: the distance of each item of Gear › Equipment (km; attributes `activities`, `limit_km`, `retired` and `notes_and_service`: its *Notes and service* from Gear, a list with the newest first, each `date`, `distance_then`, `distance_since`, `note`; about 13 kB at most, the oldest left out) |

  - `vo2max_run_ride`: the mean of the latest running and the latest cycling VO2 max, however old
    either is (attributes `running`, `cycling`); it starts on the day both are known.
  - `ftp`: Garmin Connect's cycling FTP; before its first day, or without the sign-in, the FTP in
    the files of the rides. `ftp_per_kg`: divided by the latest weigh-in up to that day.
  - `garmin_points`, `garmin_badges`: all badges, a repeated one every time. In the history only
    those whose day is known, so the last step can be bigger.
  - Equipment: the distance as on Gear › Equipment, `date` the day of its last use. A past day of
    the history is the distance now less the activities given to it in Garmin Connect after that
    day; without them, what its Home Assistant sensor showed. Renamed equipment keeps its key;
    equipment removed from the page shows as unknown.
  - The state is the latest value there is, also when it is of an earlier day (no sync yet today:
    yesterday's steps; see `date`). In the history a night's or a day's value belongs to its own day
    only; VO2 max, FTP, thresholds, predictions, fitness age, body and badges stand until the next.
  - The values are as fresh as Trailbook's data: those of the sign-in come once a day.
  - `hrv_status` is a word, so it has no long-term statistics.
- **Sent** after each import, then checked every 5 minutes: a new day, an edited or deleted
  activity, or a restart of Home Assistant (which forgets pushed states) is caught up then.
- **History**: each sensor's value at the end of every day from the person's first activity (a metric: its first value) until
  the sensor appeared goes into Home Assistant's long-term statistics (filed at 12:00 UTC). From
  then on Home Assistant records the sensor itself, and a day it recorded is never changed: an
  activity that comes later shows from the moment it arrives. A calendar year is sent again only
  when a value from before the sensor changes. Up to 0.3.2 recorded days got the value too, a jump
  at 12:00 UTC; the first run after the update puts those hours right.
- **Off**, or a person archived or without activities: the sensor is removed from Home
  Assistant; the statistics already there stay. A sensor that appears again is on.

## Record notifications (Home Assistant)

- Only runs and rides. Lists: per person and group, run time over a distance (400 m, 1 km,
  1 mi, 5 km, 10 km, half and full marathon), ride time over a distance (5–100 km), power over
  a duration (all time: 5 s to 5 h; this year: 20 min and 1 h only), the longest distance, the
  top speed over 1 min (rides), and per segment — indoor rides' distances, times and top speed
  on lists of their own, indoor runs none; each with its 3 best results of all time and of this calendar year (UTC year
  of the start, like the other year filters). Heart rate is no record. Times: lower is better;
  power, distance and top speed: higher is better; a tie goes to the earlier activity.
- A record needs a result that beat one already on the list: with 2 results on a list a new
  third is no record, a new first or second is. The difference is to the result it pushed down
  at that place; for first place that is the old record.
- One notification per record. It names the all-time place when there is one (adding
  "2026 record" when the year place is better), else the place of this year.
- Only activities started in the last 14 days count, so importing history never notifies.
- Labels use the app's number format: `21:20`, `4:16 /km`, `32,1 km/h`, `310 W`, `12,35 km`,
  differences `20 s`, `0,4 s` (below 10 s), `1:05` (a minute or more), `10 W`.

## Health (medical log)

- **Not medical advice.** Health is your own record. Trailbook does not interpret it: *low* and
  *high* only compare a value with the range printed on the document, the bands in the result
  chart only show how far a value is from that range, and nothing here is a diagnosis or a
  recommendation. An AI assistant that reads or writes it can be wrong. Talk about your health
  with a doctor, not with an AI. The software comes without any warranty (MIT license).
- **Pictures and scans:** the viewer of attached images and DICOM files is not for diagnosis. It
  is a simple preview, not a medical device.

- **Units:** a numeric result keeps the value and unit as printed. For the series it is also
  stored in the parameter's own (canonical) unit: `value × factor + shift`, with the factor
  and shift of the unit set for that parameter (mg/dL → mmol/L for glucose is × 0,0555; HbA1c
  in mmol/mol → % is × 0,09148 + 2,152). A unit without a conversion keeps no converted value
  and is marked *unit?* until a conversion is added; the results are converted again then.
  On the small charts of an entry such a reading is a question mark at its date, left out of
  the line; its value is shown as printed. The charts are in the alphabetical order of their
  headings; pointing at a result lights its chart and the other way round.
- **Flag:** the one printed on the document (low, high, normal); without one, a number against
  the range printed with that result (below the lower limit = low, above the upper = high).
  Without a printed range there is no flag. Trailbook does not judge a value on its own.
- **Names:** a result is matched to a parameter by its code, else by a name or alias (lower
  case, no accents, single spaces). Unknown names wait in *To review*; merging one into a
  parameter makes its name an alias of it.

- **Result chart range:** a grey band is the range printed on the document of each reading (in the
  canonical unit); it holds up to the middle of the way to the next reading, so it steps where the
  range changed. Nothing is graded: no "good" or "slightly off", only inside or outside the printed
  range (outside: an arrow in the tooltip). It shows no diagnosis.
- **Teeth:** per surface (M D O B L) the latest record up to the date of the visit or procedure wins (a filling
  replaces the caries under it); a record without surfaces covers the whole tooth; a missing or
  implanted tooth, or one under a crown, bridge pontic or denture, drops what was recorded on
  it before. A tooth marked *to extract* keeps its fillings (it is only a plan).
- **Test names:** the name of a result is its parameter's; without a parameter, the name on the
  document. Count and the list of results cover all time and ignore the page filters. Renaming
  changes every result of the parameter; when another parameter is called that now (earlier names and
  synonyms do not count),
  the two become one and the results are converted to its unit again (no conversion known: *unit?*).
  Joining cannot be undone from the window. Your comment replaces the description beside a result.
  Under a name are its synonyms: other names a new result is recognised by. One you or a document
  added can be removed (a built-in one of another parameter goes back to it). The chart icon marks a
  test with two or more numbers in its canonical unit, over all time.
- **Editing an entry** keeps the comment of each result, and its printed name, text range and flag
  while the row they belong to is not changed.
- **Illnesses and injuries per year:** by the area of the entry: orthopedics, general practice, all
  the others (and entries without an area) together as *Other specialisations*.

## MCP (answers to an AI assistant)

Settings › MCP. The numbers are the app's own (load, fitness, best efforts, suggestions,
planned estimates); these are worked out only here. Nothing is saved.

- **Health files:** `get_health_file` gives one attached document to an assistant that may read
  Health: an image or PDF up to 3.5 MB with the answer, and a download link (30 minutes) for any.
  The document goes as it is, with everything printed on it.
- **What is shared:** per person, Activities, Sleep, Travel and Fitness, each on its own. Data of
  a group switched off is refused or left out, also inside answers of another group.
- **Health** (medical log): Off, Read, Write or Read + Write per person. Writing is the only
  thing the assistant may change, and only in two steps: the first call stores nothing and
  returns a preview with a token, the assistant shows it to you in the chat, and only after
  your OK repeats the call with the token (valid 15 minutes, for exactly that request). An
  update replaces the values it names and adds missing results and dental records; it never
  deletes an entry. It can remove a wrong result or tooth record, rename an attached file or
  delete it for good, all shown in the preview first. What it stores is not marked for review; only a result of an unknown parameter waits
  in To review. After storing, each entry has a link (about 30 minutes) where you drop the
  original file.
- **Travel:** per day the kilometres, minutes and number of trips of each way, towns of the
  stays, countries, home and work. No coordinates or routes.
- **Restless moments:** clock time = bedtime + the moment's share of the night.
- **Days:** the activity's local day; Garmin Connect daily values by Garmin's calendar day;
  weigh-ins by UTC day; a night (sleep, HRV, Body Battery at wake-up) by the day of waking up,
  so the night after a training day is the next day. A day without a value is missing, not zero;
  training totals count 0 on days without an activity from the first activity on.
- **Night values:** Garmin Connect's, hours for lengths. Sleep balance = time asleep − sleep
  need. Bedtime and wake-up = hours from the midnight of the waking day (−0,5 = 23:30,
  7,5 = 07:30), so their average works across midnight.
- **Garmin Connect sign-in values** (readiness, hourly stress, training status, endurance
  score, FTP, lactate threshold, race predictions): Garmin's own estimates, taken as they
  are. Minutes in stress = Garmin's seconds ÷ 60. Endurance level = the band of Garmin's
  limits the score falls in (recreational, intermediate, trained, well trained, expert,
  superior, elite). Lactate threshold pace = 1000 ÷ speed (Garmin keeps the speed tenfold;
  corrected). Training status rows and VO2 max are snapshots of the day Garmin was asked: the
  history starts with the first fetch. Series are the last value of each day, week or month.
- **Buckets:** week = from Monday. Value = total (training), last day (fitness, fatigue,
  form) or mean of the measured days. A daily or weekly series over 400 rows becomes coarser.
- **Trend:** least squares slope per week; needs ≥ 8 values over ≥ 14 days.
- **Intensity (training summary):** the watch's heart rate zones: up to zone 2 easy, zones
  3–4 moderate, zone 5 hard.
- **Performance:** medians of activities ≥ 20 min: metres per heart beat and pace (run), watts
  per beat and speed (ride, outdoors).
- **Rising / falling fitness:** weekly fitness moving one way for ≥ 3 weeks (a single week
  against it allowed) by ≥ 5. **Weak week:** load ≥ 40 % or efficiency ≥ 5 % below the median
  of the up to 8 earlier weeks with data (≥ 4); the current week is left out.
- **Same route:** both routes sampled every 20 m into 40 m cells; similarity = the smaller
  share of one lying within one cell of the other (direction ignored), ≥ 0,8 by default.
  Candidates with a length outside 70–143 % are not compared at thresholds ≥ 0,7.
- **Goals:** a window is *insufficient data* under 70 % measured days, or when it is cut by
  the period or not over — unless a total or count has already decided it.
- **Correlation:** Pearson r and Spearman rho of bucket values (*levels*) and of differences
  between neighbouring buckets (*changes*); strength from rho: < 0,1 none, < 0,3 weak, < 0,5
  moderate, else strong; under 10 pairs marked unreliable.
- **Event response:** per event day the mean of the measured days in the chosen window;
  compared with the other days or with a second kind of event (days in both left out).
- **Plan adherence:** same local day and sport; *likely match* when exactly one activity took
  0,6–1,5 × the planned time, *ambiguous* otherwise when there is one at all. Steps: the lap
  targets the watch recorded, else one lap per step in order, else not judged.
- **Progress on a segment (comparing people):** median of the first third of the efforts
  against the last third (≥ 4 efforts).
- **Stream samples:** each row is the mean of its stretch (time, distance, position: first
  sample). A pause is a gap in the recording over 10 s.
