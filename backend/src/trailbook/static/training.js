"use strict";
// Training pages: Calendar, Fitness (load, CTL / ATL / TSB), Statistics (totals, records)
// and the per-person thresholds card in Settings › People. Uses the helpers of preview.js.

// ---- shared -----------------------------------------------------------------------------

const DAY_MS = 86400000;
const isoDay = (d) => d.toISOString().slice(0, 10);
const parseDay = (s) => new Date(s + "T00:00:00Z");
const addDays = (s, n) => isoDay(new Date(parseDay(s).getTime() + n * DAY_MS));
const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const mondayOf = (s) => addDays(s, -((parseDay(s).getUTCDay() + 6) % 7));
const MONTHS = monthNames("long");
const WEEKDAYS = weekdayNames("short");
const loadUnit = (v) => (v == null ? "–" : num(v)); // load has no unit: one hour at threshold = 100
const shortDist = (m) => (m == null || m < 50 ? "" : m >= 10000 ? `${num(m / 1000, 0)} km` : `${num(m / 1000, 1)} km`);
const shortDur = (s) => {
  if (!s) return "";
  const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
  return h ? `${h}:${String(m).padStart(2, "0")} h` : `${m} min`;
};
const personParam = () => (CURRENT && CURRENT !== "all" ? { person: CURRENT } : {});

const ICON_CAL_MONTH = svg(`<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18M8 2v4M16 2v4"/><path d="M7 13h2M11 13h2M15 13h2M7 17h2M11 17h2"/>`);
const ICON_CAL_YEAR = svg(`<rect x="3" y="3" width="5" height="5" rx="1"/><rect x="10" y="3" width="5" height="5" rx="1"/><rect x="17" y="3" width="4" height="5" rx="1"/><rect x="3" y="10" width="5" height="5" rx="1"/><rect x="10" y="10" width="5" height="5" rx="1"/><rect x="17" y="10" width="4" height="5" rx="1"/><rect x="3" y="17" width="5" height="4" rx="1"/><rect x="10" y="17" width="5" height="4" rx="1"/>`);
const ICON_YEARS = svg(`<path d="M3 19h18"/><path d="M4 16c3-5 6-7 9-7s5 2 7 3"/><path d="M4 12c3-4 6-6 9-6s5 1 7 2" opacity=".5"/>`);
const ICON_TIMELINE = svg(`<path d="M3 19h18"/><path d="M4 17l4-5 4 2 4-6 4 3"/>`);
const ICON_RECORDS = svg(`<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3a3 3 0 0 1-3 4M7 5H4a3 3 0 0 0 3 4"/>`);

// ---- Calendar ---------------------------------------------------------------------------

// Weeks run down the page, the newest on top (Mon–Sun and the week's totals); older weeks
// load while scrolling down and, after Go to, newer ones while scrolling up. The top week is
// always a whole week ahead (one after the last planned workout).
// Each day: its number with the day's steps, floors (else ascent) and average stress (the
// watch's monitoring files, the whole day); days without them from today on: the day length
// and the forecast at the start of the latest activity. Activities: a header (type, distance,
// training type) over the small chart of Activities › Charts.
// Two people (Compare): the activities of both, each in its person's colour, sums of the two;
// no targets, plans or next workout.
const CAL_BATCH = 6; // weeks per load
const calPeople = () => (PAIR ? { person: PAIR.join(",") } : personParam());
const calIcon = (body, color) => `<svg class="cal-ic" viewBox="0 0 24 24" style="color:var(${color})" aria-hidden="true">${body}</svg>`;
const CAL_ICONS = {
  steps: () => metricIcon("steps", 12),
  ascent: () => metricIcon("total_ascent", 12),
  // stairs going up
  floors: () => calIcon(`<path d="M2.5 21h7v-6h6V9h6" ${iconLine(2.6)}/><path d="M3 12.5 10.5 5M7 5h3.5v3.5" ${iconLine(2)}/>`, "--m-elev"),
  // a jagged line in a circle
  stress: () => calIcon(`<circle cx="12" cy="12" r="9" ${iconLine()}/><path d="M6.5 13.5 9 9.5l2.5 5 2.5-6 3.5 4.5" ${iconLine(1.9)}/>`, "--m-stress"),
  // the sun on the horizon, rays above
  daylight: () => calIcon(`<path d="M2.5 19h19M6.5 19a5.5 5.5 0 0 1 11 0" ${iconLine()}/><path d="M12 4.5v3M5.2 7.6l2 2M18.8 7.6l-2 2M2.8 13.5h2.4M18.8 13.5h2.4" ${iconLine(1.9)}/>`, "--m-sleep"),
};
// Day length (sunrise to sunset) at a latitude, in seconds: the sun's declination of the day
// and a sun 0.833° below the horizon at sunrise and sunset (refraction and its radius).
function dayLength(lat, iso) {
  const d = parseDay(iso), n = Math.round((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / DAY_MS) + 1;
  const rad = Math.PI / 180;
  const decl = -23.44 * rad * Math.cos(((2 * Math.PI) / 365) * (n + 10));
  const cosH = (Math.sin(-0.833 * rad) - Math.sin(lat * rad) * Math.sin(decl)) / (Math.cos(lat * rad) * Math.cos(decl));
  if (cosH <= -1) return 86400;
  if (cosH >= 1) return 0;
  return ((2 * Math.acos(cosH)) / rad / 15) * 3600;
}
// The day's forecast as part of the day's line, in the style of the map's weather: sky,
// lowest–highest temperature, rain, wind arrow and speed. A narrow day drops the rain, then
// the wind unit, then the wind (CSS container queries); the tooltip has everything.
function calWeather(w) {
  const sky = WMO.find(([max]) => (w.code ?? 0) <= max) || WMO[WMO.length - 1];
  const deg = (t) => Math.round(t) || 0; // whole degrees, no "-0"
  const from = w.wind_dir != null ? COMPASS[Math.round(w.wind_dir / 45) % 8] : "";
  const rain = w.precip >= 0.1 ? `${num(w.precip, 1)} mm` : "";
  const tip = tt("Forecast: {0}, {1} to {2} °C{3}{4}. Open-Meteo, for the start of the latest activity.", ttLow(sky[1]), deg(w.temp_min), deg(w.temp_max), rain ? tt(", {0} of rain", rain) : "", w.wind_speed != null ? tt(", wind up to {0} km/h from the {1}", num(w.wind_speed), from) : "");
  return `<span class="cal-wx" data-tip="${esc(tip)}"><svg class="wx-sky" viewBox="0 0 24 24" fill="none" aria-label="${sky[1]}">${SKY_SVG[sky[2]]}</svg><span>${deg(w.temp_min)}–${deg(w.temp_max)}°</span>${rain ? `<span class="cal-rain">${rain}</span>` : ""}${w.wind_speed != null ? `<span class="cal-wind"><svg viewBox="0 0 24 24" style="transform:rotate(${(w.wind_dir ?? 0) + 180}deg)"><path d="M12 3v16M12 3l-4.5 5M12 3l4.5 5" stroke="currentColor" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>${num(w.wind_speed)}<span class="cal-unit">&nbsp;km/h</span></span>` : ""}</span>`;
}
const hm = (s) => { const m = Math.round(s / 60); return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`; };
const hmShort = (s) => { const m = Math.round(s / 60); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`; };

let CAL_FORECAST = null; // {key, at, data}: forecast of the person, kept for 30 minutes
async function calForecast() {
  const key = PAIR ? PAIR.join(",") : CURRENT;
  if (CAL_FORECAST?.key === key && Date.now() - CAL_FORECAST.at < 30 * 60000) return CAL_FORECAST.data;
  const data = api("forecast?" + new URLSearchParams(calPeople())).catch(() => ({ lat: null, days: [] })); // asked once, also by two at a time
  CAL_FORECAST = { key, at: Date.now(), data };
  return data;
}
// Sports whose headline is the distance (also indoors: treadmill, trainer, pool); the others
// (games, gym, yoga, climbing…) show their time, whatever distance the watch wrote.
const DISTANCE_GROUPS = new Set(["run", "ride", "swim", "walk", "hike", "winter", "water", "multisport"]);
const CAL_MONTHS = new Map(); // "<person> <yyyy-mm>" -> month data (activities, days)

// Weekly targets of the person (Calendar › Targets; ui_settings `week-targets`): activities a
// week, time a week per sport group (s), steps and floors a day. Empty = no target.
const weekTargets = () => UI.data["week-targets"] || {};
const TARGET_SPORTS = ["run", "ride", "swim", "walk", "hike", "fitness", "winter", "water"];
// Targets are set with − / + steps, no typing: time by 30 min, steps by 500,
// floors by 5; an empty field = no target (− at the first step clears it).
const TARGET_STEPS = { time: [1800, 40 * 3600], steps: [500, 40000], floors: [5, 200] };
const targetText = (kind, v) => {
  if (!v) return ""; // no target: an empty field
  if (kind !== "time") return num(v);
  const h = Math.floor(v / 3600), m = Math.round((v % 3600) / 60);
  return h ? (m ? `${h}h ${String(m).padStart(2, "0")}min` : `${h}h`) : `${m}min`; // as dur()
};
function targetsPanel() {
  const T = weekTargets();
  // the person's sports first (by their activities), then the rest of the usual ones
  const counts = {};
  for (const [k, n] of Object.entries(TYPE_COUNTS || {})) {
    const g = TYPES.types.find((t) => t.key === k)?.group;
    if (g) counts[g] = (counts[g] || 0) + n;
  }
  const groups = [...new Set([...Object.keys(counts).sort((a, b) => counts[b] - counts[a]), ...TARGET_SPORTS])]
    .filter((g) => !["other", "multisport"].includes(g)).slice(0, 8);
  const stepper = (key, kind, v) => `<span class="stepper ${v ? "set" : ""}" data-tkey="${key}" data-tkind="${kind}">
      <button type="button" data-tstep="-1" aria-label="${tt("Less")}">−</button><input type="text" class="stepper-val" data-tval value="${targetText(kind, v)}" spellcheck="false" aria-label="${tt("Target")}"><button type="button" data-tstep="1" aria-label="${tt("More")}">+</button></span>`;
  const line = (label, control) => `<div class="target-row"><span class="opt-label">${label}</span>${control}</div>`;
  return `<div class="panel-title">${tt("Weekly targets")}</div>
    ${groups.map((g) => line(`${groupIcon(g, 14)}${esc(groupLabel(g))}`, stepper(`sport:${g}`, "time", T.sports?.[g]))).join("")}
    <div class="panel-title targets-daily">${tt("Daily targets")}</div>
    ${line(tt("Steps"), stepper("steps", "steps", T.steps))}
    ${line(tt("Floors"), stepper("floors", "floors", T.floors))}`;
}
// a typed target: time as "2:30", "2h 30min", "2h" or minutes ("150"); counts as numbers
function parseTarget(kind, text) {
  const t = String(text).trim().toLowerCase().replace(/\s+/g, " ");
  if (!t) return 0;
  if (kind !== "time") { const v = Math.round(+t.replace(/\s|\u202f/g, "").replace(",", ".")); return Number.isFinite(v) && v > 0 ? v : null; }
  let m = t.match(/^(\d+):(\d{1,2})$/);
  if (m) return (+m[1] * 60 + +m[2]) * 60;
  m = t.match(/^(?:(\d+(?:[.,]\d+)?) ?h)? ?(?:(\d+) ?m(?:in)?)?$/);
  if (m && (m[1] || m[2])) return Math.round((parseFloat((m[1] || "0").replace(",", ".")) * 60 + +(m[2] || 0)) * 60);
  m = t.match(/^(\d+)$/);
  return m ? +m[1] * 60 : null;
}
// one step of a target (or a typed value); returns the new targets
function stepTarget(key, kind, dir, typed = null) {
  const T = structuredClone(weekTargets());
  T.sports ||= {};
  const [step, max] = TARGET_STEPS[kind];
  const cur = key.startsWith("sport:") ? T.sports[key.slice(6)] || 0 : T[key] || 0;
  const v = typed != null ? Math.max(0, Math.min(max, typed)) : Math.max(0, Math.min(max, (Math.round(cur / step) + dir) * step));
  if (key.startsWith("sport:")) { if (v) T.sports[key.slice(6)] = v; else delete T.sports[key.slice(6)]; }
  else if (v) T[key] = v; else delete T[key];
  return T;
}

const calWeeks = (a, b) => api("calendar?" + new URLSearchParams({ from: a, to: addDays(b, 6), chart: "1", planned: "1", ...calPeople() }));
// `embed` (a Home Assistant card, hacards.js; Home, in its `box`): only `weeks` weeks up to this one (and the next
// with `ahead`), without the page's header, panels and loading more; `data`: its weeks, already asked for.
async function renderCalendar(params, embed = null) {
  const mode = params.view === "year" && !embed ? "year" : "month";
  if (mode === "year") return renderCalendarYear(params);
  const today = todayIso();
  // always one whole week ahead, and one after the last planned workout
  let newest = addDays(mondayOf(today), embed && !embed.ahead ? 0 : 7);
  const first = TIME_RANGE.first && TIME_RANGE.first < today ? TIME_RANGE.first : today;
  const oldest = embed ? addDays(mondayOf(today), -7 * (embed.weeks - 1)) : mondayOf(first);
  const target = /^\d{4}-\d{2}-\d{2}$/.test(params.date || "") && !embed ? params.date : null;
  const anchor = target ? mondayOf(target < first ? first : target > today ? today : target) : null;
  let top = anchor ? [addDays(anchor, 14), newest].sort()[0] : newest;
  let bottom = [anchor ? addDays(anchor, -21) : addDays(newest, -7 * (CAL_BATCH - 1)), oldest].sort().reverse()[0];
  const isAll = CURRENT === "all";
  CAL_MONTHS.clear(); // data may have changed since the last visit

  const [data, fc] = await Promise.all([embed?.data || calWeeks(bottom, top), calForecast()]);
  if (!embed && data.last_planned && addDays(mondayOf(data.last_planned), 7) > newest) {
    const later = addDays(mondayOf(data.last_planned), 7);
    if (!anchor) {
      const more = await calWeeks(addDays(top, 7), later);
      data.activities.push(...more.activities);
      data.planned.push(...more.planned);
      Object.assign(data.days, more.days || {});
      top = later;
    }
    newest = later;
  }
  const wx = Object.fromEntries((fc.days || []).map((d) => [d.date, d]));

  const card = (a, plan) => {
    const kind = workoutOf(a) ? workoutLabel(workoutOf(a)) : "";
    const chart = a.tile_chart ? tileChart(a.tile_chart) : "";
    return `<a class="cal-act ${PAIR ? "who" : ""}" ${PAIR ? `style="--who:${pairColor(a.person_id)}"` : ""} href="#/activity/${a.id}" title="${esc(a.name || typeLabel(a.activity_type))} · ${esc(typeLabel(a.activity_type))}${isAll ? " · " + esc(personLabel(a.person_id)) : ""}">
      <span class="cal-act-head">${isAll && !PAIR ? `<span class="cal-dot" style="background:${personColor(person(a.person_id))}"></span>` : ""}${typeIcon(a.activity_type, 16)}
        <span class="cal-act-text">${esc((DISTANCE_GROUPS.has(a.category) && shortDist(a.distance_m)) || shortDur(a.time_s))}</span>${plan ? plannedFlag(plan) : ""}${kind ? `<span class="cal-kind">${esc(kind)}</span>` : ""}</span>
      ${chart.startsWith("<svg") ? `<span class="cal-act-chart">${chart}${factsPill(a)}</span>` : `<span class="cal-act-chart" title="${esc(actFacts(a))}"><span class="tile-sport">${typeIcon(a.activity_type, 26)}</span></span>`}</a>`;
  };
  // Hovering the bar chart: its values in the middle on a soft pill (as the values over the
  // activity charts), one line, without the one the card's header shows (distance or time); a
  // narrow day drops the load.
  const factsPill = (a) => {
    const head = DISTANCE_GROUPS.has(a.category) && shortDist(a.distance_m) ? "distance" : "time";
    const f = factList(a).filter(([k]) => k !== head);
    return f.length ? `<span class="cal-facts">${f.map(([k, v]) => `<span class="cal-f-${k}">${esc(v).replace(/ /g, "&nbsp;")}</span>`).join("")}</span>` : "";
  };
  // The chart's values: distance, time, pace (on foot) or power / speed (rides), load.
  const factList = (a) => {
    const foot = ["run", "walk", "hike"].includes(a.category);
    const speed = a.distance_m && a.time_s ? a.distance_m / a.time_s : a.avg_speed;
    return [["distance", a.distance_m >= 50 ? km(a.distance_m) : ""], ["time", a.time_s ? durMin(a.time_s) : ""],
      ["speed", foot && speed ? pace(speed) : !foot && a.avg_power ? watts(a.avg_power) : !foot && speed && a.distance_m ? unit(speed * 3.6, "km/h", 1) : ""],
      ["load", a.load ? tt("load {0}", num(a.load)) : ""]].filter(([, v]) => v);
  };
  const actFacts = (a) => factList(a).map(([, v]) => v).join(" · ");
  // One line each: in a narrow day the long forms give way to short ones (CSS container
  // queries: `full` / `short`), the full values stay in the tooltip.
  const both = (full, short) => `<span class="cal-full">${full}</span><span class="cal-short">${short}</span>`;
  // The day's line: its number, then its values (steps, floors, stress); days from today on
  // without values: day length and the forecast on the same line.
  const dayHead = (d, v) => {
    const parts = [];
    let weather = "";
    const k = (n) => (n < 10000 ? `${num(n / 1000, 1)}k` : `${num(n / 1000, 0)}k`);
    if (d === today || PAIR) v = null; // today: the day is not over, only the forecast (as the coming days); two people: only their sums, in the week
    if (v?.steps != null) parts.push(`<span class="cal-m cal-steps" title="${tt("{0} steps", num(v.steps))}">${CAL_ICONS.steps()}${both(num(v.steps), k(v.steps))}</span>`);
    if (v?.floors != null) parts.push(`<span class="cal-m cal-floors" title="${tt("{0} floors climbed", num(v.floors))}">${CAL_ICONS.floors()}${num(v.floors)}</span>`);
    else if (v?.ascent_m != null) parts.push(`<span class="cal-m cal-floors" title="${tt("{0} ascent", meters(v.ascent_m))}">${CAL_ICONS.ascent()}${both(meters(v.ascent_m), num(v.ascent_m, 0))}</span>`);
    if (v?.stress != null) parts.push(`<span class="cal-m cal-stress" title="${tt("Average stress {0}", num(v.stress))}">${CAL_ICONS.stress()}${num(v.stress)}</span>`);
    if (!parts.length && d >= today) {
      if (fc.lat != null) {
        const s = dayLength(fc.lat, d);
        parts.push(`<span class="cal-m cal-daylight" title="${tt("Day length {0}", hm(s))}">${CAL_ICONS.daylight()}${hmShort(s)}</span>`);
      }
      if (wx[d]) parts.push(calWeather(wx[d]));
    } else if (d >= today && wx[d]) weather = `<div class="cal-dh">${calWeather(wx[d])}</div>`; // today with values
    const label = d.slice(8) === "01" ? both(`1 ${MONTHS[+d.slice(5, 7) - 1].slice(0, 3)}`, "1") : +d.slice(8);
    const wd = WEEKDAYS[(parseDay(d).getUTCDay() + 6) % 7]; // shown on phones only (one day a row)
    return `<div class="cal-dh"><span class="cal-wd">${wd}</span><span class="cal-num">${label}</span>${parts.join("")}</div>${weather}`;
  };
  // A planned workout of a day up to today goes with an activity of its sport that day (the
  // activity shows that it was planned); one without an activity is hidden once the day is over.
  // header: the sync icon right after the time; on hover edit (this entry only) and remove
  const planCard = (p) => (PLAN_ITEMS.set(p.id, p), planCardHtml(p, {
    attrs: `draggable="${p.day >= today}" data-plan="${p.id}"`, badge: planSyncIcon(p),
    extra: `<span class="wo-tools">${p.day >= today ? `<button class="icon" data-plan-edit="${p.id}" title="${tt("Edit this planned workout")}" aria-label="${tt("Edit this planned workout")}">${ICON.pencil}</button>` : ""}
      <button class="icon delete" data-plan-del="${p.id}" title="${tt("Remove from the plan")}" aria-label="${tt("Remove from the plan")}">${ICON.trash}</button></span>` }));
  const weekHtml = (w, byDay, days, plans = {}) => {
    const wdays = [...Array(7)].map((_, i) => addDays(w, i));
    const wacts = wdays.flatMap((d) => byDay[d] || []);
    const shown = {}, matched = new Map();
    for (const d of wdays) {
      const free = [...(byDay[d] || [])];
      for (const p of plans[d] || []) {
        const i = d <= today ? free.findIndex((a) => a.category === p.sport) : -1;
        if (i >= 0) matched.set(free.splice(i, 1)[0].id, p);
        else if (d >= today) (shown[d] ||= []).push(p);
      }
    }
    const wplans = wdays.flatMap((d) => plans[d] || []);
    const wopen = wdays.flatMap((d) => shown[d] || []);
    const ws = (k) => wacts.reduce((s, a) => s + (a[k] || 0), 0);
    // ISO week: the week of its Thursday's year; shown in the left margin on wide screens
    const thu = addDays(w, 3), wk = Math.floor((parseDay(thu) - parseDay(thu.slice(0, 4) + "-01-01")) / (7 * DAY_MS)) + 1;
    return `<div class="cal-row" data-week="${w}"><div class="cal-wk" aria-hidden="true"><b>${WEEK_W}${wk}</b><span>${thu.slice(0, 4)}</span></div>${wdays.map((d, i) => {
      const m = +d.slice(5, 7);
      return `<div class="cal-day ${m % 2 ? "odd" : ""} ${i >= 5 ? "weekend" : ""} ${d === today ? "today" : ""} ${d > today ? "future" : ""} ${d === target ? "target" : ""}" data-day="${d}">
          ${dayHead(d, days[d])}${(byDay[d] || []).map((a) => card(a, matched.get(a.id))).join("")}${(shown[d] || []).map(planCard).join("")}</div>`;
    }).join("")}${weekSummary(wdays, wacts, days, ws, wplans, wopen)}</div>`;
  };
  // The week on the right, as plain text beside the days (no rule, not another day): distance, time
  // and load; the activities with a dot per day (filled = active); time per sport with a bar
  // of its share; the watch's steps, floors and average stress of the week.
  // The week on the right. Targets (Calendar › Targets, per person): time a
  // week per sport, steps and floors a day — a target is a bar of how much is done (accent)
  // and, with planned workouts, how much the plan adds (plan colour); without a target only
  // the value. Planned weeks show the same, their planned sums in the plan colour.
  const weekSummary = (wdays, wacts, days, ws, wplans = [], wopen = []) => {
    const T = PAIR ? {} : weekTargets();
    const life = wdays.map((d) => days[d]).filter(Boolean);
    if (!wacts.length && !life.length && !wplans.length) return `<div class="cal-week empty"></div>`;
    const lines = [];
    const psum = (list, k) => list.reduce((x, p) => x + (p.estimate[k] || 0), 0);
    // a target bar: done (accent), then what the plan adds (plan colour); past the target red
    const bar = (done, plan, goal) => {
      const d = Math.min(100, (done / goal) * 100), q = Math.min(100 - d, (plan / goal) * 100);
      return `<span class="cw-bar"><i class="${done > goal ? "over" : ""}" style="width:${d}%"></i>${q > 0 ? `<b class="${done + plan > goal ? "over" : ""}" style="width:${q}%"></b>` : ""}</span>`;
    };
    // its tooltip: done, planned, target and how much of it is done (with the plan)
    const goalTip = (label, done, plan, goal, fmt) => `${tt("{0}: {1} done{2}, target {3} · {4} %", tt(label), fmt(done), plan ? tt(", {0} planned", fmt(plan)) : "", fmt(goal), num((done / goal) * 100))}${plan ? ` ${tt("({0} % with the plan)", num(((done + plan) / goal) * 100))}` : ""}`;
    const ahead = !wacts.length && wplans.length && wdays[6] >= today;
    if (ahead) { // the same lines as a week done, from the plan's estimates
      const pd = psum(wopen, "distance_m"), pt = psum(wopen, "duration_s");
      lines.push(`<div class="cw-big cw-planned" title="${tt("Planned (estimate)")}"><b>${pd >= 50 ? `≈ ${km(pd)}` : shortDur(pt)}</b></div>`);
      lines.push(`<div class="cw-line cw-planned">${[pd >= 50 ? shortDur(pt) : "", tt("load ≈ {0}", num(psum(wopen, "load")))].filter(Boolean).join(" · ")}</div>`);
    } else if (wacts.length) {
      const dist = ws("distance_m"), time = ws("time_s"), load = ws("load");
      lines.push(`<div class="cw-big">${dist >= 50 ? `<b>${km(dist)}</b>` : `<b>${shortDur(time)}</b>`}</div>`);
      lines.push(`<div class="cw-line">${[dist >= 50 ? shortDur(time) : "", load ? tt("load {0}", num(load)) : ""].filter(Boolean).join(" · ")}</div>`);
    }
    // activities: done and planned, a dot per day (planned days in the plan colour)
    const active = new Set(wacts.map((a) => a.day)), plannedDays = new Set(wopen.map((p) => p.day));
    const count = wacts.length + wopen.length;
    if (count) {
      lines.push(`<div class="cw-line" title="${tt("{0} done", num(wacts.length))}${wopen.length ? tt(", {0} planned", num(wopen.length)) : ""}"><span class="cw-n ${wacts.length ? "" : "cw-planned"}">${num(count)}<span class="cw-word"> ${ttn(count, "activity", "activities")}</span></span>
        <span class="cw-dots">${wdays.map((d) => `<i class="${active.has(d) ? "on" : plannedDays.has(d) ? "plan" : ""}"></i>`).join("")}</span></div>`);
    }
    // time per sport: with a target a bar; the others only their time, side by side
    const done = {}, planned = {};
    for (const a of wacts) done[a.category] = (done[a.category] || 0) + (a.time_s || 0);
    for (const p of wopen) planned[p.sport] = (planned[p.sport] || 0) + p.estimate.duration_s;
    const goals = Object.keys(T.sports || {}).filter((g) => T.sports[g] > 0);
    const rows = goals.map((g) => `<div class="cw-sport" title="${esc(goalTip(groupLabel(g), done[g] || 0, planned[g] || 0, T.sports[g], durMin))}">${groupIcon(g, 13)}
        ${bar(done[g] || 0, planned[g] || 0, T.sports[g])}<span class="cw-val">${done[g] ? shortDur(done[g]) : planned[g] ? `<span class="cw-planned">${shortDur(planned[g])}</span>` : ""}</span></div>`);
    const free = [...new Set([...Object.keys(done), ...Object.keys(planned)])].filter((g) => !goals.includes(g))
      .sort((a, b) => (done[b] || 0) + (planned[b] || 0) - (done[a] || 0) - (planned[a] || 0));
    // two people: a bar per sport, as long as its share of the week's longest sport, split into
    // the time of one and of the other
    if (PAIR) {
      const most = Math.max(1, ...Object.values(done));
      for (const g of free) {
        const each = PAIR.map((id) => [id, wacts.reduce((x, a) => x + (a.person_id === id && a.category === g ? a.time_s || 0 : 0), 0)]);
        rows.push(`<div class="cw-sport" title="${esc(`${groupLabel(g)}: ${each.map(([id, t]) => `${personLabel(id)} ${t ? dur(t) : "–"}`).join(", ")}`)}">${groupIcon(g, 13)}
        <span class="cw-bar">${each.map(([id, t]) => (t ? `<i style="width:${(t / most) * 100}%;background:${pairColor(id)}"></i>` : "")).join("")}</span><span class="cw-val">${shortDur(done[g])}</span></div>`);
      }
      free.length = 0;
    }
    if (rows.length) lines.push(`<div class="cw-sports">${rows.join("")}</div>`);
    if (free.length) lines.push(`<div class="cw-free">${free.map((g) => `<span class="cw-f" title="${esc(groupLabel(g))}: ${dur(done[g] || 0)}${planned[g] ? ` ${tt("+ {0} planned", dur(planned[g]))}` : ""}">${groupIcon(g, 13)}${done[g] ? shortDur(done[g]) : ""}${planned[g] ? `<span class="cw-planned">${done[g] ? "+" : ""}${shortDur(planned[g])}</span>` : ""}</span>`).join("")}</div>`);
    if (!wacts.length && !wplans.length) lines.push(`<div class="cw-line hint">${tt("No activities")}</div>`);
    // steps and floors (a day on average): with a target a bar, else a compact value
    const sum = (k) => life.reduce((x, v) => x + (v[k] || 0), 0);
    const daysWith = (k) => life.filter((v) => v[k] != null).length;
    const avg = (k) => (daysWith(k) ? sum(k) / daysWith(k) : null);
    const parts = [], goalRows = [];
    const steps = avg("steps"), floors = avg("floors");
    if (steps != null) {
      if (T.steps) goalRows.push(`<div class="cw-sport" title="${esc(goalTip(tt("Steps a day"), Math.round(steps), 0, T.steps, num))}">${CAL_ICONS.steps()}${bar(steps, 0, T.steps)}<span class="cw-val">${num(steps / 1000, 1)}k</span></div>`);
      else parts.push(`<span class="cal-m cal-steps" title="${tt("{0} steps, {1} a day", num(sum("steps")), num(steps, 0))}">${CAL_ICONS.steps()}${num(sum("steps") / 1000, 0)}k</span>`);
    }
    if (floors != null) {
      if (T.floors) goalRows.push(`<div class="cw-sport" title="${esc(goalTip(tt("Floors a day"), Math.round(floors), 0, T.floors, num))}">${CAL_ICONS.floors()}${bar(floors, 0, T.floors)}<span class="cw-val">${num(floors, 0)}</span></div>`);
      else parts.push(`<span class="cal-m cal-floors" title="${tt("{0} floors climbed", num(sum("floors")))}">${CAL_ICONS.floors()}${num(sum("floors"))}</span>`);
    }
    if (life.some((v) => v.stress != null)) {
      const st = life.filter((v) => v.stress != null);
      parts.push(`<span class="cal-m cal-stress" title="${tt("Average stress of the days")}">${CAL_ICONS.stress()}${num(st.reduce((x, v) => x + v.stress, 0) / st.length, 0)}</span>`);
    }
    if (goalRows.length || parts.length) lines.push(`<div class="cw-life">${goalRows.length ? `<div class="cw-sports">${goalRows.join("")}</div>` : ""}${parts.length ? `<div class="cw-free">${parts.join("")}</div>` : ""}</div>`);
    return `<div class="cal-week ${ahead ? "planned" : ""}">${lines.join("")}</div>`;
  };
  // weeks a..b (Mondays) of one load, the newest first
  const rowsHtml = (a, b, d) => {
    const byDay = {}, plans = {};
    for (const x of d.activities) (byDay[x.day] ||= []).push(x);
    for (const p of d.planned || []) (plans[p.day] ||= []).push(p);
    const out = [];
    for (let w = b; w >= a; w = addDays(w, -7)) out.push(weekHtml(w, byDay, d.days || {}, plans));
    return out.join("");
  };

  if (embed) {
    (embed.box || view).innerHTML = `<div class="embed-cal${embed.summary ? "" : " no-week"}"><div class="cal-heads">${WEEKDAYS.map((w) => `<div class="cal-head">${w}</div>`).join("")}<div class="cal-head"></div></div>
      <div class="cal-card"><div class="cal-weeks" data-weeks>${rowsHtml(bottom, top, data)}</div></div></div>`;
    return;
  }
  const showSummary = TAB.kpis ?? false;
  const single = !isAll && CURRENT;
  const showTray = single && (TAB.workouts ?? false);
  const showNext = single && (TAB.next ?? false);
  const sw = switchHtml("calview", [["month", `${ICON_CAL_MONTH}<span>${tt("Weeks")}</span>`], ["year", `${ICON_CAL_YEAR}<span>${tt("Year")}</span>`]], mode);
  view.innerHTML = `${pageHead(tt("Calendar"), `${gotoBadge(target)}${single ? `${badgeHtml("ctargets", tt("Targets"), "", { panel: `<div class="opt-panel targets-panel" data-targets></div>` })}<button class="badge ${showTray ? "on" : ""}" data-cworkouts>${tt("Plan workouts")}</button><button class="badge ${showNext ? "on" : ""}" data-cnext-toggle>${tt("Next workout")}</button>` : ""}<button class="badge ${showSummary ? "on" : ""}" data-ckpis>${tt("Summary")}</button>`, sw)}
    <div class="cal-summary" data-csummary ${showSummary ? "" : "hidden"}></div>
    <div class="cal-top">
      <div data-cnext ${showNext ? "" : "hidden"}></div>
      <div data-ctray ${showTray ? "" : "hidden"}></div>
    </div>
    <div class="cal-sticky" data-csticky>
      <div class="cal-heads">${WEEKDAYS.map((w) => `<div class="cal-head">${w}</div>`).join("")}<div class="cal-head"></div></div>
    </div>
    <div class="card cal-card">
      ${top < newest ? `<div class="sentinel" data-csentinel="up">${loaderHtml()}</div>` : ""}
      <div class="cal-weeks" data-weeks>${rowsHtml(bottom, top, data)}</div>
      ${bottom > oldest ? `<div class="sentinel" data-csentinel="down">${loaderHtml()}</div>` : ""}
    </div>`;
  bindBadges(view.querySelector(".page-head"));
  bindGotoPanel(view, (d) => {
    const next = d >= today ? "#/calendar" : "#/calendar?" + new URLSearchParams({ date: d });
    if (location.hash === next) { document.onclick?.(); window.scrollTo({ top: 0 }); } else location.hash = next;
  });
  view.querySelectorAll("[data-switch=calview]").forEach((b) => b.onclick = () => {
    location.hash = "#/calendar?" + new URLSearchParams(b.dataset.value === "year" ? { view: "year", year: (target || today).slice(0, 4) } : {});
  });

  // The summary (wider than a phone) and the weekday names under it stay under the page header,
  // so other months' summaries can be read while scrolling; Next workout and the workouts scroll
  // away. The summary is the month of the first week row under the weekday names (its
  // Thursday's month).
  const sticky = view.querySelector("[data-csticky]"), weeks = view.querySelector("[data-weeks]");
  const head = view.querySelector(".page-head"), sumBox = view.querySelector("[data-csummary]");
  const placeSticky = () => {
    // right under the page header: their own background (padding) fills the space, so nothing
    // scrolling shows between them
    const top = parseFloat(getComputedStyle(head).top) + head.getBoundingClientRect().height;
    sumBox.style.top = `${top}px`;
    const stuck = !sumBox.hidden && getComputedStyle(sumBox).position === "sticky";
    sticky.style.top = `${top + (stuck ? sumBox.getBoundingClientRect().height - 1 : 0)}px`; // 1 px overlap: no hairline
    sticky.style.paddingTop = stuck ? "9px" : ""; // under the summary: the usual 8 px gap (1 px overlapped)
  };
  placeSticky();
  let month = null;
  const activeMonth = () => {
    const edge = sticky.getBoundingClientRect().bottom + 4;
    const row = [...weeks.children].find((r) => r.getBoundingClientRect().bottom > edge) || weeks.lastElementChild;
    const m = row ? addDays(row.dataset.week, 3).slice(0, 7) : today.slice(0, 7);
    return m > today.slice(0, 7) ? today.slice(0, 7) : m; // the weeks ahead belong to this month
  };
  const paintSummary = async () => {
    const box = view.querySelector("[data-csummary]");
    if (!box || box.hidden) return;
    const m = activeMonth();
    if (m === month) return;
    month = m;
    const html = await calMonthSummary(m);
    if (month === m) { box.innerHTML = html; placeSticky(); }
  };
  const onScroll = () => {
    if (!document.body.contains(weeks)) { window.removeEventListener("scroll", onScroll); window.removeEventListener("resize", placeSticky); return; }
    requestAnimationFrame(() => { paintSummary(); paintWeekNumbers(); });
  };
  // week numbers go away under the header at the top and at the bottom edge of the window
  const paintWeekNumbers = () => {
    const topEdge = sticky.getBoundingClientRect().bottom, bottomEdge = innerHeight - 8;
    weeks.querySelectorAll(".cal-wk").forEach((el) => {
      const r = el.getBoundingClientRect();
      el.classList.toggle("off", r.top < topEdge || r.bottom > bottomEdge);
    });
  };
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", placeSticky);
  view.querySelector("[data-ckpis]").onclick = (e) => {
    const on = !e.currentTarget.classList.contains("on");
    TAB.kpis = on;
    e.currentTarget.classList.toggle("on", on);
    view.querySelector("[data-csummary]").hidden = !on;
    month = null;
    placeSticky();
    paintSummary();
    if (on) window.scrollTo({ top: 0, behavior: "smooth" }); // show what was opened
  };
  // Next: the suggested next session (suggest.py), the same frame as the summary
  const nextBox = view.querySelector("[data-cnext]"), nextBtn = view.querySelector("[data-cnext-toggle]");
  const paintNext = () => renderNextPanel(nextBox, today);
  if (showNext) paintNext();
  if (nextBtn) nextBtn.onclick = () => {
    const on = !nextBtn.classList.contains("on");
    TAB.next = on;
    nextBtn.classList.toggle("on", on);
    nextBox.hidden = !on;
    if (on) { paintNext(); window.scrollTo({ top: 0, behavior: "smooth" }); }
  };

  // Workouts: the tray of templates; dropping one on a day plans it (the week is redrawn, and
  // a week is added on top when the newest one gets a plan).
  const trayBox = view.querySelector("[data-ctray]");
  const redrawWeeks = async (changedDays) => {
    for (const w of [...new Set(changedDays.map(mondayOf))]) {
      const row = weeks.querySelector(`[data-week="${w}"]`);
      if (!row) continue;
      row.outerHTML = rowsHtml(w, w, await calWeeks(w, w));
      if (w === top && w === newest) {
        const nw = addDays(w, 7);
        weeks.insertAdjacentHTML("afterbegin", rowsHtml(nw, nw, await calWeeks(nw, nw)));
        top = newest = nw;
      }
    }
    paintWeekNumbers();
    if (nextBox && !nextBox.hidden) renderNextPanel(nextBox, today); // the plan changed: the suggestion too
  };
  if (single) bindPlanDrops(weeks, redrawWeeks);
  // Targets: typed in the badge's panel, saved per person; the weeks are redrawn
  const tbox = view.querySelector("[data-targets]");
  if (tbox) {
    tbox.innerHTML = targetsPanel();
    let timer = null;
    const apply = (st, dir, typed = null) => {
      const T = stepTarget(st.dataset.tkey, st.dataset.tkind, dir, typed);
      saveUi("week-targets", T);
      const key = st.dataset.tkey, v = key.startsWith("sport:") ? T.sports[key.slice(6)] : T[key];
      st.querySelector("[data-tval]").value = targetText(st.dataset.tkind, v);
      st.classList.toggle("set", !!v);
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const fresh = await calWeeks(bottom, top);
        weeks.innerHTML = rowsHtml(bottom, top, fresh);
        paintWeekNumbers();
      }, 500);
    };
    tbox.onclick = (e) => {
      const btn = e.target.closest("[data-tstep]");
      if (btn) apply(btn.closest("[data-tkey]"), +btn.dataset.tstep);
    };
    tbox.onchange = (e) => { // typed: Enter or leaving the field
      const inp = e.target.closest("[data-tval]");
      if (!inp) return;
      const st = inp.closest("[data-tkey]"), v = parseTarget(st.dataset.tkind, inp.value);
      if (v == null) { // not understood: back to what it was
        const T = weekTargets(), key = st.dataset.tkey;
        inp.value = targetText(st.dataset.tkind, key.startsWith("sport:") ? T.sports?.[key.slice(6)] : T[key]);
        return;
      }
      apply(st, 0, v);
    };
    tbox.onkeydown = (e) => { if (e.key === "Enter" && e.target.matches("[data-tval]")) e.target.blur(); };
  }
  if (showTray) renderWorkoutTray(trayBox, redrawWeeks);
  const trayBtn = view.querySelector("[data-cworkouts]");
  if (trayBtn) trayBtn.onclick = () => {
    const on = !trayBtn.classList.contains("on");
    TAB.workouts = on;
    trayBtn.classList.toggle("on", on);
    trayBox.hidden = !on;
    if (on && !trayBox.innerHTML) renderWorkoutTray(trayBox, redrawWeeks);
    if (on) window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // more weeks: older below, newer above (the page keeps its place)
  const more = async (dir, sentinel, obs) => {
    if (dir === "down") {
      const b = addDays(bottom, -7), a = [addDays(bottom, -7 * CAL_BATCH), oldest].sort().reverse()[0];
      const d = await calWeeks(a, b);
      weeks.insertAdjacentHTML("beforeend", rowsHtml(a, b, d));
      bottom = a;
      if (bottom <= oldest) { obs.disconnect(); sentinel.remove(); }
    } else {
      const a = addDays(top, 7), b = [addDays(top, 7 * CAL_BATCH), newest].sort()[0];
      const d = await calWeeks(a, b);
      // keep the row that was on top where it was (the browser may already have done it)
      const ref = weeks.firstElementChild, y0 = ref.getBoundingClientRect().top;
      weeks.insertAdjacentHTML("afterbegin", rowsHtml(a, b, d));
      window.scrollBy(0, ref.getBoundingClientRect().top - y0);
      top = b;
      if (top >= newest) { obs.disconnect(); sentinel.remove(); }
    }
    paintWeekNumbers();
  };
  view.querySelectorAll("[data-csentinel]").forEach((sentinel) => {
    let busy = false;
    const obs = new IntersectionObserver(async (entries) => {
      if (busy || !entries.some((e) => e.isIntersecting)) return;
      busy = true;
      try { await more(sentinel.dataset.csentinel, sentinel, obs); } finally { busy = false; }
      if (sentinel.isConnected) { obs.unobserve(sentinel); obs.observe(sentinel); } // still visible: load again
    }, { rootMargin: "400px" });
    observers.push(obs);
    // after Go to: start loading upwards only once the target is in place
    if (sentinel.dataset.csentinel === "up") setTimeout(() => obs.observe(sentinel), 300);
    else obs.observe(sentinel);
  });
  await paintSummary(); // its height first, then the place of the target week
  if (target) {
    const el = weeks.querySelector(`[data-week="${anchor}"]`);
    if (el) window.scrollTo({ top: el.getBoundingClientRect().top + scrollY - sticky.getBoundingClientRect().bottom - 8 });
    month = null;
    paintSummary();
  } else window.scrollTo({ top: 0 });
  paintWeekNumbers();
}

