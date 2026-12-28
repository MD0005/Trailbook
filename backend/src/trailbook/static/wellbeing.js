// Wellbeing (docs/SPEC.md › Wellbeing): tabs Movement | Stress & recovery | Body in the top
// right (Stress & recovery: recovery.js; Sleep has its own page: sleep.js), the Time
// filter after the title (on every visit: Stress & recovery the last 3 months, else the last 12
// months) and, on Movement, the
// X-axis (Mixed: by day, the columns by week | Weeks | Months). Steps and floors: dots or
// columns, a switch in the chart's header.

const WB_TABS = [
  ["movement", tt("Movement"), () => metricIcon("steps", 16)],
  ["recovery", tt("Stress & recovery"), () => dayIc(`<rect x="3" y="7" width="16" height="10" rx="2" ${iconLine()}/><path d="M21.5 10.5v3" ${iconLine()}/><path d="m11.5 8.5-2.5 4h3l-2 3" ${iconLine(1.7)}/>`, "--m-breath")],
  ["body", tt("Body"), () => dayIc(`<circle cx="12" cy="5" r="2.5" ${iconLine()}/><path d="M5 9.5h14M12 9.5V15m0 0-3.5 6.5M12 15l3.5 6.5" ${iconLine()}/>`, "--m-energy")],
];
const WB_X = [["mixed", tt("Mixed")], ["week", tt("Weeks")], ["month", tt("Months")]];
const WB_MONTHS = monthNames("short");
const WB_DEEP = "var(--fg)"; // an extremely good day (far over the goal) turns deeper, never towards a warning colour
const WB_AVG_W = 46; // the dots' row averages, right of the plot (in the side column)
// Steps and floors: the colour, the default look; the goal from Options (wbGoals)
const WB_M = {
  steps: { key: "steps", title: tt("Steps"), word: tt("steps"), dec: 0, color: "var(--m-cadence)", look: "dots", icon: () => metricIcon("steps", 18) },
  floors: { key: "floors", title: tt("Floors"), word: tt("floors"), dec: 1, color: "#5fb873", look: "bars", icon: () => DAY_CONTENT.floors[2]() },
};
// Options › goals, saved per person (ui_settings `wellbeing-goals`): steps a day (10 000),
// floors a day (none: no goal on the charts), intensity minutes a week (150); Body: weight (kg)
// and body fat (%), none by default.
const WB_GOALS = { steps: 10000, floors: null, intensity: 150, weight: null, fat: null };
const WB_BODY_X = [["day", tt("Measurements")], ["week", tt("Weeks")], ["month", tt("Months")]];
const wbGoals = () => ({ ...WB_GOALS, ...(UI.data["wellbeing-goals"] || {}) });
const WB_LOOK_ICON = {
  dots: `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><circle cx="5" cy="8" r="2.2"/><circle cx="12" cy="8" r="3"/><circle cx="19" cy="8" r="1.5"/><circle cx="5" cy="16" r="3"/><circle cx="12" cy="16" r="1.5"/><circle cx="19" cy="16" r="2.4"/></svg>`,
  bars: `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><rect x="3" y="11" width="4" height="9" rx="1"/><rect x="10" y="5" width="4" height="15" rx="1"/><rect x="17" y="8" width="4" height="12" rx="1"/></svg>`,
};
let WB_GROUPS = []; // the chart groups of the page (destroyed on the next draw)

const wbFitness = () => api("fitness?" + new URLSearchParams({ person: CURRENT })).catch(() => null);

async function renderWellbeing(tab, params) {
  tab = WB_TABS.some(([k]) => k === tab) ? tab : "movement";
  const chosen = Object.fromEntries(TIME_KEYS.filter((k) => params[k]).map((k) => [k, params[k]]));
  // fixed defaults, every visit: the last 3 months on Stress & recovery, else the last 12 months
  if (!timeActive(params)) params = { ...params, last: tab === "recovery" ? "3m" : "1y" };
  // X-axis and the looks: kept while on the page (Movement and Body each their own X-axis)
  const xList = tab === "body" ? WB_BODY_X : WB_X, xKey = tab === "body" ? "wbBodyX" : "wbX";
  let x = xList.some(([k]) => k === TAB[xKey]) ? TAB[xKey] : xList[0][0];
  TAB.wbLook ??= {};
  const goals = wbGoals();
  const goalRow = (key, label, hintText, unit, step = 1) => row(`${label}<small class="opt-hint">${hintText}</small>`, `<input type="number" class="wb-goal" min="0" step="${step}" data-wb-goal="${key}" value="${goals[key] ?? ""}" placeholder="${tt("none")}"> ${unit}`);
  const optionsPanel = tab === "body"
    ? `<div class="opt-panel">${goalRow("weight", tt("Weight goal"), tt("Empty: no goal on the charts"), "kg", 0.1)}
      ${goalRow("fat", tt("Body fat goal"), tt("Share of the weight; empty: no goal"), "%", 0.1)}</div>`
    : `<div class="opt-panel">${goalRow("steps", tt("Step goal"), tt("Steps a day; dots and Goal met follow it"), tt("a day"))}
      ${goalRow("floors", tt("Floor goal"), tt("Floors a day; empty: no goal"), tt("a day"))}
      ${goalRow("intensity", tt("Intensity goal"), tt("Intensity minutes a week"), "min")}</div>`;
  // Analysis (Stress & recovery): the text under the HRV chart, as on Fitness
  const analysis = TAB.analysis ?? true;
  const badges = tab === "movement" || tab === "body" ? badgeHtml("wb-x", tt("X-axis"), xList.find(([k]) => k === x)[1], { panel: `<div class="opt-panel">${pickList("wb-x", xList, x)}</div>` })
    + badgeHtml("wb-options", tt("Options"), "", { panel: optionsPanel }) : `<button class="badge ${analysis ? "on" : ""}" data-wanalysis>${tt("Analysis")}</button>`;
  const sw = switchHtml("wbtab", WB_TABS.map(([k, l, icon]) => [k, `${icon()}<span>${l}</span>`]), tab);
  view.innerHTML = `${pageHead(tt("Wellbeing"), timeBadge(params) + badges, sw)}<div class="charts" data-wb><div class="page-loader">${loaderHtml()}</div></div>`;
  const head = view.querySelector(".page-head");
  bindBadges(head);
  bindFilterBadges(head, `#/wellbeing/${tab}`, params, { allTime: "all" });
  head.querySelectorAll("[data-switch=wbtab]").forEach((b) => b.onclick = () => { // a chosen period goes along
    location.hash = `#/wellbeing/${b.dataset.value}` + (Object.keys(chosen).length ? "?" + new URLSearchParams(chosen) : "");
  });
  const box = view.querySelector("[data-wb]");
  box.classList.toggle("no-analysis", tab === "recovery" && !analysis);
  const toggle = head.querySelector("[data-wanalysis]");
  if (toggle) toggle.onclick = () => {
    const on = !toggle.classList.contains("on");
    TAB.analysis = on;
    toggle.classList.toggle("on", on);
    box.classList.toggle("no-analysis", !on);
  };
  const { types, workouts, ...q } = filterQuery(params);
  if (tab === "recovery") {
    const [data, f] = await Promise.all([api("wellbeing/recovery?" + new URLSearchParams({ person: CURRENT, ...q })), wbFitness()]);
    WB_GROUPS.forEach((g) => g.destroy());
    WB_GROUPS = [];
    // Fitness's daily load: the Additional series of the HRV and the resting heart rate
    data.fitness = f?.series || [];
    data.loads = Object.fromEntries(data.fitness.map((d) => [d.date, d.load || 0]));
    // a redraw (Show, Additional series) empties the page for a moment: keep its height and the
    // scroll position, so the view stays where it was
    const draw = () => {
      const y = scrollY;
      box.style.minHeight = `${box.offsetHeight}px`;
      recoveryPage(box, data, draw);
      scrollTo(0, y);
      requestAnimationFrame(() => requestAnimationFrame(() => { scrollTo(0, y); box.style.minHeight = ""; }));
    };
    draw();
    return;
  }
  let draw;
  if (tab === "body") {
    const [data, f] = await Promise.all([api("wellbeing/body?" + new URLSearchParams({ person: CURRENT, ...q })), wbFitness()]);
    data.years = yearList(params);
    // Fitness's whole series, once: the daily load (Additional series) and VO2 max (its tile)
    data.fitness = f?.series || [];
    data.age = f?.age ?? null;
    data.loads = Object.fromEntries(data.fitness.map((d) => [d.date, d.load || 0]));
    draw = () => wbBody(box, data, x, draw);
  } else {
    const data = await api("wellbeing/movement?" + new URLSearchParams({ person: CURRENT, ...q }));
    data.years = yearList(params);
    // the activities of the period: icons under the intensity minutes (as on Fitness)
    data.acts = (await api("calendar?" + new URLSearchParams({ from: data.from, to: data.to, ...personParam() })).catch(() => null))?.activities || [];
    draw = () => wbMovement(box, data, x, { steps: TAB.wbLook.steps || WB_M.steps.look, floors: TAB.wbLook.floors || WB_M.floors.look }, (key, v) => { TAB.wbLook[key] = v; draw(); });
  }
  // Options › goals: a change is saved and the charts are drawn again (empty: the default)
  head.querySelectorAll("[data-wb-goal]").forEach((inp) => inp.onchange = () => {
    const key = inp.dataset.wbGoal, whole = ["steps", "floors", "intensity"].includes(key);
    const n = inp.value.trim() === "" ? null : Math.max(0, Number(inp.value));
    const v = n ? (whole ? Math.round(n) : Math.round(n * 10) / 10) : null;
    const next = { ...wbGoals(), [key]: v ?? WB_GOALS[key] };
    UI.data["wellbeing-goals"] = next;
    saveUi("wellbeing-goals", next);
    inp.value = next[key] ?? "";
    draw();
  });
  head.querySelectorAll('[data-pick="wb-x"]').forEach((b) => b.onclick = () => {
    head.querySelectorAll('[data-pick="wb-x"]').forEach((o) => { o.classList.toggle("on", o === b); o.setAttribute("aria-checked", o === b); });
    x = TAB[xKey] = b.dataset.value;
    head.querySelector('[data-badge-value="wb-x"]').textContent = xList.find(([k]) => k === x)[1];
    document.onclick?.();
    draw();
  });
  draw();
}

// The Dots | Columns switch in a chart's header (right).
const wbLookSwitch = (key, look) => `<div class="switch wb-look" role="group">${[["dots", tt("Dots")], ["bars", tt("Columns")]].map(([v, l]) =>
  `<button class="${v === look ? "on" : ""}" data-wb-look="${key}" data-value="${v}" title="${l}" aria-label="${l}" aria-pressed="${v === look}">${WB_LOOK_ICON[v]}</button>`).join("")}</div>`;

// ---- periods ------------------------------------------------------------------------------

