# Changelog

## 0.3.7

### Fixed
- Changing the language works also when a proxy, such as Cloudflare, or the browser keeps older
  files.

## 0.3.6

### Fixed
- Settings › General in the Home Assistant app: the lists of Language and Activity thumbnails open
  again.

## 0.3.5

### Added
- Languages: Danish, Dutch, French, German, Italian, Polish, Portuguese (Brazil) and Spanish. The
  interface starts in your browser's language; change it for everyone in Settings › General ›
  Appearance. The translations are made by AI; the Manual and the written analyses are still in
  English.
- Goals: distance, time, elevation gain, activities or calories a week, month or year. Add them
  in Settings › People; the Goals card shows on Home.
- Home Assistant sensors of equipment: Notes and service from Gear in the attribute
  notes_and_service.

### Changed
- Home Assistant › Sensors: the sensors of a person are sorted by name.

### Fixed
- Importing no longer stops at an activity with heart rate recorded before its start.
- Activity charts: when Garmin refuses Body Battery, grade adjusted speed or its corrected
  altitude to the API key, they come with the next scheduled download of the Garmin Connect
  sign-in, if you use it.
- Home Assistant: a request is tried once more when Home Assistant is busy.

## 0.3.4

### Added
- Home Assistant › Sensors: Add metric sensor makes a sensor of one value, such as weight, FTP,
  fitness age, sleep score, HRV, Garmin points, the average VO2 max of running and cycling, or the
  distance of your equipment.
- Home Assistant cards: Background can be the theme's, transparent or a colour of your own (not
  on the map card).
- Home Assistant › Activity detailed: each chart has its own height, and its values can be hidden.

### Changed
- Home Assistant › Activity detailed: clearer sliders in Parts.

### Fixed
- Activity charts: no more empty space above the altitude and interval charts when the values do
  not fit; they show when you point at the climb or interval.

## 0.3.3

### Added
- Home Assistant › Sensors: Add activity sensor makes a sensor of the latest, 2nd or 3rd latest
  activity of a sport, with its values as attributes and, if you want, the route for a map card.
- Activity: steps under the distance for runs, walks, hikes, team and racket sports; your files
  are read again once after the update.

### Changed
- Home opens faster: each tile shows as soon as its data is ready.
- Calendar opens faster: the small charts of the activities are kept.
- Home Assistant › Sensors: Add sensor is now called Add summary sensor.
- Wellbeing › Stress & recovery opens on the last 3 months.
- Wellbeing › Body: Composition has the same time axis as Weight, also zoomed.

### Fixed
- Home Assistant › Sensors: no more false jumps at midday in the long-term statistics; the old
  ones are corrected once after the update.

## 0.3.2

### Added
- Home: without HRV data the HRV tile shows a sleep chart of the last 30 days, one bar a night
  with light, deep and REM sleep.
- Home Assistant › Activity detailed: Parts beside the preview choose, order and hide the map,
  small cards, charts and the other parts; the map gets its own height.
- Home Assistant › Sensors: a 12 months period for your own sensors.
- Activity › Heart rate curve: a note when the device recorded too seldom for the longer
  durations.
- Settings › People: threshold HR for running and cycling apart when the watch has both.

### Changed
- Home: Fitness and fatigue and Polarization show the last 30 days; Training › Polarization too.
- Activity: without a route (indoors, team sports) the charts start along the elapsed time.

### Fixed
- Rides without a threshold HR in their file (ride apps) take the latest one of a ride, not of
  a run; intensity, training types and the hard limit of cycling are calculated again.
- A running FTP that never changed over many runs counts as the watch's default, like 200 W.

## 0.3.1

### Added
- Home Assistant › Sensors: Add sensor makes your own ones for each person — pick a sport, a
  measure (distance, time, elevation gain, heart rate, power and more) and a period.

### Changed
- Statistics › Compare years: the charts per month and week show the average month or week of
  each year; pointing at a year highlights its whole line.

### Fixed
- Statistics › Timeline: Countries with virtual activities excluded no longer counts them as
  Indoor.
- Training load of runs no longer uses the 200 W running FTP a watch has before it measures one;
  these runs are calculated again after the update.

## 0.3.0

### Added
- Home: a new start page, also under the logo, with the latest activities, the calendar of these
  weeks, intensity, polarization, fatigue, fitness, sleep, HRV, VO2 max, resting heart rate and
  Garmin badges.
- Compare two people: Calendar, with the activities of both and the weeks added up.
- Compare two people: Map, the heatmap and tiles of both, with a line colour for each.
- Compare two people: Statistics side by side — Compare years, Timeline and Records. Pointing at
  a value shows the same place at the other person.

### Changed
- Sleep, Wellbeing and the page of a night open much faster; the first import after the update
  takes longer once.
- Sleep: Bedtime and wake-up runs from 20:00 to 12:00, so a few odd nights no longer squeeze it.
- Statistics › Timeline: the choice of columns or pie changes only its own card.

### Fixed
- Statistics › Records: unbroken column lines and one highlight colour.
- Paces close to a full minute no longer show as 7:60 /km.

## 0.2.17

### Added
- Statistics: Garmin points of your badges per year, month or week, and a Timeline chart of
  points or badges so far (with the Garmin Connect sign-in).
- Activity: the text now compares you with earlier sessions on the same route and at a similar
  heart rate, and reads cadence, power, the watch's performance condition and the hour of the start.
- Stress & recovery: planes under the HRV chart mark days with 3 000 km of flights or more and
  open that day in Travels.
- Imports: a whole Garmin account export (ZIPs inside a ZIP) can be uploaded as it is; it only
  fills gaps. Files with health data show as "health data" instead of "skipped".