// Calendar › Next (docs/MANUAL.md › Next workout): the last 7 days and the plan of the next 7
// split into easy / moderate / hard against the chosen model (per person), the form, and the
// suggested next session with its reasons; notes when the plan pulls away from the model.
// [key, label, colour, what it is without thresholds (Garmin's zones, the backup)]
const NEXT_LEVELS = [["easy", tt("Easy"), "#43a047", tt("heart rate zones 1–2")], ["moderate", tt("Moderate"), "#f2c200", tt("heart rate zones 3–4")], ["hard", tt("Hard"), "#e53935", tt("heart rate zone 5")]];
// with thresholds: the range of each level in bpm (LT1 estimated: Garmin records none); each
// sport split by its own lactate threshold, so with several the bpm per sport
const nextRange = (k, [lt1, lthr], bySport = {}) => {
  const sports = Object.entries(bySport);
  if (sports.length > 1) {
    const per = (f) => sports.map(([g, l]) => `${ttLow(groupLabel(g))} ${f(l)}`).join(", ");
    return k === "easy" ? tt("under the aerobic threshold, 89 % of the lactate threshold: {0} bpm", per(([a]) => num(a)))
      : k === "moderate" ? tt("between the aerobic and the lactate threshold: {0} bpm", per(([a, b]) => `${num(a)}–${num(b)}`))
      : tt("over the lactate threshold: {0} bpm", per(([, b]) => num(b)));
  }
  if (sports.length) [lt1, lthr] = sports[0][1];
  return k === "easy" ? tt("under {0} bpm, the aerobic threshold (89 % of the lactate threshold)", num(lt1))
    : k === "moderate" ? tt("{0}–{1} bpm, between the aerobic and the lactate threshold", num(lt1), num(lthr)) : tt("over {0} bpm, the lactate threshold", num(lthr));
};
const NEXT_KIND = { rest: tt("Rest day"), easy: tt("Easy"), long: tt("Long"), tempo: tt("Tempo"), intervals: tt("Intervals") };
const ICON_NEXT = svg(`<path d="M5 12h12"/><path d="M13 7l5 5-5 5"/><path d="M5 5v14"/>`);
// Form in words: what the zone means for the next session (zones as on Fitness › Form).
const NEXT_FORM_NOTE = { Detraining: tt("Very fresh: fitness is slipping"), Fresh: tt("Fresh: ready for a hard session"),
  Neutral: tt("Neutral: neither fresh nor tired"), Productive: tt("Tired from training: building fitness"), Overreaching: tt("Very tired: rest first") };
const NEXT_FORM_TIP = tt("Form now: fitness minus fatigue from the training done (Fitness › Form), planned workouts not counted. Above 0 fresher, below 0 more tired.");
// Under the form: the estimated form after the planned workouts (their estimated loads), the
// day after the last one.
function formAfter(d) {
  if (d.form_after == null) return "";
  const v = `${d.form_after > 0 ? "+" : ""}${num(d.form_after, 0)}`;
  const zone = FORM_ZONES.find(([lo, hi]) => d.form_after >= lo && d.form_after < hi);
  return `<span class="stat-note nx-after" data-tip="${esc(tt("Estimated form after the planned workouts (to {0}), from their estimated load; {1}", d.form_after_day, zone ? ttLow(NEXT_FORM_NOTE[zone[2]]) : ""))}">${tt("Estimated after plan: <b>{0}</b>", v)}</span>`;
}
// The form as a vertical scale (fresher up, more tired down) over the faint zones: 0 marked
// inside, a solid line at the form now, a dashed one at the estimate after the plan.
const NEXT_FORM_RANGE = [-40, 30];
function formBar(d) {
  const [lo, hi] = NEXT_FORM_RANGE, at = (v) => ((hi - Math.max(lo, Math.min(hi, v))) / (hi - lo)) * 100;
  const bands = FORM_ZONES.map(([a, b, , c]) => `<em style="top:${at(b)}%;bottom:${100 - at(a)}%;background:${c}"></em>`).join("");
  const after = d.form_after == null ? "" : `<s style="top:${at(d.form_after)}%"></s>`;
  return `<span class="nx-vbar" aria-hidden="true"><span class="nx-vbands">${bands}</span><b style="top:${at(0)}%">0</b>${after}<i style="top:${at(d.form)}%"></i></span>`;
}
// Fatigue (ATL) against the limit: a share of the usual load (CTL, the 6-week average). Past
// LIMIT the load rises faster than the body adapts; past HIGH it is excessive. The planned
// workouts hatched on top.
const FATIGUE_LIMIT = 1.3, FATIGUE_HIGH = 1.5, FATIGUE_END = 1.6;
const FATIGUE_LEVELS = [[FATIGUE_LIMIT, tt("Within your usual load"), null], [FATIGUE_HIGH, tt("High load: monitor recovery"), "#f2c200"],
  [Infinity, tt("Excessive load: reduce training"), "#e53935"]]; // null: the fatigue colour (COLORS.atl)