const wbMs = (d) => Date.parse(d + "T00:00:00Z");
// Week of the year as Statistics counts it: weeks start on Monday, the days before the first
// Monday belong to week 1 (weekSpan).
function wbWeekNo(day) {
  const y = day.slice(0, 4), jan1 = wbMs(`${y}-01-01`);
  const mon = jan1 + ((8 - new Date(jan1).getUTCDay()) % 7) * DAY;
  const t = wbMs(day);
  return t < mon ? 1 : Math.floor((t - mon) / (7 * DAY)) + 1;
}
const wbAvg = (rows, f) => { const v = rows.map(f).filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
const wbShort = (day) => `${+day.slice(8)} ${WB_MONTHS[+day.slice(5, 7) - 1]} ${day.slice(0, 4)}`;
const wbDayLabel = (day) => `${weekdayNames("short", true)[new Date(wbMs(day)).getUTCDay()]} ${wbShort(day)}`;

// The weeks (Statistics' weeks of the year) or months of the days, in date order: { key, year,
// no, from, to, label (with the dates), name ("Week 12 2026"), days } — one list for the dots,
// the columns and their links.
function wbPeriods(days, by) {
  const out = new Map();
  for (const d of days) {
    const y = +d.day.slice(0, 4), no = by === "week" ? wbWeekNo(d.day) : +d.day.slice(5, 7);
    const key = `${y}-${no}`;
    if (!out.has(key)) {
      const [from, to] = by === "week" ? weekSpan(y, no) : monthSpan(y, no);
      const name = by === "week" ? tt("Week {0} {1}", no, y) : `${MONTHS[no - 1]} ${y}`;
      const label = by === "week" ? `${name} · ${wbShort(from).replace(` ${y}`, "")} – ${wbShort(to)}` : name;
      out.set(key, { key, year: String(y), no, from, to, label, name, days: [] });
    }
    out.get(key).days.push(d);
  }
  return [...out.values()];
}

// The weekdays with the highest and the lowest average of `key` over the days (none with data
// on one weekday only): [[label, weekday 0 = Sunday, average]].
const WB_WEEKDAYS = weekdayNames("long", true);
const wbDow = (day) => new Date(wbMs(day)).getUTCDay();
function wbBestDays(days, key) {
  const by = WB_WEEKDAYS.map((_, dow) => [dow, wbAvg(days.filter((d) => wbDow(d.day) === dow), (d) => d[key])])
    .filter(([, v]) => v != null).sort((a, b) => b[1] - a[1]);
  return by.length < 2 ? [] : [[tt("Best day"), ...by[0]], [tt("Worst day"), ...by[by.length - 1]]];
}
const wbDayText = (dow, avg, dec, unit = "") => `${WB_WEEKDAYS[dow].slice(0, 3)} ${num(avg, dec)}${unit}`;
const wbDayTip = (label, dow, avg, dec, word) => tt("{0} of the week on average: {1}, {2} {3}.", tt(label), WB_WEEKDAYS[dow], num(avg, dec), tt(word));
// Each period's average of one weekday (shown in place of the columns of whole periods).
const wbOfDay = (periods, key, dow) => periods.map((p) => wbAvg(p.days.filter((d) => wbDow(d.day) === dow), (d) => d[key]));
// Best day / Worst day of a column chart: `markOf(dow, average)` is what hovering one shows,
// `shows` says it in the tooltip (* = the weekday).
function wbDayStats(days, key, dec, unit, word, markOf, shows) {
  return wbBestDays(days, key).map(([label, dow, avg]) => [label, wbDayText(dow, avg, dec, unit), markOf(dow, avg),
    tt("{0} Hover: {1}.", wbDayTip(label, dow, avg, dec, word), shows.replace("*", weekdayEvery(dow)))]);
}

// A dot's colour: the metric's colour up to 1,5 × the goal, then towards red (full at 2,5 ×).
function wbColor(v, M) {
  if (!M.goal) return M.color;
  const t = Math.max(0, Math.min(1, v / M.goal - 1.5));
  return t ? `color-mix(in srgb, ${WB_DEEP} ${Math.round(t * 55)}%, ${M.color})` : M.color;
}

// ---- the page -----------------------------------------------------------------------------
// Steps (dots, or columns: by day in Mixed, the years compared when there are several, else by
// week or month), floors (columns, or dots), intensity minutes and active calories (columns).
// Every chart is linked: a day, week or month hovered shows its week or month on all others.

function wbMovement(box, data, x, look, setLook) {
  WB_GROUPS.forEach((g) => g.destroy());
  WB_GROUPS = [];
  const days = data.days || [];
  if (!days.some((d) => d.steps != null || d.floors != null || d.intensity != null)) {
    box.innerHTML = `<div class="card">${hint(tt("No daily data in this period: steps and floors come from the watch's monitoring files or Garmin Connect, intensity minutes and calories from Garmin Connect (Settings › Garmin)."))}</div>`;
    return;
  }
  const by = x === "month" ? "month" : "week", gridBy = x === "mixed" ? "day" : by;
  const goals = wbGoals();
  const MS = { ...WB_M.steps, goal: goals.steps }, MF = { ...WB_M.floors, goal: goals.floors };
  const periods = wbPeriods(days, by);
  const periodOf = new Map(periods.flatMap((p, i) => p.days.map((d) => [d.day, i])));
  const years = new Set(periods.map((p) => p.year));
  box.innerHTML = `<div data-wb-quarters></div><div data-wb-steps></div><div data-wb-floors></div><div data-wb-bars></div>`;
  const el = (k) => box.querySelector(`[data-wb-${k}]`);
  const shared = {}; // one y axis width and pill column for every group of the page
  const lower = wbBars(periods, by, goals, data.acts); // floors (columns), intensity, calories
  // links: each chart shows a period (index in `periods`, null: none) hovered elsewhere
  const links = [];
  let busy = false;
  const show = (src, p) => {
    if (busy) return;
    busy = true;
    try { for (const l of links) if (l !== src || l.self) l.show(p); } finally { busy = false; }
  };
  const grids = [];
  const addGrid = (target, M) => {
    const link = { self: true };
    const g = wbGrid(target, data, gridBy, periods, M, wbLookSwitch(M.key, "dots"), (day) => show(link, day == null ? null : periodOf.get(day) ?? null));
    link.show = (p) => g.mark(p == null ? null : new Set(periods[p].days.map((d) => d.day)));
    links.push(link);
    grids.push(g);
  };
  const addGroup = (target, cfg, toP, fromP) => {
    const link = {};
    const g = chartGroup(target, { ...cfg, shared, onHover: (i) => show(link, i == null ? null : toP(i)) });
    link.show = (p) => fromP(g, p);
    links.push(link);
    WB_GROUPS.push(g);
    return g;
  };
  // steps
  const stepDays = days.filter((d) => d.steps != null);
  const head = wbLookSwitch("steps", "bars");
  if (look.steps === "dots") addGrid(el("steps"), MS);
  else if (x === "mixed") { // a column per day; a week hovered elsewhere: its days marked
    addGroup(el("steps"), wbDailySteps(stepDays, head, goals.steps), (i) => periodOf.get(stepDays[i].day) ?? null, (g, p) => {
      const idx = p == null ? [] : stepDays.map((d, k) => (periodOf.get(d.day) === p ? k : -1)).filter((k) => k >= 0);
      g.highlight(idx.length ? [[idx[0], idx[idx.length - 1]]] : null);
    });
  } else if (years.size > 1) { // the years compared over W1 … W53 or Jan … Dec
    addGroup(el("steps"), wbYearSteps(periods, by, head, goals.steps), (k) => { const i = periods.findLastIndex((p) => p.no === k + 1); return i >= 0 ? i : null; },
      (g, p) => g.hover(p == null ? null : periods[p].no - 1));
  } else addGroup(el("steps"), { ...lower, series: [wbPeriodSteps(periods, by, head, goals.steps)] }, (i) => i, (g, p) => g.hover(p));
  // floors
  const floorsBars = lower.series.find((s) => s.key === "floors");
  if (look.floors === "dots" && floorsBars) {
    lower.series = lower.series.filter((s) => s !== floorsBars);
    addGrid(el("floors"), MF);
  } else if (floorsBars) floorsBars.headHtml = wbLookSwitch("floors", "bars");
  if (lower.series.length) addGroup(el("bars"), lower, (i) => i, (g, p) => g.hover(p));
  box.querySelectorAll("[data-wb-look]").forEach((b) => b.onclick = () => { if (!b.classList.contains("on")) setLook(b.dataset.wbLook, b.dataset.value); });
  // every chart of the page ends at one x: one side column width (the dots' cards need room for
  // their row averages too), then the dots' plots take the columns' left and right edge
  const roots = ["steps", "bars"].map(el).filter((r) => r.querySelector(".uplot"));
  const w = Math.max(0, ...grids.map((g) => g.sideNeed()), Math.ceil(shared.tagW || 0) + 2, ...roots.map((r) => parseFloat(r.style.getPropertyValue("--side-w")) || 0));
  if (w) {
    roots.forEach((r) => r.style.setProperty("--side-w", `${w}px`));
    grids.forEach((g) => g.row.style.setProperty("--side-w", `${w}px`));
  }
  WB_GROUPS.forEach((g) => g.realign());
  grids.forEach((g) => { g.edges = () => wbPlotEdges(box); });
  // the steps of an average day by hour and by quarter of an hour (Garmin Connect, signed in),
  // the first cards under the header, on the same edges as the charts below
  if (data.steps_quarters) {
    const strips = el("quarters"), draw = () => wbStepStrips(strips, data.steps_quarters, wbPlotEdges(box), w);
    requestAnimationFrame(() => requestAnimationFrame(draw));
    const ro = new ResizeObserver(() => { if (!strips.isConnected) { ro.disconnect(); return; } draw(); });
    ro.observe(strips);
  }
  requestAnimationFrame(() => requestAnimationFrame(() => grids.forEach((g) => g.paint())));
}

// One narrow card: the steps of an average day by time of day, a cell per quarter of an hour, the
// colour of the steps deeper the more. Chip: the busiest quarter.
function wbStepStrips(el, q, edges, side) {
  const values = q.quarters;
  const W = Math.max(200, el.clientWidth - side - 4 - 24), L = edges?.left ?? 62, R = Math.min(W, edges?.right ?? W), pw = R - L, cw = pw / values.length;
  const max = Math.max(...values, 1), top = values.indexOf(max);
  const when = (i) => `${Math.floor((i * 15) / 60)}:${String((i * 15) % 60).padStart(2, "0")}`;
  const cells = values.map((v, i) => `<rect class="wb-cell" data-i="${i}" x="${(L + i * cw).toFixed(1)}" y="2" width="${Math.max(1, cw - 0.6).toFixed(1)}" height="26" rx="1.5" style="fill:${WB_M.steps.color}" fill-opacity="${(0.08 + 0.92 * (v / max)).toFixed(2)}" data-tip="${esc(tt("{0} – {1}\n{2} steps on average", when(i), when(i + 1), num(v)))}"/>`).join("");
  let ticks = "";
  for (let h = 0; h < 24; h += 3) ticks += `<line class="wb-frame" x1="${L + h * 4 * cw}" x2="${L + h * 4 * cw}" y1="28" y2="31"/><text class="wb-tick sl-time" x="${L + h * 4 * cw}" y="43" text-anchor="middle">${h}:00</text>`;
  const tip = tt("The steps of an average day by time of day (a cell per quarter of an hour, the watch's local time), over {0} days from Garmin Connect (signed in): when most of them happen.", num(q.days));
  el.innerHTML = `<div class="card wb-strip"><div class="card-head"><h3 class="chart-title" data-tip="${esc(tip)}">${metricIcon("steps", 18)}<span>${tt("Steps by time of day")}</span></h3></div>
    <div class="chart-row" style="--side-w:${side}px"><div class="wb-grid"><svg class="wb-svg" width="${W}" height="48" viewBox="0 0 ${W} 48"><text class="wb-lab" x="${L - 6}" y="15" text-anchor="end" dominant-baseline="central">${tt("Avg")}</text>${cells}<rect class="wb-frame" x="${L}" y="2" width="${pw}" height="26"/>${ticks}</svg></div>
      <div class="chart-stats">
        <div class="chart-stat" data-strip-top="${top}" data-tip="${esc(tt("The busiest quarter of an hour of an average day: {0} – {1}", when(top), when(top + 1)))}"><span class="chart-stat-label">${tt("Busiest")}</span><span class="chart-ribbon" style="--c:${WB_M.steps.color}">${when(top)} · ${num(max)}</span></div>
      </div></div></div>`;
  // pointing at Busiest shows its cell, the others fade
  const chip = el.querySelector("[data-strip-top]"), svg = el.querySelector("svg"), cell = svg.querySelector(`.wb-cell[data-i="${top}"]`);
  chip.onmouseenter = () => svg.querySelectorAll(".wb-cell").forEach((c) => { c.style.opacity = c === cell ? 1 : 0.25; });
  chip.onmouseleave = () => svg.querySelectorAll(".wb-cell").forEach((c) => { c.style.opacity = ""; });
}

// The left and right edge of the first column chart's plot on the page, from the left of its
// chart row (the dots' plots take them; none: their own defaults).
function wbPlotEdges(box) {
  const over = box.querySelector(".u-over"), row = over?.closest(".chart-row");
  if (!over || !row) return null;
  const a = over.getBoundingClientRect(), r = row.getBoundingClientRect();
  return { left: a.left - r.left, right: a.right - r.left };
}

// ---- dots: steps or floors ----------------------------------------------------------------
// Day: a row per month (newest on top), the days of the month across. Weeks / Months: a row
// per year, its weeks or months across (the average day). A dot's size follows the value, its
// colour the share of the goal: the metric's colour at the goal, deeper when far above, fading out
// and shrinking towards none. No dot: no data. Returns { row, paint, mark, sideNeed, edges }.

function wbGrid(el, data, by, periods, M, headHtml, onDot) {
  const days = data.days.filter((d) => d[M.key] != null);
  const cells = []; // { row, col, v, label, days }
  const rows = []; // [key, label]
  if (by === "day") {
    // every month of the period (newest first) from the first with data, also those without;
    // with Years: their months only
    const first = [data.from, days[0]?.day].filter(Boolean).sort().pop().slice(0, 7);
    for (let m = data.to.slice(0, 7); m >= first;) {
      if (!data.years.length || data.years.includes(m.slice(0, 4))) rows.push([m, `${WB_MONTHS[+m.slice(5) - 1]}${m.endsWith("-01") || m === data.to.slice(0, 7) || m === first ? ` ${m.slice(0, 4)}` : ""}`]);
      const [y, mm] = m.split("-").map(Number);
      m = mm === 1 ? `${y - 1}-12` : `${y}-${String(mm - 1).padStart(2, "0")}`;
    }
    for (const d of days) cells.push({ row: d.day.slice(0, 7), col: +d.day.slice(8), v: d[M.key], days: [d], label: wbDayLabel(d.day) });
  } else {
    for (const p of periods) {
      const v = wbAvg(p.days, (d) => d[M.key]);
      if (v != null) cells.push({ row: p.year, col: p.no, v, days: p.days, label: p.label });
    }
    [...new Set(cells.map((c) => c.row))].sort().reverse().forEach((y) => rows.push([y, y]));
  }
  const dec = by === "day" ? 0 : M.dec;
  const n = by === "day" ? 31 : by === "week" ? 53 : 12;
  // without a goal the dots grow up to the 90th percentile of the values (no Goal met, Streak)
  const sorted = cells.map((c) => c.v).sort((a, b) => a - b);
  const ref = M.goal || sorted[Math.floor(sorted.length * 0.9)] || 1;
  const met = M.goal ? cells.filter((c) => c.v >= M.goal) : [];
  const best = cells.reduce((b, c) => (!b || c.v > b.v ? c : b), null);
  const avgDay = wbAvg(days, (d) => d[M.key]);
  // the longest run of days in a row at the goal (Day only)
  let streak = [], run = [];
  if (by === "day" && M.goal) {
    for (const c of cells) {
      const prev = run[run.length - 1];
      const next = prev && wbMs(c.days[0].day) - wbMs(prev.days[0].day) === DAY;
      if (c.v >= M.goal) run = next ? [...run, c] : [c]; else run = [];
      if (run.length > streak.length) streak = run;
    }
  }
  const unit = by === "day" ? "days" : by === "week" ? "weeks" : "months";
  // Best day / Worst day: hovering marks those days (dots by day), else each dot shows them alone
  const weekdays = wbBestDays(days, M.key);
  const stats = [
    [tt("Avg"), num(avgDay, M.dec), "avg", tt("Average {0} a day in the period.", tt(M.word))],
    ...(M.goal ? [[tt("Goal met"), `${num((met.length / Math.max(1, cells.length)) * 100)} %`, "met", tt("Share of the {0} at {1} {2} a day or more ({3} of {4}).", tt(unit), num(M.goal), tt(M.word), num(met.length), num(cells.length))]] : []),
    [tt("Best"), num(best?.v, dec), "best", best ? tt("Most {0}{1}: {2}.", tt(M.word), by === "day" ? "" : tt(" a day on average"), best.label) : ""],
    ...(by === "day" && streak.length > 1 ? [[tt("Streak"), tt("{0} days", num(streak.length)), "streak", tt("Longest run of days at the goal: {0} – {1}.", wbShort(streak[0].days[0].day), wbShort(streak[streak.length - 1].days[0].day))]] : []),
    ...weekdays.map(([label, dow, avg]) => [label, wbDayText(dow, avg, M.dec), `dow${dow}`,
      tt("{0} Hover: {1}.", wbDayTip(label, dow, avg, M.dec, tt("{0} a day", tt(M.word))), by === "day" ? tt("the {0} marked", weekdayEvery(dow)) : tt("each dot shows the {0} of its {1} alone", weekdayEvery(dow), tt(by)))]),
  ];
  const title = by === "day" ? tt("{0} a day", tt(M.title)) : tt("{0} a day, by {1}", tt(M.title), tt(by));
  const tip = M.goal ? tt("Each dot: the {0} (a day, or a day on average in the week or month). Size and colour against the goal of {1} {2} a day (Options): full colour at the goal, turning red far above it ({3} and more), fading towards none.", tt(M.word), num(M.goal), tt(M.word), num(M.goal * 2.5))
    : tt("Each dot: the {0} (a day, or a day on average in the week or month); no goal set (Options), so size and colour grow up to the busiest tenth of them.", tt(M.word));
  el.innerHTML = `<div class="card wb-dots">
      <div class="card-head"><h3 class="chart-title" data-tip="${esc(tip)}">${M.icon()}<span>${title}</span></h3><span class="spacer"></span>${headHtml}</div>
      <div class="chart-row">
        <div class="wb-grid" data-wb-grid></div>
        <div class="chart-stats wb-stats">${stats.map(([l, v, mark, t]) => (v == null ? "" : `<div class="chart-stat" data-wb-stat="${mark}" data-tip="${esc(t)}"><span class="chart-stat-label">${l}</span><span class="chart-ribbon" style="--c:${mark === "best" && best ? wbColor(best.v, M) : M.color}">${v}</span></div>`)).join("")}</div>
      </div></div>`;
  const grid = el.querySelector("[data-wb-grid]");
  const byKey = new Map(cells.map((c) => [`${c.row}|${c.col}`, c]));
  let alt = null; // other dots shown in place of the cells (one weekday of each week or month)
  const api = {
    row: el.querySelector(".chart-row"),
    edges: () => null,
    sideNeed: () => WB_AVG_W + Math.ceil(Math.max(0, ...[...el.querySelectorAll(".wb-stats .chart-stat")].map((s) => s.getBoundingClientRect().width))) + 2,
    paint() { grid.innerHTML = wbGridSvg(grid.clientWidth, rows, alt || cells, n, by, M, dec, ref, api.edges()); },
    swap(list) { if (list === alt) return; alt = list; api.paint(); },
    // dots of these days marked, the others faded (null: all back)
    mark(daySet) {
      grid.classList.toggle("marking", !!daySet);
      grid.querySelectorAll("circle[data-k]").forEach((c) => c.classList.toggle("mark", !!daySet && byKey.get(c.dataset.k).days.some((d) => daySet.has(d.day))));
    },
  };
  const ro = new ResizeObserver(() => { if (!grid.isConnected) { ro.disconnect(); return; } api.paint(); });
  ro.observe(grid);
  // a dot hovered: its week or month shown on every chart; a row's average hovered: that row's
  // dots marked, the others faded
  grid.onmouseover = (e) => {
    const k = e.target.dataset?.k, row = e.target.dataset?.row;
    if (row) { api.mark(new Set(cells.filter((c) => c.row === row).flatMap((c) => c.days.map((d) => d.day)))); return; }
    onDot(k ? byKey.get(k).days[0].day : null);
  };
  grid.onmouseout = (e) => { if (e.target.dataset?.row) api.mark(null); };
  grid.onmouseleave = () => onDot(null);
  // hovering a stat marks its dots: Best its dot, Goal met the dots at the goal, Streak its days;
  // Avg is a value only (marks nothing)
  const sets = { best: best ? [best] : [], met, streak };
  const swaps = {};
  for (const [, dow] of weekdays) {
    if (by === "day") sets[`dow${dow}`] = cells.filter((c) => wbDow(c.days[0].day) === dow);
    else swaps[`dow${dow}`] = cells.map((c) => ({ ...c, v: wbAvg(c.days.filter((d) => wbDow(d.day) === dow), (d) => d[M.key]), label: `${c.label}, ${WB_WEEKDAYS[dow]}s` }))
      .filter((c) => c.v != null);
  }
  let pinned = null; // a clicked stat keeps its marking (until it is clicked again)
  el.querySelectorAll("[data-wb-stat]:not([data-wb-stat=avg])").forEach((s) => {
    const key = s.dataset.wbStat;
    const on = () => {
      api.swap(swaps[key] || null);
      api.mark(sets[key] ? new Set(sets[key].flatMap((c) => c.days.map((d) => d.day))) : null);
    };
    s.onmouseenter = on;
    s.onmouseleave = () => { if (pinned) pinned.onmouseenter(); else { api.swap(null); api.mark(null); } };
    s.onclick = () => {
      pinned?.classList.remove("pinned");
      pinned = pinned === s ? null : s;
      pinned?.classList.add("pinned");
      if (pinned) on();
    };
  });
  return api;
}

function wbGridSvg(width, rows, cells, n, by, M, dec, ref, edges) {
  const L = edges?.left ?? 62, T = 4, B = 30; // plot left (as the columns), room for the x axis
  const pw = Math.max(120, (edges?.right ?? width) - L), pitch = pw / n;
  const rowH = by === "month" ? Math.max(20, Math.min(36, pitch)) : by === "week" ? 22 : Math.max(14, Math.min(24, pitch));
  const H = T + rows.length * rowH + B;
  const rMax = Math.max(2, Math.min(pitch, rowH) / 2 - 1);
  const rowIdx = new Map(rows.map(([k], i) => [k, i]));
  const cx = (col) => L + (col - 0.5) * pitch, cy = (i) => T + (i + 0.5) * rowH;
  const ax = width + 6; // the averages: in the side column, past the gap
  const parts = [];
  rows.forEach(([key, label], i) => { // dashed row lines (the grid), labels, averages
    parts.push(`<line class="wb-row-line" x1="${L}" x2="${L + pw}" y1="${cy(i)}" y2="${cy(i)}"/>`);
    parts.push(`<text class="wb-lab" x="${L - 6}" y="${cy(i)}" text-anchor="end" dominant-baseline="central">${esc(label)}</text>`);
    const avg = wbAvg(cells.filter((c) => c.row === key), (c) => c.v);
    if (avg != null) parts.push(`<text class="wb-avg" data-row="${key}" x="${ax}" y="${cy(i)}" dominant-baseline="central" data-tip="${esc(tt("{0}: {1} {2} a day on average", tt(label), num(avg, M.dec), tt(M.word)))}">${num(avg, M.dec)}</text>`);
  });
  parts.push(`<rect class="wb-frame" x="${L}" y="${T}" width="${pw}" height="${rows.length * rowH}"/>`);
  for (const c of cells) {
    const i = rowIdx.get(c.row);
    if (i == null) continue;
    const share = c.v / ref;
    const r = Math.max(1.3, rMax * Math.sqrt(Math.min(share, 1.2) / 1.2));
    const a = share >= 1 ? 1 : 0.07 + 0.93 * share ** 2;
    const tip = `${c.label}\n${num(c.v, dec)} ${M.word}${by === "day" ? "" : tt(" a day")}${M.goal ? ` · ${tt("{0} % of the goal", num(share * 100))}` : ""}`;
    parts.push(`<circle data-k="${c.row}|${c.col}" class="${M.goal && share >= 1 ? "met" : ""}" cx="${cx(c.col)}" cy="${cy(i)}" r="${r.toFixed(1)}" style="fill:${wbColor(c.v, M)}" fill-opacity="${a.toFixed(2)}" data-tip="${esc(tip)}"/>`);
  }
  // x axis: days 1, 5, 10 … 31 | weeks every 4 | months
  const ticks = by === "day" ? [1, 5, 10, 15, 20, 25, 31] : by === "week" ? [1, 5, 9, 13, 17, 21, 25, 29, 33, 37, 41, 45, 49, 53] : [...Array(12)].map((_, k) => k + 1);
  const yb = T + rows.length * rowH;
  for (const t of ticks) parts.push(`<text class="wb-tick" x="${cx(t)}" y="${yb + 12}" text-anchor="middle">${by === "month" ? WB_MONTHS[t - 1] : by === "week" ? `${WEEK_W}${t}` : t}</text>`);
  const xTitle = by === "day" ? tt("Day of the month") : by === "week" ? tt("Week of the year") : "";
  if (xTitle) parts.push(`<text class="wb-xtitle" x="${L + pw / 2}" y="${yb + 26}" text-anchor="middle">${xTitle}</text>`);
  parts.push(`<text class="wb-xtitle" x="${ax}" y="${yb + 12}" data-tip="${tt("Average {0} a day in the row", tt(M.word))}">${tt("Avg")}</text>`);
  return `<svg class="wb-svg" width="${width}" height="${H}" viewBox="0 0 ${width} ${H}">${parts.join("")}</svg>`;
}

// ---- steps as columns ---------------------------------------------------------------------

// Goal and Goal met (it marks every column at the goal, in full colour; the others fade).
const wbMetRanges = (values, goal) => values.map((x, i) => (x != null && x >= goal ? [i, i] : null)).filter(Boolean);
function wbGoalStats(values, goal, per, word, unit = "") {
  const v = values.filter((x) => x != null);
  if (!goal || !v.length) return [];
  return [[tt("Goal"), `${num(goal)}${unit}`, { goal: true }, tt("The {0} goal (Options), the dashed line.", tt(word))],
    [tt("Goal met"), `${num((v.filter((x) => x >= goal).length / v.length) * 100)} %`, { ranges: wbMetRanges(values, goal) }, tt("Share of the {0} at the goal or above.", tt(per))]];
}
function wbStepStats(values, per, goal) {
  const v = values.filter((x) => x != null);
  if (!v.length) return [];
  const avg = v.reduce((a, b) => a + b, 0) / v.length;
  return [[tt("Avg"), num(avg), avg, tt("Average steps a day.")], [tt("Max"), num(Math.max(...v)), "max"], ...wbGoalStats(values, goal, per, "step")];
}
const WB_STEPS = { key: "steps", label: tt("Steps"), unit: "", dec: 0, bars: true, barSize: 0.88, yMin: 0, icon: "steps" };
const wbAccent = () => cssVar("--m-cadence") || "#0d9488"; // steps: the cadence family

// Mixed: a column per day (its own group, x = the days with steps).
function wbDailySteps(days, headHtml, goal) {
  const values = days.map((d) => d.steps);
  return { x: { date: days.map((d) => wbMs(d.day) / 1000) }, kind: "date", xExact: (v) => wbDayLabel(isoDay(new Date(v * 1000))),
    series: [{ ...WB_STEPS, title: tt("Steps a day"), yTitle: tt("Steps"), color: wbAccent(), values, headHtml, goal: goal || null,
      tip: tt("Steps of each day; the dashed line: the step goal (Options)."),
      stats: [...wbStepStats(values, "days", goal), ...wbDayStats(days, "steps", 0, "", "steps",
        (dow) => ({ ranges: days.map((d, i) => (wbDow(d.day) === dow ? [i, i] : null)).filter(Boolean) }), tt("the * marked"))] }] };
}
// Weeks / Months of one year: the average day of each period.
function wbPeriodSteps(periods, by, headHtml, goal) {
  const values = periods.map((p) => wbAvg(p.days, (d) => d.steps));
  return { ...WB_STEPS, title: tt("Steps a day, by {0}", tt(by)), yTitle: tt("Steps a day"), color: wbAccent(), values, headHtml, goal: goal || null,
    tip: tt("Steps a day, on average over the {0}.", tt(by)),
    stats: [...wbStepStats(values, `${by}s`, goal), ...wbDayStats(periods.flatMap((p) => p.days), "steps", 0, "", tt("steps a day"),
      (dow) => ({ swap: [wbOfDay(periods, "steps", dow)] }), tt("each column shows the * of its {0} alone", tt(by)))] };
}

// Several years (Weeks / Months): a line per year over the weeks or months of the year, its
// average steps a day, as Statistics compares years (newest first, pills on the right).
function wbYearSteps(periods, by, headHtml, goal) {
  const n = by === "month" ? 12 : 53, xs = [...Array(n)].map((_, i) => i + 1);
  const years = [...new Set(periods.map((p) => p.year))].sort().reverse();
  const lines = years.map((y, k) => {
    const values = xs.map((no) => { const p = periods.find((q) => q.year === y && q.no === no); return p ? wbAvg(p.days, (d) => d.steps) : null; });
    return { label: y, values, color: yearColor(y) };
  });
  const tags = lines.map((l) => {
    const i = l.values.findLastIndex((v) => v != null);
    return { label: l.label, value: i >= 0 ? l.values[i] : null, i, color: l.color, text: i >= 0 ? num(l.values[i]) : "–" };
  });
  let top = null;
  for (const l of lines) l.values.forEach((v, i) => { if (v != null && (!top || v > top.v)) top = { v, i, l }; });
  const name = (i) => (by === "month" ? MONTHS[i] : tt("week {0}", i + 1));
  const stats = [...(top ? [[tt("Max"), num(top.v), { i: top.i, values: top.l.values, color: top.l.color }, tt("Most steps a day in one {0}: {1} in {2} {3}", tt(by), num(top.v), name(top.i), top.l.label)]] : []),
    ...(goal ? [[tt("Goal"), num(goal), { goal: true }, tt("The step goal (Options), the dashed line.")]] : []),
    ...wbDayStats(periods.flatMap((p) => p.days), "steps", 0, "", tt("steps a day"), (dow, avg) => ({
      swap: [xs.map(() => null), ...years.map((y) => xs.map((no) => { const p = periods.find((q) => q.year === y && q.no === no); return p ? wbOfDay([p], "steps", dow)[0] : null; }))],
      values: [avg], i: 0, // the pill at the height of its average
    }), tt("the lines show the * alone"))];
  return { x: { [by]: xs }, kind: by, series: [{ key: "steps-years", label: tt("Steps"), title: tt("Steps a day, by {0}", tt(by)), icon: "steps", yTitle: tt("Steps a day"), unit: "", dec: 0,
    multi: true, points: true, tagsInside: true, lines, tags, stats, yMin: 0, goal: goal || null, color: lines[0].color, headHtml,
    tip: tt("Steps a day on average in each {0}, one line per year.", tt(by)) }] };
}

// ---- floors, intensity minutes, calories: a column per week or month ---------------------

function wbBars(periods, by, goals, acts = []) {
  // a column at the middle of its period: the short last week of a year and the long first one
  // keep even gaps (columns are as wide as the smallest gap allows)
  const xs = periods.map((p) => Math.round((wbMs(p.from) + wbMs(p.to)) / 2 / 1000));
  const label = new Map(xs.map((x, i) => [x, periods[i].name])); // under the x axis: "Week 12 2026"
  const floors = periods.map((p) => wbAvg(p.days, (d) => d.floors));
  const intensity = periods.map((p) => { const v = wbAvg(p.days, (d) => d.intensity); return v == null ? null : v * 7; }); // the average day × 7
  const kcal = periods.map((p) => wbAvg(p.days, (d) => d.calories_active));
  const igoal = goals.intensity;
  // the activities under the intensity minutes: one icon per week or month, at its column (the
  // type done most often first), with their count; hovering marks the column
  const at = new Map(periods.flatMap((p, i) => p.days.map((d) => [d.day, xs[i]])));
  const freq = {};
  acts.forEach((a) => { freq[a.activity_type] = (freq[a.activity_type] || 0) + 1; });
  const marks = acts.filter((a) => at.has(a.day)).map((a) => ({ x: at.get(a.day), icon: typeIcon(a.activity_type, 13), href: `#/activity/${a.id}`, act: a }));
  const inPeriod = (x) => marks.filter((m) => m.x === x);
  const count = (m) => inPeriod(m.x).filter((o) => o.act.activity_type === m.act.activity_type).length;
  marks.sort((p, q) => p.x - q.x || count(q) - count(p) || (freq[q.act.activity_type] || 0) - (freq[p.act.activity_type] || 0));
  const stat = (vals, dec, unit) => {
    const v = vals.filter((x) => x != null);
    if (!v.length) return [];
    const avg = v.reduce((a, b) => a + b, 0) / v.length;
    return [[tt("Avg"), `${num(avg, dec)}${unit}`, avg], [tt("Max"), `${num(Math.max(...v), dec)}${unit}`, "max"]];
  };
  const per = `${by}s`;
  const days = periods.flatMap((p) => p.days);
  const dayStats = (key, dec, unit, word) => wbDayStats(days, key, dec, unit, word,
    (dow) => ({ swap: [wbOfDay(periods, key, dow)] }), tt("each column shows the * of its {0} alone", tt(by)));
  const series = [
    { key: "floors", label: tt("Floors"), title: tt("Floors a day, by {0}", tt(by)), yTitle: tt("Floors a day"), unit: "", dec: 1, color: "#93cf99", bars: true, barSize: 0.88, yMin: 0, values: floors,
      iconHtml: DAY_CONTENT.floors[2](), tip: tt("Floors climbed a day, on average over the {0} (about 3 m of ascent each).", tt(by)),
      goal: goals.floors || null, stats: [...stat(floors, 1, ""), ...wbGoalStats(floors, goals.floors, per, "floor"), ...dayStats("floors", 1, "", tt("floors a day"))] },
    { key: "intensity", label: tt("Intensity minutes"), title: `${tt("Intensity minutes a week")}${by === "week" ? "" : tt(", by month")}`, yTitle: tt("Intensity"), unit: "min", dec: 0, color: "#f5b27f", bars: true, barSize: 0.88, yMin: 0, values: intensity,
      iconHtml: DAY_CONTENT.intensity[2](), tip: tt("Moderate minutes plus vigorous minutes counted twice, as Garmin counts them: the average day of the period × 7."),
      marks, marksPerX: true, marksTip, onMarks: marksPopup, goal: igoal || null, stats: [...stat(intensity, 0, " min"), ...wbGoalStats(intensity, igoal, per, tt("weekly intensity"), " min")] },
    { key: "calories", label: tt("Active calories"), title: tt("Active calories a day, by {0}", tt(by)), yTitle: tt("Active calories"), unit: "kcal", dec: 0, color: "#e99bbf", bars: true, barSize: 0.88, yMin: 0, values: kcal,
      icon: "active_calories", tip: tt("Calories burned by moving, without the resting (BMR) part; a day on average over the {0}.", tt(by)),
      stats: [...stat(kcal, 0, " kcal"), ...dayStats("calories_active", 0, " kcal", tt("kcal a day"))] },
  ].filter((s) => s.values.some((v) => v != null));
  return { x: { date: xs }, kind: "date", series, xExact: (v) => label.get(v) || "" };
}

// ---- Body -----------------------------------------------------------------------------------
// On top: a silhouette (a quarter of the width) filled with the layers of the last full body
// composition, beside it the weight with its trend (and the weight goal); under them,
// the whole width, the layers as a share of the weight (stacked, fat at the bottom; a click on a
// layer's pill hides it, so e.g. fat alone can be compared; the fat goal dashed). X-axis: every
// weigh-in, or the average of each week or month.

const WB_LAYERS = [ // bottom to top
  ["fat", tt("Fat"), "#f5b041"],
  ["muscle", tt("Muscle"), "#26a69a"],
  ["bone", tt("Bone"), "#9fb3c8"],
  ["other", tt("Other"), "#4f8ff0"],
];
// The layers drawn (the silhouette and the chart): "other" (the rest of the weight) is left out
const WB_CHART_LAYERS = WB_LAYERS.filter(([k]) => k !== "other");
// Weight › Additional series: [key, label]; on their own y axis on the right
const WB_EXTRA = [["", tt("None")], ["load", tt("Training load")]];
const WB_LOAD = "#7c5cd6";
const WB_WEIGHT = "#8195b5", WB_WEIGHT_AVG = "#8195b5" /* the trend: the same steel, dashed */, WB_GOAL_GREY = "#8d99ae";
// The weight's trend counts a neighbourhood of the shown span / WB_TREND_PARTS days, at least
// WB_TREND_MIN days
const WB_TREND_PARTS = 16, WB_TREND_MIN = 10;
const WB_SCALE_ICON = `<svg class="tb-metric-icon" viewBox="0 0 24 24" width="18" height="18" style="--tb-metric-size:18px;color:var(--m-energy)" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="4" ${iconLine()}/><path d="M8 9.5a5 5 0 0 1 8 0" ${iconLine()}/><path d="m12 11 1.6-2.4" ${iconLine(1.8)}/></svg>`;

// The layers of a weigh-in in kg (fat from its share, the rest is what fat, muscle and bone
// leave); null without a full composition.
function wbLayersKg(r) {
  if (r?.fat_pct == null || !r.weight) return null;
  const fat = (r.weight * r.fat_pct) / 100, muscle = r.muscle_kg || 0, bone = r.bone_kg || 0;
  return { fat, muscle, bone, other: Math.max(0, r.weight - fat - muscle - bone) };
}

// Points of the charts: every weigh-in, or the average of each week or month (each value over
// the weigh-ins that have it). { x (unix s), label, weight, fat_pct, muscle_kg, bone_kg, … }
function wbBodyPoints(items, by) {
  const keys = ["weight", "fat_pct", "water_pct", "muscle_kg", "bone_kg", "bmi"];
  if (by === "day") {
    return items.map((r) => ({ ...r, x: Date.parse(r.ts) / 1000, label: `${wbDayLabel(r.day)} ${r.ts.slice(11, 16)}` }));
  }
  return wbPeriods(items, by).map((p) => ({
    ...Object.fromEntries(keys.map((k) => [k, wbAvg(p.days, (d) => d[k])])),
    x: Math.round((wbMs(p.from) + wbMs(p.to)) / 2 / 1000), label: p.name, n: p.days.length,
  }));
}

// The trend at every point with a value: a straight line fitted to the weigh-ins around it, the
// near ones counting most (Gaussian weights, width h days) - so the wider the period, the smoother
// the line, and its end does not lag behind (as a moving average does). Where the weigh-ins around
// a point bunch together, the slope is held back and the line stays near their mean.
// { values, days: h }
function wbTrend(xs, values) {
  const pts = xs.map((x, i) => [x / 86400, values[i]]).filter(([, v]) => v != null);
  const h = pts.length ? Math.max(WB_TREND_MIN, (pts[pts.length - 1][0] - pts[0][0]) / WB_TREND_PARTS) : WB_TREND_MIN;
  return { days: h, values: xs.map((x, i) => {
    if (values[i] == null) return null;
    let w0 = 0, w1 = 0, w2 = 0, v0 = 0, v1 = 0;
    for (const [d, v] of pts) {
      const u = d - x / 86400;
      if (Math.abs(u) > 4 * h) continue;
      const w = Math.exp(-0.5 * (u / h) ** 2);
      w0 += w; w1 += w * u; w2 += w * u * u; v0 += w * v; v1 += w * u * v;
    }
    const slope = (w0 * v1 - w1 * v0) / (w0 * w2 - w1 * w1 + (w0 * h / 4) ** 2);
    return (v0 - slope * w1) / w0;
  }) };
}

// The training load of a point: the moving average of the daily load (Fitness) over the 30 days
// up to its day (a week or month: up to its last day).
const WB_LOAD_DAYS = 30;
function wbLoadOf(loads, p, by) {
  const end = by === "day" ? p.x : wbMs(p.to) / 1000;
  let sum = 0;
  for (let k = 0; k < WB_LOAD_DAYS; k++) sum += loads[isoDay(new Date((end - k * 86400) * 1000))] || 0;
  return sum / WB_LOAD_DAYS;
}

function wbBody(box, data, by, redraw) {
  WB_GROUPS.forEach((g) => g.destroy());
  WB_GROUPS = [];
  const goals = wbGoals();
  if (!data.items.length && !data.last) {
    box.innerHTML = `<div class="card">${hint(tt("No weigh-ins yet: they come from a scale's FIT files (e.g. Garmin Index) in the import folder."))}</div>`;
    return;
  }
  const extra = data.fitness?.length && TAB.wbBodyExtra === "load" ? "load" : "";
  let pts = wbBodyPoints(data.items, by);
  if (by !== "day") { // the periods' first and last day (for the load)
    const per = wbPeriods(data.items, by);
    pts = pts.map((p, i) => ({ ...p, from: per[i].from, to: per[i].to }));
  }
  // two columns: the silhouette over the tiles | the weight over the composition (one width)
  box.innerHTML = `<div class="wb-body-grid"><div class="card wb-figure" data-wb-fig></div><div class="wb-weight" data-wb-weight></div>
    <div class="wb-tiles" data-wb-tiles></div><div class="wb-lwrap" data-wb-layers></div></div>`;
  wbTiles(box.querySelector("[data-wb-tiles]"), data);
  const figEl = box.querySelector("[data-wb-fig]");
  wbFigure(figEl, data.last_full, data.last, goals.fat);
  let weight = null;
  // with an additional series by weigh-in: a point every day (the weigh-ins on theirs), so the
  // series runs on between the weigh-ins
  let wpts = pts;
  if (extra && by === "day" && pts.length) {
    const byDay = new Map();
    pts.forEach((p) => { const d = p.ts.slice(0, 10); byDay.set(d, [...(byDay.get(d) || []), p]); });
    wpts = [];
    for (let t = wbMs(pts[0].ts.slice(0, 10)); t <= wbMs(pts[pts.length - 1].ts.slice(0, 10)); t += DAY) {
      const d = isoDay(new Date(t)), on = byDay.get(d);
      wpts.push({ x: t / 1000 + 43200, label: wbDayLabel(d), weight: on ? wbAvg(on, (q) => q.weight) : null, day: d });
    }
  }
  // (on such a day axis a composition stands on its day's point, as the weight does)
  const comp = pts.filter((p) => wbLayersKg(p)).map((p) => (wpts === pts ? p : { ...p, x: wbMs(p.ts.slice(0, 10)) / 1000 + 43200 }));
  // the composition first: its pill column sets the width of the weight chart's pills
  const layers = wbLayersChart(box.querySelector("[data-wb-layers]"), comp, by, goals.fat,
    (x) => weight?.hover(x == null ? null : wpts.findIndex((p) => p.x === x)));
  const lRow = box.querySelector(".wb-layers .chart-row");
  const mark = (k) => { // a layer pointed at on the figure or its pill: marked on both
    figEl.querySelector(".wb-fig-svg")?.classList.toggle("marking", !!k);
    figEl.querySelectorAll("[data-fig-layer]").forEach((x) => x.classList.toggle("mark", x.dataset.figLayer === k));
    layers.mark(k);
  };
  // the layer chosen alone (a click on its pill or on the figure) stays marked on the figure
  const rest = () => mark(TAB.wbLayerOnly || null);
  figEl.querySelectorAll("[data-fig-layer]").forEach((x) => {
    x.onmouseenter = () => mark(x.dataset.figLayer);
    x.onmouseleave = rest;
    x.onclick = () => box.querySelector(`.wb-layers [data-layer="${x.dataset.figLayer}"]`)?.click(); // as its pill
  });
  box.querySelectorAll(".wb-layers [data-layer]").forEach((x) => {
    x.onmouseenter = () => mark(x.dataset.layer);
    x.onmouseleave = rest;
    x.addEventListener("click", () => setTimeout(rest));
  });
  rest();
  const shared = { tagW: lRow ? Math.ceil(Math.max(0, ...[...lRow.querySelectorAll(".chart-stat")].map((x) => x.getBoundingClientRect().width))) : 0 };
  if (!wpts.length) box.querySelector("[data-wb-weight]").innerHTML = `<div class="card">${hint(tt("No weigh-in in this period."))}</div>`;
  if (wpts.length) {
    const xs = wpts.map((p) => p.x), values = wpts.map((p) => p.weight);
    const { values: trend, days: trendDays } = wbTrend(xs, values);
    const lines = [{ label: tt("Trend"), values: trend, color: WB_WEIGHT_AVG, dash: [7, 4] },
      ...(goals.weight ? [{ label: tt("Goal"), values: xs.map(() => goals.weight), color: WB_GOAL_GREY, dash: [3, 4] }] : []),
      ...(extra === "load" ? [{ label: tt("Training load"), values: wpts.map((p) => wbLoadOf(data.loads, by === "day" ? { x: p.x - 43200 } : p, by)), color: WB_LOAD, axis: "right",
        axisTitle: tt("Load, {0}-day average", WB_LOAD_DAYS), fill: true, fmt: (v) => num(v) }] : [])];
    const last = values.findLastIndex((v) => v != null), first = values.findIndex((v) => v != null);
    const change = Math.round((trend[last] - trend[first]) * 10) / 10 || 0;
    // pills on the right at the height of their value (as Fitness): the latest weight, the
    // trend at its end, the goal
    const label0 = (i) => wpts[i].label;
    const tags = [{ label: tt("Weight"), value: values[last], i: last, color: WB_WEIGHT, text: `${num(values[last], 1)} kg` },
      { label: tt("Trend"), value: trend[last], i: last, values: trend, color: WB_WEIGHT_AVG, text: `${num(trend[last], 1)} kg`,
        tip: tt("Trend at the last weigh-in: {0} kg; over the period {1}{2} kg", num(trend[last], 1), change > 0 ? "+" : "", num(change, 1)) },
      ...(goals.weight ? [{ label: tt("Goal"), value: goals.weight, color: WB_GOAL_GREY, text: `${num(goals.weight, 1)} kg` }] : [])];
    // Max and Min: pills at their heights among the others; hovering marks the weigh-in
    let hi = -1, lo = -1;
    values.forEach((v, i) => { if (v != null && (hi < 0 || v > values[hi])) hi = i; if (v != null && (lo < 0 || v < values[lo])) lo = i; });
    const stats = hi < 0 ? [] : [
      [tt("Max"), `${num(values[hi], 1)} kg`, { i: hi, values, color: WB_WEIGHT }, tt("Highest weight: {0} kg, {1}", num(values[hi], 1), label0(hi))],
      [tt("Min"), `${num(values[lo], 1)} kg`, { i: lo, values, color: WB_WEIGHT }, tt("Lowest weight: {0} kg, {1}", num(values[lo], 1), label0(lo))]];
    const label = new Map(wpts.map((p) => [p.x, p.label]));
    const head = badgeHtml("wb-extra", tt("Additional series"), WB_EXTRA.find(([k]) => k === extra)[1], { panel: `<div class="opt-panel">${pickList("wb-extra", WB_EXTRA, extra)}</div>`, right: true });
    weight = chartGroup(box.querySelector("[data-wb-weight]"), { x: { date: xs }, kind: "date", xExact: (v) => label.get(v) || "", shared,
      series: [{ key: "weight", label: tt("Weight"), title: tt("Weight"), yTitle: tt("Weight"), unit: "kg", dec: 1, color: WB_WEIGHT, values, points: true, height: 330,
        iconHtml: WB_SCALE_ICON, lines, tags, stats, headHtml: `<div class="badges">${head}</div>`,
        tip: `${tt("{0}. Trend: the general direction without the day-to-day ups and downs (the weigh-ins within about {1} days count most; a longer period gives a smoother line).", by === "day" ? tt("Every weigh-in") : tt("Average weight of each {0}", tt(by)), num(trendDays))}${extra ? ` ${tt("Training load (right axis): the daily load, moving average of the last {0} days.", WB_LOAD_DAYS)}` : ""}` }],
      onDraw: () => layers.setAxis(weight?.xAxis), // one x axis: its range, edges and ticks, also zoomed or resized
      onHover: (i) => layers.show(i == null ? null : comp.find((p) => Math.abs(p.x - xs[i]) < 43200)?.x ?? null) });
    WB_GROUPS.push(weight);
    const card = box.querySelector("[data-wb-weight]");
    bindBadges(card);
    card.querySelectorAll('[data-pick="wb-extra"]').forEach((b) => b.onclick = () => { TAB.wbBodyExtra = b.dataset.value; document.onclick?.(); redraw(); });
  }
  if (lRow) {
    const w = Math.ceil(shared.tagW || 0);
    if (w) lRow.style.setProperty("--side-w", `${w}px`);
  }
}

// The tiles under the silhouette (the activity's tile style), together as high as the
// composition: the latest value of the period large, a word on it, and a bar from the period's
// lowest to its highest with the latest value marked. VO2 max: running and cycling side by side.
const WB_BMI_CLASSES = [[18.5, tt("Underweight")], [25, tt("Normal weight")], [30, tt("Overweight")], [Infinity, tt("Obese")]];
function wbTiles(el, data) {
  const pick = (list, key, better) => list.reduce((b, x) => (!b || better(x[key], b[key]) ? x : b), null);
  // one value of a tile: { key, list (with `day`, oldest first), fmt, note, color }
  const value = ({ key, list, fmt, note, color }) => {
    const hi = pick(list, key, (a, b) => a > b), lo = pick(list, key, (a, b) => a < b), last = list[list.length - 1];
    const pos = hi[key] > lo[key] ? ((last[key] - lo[key]) / (hi[key] - lo[key])) * 100 : 50;
    return `<div class="wb-tile-part"${color ? ` style="--c:${color}"` : ""}>
      <div class="wb-tile-main"><span class="wb-tile-value">${fmt(last[key])}</span><span class="wb-tile-note">${typeof note === "function" ? note(last[key]) : note}</span></div>
      <div class="wb-tile-range">
        <div class="wb-tile-bar"><i style="left:${pos.toFixed(1)}%"></i></div>
        <div class="wb-tile-ends"><span data-tip="${esc(tt("Lowest in the period: {0}", wbShort(lo.day)))}"><small>min</small> ${fmt(lo[key])}</span><span data-tip="${esc(tt("Highest in the period: {0}", wbShort(hi.day)))}"><small>max</small> ${fmt(hi[key])}</span></div>
      </div></div>`;
  };
  const tile = (title, icon, color, tip, parts) => `<div class="card wb-tile" style="--c:${color}">
      <h3 class="tile-title" data-tip="${esc(tip)}">${icon}<span>${title}</span></h3>
      <div class="wb-tile-parts">${parts.map(value).join("")}</div></div>`;
  let html = "";
  const bmi = data.items.filter((r) => r.bmi != null);
  if (bmi.length) {
    html += tile("BMI", WB_SCALE_ICON, "#4f8ff0",
      tt("Body mass index of the last weigh-in in the period (the scale's): weight ÷ height². The bar runs from the period's lowest to its highest."),
      [{ key: "bmi", list: bmi, fmt: (v) => num(v, 1), note: (v) => WB_BMI_CLASSES.find(([lim]) => v < lim)[1] }]);
  }
  const sports = [["run", tt("Running")], ["ride", tt("Cycling")]].map(([g, label]) => ({ key: "vo2", note: label, color: VO2_COLORS[g], fmt: (v) => num(v),
    list: (data.fitness || []).filter((d) => d.date >= data.from && d.date <= data.to && d[`vo2_${g}`] != null)
      .map((d) => ({ day: d.date, vo2: d[`vo2_${g}`] })) })).filter((s) => s.list.length);
  // Garmin's fitness age takes the tile of VO2 max; without it, VO2 max stays
  const aged = (data.fitness || []).filter((d) => d.date >= data.from && d.date <= data.to && d.fitness_age != null);
  if (aged.length) html += wbAgeTile(aged, data.age);
  else if (sports.length) {
    html += tile("VO2 max", ICON_VO2.replace("<svg", '<svg class="tb-metric-icon" width="18" height="18" style="color:var(--m-breath)"'), sports[0].color,
      tt("VO2 max the watch estimated (ml/kg/min), running and cycling apart: the latest estimate in the period. The bar runs from the period's lowest to its highest."),
      sports);
  }
  el.innerHTML = html;
}

// Fitness age: the latest value large, how it compares with the person's age, and a scale with
// the fitness age, the age within reach and the real age on it.
function wbAgeTile(aged, age) {
  const last = aged[aged.length - 1], now = last.fitness_age, goal = last.fitness_age_goal;
  const marks = [["now", tt("Fitness age"), now], ["goal", tt("Achievable"), goal], ["age", tt("Your age"), age]].filter(([, , v]) => v != null);
  const lo = Math.floor(Math.min(...marks.map((m) => m[2])) - 3), hi = Math.ceil(Math.max(...marks.map((m) => m[2])) + 3);
  const at = (v) => (((v - lo) / (hi - lo)) * 100).toFixed(1);
  const diff = age != null ? age - now : null;
  const word = diff == null ? "years" : Math.abs(diff) < 0.5 ? tt("your age") : tt("{0} years {1} than you", num(Math.abs(diff), 0), diff > 0 ? tt("younger") : tt("older"));
  return `<div class="card wb-tile wb-age" style="--c:${AGE_COLOR}">
    <h3 class="tile-title" data-tip="${esc(tt("Garmin's fitness age on {0}: the age your body performs like. Lower is younger.", wbShort(last.date)))}">${ICON_AGE.replace("<svg", `<svg class="tb-metric-icon" width="18" height="18" style="color:${AGE_COLOR}"`)}<span>${tt("Fitness age")}</span></h3>
    <div class="wb-age-main"><b>${num(now, 0)}</b><span>${word}</span></div>
    <div class="wb-age-scale" data-tip="${esc(marks.map(([, label, v]) => `${label}: ${num(v, 1)}`).join("\n"))}">${marks.map(([k, , v]) => `<i class="wb-age-${k}" style="left:${at(v)}%"></i>`).join("")}</div></div>`;
}

// Front-view silhouettes. The outline runs from the top of the head to the inseam and is mirrored.
// Both figures span 7–298 so the same scale can fill them with the measured composition layers.
const WB_FIGURES = {
  male: {
    half: [
      [[71, 7], [78, 13], [76, 22]], [[79, 24], [77, 30], [73, 33]], [[72, 38], [70, 41], [67, 43]],
      [[67, 48], [68, 51], [72, 53]], [[77, 56], [85, 56], [90, 59]], [[96, 62], [99, 70], [99, 80]],
      [[99, 93], [98, 102], [101, 112]], [[105, 124], [103, 137], [103, 145]], [[103, 150], [107, 156], [107, 160]],
      [[107, 165], [105, 170], [103, 172]], [[101, 173], [100, 171], [100, 168]], [[100, 165], [100, 162], [99, 161]],
      [[98, 163], [96, 165], [95, 164]], [[94, 162], [96, 156], [96, 152]], [[96, 146], [92, 133], [90, 124]],
      [[88, 113], [88, 103], [86, 95]], [[83, 86], [83, 86], [82, 89]], [[82, 104], [79, 116], [79, 125]],
      [[80, 138], [84, 146], [84, 160]], [[86, 177], [82, 200], [78, 216]], [[76, 224], [80, 233], [79, 244]],
      [[78, 259], [74, 275], [74, 282]], [[74, 287], [80, 289], [81, 294]], [[82, 298], [77, 298], [72, 298]],
      [[68, 298], [64, 297], [64, 294]], [[64, 289], [65, 285], [65, 279]], [[65, 267], [63, 254], [64, 242]],
      [[65, 231], [65, 226], [64, 218]], [[63, 205], [62, 190], [62, 177]], [[62, 172], [62, 170], [60, 170]],
    ],
    hair: "M45 25Q49 22 49 18C54 19 58 16 60 13C64 17 69 18 72 19Q72 23 75 25M49 15Q53 11 59 10M63 10q5 1 8 4",
    contours: "M46 51q5 0 11 5m17-5q-5 0-11 5M41 63q-7 5-9 13m47-13q7 5 9 13M44 219q4 4 8 0m24 0q-4 4-8 0",
  },
  female: {
    half: [
      [[71, 7], [77, 13], [77, 23]], [[78, 28], [75, 31], [72, 33]], [[71, 37], [69, 40], [65, 43]],
      [[65, 48], [66, 51], [70, 53]], [[74, 55], [82, 56], [86, 59]], [[91, 62], [94, 69], [94, 78]],
      [[94, 91], [94, 102], [97, 111]], [[100, 121], [99, 136], [100, 145]], [[100, 150], [103, 154], [103, 159]],
      [[104, 163], [102, 168], [100, 170]], [[98, 172], [97, 170], [97, 167]], [[97, 164], [97, 162], [96, 160]],
      [[95, 162], [93, 164], [92, 163]], [[91, 161], [93, 155], [93, 151]], [[94, 143], [89, 133], [87, 124]],
      [[85, 114], [86, 104], [83, 94]], [[81, 86], [80, 82], [79, 86]], [[81, 100], [76, 110], [76, 122]],
      [[76, 133], [82, 139], [85, 151]], [[91, 173], [85, 194], [79, 215]], [[77, 224], [81, 232], [80, 243]],
      [[79, 258], [74, 272], [74, 282]], [[74, 287], [79, 291], [80, 295]], [[80, 298], [75, 298], [71, 298]],
      [[67, 298], [64, 297], [64, 294]], [[64, 289], [65, 284], [65, 279]], [[65, 266], [63, 254], [64, 242]],
      [[65, 233], [66, 227], [65, 218]], [[63, 205], [62, 193], [62, 181]], [[62, 176], [62, 174], [60, 174]],
    ],
    hair: "M44 24C50 22 54 18 56 13C60 18 66 21 73 23C74 31 70 36 70 43M56 10Q66 10 72 17M53 12q-5 2-7 7M43 23C40 30 43 34 41 39Q38 47 44 51M47 29c-3 6 1 10-1 16M77 23c4 7 0 11 3 17q4 8-2 13M74 32c3 5-1 10 1 16",
    contours: "M47 52q5 0 10 5m16-5q-5 0-10 5M39 64q-4 4-6 10m48-10q4 4 6 10M44 219q4 4 8 1m24-1q-4 4-8 1",
  },
};
// The outline as one path: down the right half, back up the left half (mirrored, reversed).
function wbFigurePath({ half }) {
  const start = [60, 7];
  const m = ([x, y]) => `${120 - x} ${y}`, pt = ([x, y]) => `${x} ${y}`;
  const ends = [start, ...half.map((c) => c[2])];
  let d = `M${pt(start)}`;
  for (const [a, b, e] of half) d += `C${pt(a)} ${pt(b)} ${pt(e)}`;
  for (let i = half.length - 1; i >= 0; i--) d += `C${m(half[i][1])} ${m(half[i][0])} ${m(ends[i])}`;
  return `${d}Z`;
}

// The silhouette: the last full body composition, its layers filling the figure from the feet up
// in their share of the weight (fat at the bottom), a soft light across it; the fat goal dashed.
function wbFigure(el, full, last, fatGoal) {
  const r = full || last;
  if (!r) { el.innerHTML = hint(tt("No weigh-in yet.")); return; }
  const kg = wbLayersKg(full);
  const fig = WB_FIGURES[person(CURRENT)?.sex === "female" ? "female" : "male"];
  const TOP = 7, FEET = 298, H = FEET - TOP;
  const outline = wbFigurePath(fig);
  let y = FEET;
  const layers = kg ? WB_LAYERS.filter(([k]) => k !== "other").map(([k, label, color]) => { // the rest stays empty
    const h = (kg[k] / full.weight) * H;
    y -= h;
    return `<rect class="wb-fig-layer" data-fig-layer="${k}" x="0" y="${y.toFixed(2)}" width="120" height="${(h + 0.3).toFixed(2)}" fill="${color}" data-tip="${esc(tt("{0}: {1} kg · {2} % of {3} kg", tt(label), num(kg[k], 1), num((kg[k] / full.weight) * 100, 1), num(full.weight, 1)))}"/>`
      + (y > TOP + 1 ? `<line x1="0" x2="120" y1="${y.toFixed(2)}" y2="${y.toFixed(2)}" class="wb-fig-sep"/>` : "");
  }).join("") : `<rect x="0" y="0" width="120" height="300" fill="${WB_WEIGHT}"><title>${tt("Weight {0} kg", num(r.weight, 1))}</title></rect>`;
  const goalY = kg && fatGoal ? FEET - (fatGoal / 100) * H : null;
  el.innerHTML = `<div class="card-head"><h3 class="chart-title">${WB_SCALE_ICON}<span>${tt("Body composition")}</span></h3><span class="spacer"></span><span class="wb-fig-date">${(r.ts || "").slice(0, 10) ? wbShort(r.ts.slice(0, 10)) : ""}</span></div>
    <div class="wb-fig-box"><svg class="wb-fig-svg" viewBox="0 0 120 306" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      <defs>
        <clipPath id="wb-fig-clip"><path d="${outline}"/></clipPath>
        <linearGradient id="wb-fig-light" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stop-color="#000" stop-opacity=".10"/><stop offset=".38" stop-color="#fff" stop-opacity=".30"/>
          <stop offset=".62" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".14"/>
        </linearGradient>
        <radialGradient id="wb-fig-floor"><stop offset="0" stop-color="#000" stop-opacity=".22"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>
      </defs>
      <ellipse cx="60" cy="300" rx="34" ry="4.5" fill="url(#wb-fig-floor)"/>
      <g clip-path="url(#wb-fig-clip)"><rect x="0" y="0" width="120" height="300" class="wb-fig-rest" data-tip="${esc(kg ? tt("The rest of the weight (organs, skin, water outside the muscles): {0} kg", num(kg.other, 1)) : tt("Weight {0} kg; no body composition measured", num(r.weight, 1)))}"/>${layers}<rect x="0" y="0" width="120" height="300" fill="url(#wb-fig-light)" pointer-events="none"/></g>
      <path d="${fig.hair}" class="wb-fig-hair"/>
      <path d="${outline}" class="wb-fig-outline"/><path d="${fig.contours}" class="wb-fig-contours"/>
      ${goalY != null ? `<line class="wb-fig-goal" x1="8" x2="112" y1="${goalY.toFixed(1)}" y2="${goalY.toFixed(1)}"><title>${tt("Body fat goal: {0} %", num(fatGoal, 1))}</title></line>` : ""}
    </svg></div>`;
}

// The layers as a share of the weight, stacked (fat at the bottom), over time: SVG in the chart
// card style (framed plot, dashed grid, axis titles); pills on the right with the latest share.
// A click on a pill leaves that layer alone: its own share as a line (no fill), the y range from
// its values; a click on it again brings all back. The x axis is the weight chart's (setAxis), so a
// date stands at the same place on both. Returns { show(x | null), mark(layer | null), setAxis(axis) }.
function wbLayersChart(el, pts, by, fatGoal, onHover) {
  if (!pts.length) {
    el.innerHTML = `<div class="card">${hint(tt("No body composition in this period: only scales that measure it (fat, muscle, bone) fill this chart."))}</div>`;
    return { show() {}, mark() {}, setAxis() {} };
  }
  const only =() => WB_CHART_LAYERS.find(([k]) => k === TAB.wbLayerOnly)?.[0] || null; // the layer shown alone
  const pct = pts.map((p) => { const kg = wbLayersKg(p); return Object.fromEntries(WB_LAYERS.map(([k]) => [k, (kg[k] / p.weight) * 100])); });
  const last = pct[pct.length - 1];
  const tip = tt("Each layer's share of the weight: fat (from the scale's fat %), muscle and bone (the scale's kg), stacked with fat at the bottom. Click a pill to see that layer alone.");
  el.innerHTML = `<div class="card wb-layers">
      <div class="card-head"><h3 class="chart-title" data-tip="${esc(tip)}">${WB_SCALE_ICON}<span>${tt("Composition")}${by === "day" ? "" : tt(", by {0}", tt(by))}</span></h3></div>
      <div class="chart-row">
        <div class="wb-layers-plot" data-wb-lplot><div class="wb-tip" hidden></div></div>
        <div class="chart-stats wb-lpills">${[...WB_CHART_LAYERS].reverse().map(([k, label, color]) => `<div class="chart-stat wb-layer${only() && only() !== k ? " off" : ""}" data-layer="${k}" data-tip="${esc(tt("{0}: {1} % of the weight at the last weigh-in · click to show it alone (again: all)", tt(label), num(last[k], 1)))}"><span class="chart-stat-label">${label}</span><span class="chart-ribbon" style="--c:${color}">${num(last[k], 1)} %</span></div>`).join("")}</div>
      </div></div>`;
  const plot = el.querySelector("[data-wb-lplot]"), tipEl = plot.querySelector(".wb-tip");
  let hoverX = null, axis = null, marked = null, Hh = 380; // its height: the grip changes it
  const geo = {};
  const inView = (x) => x >= axis.min && x <= axis.max;
  const paint = () => {
    if (!axis) return; // the weight chart is not drawn yet
    const W = plot.clientWidth, T = 8, B = 34;
    const L = axis.left, pw = Math.max(1, axis.right - axis.left), ph = Hh - T - B;
    const one = only(), vis = WB_CHART_LAYERS.filter(([k]) => !one || k === one);
    // the y range from the data: from just under the lowest boundary of the layers to just over
    // the highest; one layer: its own values
    const bounds = pct.map((p) => { let a = 0; return vis.map(([k]) => (a += p[k])); });
    const showGoal = fatGoal && vis.some(([k]) => k === "fat");
    const inner = bounds.flat();
    const lo0 = Math.min(...inner, showGoal ? fatGoal : Infinity), hi0 = Math.max(...inner, showGoal ? fatGoal : -Infinity);
    const pad = Math.max(one ? 0.3 : 1, (hi0 - lo0) * 0.12);
    const step = niceStep(Math.max(one ? 0.2 : 0.5, hi0 - lo0 + 2 * pad) / 6);
    const bottom = Math.max(0, Math.floor((lo0 - pad) / step) * step), top = Math.min(100, Math.ceil((hi0 + pad) / step) * step);
    const span = axis.max - axis.min;
    const X = (x) => L + (span > 0 ? ((x - axis.min) / span) * pw : pw / 2), Y = (v) => T + ph - ((v - bottom) / (top - bottom)) * ph;
    Object.assign(geo, { X, L, pw });
    const parts = [];
    for (let v = bottom; v <= top + 1e-9; v += step) {
      if (v > bottom && v < top) parts.push(`<line class="wb-row-line" x1="${L}" x2="${L + pw}" y1="${Y(v)}" y2="${Y(v)}"/>`);
      parts.push(`<text class="wb-tick" x="${L - 5}" y="${Y(v)}" text-anchor="end" dominant-baseline="central">${num(v, step < 1 ? 1 : 0)}</text>`);
    }
    parts.push(`<clipPath id="wb-lclip"><rect x="${L}" y="${T}" width="${pw}" height="${ph}"/></clipPath><g clip-path="url(#wb-lclip)">`);
    // one layer: its line; all: the stacked areas, bottom up
    if (one) {
      const color = vis[0][2], line = pct.map((p, i) => `${X(pts[i].x).toFixed(1)},${Y(p[one]).toFixed(1)}`);
      parts.push(`<polyline points="${line.join(" ")}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linejoin="round"/>`);
      pct.forEach((p, i) => parts.push(`<circle cx="${X(pts[i].x).toFixed(1)}" cy="${Y(p[one]).toFixed(1)}" r="2.6" fill="${color}"/>`));
    }
    let base = pct.map(() => 0);
    for (const [k, , color] of one ? [] : vis) {
      const upper = pct.map((p, i) => base[i] + p[k]);
      const fwd = upper.map((v, i) => `${X(pts[i].x).toFixed(1)},${Y(v).toFixed(1)}`);
      const back = base.map((v, i) => `${X(pts[i].x).toFixed(1)},${Y(v).toFixed(1)}`).reverse();
      const dim = marked && marked !== k;
      parts.push(`<polygon points="${[...fwd, ...back].join(" ")}" fill="${color}" fill-opacity="${dim ? 0.18 : 0.85}"/>`);
      parts.push(`<polyline points="${fwd.join(" ")}" fill="none" stroke="${color}" stroke-width="1.5"/>`);
      base = upper;
    }
    parts.push("</g>");
    // the pills at the height of their layer's top at the last point; one layer alone: its pill at
    // the line's end, Max and Min at theirs (the points marked), the other layers' pills at the
    // bottom of the column (to pick another)
    const pills = el.querySelector(".wb-lpills");
    pills.style.height = `${Hh}px`;
    pills.querySelectorAll(".wb-lext").forEach((x) => x.remove());
    const n = pct.length - 1, at = (v) => Y(Math.min(top, Math.max(bottom, v))) - 22; // the ribbon's middle on the value
    let acc = 0;
    const want = [], rest = [];
    for (const [k] of WB_CHART_LAYERS) {
      acc += pct[n][k];
      const pill = pills.querySelector(`[data-layer="${k}"]`);
      if (one && k !== one) rest.push(pill);
      else want.push({ pill, y: at(one ? pct[n][k] : acc) });
    }
    if (one) {
      const color = vis[0][2], vals = pct.map((p) => p[one]);
      const iMax = vals.indexOf(Math.max(...vals)), iMin = vals.indexOf(Math.min(...vals));
      for (const [label, i] of [[tt("Max"), iMax], [tt("Min"), iMin]]) {
        pills.insertAdjacentHTML("beforeend", `<div class="chart-stat wb-lext" data-tip="${esc(`${label}: ${num(vals[i], 1)} %, ${pts[i].label}`)}"><span class="chart-stat-label">${label}</span><span class="chart-ribbon" style="--c:${color}">${num(vals[i], 1)} %</span></div>`);
        want.push({ pill: pills.lastElementChild, y: at(vals[i]) });
        parts.push(`<circle cx="${X(pts[i].x).toFixed(1)}" cy="${Y(vals[i]).toFixed(1)}" r="5" fill="${color}" stroke="var(--surface)" stroke-width="2"/>`);
      }
    }
    const placed = want.sort((p, q) => p.y - q.y);
    for (let i = 1; i < placed.length; i++) placed[i].y = Math.max(placed[i].y, placed[i - 1].y + 34); // never overlapping
    const low = Hh - 36 - rest.length * 34, over = placed.length ? placed[placed.length - 1].y - low : 0;
    if (over > 0) placed.forEach((w) => { w.y -= over; });
    placed.forEach((w) => { w.pill.style.top = `${Math.max(0, w.y)}px`; });
    rest.forEach((pill, k) => { pill.style.top = `${Hh - 36 - (rest.length - 1 - k) * 34}px`; });
    if (showGoal) parts.push(`<line class="wb-goal-line" x1="${L}" x2="${L + pw}" y1="${Y(fatGoal)}" y2="${Y(fatGoal)}"/><text class="wb-goal-text" x="${L + pw - 4}" y="${Y(fatGoal) - 4}" text-anchor="end">${tt("Fat goal {0} %", num(fatGoal, 1))}</text>`);
    parts.push(`<rect class="wb-frame" x="${L}" y="${T}" width="${pw}" height="${ph}"/>`);
    // x axis: the weight chart's own ticks
    for (const [t, label] of axis.ticks) {
      const px = X(t);
      parts.push(`<line class="wb-frame" x1="${px}" x2="${px}" y1="${T + ph}" y2="${T + ph + 3}"/>`);
      String(label).split("\n").forEach((s, k) => parts.push(`<text class="wb-tick" x="${px}" y="${T + ph + 13 + 12 * k}" text-anchor="middle">${s}</text>`));
    }
    if (hoverX != null) {
      const i = pts.findIndex((p) => p.x === hoverX);
      if (i >= 0 && inView(hoverX)) {
        const px = X(hoverX);
        parts.push(`<line class="wb-cursor" x1="${px}" x2="${px}" y1="${T}" y2="${T + ph}"/>`);
        let acc = 0;
        for (const [k, , color] of vis) { acc = one ? pct[i][k] : acc + pct[i][k]; parts.push(`<circle cx="${px}" cy="${Y(acc)}" r="3.5" fill="${color}" stroke="var(--surface)" stroke-width="1.5"/>`); }
      }
    }
    const svg = `<svg class="wb-svg" width="${W}" height="${Hh}" viewBox="0 0 ${W} ${Hh}"><text class="wb-xtitle" transform="translate(11 ${T + ph / 2}) rotate(-90)" text-anchor="middle">${tt("Share of the weight (%)")}</text>${parts.join("")}<rect class="wb-hit" x="${L}" y="${T}" width="${pw}" height="${ph}"/></svg>`;
    plot.querySelector("svg")?.remove();
    plot.insertAdjacentHTML("afterbegin", svg);
  };
  const nearest = (px) => {
    let best = null;
    pts.filter((p) => inView(p.x)).forEach((p) => { const d = Math.abs(geo.X(p.x) - px); if (!best || d < best.d) best = { d, p }; });
    return best?.p || null;
  };
  const showTip = (x) => {
    const i = pts.findIndex((p) => p.x === x);
    if (i < 0 || !axis || !inView(x)) { tipEl.hidden = true; return; }
    const vis = WB_CHART_LAYERS.filter(([k]) => !only() || k === only());
    tipEl.innerHTML = `<div class="chart-tip-name">${esc(pts[i].label)}</div>${vis.map(([k, label, color]) => `<div><span class="chart-tip-name">${label}</span> <b style="color:${color}">${num(pct[i][k], 1)} %</b></div>`).join("")}`;
    tipEl.hidden = false;
    const px = geo.X(x);
    tipEl.style.left = `${px + 12 + 150 > plot.clientWidth ? px - 12 - tipEl.offsetWidth : px + 12}px`;
  };
  const api = {
    // the weight chart's x axis; its edges kept from this plot's left, so scrolling changes nothing
    setAxis(a) {
      if (!a) return;
      const x0 = plot.getBoundingClientRect().left, next = { ...a, left: a.left - x0, right: a.right - x0 };
      if (JSON.stringify(next) !== JSON.stringify(axis)) { axis = next; paint(); }
    },
    mark(k) { marked = k; el.querySelectorAll("[data-layer]").forEach((x) => x.classList.toggle("on", x.dataset.layer === k)); paint(); },
    show(x) { hoverX = x != null && pts.some((p) => p.x === x) ? x : null; paint(); if (hoverX == null) tipEl.hidden = true; else showTip(hoverX); },
  };
  plot.addEventListener("mousemove", (e) => {
    if (!e.target.classList?.contains("wb-hit")) return;
    const p = nearest(e.clientX - plot.getBoundingClientRect().left);
    if (p && p.x !== hoverX) { api.show(p.x); onHover(p.x); }
  });
  plot.addEventListener("mouseleave", () => { api.show(null); onHover(null); });
  el.querySelectorAll("[data-layer]").forEach((pill) => pill.onclick = () => {
    TAB.wbLayerOnly = only() === pill.dataset.layer ? null : pill.dataset.layer;
    el.querySelectorAll("[data-layer]").forEach((x) => x.classList.toggle("off", !!only() && x.dataset.layer !== only()));
    paint();
  });
  const ro = new ResizeObserver(() => { if (!plot.isConnected) { ro.disconnect(); return; } paint(); });
  ro.observe(plot);
  // the grip on the card's bottom edge: the height, as every chart (this visit only)
  cardResize(el.querySelector(".wb-layers"), () => Hh, (h) => { Hh = h; paint(); }, 120, 640);
  paint();
  return api;
}