- Stress and Body Battery from the watch's files fill the days Garmin Connect has none of.
- Gear: equipment can be marked as retired in Trailbook; the wrench badge shows how many notes
  an item has.
- Health: the two big charts can be made taller or lower.

### Changed
- Activity and HRV texts: fewer and more careful conclusions, told in more varied words. What
  counts as a hard day, a raised resting heart rate or a short night now depends on your own
  fitness and usual values.
- Activity: a long rise with a steep part is shown as separate climbs.
- Indoor conditions are read 15 minutes after a session instead of hours later.

### Fixed
- Activity: the text of very long sessions loads several times faster.

## 0.2.16

### Added
- Stress & recovery: a text under the HRV chart in three columns — what lowers your HRV (hard
  days, late sessions, flights, short sleep), how it comes back, and what is happening lately
  with the likely cause and what you can change. Analysis in the header hides it.
- Sleep, HRV, heart rate, breathing and Pulse Ox from the watch's FIT files of a Garmin export
  fill the days Garmin Connect has nothing of: the sleep pages, Stress & recovery, the activity
  text and the MCP.
- A Garmin Connect night without curves takes them from the watch's files; the night's times
  say where it came from when pointed at.

## 0.2.15

### Added
- Activity: a text in three columns under the route: Before (the day, the night before, the
  morning's HRV and readiness, the days before), The session (why the type, load and training
  effect against your usual, conditions, what the charts show) and After (records, the rest
  of the day, the night after, the next two mornings, the watch's recovery time, the cost).
  Pointing at a named stretch marks it on the charts and the map; ↗ opens the night in Sleep.
- Activity: a workout run from a plan on the watch is checked step by step against its
  targets, recoveries included.
- Gear: notes and service entries for each device and equipment (wrench badge in the table),
  with the use up to that day and since.

### Changed
- Gear: Electronics and Equipment open on the last 6 years, as Statistics.

## 0.2.14

### Added
- Fitness: a text under Monotony and strain (monotony, strain, notable weeks), and illnesses
  and injuries from Health under the chart with how high strain was before each.
- Fitness: a text under Durability: your drift now and in the period, whether heat explains it
  (the air temperature of each session), indoor against outdoor sessions and the morning HRV.
  Pointing at a counted group of sessions marks them on the chart.

### Changed
- Fitness: Durability draws runs and rides as two lines, each with its own median of 5.
- Fitness: the Durability activity icons open the list of activities, as under Fitness and
  fatigue; between sessions its tooltip shows the last one with its date.
- Fitness: the texts under Fitness and Form name an illness behind a break; "Last 7 days"
  compares the week with your average of the last 6 weeks.

### Fixed
- Fitness: pointing at a date in a chart text shows the line on every chart, not only the
  first.

## 0.2.13

### Added
- Fitness: short texts under Fitness and fatigue and under Form say what the chart shows in the
  days in view (trend, its cause, form, notable days); pointing at a date or a stretch in them
  shows it on the charts. Analysis in the header hides them.
- Fitness: Monotony and strain chart (Foster 1998).
- Fitness: durability (heart rate drift of long sessions) and heart rate recovery after
  intervals, runs and rides apart.
- Activity: Durability tile for easy and long runs and rides, Heart rate recovery tile for
  intervals (with your usual in similar sessions).
- Records: critical speed under the running speed curve and critical power under the power
  curve, from the best efforts of the period.
- Next workout: polarization index of the last 4 weeks.

### Changed
- The heart rate load weighs by the person's sex (set in Settings); women's activities are
  computed again after the update.
- Fitness: the summary strip at the top is gone; the values are on the charts' pills.

## 0.2.12

### Fixed
- Restoring an export asks before replacing an install that has only Health entries (or trips,
  or planned workouts), not just activities.
- Restoring an export no longer leaves Health documents of the old install behind, where a
  restored entry could show a document that is not its own.
- A test result with another value on the same day (e.g. a glucose curve) is no longer skipped
  as a duplicate when importing; the entry is marked for review.
- An old MCP download link of a deleted Health file no longer opens another file.

## 0.2.11

### Fixed
- Activities dated 31/12/1989 (FIT files with a wrong time zone, e.g. from Zwift) get the right
  date; ones already imported are corrected after the update.

## 0.2.10

### Added
- MCP: an assistant can rename a file attached to a Health entry, or delete it, after showing you
  the change and getting your OK.

## 0.2.9

### Added
- Health: a viewer for attached images and DICOM scans: several files or a ZIP as one stack, move,
  brightness and contrast, zoom, full screen. Not for diagnosis.
- Health: view a ZIP or scans kept on your own disk, without uploading them.
- Health: save the folder path or a note on where you keep files that stay outside the app
  (also over MCP).
- Health: Test names shows which test feeds each field of the Eyes card and lets you move it.

### Changed
- Health: the 50 MB limit is now per file.
- Health: narrower question windows; a wider Test names window.
- Indoor meter: the CO₂ rating drops more gradually, 1 point from 1 200 ppm, then 1 for every
  100 ppm above 1 350.
- Activity: the "new squares" label of the New tiles map is at the top left.

### Fixed
- Health: built-in synonyms lost by joining two tests come back.
- Tooltips are visible inside windows.

## 0.2.8

### Added
- Health: Test names shows the synonyms of a test, lets you remove your own, and marks tests that
  have a chart.
- MCP: `get_health_file`: an assistant can read the documents attached to Health entries.

### Changed
- Indoor meter: CO₂ changes the rating above 1 200, 1 400 and 1 600 ppm.

### Fixed
- Health: renaming a test no longer joins it with another one by an earlier name.
- Health: editing an entry keeps the comments and other details of its results.
- Time filter: the buttons no longer break into two lines.

## 0.2.7

### Added
- With the Garmin sign-in: new ECG recordings of the watch are added to Health once a week (or on
  Download now), with Garmin's PDF report. Older recordings are not fetched.

## 0.2.6

### Added
- Health: Test names window: every test with its results, names you can correct or merge, and your
  own comment shown beside a result.
- Health: an entry can belong to a procedure (for example a histopathology result to the surgery).
- Health: Delete in the Edit window of an entry.
- Health: drag across the timeline to zoom in; a 6 years period.
- MCP: `list_health_tests`; `update_health_entry` can unpin an entry and clear fields.

### Changed
- Health opens on the last 6 years, on Overview and List.
- Health timeline: orthopedics and general practice illnesses have their own icons; procedures
  sit under tests; overlapping icons stay apart.
- Health: Illnesses and injuries per year is a filled chart in layers: general practice,
  orthopedics, other.
- Health: the small history charts of an entry are alphabetical and light up with their result; a
  reading in an unknown unit shows as a question mark.

### Fixed
- Garmin sign-in data is no longer asked for or listed as imported for days before your watch.
- MCP: a change that points at a missing illness or visit is refused already in the preview.

## 0.2.5

### Added
- Fitness age (with the optional Garmin sign-in): a chart at the bottom of Fitness and a tile in
  Wellbeing > Body instead of VO2 max, shown only when there is data.

### Changed
- Health timeline: an illness with a duration has its icon at the start and a faint capsule to the
  end; pointing at an icon dims the unrelated ones.
- Health: the content of the Eyes card is centred.

### Fixed
- Health timeline: the pointer line and the links to an illness no longer run over the icons.

## 0.2.4

### Added
- Health: eye exams (sphere, cylinder, axis, visual acuity, eye pressure per eye) and an Eyes card on
  the Overview, like the slip from the eye doctor.
- Health: any entry can belong to an illness or to a doctor visit (for example a preventive test
  to the visit that ordered it).
- Health: illnesses and procedures appear under Fitness and fatigue and under HRV, and every
  entry of the day in Travels.
- Health: a crosshair with the exact date on the timeline, a 3-year default period, grouped list,
  Add file window.

### Changed
- Health: the timeline stacks entries in a limited number of rows; the Teeth and Eyes cards show
  only when there is data.
- MCP: the assistant knows eye exams and pinning an entry to a visit.

### Fixed
- Health: Last revision updates after an edit; Polish characters in all text.

## 0.2.3

### Added
- Health: a new entry type, Procedure (surgery and other procedures), with the same fields as a
  visit; a visit can be changed into a procedure and back.
- Health: search through the text of all entries.
- Health: planned entries without a date yet, a range bar next to each result, a test code and
  a short description with a link for each parameter, linked entries, more charts.

### Changed
- Health: timeline icons of visits follow the specialty; all charts highlight each other.
- MCP: the assistant can also correct and remove wrong results and teeth, and change the type
  between visit and procedure.

## 0.2.2

### Added
- Health: a personal medical log of visits, tests, vaccinations and illnesses, with charts of
  results, a dental chart and attached files.
- Health: import entries from JSON, with a prompt for an AI assistant.
- MCP: choose per person whether the assistant may read and add Health entries; it shows you
  what it will store and waits for your OK.
- Settings > Storage: Health files.

### Fixed
- Travel day: weather and air quality are fetched again when the day's route changes.

## 0.2.1

### Added
- Temperature and air sensors from Home Assistant for indoor activities: pick them in Settings,
  for all history or from now on.
- Indoor activities: temperature, CO₂ and air quality, with a meter of how much the room held
  you back.
- Settings > Storage: activities with indoor conditions.

### Changed
- Settings > General: Support Trailbook is on top.
- Travel day: the night is on top, activities are newest first.
- Road surface: the map server now receives the profile name of the activity's owner.

## 0.2.0

### Added
- MCP: choose per person what the assistant may read: activities, sleep, travel, fitness.
- MCP: a travel tool (off until you turn it on), skin temperature, restless moments and SpO2.
- Sleep: skin temperature, restlessness, breathing disruptions and a minute-by-minute SpO2 curve
  (Garmin Connect sign-in).
- Sleep: nights from the Garmin Connect sign-in when the API key has none.
- Travels: change the way of travel of a trip; your change is kept.
- Activity: Go to the night before, the night after and the travel day.
- Settings > Imported: one tile per automatic download or scan, with the time to the next run.
- Settings > Storage: how many records were added since a day ago.
- Log: progress of road surface, weather and air quality fetching.
- First start: a short guide to adding your first data.

### Changed
- A newer Timeline file only adds new days, and the upload says how many.
- Activity: Export and Create segment are in Options.
- Sleep: new layout of the night page.
- MCP: a warning that shared data leaves your home for an AI company; reconnect the assistant to
  get the new tools.
- Backup: exports also hold your device photos and virtual rides waiting for download.

### Fixed
- Garmin Connect sign-in: days with a refused answer are asked again, and the history download
  goes on past years without values.

### Docs
- README: new screenshots and a Travels section.

## 0.1.40

### Added
- Travels day page: weather and air quality at 8, 12, 16 and 20, where you were then.
- Air quality (European AQI and six pollutants) on the map of an activity.
- Travels: open one week or month alone on the distance chart.
- Activity: Go to the sleep and the travel day of the same date.
- Travels day page: the night's sleep listed with the activities.
- Settings › General › Storage: counts of road surfaces and weather fetched.

### Changed
- Travels: walking, running and skiing show as On foot, except on the page of a day.
- Travels: the rings and the chart highlight each other; on a day page everything of one way or
  place lights up together.
- Travels: a place Google ever called Home or Work counts as that on every visit.
- Travels: new layout of the overview rings and of the day page tiles.
- Activity: Create segment moved after Export; Laps has an icon.

### Fixed
- Travels: pointing at one trip of the day keeps it highlighted on the map.

## 0.1.39

### Added
- Travels: upload your Google Maps Timeline in Settings › Data sources and get a new Travels tab
  with an overview, a list and a page for every day.
- Map: Travel map and All tiles; a Countries button colours the countries you visited.
- Statistics › Records: the longest travel distances in a day, week and month.
- Settings › General › Storage: shows how many records arrived in the last day.
- Settings › Data sources: Download now for the Garmin API key.

### Changed
- Map: hovering a line highlights it in its own colour; lines are a bit thicker when zoomed out.
- The Garmin sources download on their own, each only its own data; the Connect sign-in keeps
  its own times.
- Strava GPX/TCX imports follow the sport set on Strava; "Transport cycling" runs become rides.

### Fixed
- A short accidental recording no longer stops the real activity from being downloaded from
  Garmin.

## 0.1.38

### Added
- Activity thumbnails are kept ready (the newest 100 of each person), so map and shading show at
  once.
- Settings › General: choose the thumbnails' map, colours and relief, for light and dark theme.
- Settings › General › Storage: how many records are stored for each person, and their source.
- Map: hovering a line highlights the whole activity.
- Gear › Equipment has a Time filter.

### Changed
- Garmin Connect sign-in: one "Download now" and one download schedule for everyone signed in.

### Fixed
- The route coloured by speed, heart rate, power etc. stays visible when zoomed out.
- A one-day period no longer ends in an error on Wellbeing; the Time filter says that trends need
  a longer period.

## 0.1.37

### Added
- The AI assistant (MCP) can read Garmin's training status, fitness markers (FTP, lactate
  threshold, race predictions) and recovery, from the optional Garmin Connect sign-in.