// The limits come from Gabbett (2016); later work questions the ratio as an injury predictor,
// so the tile speaks of load only (Manual › Next workout › Fatigue).
// `usual` (Home): the 6-week average named and marked too.
function fatigueItem(d, usual = false) {
  const FATIGUE_SOURCE = nxSource(tt("Gabbett (2016)"), "#/manual/next/fatigue");
  const f = d.fatigue;
  if (!f) return "";
  if (f.usual < 1) return `<div class="stat-item nx-fatigue"><span class="stat-label">${tt("Fatigue")}</span>${FATIGUE_SOURCE}<span class="stat-value">${num(f.now, 0)}</span><span class="stat-note">${tt("No 6-week history yet")}</span></div>`;
  const limit = f.usual * FATIGUE_LIMIT, end = Math.max(f.usual * FATIGUE_END, f.now, f.after ?? 0), pct = (v) => (v / end) * 100;
  const level = (v) => { const l = FATIGUE_LEVELS.find(([r]) => v / f.usual <= r); return [l[0], l[1], l[2] || COLORS.atl]; };
  const [, note, color] = level(f.now);
  const more = f.after != null && f.after > f.now ? f.after - f.now : 0;
  const tip = `${tt("7-day load against your 6-week average. Limit: {0} × the average; over {1} × excessive.", num(FATIGUE_LIMIT, 1), num(FATIGUE_HIGH, 1))}${more ? tt(" Hatched: after the planned workouts.") : ""}`;
  return `<div class="stat-item nx-fatigue" data-tip="${esc(tip)}"><span class="stat-label">${tt("Fatigue")}</span>${FATIGUE_SOURCE}
    <span class="stat-value">${num(f.now, 0)}<small>${usual ? ` · ${tt("usual {0}", num(f.usual, 0))}` : ""} · ${tt("limit {0}", num(limit, 0))}</small></span>
    <span class="nx-bar"><i style="width:${pct(f.now)}%;background:${color}"></i>${more ? `<b style="width:${pct(more)}%;--c:${level(f.after)[2]}"></b>` : ""}${usual ? `<u class="usual" style="left:${pct(f.usual)}%"></u>` : ""}<u style="left:${pct(limit)}%"></u></span>
    <span class="stat-note">${note}</span>${f.after != null ? `<span class="stat-note nx-after">${tt("Estimated after plan: <b>{0}</b>", num(f.after, 0))}</span>` : ""}</div>`;
}
// The study a tile is based on, on its own line under the tile's label (docs/CHARTS.md, 8):
// beside what uses it, never for the whole panel (Next training is Trailbook's own rules).
const nxSource = (who, href) => `<a class="chart-source nx-source" href="${href}" data-tip="${tt("How it is computed and the source, in the Manual")}">${tt("Based on {0}</a>", tt(who))}`;
// Polarization index of the last 30 days (Treff et al. 2019; Manual › Next workout › Polarization
// index): its own segment, from the done sessions only, with the shares it is made of.
const PI_TIP = tt("Polarization index of the last 30 days: log₁₀(easy ÷ moderate × hard × 100), from the shares of easy, moderate and hard time. Over 2 = polarized. No value when there is more hard than easy time.");
// `bar` (Home, where Intensity shows the shares): the index on a scale of 0–3 with the limit
// marked, instead of the shares.
const PI_POLARIZED = 2, PI_TOP = 3;
function polarizationItem(d, bar = false) {
  const p = d.polarization;
  if (!p) return "";
  const t = p.time, tot = t.easy + t.moderate + t.hard;
  const note = !tot ? tt("No sessions with heart rate in the last 30 days.")
    : p.index == null ? tt("Not polarized: more hard than easy time.")
    : p.polarized ? tt("Polarized: mostly easy, some hard, little in between.")
    : t.hard ? tt("Not polarized: too little hard, or too much moderate.") : tt("Not polarized: no hard time.");
  const shares = tot && !bar ? NEXT_LEVELS.map(([k, l]) => `${l} ${num((t[k] / tot) * 100)} %`).join(" · ") : "";
  return `<div class="stat-item nx-pi" data-tip="${esc(PI_TIP)}"><span class="stat-label">${tt("Polarization · last 30 days")}</span>${nxSource(tt("Treff et al. (2019)"), "#/manual/next/polarization")}
    <span class="stat-value">${p.index == null ? "–" : num(p.index, 2)}</span>${bar ? `<span class="nx-bar"><i style="width:${Math.max(0, Math.min(1, (p.index ?? 0) / PI_TOP)) * 100}%;background:${p.polarized ? NEXT_LEVELS[0][2] : COLORS.ctl}"></i><u style="left:${(PI_POLARIZED / PI_TOP) * 100}%"></u></span>` : ""}<span class="stat-note">${esc(note)}</span>${shares ? `<span class="stat-note nx-pi-shares">${esc(shares)}</span>` : ""}</div>`;
}
async function renderNextPanel(box, today) {
  const model = UI.data["training-model"] || "polarized";
  const d = await api("suggest?" + new URLSearchParams({ ...personParam(), today, model })).catch(() => null);
  if (!d || !box.isConnected) return;
  const sumOf = (o) => Object.values(o).reduce((a, b) => a + b, 0);
  const total = sumOf(d.done) + sumOf(d.planned);
  const rows = NEXT_LEVELS.map(([k, label, color, tip]) => {
    const dn = total ? d.done[k] / total : 0, pl = total ? d.planned[k] / total : 0, tg = d.target[k];
    const what = d.limits ? nextRange(k, d.limits, d.limits_by_sport) : tip;
    return `<div class="nx-row" data-tip="${esc(tt("{0} ({1}): {2} done{3} · the model asks {4} %", tt(label), tt(what), hm(d.done[k]), d.planned[k] ? tt(", {0} planned", hm(d.planned[k])) : "", num(tg * 100)))}">
      <span class="nx-label">${label}</span><span class="nx-bar"><i style="width:${dn * 100}%;background:${color}"></i><b style="width:${pl * 100}%;--c:${color}"></b><u style="left:${tg * 100}%"></u></span>
      <span class="nx-val">${num((dn + pl) * 100)}%<small> / ${num(tg * 100)}%</small></span></div>`;
  }).join("");
  const n = d.next, when = n.day === today ? tt("Today") : tt("Tomorrow");
  const what = n.kind === "rest" ? NEXT_KIND.rest : `${NEXT_KIND[n.kind]}${n.sport ? ` ${ttLow(groupLabel(n.sport))}` : ""}`;
  const zone = d.form == null ? null : FORM_ZONES.find(([lo, hi]) => d.form >= lo && d.form < hi);
  box.innerHTML = `<div class="wo-panel nx-panel"><div class="nx-head"><h3 class="tile-title wo-panel-title">${ICON_NEXT}<span>${tt("Next workout")}</span></h3><span class="spacer"></span>
    <div class="badges">${badgeHtml("cmodel", tt("Model"), d.models[d.model], { panel: `<div class="opt-panel">${pickList("cmodel", Object.entries(d.models), d.model)}</div>`, right: true })}</div></div>
    <div class="stat-strip cal-next">
    <div class="stat-item nx-zones"><span class="stat-label">${tt("Last 7 days + next 3 planned")}</span>${nxSource("Stöggl &amp; Sperlich (2015)", "#/manual/next/models")}${rows}</div>
    ${polarizationItem(d)}
    ${fatigueItem(d)}
    <div class="stat-item nx-form" data-tip="${esc(NEXT_FORM_TIP)}">${d.form == null ? "" : formBar(d)}<div class="nx-form-text"><span class="stat-label">${tt("Form")}</span>${nxSource(tt("Banister et al. (1975)"), "#/manual/fitness/zones")}<span class="stat-value">${d.form == null ? "–" : (d.form > 0 ? "+" : "") + num(d.form, 0)}</span><span class="stat-note">${esc(zone ? NEXT_FORM_NOTE[zone[2]] : "")}</span>${formAfter(d)}</div></div>
    <div class="stat-item nx-next"><span class="stat-label">${tt("Next training · {0}", ttLow(when))}</span><span class="stat-value">${n.sport && n.kind !== "rest" ? groupIcon(n.sport, 18) : ""}${esc(what)}${n.minutes ? ` <small>· ${num(n.minutes)} min</small>` : ""}</span>
      ${n.reasons.map((r) => `<span class="stat-note">${esc(r)}</span>`).join("")}${d.notes.map((r) => `<span class="stat-note nx-note">${esc(r)}</span>`).join("")}</div>
  </div></div>`;
  bindBadges(box);
  box.querySelectorAll('[data-pick="cmodel"]').forEach((b) => b.onclick = () => { saveUi("training-model", b.dataset.value); document.onclick?.(); renderNextPanel(box, today); });
}

// Summary of one month: activities and the watch's daily values (one person).
async function calMonthSummary(m) {
  const key = `${CURRENT} ${m}`;
  if (!CAL_MONTHS.has(key)) {
    const last = isoDay(new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)));
    CAL_MONTHS.set(key, api("calendar?" + new URLSearchParams({ from: `${m}-01`, to: last, ...calPeople() })));
  }
  const data = await CAL_MONTHS.get(key);
  const acts = data.activities, days = Object.values(data.days || {});
  const sum = (k) => acts.reduce((s, a) => s + (a[k] || 0), 0);
  const active = new Set(acts.map((a) => a.day)).size;
  const longest = acts.reduce((best, a) => ((a.distance_m || 0) > (best?.distance_m || 0) ? a : best), null);
  const of = (k) => days.map((d) => d[k]).filter((v) => v != null);
  const steps = of("steps"), floors = of("floors"), ascent = of("ascent_m"), stress = of("stress");
  const total = (xs) => xs.reduce((s, v) => s + v, 0);
  const items = [
    [tt("Activities"), num(acts.length), tt("{0} active days", num(active))],
    [tt("Distance"), km(sum("distance_m")), longest?.distance_m ? tt("longest {0}", km(longest.distance_m)) : ""],
    [tt("Time"), hours(sum("time_s")), acts.length ? tt("{0} on average", dur(sum("time_s") / acts.length)) : ""],
    [tt("Elevation gain"), meters(sum("ascent_m"))],
    [tt("Training load"), loadUnit(sum("load"))],
  ];
  if (steps.length) items.push([tt("Steps"), num(total(steps)), tt("{0} a day", num(total(steps) / steps.length, 0))]);
  if (floors.length) items.push([tt("Floors"), num(total(floors)), tt("{0} a day", num(total(floors) / floors.length, 0))]);
  else if (ascent.length) items.push([tt("Ascent, whole days"), meters(total(ascent)), tt("{0} a day", meters(total(ascent) / ascent.length))]);
  if (stress.length) items.push([tt("Stress"), num(total(stress) / stress.length, 0), tt("average of the days")]);
  const name = `<div class="stat-item cal-mstat"><span class="cal-mname">${MONTHS[+m.slice(5, 7) - 1]}</span><span class="stat-note">${m.slice(0, 4)}</span></div>`;
  return statStrip(items).replace('<div class="stat-strip ">', `<div class="stat-strip ">${name}`);
}

// Year: one small grid per month, each day coloured by its time; Go to picks the year.
async function renderCalendarYear(params) {
  const today = todayIso();
  const year = /^\d{4}$/.test(params.year || "") ? params.year : today.slice(0, 4);
  const data = await api("calendar?" + new URLSearchParams({ from: `${year}-01-01`, to: `${year}-12-31`, ...calPeople() }));
  const acts = data.activities;
  const days = new Set(acts.map((a) => a.day));
  const rsum = (k) => acts.reduce((s, a) => s + (a[k] || 0), 0);
  const strip = statStrip([
    [tt("Activities"), num(acts.length), tt("{0} active days", num(days.size))],
    [tt("Distance"), km(rsum("distance_m"))],
    [tt("Time"), hours(rsum("time_s"))],
    [tt("Elevation gain"), meters(rsum("ascent_m"))],
    [tt("Training load"), loadUnit(rsum("load"))],
  ]);
  const dayTime = {}, ofTwo = {}; // the day's time: all of it, and of each of two people
  for (const a of acts) {
    dayTime[a.day] = (dayTime[a.day] || 0) + (a.time_s || 0);
    if (PAIR) (ofTwo[a.day] ||= [0, 0])[PAIR.indexOf(a.person_id)] += a.time_s || 0;
  }
  const level = (s) => (!s ? 0 : s < 1800 ? 1 : s < 3600 ? 2 : s < 7200 ? 3 : 4);
  const two = PAIR ? `style="--one:${pairColor(PAIR[0])};--two:${pairColor(PAIR[1])}"` : "";
  const body = `<div class="cal-year" ${two}>${MONTHS.map((name, mi) => {
    const m = `${year}-${String(mi + 1).padStart(2, "0")}`;
    const lastDay = new Date(Date.UTC(+year, mi + 1, 0)).getUTCDate();
    const lead = (parseDay(m + "-01").getUTCDay() + 6) % 7;
    const macts = acts.filter((a) => a.day.startsWith(m));
    const ms = (k) => macts.reduce((s, a) => s + (a[k] || 0), 0);
    const to = `${m}-${String(lastDay).padStart(2, "0")}`;
    return `<a class="cal-mini" href="#/calendar?${new URLSearchParams({ date: to > today ? today : to })}">
      <div class="cal-mini-head"><b>${name}</b><span class="hint">${macts.length ? `${hours(ms("time_s"))} · ${km(ms("distance_m"))}` : "–"}</span></div>
      <div class="cal-mini-grid">${"<span></span>".repeat(lead)}${[...Array(lastDay)].map((_, i) => {
        const d = `${m}-${String(i + 1).padStart(2, "0")}`;
        const each = ofTwo[d]; // two people: the square cut across, a half each
        if (each) return `<span class="duo a${level(each[0])} b${level(each[1])} ${d === today ? "today" : ""}" title="${esc(`${d} · ${PAIR.map((id, k) => `${personLabel(id)} ${each[k] ? dur(each[k]) : "–"}`).join(" · ")}`)}"></span>`;
        return `<span class="lv${level(dayTime[d])} ${d === today ? "today" : ""}" title="${d}${dayTime[d] ? " · " + dur(dayTime[d]) : ""}"></span>`;
      }).join("")}</div></a>`;
  }).join("")}</div>
  <div class="cal-legend hint" ${two}>${tt("Time per day:")} ${["&lt; 30 min", "&lt; 1 h", "&lt; 2 h", "2 h +"].map((t, i) => `<span class="${PAIR ? `duo a${i + 1} b${i + 1}` : `lv${i + 1}`}"></span> ${t}`).join(" ")}</div>`;
  const showSummary = TAB.kpis ?? false;
  const sw = switchHtml("calview", [["month", `${ICON_CAL_MONTH}<span>${tt("Weeks")}</span>`], ["year", `${ICON_CAL_YEAR}<span>${tt("Year")}</span>`]], "year");
  view.innerHTML = `${pageHead(`${tt("Calendar")} <span class="hint">${year}</span>`, `${gotoBadge(year === today.slice(0, 4) ? today : `${year}-12-31`)}<button class="badge ${showSummary ? "on" : ""}" data-ckpis>${tt("Summary")}</button>`, sw)}
    <div data-csummary ${showSummary ? "" : "hidden"}>${strip}</div><div class="card cal-card">${body}</div>`;
  bindBadges(view.querySelector(".page-head"));
  bindGotoPanel(view, (d) => { location.hash = "#/calendar?" + new URLSearchParams({ view: "year", year: d.slice(0, 4) }); });
  view.querySelectorAll("[data-switch=calview]").forEach((b) => b.onclick = () => {
    location.hash = "#/calendar?" + new URLSearchParams(b.dataset.value === "year" ? { view: "year", year } : { date: year === today.slice(0, 4) ? today : `${year}-12-31` });
  });
  view.querySelector("[data-ckpis]").onclick = (e) => {
    const on = !e.currentTarget.classList.contains("on");
    TAB.kpis = on;
    e.currentTarget.classList.toggle("on", on);
    view.querySelector("[data-csummary]").hidden = !on;
  };
}

// ---- Fitness ----------------------------------------------------------------------------

// Charts of the Fitness page, each shown or hidden in the header's Charts badge.
const ICON_FITNESS = svg(`<path d="M3 20h18"/><path d="M4 16l5-5 4 3 7-7"/><path d="M15 7h5v5"/>`);
const ICON_FORM = svg(`<path d="M4 18a8 8 0 1 1 16 0"/><path d="M12 18l4-5"/><circle cx="12" cy="18" r="1"/>`);
const ICON_VO2 = svg(`<path d="M12 4v7"/><path d="M12 11c-1.5 0-2.5 1-4 1.5S4 14 4 17.5 6 21 8 21s4-1.5 4-5"/><path d="M12 11c1.5 0 2.5 1 4 1.5s4 1.5 4 5-2 3.5-4 3.5-4-1.5-4-5"/>`);
const ICON_FTP = svg(`<path d="M13.5 2.5 5 13.5h6l-1 8 8.5-11h-6Z"/>`);
const ICON_LT = svg(`<path d="M12 3s-6 6.5-6 11a6 6 0 0 0 12 0c0-4.5-6-11-6-11Z"/>`);
const ICON_RACE = svg(`<path d="M5 21V4"/><path d="M5 4h12l-2.5 4 2.5 4H5"/>`);
const ICON_DURABILITY = svg(`<path d="M12 20s-7.5-4.6-7.5-10.2A4.2 4.2 0 0 1 12 7.3a4.2 4.2 0 0 1 7.5 2.5C19.5 15.4 12 20 12 20Z"/><path d="M8 11.5h2l1.2-2 1.6 4 1.2-2H16"/>`);
const ICON_MONOTONY = svg(`<path d="M3 5h18"/><path d="M6 20v-9M10 20v-9M14 20v-9M18 20v-9"/>`);
const ICON_AGE = svg(`<circle cx="12" cy="5.5" r="2.5"/><path d="M7 21l2-7-2-3 3-2h4l3 2-2 3 2 7M12 14v7"/>`);
const ICON_HRR = svg(`<path d="M12 20s-7.5-4.6-7.5-10.2A4.2 4.2 0 0 1 12 7.3a4.2 4.2 0 0 1 7.5 2.5C19.5 15.4 12 20 12 20Z"/><path d="M12 9.5v5.5M9.6 12.6 12 15l2.4-2.4"/>`);
const FITNESS_SECTIONS = [["fitness", tt("Fitness"), ICON_FITNESS], ["form", tt("Form"), ICON_FORM], ["monotony", tt("Monotony and strain"), ICON_MONOTONY], ["durability", tt("Durability"), ICON_DURABILITY], ["hrr", tt("Heart rate recovery"), ICON_HRR], ["vo2max", "VO2 max", ICON_VO2],
  ["ftp", "FTP", ICON_FTP], ["lactate", tt("Lactate threshold"), ICON_LT], ["race", tt("Race predictions"), ICON_RACE], ["fitness_age", tt("Fitness age"), ICON_AGE]];
const BOTTOM_CHARTS = ["race", "fitness_age"]; // their own group, under the others
// VO2 max lines (pastel, docs/CHARTS.md): running and cycling, each the watch's own estimate
const VO2_COLORS = { run: "#e0a36f", ride: "#6fb3a4" };
// Pastel zone colours (docs/CHARTS.md): the form line, its bands and the summary use them.
const FORM_ZONES = [
  [25, Infinity, "Detraining", "#9aa3b5"],
  [5, 25, "Fresh", "#5fb0e6"],
  [-10, 5, "Neutral", "#a9adb5"],
  [-30, -10, "Productive", "#4fb67c"],
  [-Infinity, -30, "Overreaching", "#e8716f"],
];
// Ramp rate (fitness change in 7 days): above 8 builds too fast, below 0 fitness is lost.
const RAMP_ZONES = [
  [8, Infinity, tt("Too fast"), "#e8716f"],
  [0, 8, tt("Building"), "#4fb67c"],
  [-Infinity, 0, tt("Losing fitness"), "#9aa3b5"],
];
// Pastel series colours (docs/CHARTS.md); the form and ramp lines take their zone colour.
const COLORS = { ctl: "#6f8fbf", atl: "#e08aa3", neutral: "#7c8494" }; // muted steel blue, dusty pink
const zonesOf = (zones) => zones.map(([lo, hi, label, color]) => ({ lo, hi, label, color }));
let FITNESS_CHARTS = null; // chart group of the page (destroyed on the next render)
let FITNESS_REBUILD = null; // Cycling FTP › Unit draws its chart again (key)
let FITNESS_RACE = null; // the race predictions: a group of its own, so a distance rebuilds only it

// Charts shown: every chart on by default; the ones switched off are kept per person on the
// server (`ui_settings` key `fitness-charts`: { key: false }), a chart added later is on.
const fitnessChartOn = (k) => (UI.data["fitness-charts"] || {})[k] !== false;
// the charts there is something for (the others are not offered)
function fitnessPresent(s, aged) {
  const has = (...ks) => ks.some((k) => s.some((d) => d[k] != null));
  const there = { monotony: has("monotony"), durability: has("drift_run", "drift_ride"), hrr: has("hrr_run", "hrr_ride"), vo2max: has("vo2_run", "vo2_ride"), ftp: has("ftp_w"),
    lactate: has("lt_speed"), race: has(...RACES.map(([k]) => `race_${k}`)), fitness_age: aged };
  return FITNESS_SECTIONS.filter(([k]) => there[k] ?? true);
}

// Fitness › Options, saved per person on the server (like the Map options).
const FITNESS_OPTIONS = { activities: "on", fill: "fill", fatigue: "on", zones: "on" };
const fitnessOptions = () => ({ ...FITNESS_OPTIONS, ...(UI.data["fitness-options"] || {}) });

async function renderFitness(params) {
  // Opens on the last 6 months (fixed, for everyone); All time is `last=all`.
  if (!timeActive(params)) params = { ...params, last: "6m" };
  const opt = fitnessOptions();
  const { types, workouts, ...time } = filterQuery(params); // Fitness: the time filter only
  const data = await api("fitness?" + new URLSearchParams({ person: CURRENT, ...time }));
  const s = data.series;
  const aged = s.some((d) => d.fitness_age != null); // its button only when there is something
  const present = fitnessPresent(s, aged);
  const chartsValue = () => tt("{0} of {1}", num(present.filter(([k]) => fitnessChartOn(k)).length), num(present.length));
  const chartsPanel = `<div class="opt-panel"><div class="checks checks-col">${present.map(([k, l, icon]) =>
    `<label class="check"><input type="checkbox" data-fchart="${k}" ${fitnessChartOn(k) ? "checked" : ""}> <span class="check-icon">${icon}</span> ${esc(l)}</label>`).join("")}</div></div>`;
  // Analysis: the texts under the charts, on every time the page is entered (off until it is left)
  const analysis = TAB.analysis ?? true;
  const optionsPanel = `<div class="opt-panel">
      ${row(tt("Activities"), pickList("f-activities", [["on", tt("Shown")], ["off", tt("Hidden")]], opt.activities))}
      ${row(tt("Fitness"), pickList("f-fill", [["fill", tt("Filled")], ["line", tt("Line")]], opt.fill))}
      ${row(tt("Fatigue"), pickList("f-fatigue", [["on", tt("Shown")], ["off", tt("Hidden")]], opt.fatigue))}
      ${row(tt("Form zones"), pickList("f-zones", [["on", tt("Shown")], ["off", tt("Hidden")]], opt.zones))}</div>`;
  const head = pageHead(`${tt("Fitness")}${thresholdWarning(data.warnings)}`, `${timeBadge(params)}${present.length ? badgeHtml("fcharts", tt("Charts"), chartsValue(), { panel: chartsPanel }) : ""}${badgeHtml("f-options", tt("Options"), "", { panel: optionsPanel })}<button class="badge ${analysis ? "on" : ""}" data-fanalysis>${tt("Analysis")}</button>`);
  if (!s.length) {
    view.innerHTML = `${head}<div class="card">${hint(data.pending
      ? tt("Training load is being computed for {0} activities — refresh in a moment.", num(data.pending))
      : data.first ? tt("No training data in this period.")
      : tt("No activity has a training load yet: it needs heart rate, or power and FTP. <a href=\"#/manual/fitness\">How load is computed</a>"))}</div>`;
    bindFitnessHead(params);
    return;
  }
  view.innerHTML = `${head}
    <div class="charts${analysis ? "" : " no-analysis"}" data-fcharts></div><div class="charts" data-frace></div>
    ${data.pending ? `<div class="card">${state(tt("Computing training load for {0} activities…", num(data.pending)), "warn")}</div>` : ""}`;
  // Charts (docs/CHARTS.md): one group over the days, each section toggled in the header.
  // Activities of the period for the icon strip under the x axis.
  const days = withGaps(s), sent = new Set(s.map((d) => d.date));
  const acts = (await api("calendar?" + new URLSearchParams({ from: s[0].date, to: s[s.length - 1].date, ...personParam() })).catch(() => null))?.activities || [];
  const marks = acts.filter((a) => sent.has(a.day)).map((a) => ({
    x: Date.parse(a.day + "T00:00:00Z") / 1000, icon: typeIcon(a.activity_type, 16), href: `#/activity/${a.id}`, act: a,
  })).sort((p, q) => p.x - q.x);
  const health = typeof heBriefMarks === "function" ? await heBriefMarks(s[0].date, s[s.length - 1].date) : [];
  const built = () => fitnessSeries(days, { marks, health, opt, age: data.age, acts, first: data.first });
  const rest = () => built().filter((x) => !BOTTOM_CHARTS.includes(x.key));
  const bottomOf = () => built().filter((x) => BOTTOM_CHARTS.includes(x.key));
  const all = rest();
  const order = UI.data["fitness-chart-order"] || [];
  // the saved order; a chart added later (not in it) goes right after the one it follows here
  // (several new ones in a row keep their order)
  const rank = {};
  all.forEach((x, i) => { const at = order.indexOf(x.key); rank[x.key] = at >= 0 ? at : i ? rank[all[i - 1].key] + 0.01 : -0.5; });
  all.sort((p, q) => rank[p.key] - rank[q.key]);
  FITNESS_CHARTS?.destroy();
  FITNESS_RACE?.destroy();
  const shared = {}, xs = days.map((d) => Date.parse(d.date + "T00:00:00Z") / 1000);
  const realign = () => { FITNESS_CHARTS?.realign(); FITNESS_RACE?.realign(); }; // one y axis and pill column
  FITNESS_CHARTS = chartGroup(view.querySelector("[data-fcharts]"), {
    x: { date: xs }, kind: "date", series: all, shared,
    hidden: all.map((x) => x.key).filter((k) => !fitnessChartOn(k)),
    onOrder: (keys) => {
      const full = [...keys, ...all.map((x) => x.key).filter((k) => !keys.includes(k))];
      all.sort((p, q) => full.indexOf(p.key) - full.indexOf(q.key));
      saveUi("fitness-chart-order", full);
    },
  });
  const bottom = bottomOf();
  FITNESS_RACE = bottom.length ? chartGroup(view.querySelector("[data-frace]"), {
    x: { date: xs }, kind: "date", series: bottom, shared, hidden: BOTTOM_CHARTS.filter((k) => !fitnessChartOn(k)), onState: realign,
  }) : null;
  realign();
  bindFitnessHead(params, (key, on) => (BOTTOM_CHARTS.includes(key) ? FITNESS_RACE : FITNESS_CHARTS)?.show(key, on));
  // the distance of the race predictions: buttons in the chart's header; they stay where they are
  // when the chart is built again, so the click is caught on its box
  view.querySelector("[data-frace]").onclick = (e) => {
    const b = e.target.closest("[data-race]");
    if (!b || !FITNESS_RACE) return;
    TAB.fRace = b.dataset.race;
    const next = bottomOf().find((x) => x.key === "race"); // only this chart: the page stays put
    if (next) FITNESS_RACE.replace(next);
  };
  const rebuild = () => FITNESS_CHARTS.setSeries(rest());
  // Cycling FTP › Unit: W/kg or W, kept while on the tab (W/kg again on the next visit). The card
  // head is drawn again with the chart, so the clicks are caught on the page (once per page)
  FITNESS_REBUILD = (key) => { const next = rest().find((x) => x.key === key); if (next) FITNESS_CHARTS.replace(next); };
  if (!view.dataset.ftpUnit) {
    view.dataset.ftpUnit = "1";
    view.addEventListener("click", (e) => {
      const panel = view.querySelector('[data-panel="ftp-unit"]'), b = e.target.closest('[data-badge="ftp-unit"]');
      const p = e.target.closest('[data-pick="ftp-unit"]');
      if (!panel) return;
      const show = (on) => { panel.hidden = !on; view.querySelector('[data-badge="ftp-unit"]')?.classList.toggle("open", on); };
      if (b) { e.stopPropagation(); show(panel.hidden); }
      else if (p) {
        e.stopPropagation();
        if (p.disabled) return;
        TAB.ftpUnit = p.dataset.value;
        show(false);
        FITNESS_REBUILD?.("ftp");
      } else if (!panel.hidden && !e.target.closest('[data-panel="ftp-unit"]')) show(false);
    }, true);
  }
  // Options: pick, save, apply (the panel stays open).
  const setOpt = (key, v) => { opt[key] = v; saveUi("fitness-options", { ...opt }); };
  const pick = (name, apply) => view.querySelectorAll(`[data-pick="${name}"]`).forEach((b) => b.onclick = () => {
    view.querySelectorAll(`[data-pick="${name}"]`).forEach((x) => { x.classList.toggle("on", x === b); x.setAttribute("aria-checked", x === b); });
    apply(b.dataset.value);
  });
  pick("f-activities", (v) => { setOpt("activities", v); FITNESS_CHARTS.showMarks(v === "on"); });
  const redraw = (key) => (v) => { setOpt(key, v); rebuild(); };
  pick("f-fill", redraw("fill"));
  pick("f-fatigue", redraw("fatigue"));
  pick("f-zones", redraw("zones"));
}

