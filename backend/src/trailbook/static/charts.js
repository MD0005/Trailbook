// Trailbook chart standard (docs/CHARTS.md), built on uPlot (static/vendor).
// One pattern for the whole app: a framed plot area (frame + axes on all four sides), axis
// titles with units (HTML, with an explanation on hover), dense ticks on both axes, a fine
// dashed horizontal grid, solid crosshair lines (the vertical one through all charts of a
// group, the horizontal one only in the hovered chart) with an animated point and a value
// flag, the exact x value on the x axis, pins on click, drag to zoom with an animated range
// change. Pastel series colours; a single series is filled. Stats of the series on the right.

const CHART_FONT = "11px Roboto, system-ui, sans-serif";
const CHART_H = 240;
const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const withAlpha = (hex, a) => `${hex}${Math.round(a * 255).toString(16).padStart(2, "0")}`;
const dark = () => document.documentElement.dataset.theme === "dark";
// Dark theme: series colours a little calmer - mixed 22 % towards the card background.
const DARK_MUTE = 0.22;
function muteDark(hex) {
  if (!dark() || !/^#[0-9a-f]{6}$/i.test(hex || "")) return hex;
  const bg = (cssVar("--surface") || "#171a21").replace("#", "");
  const ch = (h, i) => parseInt(h.slice(i, i + 2), 16);
  const b = hex.slice(1);
  return "#" + [0, 2, 4].map((i) => Math.round(ch(b, i) + (ch(bg, i) - ch(b, i)) * DARK_MUTE).toString(16).padStart(2, "0")).join("");
}
// Fill strength under a line: weaker on the dark background.
const fillAlpha = (a) => (dark() ? a * 0.65 : a);

// A group of synced charts over the same x values.
//   x: { distance: [km] | null, time: [s], percent: [%], date: [unix s] },
//   kind: "distance" | "time" | "percent" | "date" (days; no axis title, as months are obvious)
//   series: [{ key, label, unit, values, dec, color, icon | iconHtml, tip, stats: [[label, value, mark, tip]],
//              targets: [{ i0, i1, lo, hi }], title (card title, default label), yTitle,
//              hold: true  values only on some days (sessions): the tooltip shows the last one before,
//              with its date, instead of "–"
//              lines: [{ label, values, color, dash, fmt, axis: "right", axisTitle, fill, dots }]  more series in
//              the same chart (legend instead of stats); axis "right": its own scale and y axis on the right,
//              zones: [{ lo, hi, color, label }]  bands behind the line; the line takes the zone colour
//              (zoneLine: false keeps its own colour, e.g. two sports on the bands),
//              bands: false (zones colour the line only, no bands behind it),
//              invert: true (higher values lower), yMin / yMax: values the y range always includes,
//              ySplits: [v] (y grid and labels exactly there, e.g. at the zone limits), height (px),
//              fmt: (v) => text (values on the y axis, the flag, pins), points: true (a dot per value),
//              bars: true (columns instead of a line, half a period of room at both ends; the
//              hovered column is drawn in full colour with a rim), barSize (share of the gap, 0,72),
//              headHtml: controls at the right of the card title (bound by the caller),
//              goal: a value drawn all the time as a faint dashed line (kept in the y range),
//              summary: { text(i0, i1) => string | [{ title, text }] }  a short text (or columns with a
//              small title each) under the chart about the values i0…i1 in view, written again when
//              the zoom changes; dates and stretches marked in it (summaries.js, SUM_TOKEN) draw a line
//              on that day or shade that stretch on every chart of the group while hovered,
//              tags: [{ label, value, color, mark, values, range: [i0, i1], axis: "right" }]  value pills on the right at the height of their
//              value; hovering marks the point i of `values`, or with `range` draws that stretch of `values` thick;
//              value (instead of stats / legend), pushed apart so they never overlap }]
//   xExact: (x) => text  the exact x in the flag and pins instead of the date (e.g. "Week 12 2026")
//   kind "month" (x = 1…12) or "week" (x = week of the year): periods of a year (Statistics)
//   kind "clock" (x = seconds from a midnight, negative before it): times of day (a night)
//   bars may take barColors: [colour per value]; a line may take width (px); xRange: [x0, x1]
//   shown in place of the data's own, padRight (px): room right of the plot, so that two groups
//   with one xRange and `shared` line up also when only one has a right axis
//   multi: true - every series is in `lines` (no main one): a dot per value (points), the
//              hovered dot (nearest line) gets the value flag and the same line's dot is lit on
//              every multi chart of the group; tagsInside: the pills carry label and value
//              inside (smaller); a click on a pill hides / shows that series (by its label)
//              on every chart of the group, the pill stays grey; a tag with whole: true (its value
//              is of the whole line, e.g. an average) marks the whole line instead of the last dot,
//              note: words after its value in the tooltip; tagsHead: a small text over the pills
//   marks: [{ x, icon, tip, href }] icons in a strip under the x axis (marksHidden: start hidden;
//              marksPerX: one icon per x value, hovering it marks that column; narrow columns get
//              smaller icons, then dots that open the list (onMarks with { hover: true }))
//   hidden: [key] charts built but not shown (api.show(key, on) toggles one without a rebuild)
//   stats on a chart with tags: pills under the tag column (Statistics: Max); a stat's mark
//   { i, values, color } is the point i of those values, the pill in that colour
//   mark: what hovering the stat highlights - "max" | "min" (a point), "up" | "down" (the climbs or
//   descents), { ranges: [[i0, i1]] }, a number (a line at that value, e.g. an average),
//   { goal: true } (the goal line drawn stronger), { swap: [values, …lines] } (these values
//   shown in place of the chart's, e.g. one weekday of each week)
//   targets: workout step targets (sample index range, low and high value), drawn dashed
//   onHover(i | null): the hovered sample index (for the map), onRanges([[i0, i1]] | null): the
//   stretches a hovered stat marks (for the map), onState(): pins/zoom changed,
//   onOrder([key]): the charts were reordered by dragging a card, onDraw(): the first chart was
//   drawn (its x axis may have changed: api.xAxis)
//   kind "together" (x = seconds on a clock two recordings share, 0 = the first moment
//   together; negative before it), with `pair`: { range: [x0, x1] (both recordings),
//   runs: [[x0, x1]] this one's stretches together (the x axis thicker there),
//   cursor(x | null), zoom(range), pin(x, on), reset() } - what the person does here, for the
//   other recording's charts (api.hoverX, zoom, pin, reset). Where this recording has no
//   sample near the cursor, nothing is shown.
//   climbs on a series: s.climbs = { items: [{ i0, i1 }], label(i0, i1) => { lines, color },
//               onChange(), edit: false (only drawn thick: no circles), lines [] = no tag,
//               colorAt(v) (each value its own colour instead of one per stretch),
//               tip(i0, i1, i) => html (a line in the value flag while the cursor is in a stretch) }  the stretch drawn thick in its colour, a tag of values above it,
//               circles at both ends on hover to change the range
//   sections: { keys: [key], at: [sample index], label(key, i0, i1) => [[text, colour | null]],
//               lines (text rows in the strip, default 2; when most sections are too narrow for
//               them, the strip closes and the values show in the value flag), onChange([index]) }, or a list of
//               them (each chart in at most one set)  interval sections and climbs: thin lines at `at` on the charts in
//               `keys` and a strip above each with the values of every section (label). A line
//               can be dragged; on the strip a ball with − over a line removes it, a ball with +
//               elsewhere adds one. Changes apply to all those charts.
function chartGroup(root, { x, kind, series, hidden = [], sections = null, shared = null, xExact = null, xRange = null, pair = null, onHover = () => {}, onRanges = () => {}, onState = () => {}, onOrder = () => {}, onToggle = () => {}, onFocus = () => {}, onDraw = () => {} }) {
  const g = { kind, plots: [], pins: [], range: null, hoverIdx: null, dragged: false, mark: null, hidden: new Set(hidden), secs: [].concat(sections || []) };
  const syncKey = "tb-" + Math.random().toString(36).slice(2);
  const xs = () => x[g.kind];
  const X_TITLE = { distance: [tt("Distance (km)"), tt("Distance from the start.")], time: [tt("Elapsed time (h:mm)"), tt("Time from the start, pauses and stops included.")],
                    timer: [tt("Timer time (h:mm)"), tt("Time with the watch running: pauses left out.")],
                    percent: [tt("Progress (%)"), tt("Share of the whole activity: distance, or time when there is no distance.")],
                    together: [tt("Time from meeting (h:mm)"), tt("Clock time from the first moment together, the same for both; negative before it.")] };
  const fmtTime = (s, sec = false) => {
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = Math.floor(s % 60);
    return `${h}:${String(m).padStart(2, "0")}${sec ? ":" + String(ss).padStart(2, "0") : ""}`;
  };
  const stepDec = (incr) => Math.min(2, Math.max(0, -Math.floor(Math.log10(incr) + 1e-9)));
  const fmtDate = (v) => new Date(v * 1000).toLocaleDateString(LANG_DATES, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  // Date axis: even steps - a week, 1, 2, 3 or 6 months, a year - as many as fit (~56 px each).
  // Month ticks show "Mar"; the first tick and every January carry the year below.
  const MONTHS_3 = monthNames("short");
  const DATE_STEPS = [["w", 1], ["m", 1], ["m", 2], ["m", 3], ["m", 6], ["y", 1], ["y", 2], ["y", 5]];
  const dateSplits = (u, ai, min, max) => {
    const days = (max - min) / 86400, fit = Math.max(2, Math.floor(u.bbox.width / (devicePixelRatio || 1) / 56));
    const [unit, n] = DATE_STEPS.find(([un, k]) => days / (un === "w" ? 7 * k : un === "m" ? 30.4 * k : 365 * k) <= fit) || ["y", 10];
    u._dateUnit = unit;
    const out = [], d = new Date(min * 1000);
    if (unit === "w") { // Mondays
      d.setUTCHours(0, 0, 0, 0); d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7));
      const room = (16 * (max - min)) / Math.max(1, u.bbox.width / (devicePixelRatio || 1)); // "3 Mar" whole
      for (; d.getTime() / 1000 <= max - room; d.setUTCDate(d.getUTCDate() + 7)) out.push(d.getTime() / 1000);
      return out;
    }
    const step = unit === "y" ? 12 * n : n;
    let m = d.getUTCFullYear() * 12 + d.getUTCMonth();
    m = Math.ceil((m + (d.getUTCDate() > 1 ? 1 : 0)) / step) * step; // first month boundary on the step
    // a tick closer than ~12 px to the right edge is left out: its label would be cut
    const room = (12 * (max - min)) / Math.max(1, u.bbox.width / (devicePixelRatio || 1));
    for (let t; (t = Date.UTC(Math.floor(m / 12), m % 12, 1) / 1000) <= max - room; m += step) if (t >= min) out.push(t);
    return out;
  };
  const dateLabels = (u, vals) => vals.map((v, k) => {
    const d = new Date(v * 1000), y = d.getUTCFullYear(), mo = d.getUTCMonth();
    if (u._dateUnit === "y") return String(y);
    const head = u._dateUnit === "w" ? `${d.getUTCDate()} ${MONTHS_3[mo]}` : MONTHS_3[mo];
    const prev = k ? new Date(vals[k - 1] * 1000).getUTCFullYear() : null;
    return k === 0 || prev !== y ? `${head}\n${y}` : head;
  });
  // periods of a year: every month; weeks every 1, 2, 4 or 8 as they fit (~34 px each)
  const periodSplits = (u, ai, min, max) => {
    const fit = Math.max(2, Math.floor(u.bbox.width / (devicePixelRatio || 1) / 34));
    const step = g.kind === "month" ? 1 : [1, 2, 4, 8].find((k) => (max - min) / k <= fit) || 13;
    const out = [];
    // weeks count from W1 in even steps (W1, W3, W5 … or W1, W5, W9 …: with 53 weeks the last
    // one gets a label too), months every one
    const first = g.kind === "week" ? 1 + Math.max(0, Math.ceil((min - 1) / step)) * step : Math.ceil(min / step) * step || step;
    for (let v = first; v <= max; v += step) if (v >= min) out.push(v);
    return out;
  };
  const fmtSigned = (v, sec) => `${v <= -1 ? "−" : ""}${fmtTime(Math.abs(v), sec)}`;
  // The nearest sample is further from x than this: the recording has nothing there (not
  // started yet, paused, over).
  const gapS = (() => {
    if (!pair) return 0;
    const v = x.together, steps = v.slice(1).map((q, k) => q - v[k]).sort((p, q) => p - q);
    return Math.max(30, 3 * (steps[Math.floor(steps.length / 2)] || 0));
  })();
  const fmtPeriod = (v, exact) => (g.kind === "month" ? (exact ? MONTHS_FULL[v - 1] : MONTHS_3[v - 1]) : exact ? tt("Week {0}", v) : `${WEEK_W}${v}`);
  const MONTHS_FULL = monthNames("long");
  const fmtClock = (s) => fmtTime(((s % 86400) + 86400) % 86400).padStart(5, "0");
  const fmtX = (v, exact = false, incr = 1) => (v == null ? "" : exact && xExact ? xExact(v) : g.kind === "clock" ? fmtClock(v) : g.kind === "month" || g.kind === "week" ? fmtPeriod(Math.round(v), exact) : g.kind === "date" ? fmtDate(v) : g.kind === "distance" ? (exact ? `${num(v, 2)} km` : num(v, stepDec(incr)))
    : g.kind === "percent" ? `${num(v, exact ? 1 : 0)}${exact ? " %" : ""}` : g.kind === "together" ? fmtSigned(v, exact) : fmtTime(v, exact));
  // columns over x values: half the step between the first two values of room at both ends
  const barRange = (mn, mx) => { const v = xs(), h = v.length > 1 ? (v[1] - v[0]) / 2 : 1; return [mn - h, mx + h]; };
  const fmtY = (s, v) => (v == null ? "–" : s.fmt ? s.fmt(v) : `${num(v, s.dec)}${s.unit ? " " + s.unit : ""}`);
  const zoneOf = (s, v) => (v == null ? null : s.zones?.find((z) => v >= z.lo && v < z.hi) || null);
  const colorAt = (s, v) => zoneOf(s, v)?.color || s.color;

  function block(s) {
    const el = document.createElement("div");
    el.className = "card chart-block";
    el.dataset.key = s.key;
    const xt = X_TITLE[g.kind];
    const side = s.tags ? s.tags.map((t, k) => (s.tagsInside
      ? `<div class="chart-stat chart-tag inside${t.off ? " off" : ""}" data-tag="${k}" data-tip="${esc(t.tip || tt("{0}: {1}{2} · click to {3}", tt(t.label), t.text, t.note || "", t.off ? tt("show") : tt("hide")))}"><span class="chart-ribbon" style="--c:${t.color}"><span class="chart-ribbon-label">${t.label}</span>${t.text}</span></div>`
      : `<div class="chart-stat chart-tag" data-tag="${k}"${t.tip ? ` data-tip="${esc(t.tip)}"` : ""}><span class="chart-stat-label">${t.label}</span><span class="chart-ribbon" style="--c:${t.color}">${t.text}</span></div>`)).join("")
      : (s.lines?.length && s.legend !== false ? [{ label: s.label, color: s.color }, ...s.lines].map((l) => `<div class="chart-legend-item"><i style="background:${l.color}${l.dash ? ";opacity:.9" : ""}" class="${l.dash ? "dash" : ""}"></i>${l.label}</div>`).join("") : "");
    // with tags: a pill like theirs (label inside), placed at its value's height among them
    const statPills = (s.stats || []).map(([l, v, m, tip], k) => (v == null || v === "–" ? "" : s.tags
      ? `<div class="chart-stat chart-tag chart-tag-stat${s.tagsInside ? " inside" : ""}" data-stat="${k}" data-tip="${esc(tip || statTip(l, s))}">${s.statsStacked ? `<span class="chart-stat-label">${l}</span><span class="chart-ribbon" style="--c:${m?.color || s.color}">${v}</span>` : `<span class="chart-ribbon" style="--c:${m?.color || s.color}"><span class="chart-ribbon-label">${l}</span>${v}</span>`}</div>`
      : `<div class="chart-stat" data-stat="${k}" data-tip="${esc(tip || statTip(l, s))}"><span class="chart-stat-label">${l}</span><span class="chart-ribbon" style="--c:${m?.color || s.color}">${v}</span></div>`)).join("");
    el.innerHTML = `<div class="card-head"><h3 class="chart-title" data-tip="${esc(s.tip)}">${s.iconHtml || (s.icon ? metricIcon(s.icon, 18) : "")}<span>${s.title || s.label}</span></h3>${s.source ? `<a class="chart-source" href="${esc(s.source.href)}" data-tip="${tt("How it is computed and the source, in the Manual")}">${esc(s.source.text)}</a>` : ""}${s.headHtml ? `<span class="spacer"></span>${s.headHtml}` : ""}</div>
      <div class="chart-row">
        <div class="chart-frame">
          ${hasSec(s) ? `<div class="chart-sections" style="height:${18 + 14 * (secOf(s).lines || 2)}px"><div class="sec-cells"></div><span class="sec-ball sec-add" hidden>+</span></div>` : ""}
          <div class="chart-ylabel" data-tip="${esc(s.tip)}"><span>${s.yTitle || s.label}${s.unit?.trim() ? ` (${s.unit.trim()})` : ""}</span></div>
          <div class="chart-plot"></div>
          ${s.marks ? `<div class="chart-marks"${s.marksHidden ? " hidden" : ""}></div>` : ""}
          ${s.health?.length ? `<div class="chart-marks chart-health" hidden></div>` : ""}
          ${xt ? `<div class="chart-xlabel" data-tip="${esc(xt[1])}">${xt[0]}</div>` : ""}
        </div>
        <div class="chart-stats${s.tags ? " chart-tags" : ""}">${s.tags && s.tagsHead ? `<div class="chart-tag chart-tags-head">${esc(s.tagsHead)}</div>` : ""}${side}${statPills}</div>
      </div>${s.summary ? `<div class="chart-summary"></div>` : ""}`;
    el.hidden = g.hidden.has(s.key);
    return el;
  }

  function opts(s, width) {
    // Theme colours, read when the chart is built (rebuilt when the theme changes).
    const muted = cssVar("--muted"), line = cssVar("--chart-grid") || cssVar("--line"), axis = cssVar("--chart-frame") || line;
    const grad = (u) => {
      const c = u.ctx.createLinearGradient(0, u.bbox.top, 0, u.bbox.top + u.bbox.height);
      c.addColorStop(0, withAlpha(s.color, fillAlpha(0.45))); c.addColorStop(1, withAlpha(s.color, 0.04));
      return c;
    };
    // Zones: the line takes the colour of the zone it is in (hard stops at the zone limits).
    const zoneStroke = (u) => {
      const { top, height } = u.bbox, c = u.ctx.createLinearGradient(0, top, 0, top + height);
      const at = (v) => Math.min(1, Math.max(0, (u.valToPos(v, "y", true) - top) / height));
      const stops = [];
      for (const z of s.zones) {
        const a = at(Math.max(z.lo, u.scales.y.min)), b = at(Math.min(z.hi, u.scales.y.max));
        if (a !== b) stops.push([Math.min(a, b), Math.max(a, b), z.color]);
      }
      stops.sort((p, q) => p[0] - q[0]).forEach(([a, b, col]) => { c.addColorStop(a, col); c.addColorStop(b, col); });
      return stops.length ? c : s.color;
    };
    const multi = Boolean(s.lines?.length);
    // a line with dots: true is only its dots (one per value, e.g. a session), no line between them
    const extra = (s.lines || []).map((l) => ({ label: l.label, stroke: l.dots ? "transparent" : l.color, width: l.width || 2, dash: l.dash, show: !l.hidden, spanGaps: !s.multi && !s.breaks,
      ...(l.axis === "right" ? { scale: "y2", fill: l.fill ? withAlpha(l.color, fillAlpha(0.18)) : undefined } : {}),
      points: l.dots ? { show: true, size: 7, width: 0, fill: l.color } : s.multi && s.points ? { show: true, size: 5, width: 0, fill: l.color } : { show: false } }));
    const period = g.kind === "month" || g.kind === "week";
    const yRange = (u, mn, mx) => {
      const lo = Math.min(mn ?? 0, s.yMin ?? Infinity), hi = Math.max(mx ?? 1, s.yMax ?? -Infinity, s.goal ?? -Infinity);
      const pad = (hi - lo) * 0.06 || 1;
      return [lo === s.yMin ? lo : lo - pad, hi === s.yMax ? hi : hi + pad];
    };
    // The chart with the road surface strip: the y range reaches below the data by the strip's
    // height, so the lowest values sit just above the strip instead of under it.
    const liftForSurface = (u, [lo, hi]) => {
      if (g.surface?.key !== s.key || s.invert) return [lo, hi];
      const ph = u.bbox?.height ? u.bbox.height / (devicePixelRatio || 1) : (s.height || CHART_H) - 26;
      const strip = SURFACE_STRIP_PX + 3; // the strip and a small gap
      return ph > strip * 2 ? [lo - ((hi - lo) * strip) / (ph - strip), hi] : [lo, hi];
    };
    const date = g.kind === "date";
    // a line on its own scale (axis: "right"): a second y axis on the right with its title
    const right = (s.lines || []).find((l) => l.axis === "right");
    return {
      width, height: s.height || CHART_H, padding: [8, s.padRight || (period ? 14 : 2), 0, 0],
      scales: { x: { time: g.kind === "date", range: (u, mn, mx) => (g.range || xRange || (pair ? pair.range : period ? [mn - 0.5, mx + 0.5] : s.bars ? barRange(mn, mx) : [mn, mx])) },
                y: { dir: s.invert ? -1 : 1,
                     range: (u, mn, mx) => liftForSurface(u, s.yMin != null || s.yMax != null ? yRange(u, mn, mx) : uPlot.rangeNum(mn ?? 0, mx ?? 1, 0.1, true)) },
                ...(right ? { y2: { range: (u, mn, mx) => [0, (mx || 1) * 1.08] } } : {}) },
      legend: { show: false },
      cursor: {
        sync: { key: syncKey, scales: ["x", null] },
        drag: { x: true, y: false, setScale: false },
        points: { ...(s.multi || s.bars ? { show: false } : {}), size: 10, width: 2, stroke: cssVar("--surface") || "#fff",
                  fill: (u, si) => (si === 1 ? colorAt(s, s.values[u.cursor.idx]) : s.lines[si - 2].color) },
      },
      series: [{}, s.bars
        ? { label: s.label, stroke: s.color, width: 0, fill: withAlpha(s.color, 0.8), points: { show: false },
            paths: uPlot.paths.bars({ size: [s.barSize || 0.72, 64], gap: 1, ...(s.barColors ? { disp: { fill: { unit: 3, values: () => s.barColors.map((c) => withAlpha(c, 0.8)) } } } : {}) }) }
        : { label: s.label, stroke: s.multi ? "transparent" : s.zones && s.zoneLine !== false ? zoneStroke : s.color, width: s.zones ? 2.4 : 2, fill: (s.fill ?? !(multi || s.zones)) ? grad : undefined, points: s.points ? { show: true, size: 6, width: 0, fill: s.color } : { show: false }, spanGaps: !s.breaks }, ...extra],
      axes: [
        { font: CHART_FONT, stroke: muted, space: 46, size: date ? 32 : 18, gap: 2, border: { show: true, stroke: axis, width: 1 },
          grid: { show: false }, ticks: { stroke: axis, size: 3, width: 1 },
          ...(pair || g.kind === "clock" ? { incrs: [60, 120, 300, 600, 900, 1800, 3600, 7200, 14400] } : {}), // round minutes
          ...(date ? { splits: dateSplits, values: dateLabels } : period ? { splits: periodSplits, values: (u, vals) => vals.map((v) => fmtX(v)) } : { values: (u, vals, ax, space, incr) => vals.map((v) => fmtX(v, false, incr)) }) },
        { font: CHART_FONT, stroke: muted, space: 22, gap: 2, border: { show: true, stroke: axis, width: 1 },
          ...(s.ySplits ? { splits: (u) => s.ySplits.filter((v) => v >= u.scales.y.min && v <= u.scales.y.max) } : {}),
          // one width for the y axis of every chart in the group: the plots start at the same x,
          // so a moment (cursor, pins, interval lines) is one straight line down the page
          size: (u, vals) => {
            yws()[s.key] = vals ? Math.max(...vals.map((v) => String(v).length)) * 6.4 + 8 : 24;
            return Math.max(...Object.values(yws()));
          },
          grid: { stroke: line, width: 0.6, dash: [2, 3] }, ticks: { stroke: axis, size: 3, width: 1 },
          values: (u, vals, ax, space, incr) => vals.map((v) => (s.fmt ? s.fmt(v) : num(v, s.ySplits ? 0 : stepDec(incr)))) },
        ...(right ? [{ scale: "y2", side: 1, font: CHART_FONT, stroke: right.color, space: 22, gap: right.axisTitle === "" ? -26 : 2, size: right.axisTitle === "" ? 0 : 44,
          ...(right.axisTitle === "" ? {} : { label: right.axisTitle || right.label, labelSize: 14, labelFont: `500 ${CHART_FONT}`, labelGap: 0 }),
          grid: { show: false }, ticks: right.axisTitle === "" ? { show: false } : { stroke: axis, size: 3, width: 1 }, border: { show: false },
          values: (u, vals) => vals.map((v) => num(v)) }] : []), // axisTitle "": labels inside the plot, no room taken
      ],
      hooks: {
        // soft shadow under the series line
        drawClear: [(u) => drawZones(u, s)],
        drawAxes: [(u) => { u.ctx.save(); u.ctx.shadowColor = s.zones ? "rgba(0,0,0,.18)" : withAlpha(s.color, 0.55); u.ctx.shadowBlur = 6; u.ctx.shadowOffsetY = 2; }],
        draw: [(u) => { u.ctx.restore(); drawExtend(u, s); drawSurface(u, s); drawTargets(u, s); drawClimbs(u, s); drawExt(u, s); drawBarHover(u, shownAs(u, s)); drawSections(u, s); drawGoal(u, s); drawMark(u, s); drawSumBand(u); drawSumSet(u, s); drawFocus(u, shownAs(u, s)); drawFrame(u, axis); drawPair(u, axis); placeSections(u, s); placeClimbs(u, s); drawPins(u); placeTags(u, s); placeMarks(u, s); placeHealth(u, s); if (u === g.plots[0]?.u) onDraw(); }],
        setCursor: [(u) => cursorMoved(u, s)],
        setSelect: [(u) => {
          if (u.select.width < 4) return;
          const a = u.posToVal(u.select.left, "x"), b = u.posToVal(u.select.left + u.select.width, "x");
          g.dragged = true;
          u.setSelect({ left: 0, width: 0 }, false);
          zoomTo([a, b]);
          pair?.zoom([a, b]);
        }],
      },
    };
  }
  function color(name, alpha) {
    const v = cssVar(name);
    return v.startsWith("#") && v.length === 7 ? withAlpha(v, alpha) : v;
  }

  // The plot area framed on all four sides (axes on the left and bottom, lines top and right).
  function drawFrame(u, stroke) {
    const { left, top, width, height } = u.bbox, ctx = u.ctx, dpr = devicePixelRatio || 1;
    ctx.save(); ctx.strokeStyle = stroke; ctx.lineWidth = dpr;
    ctx.strokeRect(Math.round(left) + 0.5, Math.round(top) + 0.5, Math.round(width) - 1, Math.round(height) - 1);
    ctx.restore();
  }

  // Two recordings on one clock: where this one was together with the other, the x axis is
  // thicker, in its own colour.
  function drawPair(u, stroke) {
    if (!pair?.runs.length) return;
    const ctx = u.ctx, { left, top, width, height } = u.bbox, dpr = devicePixelRatio || 1;
    ctx.save();
    ctx.fillStyle = stroke;
    for (const [a, b] of pair.runs) {
      const x0 = Math.max(left, u.valToPos(a, "x", true)), x1 = Math.min(left + width, u.valToPos(b, "x", true));
      if (x1 > x0) ctx.fillRect(x0, top + height - 2 * dpr, x1 - x0, 6 * dpr);
    }
    ctx.restore();
  }

  // Zone bands behind the series (light fill in the zone colour).
  function drawZones(u, s) {
    if (!s.zones?.length || s.bands === false || u.scales.y.min == null) return;
    const ctx = u.ctx, { left, top, width, height } = u.bbox;
    ctx.save();
    ctx.beginPath(); ctx.rect(left, top, width, height); ctx.clip();
    const dpr = devicePixelRatio || 1;
    ctx.font = `500 ${10 * dpr}px Roboto, system-ui, sans-serif`; ctx.textAlign = "left"; ctx.textBaseline = "top";
    for (const z of s.zones) {
      if (z.lo > u.scales.y.max || z.hi < u.scales.y.min) continue;
      const a = u.valToPos(Math.max(z.lo, u.scales.y.min), "y", true), b = u.valToPos(Math.min(z.hi, u.scales.y.max), "y", true);
      const y0 = Math.min(a, b), h = Math.abs(b - a);
      ctx.fillStyle = withAlpha(z.color, dark() ? 0.07 : 0.05);
      ctx.fillRect(left, y0, width, h);
      // the zone name in its top left corner (when the band is tall enough)
      if (z.label && h > 14 * dpr) { ctx.fillStyle = withAlpha(z.color, 0.7); ctx.fillText(tt(z.label), left + 6 * dpr, y0 + 3 * dpr); }
    }
    ctx.restore();
  }

  // Value pills on the right: each at the height of its value, pushed apart (no overlap).
  // Icons along the x axis (e.g. activities on a date axis): one per ~35 px, the others of the
  // same spot are counted on it. Tooltip: `s.marksTip(items)` (else their tips listed); hovering
  // shades the stretch of the axis the icon stands for (`s.markSpan` seconds after the last
  // one); a click calls `s.onMarks(items, el)` (else a single one links to its page). The
  // strip is rewritten only when it changes, so the hovered icon stays.
  function placeMarks(u, s) {
    const MARK_ICON_PITCH = 14, MARK_COUNT_PITCH = 22, MARK_DOT_PITCH = 9; // px between columns
    const box = u._tb?.marks;
    if (!box || !s.marks || box.hidden) return;
    const left = u.over.offsetLeft, w = u.over.clientWidth, groups = [];
    // one icon per column: full size with room for it, else smaller, else a dot (columns closer
    // than the dots share one), so neighbours never run into each other
    const v = xs();
    const pitch = s.marksPerX && v.length > 1 ? Math.min(...v.slice(1).map((x, k) => Math.abs(u.valToPos(x, "x") - u.valToPos(v[k], "x")))) : Infinity;
    const dots = pitch < MARK_ICON_PITCH, size = Math.round(Math.max(10, Math.min(16, pitch - 4)));
    for (const m of s.marks) {
      const px = u.valToPos(m.x, "x");
      if (px < -2 || px > w + 2) continue;
      const g0 = groups[groups.length - 1];
      // marksPerX: one icon per x (a column's period), else icons closer than ~35 px share one
      const same = g0 && (!s.marksPerX ? px - g0.px < 35 : g0.x === m.x || (dots && px - g0.px < MARK_DOT_PITCH));
      if (same) g0.items.push(m); else groups.push({ px, x: m.x, items: [m] });
    }
    groups.forEach((grp) => { grp.dot = dots; });
    u._tb.markGroups = groups;
    // sessions a summary counts (hovered): the other icons dimmed
    const sel = sumSetOn(u) ? g.sumSet.days : null;
    const dim = (items) => (sel && !items.some((m) => sel.has(Math.floor(m.x / 86400))) ? " dim" : "");
    const dotSize = Math.round(Math.max(5, Math.min(8, pitch - 2)));
    const html = groups.map(({ px, items }, k) => {
      if (dots) return `<span class="chart-mark dot${s.onMarks ? " click" : ""}${dim(items)}" data-mark-group="${k}" style="left:${left + px}px;--d:${dotSize}px"></span>`;
      const tip = s.marksTip ? s.marksTip(items)
        : items.slice(0, 8).map((m) => m.tip).join("\n\n") + (items.length > 8 ? `\n\n${tt("+{0} more", items.length - 8)}` : "");
      const tag = !s.onMarks && items.length === 1 && items[0].href ? "a" : "span";
      const small = size < 16 ? `;--mk:${size}px` : "", count = items.length > 1 && pitch >= MARK_COUNT_PITCH;
      return `<${tag} class="chart-mark${s.onMarks ? tt(" click") : ""}${dim(items)}" data-mark-group="${k}" style="left:${left + px}px${small}" data-tip="${esc(tip)}"${tag === "a" ? ` href="${items[0].href}"` : ""}>${items[0].icon}${count ? `<b>${items.length}</b>` : ""}</${tag}>`;
    }).join("");
    if (html !== box._html) { box.innerHTML = html; box._html = html; }
  }
  // A second strip under the activities: what happened to the person (an illness, a procedure from
  // Health), `s.health`: [{ x, icon, href, tip }]. Present only when there is something; icons
  // closer than ~20 px share one (all in its tooltip, a count on it).
  function placeHealth(u, s) {
    const box = u._tb?.health;
    if (!box || !s.health) return;
    const left = u.over.offsetLeft, w = u.over.clientWidth, groups = [];
    for (const m of s.health) {
      const px = u.valToPos(m.x, "x");
      if (px < -2 || px > w + 2) continue;
      const g0 = groups[groups.length - 1];
      if (g0 && px - g0.px < 20) g0.items.push(m); else groups.push({ px, items: [m] });
    }
    const html = groups.map(({ px, items }) => {
      const tip = items.map((m) => m.tip).join("\n\n");
      return `<a class="chart-mark" href="${items[0].href}" style="left:${left + px}px" data-tip="${esc(tip)}">${items[0].icon}${items.length > 1 ? `<b>${items.length}</b>` : ""}</a>`;
    }).join("");
    box.hidden = !html;
    if (html !== box._html) { box.innerHTML = html; box._html = html; }
  }
  function bindMarks(u, s) {
    const box = u._tb?.marks;
    if (!box) return;
    const groupOf = (e) => { const el = e.target.closest?.("[data-mark-group]"); return el ? [el, u._tb.markGroups?.[+el.dataset.markGroup]] : [null, null]; };
    box.addEventListener("mouseover", (e) => {
      const [el, grp] = groupOf(e);
      if (!grp) return;
      if (grp.dot && s.onMarks && !el.contains(e.relatedTarget)) s.onMarks(grp.items, el, { hover: true });
      const xv = grp.items.map((m) => m.x), i = s.marksPerX && s.bars ? xs().indexOf(Math.min(...xv)) : -1;
      g.mark = i >= 0 ? { ranges: [[i, xs().indexOf(Math.max(...xv))]], u, fromMarks: true } // the icon's columns marked
        : { band: [Math.min(...xv), Math.max(...xv) + (s.markSpan || 0)], u };
      u.redraw(false);
    });
    box.addEventListener("mouseout", (e) => {
      if (!e.target.closest?.("[data-mark-group]") || e.relatedTarget?.closest?.("[data-mark-group]")) return;
      if (g.mark?.band || g.mark?.fromMarks) { g.mark = null; u.redraw(false); }
    });
    box.addEventListener("click", (e) => {
      const [el, grp] = groupOf(e);
      if (!grp || !s.onMarks) return;
      e.preventDefault();
      s.onMarks(grp.items, el);
    });
  }

  function placeTags(u, s) {
    const box = u._tb?.tags;
    if (!box || !s.tags) return;
    const items = [...box.querySelectorAll("[data-tag]")];
    const statEls = [...box.querySelectorAll(".chart-tag-stat")]; // e.g. Max: at its value too
    // the column is as wide as the widest pill of the group (no empty strip on the right, and
    // every plot of the group ends at the same x); with `shared` of every group of the page
    const store = shared || g, headEl = box.querySelector(".chart-tags-head");
    const tw = store.tagW = Math.max(store.tagW || 0, Math.ceil(Math.max(0, ...[...items, ...statEls, ...(headEl ? [headEl] : [])].map((el) => el.offsetWidth))));
    box.style.width = `${tw}px`;
    const off = u.over.getBoundingClientRect().top - box.getBoundingClientRect().top;
    // pills with the label inside are lower; a hidden series' pill keeps its height (grey)
    const h = s.tagsInside ? 20 : 32, step = h + (s.tagsInside ? 2 : 3), lo = 0, hi = box.clientHeight - h;
    const statValue = (el) => { const m = s.stats[el.dataset.stat][2]; return m?.values ? m.values[m.i] : null; };
    const want = [...items, ...statEls].map((el) => {
      const v = el.dataset.tag != null ? s.tags[el.dataset.tag].value : statValue(el);
      // a tag with axis "right" stands at its value on the right axis (a line with axis "right")
      const sc = el.dataset.tag != null && s.tags[el.dataset.tag].axis === "right" && u.scales.y2 ? "y2" : "y";
      const y = v == null ? 0 : off + u.valToPos(Math.min(u.scales[sc].max, Math.max(u.scales[sc].min, v)), sc) - (s.tagsInside ? h / 2 : h - 8); // ribbon centre on the value
      return { el, y };
    }).sort((p, q) => p.y - q.y);
    // tagsHead: what the pills' values are, right over the first series pill
    const first = want.findIndex((p) => p.el.dataset.tag != null);
    if (headEl && first >= 0) want.splice(first, 0, { el: headEl, y: want[first].y - step });
    // Pills that would overlap form a cluster centred on their wanted heights: each gives
    // way by the same amount. Clusters that then touch merge; a cluster stays inside the box.
    let clusters = [];
    for (const p of want) {
      clusters.push({ items: [p] });
      for (;;) {
        const c = clusters[clusters.length - 1];
        c.top = c.items.reduce((a, q, k) => a + q.y - k * step, 0) / c.items.length;
        c.top = Math.max(lo, Math.min(hi - (c.items.length - 1) * step, c.top));
        const prev = clusters[clusters.length - 2];
        if (!prev || prev.top + prev.items.length * step <= c.top) break;
        prev.items.push(...c.items); clusters.pop();
      }
    }
    for (const c of clusters) c.items.forEach(({ el }, k) => { el.style.transform = `translateY(${c.top + k * step}px)`; });
  }

  // Sections (interval lines, climbs): each set in g.secs has its own lines (sample indices
  // in `at`) on the charts of its `keys`, and the strip of values above those plots.
  const secOf = (s) => g.secs.find((c) => c.keys.includes(s.key)) || null;
  function hasSec(s) { return Boolean(secOf(s)); }
  const secBounds = (c) => [0, ...c.at, xs().length - 1];
  const isHot = (c, k) => g.secHot?.c === c && g.secHot.k === k;
  // the sample nearest to an x value (x values never decrease)
  const nearestIdx = (v) => {
    const a = xs();
    let lo = 0, hi = a.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < v) lo = m + 1; else hi = m; }
    return lo > 0 && Math.abs(a[lo - 1] - v) <= Math.abs(a[lo] - v) ? lo - 1 : lo;
  };
  function drawSections(u, s) {
    const c = secOf(s);
    if (!c) return;
    const ctx = u.ctx, { left, top, width, height } = u.bbox, dpr = devicePixelRatio || 1;
    ctx.save();
    ctx.beginPath(); ctx.rect(left, top, width, height); ctx.clip();
    ctx.strokeStyle = cssVar("--muted") || "#8a8f98"; ctx.globalAlpha = 0.6; ctx.lineWidth = dpr;
    for (const i of c.at) {
      const px = Math.round(u.valToPos(xs()[i], "x", true)) + 0.5;
      ctx.beginPath(); ctx.moveTo(px, top); ctx.lineTo(px, top + height); ctx.stroke();
    }
    ctx.restore();
  }
  const SEC_MIN_W = 34; // px a section needs for its values
  // The values of the section under the cursor, when the strip above does not show them.
  function secTip(u, s, i) {
    const c = secOf(s), b = u._tb.sec;
    if (!c || !b) return "";
    const bd = secBounds(c), k = bd.findIndex((x, n) => n && i <= x);
    if (k < 1) return "";
    const px = (j) => u.valToPos(xs()[j], "x");
    if (!b.tight && Math.min(u.over.clientWidth, px(bd[k])) - Math.max(0, px(bd[k - 1])) >= SEC_MIN_W) return "";
    const lines = c.label(s.key, bd[k - 1], bd[k]);
    return lines.length ? `<div class="chart-tip-target">${lines.map(([t, col]) => `<span${col ? ` style="color:${col}"` : ""}>${t}</span>`).join(" · ")}</div>` : "";
  }
  function placeSections(u, s) {
    const b = u._tb?.sec, c = secOf(s);
    if (!b || !c) return;
    const ci = g.secs.indexOf(c);
    const w = u.over.clientWidth, off = u.over.offsetLeft, px = (i) => u.valToPos(xs()[i], "x");
    // the centre of the canvas line (drawn at a whole device pixel + 0.5) in CSS px of the plot
    const dpr = devicePixelRatio || 1;
    const lx = (i) => (Math.round(u.valToPos(xs()[i], "x", true)) + 0.5 - u.bbox.left) / dpr;
    const bd = secBounds(c);
    const ext = Math.max(0, u.over.getBoundingClientRect().top - b.strip.getBoundingClientRect().bottom);
    const cells = bd.slice(1).map((i1, k) => {
      const i0 = bd[k], x0 = Math.max(0, px(i0)), x1 = Math.min(w, px(i1));
      return x1 - x0 < 1 ? null : { x0, x1, fits: x1 - x0 >= SEC_MIN_W, lines: c.label(s.key, i0, i1) };
    }).filter(Boolean);
    // most sections too narrow for their values: no room kept for them above the plot, they show
    // in the value flag (secTip); zoomed to a stretch without values it stays as it was
    const said = cells.filter((x) => x.lines.length);
    if (said.length || !g.range) b.tight = said.filter((x) => x.fits).length * 2 < said.length || !said.length;
    b.strip.classList.toggle("tight", b.tight);
    b.cells.innerHTML = cells.map(({ x0, x1, fits, lines: all }) => {
      const lines = fits && !b.tight ? all : [];
      return `<div class="sec-cell" style="left:${off + x0}px;width:${x1 - x0}px">${lines.map(([t, col]) =>
        `<span${col ? ` style="color:${col}"` : ` class="sub"`}>${t}</span>`).join("")}</div>`;
    }).join("") + c.at.map((i, k) => {
      const x0 = lx(i);
      // the line in the strip runs on down to the plot's top edge (one unbroken line)
      return x0 < 0 || x0 > w ? "" : `<span class="sec-line${isHot(c, k) ? " hot" : ""}" data-c="${ci}" data-k="${k}" style="left:${off + x0}px;bottom:${-ext}px"></span>
        <span class="sec-ball sec-del" data-k="${k}" style="left:${off + x0}px">−</span>`;
    }).join("");
    // grab handles over the lines (kept while dragging: only moved)
    const hs = b.handles;
    if (hs.children.length !== c.at.length) hs.innerHTML = c.at.map((_, k) => `<div class="sec-handle" data-c="${ci}" data-k="${k}"><i></i></div>`).join("");
    [...hs.children].forEach((h, k) => { const x0 = lx(c.at[k]); h.style.left = `${x0}px`; h.hidden = x0 < 0 || x0 > w; });
  }
  const redrawSections = () => g.plots.forEach(({ u }) => u.redraw(false));
  const sectionsChanged = (c) => { redrawSections(); c.onChange?.([...c.at]); };
  function bindSections(u, el, c) {
    const strip = el.querySelector(".chart-sections"), add = strip.querySelector(".sec-add");
    const handles = Object.assign(document.createElement("div"), { className: "sec-handles" });
    const ci = g.secs.indexOf(c);
    u.over.appendChild(handles);
    u._tb.sec = { cells: strip.querySelector(".sec-cells"), handles, strip };
    // the hovered (or dragged) line lights up in every chart of its set, its strip part too
    const hot = (k) => {
      g.secHot = k == null ? null : { c, k };
      const on = (x) => k != null && Number(x.dataset.c) === ci && Number(x.dataset.k) === k;
      root.querySelectorAll(".sec-line").forEach((l) => l.classList.toggle("hot", on(l)));
      root.querySelectorAll(".sec-handle").forEach((h) => h.classList.toggle("hot", on(h)));
    };
    handles.addEventListener("mouseover", (e) => { const h = e.target.closest(".sec-handle"); if (h) hot(Number(h.dataset.k)); });
    handles.addEventListener("mouseout", (e) => { if (e.target.closest(".sec-handle") && !root.classList.contains("sec-dragging")) hot(null); });
    // a line is dragged, not a zoom or a pin
    handles.addEventListener("mousedown", (e) => e.stopPropagation());
    handles.addEventListener("click", (e) => e.stopPropagation());
    handles.addEventListener("pointerdown", (e) => {
      const h = e.target.closest(".sec-handle");
      if (!h) return;
      e.preventDefault(); e.stopPropagation();
      const k = Number(h.dataset.k);
      h.setPointerCapture(e.pointerId);
      h.classList.add("drag"); root.classList.add("sec-dragging");
      const move = (ev) => {
        const r = u.over.getBoundingClientRect();
        const lo = (c.at[k - 1] ?? 0) + 1, hi = (c.at[k + 1] ?? xs().length - 1) - 1;
        const i = Math.max(lo, Math.min(hi, nearestIdx(u.posToVal(ev.clientX - r.left, "x"))));
        if (i !== c.at[k]) { c.at[k] = i; redrawSections(); }
      };
      const up = () => {
        h.removeEventListener("pointermove", move); h.removeEventListener("pointerup", up); h.removeEventListener("pointercancel", up);
        h.classList.remove("drag"); root.classList.remove("sec-dragging");
        if (!h.matches(":hover")) hot(null);
        sectionsChanged(c);
      };
      h.addEventListener("pointermove", move); h.addEventListener("pointerup", up); h.addEventListener("pointercancel", up);
    });
    // the strip: − over each line, + under the pointer elsewhere
    let addAt = null;
    strip.addEventListener("mousemove", (e) => {
      const r = u.over.getBoundingClientRect(), px = e.clientX - r.left;
      const near = c.at.some((i) => Math.abs(u.valToPos(xs()[i], "x") - px) < 12);
      const i = nearestIdx(u.posToVal(px, "x"));
      addAt = !near && px >= 0 && px <= u.over.clientWidth && i > 0 && i < xs().length - 1 ? i : null;
      add.hidden = addAt == null;
      if (addAt != null) add.style.left = `${u.over.offsetLeft + px}px`;
    });
    strip.addEventListener("mouseleave", () => { add.hidden = true; addAt = null; });
    strip.addEventListener("click", (e) => {
      const del = e.target.closest(".sec-del");
      if (del) c.at.splice(Number(del.dataset.k), 1);
      else if (addAt != null && !c.at.includes(addAt)) { c.at.push(addAt); c.at.sort((p, q) => p - q); }
      else return;
      add.hidden = true; addAt = null;
      sectionsChanged(c);
    });
  }

  // Climbs on a chart (s.climbs = { items: [{ i0, i1 }], label(i0, i1) => { lines: [[text, colour |
  // null]], color }, onChange() }): the stretch of the line drawn thicker in the climb's colour,
  // its values in a small tag above it. Hovering a climb shows a circle at its start and end;
  // dragging one changes the climb's range (the tag recomputes).
  function drawClimbs(u, s) {
    if (!s.climbs?.items.length) return;
    const ctx = u.ctx, { left, top, width, height } = u.bbox, dpr = devicePixelRatio || 1;
    const X = (i) => u.valToPos(xs()[i], "x", true), Y = (v) => u.valToPos(v, "y", true);
    ctx.save();
    ctx.beginPath(); ctx.rect(left, top, width, height); ctx.clip();
    ctx.lineJoin = "round"; ctx.lineCap = "round";
    for (const c of s.climbs.items) {
      const base = s.climbs.label(c.i0, c.i1).color || s.color, colorAt = s.climbs.colorAt;
      ctx.lineWidth = (g.climbHot?.c === c ? 5 : 3.5) * dpr;
      // one path per run of the same colour (colorAt: each value its own colour, e.g. its zone)
      let col = null, prev = null;
      for (let i = c.i0; i <= c.i1; i++) {
        const v = s.values[i];
        if (v == null) continue;
        const ci = colorAt ? colorAt(v) || base : base;
        if (ci !== col) {
          if (col) ctx.stroke();
          ctx.strokeStyle = col = ci; ctx.beginPath();
          if (prev != null) ctx.moveTo(X(prev), Y(s.values[prev]));
        }
        ctx.lineTo(X(i), Y(v));
        prev = i;
      }
      if (col) ctx.stroke();
    }
    ctx.restore();
  }
  function placeClimbs(u, s) {
    const b = u._tb?.climbs;
    if (!b) return;
    const w = u.over.clientWidth, X = (i) => u.valToPos(xs()[i], "x"), Y = (v) => u.valToPos(v, "y");
    b.tags.innerHTML = s.climbs.items.map((c) => {
      const x0 = X(c.i0), x1 = X(c.i1), xc = (x0 + x1) / 2;
      if (x1 < 0 || x0 > w) return "";
      let hi = -Infinity;
      for (let i = c.i0; i <= c.i1; i++) if (s.values[i] != null && s.values[i] > hi) hi = s.values[i];
      const { lines } = s.climbs.label(c.i0, c.i1);
      if (!lines.length) return ""; // a stretch only drawn thick, no values
      // above the climb's highest point; kept inside the plot at the top
      const y = Math.max(14 * lines.length + 6, Y(hi) - 6);
      return `<div class="climb-tag" style="left:${Math.min(w - 4, Math.max(4, xc))}px;top:${y}px">${lines.map(([t, col]) =>
        `<span${col ? ` style="color:${col}"` : ` class="sub"`}>${t}</span>`).join("")}</div>`;
    }).join("");
    const hot = g.climbHot?.u === u ? g.climbHot.c : null;
    b.ends.forEach((h, k) => {
      h.classList.toggle("on", Boolean(hot));
      if (!hot) return;
      const i = k ? hot.i1 : hot.i0;
      h.style.left = `${X(i)}px`; h.style.top = `${Y(s.values[i] ?? 0)}px`;
      h.style.setProperty("--c", s.climbs.label(hot.i0, hot.i1).color || s.color);
    });
  }
  // the climb under the pointer (10 px of slack at both ends), or null
  function climbAt(u, s, i) {
    if (i == null || !s.climbs) return null;
    const px = u.valToPos(xs()[i], "x"), X = (j) => u.valToPos(xs()[j], "x");
    return s.climbs.items.find((c) => px >= X(c.i0) - 10 && px <= X(c.i1) + 10) || null;
  }
  function hoverClimb(u, s, i) {
    if (!s.climbs || s.climbs.edit === false || g.climbDrag) return;
    // only the chart under the pointer (the others move with it through the cursor sync)
    if (!u.over.matches(":hover")) { if (g.climbHot?.u === u) { g.climbHot = null; g.plots.forEach(({ u: p }) => p.redraw(false)); } return; }
    const c = climbAt(u, s, i);
    if (g.climbHot?.u === u && g.climbHot.c === c) return;
    g.climbHot = c ? { u, c } : null;
    g.plots.forEach(({ u: p }) => p.redraw(false)); // a shared stretch thickens on every chart
  }
  function bindClimbs(u, s) {
    const layer = Object.assign(document.createElement("div"), { className: "climb-layer" });
    const tags = Object.assign(document.createElement("div"), { className: "climb-tags" });
    const ends = [0, 1].map(() => Object.assign(document.createElement("div"), { className: "climb-end" }));
    layer.append(tags, ...ends);
    u.over.appendChild(layer);
    u._tb.climbs = { tags, ends };
    ends.forEach((h, k) => {
      h.addEventListener("mousedown", (e) => e.stopPropagation()); // not a zoom
      h.addEventListener("click", (e) => e.stopPropagation()); // not a pin
      h.addEventListener("pointerdown", (e) => {
        const c = g.climbHot?.c;
        if (!c) return;
        e.preventDefault(); e.stopPropagation();
        h.setPointerCapture(e.pointerId);
        g.climbDrag = true; h.classList.add("drag");
        const items = s.climbs.items, n = xs().length;
        const prev = items.filter((x) => x !== c && x.i1 <= c.i0).reduce((m, x) => Math.max(m, x.i1), 0);
        const next = items.filter((x) => x !== c && x.i0 >= c.i1).reduce((m, x) => Math.min(m, x.i0), n - 1);
        const move = (ev) => {
          const i = nearestIdx(u.posToVal(ev.clientX - u.over.getBoundingClientRect().left, "x"));
          if (k === 0) c.i0 = Math.max(prev, Math.min(c.i1 - 2, i));
          else c.i1 = Math.min(next, Math.max(c.i0 + 2, i));
          g.plots.forEach(({ u: p }) => p.redraw(false)); // a stretch shared by charts moves on all

        };
        const up = () => {
          h.removeEventListener("pointermove", move); h.removeEventListener("pointerup", up); h.removeEventListener("pointercancel", up);
          g.climbDrag = false; h.classList.remove("drag");
          s.climbs.onChange?.();
        };
        h.addEventListener("pointermove", move); h.addEventListener("pointerup", up); h.addEventListener("pointercancel", up);
      });
    });
    u.over.addEventListener("mouseleave", () => { if (!g.climbDrag && g.climbHot?.u === u) { g.climbHot = null; u.redraw(false); } });
  }

  // Road surface (from map data) as a hatched strip along the bottom of one chart.
  function drawSurface(u, s) {
    const sf = g.surface;
    if (!sf || s.key !== sf.key) return;
    const ctx = u.ctx, { left, top, width, height } = u.bbox, dpr = devicePixelRatio || 1, h = SURFACE_STRIP_PX * dpr;
    ctx.save();
    ctx.beginPath(); ctx.rect(left, top, width, height); ctx.clip();
    for (const [a, b, kind] of sf.ranges) { // unknown is filtered out in surface()
      const x0 = u.valToPos(xs()[a], "x", true), x1 = u.valToPos(xs()[b], "x", true);
      ctx.fillStyle = surfacePattern(ctx, kind, dpr);
      ctx.fillRect(x0, top + height - h, Math.max(1, x1 - x0), h);
    }
    ctx.strokeStyle = cssVar("--line"); ctx.lineWidth = dpr;
    ctx.beginPath(); ctx.moveTo(left, top + height - h - 0.5); ctx.lineTo(left + width, top + height - h - 0.5); ctx.stroke();
    ctx.restore();
  }
  const surfaceAt = (s, i) => (g.surface && s.key === g.surface.key ? g.surface.ranges.find(([a, b]) => i >= a && i <= b)?.[2] : null);
  // Columns: the hovered one drawn again in full colour with a rim (instead of a dot on top).
  function drawBarHover(u, s) {
    const i = u.cursor.idx;
    if (!s.bars || i == null || u.cursor.left == null || u.cursor.left < 0) return;
    strongBars(u, s, [i]);
  }
  // Columns i drawn again in full colour with a rim: the hovered one, the ones a stat marks.
  function strongBars(u, s, list) {
    const v0 = xs(), dpr = devicePixelRatio || 1;
    let gap = Infinity;
    for (let k = 1; k < v0.length; k++) gap = Math.min(gap, Math.abs(u.valToPos(v0[k], "x", true) - u.valToPos(v0[k - 1], "x", true)));
    if (!Number.isFinite(gap)) gap = u.bbox.width / 2;
    const w = Math.min(64 * dpr, gap * (s.barSize || 0.72)), y0 = u.valToPos(Math.max(0, u.scales.y.min), "y", true);
    const ctx = u.ctx;
    ctx.save();
    ctx.beginPath(); ctx.rect(u.bbox.left, u.bbox.top, u.bbox.width, u.bbox.height); ctx.clip();
    for (const i of list) {
      const v = s.values[i];
      if (v == null) continue;
      const x = u.valToPos(v0[i], "x", true) - w / 2, y1 = u.valToPos(v, "y", true);
      ctx.globalAlpha = 1; ctx.fillStyle = s.barColors?.[i] || s.color; ctx.fillRect(x, Math.min(y0, y1), w, Math.abs(y0 - y1));
      ctx.strokeStyle = cssVar("--fg") || "#1b1e25"; ctx.globalAlpha = 0.55; ctx.lineWidth = 1.5 * dpr;
      ctx.strokeRect(x, Math.min(y0, y1), w, Math.abs(y0 - y1));
    }
    ctx.restore();
  }
  // Stretches highlighted from outside the charts (a best effort, a surface kind): band + bold line.
  function drawExt(u, s) {
    if (!g.ext?.length) return;
    const ctx = u.ctx, { left, top, width, height } = u.bbox, dpr = devicePixelRatio || 1;
    const X = (i) => u.valToPos(xs()[i], "x", true), Y = (v) => u.valToPos(v, "y", true);
    const c = cssVar("--accent") || "#2563eb";
    ctx.save();
    ctx.beginPath(); ctx.rect(left, top, width, height); ctx.clip();
    for (const [a, b] of g.ext) {
      ctx.fillStyle = c; ctx.globalAlpha = 0.13;
      ctx.fillRect(X(a), top, Math.max(2 * dpr, X(b) - X(a)), height);
      if (s.bars) continue; // columns: the band alone
      ctx.globalAlpha = 1; ctx.strokeStyle = s.color; ctx.lineWidth = 3.5 * dpr;
      ctx.beginPath();
      for (let i = a; i <= b; i++) if (s.values[i] != null) ctx.lineTo(X(i), Y(s.values[i]));
      ctx.stroke();
    }
    ctx.restore();
  }
  // Workout step targets: a light band between the low and high value, dashed edges.
  function drawTargets(u, s) {
    if (!s.targets?.length) return;
    const ctx = u.ctx, { left, top, width, height } = u.bbox, dpr = devicePixelRatio || 1;
    ctx.save();
    ctx.beginPath(); ctx.rect(left, top, width, height); ctx.clip();
    const fg = cssVar("--fg") || "#1b1e25";
    const X = (i) => Math.round(u.valToPos(xs()[i], "x", true)) + 0.5, Y = (v) => Math.round(u.valToPos(v, "y", true)) + 0.5;
    const ts = [...s.targets].sort((p, q) => p.i0 - q.i0);
    for (const t of ts) { // light band per step, the hovered one darker
      ctx.fillStyle = fg; ctx.globalAlpha = u._tgt === t ? 0.08 : 0.03;
      ctx.fillRect(X(t.i0), Y(t.hi), X(t.i1) - X(t.i0), Y(t.lo) - Y(t.hi));
    }
    // The high and the low limit as two continuous lines that step up or down between
    // adjacent steps (a gap without a target breaks them).
    ctx.globalAlpha = 0.42; ctx.strokeStyle = fg; ctx.lineWidth = dpr; ctx.setLineDash([3 * dpr, 2.5 * dpr]);
    for (const key of ["hi", "lo"]) {
      ctx.beginPath();
      ts.forEach((t, k) => {
        const prev = ts[k - 1];
        if (prev && t.i0 - prev.i1 <= 3) ctx.lineTo(X(t.i0), Y(t[key]));
        else ctx.moveTo(X(t.i0), Y(t[key]));
        ctx.lineTo(X(t.i1), Y(t[key]));
      });
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }
  // Multi charts: the hovered dot (g.focus: a line's label and the sample) - the same line's dot
  // on every multi chart of the group, lit like a hovered stat point. onFocus({ label, i } | null)
  // tells other groups of the page, which show it with api.follow.
  // A line with `extend`: dashed and level from its last value to the end of the x axis (the
  // current year's running total: where it ends if nothing more is done).
  function drawExtend(u, s) {
    if (!s.multi) return;
    const ctx = u.ctx, dpr = devicePixelRatio || 1, xv = xs();
    for (const l of s.lines) {
      if (!l.extend || l.hidden) continue;
      const i = l.values.findLastIndex((v) => v != null);
      if (i < 0 || i >= xv.length - 1) continue;
      const y = u.valToPos(l.values[i], "y", true);
      ctx.save();
      ctx.beginPath(); ctx.rect(u.bbox.left, u.bbox.top, u.bbox.width, u.bbox.height); ctx.clip();
      ctx.strokeStyle = l.color; ctx.lineWidth = 1.6 * dpr; ctx.setLineDash([5 * dpr, 4 * dpr]);
      ctx.globalAlpha = l._alpha ?? 1;
      ctx.beginPath(); ctx.moveTo(u.valToPos(xv[i], "x", true), y); ctx.lineTo(u.valToPos(xv[xv.length - 1], "x", true), y); ctx.stroke();
      ctx.restore();
    }
  }
  function drawFocus(u, s) {
    const f = g.focus;
    if (!s.multi || !f) return;
    const k = s.lines.findIndex((l) => l.label === f.label && !l.hidden);
    const v = k < 0 ? null : s.lines[k].values[f.i];
    if (v == null) return;
    const ctx = u.ctx, dpr = devicePixelRatio || 1, c = s.lines[k].color;
    const x = u.valToPos(xs()[f.i], "x", true), y = u.valToPos(v, "y", true);
    ctx.save();
    ctx.beginPath(); ctx.arc(x, y, 11 * dpr, 0, 2 * Math.PI); ctx.fillStyle = withAlpha(c, 0.25); ctx.fill();
    ctx.beginPath(); ctx.arc(x, y, 5.5 * dpr, 0, 2 * Math.PI);
    ctx.fillStyle = c; ctx.fill(); ctx.lineWidth = 2.5 * dpr; ctx.strokeStyle = cssVar("--surface") || "#fff"; ctx.stroke();
    ctx.restore();
  }
  // the visible line of a multi chart nearest to the cursor at sample i (by height)
  function nearestLine(u, s, i) {
    let best = null;
    s.lines.forEach((l) => {
      const v = l.values[i];
      if (l.hidden || v == null) return;
      const d = Math.abs(u.valToPos(v, "y") - u.cursor.top);
      if (!best || d < best.d) best = { d, label: l.label };
    });
    return best?.label ?? null;
  }
  // the value flag of a multi chart: the focused line's value at sample i, beside its dot
  function multiTip(u, s, i) {
    const b = u._tb, l = g.focus && s.lines.find((x) => x.label === g.focus.label && !x.hidden);
    const v = l ? l.values[i] : null;
    if (v == null) { b.tip.hidden = true; return; }
    b.tip.hidden = false;
    // tipAll: every visible line's value at this x, in the order of the lines; the hovered one bold
    const name = (x) => `${x.label}${x.notes?.[i] ? ` · ${x.notes[i]}` : ""}`; // notes: a word per x
    b.tip.innerHTML = s.tipAll
      ? s.lines.filter((x) => !x.hidden && x.values[i] != null).map((x) => `<div class="chart-tip-row${x === l ? " on" : ""}"><i class="chart-tip-dot" style="background:${x.color}"></i><span class="chart-tip-name">${name(x)}</span> <b style="color:${x.color}">${fmtY(s, x.values[i])}</b></div>`).join("")
      : `<span class="chart-tip-name">${name(l)}</span> <b style="color:${l.color}">${fmtY(s, v)}</b>`;
    const left = u.valToPos(xs()[i], "x"), top = u.valToPos(v, "y"), w = u.over.clientWidth;
    const y = s.tipAll ? Math.max(0, Math.min(top - 22, u.over.clientHeight - b.tip.offsetHeight)) : Math.max(0, top - 22);
    b.tip.style.transform = `translate(${left + 14 + Math.max(150, b.tip.offsetWidth) > w ? left - 14 - b.tip.offsetWidth : left + 14}px, ${y}px)`;
  }
  // One series (by label) of the multi charts stands out, the other lines fade; null: all alike.
  function fadeOthers(label) {
    for (const { u, s } of g.plots) {
      if (!s.multi) continue;
      s.lines.forEach((l, k) => { l._alpha = label == null || l.label === label ? 1 : 0.18; u.series[k + 2].alpha = l._alpha; });
      u.redraw(false);
    }
  }
  // Show or hide one series (by label) on every multi chart of the group; its pills turn grey.
  // onToggle(label, off) tells other groups of the page (api.toggleLine sets it from outside).
  function toggleLine(label, set = null) {
    const off = set ?? !g.plots.some(({ s }) => s.multi && s.lines.some((l) => l.label === label && l.hidden));
    for (const { u, s, el } of g.plots) {
      if (!s.multi) continue;
      s.lines.forEach((l, k) => {
        if (l.label !== label) return;
        l.hidden = off;
        u.setSeries(k + 2, { show: !off });
      });
      (s.tags || []).forEach((t, k) => {
        if (t.label !== label) return;
        t.off = off;
        const pill = el.querySelector(`[data-tag="${k}"]`);
        pill?.classList.toggle("off", off);
        pill?.setAttribute("data-tip", t.tip || tt("{0}: {1}{2} · click to {3}", tt(t.label), t.text, t.note || "", off ? tt("show") : tt("hide")));
      });
      placeTags(u, s);
    }
    if (g.focus?.label === label) g.focus = null;
    if (off) fadeOthers(g.emphasized ?? null);
    g.plots.forEach(({ u }) => u.redraw(false));
    if (set == null) onToggle(label, off);
  }

  // The goal: a faint dashed line, a bit stronger while its stat is hovered or clicked.
  function drawGoal(u, s) {
    if (s.goal == null || u.scales.y.min == null) return;
    const ctx = u.ctx, { left, top, width, height } = u.bbox, dpr = devicePixelRatio || 1;
    const on = g.mark?.u === u && g.mark.goal, y = Math.round(u.valToPos(s.goal, "y", true)) + 0.5;
    if (y < top || y > top + height) return;
    ctx.save();
    ctx.strokeStyle = cssVar("--fg") || "#1b1e25"; ctx.globalAlpha = on ? 0.65 : 0.32;
    ctx.lineWidth = (on ? 1.4 : 1) * dpr; ctx.setLineDash([5 * dpr, 4 * dpr]);
    ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(left + width, y); ctx.stroke();
    ctx.restore();
  }

  // The series as shown: with the values a stat put in place of its own (mark `swap`).
  function shownAs(u, s) {
    return u._swap ? { ...s, values: u._swap[0], lines: s.lines?.map((l, k) => ({ ...l, values: u._swap[k + 1] })) } : s;
  }
  function swapValues(u, s, swap = null) {
    if ((u._swap || null) === swap) return;
    u._swap = swap;
    u.setData([xs(), ...(swap || [s.values, ...(s.lines || []).map((l) => l.values)])]);
  }

  // Hovered stat: the point (max/min), the climbs/descents, or a line at the value (average).
  function drawMark(u, s) {
    const m = g.mark;
    if (!m || m.u !== u) return;
    if (m.s) s = m.s; // a pill's own colour and series
    const ctx = u.ctx, { left, top, width, height } = u.bbox, dpr = devicePixelRatio || 1;
    const X = (i) => u.valToPos(xs()[i], "x", true), Y = (v) => u.valToPos(v, "y", true);
    ctx.save();
    ctx.beginPath(); ctx.rect(left, top, width, height); ctx.clip();
    ctx.strokeStyle = ctx.fillStyle = s.color;
    if (m.band) { // a stretch of the x axis (the days an activity icon stands for)
      const c = cssVar("--accent") || s.color;
      const x0 = u.valToPos(m.band[0], "x", true), x1 = Math.max(x0 + 2 * dpr, u.valToPos(m.band[1], "x", true));
      ctx.fillStyle = withAlpha(c, 0.14);
      ctx.fillRect(x0, top, x1 - x0, height);
      ctx.fillStyle = withAlpha(c, 0.6);
      ctx.fillRect(x0, top, dpr, height);
      ctx.fillRect(x1 - dpr, top, dpr, height);
    }
    else if (m.ranges && s.bars) { // columns: the marked ones in full colour, the others faded
      ctx.fillStyle = withAlpha(cssVar("--surface") || "#ffffff", 0.55);
      ctx.fillRect(left, top, width, height);
      ctx.restore();
      strongBars(u, s, m.ranges.flatMap(([a, b]) => [...Array(b - a + 1)].map((_, k) => a + k)));
      return;
    }
    else if (m.ranges) {
      const c = m.color || s.color;
      for (const [a, b] of m.ranges) {
        ctx.fillStyle = withAlpha(c, 0.2);
        if (!m.bold) ctx.fillRect(X(a), top, Math.max(2 * dpr, X(b) - X(a)), height);
        ctx.beginPath(); ctx.lineWidth = 3.5 * dpr; ctx.strokeStyle = c;
        for (let i = a; i <= b; i++) if (s.values[i] != null) ctx.lineTo(X(i), Y(s.values[i]));
        ctx.stroke();
      }
    }
    else if (m.y != null) {
      const y = Math.round(Y(m.y)) + 0.5;
      ctx.lineWidth = 1.5 * dpr; ctx.setLineDash([6 * dpr, 4 * dpr]);
      ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(left + width, y); ctx.stroke();
    }
    else if (m.i != null) {
      const x = X(m.i), y = Y(s.values[m.i]);
      ctx.lineWidth = dpr; ctx.setLineDash([3 * dpr, 3 * dpr]); ctx.strokeStyle = withAlpha(s.color, 0.8);
      ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, top + height); ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath(); ctx.arc(x, y, 12 * dpr, 0, 2 * Math.PI); ctx.fillStyle = withAlpha(s.color, 0.25); ctx.fill();
      ctx.beginPath(); ctx.arc(x, y, 6.5 * dpr, 0, 2 * Math.PI);
      ctx.fillStyle = s.color; ctx.fill(); ctx.lineWidth = 2.5 * dpr; ctx.strokeStyle = cssVar("--surface") || "#fff"; ctx.stroke();
      // the value in a small white label beside the point
      const txt = fmtY(s, s.values[m.i]);
      ctx.font = `600 ${12 * dpr}px Roboto, system-ui, sans-serif`;
      const w = ctx.measureText(txt).width + 12 * dpr, h = 20 * dpr;
      const lx = x + 16 * dpr + w > left + width ? x - 16 * dpr - w : x + 16 * dpr, ly = Math.max(top + 2 * dpr, Math.min(y - h / 2, top + height - h - 2 * dpr));
      ctx.fillStyle = cssVar("--surface") || "#fff"; ctx.shadowColor = "rgba(0,0,0,.18)"; ctx.shadowBlur = 6 * dpr;
      ctx.beginPath(); ctx.roundRect(lx, ly, w, h, 5 * dpr); ctx.fill(); ctx.shadowBlur = 0;
      ctx.fillStyle = s.color; ctx.textAlign = "left"; ctx.textBaseline = "middle"; ctx.fillText(txt, lx + 6 * dpr, ly + h / 2);
    }
    ctx.restore();
  }
  // What a stat refers to, from its mark.
  function markFor(s, mark) {
    const v = s.values;
    if (typeof mark === "number") return { y: mark };
    if (mark?.goal) return { goal: true };
    if (mark?.swap) return { swap: mark.swap };
    if (mark?.ranges) return mark;
    if (mark?.values) return { i: mark.i, s: { ...s, color: mark.color || s.color, values: mark.values } }; // a point of one line
    if (mark === "max" || mark === "min") {
      let best = null;
      for (let i = 0; i < v.length; i++) if (v[i] != null && (best == null || (mark === "max" ? v[i] > v[best] : v[i] < v[best]))) best = i;
      return { i: best };
    }
    if (mark === "up" || mark === "down") return { ranges: chartSlopes(v, mark === "up" ? 1 : -1) };
    return null;
  }

  function drawPins(u) {
    if (!g.pins.length) return;
    const ctx = u.ctx, { top, height } = u.bbox, dpr = devicePixelRatio || 1;
    ctx.save();
    ctx.strokeStyle = cssVar("--chart-pin") || cssVar("--fg"); ctx.lineWidth = 1.25 * dpr; ctx.setLineDash([4 * dpr, 3 * dpr]);
    for (const p of g.pins) {
      const px = Math.round(u.valToPos(xs()[p], "x", true));
      if (px < u.bbox.left || px > u.bbox.left + u.bbox.width) continue;
      ctx.beginPath(); ctx.moveTo(px, top); ctx.lineTo(px, top + height); ctx.stroke();
    }
    ctx.restore();
  }

  // Value flag next to the point, exact x on the x axis, map sync.
  function cursorMoved(u, s) {
    s = shownAs(u, s);
    const i = u.cursor.idx, b = u._tb;
    const barAt = s.bars && u.cursor.left >= 0 ? i : null;
    if (s.bars && u._barIdx !== barAt) { u._barIdx = barAt; u.redraw(false); } // the hovered column
    // two recordings: where the cursor is on the shared clock, and whether this one was there
    const at = pair && u.cursor.left >= 0 ? u.posToVal(u.cursor.left, "x") : null;
    const away = at != null && (i == null || Math.abs(xs()[i] - at) > gapS);
    if (pair) {
      u.root.classList.toggle("tb-nodata", away);
      // sent on only while the pointer is on these charts (and once more when it leaves)
      if (u === g.plots[0]?.u && !g.following) {
        const own = root.matches(":hover");
        if (own || g.leading) { g.leading = own && at != null; pair.cursor(own ? at : null); }
      }
    }
    const show = i != null && u.cursor.left >= 0 && !away;
    hoverClimb(u, s, show ? i : null);
    b.tip.hidden = b.xflag.hidden = !show;
    if (!show && u._tgt) { u._tgt = null; u.redraw(false); }
    if (!show) {
      if (u === g.plots[0]?.u) { g.hoverIdx = null; onHover(null); }
      if (s.multi && g.focus && !g.plots.some(({ u: p }) => p.root.parentElement?.classList.contains("hot"))) {
        g.focus = null;
        g.plots.forEach(({ u: p }) => p.redraw(false));
        onFocus(null);
      }
      return;
    }
    if (s.multi) {
      // the hovered chart picks the dot; the other multi charts of the group follow it
      if (u.root.parentElement?.classList.contains("hot")) {
        const label = nearestLine(u, s, i);
        if (label !== g.focus?.label || i !== g.focus?.i) {
          g.focus = label == null ? null : { label, i };
          g.plots.forEach(({ u: p, s: ps }) => { if (ps.multi && p !== u) multiTip(p, ps, i); p.redraw(false); });
          onFocus(g.focus);
        }
      }
      multiTip(u, s, i);
      b.xflag.textContent = fmtX(xs()[i], true);
      b.xflag.style.left = `${u.over.offsetLeft + u.cursor.left}px`;
      b.xflag.style.top = `${u.over.offsetTop + u.over.offsetHeight + 1}px`;
      return;
    }
    const v = s.values[i];
    const t = s.targets?.find((x) => i >= x.i0 && i <= x.i1) || null;
    const z = zoneOf(s, v);
    b.tip.innerHTML = s.lines?.length
      ? [{ label: s.label, color: s.color, values: s.values }, ...s.lines].map((l) => {
        // s.hold: values only on some days (sessions) - the last one before, with its date
        let j = i;
        if (s.hold && l.values[j] == null) { while (j > 0 && l.values[j] == null) j--; }
        const on = j !== i && l.values[j] != null ? ` <span class="chart-tip-name">${fmtDate(xs()[j]).replace(/ \d{4}$/, "")}</span>` : "";
        return `<div><span class="chart-tip-name">${l.label}</span>${on} <b style="color:${l.color}">${l.fmt ? (l.values[j] == null ? "–" : l.fmt(l.values[j])) : fmtY(s, l.values[j])}</b></div>`;
      }).join("")
      : `<span class="chart-tip-name">${s.label}</span> <b style="color:${colorAt(s, v)}">${fmtY(s, v)}</b>${z?.label ? ` <span class="chart-tip-name">· ${tt(z.label)}</span>` : ""}${surfaceAt(s, i) ? `<div class="chart-tip-target"><span class="surface-swatch s-${surfaceAt(s, i)}"></span>${SURFACE_LABEL[surfaceAt(s, i)]}</div>` : ""}${t ? `<div class="chart-tip-target"><span class="chart-tip-swatch"></span>${tt("Target {0}–{1}{2}", num(t.lo, s.dec), num(t.hi, s.dec), s.unit ? " " + s.unit : "")}${v != null && (v < t.lo || v > t.hi) ? ` <span class="chart-tip-out">${v < t.lo ? tt("below") : tt("above")}</span>` : ""}</div>` : ""}`;
    // a stretch under the cursor (s.climbs.tip): its line in the value flag
    const st = s.climbs?.tip && s.climbs.items.find((c) => i >= c.i0 && i <= c.i1);
    if (st) b.tip.insertAdjacentHTML("beforeend", `<div class="chart-tip-target">${s.climbs.tip(st.i0, st.i1, i)}</div>`);
    b.tip.insertAdjacentHTML("beforeend", secTip(u, s, i));
    if (u._tgt !== t) { u._tgt = t; u.redraw(false); }
    const vt = v ?? (s.hold ? s.values.slice(0, i).findLast((x) => x != null) : null); // the tooltip at the held value
    const top = vt == null ? 0 : u.valToPos(vt, "y");
    const left = u.cursor.left, w = u.over.clientWidth;
    b.tip.style.transform = `translate(${left + 12 + 150 > w ? left - 12 - b.tip.offsetWidth : left + 12}px, ${Math.max(0, top - 22)}px)`;
    b.xflag.textContent = fmtX(xs()[i], true);
    b.xflag.style.left = `${u.over.offsetLeft + left}px`;
    b.xflag.style.top = `${u.over.offsetTop + u.over.offsetHeight + 1}px`;
    if (u === g.plots[0]?.u && g.hoverIdx !== i) { g.hoverIdx = i; onHover(i); }
  }

  function addPin(i) {
    if (i == null) return;
    g.pins = g.pins.includes(i) ? g.pins.filter((p) => p !== i) : [...g.pins, i].slice(-4);
    renderPins();
    g.plots.forEach(({ u }) => u.redraw(false));
    showReset(g.pins.length > 0 || g.range != null);
    onState();
  }
  // Pinned values: a small label per chart above each pinned line.
  function renderPins() {
    for (const { u, s } of g.plots) {
      u._tb.pins.innerHTML = g.pins.map((p) => {
        const px = u.valToPos(xs()[p], "x");
        if (px < 0 || px > u.over.clientWidth) return "";
        const vals = [{ color: colorAt(s, s.values[p]), values: s.values }, ...(s.lines || [])]
          .map((l) => `<b style="color:${l.color}">${fmtY(s, l.values[p])}</b>`).join("");
        return `<div class="chart-pin" style="left:${u.over.offsetLeft + px}px"><span>${fmtX(xs()[p], true)}</span>${vals}</div>`;
      }).join("");
    }
  }

  // Animated range change (ease-out, 260 ms) on all charts of the group.
  let anim = null;
  function zoomTo(to) {
    const u0 = g.plots[0]?.u;
    if (!u0) return;
    const from = [u0.scales.x.min, u0.scales.x.max];
    const target = to || pair?.range || [xs()[0], xs()[xs().length - 1]];
    cancelAnimationFrame(anim);
    const t0 = performance.now();
    const step = (t) => {
      const k = Math.min(1, (t - t0) / 260), e = 1 - (1 - k) ** 3;
      g.range = [from[0] + (target[0] - from[0]) * e, from[1] + (target[1] - from[1]) * e];
      g.plots.forEach(({ u }) => u.setScale("x", { min: g.range[0], max: g.range[1] }));
      renderPins();
      if (k < 1) anim = requestAnimationFrame(step);
      else { g.range = to ? target : null; showReset(g.pins.length > 0 || g.range != null); renderSummaries(); onState(); }
    };
    anim = requestAnimationFrame(step);
  }

  function build() {
    g.plots.forEach(({ u }) => u.destroy());
    g.plots = [];
    g.yw = {};
    g.tagW = 0;
    if (shared) shared.yw ??= {};
    root.innerHTML = "";
    for (const s of series) buildOne(s);
    finish();
  }
  function setHeight({ u, s }, h) { s.height = h; u.setSize({ width: u.width, height: h }); renderPins(); placeTags(u, s); }
  // One chart: its card before `before` (null: at the end), its plot at `at` in g.plots.
  function buildOne(s, before = null, at = g.plots.length) {
    // colours for the current theme, always from the original ones (theme switches rebuild)
    s._color ??= s.color; s.color = muteDark(s._color);
    (s.lines || []).forEach((l) => { l._color ??= l.color; l.color = muteDark(l._color); });
    (s.zones || []).forEach((z) => { z._color ??= z.color; z.color = muteDark(z._color); });
    if (s.multi) { s.values = xs().map(() => null); (s.tags || []).forEach((t) => { t._color ??= t.color; t.color = muteDark(t._color); }); }
    const el = block(s);
    root.insertBefore(el, before);
    const holder = el.querySelector(".chart-plot");
    const u = new uPlot(opts(s, holder.clientWidth || 600), [xs(), s.values, ...(s.lines || []).map((l) => l.values)], holder);
    const tip = Object.assign(document.createElement("div"), { className: "chart-tip", hidden: true });
    const xflag = Object.assign(document.createElement("div"), { className: "chart-xflag", hidden: true });
    const pins = Object.assign(document.createElement("div"), { className: "chart-pins" });
    u.over.appendChild(tip);
    u.root.appendChild(xflag); u.root.appendChild(pins);
    u._tb = { tip, xflag, pins, tags: s.tags ? el.querySelector(".chart-tags") : null, marks: el.querySelector(".chart-marks:not(.chart-health)"), health: el.querySelector(".chart-health") };
    if (s.marks) bindMarks(u, s);
    if (hasSec(s)) { bindSections(u, el, secOf(s)); placeSections(u, s); }
    if (s.climbs) { bindClimbs(u, s); placeClimbs(u, s); }
    // Reset: a refresh pictogram in the plot's top right corner, only when needed.
    const reset = Object.assign(document.createElement("button"), { className: "chart-reset", hidden: true, title: tt("Reset zoom and pins") });
    reset.dataset.chartReset = "";
    reset.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg>`;
    u.root.appendChild(reset);
    draggable(el);
    // Grip on the card's bottom edge: drag up / down to change the chart height (this visit).
    cardResize(el, () => u.height, (h) => setHeight({ u, s }, h), 120, 640);
    // The horizontal crosshair line only in the hovered chart.
    u.over.addEventListener("mouseenter", () => holder.classList.add("hot"));
    u.over.addEventListener("mouseleave", () => {
      holder.classList.remove("hot");
      if (s.multi && g.focus) {
        g.focus = null;
        g.plots.forEach(({ u: p }) => { p._tb.tip.hidden = true; p.redraw(false); });
        onFocus(null);
      }
    });
    u.over.addEventListener("click", () => {
      if (g.dragged) { g.dragged = false; return; }
      if (u.root.classList.contains("tb-nodata")) return;
      const i = u.cursor.idx;
      addPin(i);
      if (i != null) pair?.pin(xs()[i], g.pins.includes(i));
    });
    reset.onclick = () => { api.reset(); pair?.reset(); };
    el.querySelectorAll("[data-stat]").forEach((st) => {
      st.onmouseenter = () => {
        const m = markFor(s, s.stats[st.dataset.stat][2]);
        if (!m) return;
        const prev = g.mark?.u;
        swapValues(u, s, m.swap || null);
        g.mark = { ...m, u }; st.classList.add("on"); u.redraw(false);
        if (prev && prev !== u) prev.redraw(false);
        if (m.i != null) onHover(m.i); // a point is shown on the map too
        if (m.ranges?.length) onRanges(m.ranges); // and stretches (best 20 min, climbs, above Z2…)
      };
      st.onmouseleave = () => {
        st.classList.remove("on");
        swapValues(u, s);
        if (g.pinnedStat?.isConnected) { g.pinnedStat.onmouseenter(); return; } // a clicked stat stays marked
        g.mark = null; u.redraw(false); onHover(null); onRanges(null);
      };
      // a click keeps the stat's marking (until it is clicked again)
      st.restore = () => swapValues(u, s);
      st.onclick = () => {
        const was = g.pinnedStat === st;
        g.pinnedStat?.classList.remove("pinned");
        if (!was) g.pinnedStat?.restore(); // the stat clicked before, maybe on another chart
        g.pinnedStat = was ? null : st;
        if (!was) { st.classList.add("pinned"); st.onmouseenter(); }
      };
    });
    // A value pill highlights its point (current value, max, min) in its own colour.
    el.querySelectorAll("[data-tag]").forEach((st) => {
      const t = s.tags[st.dataset.tag];
      if (s.multi) { // a series pill: hovering lights its last dot (`whole`: the whole line), a click hides / shows it
        st.onclick = () => toggleLine(t.label);
        if (t.whole) {
          st.onmouseenter = () => { if (!t.off) { fadeOthers(t.label); st.classList.add("on"); } };
          st.onmouseleave = () => { fadeOthers(g.emphasized ?? null); st.classList.remove("on"); };
          return;
        }
        st.onmouseenter = () => {
          if (t.off || t.i == null) return;
          g.focus = { label: t.label, i: t.i }; st.classList.add("on");
          g.plots.forEach(({ u: p }) => p.redraw(false));
        };
        st.onmouseleave = () => { st.classList.remove("on"); g.focus = null; g.plots.forEach(({ u: p }) => p.redraw(false)); };
        return;
      }
      st.onmouseenter = () => {
        if (t.i == null || t.mark === false) return; // a latest value: its point is the line's end, next to the pill
        const vals = t.values || s.values;
        g.mark = t.range ? { ranges: [t.range], bold: true, u, s: { ...s, color: t.color, values: vals } } // a stretch: the line drawn thick
          : { i: t.i, u, s: { ...s, color: t.color, values: vals } };
        st.classList.add("on"); u.redraw(false);
      };
      st.onmouseleave = () => { g.mark = null; st.classList.remove("on"); u.redraw(false); };
    });
    g.plots.splice(at, 0, { u, s, el });
    placeTags(u, s);
    ro.observe(holder); // the plot area changes when the pill column takes its width
  }
  // Summaries under the charts: written for the days in view (the whole period, or the zoom).
  function renderSummaries() {
    const v = xs(), [a, b] = g.range || [v[0], v[v.length - 1]];
    let i0 = v.findIndex((t) => t >= a - 43200), i1 = v.findLastIndex((t) => t <= b + 43200);
    if (i0 < 0) i0 = 0;
    g.plots.forEach(({ s, el }) => {
      const box = s.summary && el.querySelector(".chart-summary");
      if (!box) return;
      // plain text, or columns [{ title, text }] each under a small title
      const text = i1 >= i0 ? s.summary.text(i0, i1) : "";
      const cols = Array.isArray(text);
      box.classList.toggle("cols", cols);
      box.style.setProperty("--n", cols ? text.length : 1);
      box.innerHTML = cols ? text.map((c) => `<span class="chart-summary-col"><span class="chart-summary-head">${sumHtml(c.title)}</span>${sumHtml(c.text)}</span>`).join("") : sumHtml(text);
      box.hidden = !text.length;
    });
  }
  // A marked date or stretch → a span the hover below reads (x in unix seconds, at noon UTC); a
  // group of sessions ("label|date,date…") → the label of their dots series and their days.
  const sumHtml = (t) => esc(t).replace(/\uE000([drs]):([^\uE001]*)\uE001([^\uE002]*)\uE002/g, (m, kind, at, words) => {
    if (kind === "s") {
      const [label, list = ""] = at.split("|");
      return `<span class="sum-at" data-set="${label}" data-days="${list.split(",").map((d) => Math.floor(Date.parse(d + "T00:00:00Z") / 86400000)).join(",")}">${words}</span>`;
    }
    const [a, b = a] = at.split("~").map((d) => Date.parse(d + "T00:00:00Z") / 1000);
    return `<span class="sum-at" data-x0="${a}" data-x1="${b}">${words}</span>`;
  });
  // Hovering a date: the cursor line on that day on every chart (with its values); a stretch:
  // shaded on every chart.
  // Hovering a group of sessions: their dots ringed and the others dimmed, with the icons under
  // the axis, on its chart; it stays while the pointer is on that chart (to reach a dot or an
  // icon), until another mark of a summary is hovered.
  function sumSetOn(u) { return !!g.sumSet && u.series.some((x) => x.label === g.sumSet.label); }
  const setSumSet = (v) => {
    if (!g.sumSet && !v) return;
    g.sumSet = v;
    g.plots.forEach(({ u, s }) => { u.redraw(false); placeMarks(u, s); });
  };
  root.addEventListener("mouseover", (e) => {
    if (g.sumSet && !g.sumSet.el.contains(e.target)) setSumSet(null);
    const at = e.target.closest?.(".sum-at");
    if (!at || at === g.sumAt) return;
    g.sumAt = at;
    if (at.dataset.set != null) {
      const el = g.plots.find((p) => p.el.contains(at))?.el;
      if (el) setSumSet({ label: at.dataset.set, days: new Set(at.dataset.days.split(",").map(Number)), el, at });
      return;
    }
    if (g.sumSet) setSumSet(null);
    const x0 = +at.dataset.x0, x1 = +at.dataset.x1;
    // each chart its own line (a cursor set from code is not passed on to the linked charts)
    if (x0 === x1) g.plots.forEach(({ u }) => u.setCursor({ left: u.valToPos(x0, "x"), top: -10 }));
    else { g.sumBand = [x0, x1]; g.plots.forEach(({ u }) => u.redraw(false)); }
  });
  root.addEventListener("mouseout", (e) => {
    const at = e.target.closest?.(".sum-at");
    if (!at || at !== g.sumAt || at.contains(e.relatedTarget)) return;
    g.sumAt = null;
    if (at.dataset.set != null) return; // a group stays (see above)
    if (g.sumBand) { g.sumBand = null; g.plots.forEach(({ u }) => u.redraw(false)); }
    else g.plots.forEach(({ u }) => u.setCursor({ left: -10, top: -10 }));
  });
  root.addEventListener("mouseleave", () => setSumSet(null));
  // The group hovered in a summary: a ring round each of its dots, the other dots dimmed.
  function drawSumSet(u, s) {
    if (!sumSetOn(u)) return;
    const ctx = u.ctx, dpr = devicePixelRatio || 1, x = u.data[0], days = g.sumSet.days;
    const c = cssVar("--accent") || "#5b8def", bg = cssVar("--surface") || "#ffffff";
    const dotSeries = (s.lines || []).map((l, j) => (l.dots ? j + 2 : -1)).filter((k) => k > 0 && u.series[k]?.show);
    ctx.save();
    ctx.beginPath(); ctx.rect(u.bbox.left, u.bbox.top, u.bbox.width, u.bbox.height); ctx.clip();
    for (const k of dotSeries) {
      const hit = u.series[k].label === g.sumSet.label;
      u.data[k].forEach((v, i) => {
        if (v == null) return;
        const px = u.valToPos(x[i], "x", true), py = u.valToPos(v, "y", true);
        ctx.beginPath(); ctx.arc(px, py, (hit && days.has(Math.floor(x[i] / 86400)) ? 6.5 : 4.5) * dpr, 0, 2 * Math.PI);
        if (hit && days.has(Math.floor(x[i] / 86400))) { ctx.lineWidth = 2 * dpr; ctx.strokeStyle = c; ctx.stroke(); }
        else { ctx.fillStyle = withAlpha(bg, 0.72); ctx.fill(); }
      });
    }
    ctx.restore();
  }
  // The stretch hovered in a summary: shaded behind the lines, edged by thin lines.
  function drawSumBand(u) {
    if (!g.sumBand) return;
    const ctx = u.ctx, { left, top, width, height } = u.bbox, dpr = devicePixelRatio || 1, c = cssVar("--accent") || "#5b8def";
    const x0 = u.valToPos(g.sumBand[0], "x", true), x1 = Math.max(x0 + 2 * dpr, u.valToPos(g.sumBand[1], "x", true));
    ctx.save();
    ctx.beginPath(); ctx.rect(left, top, width, height); ctx.clip();
    ctx.fillStyle = withAlpha(c, 0.12); ctx.fillRect(x0, top, x1 - x0, height);
    ctx.fillStyle = withAlpha(c, 0.55); ctx.fillRect(x0, top, dpr, height); ctx.fillRect(x1 - dpr, top, dpr, height);
    ctx.restore();
  }
  function finish() {
    if (g.range) g.plots.forEach(({ u }) => u.setScale("x", { min: g.range[0], max: g.range[1] }));
    renderSummaries();
    g.plots.forEach(({ u, s }) => placeTags(u, s)); // the charts built first take the widest pill column
    renderPins();
    fitSide();
    alignAxes();
  }
  const yws = () => (shared ? (shared.yw ??= {}) : g.yw);
  // Charts built before the widest y axis was known take its width now.
  function alignAxes() {
    const w = Math.max(0, ...Object.values(yws()));
    g.plots.forEach(({ u }) => { if (Math.abs((u.axes[1]._size || 0) - w) > 0.5) u.setSize({ width: u.width, height: u.height }); });
  }
  // The side column of every chart in the group is as wide as the widest stat or legend
  // (one width for all, so the charts stay equally wide, without empty space beside the pills).
  function fitSide() {
    let w = 0;
    root.querySelectorAll(".chart-stats:not(.chart-tags)").forEach((st) => {
      for (const c of st.children) w = Math.max(w, c.getBoundingClientRect().width);
    });
    if (w) root.style.setProperty("--side-w", `${Math.ceil(w) + 2}px`);
    requestAnimationFrame(() => {
      g.plots.forEach(fit); // plots take the freed width
      // a chart with many stats grows so its pills never stick out of the card
      g.plots.forEach(({ u, s, el }) => {
        const st = el.querySelector(".chart-stats:not(.chart-tags)"), fr = el.querySelector(".chart-frame");
        if (!st || !fr || getComputedStyle(st).flexDirection === "row") return;
        const extra = st.scrollHeight - fr.offsetHeight;
        if (extra > 0) { s.height = u.height + extra; u.setSize({ width: u.width, height: s.height }); renderPins(); }
      });
    });
  }

  const fit = ({ u, s, el }) => {
    const w = el.querySelector(".chart-plot").clientWidth;
    if (w && Math.abs(w - u.width) > 2) {
      u.setSize({ width: w, height: s.height || CHART_H }); renderPins();
    }
  };
  const ro = new ResizeObserver(() => g.plots.forEach(fit));
  // Light / dark switched: build again with the new colours (pins and zoom are kept).
  const themeWatch = new MutationObserver(() => {
    if (!root.isConnected) { themeWatch.disconnect(); return; }
    build();
    requestAnimationFrame(renderPins); // pin labels need the new plots laid out
  });
  themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  ro.observe(root);
  build();

  const api = {
    get changed() { return g.pins.length > 0 || g.range != null; },
    setKind(k) { if (k === g.kind) return; g.kind = k; g.range = null; g.pins = []; fade(build); },
    setSeries(list) { series = list; fade(build); },
    // Draw one chart again (a unit switched): the others and the page stay as they are.
    replace(next) {
      const at = g.plots.findIndex((x) => x.s.key === next.key);
      if (at < 0) return;
      const old = g.plots[at], before = old.el.nextSibling;
      series = series.map((x) => (x.key === next.key ? next : x));
      next.height = old.s.height ?? next.height; // a height dragged this visit stays
      root.style.minHeight = `${root.offsetHeight}px`; // the page does not jump while it is rebuilt
      ro.unobserve(old.el.querySelector(".chart-plot"));
      old.u.destroy(); old.el.remove(); g.plots.splice(at, 1);
      buildOne(next, before, at);
      finish();
      requestAnimationFrame(() => { root.style.minHeight = ""; });
    },
    // Show or hide the icon strip of the charts that have one.
    showMarks(on) { g.plots.forEach(({ u, s, el }) => { const m = el.querySelector(".chart-marks:not(.chart-health)"); if (m) { m.hidden = !on; s.marksHidden = !on; placeMarks(u, s); } }); },
    // Show or hide one chart; the others stay as they are (no rebuild, no fade).
    show(key, on) {
      if (on) g.hidden.delete(key); else g.hidden.add(key);
      const p = g.plots.find((x) => x.s.key === key);
      if (!p) return;
      p.el.hidden = !on;
      if (on) { fit(p); p.u.redraw(false); placeTags(p.u, p.s); }
    },
    reset() { g.pins = []; renderPins(); g.plots.forEach(({ u }) => u.redraw(false)); zoomTo(null); showReset(false); },
    // Highlight samples i0..i1 on all charts (null clears).
    // Highlight stretches [[i0, i1], …] on all charts (null clears).
    highlight(ranges) { g.ext = ranges; g.plots.forEach(({ u }) => u.redraw(false)); },
    // Road surface on the chart `key` (falls back to the first chart): ranges [[i0, i1, kind]].
    // Unknown stretches are not drawn. The kinds are pills in the side column (share of the
    // distance); hovering one calls onKind(kind | null) to highlight it on the charts and map.
    surface(key, ranges, shares = {}, onKind = () => {}) {
      const p = g.plots.find((x) => x.s.key === key) || g.plots[0];
      if (!p) return;
      g.surface = { key: p.s.key, ranges: ranges.filter((r) => r[2] !== "unknown") };
      p.el.querySelectorAll(".surface-stat").forEach((x) => x.remove());
      const total = Object.values(shares).reduce((x, y) => x + y, 0) || 1;
      const kinds = SURFACE_KINDS.filter((k) => k !== "unknown" && shares[k]);
      p.el.querySelector(".chart-stats").insertAdjacentHTML("beforeend", kinds.map((k) =>
        `<div class="chart-stat surface-stat" data-surface="${k}" data-tip="${tt("{0} road (OpenStreetMap): {1} km", tt(SURFACE_LABEL[k]), num(shares[k] / 1000, 2))}">
          <span class="chart-stat-label">${SURFACE_LABEL[k]}</span><span class="chart-ribbon s-${k}" style="--c:${SURFACE_COLOR[k]}">${num((shares[k] / total) * 100)}%</span></div>`).join(""));
      p.el.querySelectorAll(".surface-stat").forEach((el) => {
        el.onmouseenter = () => { el.classList.add("on"); onKind(el.dataset.surface); };
        el.onmouseleave = () => { el.classList.remove("on"); onKind(null); };
      });
      fitSide();
      p.u.setData(p.u.data); // y range again: room for the strip under the line (x keeps g.range)
    },
    // Show sample i on all charts (e.g. hovered on the map); null hides it.
    hover(i) {
      const p = g.plots[0];
      if (!p) return;
      p.u.setCursor(i == null ? { left: -10, top: -10 } : { left: p.u.valToPos(xs()[i], "x"), top: -10 });
    },
    toggleLine(label, off) { toggleLine(label, off); },
    // What is hovered on another group: the crosshair at sample i and the dot of the line with
    // that label, if there is one here; null clears.
    follow(f) {
      const p = g.plots[0];
      if (!p) return;
      const at = f ? xs()[f.i] : null, there = at != null && at >= p.u.scales.x.min && at <= p.u.scales.x.max;
      g.focus = there ? { label: f.label, i: f.i } : null;
      p.u.setCursor(there ? { left: p.u.valToPos(at, "x"), top: -10 } : { left: -10, top: -10 });
      g.plots.forEach(({ u }) => u.redraw(false));
    },
    // The height of its charts, set from outside (two groups in one card with one grip).
    get height() { return g.plots[0]?.u.height; },
    // the x axis as drawn, for a chart of another kind under this one: its range, the plot's
    // edges on the page (px), its ticks [[x, label]]
    get xAxis() {
      const u = g.plots[0]?.u;
      if (u?.scales.x.min == null) return null;
      const { left, right } = u.over.getBoundingClientRect(), { _splits: at, _values: labels } = u.axes[0];
      return { min: u.scales.x.min, max: u.scales.x.max, left, right, ticks: (at || []).map((v, i) => [v, labels?.[i] ?? ""]) };
    },
    // (`key`: of one chart)
    setHeight(h, key = null) { g.plots.forEach((p) => { if (key == null || p.s.key === key) setHeight(p, h); }); },
    // Two recordings (kind "together"): what was done on the other one's charts.
    hoverX(at) {
      const p = g.plots[0];
      if (!p) return;
      const i = at == null ? null : nearestIdx(at);
      const there = i != null && Math.abs(xs()[i] - at) <= gapS && at >= p.u.scales.x.min && at <= p.u.scales.x.max;
      g.following = true; // not sent back
      p.u.setCursor(there ? { left: p.u.valToPos(at, "x"), top: -10 } : { left: -10, top: -10 });
      g.following = false;
    },
    zoom(range) { zoomTo(range); },
    pin(at, on) {
      const i = nearestIdx(at);
      const near = g.pins.filter((q) => Math.abs(xs()[q] - at) <= gapS);
      if (on && !near.length && Math.abs(xs()[i] - at) <= gapS) addPin(i);
      if (!on) near.forEach(addPin);
    },
    // stretches [[x0, x1], …] of the shared clock highlighted (null clears)
    highlightX(ranges) {
      const own = ranges?.map(([a, b]) => [nearestIdx(a), nearestIdx(b)]).filter(([a, b]) => b > a);
      api.highlight(own?.length ? own : null);
    },
    // Another part of the page points at one series (by label): the other lines fade; null clears.
    emphasize(label) {
      g.emphasized = label;
      fadeOthers(label);
    },
    // Groups sharing `shared` (one page): after all are built, take the widest y axis and pill
    // column of the page.
    realign() {
      g.plots.forEach(({ u, s }) => placeTags(u, s));
      alignAxes();
      requestAnimationFrame(() => g.plots.forEach(fit));
    },
    destroy() { ro.disconnect(); themeWatch.disconnect(); g.plots.forEach(({ u }) => u.destroy()); },
  };
  return api;
  // Drag a chart card (anywhere but the plot and its stats) to change the order of the charts.
  function draggable(el) {
    el.addEventListener("mousedown", (e) => { el.draggable = !e.target.closest(".u-over, .chart-stat, button, a"); });
    el.addEventListener("dragstart", (e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", el.dataset.key); root._drag = el; el.classList.add("dragging"); });
    el.addEventListener("dragend", () => {
      el.classList.remove("dragging"); el.draggable = false; root._drag = null;
      const order = [...root.querySelectorAll(".chart-block")].map((b) => b.dataset.key);
      series = order.map((k) => series.find((x) => x.key === k)).filter(Boolean);
      onOrder(order);
    });
    el.addEventListener("dragover", (e) => {
      const d = root._drag;
      if (!d || d === el) return;
      e.preventDefault();
      const r = el.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2;
      if (after ? el.nextElementSibling !== d : el.previousElementSibling !== d) el.parentNode.insertBefore(d, after ? el.nextElementSibling : el);
    });
  }
  // Reset sits in each chart's top right corner, only when there is something to reset.
  function showReset(on) { root.querySelectorAll("[data-chart-reset]").forEach((b) => { b.hidden = !on; }); }
  function fade(fn) { root.classList.add("chart-fade"); setTimeout(() => { fn(); root.classList.remove("chart-fade"); onState(); }, 150); }
}

const SURFACE_STRIP_PX = 9; // height of the road surface strip at the bottom of a chart
// Road surface kinds: the same hatching on the chart strip, the legend and the shares bar.
const SURFACE_KINDS = ["paved", "gravel", "dirt", "unknown"];
const SURFACE_LABEL = { paved: tt("Paved"), gravel: tt("Gravel"), dirt: tt("Dirt"), unknown: tt("Unknown") };
const SURFACE_COLOR = { paved: "#6b7280", gravel: "#c08a2e", dirt: "#8b5a2b", unknown: "#b8bec7" }; // pills, map
const surfacePatterns = {};
function surfacePattern(ctx, kind, dpr) {
  const key = `${kind}:${dpr}`;
  if (surfacePatterns[key]) return surfacePatterns[key];
  const n = Math.round(6 * dpr), c = Object.assign(document.createElement("canvas"), { width: n, height: n }), x = c.getContext("2d");
  const fill = { paved: "#6b7280", gravel: "#f1e4c8", dirt: "#ecdcc8", unknown: "#dfe2e7" }[kind] || "#dfe2e7";
  x.fillStyle = fill; x.fillRect(0, 0, n, n);
  if (kind === "gravel") { x.fillStyle = "#a8782a"; x.beginPath(); x.arc(n / 2, n / 2, 1.1 * dpr, 0, 7); x.fill(); }
  if (kind === "dirt") { x.strokeStyle = "#8b5a2b"; x.lineWidth = 1.3 * dpr; x.beginPath(); x.moveTo(0, n); x.lineTo(n, 0); x.moveTo(-1, 1); x.lineTo(1, -1); x.moveTo(n - 1, n + 1); x.lineTo(n + 1, n - 1); x.stroke(); }
  return (surfacePatterns[key] = ctx.createPattern(c, "repeat"));
}

// A very light grip on a card's bottom edge (right side): dragging it up or down changes the
// height of the card's content - get() the current height, set(h) applies it.
function cardResize(card, get, set, min, max) {
  const grip = Object.assign(document.createElement("div"), { className: "card-resize", title: tt("Drag to change the height") });
  card.appendChild(grip);
  grip.addEventListener("pointerdown", (e) => {
    e.preventDefault(); e.stopPropagation();
    const y0 = e.clientY, h0 = get();
    grip.setPointerCapture(e.pointerId);
    card.classList.add("resizing");
    const move = (ev) => set(Math.round(Math.min(max, Math.max(min, h0 + ev.clientY - y0))));
    const up = () => { grip.removeEventListener("pointermove", move); grip.removeEventListener("pointerup", up); card.classList.remove("resizing"); };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
  });
  grip.addEventListener("mousedown", (e) => e.stopPropagation()); // not a card drag (reorder)
}

// Full name of a short stat label for its tooltip: "Avg" on the power chart → "Average power".
const STAT_WORDS = { [tt("Avg")]: tt("Average"), [tt("Max")]: tt("Maximum"), [tt("Min")]: tt("Minimum") };
const statTip = (label, s) => (STAT_WORDS[label] ? `${STAT_WORDS[label]} ${ttLow(s.label)}` : label);

// Duration curve (best average over 5 s … 1 h) as a chart of the standard: framed plot,
// axis titles, dense ticks, dashed grid, crosshair with a value flag, filled series (this
// activity and the comparison). points: [{ key (s), value, compare, compareDate, start_s, end_s }].
// onHover(point | null) for the charts and the map. Statistics › Records reuses it over
// distances: keyShort / keyFull label the keys, fmt(value, point) the tooltip values, mainLabel
// names the main series, point.date its date; onClick(point) opens the point's activity.
// level: { value, label, color, tip } a dashed horizontal line (e.g. critical speed) with its pill.
// span: [lowest, highest] value of two curves side by side: one y scale, and every point keeps its
// place on the x axis, also one without a value.
const durShort = (s) => (s < 60 ? `${s}s` : s < 3600 ? `${s / 60}m` : `${num(s / 3600, s % 3600 ? 1 : 0)}h`);
const durFull = (s) => (s < 60 ? `${s} s` : s < 3600 ? `${s / 60} min` : `${num(s / 3600, s % 3600 ? 1 : 0)} h`);
function curveChart(root, { points, color, unit, label, compareLabel, onHover = () => {}, onClick = null, mainLabel = tt("this activity"),
  keyShort = durShort, keyFull = durFull, xTitle = tt("Duration"), xTip = tt("How long the average was held."), fmt = null, dots = false, tags = false, level = null, span = null }) {
  const pts = points.filter((p) => span || p.value != null || p.compare != null).sort((p, q) => p.key - q.key); // none in the period: the comparison alone
  if (pts.length < 2 || !pts.some((p) => p.value != null || p.compare != null)) return null;
  color = muteDark(color); // dark theme: calmer colour and weaker fills, like the activity charts
  const fmtVal = fmt || ((v) => `${num(v)} ${unit}`);
  // tags: the series pills of the standard on the right, each at the height of its last value
  // (label and value inside), in a column of one width (--curve-tags-w) so curves end evenly
  const frame = `<div class="chart-frame curve-frame">
      <div class="chart-ylabel"><span>${label} (${unit})</span></div><div class="chart-plot"></div>
      <div class="chart-xlabel" data-tip="${xTip}">${xTitle}</div></div>`;
  root.innerHTML = tags ? `<div class="curve-row">${frame}<div class="chart-stats chart-tags curve-tags"></div></div>` : frame;
  const holder = root.querySelector(".chart-plot");
  const muted = cssVar("--muted"), line = cssVar("--line"), grey = muted || "#8a8f98";
  const grad = (c, a0) => (u) => {
    const gr = u.ctx.createLinearGradient(0, u.bbox.top, 0, u.bbox.top + u.bbox.height);
    gr.addColorStop(0, withAlpha(c, fillAlpha(a0))); gr.addColorStop(1, withAlpha(c, 0.03));
    return gr;
  };
  // fixed on the window (curve-tip): the curve's tile would cut it off
  const tip = Object.assign(document.createElement("div"), { className: "chart-tip curve-tip", hidden: true });
  const u = new uPlot({
    width: holder.clientWidth || 300, height: Math.max(140, holder.clientHeight || 150), padding: [8, 14, 0, 0], legend: { show: false },
    scales: { x: { time: false, range: (uu, mn, mx) => [mn, mx] }, // durations evenly spaced, each labelled
      ...(span ? { y: { range: () => uPlot.rangeNum(span[0], span[1], 0.1, true) } }
        : level ? { y: { range: (uu, mn, mx) => uPlot.rangeNum(Math.min(mn ?? level.value, level.value), Math.max(mx ?? level.value, level.value), 0.1, true) } } : {}) },
    cursor: { drag: { x: false, y: false }, points: { size: 9, width: 2, stroke: cssVar("--surface") || "#fff", fill: (uu, si) => (si === 1 ? color : grey) } },
    series: [{},
      { label: mainLabel, stroke: color, width: 2.2, fill: grad(color, 0.42), spanGaps: !!span, points: { show: dots, size: 6, width: 1.5, stroke: color, fill: cssVar("--surface") || "#fff" } },
      { label: compareLabel, stroke: withAlpha(grey.startsWith("#") ? grey : "#8a8f98", 0.9), width: 1.4, dash: [5, 4], fill: grad(grey.startsWith("#") ? grey : "#8a8f98", 0.16), points: { show: false }, spanGaps: true }],
    axes: [
      { font: CHART_FONT, stroke: muted, size: 18, gap: 2, splits: () => pts.map((p, k) => k),
        values: (uu, vals) => vals.map((v) => (pts[v] ? keyShort(pts[v].key) : "")), border: { show: true, stroke: line, width: 1 }, grid: { show: false }, ticks: { stroke: line, size: 3, width: 1 } },
      { font: CHART_FONT, stroke: muted, space: 20, gap: 2, size: (uu, vals) => (vals ? Math.max(...vals.map((v) => String(v).length)) * 6.4 + 8 : 24),
        border: { show: true, stroke: line, width: 1 }, grid: { stroke: line, width: 0.6, dash: [2, 3] }, ticks: { stroke: line, size: 3, width: 1 },
        values: (uu, vals) => { const dec = vals.length > 1 && Math.abs(vals[1] - vals[0]) < 1 ? 1 : 0; return vals.map((v) => num(v, dec)); } },
    ],
    hooks: {
      draw: [(uu) => { // frame on all four sides
        const { left, top, width, height } = uu.bbox, dpr = devicePixelRatio || 1;
        uu.ctx.save(); uu.ctx.setLineDash([]); uu.ctx.strokeStyle = line; uu.ctx.lineWidth = dpr;
        uu.ctx.strokeRect(Math.round(left) + 0.5, Math.round(top) + 0.5, Math.round(width) - 1, Math.round(height) - 1); uu.ctx.restore();
        if (!level) return;
        const y = Math.round(uu.valToPos(level.value, "y", true)) + 0.5;
        uu.ctx.save(); uu.ctx.strokeStyle = level.color; uu.ctx.lineWidth = 1.6 * dpr; uu.ctx.setLineDash([5 * dpr, 4 * dpr]);
        uu.ctx.beginPath(); uu.ctx.moveTo(left, y); uu.ctx.lineTo(left + width, y); uu.ctx.stroke(); uu.ctx.restore();
      }],
      setCursor: [(uu) => {
        const i = uu.cursor.idx, show = i != null && uu.cursor.left >= 0;
        const p = show ? pts[i] : null;
        tip.hidden = !p || (p.value == null && p.compare == null);
        onHover(p);
        if (tip.hidden) return;
        // compact: the duration or distance, then one line per series - value, its name, the date
        const line = (v, c, name, date) => `<div><b${c ? ` style="color:${c}"` : ""}>${fmtVal(v, p)}</b> <span class="chart-tip-name">${name}${date ? ` · ${date}` : ""}</span></div>`;
        tip.innerHTML = `<div class="chart-tip-name">${tt("Best {0}", keyFull(p.key))}</div>${p.value != null ? line(p.value, color, ttLow(mainLabel), p.date) : ""}${p.compare != null ? line(p.compare, "", compareLabel.toLowerCase(), p.compareDate) : ""}`;
        const left = uu.cursor.left, w = uu.over.clientWidth, r = uu.over.getBoundingClientRect();
        const x = r.left + (left + 12 + tip.offsetWidth > w ? left - 12 - tip.offsetWidth : left + 12);
        tip.style.transform = `translate(${Math.max(8, Math.min(x, document.documentElement.clientWidth - tip.offsetWidth - 8))}px, ${r.top + 4}px)`;
      }],
    },
  }, [pts.map((p, k) => k), pts.map((p) => p.value), pts.map((p) => p.compare ?? null)], holder);
  u.over.appendChild(tip);
  if (tags) placeCurveTags();
  if (onClick) {
    holder.classList.add("clickable");
    u.over.addEventListener("click", () => { const i = u.cursor.idx; if (i != null && pts[i]) onClick(pts[i]); });
  }
  holder.addEventListener("mouseenter", () => holder.classList.add("hot"));
  holder.addEventListener("mouseleave", () => holder.classList.remove("hot"));
  // The chart fills its box (the tile's height comes from the tiles beside it).
  const ro = new ResizeObserver(() => {
    const w = holder.clientWidth, h = Math.max(140, holder.clientHeight);
    if (w && (Math.abs(w - u.width) > 2 || Math.abs(h - u.height) > 2)) u.setSize({ width: w, height: h });
    if (tags) placeCurveTags();
  });
  ro.observe(holder);
  return {
    destroy() { ro.disconnect(); u.destroy(); },
    // show(key): the point of that key as when hovered (crosshair, dot, tooltip); null hides it
    show(key) {
      const i = key == null ? -1 : pts.findIndex((p) => p.key === key);
      const v = i >= 0 ? (pts[i].value ?? pts[i].compare) : null;
      if (i < 0 || v == null) { u.setCursor({ left: -10, top: -10 }); return; }
      u.setCursor({ left: u.valToPos(i, "x"), top: u.valToPos(v, "y") });
    },
  };
  // The pills at the last value of each series (pushed apart when they would overlap).
  function placeCurveTags() {
    const box = root.querySelector(".curve-tags");
    if (!box) return;
    const last = { ...pts[pts.length - 1] };
    if (span) for (const k of ["value", "compare"]) last[k] = pts.findLast((p) => p[k] != null)?.[k];
    const grey = "#8a8f98";
    const items = [[mainLabel, last.value, color], [compareLabel, last.compare, grey]].filter(([, v]) => v != null);
    // the series name only: one number for a whole curve would mislead (the values are on hover)
    const tipOf = (l) => tt("{0}: hover the curve or a row of the table for the values", l);
    if (level) items.push([level.label, level.value, level.color, level.tip]);
    box.innerHTML = items.map(([l, , c, t], k) => `<div class="chart-stat chart-tag inside${k ? " curve-tag-dash" : ""}" data-tip="${esc(t || tipOf(l))}"><span class="chart-ribbon" style="--c:${c}">${esc(l)}</span></div>`).join("");
    const off = u.over.getBoundingClientRect().top - box.getBoundingClientRect().top, h = 20, step = 22;
    const ys = items.map(([, v]) => off + u.valToPos(Math.min(u.scales.y.max, Math.max(u.scales.y.min, v)), "y") - h / 2);
    if (ys.length === 2 && Math.abs(ys[0] - ys[1]) < step) { // overlap: both give way equally
      const mid = (ys[0] + ys[1]) / 2, up = ys[0] <= ys[1] ? 0 : 1;
      ys[up] = mid - step / 2; ys[1 - up] = mid + step / 2;
    }
    // more (a level line): pushed apart top-down, each at least one step under the one above
    const order = ys.map((y, k) => k).sort((a, b) => ys[a] - ys[b]);
    if (ys.length > 2) for (let j = 1; j < order.length; j++) ys[order[j]] = Math.max(ys[order[j]], ys[order[j - 1]] + step);
    [...box.children].forEach((el, k) => { el.style.transform = `translateY(${Math.max(0, Math.min(box.clientHeight - h, ys[k]))}px)`; });
  }
}

// Turning points of a series, ignoring wiggles under th units (3 m of altitude).
function chartPivots(v, th = 3) {
  const idx = v.map((x, i) => (x == null ? -1 : i)).filter((i) => i >= 0);
  if (idx.length < 2) return [];
  const piv = [idx[0]];
  let trend = 0, ext = idx[0];
  for (const i of idx) {
    if (trend === 0) { if (Math.abs(v[i] - v[ext]) >= th) { trend = Math.sign(v[i] - v[ext]); ext = i; } }
    else if (trend * (v[i] - v[ext]) >= 0) ext = i;
    else if (trend * (v[ext] - v[i]) >= th) { piv.push(ext); trend = -trend; ext = i; }
  }
  piv.push(ext);
  return piv;
}

// Climbs of an altitude series over distance d (km): [{ i0, i1, len (km), gain (m), grade (%) }].
// A climb runs from a low point to its highest point. Dips on the way are part of it while
// each dip is at most 25 % as long as the rise just before it (since the previous dip) and
// loses at most a third of the height gained so far; a longer or deeper dip ends the climb.
// Kept: at least 20 m of gain over at least 50 m.
function chartClimbs(v, d, { dipShare = 0.25, dipDrop = 1 / 3, minGain = 20, minLen = 0.05 } = {}) {
  const piv = chartPivots(v), out = [];
  let cur = null;
  const close = () => {
    if (!cur) return;
    const len = d[cur.i1] - d[cur.i0], gain = v[cur.i1] - v[cur.i0];
    if (gain >= minGain && len >= minLen) out.push({ i0: cur.i0, i1: cur.i1, len, gain, grade: (gain / (len * 1000)) * 100 });
    cur = null;
  };
  for (let k = 1; k < piv.length; k++) {
    const a = piv[k - 1], b = piv[k], len = d[b] - d[a];
    if (v[b] > v[a]) {
      if (!cur) cur = { i0: a, i1: b, rise: len };
      else { cur.rise = len; if (v[b] > v[cur.i1]) cur.i1 = b; }
    }
    else if (!cur || len > dipShare * cur.rise || v[a] - v[b] > dipDrop * (v[cur.i1] - v[cur.i0])) close();
  }
  close();
  return out;
}

// Climbs (dir 1) or descents (-1) of a series: [i0, i1] runs between turning points,
// ignoring wiggles under th units (3 m of altitude).
function chartSlopes(v, dir, th = 3) {
  const piv = chartPivots(v, th);
  const out = [];
  for (let k = 1; k < piv.length; k++) if (dir * (v[piv[k]] - v[piv[k - 1]]) > 0) out.push([piv[k - 1], piv[k]]);
  return out;
}

// Explanations on hover for any element with data-tip (chart titles, axis titles…).
(() => {
  const tip = Object.assign(document.createElement("div"), { className: "tb-tip", hidden: true });
  document.addEventListener("DOMContentLoaded", () => document.body.appendChild(tip));
  document.addEventListener("mouseover", (e) => {
    const t = e.target.closest?.("[data-tip], [data-tip-html]");
    if (!t || !(t.dataset.tip || t.dataset.tipHtml)) { tip.hidden = true; return; }
    // data-tip: plain text; data-tip-html: built by the app (bold parts), never user text
    if (t.dataset.tipHtml) tip.innerHTML = t.dataset.tipHtml; else tip.textContent = t.dataset.tip;
    // a modal window lies above the whole page: the tooltip has to be inside it to be seen
    const host = t.closest("dialog[open]") || document.body;
    if (tip.parentNode !== host) host.appendChild(tip);
    tip.hidden = false;
    const r = t.getBoundingClientRect();
    tip.style.left = `${Math.min(innerWidth - 290, Math.max(8, r.left))}px`;
    tip.style.top = `${r.bottom + 6}px`;
    if (t.dataset.tipAt === "center") tip.style.left = `${Math.max(8, r.left + r.width / 2 - tip.offsetWidth / 2)}px`; // its middle under the middle
    atPointer = t.dataset.tipAt === "pointer" ? t : null; // tall hit areas (chart columns): beside the pointer
    if (atPointer) place(e);
  });
  let atPointer = null;
  const place = (e) => {
    const w = tip.offsetWidth || 160, h = tip.offsetHeight || 40;
    tip.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, e.clientX + 14))}px`;
    tip.style.top = `${e.clientY + 18 + h > innerHeight ? e.clientY - h - 12 : e.clientY + 18}px`;
  };
  document.addEventListener("mousemove", (e) => { if (atPointer?.isConnected && !tip.hidden) place(e); });
})();