### Changed
- Home Assistant: Trailbook answers only through its Home Assistant panel, not to other add-ons
  that try to open its port.
- Plain Docker: every login has its own session (30 days, ended by logout); wrong passwords are
  tried one at a time and a run of them locks the login for a minute. Everyone logs in once more
  after this update.
- The map tile cache keeps at most 256 MB and drops the tiles not used for the longest time.
- Uploads are limited to 4 GB and must leave some disk space free; a huge packed file is refused
  instead of filling the memory.

### Fixed
- A Garmin Connect sign-in without a watched folder or Garmin key now keeps downloading on
  schedule.
- Matching Garmin activities and weigh-ins to stored ones is faster on a long history.

### Docs
- The manual says that the FTP chart is Garmin's value, while the training load uses the
  threshold of the watch, the one in Settings or the activity's own.

## 0.1.36

### Added
- Gear › Equipment: gear from your Garmin Connect sign-in (shoes, bikes, other), added by hand in
  Options. Garmin's own distance, limit, retirement and the activities given to the gear are
  used, also without Home Assistant; a change of gear in Garmin Connect follows within a week.

### Changed
- The extra data of the Garmin Connect sign-in catches up on older days in batches three hours
  apart, then asks once a day.

### Fixed
- A day Garmin keeps answering with a server error for (it happens for single days) is given up
  after a few runs, so it no longer holds back the older days or stops every download.