const FATIGUE_AVG_DAYS = 7; // Max fatigue: the highest average over this many days

// Years that are not side by side: an empty day between them (`gap`) breaks the lines, so
// nothing is drawn over the years not chosen.
function withGaps(s) {
  return s.flatMap((d, i) => {
    const prev = i ? dayMs(s[i - 1].date) : null;
    return prev != null && dayMs(d.date) - prev > 86400000 ? [{ date: isoDay(new Date(prev + 86400000)), gap: true }, d] : [d];
  });
}

// The two charts: fitness with fatigue, and form (the usual axis: fresher higher; the line
// takes the colour of its zone, the zones are bands behind it). Ramp rate is only a number in
// the summary: it is the slope of the fitness line.
// The pills on the right: the value at the end of the period, at its height (label = series).
//   acts: the period's activities and first: the first day of the history, for the summaries
function fitnessSeries(s, { marks = [], health = [], opt = FITNESS_OPTIONS, age = null, acts = [], first = null } = {}) {
  const ill = health.filter((m) => m.type === "illness"); // illnesses and injuries, for the texts
  const vals = (k) => s.map((d) => d[k] ?? null);
  const last = s.length - 1;
  const signed = (v, d = 0) => { const r = Number(v.toFixed(d)) || 0; return `${r > 0 ? "+" : ""}${num(r, d)}`; };
  const extreme = (v, max) => v.reduce((b, x, i) => (x != null && (b < 0 || (max ? x > v[b] : x < v[b])) ? i : b), -1);
  const ctl = vals("ctl"), atl = vals("atl"), tsb = vals("tsb");
  const zc = (zones, v) => zones.find(([lo, hi]) => v >= lo && v < hi)?.[3] || COLORS.neutral;
  const tag = (label, values, i, color, d = 0, sign = true, tip = "") =>
    // the latest value marks nothing on hover: its point is the end of the line, next to the pill
    ({ label, value: values[i], i, values, color, text: sign ? signed(values[i], d) : num(values[i], d), tip, mark: i !== last });
  const fresh = extreme(tsb, true), tired = extreme(tsb, false);
  // the highest fitness of the period, and the highest fatigue as its best 7-day average (a
  // single day's peak says little): hovering its pill draws those days of the fatigue line thick
  const topFit = extreme(ctl, true);
  const atl7 = atl.map((_, i) => {
    if (i < FATIGUE_AVG_DAYS - 1) return null;
    const w = atl.slice(i - FATIGUE_AVG_DAYS + 1, i + 1);
    return w.some((v) => v == null) ? null : w.reduce((a, v) => a + v, 0) / FATIGUE_AVG_DAYS;
  });
  const topTired = extreme(atl7, true);
  const breaks = s.some((d) => d.gap); // the lines stop at a gap between years
  const out = [
    { key: "fitness", label: tt("Fitness"), title: opt.fatigue === "off" ? tt("Fitness") : tt("Fitness and fatigue"), yTitle: tt("Training load per day"), unit: "", dec: 0, height: 396,
      color: COLORS.ctl, iconHtml: ICON_FITNESS, values: ctl, lines: opt.fatigue === "off" ? [] : [{ label: tt("Fatigue"), color: COLORS.atl, values: atl }],
      fill: opt.fill === "fill", marks, health, marksHidden: opt.activities === "off", marksTip, onMarks: marksPopup, markSpan: 86400,
      tip: tt("Fitness: 42-day average of the daily training load. Fatigue: the same over 7 days."),
      source: { text: tt("Based on Banister et al. (1975)"), href: "#/manual/fitness/model" },
      summary: {
        text: (i0, i1) => fitnessSummary(s.slice(i0, i1 + 1), acts, first, todayIso(), { fatigue: opt.fatigue !== "off", ill }) },
      tags: [tag(tt("Fitness"), ctl, last, COLORS.ctl, 0, false), ...(opt.fatigue === "off" ? [] : [tag(tt("Fatigue"), atl, last, COLORS.atl, 0, false)]),
        ...(topFit >= 0 ? [tag(tt("Max fitness"), ctl, topFit, COLORS.ctl, 0, false, tt("Highest fitness in this period: {0}", s[topFit].date))] : []),
        ...(opt.fatigue !== "off" && topTired >= 0 ? [{ ...tag(tt("Max fatigue"), atl7, topTired, COLORS.atl, 0, false,
          tt("Highest fatigue in this period as a {0}-day average: {1} – {2}", FATIGUE_AVG_DAYS, s[topTired - FATIGUE_AVG_DAYS + 1].date, s[topTired].date)),
          mark: true, values: atl, range: [topTired - FATIGUE_AVG_DAYS + 1, topTired] }] : [])] },
    { key: "form", label: tt("Form"), title: tt("Form"), yTitle: tt("Form"), unit: "", dec: 0, height: 259, color: COLORS.neutral, iconHtml: ICON_FORM,
      values: tsb, zones: zonesOf(FORM_ZONES), bands: opt.zones !== "off", yMin: -40, yMax: 30, ySplits: [-40, -30, -10, 5, 25],
      tip: tt("Yesterday's fitness minus fatigue: higher = fresher, lower = more tired. Training builds fitness in the optimal zone below the grey zone."),
      source: { text: tt("Based on Banister et al. (1975)"), href: "#/manual/fitness/zones" },
      summary: {
        text: (i0, i1) => formSummary(s.slice(i0, i1 + 1), acts, first, todayIso(), { bands: opt.zones !== "off", ill }) },
      tags: [tag(tt("Form"), tsb, last, zc(FORM_ZONES, tsb[last])), tag(tt("Freshest"), tsb, fresh, zc(FORM_ZONES, tsb[fresh])), tag(tt("Most tired"), tsb, tired, zc(FORM_ZONES, tsb[tired]))] },
    ...monotonySeries(s, tag, { acts, first, ill }),
    ...durabilitySeries(s, tag, opt, { acts, first }),
    ...hrrSeries(s, tag, opt),
    ...vo2Series(s, tag),
    ...thresholdSeries(s, tag),
    ...ageSeries(s, tag, age),
  ].map((x) => ({ ...x, breaks }));
  return out;
}

// What the optional Garmin Connect sign-in keeps (Settings › Data sources): cycling FTP, the
// lactate threshold (pace, with the heart rate on the right axis) and Garmin's race predictions
// (a distance chosen in the header, faster is higher, with its trend); each stands until the
// next value. Only what there is.
const THRESHOLD_COLORS = { ftp: "#7c5cd6", lactate: "#86aef5", race: "#5b9bd5" };
const RACES = [["5k", "5 km"], ["10k", "10 km"], ["half", tt("Half marathon")], ["marathon", tt("Marathon")]];
const secText = (v) => (v == null ? "–" : v >= 3600 ? `${Math.floor(v / 3600)}:${String(Math.floor((v % 3600) / 60)).padStart(2, "0")}:${String(Math.round(v % 60)).padStart(2, "0")}` : `${Math.floor(v / 60)}:${String(Math.round(v % 60)).padStart(2, "0")}`);
const paceOf = (mps) => (mps ? 1000 / mps : null); // s per km

function thresholdSeries(s, tag) {
  const last = s.length - 1, out = [];
  const has = (k) => s.some((d) => d[k] != null);
  const top = (v, max) => v.reduce((b, x, i) => (x != null && (b < 0 || (max ? x > v[b] : x < v[b])) ? i : b), -1);
  // an ordinary value's change over the period, in the colour of better / worse
  const change = (v, better) => {
    const a = v.find((x) => x != null), b = v[v.findLastIndex((x) => x != null)];
    return a == null || a === b ? null : [b - a, (b - a) * better > 0];
  };
  if (has("ftp_w")) {
    // Unit: W/kg on every visit (FTP ÷ the weight of the day), W when picked or without a weight
    const weighed = s.some((d) => d.ftp_w != null && d.weight), perKg = weighed && TAB.ftpUnit !== "w";
    const u = perKg ? " W/kg" : " W", dec = perKg ? 2 : 0;
    const v = s.map((d) => (d.ftp_w == null ? null : perKg ? (d.weight ? d.ftp_w / d.weight : null) : d.ftp_w)), c = change(v, 1), hi = top(v, true);
    const unitT = (t, i) => ({ ...t, text: `${num(v[i], dec)}${u}` });
    const units = [["wkg", "W/kg"], ["w", "W"]];
    const panel = `<div class="opt-panel">${pickList("ftp-unit", units, perKg ? "wkg" : "w", (k) => (k === "wkg" && !weighed ? `<small class="pick-hint">${tt("Needs your weight (Wellbeing or Settings)")}</small>` : ""))}</div>`;
    const head = `<div class="badges">${badgeHtml("ftp-unit", tt("Unit"), perKg ? "W/kg" : "W", { panel, right: true })}</div>`;
    out.push({ key: "ftp", statsStacked: true, label: "FTP", title: tt("Cycling FTP"), yTitle: "FTP", unit: u, dec, height: 259, color: THRESHOLD_COLORS.ftp, iconHtml: ICON_FTP, values: v, fill: false,
      headHtml: weighed ? head : head.replace('data-value="wkg"', 'data-value="wkg" disabled'),
      tip: tt("Functional threshold power for cycling (Garmin Connect): what you can hold for about an hour. It stands until the next value. W/kg: FTP ÷ your weight on that day."),
      tags: [unitT(tag("FTP", v, last, THRESHOLD_COLORS.ftp, dec, false), last),
        ...(hi >= 0 && hi !== last ? [unitT(tag(tt("Max FTP"), v, hi, THRESHOLD_COLORS.ftp, dec, false, tt("Highest in this period: {0}", s[hi].date)), hi)] : [])],
      stats: c ? [[tt("Change"), `${c[0] > 0 ? "+" : ""}${num(c[0], dec)}${u}`, null, tt("How far the FTP moved over the period")]] : [] });
  }
  if (has("lt_speed")) {
    const pace = s.map((d) => paceOf(d.lt_speed)), hr = s.map((d) => d.lt_hr ?? null), c = change(pace, -1), fast = top(pace, false);
    out.push({ key: "lactate", statsStacked: true, label: tt("Lactate threshold"), title: tt("Lactate threshold"), yTitle: tt("Pace (min/km)"), unit: " /km", dec: 0, height: 259, color: THRESHOLD_COLORS.lactate, iconHtml: ICON_LT,
      values: pace, invert: true, fmt: secText, fill: false,
      lines: hr.some((x) => x != null) ? [{ label: tt("LT HR"), color: "#e5737a", values: hr, axis: "right", axisTitle: "", fmt: (x) => num(x) }] : [],
      tip: tt("Your lactate threshold from Garmin Connect: the running pace (faster is higher) and, on the right axis, the heart rate you have at that pace (the lactate threshold heart rate, not your maximum). It stands until the next value."),
      tags: [{ ...tag(tt("Pace"), pace, last, THRESHOLD_COLORS.lactate, 0, false), text: `${secText(pace[last])} /km` },
        ...(fast >= 0 && fast !== last ? [{ ...tag(tt("Fastest"), pace, fast, THRESHOLD_COLORS.lactate, 0, false, tt("Fastest in this period: {0}", s[fast].date)), text: `${secText(pace[fast])} /km` }] : []),
        ...(hr[last] != null ? [tag(tt("LT HR"), hr, last, "#e5737a", 0, false, tt("Lactate threshold heart rate: the heart rate at your threshold pace (not the maximum)"))] : [])],
      stats: c ? [[tt("Change"), `${c[0] > 0 ? "+" : "−"}${secText(Math.abs(c[0]))} /km`, null, tt("How far the pace moved over the period (negative: faster)")]] : [] });
  }
  const key = `race_${(TAB.fRace && RACES.some(([k]) => k === TAB.fRace) ? TAB.fRace : RACES.find(([k]) => has(`race_${k}`))?.[0]) || "5k"}`;
  if (RACES.some(([k]) => has(`race_${k}`))) {
    const which = key.slice(5), label = RACES.find(([k]) => k === which)[1];
    const v = s.map((d) => d[key] ?? null), xs = s.map((d) => Date.parse(d.date + "T00:00:00Z") / 1000);
    const trend = v.filter((x) => x != null).length > 2 ? wbTrend(xs, v).values : null, c = change(v, -1), fast = top(v, false);
    const head = `<div class="badges">${RACES.filter(([k]) => has(`race_${k}`)).map(([k, l]) => `<button class="badge${k === which ? " on" : ""}" data-race="${k}">${l}</button>`).join("")}</div>`;
    out.push({ key: "race", statsStacked: true, label: tt("Race predictions"), title: tt("Race prediction, {0}", tt(label)), yTitle: tt("Predicted time"), unit: "", dec: 0, height: 296, color: THRESHOLD_COLORS.race, iconHtml: ICON_RACE,
      values: v, invert: true, fmt: secText, fill: false, headHtml: head,
      lines: trend ? [{ label: tt("Trend"), color: "#e8833a", values: trend, dash: [3, 4] }] : [],
      tip: tt("The time Garmin predicts for a race of {0}, from your recent training. Faster is higher: a line going up is progress. The dashed line is its trend.", tt(label)),
      tags: [{ ...tag(tt("Predicted"), v, last, THRESHOLD_COLORS.race, 0, false), text: secText(v[last]) },
        ...(fast >= 0 && fast !== last ? [{ ...tag(tt("Best"), v, fast, THRESHOLD_COLORS.race, 0, false, tt("Fastest prediction in this period: {0}", s[fast].date)), text: secText(v[fast]) }] : [])],
      stats: c ? [[tt("Progress"), `${c[0] < 0 ? "−" : "+"}${secText(Math.abs(c[0]))}`, null, tt("How far the predicted time moved over the period (negative: faster)")]] : [] });
  }
  return out;
}

// Monotony and strain (Manual › Fitness › Monotony and strain): over the last 7 days, monotony
// = the mean daily load ÷ its spread (the line, in the colour of its zone; the zones as bands),
// strain = the 7 days' load × monotony (a grey line on the right axis).
const MONOTONY_ZONES = [
  [2, Infinity, tt("Monotonous"), "#e8716f"],
  [1.5, 2, tt("Uniform"), "#e5b85c"],
  [-Infinity, 1.5, tt("Varied"), "#4fb67c"],
];
const STRAIN_COLOR = "#9aa3b5";
// ill: the illnesses and injuries from Health (Foster's outcome), as a strip under the chart
function monotonySeries(s, tag, { acts = [], first = null, ill = [] } = {}) {
  if (!s.some((d) => d.monotony != null)) return [];
  const m = s.map((d) => d.monotony ?? null), st = s.map((d) => d.strain ?? null);
  const lastM = m.findLastIndex((x) => x != null), lastS = st.findLastIndex((x) => x != null);
  const top = st.reduce((b, x, i) => (x != null && (b < 0 || x > st[b]) ? i : b), -1);
  const zc = (x) => MONOTONY_ZONES.find(([lo, hi]) => x >= lo && x < hi)?.[3] || COLORS.neutral;
  const right = (t) => ({ ...t, axis: "right", mark: false });
  return [{ key: "monotony", label: tt("Monotony"), title: tt("Monotony and strain"), yTitle: tt("Monotony"), unit: "", dec: 1, height: 259,
    color: COLORS.neutral, iconHtml: ICON_MONOTONY, values: m, zones: zonesOf(MONOTONY_ZONES), yMin: 0, yMax: 2.5,
    lines: [{ label: tt("Strain"), color: STRAIN_COLOR, values: st, axis: "right", axisTitle: "", fmt: (x) => num(x) }],
    tip: tt("Monotony: how alike your days were in the last 7 (average daily load ÷ its spread; rest days count as 0). Strain: the 7-day load × monotony. Both high = hard training without easy days."),
    source: { text: tt("Based on Foster (1998)"), href: "#/manual/fitness/monotony" },
    health: ill,
    summary: { text: (i0, i1) => monotonySummary(s.slice(i0, i1 + 1), acts, first, todayIso(), s.slice(Math.max(0, i0 - 6), i0), ill) },
    tags: [...(lastM >= 0 ? [tag(tt("Monotony"), m, lastM, zc(m[lastM]), 1, false)] : []),
      ...(lastS >= 0 ? [right(tag(tt("Strain"), st, lastS, STRAIN_COLOR, 0, false))] : []),
      ...(top >= 0 && top !== lastS ? [right(tag(tt("Max strain"), st, top, STRAIN_COLOR, 0, false, tt("Highest in this period: {0}", s[top].date)))] : [])] }];
}

// Durability (Manual › Fitness › Durability): the heart rate drift of each Easy and Long session
// as a dot (its sport icon under the axis opens it) and the median of the last 5 sessions as
// the line, runs and rides apart (speed and power give different scales); the zones are bands
// behind. One sport: its line in the colour of its zone; two: each in its sport's colour.
// Lower = more durable.
const DRIFT_ZONES = [
  [10, Infinity, tt("Much"), "#e8716f"],
  [5, 10, tt("Tiring or hot"), "#e5b85c"],
  [-Infinity, 5, tt("Steady"), "#4fb67c"],
];
const DRIFT_DOT = "#7c8494";
function durabilitySeries(s, tag, opt, { acts = [], first = null } = {}) {
  const sports = [["run", tt("Running")], ["ride", tt("Cycling")]]
    .map(([g, label]) => ({ g, label, dots: s.map((d) => d[`drift_${g}`] ?? null), med: s.map((d) => d[`drift_${g}_median`] ?? null) }))
    .filter((x) => x.dots.some((v) => v != null));
  if (!sports.length) return [];
  const two = sports.length > 1;
  sports.forEach((x) => { x.color = two ? VO2_COLORS[x.g] : COLORS.neutral; x.dot = two ? VO2_COLORS[x.g] : DRIFT_DOT; });
  const [main, ...rest] = sports;
  const pct = (t, values, i) => ({ ...t, text: `${num(values[i], 1)} %` });
  const zc = (x) => DRIFT_ZONES.find(([lo, hi]) => x >= lo && x < hi)?.[3] || DRIFT_DOT;
  // the icons open the same list as under Fitness and fatigue (the activity of the period, else
  // what the series knows of it)
  const byId = new Map(acts.map((a) => [a.id, a]));
  const marks = s.flatMap((d) => sports.flatMap((x) => {
    const id = d[`drift_${x.g}_id`];
    if (!id) return [];
    const act = byId.get(id) || { id, day: d.date, activity_type: d[`drift_${x.g}_type`], name: null, time_s: null, distance_m: null, load: null };
    return [{ x: Date.parse(d.date + "T00:00:00Z") / 1000, icon: typeIcon(act.activity_type, 16), href: `#/activity/${id}`, act }];
  }));
  return [{ key: "durability", label: main.label, title: tt("Durability"), yTitle: tt("Heart rate drift"), unit: " %", dec: 1, height: 259,
    color: main.color, iconHtml: ICON_DURABILITY, values: main.med, zones: zonesOf(DRIFT_ZONES), zoneLine: !two, yMin: 0, yMax: 12,
    lines: [...rest.map((x) => ({ label: x.label, color: x.color, values: x.med })),
      ...sports.map((x) => ({ label: tt("{0} session", tt(x.label)), color: x.dot, values: x.dots, dots: true }))], hold: true,
    marks, marksHidden: opt.activities === "off", marksTip, onMarks: marksPopup, markSpan: 86400,
    tip: tt("Heart rate drift of each Easy and Long session of 45 min or more: how much less speed (runs) or power (rides) each heartbeat gave in the second half. The lines are the median of the last 5 sessions per sport: one odd session does not move them. Lower = more durable."),
    source: { text: tt("Based on Maunder et al. (2021)"), href: "#/manual/fitness/durability" },
    summary: { text: (i0, i1) => durabilitySummary(s.slice(i0, i1 + 1), acts, first, todayIso()) },
    tags: sports.flatMap((x) => {
      const i = x.med.findLastIndex((v) => v != null);
      return i >= 0 ? [pct(tag(x.label, x.med, i, two ? x.color : zc(x.med[i]), 1, false, tt("Median of the last 5 {0}: {1}", x.g === "run" ? tt("runs") : tt("rides"), s[i].date)), x.med, i)] : [];
    }) }];
}

// Garmin's fitness age (the optional sign-in), with the age Garmin says is within reach; lower is
// younger. Only when there is something.
const AGE_COLOR = "#5aa9a0";
function ageSeries(s, tag, age) {
  if (!s.some((d) => d.fitness_age != null)) return [];
  const v = s.map((d) => d.fitness_age ?? null), goal = s.map((d) => d.fitness_age_goal ?? null), last = s.length - 1;
  const best = v.reduce((b, x, i) => (x != null && (b < 0 || x < v[b]) ? i : b), -1);
  const first = v.find((x) => x != null), now = v[v.findLastIndex((x) => x != null)];
  return [{ key: "fitness_age", label: tt("Fitness age"), title: tt("Fitness age"), yTitle: tt("Years"), unit: "", dec: 1, height: 259, color: AGE_COLOR, iconHtml: ICON_AGE,
    values: v, fill: false, lines: goal.some((x) => x != null) ? [{ label: tt("Achievable"), color: "#e8833a", values: goal, dash: [3, 4] }] : [],
    tip: tt("Garmin's estimate of the age your body performs like (Garmin Connect), from vigorous activity, resting heart rate and body fat or BMI. Lower is younger. The dashed line: what Garmin says is within reach."),
    tags: [tag(tt("Fitness age"), v, last, AGE_COLOR, 1, false),
      ...(goal[last] != null ? [tag(tt("Achievable"), goal, last, "#e8833a", 1, false)] : []),
      ...(best >= 0 && best !== last ? [tag(tt("Youngest"), v, best, AGE_COLOR, 1, false, tt("Lowest in this period: {0}", s[best].date))] : [])],
    stats: [...(age != null ? [[tt("Your age"), num(age), null, tt("Your age in Garmin Connect")]] : []),
      ...(first != null && first !== now ? [[tt("Change"), `${now > first ? "+" : "−"}${num(Math.abs(now - first), 1)}`, null, tt("How far the fitness age moved over the period")]] : [])],
    statsStacked: true }];
}

// Heart rate recovery (Manual › Fitness › Heart rate recovery): the drop in the 60 s after the
// work bouts of each Intervals run and ride, running and cycling apart (as VO2 max): each session
// a dot (its sport icon under the axis opens it), the median of the last 5 (from 3) the line.
function hrrSeries(s, tag, opt) {
  const sports = [["run", tt("Running")], ["ride", tt("Cycling")]]
    .map(([g, label]) => ({ g, label, dots: s.map((d) => d[`hrr_${g}`] ?? null), med: s.map((d) => d[`hrr_${g}_median`] ?? null), color: VO2_COLORS[g] }))
    .filter((x) => x.dots.some((v) => v != null));
  if (!sports.length) return [];
  const [main, ...rest] = sports;
  const bpm = (t, values, i) => ({ ...t, text: `${num(values[i])} bpm` });
  const top = (v) => v.reduce((b, x, i) => (x != null && (b < 0 || x > v[b]) ? i : b), -1);
  const marks = s.flatMap((d) => sports.flatMap((x) => (d[`hrr_${x.g}_id`] ? [{ x: Date.parse(d.date + "T00:00:00Z") / 1000, icon: groupIcon(x.g, 16),
    href: `#/activity/${d[`hrr_${x.g}_id`]}`, tip: tt("{0}\n{1} {2} bpm in 60 s", d.date, tt(x.label), num(d[`hrr_${x.g}`])) }] : [])));
  return [{ key: "hrr", label: main.label, title: tt("Heart rate recovery"), yTitle: tt("Drop in 60 s"), unit: " bpm", dec: 0, height: 259,
    color: main.color, iconHtml: ICON_HRR, values: main.med, fill: false,
    lines: [...rest.map((x) => ({ label: x.label, color: x.color, values: x.med })),
      ...sports.map((x) => ({ label: tt("{0} session", tt(x.label)), color: x.color, values: x.dots, dots: true }))],
    marks, marksHidden: opt.activities === "off",
    tip: tt("Heart rate drop in the 60 s after the work bouts of each Intervals session (the median of its bouts); the lines are the median of the last 5 sessions per sport. Higher = faster recovery. Longer bouts and heat change it too, so read the trend, not one session."),
    source: { text: tt("Based on Daanen et al. (2012)"), href: "#/manual/fitness/hrr" },
    tags: sports.flatMap((x) => {
      const i = x.med.findLastIndex((v) => v != null), hi = top(x.med);
      return [...(i >= 0 ? [bpm(tag(x.label, x.med, i, x.color, 0, false, tt("Median of the last 5 sessions: {0}", s[i].date)), x.med, i)] : []),
        ...(hi >= 0 && hi !== i ? [bpm(tag(tt("Max {0}", ttLow(x.label)), x.med, hi, x.color, 0, false, tt("Highest in this period: {0}", s[hi].date)), x.med, hi)] : [])];
    }) }];
}