## 0.1.35

### Added
- Wellbeing › Stress & recovery: a training readiness chart, and stress through the day as a
  layer on the map of the day by hour.
- Sleep: the night in stages, stress through the night and the night's breathing, with the
  respiration card two tiles wide (needs the Garmin Connect sign-in).
- Fitness: cycling FTP, lactate threshold and race predictions (5 km, 10 km, half marathon,
  marathon, chosen with buttons).
- Wellbeing › Movement: steps by time of day, a narrow strip at the top.

### Changed
- Settings › Data sources: the sources work side by side (Garmin Connect, the watched folder with
  its own switch, ZIP uploads, Intervals.icu); the cards are tidier and the MCP setup is a list
  of steps.

### Fixed
- Gear no longer fails to open for a device that has marks of use.
- A browser that closes a connection while the assistant answers no longer logs an error.
- Garmin server errors (a gateway timeout) are tried again before a download is given up.
- Road surface lookups fall back to another server when one does not answer.

## 0.1.34

### Added
- Wellbeing › Stress & recovery: HRV against your baseline, resting heart rate, Body Battery, the
  time in each level of stress and a map of the day by hour (Body Battery or heart rate) with
  your sleep and activities on it, each one a click away.
- Settings › Data sources: an optional sign-in to Garmin Connect (e-mail, password and the code
  when Garmin asks) for extra data: stress through the day, the night in detail and training
  readiness. It is downloaded once a day and kept, also after Garmin deletes it. The charts for
  it follow.
- Gear: a mark on every day a device was used; a click opens the activity.

### Changed
- Sleep has its own place in the menu.
- Garmin downloads that failed are tried again, and a run that was cut short leaves no gap in
  the history.
- On the page of a night a chart whose curve Garmin no longer has is left out, and its card
  stands beside the other cards.

## 0.1.33

### Added
- MCP: the assistant reads the sleep, HRV and Body Battery of every night (from Garmin Connect),
  night by night and in trends, goals and comparisons.

### Changed
- The cards of a night page fill the whole width, whatever the watch measured.
- Body Battery is blue everywhere and has its own icon.
- Settings › MCP in Home Assistant: the note about the closed port is bold, and MCP switches on
  only after you confirm it with OK.

### Fixed
- On a phone you can switch the person again: the list opens inside the menu.

## 0.1.32