// VO2 max: the watch's estimate after each run and ride (running and cycling apart), standing
// until the next one; the same height as Form. Only the sports that have one.
function vo2Series(s, tag) {
  const last = s.length - 1;
  const sports = [["run", tt("Running")], ["ride", tt("Cycling")]]
    .map(([g, label]) => ({ g, label, values: s.map((d) => d[`vo2_${g}`] ?? null), color: VO2_COLORS[g] }))
    .filter((x) => x.values.some((v) => v != null));
  if (!sports.length) return [];
  const [main, ...rest] = sports;
  const top = (v) => v.reduce((b, x, i) => (x != null && (b < 0 || x > v[b]) ? i : b), -1);
  return [{ key: "vo2max", label: main.label, title: "VO2 max", yTitle: "VO2 max (ml/kg/min)", unit: "", dec: 0, height: 259,
    color: main.color, iconHtml: ICON_VO2, values: main.values, fill: false,
    lines: rest.map((x) => ({ label: x.label, color: x.color, values: x.values })),
    tip: tt("VO2 max the watch estimated after each run and ride (running and cycling have their own), until the next estimate."),
    tags: sports.flatMap((x) => [
      ...(x.values[last] != null ? [tag(x.label, x.values, last, x.color, 0, false)] : []),
      ...(top(x.values) >= 0 && top(x.values) !== last ? [tag(tt("Max {0}", ttLow(x.label)), x.values, top(x.values), x.color, 0, false, tt("Highest in this period: {0}", s[top(x.values)].date))] : []),
    ]) }];
}

// Activity icons under the fitness chart. Tooltip: the days, then one line per sport (count and
// load), the total load when there are several; a click lists the activities (marksPopup).
const markSport = (a) => groupLabel(typeOf(a.activity_type)?.group || a.category);
const markDays = (items) => {
  const a = items[0].act.day, b = items[items.length - 1].act.day;
  return a === b ? a : `${a} – ${b}`;
};
function marksTip(items) {
  const by = new Map();
  for (const { act } of items) {
    const k = markSport(act), x = by.get(k) || { n: 0, load: 0 };
    x.n += 1; x.load += act.load || 0;
    by.set(k, x);
  }
  const total = items.reduce((t, m) => t + (m.act.load || 0), 0);
  const lines = [...by].sort((p, q) => q[1].n - p[1].n || q[1].load - p[1].load)
    .map(([k, x]) => tt("{0}: {1} · load {2}", k, num(x.n), num(x.load)));
  return [markDays(items), ...lines, ...(by.size > 1 ? [tt("Total load {0}", num(total))] : [])].join("\n");
}
// The activities of an icon in a small window under it: type icon, name, day and load; a row
// opens the activity. Closes on a click outside, Escape or leaving the page; opened by hovering
// (`hover`, a dot) also when the pointer leaves both.
function marksPopup(items, anchor, { hover = false } = {}) {
  document.querySelector(".mark-pop")?.close();
  items = [...items].sort((p, q) => p.act.day.localeCompare(q.act.day)); // oldest first
  const total = items.reduce((t, m) => t + (m.act.load || 0), 0);
  const pop = document.createElement("div");
  pop.className = "mark-pop";
  pop.innerHTML = `<div class="mark-pop-head"><b>${esc(markDays(items))}</b><span>${tt("load {0}", num(total))}</span></div>
    ${items.map(({ act: a, href }) => `<a class="mark-pop-row" href="${href}">${typeIcon(a.activity_type, 16)}
      <span class="mark-pop-name">${esc(a.name || typeLabel(a.activity_type))}<small>${esc(a.day)} · ${esc([shortDur(a.time_s), a.distance_m >= 50 ? km(a.distance_m) : ""].filter(Boolean).join(" · "))}</small></span>
      <span class="mark-pop-load">${a.load != null ? num(a.load) : "–"}</span></a>`).join("")}`;
  document.body.append(pop);
  const r = anchor.getBoundingClientRect();
  pop.style.top = `${r.bottom + 6}px`;
  pop.style.left = `${Math.max(8, Math.min(innerWidth - pop.offsetWidth - 8, r.left + r.width / 2 - pop.offsetWidth / 2))}px`;
  if (r.bottom + 6 + pop.offsetHeight > innerHeight - 8) pop.style.top = `${Math.max(8, r.top - 6 - pop.offsetHeight)}px`;
  const close = () => { clearTimeout(timer); anchor.removeEventListener("mouseleave", leave); pop.remove(); document.removeEventListener("pointerdown", outside, true); document.removeEventListener("keydown", esc_); window.removeEventListener("hashchange", close); window.removeEventListener("scroll", close); };
  pop.close = close;
  let timer = 0;
  const stay = () => clearTimeout(timer);
  const leave = () => { stay(); timer = setTimeout(close, 250); }; // time to move onto the window
  if (hover) {
    anchor.addEventListener("mouseleave", leave);
    pop.onmouseenter = stay;
    pop.onmouseleave = leave;
  }
  const outside = (e) => { if (!pop.contains(e.target) && !anchor.contains(e.target)) close(); };
  const esc_ = (e) => { if (e.key === "Escape") close(); };
  document.addEventListener("pointerdown", outside, true);
  document.addEventListener("keydown", esc_);
  window.addEventListener("hashchange", close);
  window.addEventListener("scroll", close, { passive: true });
}

const ICON_WARN = svg(`<path d="M12 3l9.5 17h-19z"/><path d="M12 10v4M12 17.5v.01"/>`);
const FIELD_LABEL = { hr_max: tt("HR max"), hr_rest: tt("Resting HR"), lthr: tt("Threshold HR"), ftp: "FTP", threshold_pace: tt("Threshold pace") };

// Warning icon next to the page title, with a short list and a link to the editor.
function thresholdWarning(warnings) {
  if (!warnings || !warnings.length) return "";
  const line = (w) => (w.kind === "missing"
    ? (w.source === "default" ? tt("{0}: default {1} bpm, not from your data.", FIELD_LABEL[w.field], num(w.value)) : tt("{0}: highest recorded HR, not from the watch.", FIELD_LABEL[w.field]))
    : tt("{0}: no watch data, values from {1} used.", w.year, w.from.slice(0, 4)));
  return `<span class="badge-wrap title-warn"><button class="icon warn" data-badge="thwarn" title="${tt("Load may be off")}" aria-label="${tt("Load may be off")}">${ICON_WARN}</button>
    <div class="badge-panel" data-panel="thwarn" hidden><div class="warn-panel">
      <b>${tt("Load may be off")}</b><ul>${warnings.map((w) => `<li>${line(w)}</li>`).join("")}</ul>
      <a href="#/settings/people">${tt("Set or accept in Settings › People")}</a></div></div></span>`;
}

function bindFitnessHead(params, onToggle = () => {}) {
  const head = view.querySelector(".page-head");
  bindBadges(head);
  bindFilterBadges(head, "#/fitness", params, { allTime: "all" });
  // Analysis: shows or hides the texts under all charts at once (the charts are not drawn again)
  const analysis = head.querySelector("[data-fanalysis]");
  analysis.onclick = () => {
    const on = !analysis.classList.contains("on");
    TAB.analysis = on;
    analysis.classList.toggle("on", on);
    view.querySelector("[data-fcharts]")?.classList.toggle("no-analysis", !on);
  };
  // Charts: a chart switched off is kept per person; the badge counts the charts shown
  const boxes = [...head.querySelectorAll("[data-fchart]")];
  boxes.forEach((c) => c.onchange = () => {
    saveUi("fitness-charts", { ...(UI.data["fitness-charts"] || {}), [c.dataset.fchart]: c.checked });
    const value = head.querySelector('[data-badge-value="fcharts"]');
    if (value) value.textContent = tt("{0} of {1}", num(boxes.filter((x) => x.checked).length), num(boxes.length));
    onToggle(c.dataset.fchart, c.checked);
  });
}

const METHOD_LABELS = { power: tt("Power"), pace: tt("Running pace"), hr: tt("Heart rate"), none: tt("No load (no data)") };
const SOURCE_LABEL = { set: "", watch: tt(" (watch)"), auto: tt(" (estimated)"), default: tt(" (default)") };
const SOURCE_CHIP = { set: [tt("Set"), "set"], watch: [tt("Watch"), "watch"], auto: [tt("Estimated"), "est"], default: [tt("Default"), "est"] };
const THRESHOLD_ITEMS = [
  ["hr_max", tt("HR max"), (v) => bpm(v)],
  ["hr_rest", tt("Resting HR"), (v) => bpm(v)],
  ["lthr", tt("Threshold HR"), (v) => bpm(v)],
  ["ftp", "FTP", (v) => watts(v)],
  ["threshold_pace", tt("Threshold pace"), (v) => fmtPace(v)],
];
const sourceChip = (src) => {
  const [label, cls] = SOURCE_CHIP[src] || [tt("Not set"), "none"];
  return `<span class="src-chip ${cls}">${label}</span>`;
};

const fmtPace = (secPerKm) => (secPerKm ? `${Math.floor(secPerKm / 60)}:${String(Math.round(secPerKm % 60)).padStart(2, "0")} /km` : "–");
const parsePace = (txt) => {
  const m = /^\s*(\d{1,2}):(\d{2})\s*$/.exec(txt || "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

// ---- Statistics -------------------------------------------------------------------------
// Four views (docs/SPEC.md › Statistics): Compare years (each year one series over its weeks or
// months; every metric as a chart and its running total, one under the other), Timeline (the whole
// period on one axis), Records and Gear (gear.js; header: Time, Options). Header: Time, Type and X-axis.
// Compare years and Timeline open on the last STAT_YEARS years (all time with fewer years of data; All time is `last=all`) and
// share Time, Type and X-axis while on the tab (`TAB.statFilter`, `TAB.statsX`). Records opens on
// all time. X-axis: Compare years Mixed (each period chart by month, each running total by week) |
// Weeks | Months; Timeline Weeks | Months | Years (a choice the other view lacks: its first one).

const STAT_X = [["week", tt("Weeks")], ["month", tt("Months")], ["year", tt("Years")]];
const STAT_X_YEARS = [["mixed", tt("Mixed")], ["week", tt("Weeks")], ["month", tt("Months")]];
const STAT_YEARS = 6;
const TIME_KEYS = ["from", "to", "last", "years"];
// The default period of Compare years and Timeline: the last STAT_YEARS calendar years.
function statDefaultTime() {
  if ((TIME_RANGE.years || []).length <= STAT_YEARS) return {};
  const now = +todayDay().slice(0, 4);
  return { years: [...Array(STAT_YEARS)].map((_, k) => String(now - STAT_YEARS + 1 + k)).join(",") };
}
const RECORD_LABELS = {
  pace: { 400: "400 m", 1000: "1 km", 1609.344: tt("1 mile"), 5000: "5 km", 10000: "10 km", 21097.5: tt("Half marathon"), 42195: tt("Marathon") },
  power: { 5: "5 s", 15: "15 s", 30: "30 s", 60: "1 min", 300: "5 min", 600: "10 min", 1200: "20 min", 3600: "60 min" },
  hr: { 60: "1 min", 300: "5 min", 1200: "20 min", 3600: "60 min" },
};
// Series colours (pastel, distinct): years newest first, tile sizes large to small.
// a year keeps its colour whatever else is shown (consecutive years differ)
const yearColor = (y) => SERIES_COLORS[(+y) % SERIES_COLORS.length];
const SERIES_COLORS = ["#5b8def", "#e0879f", "#5fb48a", "#d9a441", "#9a86d6", "#4fb0b8", "#c98a68", "#8d99ae", "#b5a33b", "#d77fc1"];
// The metrics of Years: [key, title, unit, value from the totals, decimals, icon]. Steps come
// from the daily data and Garmin points from the badges (the Type filter does not apply).
const STAT_METRICS = [
  ["distance_m", tt("Distance"), "km", (v) => v / 1000, 1, "distance_total"],
  ["count", tt("Activities"), "", (v) => v, 0, "type"],
  ["ascent_m", tt("Elevation gain"), "m", (v) => v, 0, "total_ascent"],
  ["time_s", tt("Time"), "h", (v) => v / 3600, 1, "timer_time"],
  ["steps", tt("Steps"), "", (v) => v, 0, "steps"],
  ["garmin_points", tt("Garmin points"), "", (v) => v, 0, "garmin_badge"],
];
let STAT_CHARTS = []; // chart groups of the page (destroyed on the next draw)

async function renderStats(params) {
  // Gear has its own tab now: older links still come here
  if (params.tab === "gear") { const { tab: _, ...rest } = params; location.replace("#/gear/electronics?" + new URLSearchParams(rest)); return; }
  const tab = ["timeline", "records"].includes(params.tab) ? params.tab : "years";
  const filtered = tab === "years" || tab === "timeline"; // the two tabs sharing their filters
  if (filtered) {
    // entering without a period: the one last used on Compare years / Timeline, else the default
    // (all time is kept as last=all, so Apply / Clear of the Type filter never looks like entering)
    if (!timeActive(params)) {
      params = { ...params, ...(TAB.statFilter || { ...statDefaultTime(), types: params.types || "" }) };
      if (!timeActive(params)) params.last = "all";
    }
    const pick = (keys) => Object.fromEntries(keys.filter((k) => params[k]).map((k) => [k, params[k]]));
    TAB.statFilter = { ...pick(TIME_KEYS), types: params.types || "" };
  }
  const sw = switchHtml("stab", [["years", `${ICON_YEARS}<span>${tt("Compare years")}</span>`], ["timeline", `${ICON_TIMELINE}<span>${tt("Timeline")}</span>`],
    ["records", `${ICON_RECORDS}<span>${tt("Records")}</span>`]], tab);
  if (PAIR) await { years: renderPairStats, timeline: renderPairTimeline, records: renderPairRecords }[tab](params, sw); // two people side by side (together.js)
  else if (tab === "records") await renderRecords(params, sw);
  else if (tab === "timeline") await renderTimeline(params, sw);
  else await renderStatCharts(params, sw, tab);
  // on a phone the switch scrolls sideways: the open tab stays in sight
  const open = view.querySelector(".page-head .switch .on");
  if (open) open.parentElement.scrollLeft = open.offsetLeft + open.offsetWidth - open.parentElement.offsetLeft - open.parentElement.clientWidth;
  // Compare years and Timeline share their filters (TAB.statFilter); Records opens on all
  // time
  view.querySelectorAll("[data-switch=stab]").forEach((b) => b.onclick = () => {
    const keep = b.dataset.value === "records" ? {} : Object.fromEntries(Object.entries(TAB.statFilter || {}).filter(([, v]) => v));
    location.hash = "#/stats?" + new URLSearchParams({ ...keep, tab: b.dataset.value });
  });
}

async function renderStatCharts(params, sw, tab) {
  const choices = tab === "years" ? STAT_X_YEARS : STAT_X;
  const keep = "statsX"; // shared with Timeline
  let x = choices.some(([k]) => k === TAB[keep]) ? TAB[keep] : choices[0][0]; // kept while on the tab
  const xBadge = badgeHtml("stat-x", tt("X-axis"), choices.find(([k]) => k === x)[1], { panel: `<div class="opt-panel">${pickList("stat-x", choices, x)}</div>` });
  view.innerHTML = `${pageHead(tt("Statistics"), timeBadge(params) + typeBadge(params) + xBadge, sw)}
    <div class="charts" data-scharts><div class="page-loader">${loaderHtml()}</div></div>`;
  const head = view.querySelector(".page-head");
  bindBadges(head);
  bindFilterBadges(head, "#/stats", { ...params, tab }, { allTime: "all" });
  const box = view.querySelector("[data-scharts]");
  const draw = async () => {
    // Mixed: the period charts by month, the running totals by week - each chart its own group
    // (other x values), a click on a pill hides the series on all of them
    const builds = x !== "mixed" ? [await yearCharts(params, x)]
      : await Promise.all([yearCharts(params, "month"), yearCharts(params, "week")]);
    const bars = tab === "years" && builds[0] ? await yearBarsData(params) : null;
    STAT_CHARTS.forEach((c) => c?.destroy?.());
    STAT_CHARTS = [];
    if (!box.isConnected) return;
    if (!builds[0]) { box.innerHTML = `<div class="card">${hint(tt("No activities match the filters."))}</div>`; return; }
    box.innerHTML = "";
    // every chart of the page: one y axis width and one pill column, so the plots line up
    const shared = {};
    if (bars) yearBars(box.appendChild(document.createElement("div")), bars);
    // one pair of charts (running total, per period) for the metric of the Data badge in the
    // first chart's head: Distance on entering the tab, kept while on it; switching it redraws
    // only the pair
    const pairBox = box.appendChild(document.createElement("div"));
    const metrics = STAT_METRICS.filter(([k]) => builds[0].series.some((s) => s.key === k));
    const [cumB, perB] = builds.length === 1 ? [builds[0], builds[0]] : [builds[1], builds[0]]; // Mixed: totals by week, periods by month
    const onToggle = (label, off) => STAT_CHARTS.forEach((c) => c.toggleLine(label, off));
    const drawPair = () => {
      STAT_CHARTS.forEach((c) => c?.destroy?.());
      STAT_CHARTS = [];
      pairBox.innerHTML = "";
      const metric = metrics.find(([k]) => k === TAB.statMetric) || metrics[0];
      const dataBadge = badgeHtml("stat-metric", tt("Data"), metric[1], { right: true,
        panel: `<div class="opt-panel">${pickList("stat-metric", metrics.map(([k, t]) => [k, t]), metric[0])}</div>` });
      const cum = cumB.series.find((c) => c.key === `${metric[0]}-cum`), per = perB.series.find((c) => c.key === metric[0]);
      const head = (s, h) => s && { ...s, headHtml: h };
      if (cumB === perB) STAT_CHARTS = [chartGroup(pairBox.appendChild(document.createElement("div")), { ...cumB, series: [head(cum, dataBadge), per].filter(Boolean), shared })];
      else {
        for (const [b, one] of [[cumB, head(cum, dataBadge)], [perB, head(per, cum ? undefined : dataBadge)]]) {
          if (one) STAT_CHARTS.push(chartGroup(pairBox.appendChild(document.createElement("div")), { ...b, series: [one], onToggle, shared }));
        }
      }
      bindBadges(pairBox);
      pairBox.querySelectorAll('[data-pick="stat-metric"]').forEach((b) => b.onclick = () => {
        TAB.statMetric = b.dataset.value;
        document.onclick?.();
        drawPair();
      });
      STAT_CHARTS.forEach((c) => c.realign());
      if (bars && YEAR_PINNED) STAT_CHARTS.forEach((c) => c.emphasize?.(YEAR_PINNED)); // the clicked year stays marked
    };
    drawPair();
  };

  head.querySelectorAll('[data-pick="stat-x"]').forEach((b) => b.onclick = () => {
    head.querySelectorAll('[data-pick="stat-x"]').forEach((o) => { o.classList.toggle("on", o === b); o.setAttribute("aria-checked", o === b); });
    x = TAB[keep] = b.dataset.value;
    head.querySelector('[data-badge-value="stat-x"]').textContent = choices.find(([k]) => k === x)[1];
    document.onclick?.();
    draw();
  });
  await draw();
}

// Compare years, on top: three column charts (distance, activities, elevation per year), each
// year a column in its series colour, split into running (bottom), cycling and other (top) in
// three shades of it, in a framed plot with a y axis (nice steps, dashed grid) and axis titles
// (docs/CHARTS.md); the year's total above its column. Hovering a part shows that part only;
// hovering a year marks it on all three and fades the other years below; a click keeps it.
const YEAR_BARS = [["distance_m", tt("Distance"), "km", (v) => v / 1000, "distance_total"], ["count", tt("Activities"), "", (v) => v, "type"],
  ["ascent_m", tt("Elevation gain"), "m", (v) => v, "total_ascent"]];
const YEAR_BAR_TICKS = 4; // about this many steps on the y axis
let YEAR_PINNED = null; // the year clicked in the column charts: marked until clicked again or a reload
const BAR_PARTS = [["run", tt("Running"), 100], ["ride", tt("Cycling"), 62], ["other", tt("Other"), 34]];
async function yearBarsData(params) {
  const d = await api("stats/totals?" + new URLSearchParams({ person: CURRENT, by: "year", parts: 1, ...filterQuery(params) }));
  const years = [...new Set(d.rows.map((r) => r.period))].sort().reverse();
  return years.length ? { years, parts: d.parts || [] } : null;
}
function yearBars(el, { years, parts }) {
  el.className = "year-bars";
  const color = yearColor;
  const chrono = [...years].reverse();
  el.innerHTML = YEAR_BARS.map(([key, title, unit, conv, icon]) => {
    const val = (y, part) => conv(parts.filter((p) => p.period === y && (!part || p.part === part)).reduce((a, p) => a + (p[key] || 0), 0));
    const max = Math.max(1, ...chrono.map((y) => val(y)));
    const step = Math.max(1, niceStep(max / YEAR_BAR_TICKS)), top = Math.ceil((max * 1.08) / step) * step; // room for the total
    const fmt = (v) => `${num(v, 0)}${unit ? ` ${unit}` : ""}`;
    const pct = (v) => `${(v / top) * 100}%`;
    const ticks = [...Array(Math.round(top / step) + 1)].map((_, k) => k * step);
    const grid = ticks.slice(1, -1).map((v) => `<i class="yb-grid" style="bottom:${pct(v)}"></i>`).join("");
    const ylabs = ticks.map((v) => `<span style="bottom:${pct(v)}">${num(v)}</span>`).join("");
    const cols = chrono.map((y) => {
      const tot = val(y);
      const segs = BAR_PARTS.map(([p, label, shade]) => {
        const v = val(y, p);
        return v ? `<i style="height:${pct(v)};background:color-mix(in srgb, ${color(y)} ${shade}%, var(--surface))" data-tip="${esc(`${y} · ${label}: ${fmt(v)} (${num((v / tot) * 100, 0)} %)`)}"></i>` : "";
      }).join("");
      return `<div class="yb-col" data-year="${y}"><div class="yb-bar">${segs}<span class="yb-val" style="bottom:${pct(tot)}">${num(tot, 0)}</span></div></div>`;
    }).join("");
    const years = chrono.map((y) => `<span data-year="${y}">${y}</span>`).join("");
    return `<div class="card yb-card"><h3 class="chart-title">${metricIcon(icon, 18)}<span>${tt("{0} per year", tt(title))}</span></h3>
      <div class="yb-chart"><span class="yb-ytitle">${title}${unit ? ` (${unit})` : ""}</span><div class="yb-yaxis">${ylabs}</div>
        <div class="yb-plot">${grid}${cols}</div><span></span><span></span><div class="yb-xaxis">${years}</div>
        <span></span><span></span><span class="yb-xtitle">${tt("Year")}</span></div></div>`;
  }).join("");
  // hovering marks a year; a click keeps it marked (until another click on it or a reload)
  const mark = (y) => {
    y ??= YEAR_PINNED;
    el.querySelectorAll(".yb-col, .yb-xaxis span").forEach((c) => c.classList.toggle("dim", y != null && c.dataset.year !== y));
    el.querySelectorAll(".yb-col").forEach((c) => c.classList.toggle("pinned", c.dataset.year === YEAR_PINNED));
    STAT_CHARTS.forEach((c) => c.emphasize?.(y));
  };
  el.querySelectorAll(".yb-col").forEach((c) => {
    c.onmouseenter = () => mark(c.dataset.year);
    c.onmouseleave = () => mark(null);
    c.onclick = () => { YEAR_PINNED = YEAR_PINNED === c.dataset.year ? null : c.dataset.year; mark(c.dataset.year); };
  });
  if (!years.includes(YEAR_PINNED)) YEAR_PINNED = null;
  mark(null);
  fitYearBars(el);
  const ro = new ResizeObserver(() => (el.isConnected ? fitYearBars(el) : ro.disconnect()));
  ro.observe(el);
}
// Narrow columns: the totals show only on the hovered or clicked year, and the x axis labels
// every k-th year (counted from the newest, so the latest year always has its label).
function fitYearBars(el) {
  el.querySelectorAll(".yb-card").forEach((card) => {
    const cols = card.querySelectorAll(".yb-col"), labels = card.querySelectorAll(".yb-xaxis span");
    if (!cols.length) return;
    const pitch = card.querySelector(".yb-plot").clientWidth / cols.length;
    card.classList.remove("yb-tight");
    const widest = Math.max(...[...card.querySelectorAll(".yb-val")].map((v) => v.offsetWidth));
    card.classList.toggle("yb-tight", widest > pitch - 4);
    const step = Math.max(1, Math.ceil(34 / pitch)); // a year label needs about 34 px
    labels.forEach((s, i) => s.classList.toggle("yb-skip", (labels.length - 1 - i) % step !== 0));
  });
}

// The days the filter covers: [first, last] (the first activity … today without one).
function statWindow(params) {
  const today = todayDay(), ys = yearList(params);
  const lo = params.from || (params.last && params.last !== "all" ? lastSince(params.last) : null)
    || (ys.length ? `${ys[0]}-01-01` : null) || TIME_RANGE.first || today;
  const hi = params.to && params.to < today ? params.to : ys.length && `${ys[ys.length - 1]}-12-31` < today ? `${ys[ys.length - 1]}-12-31` : today;
  return [lo, hi];
}
const dayMs = (d) => Date.parse(d + "T00:00:00Z");
// Week k of year y as the server counts it (%W: weeks start on Monday, days before the first
// Monday are week 0 - here part of week 1): [first day, last day].
function weekSpan(y, k) {
  const jan1 = dayMs(`${y}-01-01`), mon = jan1 + ((8 - new Date(jan1).getUTCDay()) % 7) * 86400000;
  const a = k <= 1 ? jan1 : mon + (k - 1) * 7 * 86400000;
  const b = Math.min(mon + k * 7 * 86400000 - 86400000, dayMs(`${y}-12-31`));
  return [isoDay(new Date(a)), isoDay(new Date(b))];
}
function monthSpan(y, m) {
  const mm = String(m).padStart(2, "0");
  return [`${y}-${mm}-01`, isoDay(new Date(Date.UTC(y, m, 0)))];
}
// "1–12 Jan", "28 Feb – 5 Mar": the days of a week or of a cut month.
function daySpanText(a, b) {
  const day = (d) => +d.slice(8), month = (d) => MONTHS[+d.slice(5, 7) - 1].slice(0, 3);
  if (a === b) return `${day(a)} ${month(a)}`;
  return month(a) === month(b) ? `${day(a)}–${day(b)} ${month(a)}` : `${day(a)} ${month(a)} – ${day(b)} ${month(b)}`;
}

// Years: one series per year over its weeks or months, for each metric the values and their
// running total; a year's series covers only the filtered days (the current year ends today).
async function yearCharts(params, by, person = CURRENT) {
  const data = await api("stats/totals?" + new URLSearchParams({ person, by, steps: 1, badges: 1, ...filterQuery(params) }));
  if (!data.rows.length) return null;
  const n = by === "month" ? 12 : 53;
  const xs = [...Array(n)].map((_, i) => i + 1);
  const [lo, hi] = statWindow(params);
  const posOf = (p) => (by === "month" ? +p.slice(5, 7) : Math.max(1, Math.min(53, +p.slice(6))));
  const years = [...new Set(data.rows.map((r) => r.period.slice(0, 4)))].sort().reverse();
  const color = (k) => yearColor(years[k]);
  const sums = Object.fromEntries(years.map((y) => [y, xs.map(() => ({}))]));
  for (const r of [...data.rows, ...(data.steps || []), ...(data.badges || [])]) {
    const cell = sums[r.period.slice(0, 4)]?.[posOf(r.period) - 1];
    if (!cell) continue; // steps or points of a year without activities
    for (const [k] of STAT_METRICS) if (r[k] != null) cell[k] = (cell[k] || 0) + r[k];
  }
  const thisYear = todayDay().slice(0, 4), endsToday = hi === todayDay();
  // inside the filter: a value (0 without activities), outside: no point
  const spanOf = (y, k) => (by === "month" ? monthSpan(+y, k) : weekSpan(+y, k));
  const inside = (y, k) => { const [a, b] = spanOf(y, k); return b >= lo && a <= hi; };
  // The days a value counts, for the flag: of every week (week 1 and the last differ in
  // length from year to year), of a month only when the filter or today cuts it.
  const days = (y, k) => {
    if (!inside(y, k)) return "";
    const [a, b] = spanOf(y, k), from = a < lo ? lo : a, to = b > hi ? hi : b;
    return by === "week" || from !== a || to !== b ? daySpanText(from, to) : "";
  };
  const charts = [];
  for (const [key, title, unit, conv, dec, icon] of STAT_METRICS) {
    if (key === "steps" && !(data.steps || []).length) continue;
    if (key === "garmin_points" && !(data.badges || []).length) continue;
    const fmt = (v) => `${num(v, v >= 100 ? 0 : dec)}${unit ? ` ${unit}` : ""}`;
    for (const cumulative of [true, false]) { // the running total first, then per period
      const lines = years.map((y, k) => {
        let run = 0;
        const values = xs.map((p) => {
          if (!inside(y, p)) return null;
          const v = conv(sums[y][p - 1][key] || 0);
          run += v;
          return cumulative ? run : v;
        });
        // the current year's running total runs on dashed and level to the end of the year
        return { label: y, values, color: color(k), notes: xs.map((p) => days(y, p)), extend: cumulative && y === thisYear && endsToday };
      });
      // the pills: the total of the year; per period the average week or month of the year
      const tags = lines.map((l) => {
        const i = l.values.findLastIndex((v) => v != null);
        if (!cumulative && i >= 0) {
          const v = l.values.filter((x) => x != null), avg = v.reduce((a, b) => a + b, 0) / v.length;
          return { label: l.label, value: avg, i, color: l.color, text: fmt(avg), whole: true, note: ` ${tt("a {0} on average", tt(by))}` };
        }
        return { label: l.label, value: i >= 0 ? l.values[i] : null, i, color: l.color, text: i >= 0 ? fmt(l.values[i]) : "–" };
      });
      // per period: a Max pill - the highest week or month of all years; hovering marks it
      let top = null;
      if (!cumulative) for (const l of lines) l.values.forEach((v, i) => { if (v != null && v > 0 && (!top || v > top.v)) top = { v, i, l }; });
      const periodName = (i) => (by === "month" ? MONTHS[i] : tt("week {0}", i + 1));
      const note = top ? top.l.notes[top.i] : "";
      const stats = top ? [[tt("Max"), fmt(top.v), { i: top.i, values: top.l.values, color: top.l.color },
        `${tt("Highest {0} in one {1}: {2} in {3} {4}", ttLow(title), tt(by), fmt(top.v), periodName(top.i), top.l.label)}${note ? ` (${note})` : ""}`]] : [];
      charts.push({ key: `${key}${cumulative ? "-cum" : ""}`, label: title, title: `${tt("{0} per {1}", tt(title), tt(by))}${cumulative ? tt(", cumulative") : ""}`, icon,
        yTitle: title, unit, dec, multi: true, points: true, tagsInside: true, lines, tags, stats, yMin: 0, height: cumulative ? 325 : 260, color: color(0),
        tipAll: cumulative, tagsHead: cumulative ? "" : tt("Avg per {0}", tt(by)) });
    }
  }
  return { x: { [by]: xs }, kind: by, series: charts };
}

// Records: tiles in the style of the activity's top tiles, a table of best efforts beside its
// curve (one grid: the tables one width, each pair one height): Running; Power; Cycling (outdoor);
// Virtual (indoor rides: records of their own) | Walking & hiking (no speeds); Segments. Without a Time filter the 3 best of all time,
// with one the best in that time and the best of all time. A record opens its activity.
const REC_DIST = { 400: "400 m", 1000: "1 km", 1609.344: tt("1 mile"), 5000: "5 km", 10000: "10 km", 20000: "20 km", 21097.5: tt("Half marathon"),
  30000: "30 km", 40000: "40 km", 42195: tt("Marathon"), 50000: "50 km", 100000: "100 km" };
const REC_POWER_ROWS = [5, 15, 30, 60, 300, 600, 1200, 3600, 7200]; // the table; the curve has every duration
const distShort = (m) => (m === 1609.344 ? "1mi" : m === 21097.5 ? "HM" : m === 42195 ? "M" : m < 1000 ? `${m}m` : `${num(m / 1000)}k`);
const distFull = (m) => REC_DIST[m] || km(m);
const REC_MAIN = "#86aef5", REC_POWER = "#b9a2f2";

// The records tables of one person (GET stats/records): a tile per sport, as Statistics › Records
// and the Home Assistant records card show them.
// the same record of two people
const recordId = (e) => (e.segment ? `segment:${e.segment.id}` : `${e.group}:${e.kind}:${e.v}:${e.key}`);
function recordTiles(data, rangeLabel) {
  const filtered = data.filtered;
  const find = (list, kind, v = 0) => list.filter((e) => e.kind === kind && e.v === v).sort((p, q) => p.key - q.key);
  const run = data.run || [], ride = data.ride || [], walk = data.walk || [];
  // one result: the value and its pace or speed (the time of the longest); the activity and the
  // date on hover, a click opens it
  const value = (e, r) => (e.kind === "steps" ? num(r.value) : e.kind === "ascent" || e.kind === "climb" ? meters(r.value) : e.kind === "grade" ? `${num(r.value, 1)} %` : e.kind === "longest" || e.kind === "within" ? km(r.value) : e.kind === "speed" ? kmh(r.value) : e.kind === "power" ? watts(r.value) : clock(r.value));
  const sub = (e, r) => (e.group === "walk" ? "" : e.kind === "pace" ? pace(e.key / r.value) : e.kind === "ride" ? kmh(e.key / r.value)
    : e.kind === "within" ? (e.group === "run" ? pace(r.value / e.key) : kmh(r.value / e.key)) : e.kind === "longest" ? (r.time_s ? durMin(r.time_s) : "") : "");
  // a segment effort: its time, pace or speed (the activity's group)
  const segValue = (e, r) => clock(r.value);
  const segSub = (e, r) => (ON_FOOT.has(r.category) ? pace(e.segment.distance_m / r.value) : kmh(e.segment.distance_m / r.value));
  // a value without a speed (power, elevation, grade…) sits in the middle of both columns
  const cell = (e, r) => {
    if (!r) return `<span class="effort-rec">–</span><span></span><span></span>`;
    const s = e.segment ? segSub(e, r) : sub(e, r);
    const link = `<a class="effort-rec plain-link${s ? "" : " rec-span2"}" href="#/activity/${r.activity_id}" data-tip="${esc(r.name || typeLabel(r.activity_type))}">${e.segment ? segValue(e, r) : value(e, r)}</a>`;
    return `${link}${s ? `<span class="effort-speed">${s}</span>` : ""}<span class="effort-speed rec-date">${localTime(r).slice(0, 10)}</span>`;
  };
  const name = (e) => (e.segment ? `<a class="plain-link rec-seg" href="#/segment/${e.segment.id}" data-tip="${esc(e.segment.name || tt("Segment"))} · ${km(e.segment.distance_m)}">${esc(e.segment.name || tt("Segment"))}</a>`
    : e.kind === "longest" ? `<span data-tip="${tt("Longest distance in one activity")}">${tt("Max distance")}</span>`
    : e.kind === "steps" ? `<span data-tip="${tt("Most steps in one activity, from the cadence")}">${tt("Most steps")}</span>`
    : e.kind === "speed" ? `<span data-tip="${tt("Top speed held for 1 minute; stretches with GPS jumps are left out")}">${tt("Top speed 1 min")}</span>`
    : e.kind === "ascent" ? `<span data-tip="${tt("Elevation gain of the whole activity")}">${tt("Max elevation gain")}</span>`
    : e.kind === "climb" ? `<span data-tip="${tt("The biggest single climb: from a low point to its top, short dips on the way allowed (as the climbs on the altitude chart); altitude jumps left out")}">${tt("Biggest climb")}</span>`
    : e.kind === "grade" ? `<span data-tip="${tt("The steepest {0} of any climb, average grade; altitude and distance jumps left out", km(e.key))}">${tt("Steepest 1 km")}</span>`
    : e.kind === "within" ? (e.key === 720 ? `<span data-tip="${tt("Longest distance run within 12 minutes (Cooper test)")}">${tt("Cooper 12 min")}</span>`
      : `<span data-tip="${tt("Longest distance within {0}", durFull(e.key))}">${tt("Max in 1 h")}</span>`)
    : e.kind === "power" ? durFull(e.key) : REC_DIST[e.key] || km(e.key));
  const cols = filtered ? [[esc(rangeLabel), tt("Best in: {0}", esc(rangeLabel))], [tt("All time"), tt("Best of all time")]]
    : [[tt("Best"), tt("Best of all time")], [tt("2nd"), tt("Second best of all time")], [tt("3rd"), tt("Third best of all time")]];
  // the best in the period is the all-time best itself: the laurel instead of the same value twice
  const sameBest = (a, b) => a && b && a.activity_id === b.activity_id && a.value === b.value;
  const laurelCell = `<span class="rec-laurel" data-tip="${tt("The all-time best, set in this period")}">${LAUREL_SVG}</span>`;
  // a row whose result is a point of a curve beside it: data-curve / data-key (lit both ways)
  const curveOf = (e) => (e.segment ? null : e.kind === "pace" ? "run" : e.kind === "ride" && !e.v ? "ride" : e.kind === "power" ? "power" : null);
  const table = (rows) => `<div class="efforts rec-efforts" style="--rec-cols:${cols.length}"><div class="effort effort-head"><span></span>${cols.map(([c, tip]) => `<span class="eh-col" data-tip="${tip}">${c}</span>`).join("")}</div>
    ${rows.map((e) => `<div class="effort" data-item="${recordId(e)}"${curveOf(e) ? ` data-curve="${curveOf(e)}" data-key="${e.key}"` : ""}><span class="effort-name">${name(e)}</span>${filtered ? (sameBest(e.range, e.ever[0]) ? laurelCell : cell(e, e.range)) + cell(e, e.ever[0]) : [0, 1, 2].map((k) => cell(e, e.ever[k])).join("")}</div>`).join("")}</div>`;
  // a table tile's title: the sport, then the laurel and BEST EFFORTS
  const be = (what) => `${what}</span>${LAUREL_SVG}<span class="rec-be">${tt("Best efforts")}`;
  const tile = (icon, title, body, cls = "", tip = "") => `<div class="card act-tile rec-tile ${cls}"><h3 class="tile-title"${tip ? ` data-tip="${tip}"` : ""}>${icon}<span>${title}</span></h3>${body}</div>`;
  const runRows = [...find(run, "pace"), ...find(run, "longest"), ...find(run, "within"), ...find(run, "ascent"), ...find(run, "climb"), ...find(run, "grade")];
  const outRows = [...find(ride, "ride"), ...find(ride, "longest"), ...find(ride, "within"), ...find(ride, "speed"), ...find(ride, "ascent"), ...find(ride, "climb"), ...find(ride, "grade")];
  const inRows = [...find(ride, "ride", 1), ...find(ride, "longest", 1), ...find(ride, "within", 1), ...find(ride, "speed", 1), ...find(ride, "ascent", 1), ...find(ride, "climb", 1), ...find(ride, "grade", 1)];
  const walkRows = [...find(walk, "longest"), ...find(walk, "steps"), ...find(walk, "ascent"), ...find(walk, "climb"), ...find(walk, "grade")];
  const powAll = find(ride, "power"), powRows = powAll.filter((e) => REC_POWER_ROWS.includes(e.key));
  const segRows = data.segments || [];
  // the tables: [icon, title, explanation, rows]
  const tables = {
    run: [typeIcon("run"), be(tt("Running")), "", runRows],
    power: [metricIcon("power", 18), be(tt("Cycling power")), tt("Power of every ride, outdoor and indoor"), powRows],
    ride: [typeIcon("ride"), be(tt("Cycling")), tt("Outdoor rides"), outRows],
    virtual: [typeIcon("virtual_ride"), be(tt("Cycling virtual")), tt("Virtual and indoor rides: a trainer's distance and speed are records of their own"), inRows],
    walk: [typeIcon("walk"), be(tt("Walking & hiking")), tt("Walks and hikes together: distance, steps and climbing, no speeds"), walkRows],
    segments: [metricIcon("route", 18), be(tt("Segment")), tt("Every segment you have an effort on: the fastest times"), segRows],
  };
  return { filtered, find, tile, table, tables, run, ride, powAll,
    parts: Object.fromEntries(Object.entries(tables).map(([k, [icon, title, tip, rows]]) => [k, rows.length ? tile(icon, title, table(rows), "", tip) : ""])) };
}

// The Time filter as the texts name it: the critical speed and power come from that time.
const recordPeriod = (filtered, rangeLabel) => (filtered ? (LANG === "en" ? rangeLabel.replace(/^Last /, tt("the last ")) : ttLow(rangeLabel)) : tt("all time"));
// The curves beside the tables (curveChart): the best in the Time filter (or of all time) and,
// filtered, the best of all time dashed.
function recordCurves({ filtered, find, run, ride, powAll }, critical, rangeLabel) {
  const crit = critical || {}, period = recordPeriod(filtered, rangeLabel);
  const open = (p) => { if (p.activity_id) location.hash = `#/activity/${p.activity_id}`; };
  const pts = (rows, val) => rows.map((e) => { const m = filtered ? e.range : e.ever[0];
    return { key: e.key, value: m ? val(e, m) : null, date: m ? localTime(m).slice(0, 10) : "", activity_id: m?.activity_id,
      compare: filtered && e.ever[0] ? val(e, e.ever[0]) : null, compareDate: filtered && e.ever[0] ? localTime(e.ever[0]).slice(0, 10) : "" }; });
  const speedOf = (e, r) => (e.key / r.value) * 3.6;
  const common = { mainLabel: filtered ? rangeLabel : tt("All time high"), compareLabel: tt("All time high"), onClick: open, dots: true, tags: true };
  const distAxis = { keyShort: distShort, keyFull: distFull, xTitle: tt("Distance"), xTip: tt("The fastest time over each distance, as a speed.") };
  return {
    run: { ...common, ...distAxis, points: pts(find(run, "pace"), speedOf), color: REC_MAIN, unit: "km/h", label: tt("Speed"),
      fmt: (v) => pace(v / 3.6), level: crit.run && { value: crit.run.cs * 3.6, label: tt("Max critical speed"), color: CRITICAL_COLOR, tip: CRITICAL_TIPS.cs(period) } },
    ride: { ...common, ...distAxis, points: pts(find(ride, "ride"), speedOf), color: REC_MAIN, unit: "km/h", label: tt("Speed"), fmt: (v) => `${num(v, 1)} km/h` },
    power: { ...common, points: pts(powAll, (e, r) => r.value), color: REC_POWER, unit: "W", label: tt("Power"),
      level: crit.power && { value: crit.power.cp, label: tt("Max critical power"), color: CRITICAL_COLOR, tip: CRITICAL_TIPS.cp(period) } },
  };
}

async function renderRecords(params, sw) {
  view.innerHTML = `${pageHead(tt("Statistics"), timeBadge(params), sw)}<div class="page-loader">${loaderHtml()}</div>`;
  const head = view.querySelector(".page-head");
  bindBadges(head);
  bindFilterBadges(head, "#/stats", { ...params, tab: "records" }, { allTime: "all" });
  const tq = Object.fromEntries(Object.entries(filterQuery(params)).filter(([k]) => ["from", "to", "last", "years"].includes(k)));
  const [data, travels] = await Promise.all([api("stats/records?" + new URLSearchParams({ person: CURRENT, ...tq })),
    hasTravel() ? api("travel/records?" + new URLSearchParams({ person: CURRENT, ...tq })) : null]);
  const rangeLabel = timeLabel(params);
  RECORD_CHARTS.forEach((c) => c?.destroy());
  RECORD_CHARTS = [];
  const { filtered, find, tile, run, ride, powAll, parts: P } = recordTiles(data, rangeLabel);
  const critPeriod = recordPeriod(filtered, rangeLabel);
  const curveTile = (key, title, icon) => tile(metricIcon(icon, 18), title, `<div class="curve-box" data-rec-curve="${key}"></div>${criticalRow(key, data.critical, critPeriod)}`, "rec-curve-tile");
  const pair = (left, right) => `${left}${right || "<div></div>"}`;
  // the tables without a curve: side by side as many as fit, no empty places
  const sides = [P.virtual, P.walk, P.segments].filter(Boolean).join("");
  const tiles = [
    P.run && pair(P.run, find(run, "pace").length > 1 && curveTile("run", tt("Running speed curve"), "speed")),
    P.power && pair(P.power, powAll.length > 1 && curveTile("power", tt("Power curve"), "power")),
    P.ride && pair(P.ride, find(ride, "ride").length > 1 && curveTile("ride", tt("Cycling speed curve"), "speed")),
    sides && `<div class="rec-sides">${sides}</div>`,
  ].filter(Boolean);
  const travelTiles = travels ? trRecordTiles(travels, rangeLabel) : "";
  if (travelTiles) tiles.push(`<div class="rec-sides">${travelTiles}</div>`);
  view.querySelector(".page-loader")?.remove();
  view.insertAdjacentHTML("beforeend", tiles.length ? `<div class="rec-page">${tiles.join("")}</div>` : `<div class="card">${hint(tt("No runs or rides with records yet."))}</div>`);
  fitRecordTables(view.querySelector(".rec-page"));
  if (travelTiles) bindTrRecords(view, () => fitRecordTables(view.querySelector(".rec-page")));
  // hovering a point lights its row; hovering a row shows its point (the curve's crosshair)
  const curves = {};
  const lightRow = (key, p) => view.querySelectorAll(`.effort[data-curve="${key}"]`).forEach((r) => r.classList.toggle("hot", p != null && Number(r.dataset.key) === p.key));
  const draw = (key, opts) => {
    const el = view.querySelector(`[data-rec-curve="${key}"]`);
    if (!el) return;
    const c = curveChart(el, { ...opts, onHover: (p) => lightRow(key, p) });
    RECORD_CHARTS.push(c);
    curves[key] = c;
  };
  for (const [key, opts] of Object.entries(recordCurves({ filtered, find, run, ride, powAll }, data.critical, rangeLabel))) draw(key, opts);
  view.querySelectorAll(".effort[data-curve]").forEach((r) => {
    r.addEventListener("mouseenter", () => curves[r.dataset.curve]?.show(Number(r.dataset.key)));
    r.addEventListener("mouseleave", () => curves[r.dataset.curve]?.show(null));
  });
}
let RECORD_CHARTS = [];

// Critical speed and power (MANUAL › Critical speed and power): a line under the running speed
// curve and the power curve, from the best efforts the curve shows (the Time filter's period).
const CRITICAL_COLOR = "#e8833a";
// period: the Time filter's label, or "all time"
const CRITICAL_TIPS = {
  cs: (period) => tt("The fastest pace you can hold for long without tiring ever faster: about your 30–60 min race pace. From your best 400 m, 1 km, 1 mile and 5 km of {0}: the peak of the period, not today's value.", period),
  d: tt("How far you can run faster than critical speed before you must slow down: a reserve that drains above it and refills below."),
  cp: (period) => tt("The highest power you can hold for long without tiring ever faster: about your 30–60 min power. From your best 2, 5, 10 and 20 min power of {0}: the peak of the period, not today's value.", period),
  w: tt("Work you can do above critical power before you must ease off: a reserve in kJ that drains above it and refills below."),
};
function criticalRow(key, crit, period) {
  if (key !== "run" && key !== "power") return "";
  const run = key === "run", c = crit?.[key], need = crit?.min_points ?? 3;
  const kv = (label, value, tip) => `<span data-tip="${esc(tip)}"><small>${label}</small> <b>${value}</b></span>`;
  const body = c
    ? run ? `${kv(tt("Max critical speed"), pace(c.cs), CRITICAL_TIPS.cs(period))} · ${kv("D′", `${num(c.d_prime)} m`, CRITICAL_TIPS.d)}`
      : `${kv(tt("Max critical power"), `${num(c.cp)} W`, CRITICAL_TIPS.cp(period))} · ${kv("W′", `${num(c.w_prime / 1000, 1)} kJ`, CRITICAL_TIPS.w)}`
    : kv(run ? tt("Max critical speed") : tt("Max critical power"), "–", run
      ? tt("Needs your best of at least {0} of 400 m, 1 km, 1 mile, 5 km of {1}.", num(need), period)
      : tt("Needs your best power of at least {0} of 2, 5, 10, 20 min of {1}.", num(need), period));
  const [who, href] = run ? [tt("Smyth & Muniz-Pumares (2020)"), "#/manual/fitness/critical"] : [tt("Jones et al. (2010)"), "#/manual/fitness/critical"];
  return `<div class="rec-critical"><span class="kv-row">${body}</span><a class="chart-source" href="${href}" data-tip="${tt("How it is computed and the source, in the Manual")}">${tt("Based on {0}</a>", tt(who))}</div>`;
}

// Records tables: every value, pace and date on one line. Each column kind (value, speed, date)
// takes the width of its widest cell in any table, so the dividers line up through all tiles,
// and the tables are as wide as that needs (the curves beside them give way).
const REC_CURVE_MIN = 280; // below this the tables take a smaller font (rec-compact)
// half: the width one table has (two people side by side), instead of the room beside a curve.
function fitRecordTables(page, compact = false, half = null) {
  if (!page || matchMedia("(max-width: 900px)").matches) return;
  page.classList.remove("rec-fitted");
  page.classList.toggle("rec-compact", compact);
  page.classList.add("rec-measure");
  const w = { v: 0, s: 0, d: 0 };
  page.querySelectorAll(".rec-efforts .effort:not(.effort-head)").forEach((row) => {
    let k = 0; // position inside a result: 0 value, 1 speed, 2 date
    [...row.children].slice(1).forEach((c) => {
      const span = c.classList.contains("rec-laurel") ? 3 : c.classList.contains("rec-span2") ? 2 : 1;
      if (span === 1) { const kind = k === 0 ? "v" : k === 1 ? "s" : "d"; w[kind] = Math.max(w[kind], Math.ceil(c.getBoundingClientRect().width)); }
      k = (k + span) % 3;
    });
  });
  page.classList.remove("rec-measure");
  if (!w.v) return;
  page.style.setProperty("--rc-v", `${w.v}px`); page.style.setProperty("--rc-s", `${w.s}px`); page.style.setProperty("--rc-d", `${w.d}px`);
  const cols = Number(page.querySelector(".rec-efforts")?.style.getPropertyValue("--rec-cols")) || 2;
  const tableW = Math.max(420, 112 + cols * (w.v + w.s + w.d) + 28 + 4);
  // the curves need some room: first a smaller font, else the tables as they come
  if (!compact && (half ? tableW - 28 > half : page.clientWidth - tableW - 12 < REC_CURVE_MIN)) { fitRecordTables(page, true, half); return; }
  page.style.setProperty("--rec-table-w", `${tableW}px`);
  page.classList.add("rec-fitted");
}

// ---- Thresholds (Settings › People) -------------------------------------------------------
// Each value: your own (Settings) > from the watch (FIT files) > estimated. The People table
// shows the values in use; the pencil opens this editor under the person's row.

const ICON_PENCIL = svg(`<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>`);

// The watch's threshold HR of running and of cycling when they differ (each sport uses its own),
// else null: one value for all. `bold`: the values in bold (the People table).
const TH_SPORTS = [["run", tt("running")], ["ride", "cycling"]];
function lthrBySport(st, bold = false) {
  const by = st.lthr_by_sport || {};
  if (st.effective.sources?.lthr !== "watch" || by.run == null || by.ride == null || by.run === by.ride) return null;
  return TH_SPORTS.map(([g, label]) => `${label} ${bold ? `<b>${bpm(by[g])}</b>` : bpm(by[g])}`).join(" · ");
}

// Short line for the People table: the values in use, estimated ones marked.
function thresholdSummary(st) {
  const eff = st.effective, src = eff.sources || {}, sports = lthrBySport(st, true);
  const parts = THRESHOLD_ITEMS.filter(([k]) => eff[k] != null).map(([k, l, fmt]) =>
    `<span class="th-sum ${src[k] === "auto" || src[k] === "default" ? "est" : ""}" title="${esc(l)}${esc(SOURCE_LABEL[src[k]] || "")}">${esc(l)} ${k === "lthr" && sports ? sports : `<b>${fmt(eff[k])}</b>`}</span>`);
  return parts.join("") || `<span class="hint">–</span>`;
}

async function renderThresholds(el, pid, onChange) {
  const st = await api("thresholds/" + encodeURIComponent(pid));
  const eff = st.effective, src = eff.sources || {}, watch = st.watch || {};
  const accepted = new Set(st.accepted || []);
  const weak = (k) => src[k] === "default" || (k === "hr_max" && src[k] === "auto");
  const field = ([k, l, fmt]) => {
    const isPace = k === "threshold_pace";
    const w = watch[k];
    const acceptBtn = weak(k)
      ? (accepted.has(k)
        ? `<button class="small ghost" data-th-accept="${k}" data-on="0" title="${tt("Warn again about this estimate")}">${tt("Estimate accepted ✓")}</button>`
        : `<button class="small" data-th-accept="${k}" data-on="1" title="${tt("Keep the estimate and stop the warning")}">${tt("Use estimate")}</button>`)
      : "";
    return `<div class="th-field">
      <div class="th-field-head"><span class="th-label">${l}</span>${sourceChip(eff[k] == null ? null : src[k])}</div>
      <div class="th-value">${eff[k] == null ? "–" : fmt(eff[k])}</div>
      <div class="hint">${k === "lthr" && lthrBySport(st) ? tt("Watch: {0}", lthrBySport(st)) : w != null ? tt("Watch: {0}", fmt(w)) : tt("Not in watch files")}</div>
      <input name="${k}" ${isPace ? `placeholder="min:s, e.g. 4:30"` : `inputmode="numeric" placeholder="${tt("Your value")}"`}>
      ${acceptBtn}
    </div>`;
  };
  el.innerHTML = `<div class="th-editor">
    <div class="th-fields">${THRESHOLD_ITEMS.map(field).join("")}</div>
    <div class="th-actions">
      <label class="th-from"><span class="th-label">${tt("Valid from")}</span><input type="date" name="valid_from" value="${todayIso()}"></label>
      <button class="primary small" data-th-save>${tt("Save my values")}</button>
      <span class="hint">${tt("Empty field: watch value, otherwise an estimate.")}</span>
      <span data-th-msg>${st.pending ? state(tt("Recomputing {0} activities…", num(st.pending)), "warn") : ""}</span>
    </div>
    ${st.rows.length ? `<div class="panel-title" style="margin-top:14px">${tt("My values")}</div><div class="scroll"><table class="data th-rows">
      <thead><tr><th>${tt("Valid from")}</th>${THRESHOLD_ITEMS.map(([, l]) => `<th class="num">${l}</th>`).join("")}<th></th></tr></thead>
      <tbody>${st.rows.map((r) => `<tr><td>${r.valid_from === "1970-01-01" ? tt("always") : r.valid_from}</td>
        ${THRESHOLD_ITEMS.map(([k, , fmt]) => `<td class="num">${r[k] ? fmt(r[k]) : "–"}</td>`).join("")}
        <td class="actions"><button class="icon delete" data-th-del="${r.valid_from}" title="${tt("Delete row")}" aria-label="${tt("Delete row")}">${ICON.trash}</button></td></tr>`).join("")}</tbody></table></div>`
      : ""}
  </div>`;
  const msg = el.querySelector("[data-th-msg]");
  const refresh = async (text) => {
    await renderThresholds(el, pid, onChange);
    if (text) el.querySelector("[data-th-msg]").innerHTML = state(text, "ok");
    if (onChange) onChange();
  };
  el.querySelector("[data-th-save]").onclick = async () => {
    const f = (n) => el.querySelector(`[name=${n}]`).value.trim();
    const paceText = f("threshold_pace");
    const paceSec = paceText ? parsePace(paceText) : null;
    if (paceText && paceSec == null) { msg.innerHTML = state(tt("Threshold pace as min:s, e.g. 4:30"), "bad"); return; }
    const body = { valid_from: f("valid_from"), hr_max: f("hr_max"), hr_rest: f("hr_rest"), lthr: f("lthr"), ftp: f("ftp"), threshold_pace: paceSec };
    if (!["hr_max", "hr_rest", "lthr", "ftp"].some((k) => body[k]) && !paceSec) { msg.innerHTML = state(tt("Enter at least one value"), "warn"); return; }
    try {
      await api("thresholds/" + encodeURIComponent(pid), { method: "PUT", body: JSON.stringify(body) });
      await refresh(tt("Saved · load is being recomputed"));
    } catch (e) { msg.innerHTML = state(esc(e.message), "bad"); }
  };
  el.querySelectorAll("[data-th-accept]").forEach((b) => b.onclick = async () => {
    try {
      await api(`thresholds/${encodeURIComponent(pid)}/accept`, { method: "PUT", body: JSON.stringify({ field: b.dataset.thAccept, accepted: b.dataset.on === "1" }) });
      await refresh(b.dataset.on === "1" ? tt("Estimate accepted") : tt("Warning back on"));
    } catch (e) { msg.innerHTML = state(esc(e.message), "bad"); }
  });
  el.querySelectorAll("[data-th-del]").forEach((b) => b.onclick = async () => {
    if (!confirm(tt("Delete this row of your values?"))) return;
    await api(`thresholds/${encodeURIComponent(pid)}/${b.dataset.thDel}`, { method: "DELETE" });
    await refresh(tt("Deleted · load is being recomputed"));
  });
}

// ---- Activity page additions --------------------------------------------------------------

function activityTrainingHtml(a) {
  const efforts = a.best_efforts || [];
  const group = (k) => efforts.filter((e) => e.kind === k);
  const block = (k, title, fmt) => (group(k).length ? `<div><div class="panel-title">${title}</div><table class="kv"><tbody>${group(k).map((e) =>
    `<tr><td>${RECORD_LABELS[k][e.key] || e.key}</td><td>${fmt(e)}</td></tr>`).join("")}</tbody></table></div>` : "");
  const blocks = [
    block("pace", tt("Fastest"), (e) => `${dur(e.value)} <span class="hint">${pace(e.key / e.value)}</span>`),
    block("power", tt("Best power"), (e) => watts(e.value)),
    block("hr", tt("Highest heart rate"), (e) => bpm(e.value)),
  ].join("");
  return `<div class="card"><h3>${tt("Training load and best efforts")}</h3>
    <div class="card-row">${a.load != null ? `<b>${loadUnit(a.load)}</b> <span class="hint">${tt("from {0}", esc(METHOD_LABELS[a.load_method] || a.load_method))}</span>` : `<span class="hint">${a.analysis_version ? tt("No load — no heart rate or power data.") : tt("Not computed yet.")}</span>`}</div>
    ${blocks ? `<div class="efforts">${blocks}</div>` : ""}</div>`;
}

// ---- Statistics › Timeline ----------------------------------------------------------------
// Always on top a summary strip; then half-width cards: time of day | day of the week
// (columns or pie: two icons in each card's head, each card its own choice), activity types |
// countries (pie or columns; countries with or without virtual routes); three
// table cards in a row: distance (running and cycling each a table of its own) | weather |
// temperature breakdown; then Garmin points or badges so far (with the Garmin Connect sign-in);
// at the bottom Explorer tiles: its summary strip and two charts
// (tiles visited so far, new tiles per period), each card with the size icons (Squares /
// Explorer tiles; one choice for all three). Charts as docs/CHARTS.md: framed plot, axis titles,
// dashed grid. All of it from /api/stats/activities and the routes, worked out here.
const WEEKDAYS_FULL = weekdayNames("long");
const DIST_CHOICES = [["bars", tt("Columns")], ["pie", tt("Pie")]];
const SHARE_CHOICES = [["pie", tt("Pie")], ["bars", tt("Columns")]];
const ICON_LINE = svg(`<path d="M3 17l5-6 4 3 7-8"/><path d="M3 20h18"/>`);
const ICON_PIE = svg(`<path d="M12 3a9 9 0 1 0 9 9h-9z"/><path d="M14.5 2.8a9 9 0 0 1 6.7 6.7h-6.7z"/>`);
const ICON_BARS = svg(`<path d="M5 20V11M10 20V5M15 20v-7M20 20V9"/>`);
const CHART_KIND_ICON = { line: ICON_LINE, pie: ICON_PIE, bars: ICON_BARS };
// tile sizes: a big square / a grid of small ones
const ICON_TILES_BIG = svg(`<rect x="4" y="4" width="16" height="16" rx="1.5"/>`);
const ICON_TILES_SMALL = svg(`<rect x="4" y="4" width="16" height="16" rx="1.5"/><path d="M9.3 4v16M14.7 4v16M4 9.3h16M4 14.7h16"/>`);
const DIST_BANDS = {
  run: [[0, 5000, tt("Under 5 km")], [5000, 10000, "5–10 km"], [10000, 21097.5, tt("10 km – half")], [21097.5, 42195, tt("Half – marathon")], [42195, Infinity, tt("Marathon +")]],
  ride: [[0, 25000, tt("Under 25 km")], [25000, 50000, "25–50 km"], [50000, 100000, "50–100 km"], [100000, 200000, "100–200 km"], [200000, Infinity, "200 km +"]],
};
const TEMP_BANDS = [[-Infinity, 0, tt("Below 0 °C")], [0, 10, "0–10 °C"], [10, 20, "10–20 °C"], [20, 30, "20–30 °C"], [30, Infinity, "30 °C +"]];
// WMO weather codes (the hour's worst) → a few kinds
const WEATHER_KINDS = [[tt("Clear"), (c) => c <= 1, "sun"], [tt("Cloudy"), (c) => c <= 3, "cloud"], [tt("Fog"), (c) => c >= 45 && c <= 48, "fog"],
  [tt("Rain"), (c) => (c >= 51 && c <= 67) || (c >= 80 && c <= 82), "rain"], [tt("Snow"), (c) => (c >= 71 && c <= 77) || c === 85 || c === 86, "snow"],
  [tt("Thunderstorm"), (c) => c >= 95, "storm"]];
const skyLabel = (label, sky) => `<span class="tl-sky">${sky ? `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">${SKY_SVG[sky]}</svg>` : "<i></i>"}${label}</span>`;
const EARTH_KM = 40075, MOON_KM = 384400;

async function renderTimeline(params, sw) {
  const choices = STAT_X;
  let x = choices.some(([k]) => k === TAB.statsX) ? TAB.statsX : choices[0][0];
  const xBadge = badgeHtml("stat-x", tt("X-axis"), choices.find(([k]) => k === x)[1], { panel: `<div class="opt-panel">${pickList("stat-x", choices, x)}</div>` });
  view.innerHTML = `${pageHead(tt("Statistics"), timeBadge(params) + typeBadge(params) + xBadge, sw)}<div data-tl><div class="page-loader">${loaderHtml()}</div></div>`;
  const head = view.querySelector(".page-head");
  bindBadges(head);
  bindFilterBadges(head, "#/stats", { ...params, tab: "timeline" }, { allTime: "all" });
  const box = view.querySelector("[data-tl]");
  const [lo, hi] = statWindow(params);
  const [data, badges] = await Promise.all([
    api("stats/activities?" + new URLSearchParams({ person: CURRENT, steps_from: lo, steps_to: hi, ...filterQuery(params) })),
    api("stats/badges?" + new URLSearchParams({ person: CURRENT }))]);
  if (!box.isConnected) return;
  const F = Object.fromEntries(data.fields.map((f, i) => [f, i]));
  const acts = data.items.map((r) => Object.fromEntries(Object.entries(F).map(([k, i]) => [k, r[i]])));
  if (!acts.length) { box.innerHTML = `<div class="card">${hint(tt("No activities match the filters."))}</div>`; return; }
  const onFoot = acts.every((a) => ON_FOOT.has(a.group));
  tlDefaults();
  box.innerHTML = `${tlSummary(acts, data.steps)}
    <div class="tl-grid">
      <div class="card tl-card" data-tl-card="hours"></div><div class="card tl-card" data-tl-card="days"></div>
      <div class="card tl-card" data-tl-card="types"></div><div class="card tl-card" data-tl-card="countries"></div>
    </div>
    <div class="tl-grid tl-grid3">
      <div class="card tl-card" data-tl-card="dist"></div><div class="card tl-card" data-tl-card="weather"></div><div class="card tl-card" data-tl-card="temp"></div>
    </div>
    <div class="charts" data-tl-badges></div>
    <div class="card tl-tiles" data-tl-tiles></div>`;
  const draw = () => {
    tlCard(box, "hours", tt("Time of day"), "timer_time", DIST_CHOICES, { ...tlHours(acts, onFoot), xTitle: tt("Hour") }, tt("Activities going on in each hour (an activity counts in every hour it spans)"));
    tlCard(box, "days", tt("Day of the week"), "date", DIST_CHOICES, { ...tlDays(acts, onFoot), xTitle: tt("Day") }, tt("Activities by the day they started"));
    tlCard(box, "types", tt("Activity types"), "type", SHARE_CHOICES, { ...tlTypes(acts), xTitle: tt("Type") }, tt("Activities per type"));
    tlCard(box, "countries", tt("Countries"), "route", SHARE_CHOICES, { ...tlCountries(acts, data.countries, TAB.tlVirtual === "in"), xTitle: tt("Country") },
      tt("Activities per country of the route. Indoor: without a route (treadmill, trainer). Virtual excluded: the virtual ones are not counted."),
      badgeHtml("tl-virtual-countries", tt("Virtual"), TAB.tlVirtual === "in" ? tt("Included") : tt("Excluded"), { panel: `<div class="opt-panel">${pickList("tl-virtual", [["in", tt("Included")], ["out", tt("Excluded")]], TAB.tlVirtual)}</div>`, right: true }));
    box.querySelector('[data-tl-card="dist"]').innerHTML = tlDistTable(acts);
    box.querySelector('[data-tl-card="weather"]').innerHTML = tlWeatherTable(acts, "kind");
    box.querySelector('[data-tl-card="temp"]').innerHTML = tlWeatherTable(acts, "temp");
    bindBadges(box.querySelector(".tl-grid"));
    const pick = (name, apply) => box.querySelectorAll(`[data-pick="${name}"], [data-switch="${name}"]`).forEach((b) => b.onclick = () => { apply(b.dataset.value); document.onclick?.(); draw(); });
    for (const key of Object.keys(TAB.tlKind)) pick(`tl-kind-${key}`, (v) => { TAB.tlKind[key] = v; });
    pick("tl-virtual", (v) => { TAB.tlVirtual = v; });
  };
  draw();
  const tiles = box.querySelector("[data-tl-tiles]");
  const drawTiles = () => {
    const shared = {}; // one left and right edge for the badges and the tiles charts
    tlBadges(box.querySelector("[data-tl-badges]"), badges, params, x, shared);
    return tlTiles(tiles, params, x, shared);
  };
  head.querySelectorAll('[data-pick="stat-x"]').forEach((b) => b.onclick = () => {
    head.querySelectorAll('[data-pick="stat-x"]').forEach((o) => { o.classList.toggle("on", o === b); o.setAttribute("aria-checked", o === b); });
    x = TAB.statsX = b.dataset.value;
    head.querySelector('[data-badge-value="stat-x"]').textContent = choices.find(([k]) => k === x)[1];
    document.onclick?.();
    drawTiles();
  });
  await drawTiles();
}

function tlSummary(acts, steps) {
  const dist = acts.reduce((t, a) => t + a.distance_m, 0), time = acts.reduce((t, a) => t + (a.distance_m ? a.time_s : 0), 0);
  const speed = time ? dist / time : null, kmTot = dist / 1000;
  return statStrip([
    [tt("Activities"), num(acts.length), ""],
    [tt("Distance"), `${num(kmTot, kmTot >= 1000 ? 0 : 1)} km`, ""],
    [tt("Avg distance"), km(dist / acts.length), tt("per activity")],
    [tt("Avg speed"), speed ? kmh(speed) : "–", speed ? pace(speed) : ""],
    [tt("Around the world"), `× ${num(kmTot / EARTH_KM, 2)}`, `${num(EARTH_KM)} km`],
    [tt("To the Moon"), `× ${num(kmTot / MOON_KM, 3)}`, `${num(MOON_KM)} km`],
    ...(steps ? [[tt("Steps"), num(steps), tt("daily data")]] : []),
  ]);
}

// Icons side by side, one per choice (no words; the name on hover), like the page's view switch.
const iconSwitch = (name, kinds, cur, icon) => `<div class="switch icon-switch" role="group">${kinds.map(([k, l]) =>
  `<button class="${k === cur ? "on" : ""}" data-switch="${name}" data-value="${k}" data-tip="${esc(l)}" aria-label="${esc(l)}">${icon(k)}</button>`).join("")}</div>`;
// The kind of each card's chart and the Virtual choice, kept while on the tab.
function tlDefaults() {
  TAB.tlKind ??= { hours: "bars", days: "bars", types: "pie", countries: "pie" };
  TAB.tlVirtual ??= "in";
}
const tlKindSwitch = (key, kinds) => iconSwitch(`tl-kind-${key}`, kinds, TAB.tlKind[key], (k) => CHART_KIND_ICON[k]);
// One card: icon and title on the left, other badges and the chart kind icons on the right.
function tlCard(box, key, title, icon, kinds, d, tip, extra = "") {
  const kind = TAB.tlKind[key];
  const el = box.querySelector(`[data-tl-card="${key}"]`);
  el.innerHTML = `<div class="card-head"><h3 class="chart-title" data-tip="${esc(tip)}">${metricIcon(icon, 18)}<span>${title}</span></h3><span class="spacer"></span>
    <div class="badges">${extra}${tlKindSwitch(key, kinds)}</div></div><div class="tl-chart"></div>`;
  const plot = el.querySelector(".tl-chart"), W = Math.round(plot.clientWidth) || 480;
  plot.innerHTML = d.items.length ? (kind === "pie" ? tlPie(d, W) : tlBars(d, kind === "line", W)) : hint(tt("Nothing to show."));
}

// Averages of a set of activities for the tooltips: distance, elevation, pace or speed.
function tlAvg(list, onFoot) {
  const n = list.length || 1, dist = list.reduce((t, a) => t + a.distance_m, 0), time = list.reduce((t, a) => t + (a.distance_m ? a.time_s : 0), 0);
  const sp = time ? dist / time : null;
  return [tt("Avg distance <b>{0}</b>", km(dist / n)), tt("Avg elevation <b>{0}</b>", meters(list.reduce((t, a) => t + a.ascent_m, 0) / n)),
    `${onFoot ? tt("Avg pace") : tt("Avg speed")} <b>${sp ? (onFoot ? pace(sp) : kmh(sp)) : "–"}</b>`].join("\n");
}
const tlTip = (title, n, list, onFoot) => `<b>${esc(title)}</b>\n${ttn(n, "{0} activity", "{0} activities", num(n))}${n ? `\n${tlAvg(list, onFoot)}` : ""}`;
const localMs = (s) => Date.parse(s + "Z");

function tlHours(acts, onFoot) {
  const per = [...Array(24)].map(() => []);
  for (const a of acts) {
    const t0 = localMs(a.start), t1 = t0 + Math.max(60, a.elapsed_s) * 1000;
    const seen = new Set();
    for (let t = t0 - (t0 % 3600000); t < t1; t += 3600000) { const h = new Date(t).getUTCHours(); if (!seen.has(h)) { seen.add(h); per[h].push(a); } }
  }
  return { items: per.map((l, h) => ({ label: `${String(h).padStart(2, "0")}:00`, value: l.length, color: SERIES_COLORS[h % SERIES_COLORS.length],
    tip: tlTip(`${String(h).padStart(2, "0")}:00–${String((h + 1) % 24).padStart(2, "0")}:00`, l.length, l, onFoot) })), every: 3,
    oneColor: true }; // an activity counts in every hour it spans: the hours add up to more
}
function tlDays(acts, onFoot) {
  const per = [...Array(7)].map(() => []);
  for (const a of acts) per[(new Date(localMs(a.start)).getUTCDay() + 6) % 7].push(a);
  return { items: per.map((l, d) => ({ label: WEEKDAYS[d], value: l.length, color: SERIES_COLORS[d % SERIES_COLORS.length], tip: tlTip(WEEKDAYS_FULL[d], l.length, l, onFoot) })), every: 1, oneColor: true };
}
// A share chart's items: every group its own, the biggest first. Colours: the series colours,
// then further hues (no colour twice on one ring).
const shareColor = (k) => (k < SERIES_COLORS.length ? SERIES_COLORS[k] : `hsl(${(k * 67 + 20) % 360} 42% 62%)`);
function tlShares(groups, onFootOf = () => false) {
  const list = [...groups].sort((p, q) => q[1].length - p[1].length);
  return { items: list.map(([label, l], k) => ({ label, value: l.length, color: shareColor(k),
    tip: tt("{0} Distance <b>{1}</b> Time <b>{2}</b>", tlTip(label, l.length, l, onFootOf(l)), km(l.reduce((t, a) => t + a.distance_m, 0)), hours(l.reduce((t, a) => t + a.time_s, 0))) })) };
}
function tlTypes(acts) {
  const by = new Map();
  for (const a of acts) { const k = typeLabel(a.type); by.set(k, [...(by.get(k) || []), a]); }
  return { ...tlShares(by, (l) => l.every((a) => ON_FOOT.has(a.group))), middle: [by.size, ttn(by.size, "type", "types")] };
}
// withVirtual false: the virtual activities are left out, so the shares are of the others only.
function tlCountries(acts, names, withVirtual) {
  const by = new Map();
  for (const a of acts) {
    const virtual = String(a.type || "").startsWith("virtual_");
    if (virtual && !withVirtual) continue;
    const k = a.country ? countryName(names[a.country] || a.country) : a.indoor || virtual ? tt("Indoor") : tt("No route");
    by.set(k, [...(by.get(k) || []), a]);
  }
  const n = [...by.keys()].filter((k) => k !== tt("Indoor") && k !== tt("No route")).length; // real countries only
  return { ...tlShares(by, (l) => l.every((a) => ON_FOOT.has(a.group))), middle: [n, ttn(n, "country", "countries")] };
}

// Line or columns: one value per item, drawn at the card's own width (1 px = 1 px, so the text
// keeps its size): framed plot, dashed grid, y labels and title, the labels under the axis
// (every `every`-th; long ones cut) and the x title.
const niceStep = (v) => { const p = 10 ** Math.floor(Math.log10(v || 1)), f = v / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; };
const TL_H = 240;
// oneColor: every column in the series colour (hours, days); else each item its own (types).
// most: the highest value the y axis has to reach (two charts on one scale).
function tlBars({ items, every = 1, xTitle = "", yTitle = tt("Activities"), oneColor = false, most = 0 }, line, W = 480) {
  const H = TL_H, L = 52, R = 8, T = 8, B = 40, max = Math.max(1, most, ...items.map((i) => i.value));
  const step = Math.max(1, niceStep(max / 4)), top = Math.ceil((max * 1.05) / step) * step;
  const pw = W - L - R, ph = H - T - B, cw = pw / items.length, X = (k) => L + cw * (k + 0.5), Y = (v) => T + ph * (1 - v / top);
  const ticks = [...Array(Math.round(top / step) + 1)].map((_, k) => k * step);
  const grid = ticks.map((v) => `${v && v < top ? `<line x1="${L}" x2="${L + pw}" y1="${Y(v)}" y2="${Y(v)}" class="tl-grid-line"/>` : ""}<text x="${L - 6}" y="${Y(v) + 4}" class="tl-ylab">${num(v)}</text>`).join("");
  const maxChars = Math.max(3, Math.floor((cw * every) / 6.5));
  const cutText = (t) => (t.length > maxChars ? `${t.slice(0, maxChars - 1)}…` : t);
  const labels = items.map((it, k) => (k % every ? "" : `<text x="${X(k)}" y="${T + ph + 16}" class="tl-xlab">${esc(cutText(it.label))}</text>`)).join("");
  const c = SERIES_COLORS[0];
  const path = items.map((it, k) => `${k ? "L" : "M"}${X(k).toFixed(1)} ${Y(it.value).toFixed(1)}`).join("");
  const marks = line
    ? `<path d="${path}L${X(items.length - 1).toFixed(1)} ${Y(0)}L${X(0).toFixed(1)} ${Y(0)}Z" class="tl-area" style="--c:${c}"/><path d="${path}" class="tl-line" style="--c:${c}"/>
       ${items.map((it, k) => `<circle cx="${X(k)}" cy="${Y(it.value)}" r="2" class="tl-dot" style="--c:${c}"/>`).join("")}`
    : items.map((it, k) => `<rect x="${X(k) - Math.min(28, cw * 0.36)}" y="${Y(it.value)}" width="${Math.min(56, cw * 0.72)}" height="${Math.max(0, Y(0) - Y(it.value))}" rx="2" class="tl-bar" style="--c:${oneColor ? c : it.color}"/>`).join("");
  const hits = items.map((it, k) => `<rect x="${X(k) - cw / 2}" y="${T}" width="${cw}" height="${ph}" class="tl-hit" data-item="${esc(it.label)}" data-tip-html="${esc(it.tip)}"/>`).join("");
  const titles = `<text x="12" y="${T + ph / 2}" transform="rotate(-90 12 ${T + ph / 2})" class="tl-atitle">${esc(yTitle)}</text>`
    + (xTitle ? `<text x="${L + pw / 2}" y="${H - 4}" class="tl-atitle">${esc(xTitle)}</text>` : "");
  return `<svg class="tl-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${grid}${marks}<rect x="${L + 0.5}" y="${T + 0.5}" width="${pw - 1}" height="${ph - 1}" class="tl-frame"/>${labels}${titles}${hits}</svg>`;
}
// Pie: a ring in the middle of the card, each slice labelled beside it (name and share) on a
// short leader line; labels on one side pushed apart so they never overlap. No total inside.
// Slices under PIE_LABEL_MIN of the ring get no label (their tooltip still tells).
const PIE_LABEL_MIN = 0.01;
// higher with many labels: the small slices often sit on one side, one label line each
function pieHeight(items) {
  const total = items.reduce((t, i) => t + i.value, 0) || 1;
  return Math.max(300, items.filter((i) => i.value / total >= PIE_LABEL_MIN).length * 17 + 30);
}
// middle: [count, word] in the ring (how many countries, types), or nothing (hours, days).
// Options: `full` a pie instead of a ring; `radius`, `height`; `lines(item, share)` the label
// as short lines under each other (the last one muted), for narrow cards. `aside`: the ring
// stands to the right, the biggest slice named under it, so the labels need one side only.
function tlPie({ items, middle = null, full = false, radius = null, height = null, lines = null, inline = false, aside = false, labelMin = PIE_LABEL_MIN }, W = 480) {
  const total = items.reduce((t, i) => t + i.value, 0) || 1;
  const H = height || pieHeight(items), cy = H / 2;
  let cx = W / 2;
  const R = radius || Math.round(Math.min(96, Math.max(56, W * 0.17))), r = full ? 0 : Math.round(R * 0.62); // narrow cards: room for the labels
  // the biggest slice centred on the right: the rest fills the left from the bottom up, so
  // their labels spread down the left side instead of fanning out from one spot
  let a0 = -Math.PI * ((items.find((i) => i.value)?.value || 0) / total);
  const first = items.find((i) => i.value);
  if (aside) { // room on the right only for a smaller slice that still falls there
    let at = a0, need = 0;
    for (const it of items.filter((i) => i.value)) {
      const size = (2 * Math.PI * it.value) / total;
      if (it !== first && it.value / total >= labelMin && Math.cos(at + size / 2) >= 0) need = Math.max(need, (it.label.length + 6) * 6 + 14);
      at += size;
    }
    cx = Math.max(W / 2, W - R - 38 - need);
  }
  const pt = (rad, a) => [cx + rad * Math.cos(a), cy + rad * Math.sin(a)];
  const p = (rad, a) => pt(rad, a).map((v) => v.toFixed(2)).join(" ");
  const slices = items.filter((i) => i.value).map((it) => {
    const a1 = a0 + (2 * Math.PI * it.value) / total, big = a1 - a0 > Math.PI ? 1 : 0, mid = (a0 + a1) / 2;
    const d = it.value === total ? `M${cx} ${cy - R}A${R} ${R} 0 1 1 ${cx - 0.01} ${cy - R}L${cx - 0.01} ${cy - r}A${r} ${r} 0 1 0 ${cx} ${cy - r}Z`
      : `M${p(R, a0)}A${R} ${R} 0 ${big} 1 ${p(R, a1)}L${p(r, a1)}A${r} ${r} 0 ${big} 0 ${p(r, a0)}Z`;
    a0 = a1;
    return { it, d, mid, right: Math.cos(mid) >= 0 };
  });
  // labels at the slice's height, pushed apart (16 px) and kept inside the card on each side
  const labelled = slices.filter((x) => x.it.value / total >= labelMin && !(aside && x.it === first));
  for (const side of [true, false]) {
    const list = labelled.filter((x) => x.right === side).sort((a, b) => pt(R, a.mid)[1] - pt(R, b.mid)[1]);
    let bottom = 0;
    for (const x of list) {
      x.lines = lines?.(x.it, x.it.value / total);
      const h = x.lines ? (inline ? 14 : x.lines.length * 12 + 3) : 16; // `ly`: the middle of the label
      x.ly = Math.max(pt(R + 14, x.mid)[1], bottom + h / 2 + 2); bottom = x.ly + h / 2;
    }
    const over = bottom - (H - 2);
    if (over > 0) for (const x of list) x.ly -= over;
  }
  const labels = labelled.map(({ it, mid, right, ly, lines: own }) => {
    const [ax, ay] = pt(R + 2, mid), [ex, ey] = pt(R + 11, mid), lx = cx + (right ? 1 : -1) * (R + (own ? 16 : 30));
    const tx = (lx + (right ? 3 : -3)).toFixed(1), anchor = right ? "start" : "end";
    if (own && inline) { // one line: the parts side by side, the last one muted
      return `<path d="M${ax.toFixed(1)} ${ay.toFixed(1)}L${ex.toFixed(1)} ${ey.toFixed(1)}L${lx.toFixed(1)} ${ly.toFixed(1)}" class="tl-leader"/>
        <text x="${tx}" y="${(ly + 4).toFixed(1)}" text-anchor="${anchor}" class="tl-plab small" data-tip-html="${esc(it.tip)}">${esc(own.slice(0, -1).join(" "))} <tspan class="tl-pval">${esc(own[own.length - 1])}</tspan></text>`;
    }
    if (own) {
      return `<path d="M${ax.toFixed(1)} ${ay.toFixed(1)}L${ex.toFixed(1)} ${ey.toFixed(1)}L${lx.toFixed(1)} ${ly.toFixed(1)}" class="tl-leader"/>
        <text y="${(ly + 4 - (own.length - 1) * 6).toFixed(1)}" text-anchor="${anchor}" class="tl-plab small" data-tip-html="${esc(it.tip)}">${own.map((t, i) => `<tspan x="${tx}" ${i ? 'dy="12"' : ""} ${i === own.length - 1 ? 'class="tl-pval"' : ""}>${esc(t)}</tspan>`).join("")}</text>`;
    }
    return `<path d="M${ax.toFixed(1)} ${ay.toFixed(1)}L${ex.toFixed(1)} ${ey.toFixed(1)}L${lx.toFixed(1)} ${ly.toFixed(1)}" class="tl-leader"/>
      <text x="${(lx + (right ? 4 : -4)).toFixed(1)}" y="${(ly + 4).toFixed(1)}" text-anchor="${right ? "start" : "end"}" class="tl-plab" data-item="${esc(it.label)}" data-tip-html="${esc(it.tip)}">${esc(it.label)} <tspan class="tl-pval">${num((it.value / total) * 100)}% (${num(it.value)})</tspan></text>`;
  }).join("");
  let under = "";
  if (aside && first && first.value / total >= labelMin) {
    const a = Math.min(Math.PI / 2, (Math.PI * first.value * 0.8) / total);
    const [ax, ay] = pt(R + 2, a), text = lines(first, first.value / total), half = text.join(" ").length * 3;
    const x = Math.min(ax, W - half - 2), y = Math.min(H - 5, cy + R + 20);
    under = `<path d="M${ax.toFixed(1)} ${ay.toFixed(1)}L${x.toFixed(1)} ${(y - 11).toFixed(1)}" class="tl-leader"/>
      <text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle" class="tl-plab small" data-tip-html="${esc(first.tip)}"${first.key ? ` data-key="${esc(first.key)}"` : ""}>${esc(text.slice(0, -1).join(" "))} <tspan class="tl-pval">${esc(text[text.length - 1])}</tspan></text>`;
  }
  const arcs = slices.map(({ it, d }) => `<path d="${d}"${it.key ? ` data-key="${esc(it.key)}"` : ""} class="tl-slice${lines && it.value / total < 0.02 ? " thin" : ""}" style="--c:${it.color}" data-item="${esc(it.label)}" data-tip-html="${esc(it.tip)}"/>`).join("");
  return `<svg class="tl-svg tl-pie" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${arcs}${labels}${under}
${middle ? `<text x="${cx}" y="${cy + 2}" class="tl-pie-total${typeof middle[0] === "string" ? " word" : ""}">${typeof middle[0] === "string" ? esc(middle[0]) : num(middle[0])}</text><text x="${cx}" y="${cy + 20}" class="tl-pie-sub">${esc(middle[1])}</text>` : ""}</svg>`;
}

// A breakdown: one table per section [heading html | null, rows [label html, activities]],
// each with its column heads (count, distance, share of the section's activities) and its
// heading in the first of them.
function tlTables(sections) {
  return sections.map(([headHtml, rows], n0) => {
    const n = rows.reduce((t, [, l]) => t + l.length, 0) || 1;
    // tables one under another: one set of column widths, so they line up
    const cols = sections.length > 1 ? `<colgroup><col><col style="width:21%"><col style="width:31%"><col style="width:15%"></colgroup>` : "";
    return `<table class="data tl-table${cols ? " tl-fixed" : ""}">${cols}<thead><tr><th class="tl-sub">${headHtml || ""}</th><th class="num">${tt("Activities")}</th><th class="num">${tt("Distance")}</th><th class="num">${tt("Share")}</th></tr></thead>
      <tbody>${rows.map(([label, l], k) => `<tr data-item="${n0}:${k}"${l.length ? "" : ' class="tl-zero"'}><td>${label}</td><td class="num">${num(l.length)}</td>
      <td class="num">${km(l.reduce((t, a) => t + a.distance_m, 0))}</td><td class="num">${num((l.length / n) * 100)}%</td></tr>`).join("")}</tbody></table>`;
  }).join("");
}
function tlTable(title, icon, sections, tip) {
  return `<div class="card-head"><h3 class="chart-title" data-tip="${esc(tip)}">${metricIcon(icon, 18)}<span>${title}</span></h3></div>${tlTables(sections)}`;
}
// The distance bands of runs and rides; a sport without activities in `any` is left out.
const DIST_TIP = tt("Runs and rides by their distance");
function tlDistSections(acts, any = acts) {
  return [["run", tt("Running")], ["ride", tt("Cycling")]].filter(([g]) => any.some((a) => a.group === g)).map(([g, headText]) => {
    const list = acts.filter((a) => a.group === g);
    return [`${typeIcon(g)}<span>${headText}</span>`, DIST_BANDS[g].map(([a, b, l]) => [l, list.filter((x) => x.distance_m >= a && x.distance_m < b)])];
  });
}
function tlDistTable(acts) {
  const secs = tlDistSections(acts);
  return secs.length ? tlTable(tt("Distance breakdown"), "distance_total", secs, DIST_TIP)
    : `<div class="card-head"><h3 class="chart-title">${metricIcon("distance_total", 18)}<span>${tt("Distance breakdown")}</span></h3></div>${hint(tt("No runs or rides."))}`;
}
// Outdoors for sure: a route was recorded, the activity is not marked indoor and not virtual.
const isOutdoor = (a) => a.gps && !a.indoor && !String(a.type || "").startsWith("virtual_");
// Weather (kind) or temperature breakdown, from the weather of each activity (Open-Meteo, the
// hour and the area: weather.py), not from the watch's sensor.
function tlWeatherTable(acts, what) {
  const title = what === "temp" ? tt("Temperature breakdown") : tt("Weather breakdown"), icon = what === "temp" ? "temperature" : "weather";
  const out = acts.filter(isOutdoor), known = out.filter((a) => a.weather), unknown = out.filter((a) => !a.weather);
  if (!out.length) return `<div class="card-head"><h3 class="chart-title">${metricIcon(icon, 18)}<span>${title}</span></h3></div>${hint(tt("No outdoor activities."))}`;
  const temp = TEMP_BANDS.map(([a, b, l]) => [l, known.filter((x) => x.weather[0] >= a && x.weather[0] < b)]);
  const kind = WEATHER_KINDS.map(([l, , sky]) => [skyLabel(l, sky), []]);
  for (const a of known) { const k = WEATHER_KINDS.findIndex(([, f]) => f(a.weather[1] ?? 0)); if (k >= 0) kind[k][1].push(a); }
  kind.sort((p, q) => q[1].length - p[1].length); // the most common first; Unknown stays last
  const unk = unknown.length ? [[tt("Unknown"), unknown]] : [];
  const tip = tt("Outdoor activities only (a route, not indoor, not virtual), from the weather of the hour and the area (not the watch's sensor). Unknown: its weather is still being fetched in the background (or the weather server had none).");
  const unkSky = unknown.length ? [[skyLabel(tt("Unknown"), null), unknown]] : [];
  return what === "temp" ? tlTable(title, icon, [[null, [...temp, ...unk]]], tip) : tlTable(title, icon, [[null, [...kind, ...unkSky]]], tip);
}

// The first days of the weeks, months or years from lo to hi.
function periodStarts(lo, hi, by) {
  const starts = [];
  if (by === "week") for (let d = mondayOf(lo); d <= hi; d = addDays(d, 7)) starts.push(d);
  else if (by === "month") for (let y = +lo.slice(0, 4), m = +lo.slice(5, 7); `${y}-${String(m).padStart(2, "0")}-01` <= hi; m === 12 ? (y++, m = 1) : m++) starts.push(`${y}-${String(m).padStart(2, "0")}-01`);
  else for (let y = +lo.slice(0, 4); `${y}-01-01` <= hi; y++) starts.push(`${y}-01-01`);
  return starts;
}
const periodEnds = (starts, hi) => starts.map((s, k) => (k + 1 < starts.length ? addDays(starts[k + 1], -1) : hi));

// Garmin points (or badges: the icons in the head) earned by the end of each period, as the
// cumulative tiles chart; the Type filter does not apply.
const BADGE_VIEWS = [["points", tt("Points")], ["badges", tt("Badges")]];
const ICON_POINTS = svg(`<path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z"/>`);
const ICON_BADGES = svg(`<circle cx="12" cy="9" r="5.8"/><path d="m8.4 13.8-1.6 7 5.2-2.9 5.2 2.9-1.6-7"/>`);
let TL_BADGES = null; // its chart (STAT_CHARTS: the tiles)
const realignTimeline = () => [TL_BADGES, ...STAT_CHARTS].forEach((c) => c?.realign());
function tlBadges(el, data, params, by, shared) {
  TL_BADGES?.destroy();
  TL_BADGES = null;
  el.innerHTML = "";
  el.hidden = !data.days.length;
  if (el.hidden) return;
  const b = badgeChart(data, params, by, data.days[0][0]);
  TL_BADGES = chartGroup(el, { ...b, shared, series: b.series.map((s) => ({ ...s, headHtml: badgeSwitch() })) });
  el.querySelectorAll('[data-switch="tl-badges"]').forEach((b) => b.onclick = () => { TAB.tlBadges = b.dataset.value; tlBadges(el, data, params, by, shared); realignTimeline(); });
}
const badgeSwitch = () => iconSwitch("tl-badges", BADGE_VIEWS, TAB.tlBadges, (k) => (k === "points" ? ICON_POINTS : ICON_BADGES));
// Its x values and series; since: the first day with a badge (the axis starts there at the earliest).
function badgeChart(data, params, by, since) {
  const what = TAB.tlBadges ??= "points", isPoints = what === "points", label = isPoints ? tt("Points") : tt("Badges");
  const [lo0, hi] = statWindow(params), first = [since, TIME_RANGE.first].filter(Boolean).sort()[0];
  const starts = periodStarts(lo0 < first ? first : lo0, hi, by);
  let j = 0, sum = 0;
  const total = periodEnds(starts, hi).map((e) => { for (; j < data.days.length && data.days[j][0] <= e; j++) sum += data.days[j][isPoints ? 1 : 2]; return sum; });
  const last = total.length - 1, color = cssVar("--m-badge"), open = data.undated[what];
  return {
    x: { date: starts.map((d) => dayMs(d) / 1000) }, kind: "date",
    series: [{ key: "badges-total", label, title: tt("Garmin {0}, cumulative", tt(what)), icon: "garmin_badge", yTitle: label, unit: "", dec: 0, values: total, color, height: 300,
      tip: `${tt("{0} earned by the end of each period; a repeated badge counts every time.", isPoints ? tt("Points of all Garmin badges") : tt("All Garmin badges"))}${open ? ` ${tt("Not shown: {0} whose day is not known yet.", num(open))}` : ""}`,
      tags: [{ label, value: total[last], i: last, color, text: num(total[last]) }] }],
  };
}

// Explorer tiles: the Size badge drives the summary strip and both charts.
const TILE_SIZE_NAMES = Object.fromEntries(TILE_SIZES);
async function tlTiles(el, params, by, shared) {
  const q = { person: CURRENT };
  const types = filterQuery(params).types;
  if (types) q.types = types;
  const key = JSON.stringify(q);
  if (TAB.tileTracks?.key !== key || !TAB.tileTracks.tracks[0]?.id) {
    const d = await api("heatmap/tracks?" + new URLSearchParams(q));
    TAB.tileTracks = { key, tracks: d.items.map((t) => ({ id: t.id, day: t.day, coords: lonLat(t.polyline) })), firsts: {} };
  }
  const T = TAB.tileTracks;
  STAT_CHARTS.forEach((c) => c?.destroy?.());
  STAT_CHARTS = [];
  if (!el.isConnected) return;
  if (!T.tracks.length) { el.hidden = true; return; }
  const z = TAB.tlZoom ??= 14;
  const [lo0, hi] = statWindow(params);
  const lo = lo0 < T.tracks[0].day ? T.tracks[0].day : lo0;
  const inWin = T.tracks.filter((t) => t.day >= lo && t.day <= hi);
  const sizeSwitch = iconSwitch("tl-zoom", TILE_SIZES, z, (k) => (k === 13 ? ICON_TILES_BIG : ICON_TILES_SMALL));
  el.innerHTML = `<div class="card-head"><h3 class="chart-title" data-tip="${tt("Map tiles of the routes in this period, for the size chosen (as on Map › Explorer tiles)")}">${metricIcon("tiles", 18)}<span>${TILE_SIZE_NAMES[z]}</span></h3><span class="spacer"></span>${sizeSwitch}</div>
    ${tlTileStats(inWin, z)}`;
  const chartsBox = el.parentElement.querySelector("[data-tl-tchart]") || el.insertAdjacentElement("afterend", Object.assign(document.createElement("div"), { className: "charts" }));
  chartsBox.dataset.tlTchart = "";
  const bindSize = (root) => root.querySelectorAll('[data-switch="tl-zoom"]').forEach((b) => b.onclick = () => { TAB.tlZoom = Number(b.dataset.value); tlTiles(el, params, by, shared); });
  bindSize(el);
  // the tiles visited by the end of each period (tiles first visited before the Time filter
  // count from its start) and the new ones in each period
  const starts = periodStarts(lo, hi, by), ends = periodEnds(starts, hi);
  T.firsts[z] ??= [...computeTiles(T.tracks, z).values()].map((t) => t.first).sort();
  const f = T.firsts[z];
  let j = 0;
  const total = ends.map((e) => { while (j < f.length && f[j] <= e) j++; return j; });
  const before = f.filter((d) => d < starts[0]).length;
  const fresh = total.map((v, k) => v - (k ? total[k - 1] : before));
  const color = SERIES_COLORS[TILE_SIZES.findIndex(([k]) => k === z) % SERIES_COLORS.length];
  const name = ttLow(TILE_SIZE_NAMES[z]);
  const last = total.length - 1, top = Math.max(...fresh), avg = fresh.reduce((t, v) => t + v, 0) / (fresh.length || 1);
  STAT_CHARTS = [chartGroup(chartsBox, {
    x: { date: starts.map((d) => dayMs(d) / 1000) }, kind: "date", shared,
    series: [
      { key: "tiles-total", label: tt("Tiles"), title: tt("{0}, cumulative", TILE_SIZE_NAMES[z]), icon: "tiles", yTitle: tt("Tiles visited"), unit: "", dec: 0, values: total, color, height: 300, headHtml: sizeSwitch,
        tip: tt("All {0} visited by the end of each period.", tt(name)), tags: [{ label: tt("Tiles"), value: total[last], i: last, color, text: num(total[last]) }] },
      { key: "tiles-new", label: tt("New"), title: tt("New {0} per {1}", tt(name), tt(by)), icon: "tiles", yTitle: tt("New tiles"), unit: "", dec: 0, values: fresh, color, bars: true, height: 240, headHtml: sizeSwitch,
        tip: tt("{0} visited for the first time in each period.", TILE_SIZE_NAMES[z]), tags: [{ label: tt("Most"), value: top, i: fresh.indexOf(top), color, text: num(top) },
          { label: tt("Avg / {0}", tt(by)), value: avg, i: last, color, text: num(avg, avg < 10 ? 1 : 0) }] }, // the average over the periods shown
    ],
  })];
  bindSize(chartsBox);
  realignTimeline();
}

// The summary strip of the tiles in the period (the measures of Map › Explorer tiles and more).
function tlTileStats(tracks, z) {
  const tiles = computeTiles(tracks, z);
  if (!tiles.size) return statStrip([[tt("Tiles"), "0", ""]]);
  const has = (x, y) => tiles.has(tileKey(x, y));
  const sq = maxSquare(tiles), clus = clusterOf(tiles);
  const inner = [...tiles.values()].filter((t) => has(t.x - 1, t.y) && has(t.x + 1, t.y) && has(t.x, t.y - 1) && has(t.x, t.y + 1)).length;
  const span = clus.length ? Math.max(Math.max(...clus.map((t) => t.x)) - Math.min(...clus.map((t) => t.x)), Math.max(...clus.map((t) => t.y)) - Math.min(...clus.map((t) => t.y))) + 1 : 0;
  // the largest group of tiles touching side by side
  const seen = new Set();
  let connected = 0;
  for (const [k, t0] of tiles) {
    if (seen.has(k)) continue;
    const stack = [t0];
    seen.add(k);
    let n = 0;
    while (stack.length) {
      const t = stack.pop();
      n++;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nk = tileKey(t.x + dx, t.y + dy); if (tiles.has(nk) && !seen.has(nk)) { seen.add(nk); stack.push(tiles.get(nk)); } }
    }
    connected = Math.max(connected, n);
  }
  // the longest unbroken column and row
  const run = (col) => {
    let best = 0;
    for (const t of tiles.values()) {
      if (col ? has(t.x, t.y - 1) : has(t.x - 1, t.y)) continue; // not the start of a run
      let n = 1;
      while (col ? has(t.x, t.y + n) : has(t.x + n, t.y)) n++;
      best = Math.max(best, n);
    }
    return best;
  };
  const most = [...tiles.values()].reduce((b, t) => (t.visits > b.visits ? t : b));
  const perAct = tracks.map((t) => [t, computeTiles([t], z).size]).reduce((b, p) => (p[1] > b[1] ? p : b), [null, 0]);
  return statStrip([
    [tt("Tiles"), num(tiles.size), ""],
    [tt("Max square"), sq.size ? `${sq.size} × ${sq.size}` : "–", ""],
    [tt("Max cluster"), num(clus.length), "tiles"],
    [tt("Cluster tiles"), num(inner), tt("with 4 neighbours")],
    [tt("Cluster span"), num(span), tt("tiles across")],
    [tt("Connected tiles"), num(connected), tt("touching side by side")],
    [tt("Longest column"), num(run(true)), "tiles"],
    [tt("Longest row"), num(run(false)), "tiles"],
    [tt("Most visited"), num(most.visits), tt("visits of one tile")],
    [tt("One activity"), num(perAct[1]), perAct[0] ? `<a href="#/activity/${perAct[0].id}">${esc(perAct[0].day)}</a>` : ""],
  ]);
}