### Added
- Wellbeing › Sleep overview: sleep score, sleep stages and bedtime and wake-up of every night.
- Wellbeing › Sleep list: all nights in a sortable table.
- A page for every night: score, sleep time and need, bedtime, stages, stress, respiration,
  Pulse Ox, heart rate, HRV and Body Battery, set against the nights around it.
- Garmin Connect also downloads sleep and night data from your "Download from" date, newest
  first; older nights arrive over the next syncs. Listed in Settings › Imported.

### Changed
- Wellbeing tabs: Movement, Recovery, Body, Sleep overview, Sleep list; a chosen period stays
  when you switch tabs.
- The back button of an activity returns to where you opened it from.
- Home Assistant Activity detailed card: a lower route map.

### Fixed
- A poorer later answer from Garmin Connect no longer overwrites stored data.
- Home Assistant cards loading side by side look the same while they load.

### Docs
- README: Home Assistant dashboard cards.

## 0.1.31

### Added
- Settings › MCP: read-only access for an AI assistant such as Claude Desktop, for the people
  you pick; off by default.
- Settings › General › Storage: how many files Trailbook keeps, their size and folders.
- Settings › Imported also lists weigh-ins from Garmin Connect.
- Gear › Equipment: the type of each piece of equipment can be set by hand.
- Loading animations for many sports: an opened activity shows its own, other pages a random one.
- Statistics › Compare years: the value tooltip shows the dates of a week or of a cut month.

### Changed
- Gear sits before Statistics in the navigation.
- Gear › Equipment keeps what Home Assistant gave and asks again at most every 3 hours.
- Gear › Equipment follows an activity moved to other gear in Garmin Connect.
- Gear › Equipment offers only gear sensors to add.
- Training load uses power only when it covers at least 75 % of the time, and counts time without
  heart rate at the average; load and Fitness history change for some activities.
- Best efforts over a distance also find stretches that end on a sample; some records improve.
- Fitness: years left out by the Time filter stay blank.
- Statistics: steps count only the chosen period and years.
- Workout creator: a rest takes a time only; a distance step is a recovery.
- Backup: "Include API keys" covers Garmin and intervals.icu.
- Home Assistant cards open faster, those on the screen first.
- Home Assistant map cards: a Colours button replaces the Shading button.

### Fixed
- Restoring an export now either completes or changes nothing.
- An export without API keys keeps no trace of them.
- A new activity no longer takes over the Garmin data and name of a deleted one.
- Calendar changes made while a workout is being sent to intervals.icu are no longer lost.
- Explorer tiles: no extra tiles past a grid corner or on a line across 180° longitude.
- "Exclude from statistics" now says that the activity still counts in Fitness.
- Home Assistant cards: no scroll bar on phones and tablets.
- The activity list no longer holds up other pages while Home Assistant is slow to answer.

## 0.1.30

### Added
- Gear tab: Electronics (moved from Statistics) and, in the Home Assistant app, Equipment.
- Equipment: shoes and bikes from Home Assistant gear sensors (e.g. from Garmin Connect) with
  distance, wear, when they were used and the activities that used them.
- The activity page shows the shoes or bike paired with the activity in its Gear tile.
- Gear › Electronics: several devices can share one line of the In use chart.
- Home Assistant › Cards: Duplicate makes a copy of a card.

### Changed
- Statistics › Compare years: one pair of charts, for the metric picked in the Data badge.
- Statistics › Records: the tables without a curve sit side by side.
- Treadmill and indoor runs and walks have no records over a distance or a climb.
- The activity page's Gear tile lists every device the activity file names.
- The Home Assistant page and Equipment show only in the Home Assistant app.

### Fixed
- A treadmill distance corrected on the watch now also applies to charts, laps and best efforts.
- Copying a card's dashboard text works over http too, with an icon inside the text box.
- Option lists in the card editor are no longer cut off by its window.
- Tooltips of the power and heart rate curves are no longer cut off by their tile.
- Statistics: All time stays when the Type filter is changed.

## 0.1.29

### Added
- Home Assistant sensor with the distance of all activities of all time, with its history.

## 0.1.28

### Added
- Home Assistant sensors for every person: VO2 max (running), running and cycling distance of
  4 weeks and of the year, distance of all activities this year, with their history.
- Home Assistant › Sensors: the list of them with an On / Off button for each.

### Changed
- Statistics › Gear and the activity page list only devices with a serial number; entries
  without one count for the matching device.
- A watch that sends its heart rate counts as that watch, not as a separate heart rate strap.
- Unknown sensors and devices used only a few times long ago are no longer shown.
- Statistics › Gear: All time starts with the first device.

### Fixed
- A smart trainer is no longer shown under a watch's name.

## 0.1.27

### Added
- Statistics › Gear: your watches, bike computers, apps and sensors with the time and battery
  of each, when each was in use and a table with activities, distance, time and activity types.
- Statistics › Gear: mark a device as retired; click a device to see its activities.
- Statistics › Gear: your scale with its weigh-ins; Options shows or hides retired devices.

### Fixed
- Home Assistant cards: no empty strip on the right kept for a scroll bar.

## 0.1.26

### Added
- Compare two people: Activities together shows what they did together as tiles (both routes
  on one map) or a list, with a summary; Options sets the least shared route and the accuracy.
- A shared activity opens in two columns, one per person, with one route map and coupled charts.
- Wellbeing › Movement: best and worst day of the week for steps, floors and active calories.

### Changed
- The person picker has a Compare entry per pair instead of Everyone; with a pair only
  Activities is shown for now.
- Wellbeing › Movement: a set goal is always shown on the charts, as a faint dashed line.
- Wellbeing › Body: the weight shows a trend line (smoother over longer periods) instead of the
  moving average.
- Home Assistant cards: the dark theme uses Home Assistant's neutral dark colours.
- Wellbeing › Body: a VO2 max tile (running and cycling) in place of Fitness age.

### Fixed
- Home Assistant cards: no more occasional "401: Unauthorized".
- Home Assistant cards: no scroll bar in a card or window lower than its content.
- Wellbeing › Movement: the activity icons no longer run into each other over long periods.

## 0.1.25

### Added
- Wellbeing › Body: weigh-ins from Garmin Connect (scale and manual entries), merged with scale files.
- Settings › General: a Buy Me a Coffee button to support Trailbook.

## 0.1.24

### Added
- Wellbeing › Movement: steps and floors as dots (a row per month or year) or columns, intensity
  minutes with the activities under them, active calories; all charts linked by day, week or month.
- Wellbeing › Movement › Options: goals for steps, floors and intensity minutes.
- Wellbeing › Body: a silhouette filled with the last body composition, the weight with its moving
  average and goal, the composition over time, BMI and fitness age; weigh-ins from scale FIT files.
- Wellbeing › Body › Options: weight and body fat goals; the weight chart can show the training load.
- Settings › People: sex, for the Body silhouette and fitness age.
- Time filter: Last 2 years.
- Home Assistant map card: a People button on the map, the base map colours and wider zoom levels.
- Home Assistant activity cards: the base map colours; Activity detailed: the route colour.
- Calendar › Next workout: fatigue against your usual load, with the planned workouts.

### Changed
- Activity page: 3 or 4 small tiles sit in two columns.
- Home Assistant Activity detailed card: tighter top tiles, more room between the charts.
- Charts: a clicked stat keeps its marking; the hovered column is highlighted.

### Fixed
- Home Assistant map card: the routes stay after changing the base map or shading (also on Map).
- Charts: the last date label on the x axis is no longer cut off.

## 0.1.23

### Added
- Activity page: Export as FIT (the whole activity) or GPX (the route only, to send to someone).
- Activity › Edit: Correct altitude (smooths unrealistic spikes) and Correct speed (takes out
  GPS jumps), each after a confirmation.
- Activity › Edit: Exclude from statistics leaves an activity out of statistics, records,
  best efforts and segments (and Include again).
- Home Assistant map card: start over the last activity or a fixed place, and a zoom level.
- Home Assistant map card: buttons on the map to switch the view (heatmap, explorer tiles,
  squares, cluster), the base map and the shading for the moment.
- Home Assistant activity cards: base map and shading, also as buttons on the card's map.

### Changed
- The Home Assistant icon in the header looks like Home Assistant's own.
- Home Assistant › Cards: New card is a button in the page header; making or editing a card
  opens a window with Cancel and Create card / Save (nothing is saved before that).
- Home Assistant Activity card: a clear, readable route map with even margins in both themes.
- Home Assistant Activity detailed card: the small cards line up in rows, more room between
  the charts, no map credits over the scale.

### Fixed
- Home Assistant Activity detailed card: shown in full in a card with a fixed height (it was
  cut off with a dark area below).
- Home Assistant cards: while loading, no header bar and the loader sits on an even background.

## 0.1.22

### Added
- Home Assistant dashboard cards made in Trailbook (Home Assistant › Cards); a change shows on
  the dashboard without editing YAML.
- Fitness: a VO2 max chart under Form, running and cycling.
- Activity page: VO2 max and recovery time from the watch.
- Manual: how Next workout decides.

### Changed
- Activity page: training effect and Garmin's load also for activities imported from files
  (read from the FIT file when Garmin Connect has none).
- Calendar: the Workouts button is called Plan workouts.
- Map › Options: taller, so all three sections show.

### Fixed
- Calendar: nothing flickers any more between the pinned summary and the page header.
- Clearing the Time filter goes back to the page's usual period.

## 0.1.21

### Fixed
- Add-on page: the logo no longer shows a dark "Trailbook" title that was unreadable on the
  dark theme; it is now just the icon.
- Strava import: older activities saved as TCX files (with spaces before the XML header) were
  skipped as damaged; they import now. Upload the export again to bring them in.
- Uploads: files that could not be imported are kept (shown in Settings › Imported) instead
  of being deleted after the import; only copies of activities you already have are deleted.

## 0.1.20

### Added
- Statistics › Records: Walking & hiking best efforts (longest distance, most steps, elevation
  gain, biggest climb, steepest 1 km); segments one row lower.

### Changed
- Maps: colours are chosen for the light and the dark theme apart (defaults: muted in light,
  dusk in dark), instead of Automatic.
- Windows app: Trailbook opens in a window of its own (Microsoft Edge as an app) at
  trailbook.localhost instead of a browser tab.
- Windows app: uninstalling asks whether to delete your Trailbook data too (default: keep it).

### Fixed
- The Trailbook icon in the browser tab and on the taskbar of the Windows app (it was a
  generic globe).
- No more "translate this page?" prompt from the browser.

### Docs
- README: a short tour of every part with captioned screenshot thumbnails, and a clearer
  Installation.

## 0.1.19

### Changed
- Maps: Humanitarian with relief is the default; the colours follow the light or dark theme
  until you pick them (Colours: Automatic).
- Maps: CARTO maps removed, they now need an API key; a map no longer offered falls back to
  the default.
- Uploads: only what was imported is kept. Photos, activities outside the chosen dates,
  copies of activities you already have and files that are no activity are deleted after
  the import.

### Fixed
- Uploading big files (e.g. a Strava export ZIP) through Home Assistant no longer fails with
  "Content Too Large".
- Strava import: exports in Polish (and other languages) now bring titles, dates, sports and
  activities entered by hand.

### Docs
- README: a table of contents and new screenshots.

## 0.1.18

### Added
- Maps: Relief option that shades hills on every map and on the activity tiles.
- Maps: new base maps Humanitarian, CARTO Positron, Voyager and Dark Matter, and a Trails
  option with marked hiking, cycling or MTB routes.
- Strava import: optional From / To dates to import only part of the export.
- Statistics › Compare years: a click on a year column keeps it highlighted.
- Statistics › Timeline: average new tiles per period next to Most.

### Changed
- Statistics › Timeline: every activity type and country gets its own slice; labels hidden
  only under 1 %.
- Statistics › Timeline: time of day and day of the week as columns (default) or pie only.
- Statistics › Timeline: weather from the most common, Unknown last.
- Statistics › Compare years: the cumulative chart comes first in each pair.
- Calendar: the Summary stays on screen while scrolling (not on phones).
- Calendar › Next workout: the thresholds are shown for each sport.
- Export: every file of the archive is included.
- Settings › Data sources: Intervals.icu is marked as a testing phase.

### Fixed
- Statistics › Timeline: the Running and Cycling distance tables line up.

## 0.1.17

### Added
- A Windows app for use without Docker or Home Assistant: an installer on each GitHub release,
  an icon next to the clock, and one-click updates in Settings › General.

## 0.1.16

### Changed
- Statistics › Timeline: Countries lists every country with at least 2 % of the activities
  (up to 20) before Other, and each ring label shows the number of activities next to the share.
- Statistics › Timeline: weather kinds with their sky icons; Running and Cycling as the first
  column head of their distance tables.
- Statistics › Timeline › Distance breakdown: cycling also under 25 km and 25–50 km.
- Statistics › Timeline: time of day and day of the week columns in one colour; rings label only
  slices of at least 3 %; Countries shows the number of countries in its middle, Activity types
  the number of types, the others nothing.
- Calendar › Next workout: no line under the title.

- Calendar › Next workout: easy / moderate / hard by the aerobic and the lactate threshold
  (from the heart rate of each second); Garmin's zones only when there is no heart rate stream.
- Calendar › Next workout: the estimated form after the planned workouts under the current form.

### Fixed
- Statistics › Compare years: week labels in even steps from W1 (no crowded W1, W2 at the
  start) and the last week shown whole.

## 0.1.15

### Fixed
- Explorer tiles and squares: a tile the route line passes through only at a corner now counts
  as visited (the map, max square, new tiles, statistics).

## 0.1.14

### Changed
- Map tiles come in two sizes: Squares (the former large squares) and Explorer tiles; medium
  and small squares are gone.
- Statistics › Compare years: the year columns have a frame, axes and axis titles; hovering a
  part of a column shows that part only.
- Fitness: hovering Max fatigue draws its 7 days of the fatigue line thick instead of a point.
- Statistics › Compare years: Steps also as a running total.
- Statistics › Compare years: a Max pill on the charts per week or month (the best period of all
  years; hovering marks it).
- Statistics › Timeline: time of day and day of the week charts with a frame, axes and axis
  titles and small points; the chart kind is picked with three icons in each card.
- Statistics › Timeline: activity types and countries as a centred ring with a label beside each
  slice.
- Statistics › Timeline: the tile charts switch between Squares and Explorer tiles with icons on
  each card; new tiles per period are columns, the running total a filled line.
- Statistics › Timeline: Distance, Weather and Temperature breakdown as three cards in a row;
  running and cycling distances are separate tables.
- Statistics › Records: hovering a result lights its point on the curve beside it, and hovering
  a point lights its row.
- Statistics › Records: the curve pills show only the series name (All time high), no longer a
  single value that looked like an average.
- Activity route: markers every 1, 5, 10 or 25 km; long routes start with every 10 km (from
  50 km) or every 25 km (from 125 km).
- Calendar: the Next panel is now Next workout, with a title, the Model badge beside it (its list no
  longer cut off), the form explained in words and the suggestion under Next training.
- Calendar › Next workout: the intensity split counts the plan of the next 3 days, not 7.
- After an update that recomputes the analysis (countries, zones, records), it runs right away
  instead of with the next hourly import.

### Added
- Weather is fetched in the background for every outdoor activity, not only the ones opened, so
  Statistics › Timeline › Weather breakdown is complete.

### Fixed
- Road surface: long routes no longer fail on the map server, one failing activity no longer
  blocks the others, and a server failing now and then is left alone longer.
- Top speed over 1 minute: rides recorded in smart mode (a sample every few seconds) now get
  their real best minute instead of a too low one or none.

## 0.1.13

### Added
- Settings › Data sources: **Other sources: Intervals.icu** — a Check switch per person; files it finds wait
  as Download buttons until you take them.
- Activity: a **New tiles** card with the tiles the activity visited for the first time.
- Activity: the country of the route next to the date (for virtual rides the route's country).
- Statistics › Compare years: Distance, Activities and Elevation per year as columns on top,
  split into running, cycling and other.
- Statistics › Compare years: Steps per week or month.
- Statistics › Compare years: the current year's running total goes on as a dashed line to the
  end of the year.
- Statistics › Compare years: hovering a running total lists every year's value.
- Statistics › Timeline: a summary on top, time of day, day of the week, activity types,
  countries, distance and weather breakdowns.
- Statistics › Timeline: Explorer tiles with a size picker, its own summary, the tiles so far and
  new tiles per period.
- Calendar: a **Next** button with a suggested next session: the week's easy, moderate and hard
  time (done and planned) against a training model, the form and what to do next.
- Fitness: Max fitness and Max fatigue (best 7-day average) of the period next to the chart.
- Segments: a segment counted both ways shows how many efforts went each way.

### Changed
- Settings › Data sources: the Strava card is called **Other sources: Strava**.
- Settings: the tabs are called **Data sources** and **Workouts API**.
- Activity: the Power in zones bar is as thick as the heart rate zone bars.
- Statistics › Compare years: all charts line up left and right, the running totals are higher
  and say per week or per month, every chart title has an icon.
- Statistics › Records and Timeline open on All time.
- Fitness: the fitness and form charts end at exactly the same place on the right.
- A new waiting animation: the cyclist sits on the bike properly and pedals.
- Chart options say "X-axis".
- Calendar: the view is called **Weeks**; on phones one day a row with one-line activities.
- Calendar: the summary shows the current month while the weeks ahead are on top.
- Calendar: opening Summary, Next or Workouts scrolls to the top.
- Segments: "Last" is now "Most recent"; values an effort does not have (e.g. cadence) are left
  out instead of showing "–".
- Statistics › Records: a value and its date stay on one line; a period's best that is the
  all-time best shows the laurel instead of the same value twice.

### Fixed
- Virtual rides: heart rate and power zones are counted from the ride, so Power in zones shows
  and Calendar and Activities › Charts draw coloured blocks instead of a grey bar.
- Virtual rides: Gear lists the power meter, trainer and heart rate strap, not only the app.

## 0.1.12

### Fixed
- Changing an activity's type between a ride and a virtual ride (or back) moves its best efforts
  to the right records (outdoor or virtual).

## 0.1.11

### Added
- Phone layout: the page title in the top bar, the tabs in a menu behind the hamburger, the
  filters behind an icon beside the view buttons, so the activity gets most of the screen.
- Best efforts: **top speed over 1 minute** on rides, with GPS jumps left out.
- Best efforts: the longest distance in **12 minutes** on runs (Cooper) and in **1 hour** on rides,
  and the **elevation gain** of the activity.
- Statistics › Records: the **biggest climb** and the **steepest 1 km**, with altitude jumps left out.
- Segments › Edit: **Match width** (e.g. the other side of the street) and **One detour**
  (e.g. around a block); a wider match shows as a shadow around the segment on the map.
- Calendar: hovering an activity shows its values in the middle of its chart.
- Activity: **Power in zones** is a small tile of its own with the zones as one coloured bar.
- Power zones have one set of colours everywhere: grey, blue, green, yellow, red, violet, black.
- Statistics › Compare years: X axis **Mixed** (the default) — per month, running totals per week.

### Changed
- Virtual and indoor rides have their own records for distances, times and top speed; their
  power still counts with all rides.
- Statistics › Records: best efforts tiles beside their curves — running, power, cycling,
  virtual and segments, each record with its date; the 3 best of all time, or with a Time
  filter its best next to the all-time best; a click opens the activity.
- Statistics: the views are Compare years, Timeline and Records, each opening on its own period
  (all time, last 12 months, last 6 months).
- Activity › Best efforts: rows named Distance and Power20m; indoor rides show Best efforts
  virtual.
- Activity › Best efforts: an activity from an earlier year compares with its whole year
  (the column shows the year instead of YTD).
- Statistics: Compare years charts take the full width, one under another.
- Map: a click on a route lists the activities in flat rows with their type icon.
- Road surface is fetched in small batches right after an import and waits longer after the
  map server refuses, so the log no longer fills with server errors.
- Calendar: a larger wind arrow. Target lines on the activity charts are a bit lighter.
- The loading cyclist sits in the middle of the page without a frame on every tab.

### Fixed
- Map: the page header no longer flickers when opening or leaving the map.

## 0.1.10

### Fixed
- After an update the browser or the Home Assistant app could keep showing the old pages
  (e.g. no Settings › Log, the old Statistics); every update now loads the new ones.

## 0.1.9

### Added
- Statistics: **Years** compares years — distance, activities, elevation and time per week or
  month, each with its running total; hovering a dot lights the same one on its pair.
- Statistics: **Timeline** with explorer tiles of every size (large, explorer, medium, small)
  visited over time.
- Statistics: Time, Type and X axis (weeks, months, years) in the header; a click on a series
  pill hides that series.

### Changed
- Statistics: the old Totals view is replaced by Years and Timeline.

## 0.1.8

### Added
- Settings › **Log**: everything the app logs — imports, Garmin sync, intervals.icu, map and
  weather servers, Home Assistant — newest first, info green, warnings yellow, errors red.
  The same lines are in the add-on's log in Home Assistant.
- Fitness: hovering an activity icon under the chart shades the days it stands for; a click
  lists its activities with their load, each one opens the activity.
- Workout creator: two more ready steps per sport (run 6 × 800 m, 2 × 15 min; ride
  4 × 8 min, 2 × 30 min); Delete removes the selected step or repeat.

### Changed
- Fitness: the icon tooltip sums up the activities per sport (count and load).
- Workout creator: Repeat frames the step it is dropped on, or leaves an empty frame to drop
  steps into; long workouts use the whole width; a light background behind the step columns.

## 0.1.7

### Changed
- Activity page: the training load tile is now **Effort**, with the activity's **Load** and
  Garmin's training load in it; shorter tooltip.
- Fitness opens on the last 6 months (All time is one click away in Time).
- Calendar: today shows only the day length and the weather; steps, floors and stress come
  once the day is over.
- Calendar: Summary and Workouts scroll away under the header; only the weekday names stay.
- Calendar: the weekly target bars are twice as thick and longer.

### Fixed
- Virtual rides and runs: no road surface (tile, altitude chart, map layer); their routes are
  no longer sent to the map server.
- Virtual rides: heart rate in zones is shown again — apps write no time in zones, so it is
  counted from the heart rate with the zones of your nearest ride.

### Docs
- README: the records sensor with an example automation, both ways to install (add-on or
  Docker), and when CPU and memory go up.
