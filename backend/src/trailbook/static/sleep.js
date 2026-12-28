// Sleep (own page; docs/SPEC.md › Sleep, docs/CHARTS.md): Overview (three linked
// charts over the nights: score with its parts, stages, bedtime and wake-up), List (a
// table of the nights) and the page of one night. Data: Garmin Connect (/api/wellbeing/sleep).

// The parts of the sleep score, in the order of their bars: Garmin rates each in four steps.
const SL_STRESS_COLOR = "#ea7a0c"; // the stress family (--m-stress) wherever stress is shown
const SL_PARTS = [
  ["duration", tt("Duration"), "#26a69a"], ["deep", tt("Deep sleep"), "#4b64b5"], ["light", tt("Light sleep"), "#86aef5"],
  ["rem", tt("REM sleep"), "#a974d6"], ["awakenings", tt("Awakenings"), "#f0a43a"], ["restlessness", tt("Restlessness"), "#7cc08a"],
  ["stress", tt("Stress"), SL_STRESS_COLOR],
];
const SL_LEVELS = ["", tt("Poor"), tt("Fair"), tt("Good"), tt("Excellent")];
const SL_STAGES = [["deep", tt("Deep"), "#4b64b5"], ["light", tt("Light"), "#86aef5"], ["rem", "REM", "#a974d6"], ["awake", tt("Awake"), "#f0a43a"]]; // bottom to top
const SL_SCORE = "#d29a12", SL_NEED = "#8d99ae", SL_BED = "#6f8fbf", SL_WAKE = "#f0a43a";
// a part of the score has one colour wherever it shows (duration also for any length of sleep)
const slColor = (key) => [...SL_PARTS, ...SL_STAGES].find(([k]) => k === key)[2];
const SL_SIDE = 128; // the side column of the three charts: one width, so they share both edges
const SL_L = 62, SL_R = 8; // plot left (axis labels) and right inside a chart
const SL_MIN_COL = 22; // px a column of the score chart needs (its circle holds the score)

// The circle of a score, the more golden the better: pale at 40 and under, deep at 100; the ink
// of the number on it.
function slGold(score) {
  const t = Math.max(0, Math.min(1, (score - 40) / 60));
  const mix = (a, b) => Math.round(a + (b - a) * t);
  return { fill: `rgb(${mix(246, 166)}, ${mix(228, 105)}, ${mix(168, 0)})`, ink: t < 0.5 ? "#4d3800" : "#fff" };
}
const slMoon = (size = 18) => `<svg class="tb-metric-icon" viewBox="0 0 24 24" width="${size}" height="${size}" style="--tb-metric-size:${size}px;color:var(--m-sleep)" aria-hidden="true"><path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5Z" ${iconLine()}/></svg>`;
// seconds from a midnight (negative: the evening before) as a clock time
function slClock(s) {
  const m = Math.round((((s % 86400) + 86400) % 86400) / 60) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}
const slTick = (s) => slClock(s).replace(/^0/, ""); // on a scale: 5:00
const slDur = (s) => (s == null ? "–" : s < 3600 ? `${Math.round(s / 60)}min` : `${Math.floor(Math.round(s / 60) / 60)}h ${String(Math.round(s / 60) % 60).padStart(2, "0")}min`);
const slShort = (day) => `${+day.slice(8)} ${WB_MONTHS[+day.slice(5, 7) - 1]}`;
const slDayIdx = (day, from) => Math.round((wbMs(day) - wbMs(from)) / DAY);
const slAdd = (day, n) => isoDay(new Date(wbMs(day) + n * DAY));
const slHref = (day) => `#/sleep/night/${day}`;

// The Sleep page (#/sleep, #/sleep/list): tabs Overview | List in the top right and the Time
// filter after the title (on every visit: Overview the last month, List all time).
const SL_TABS = [["overview", tt("Overview"), () => slMoon(16)],
  ["list", tt("List"), () => dayIc(`<path d="M9 6h11M9 12h11M9 18h11" ${iconLine()}/><path d="M4.5 6h.01M4.5 12h.01M4.5 18h.01" ${iconLine(2.8)}/>`, "--m-sleep")]];
async function renderSleep(tab, params) {
  tab = tab === "list" ? "list" : "overview";
  const chosen = Object.fromEntries(TIME_KEYS.filter((k) => params[k]).map((k) => [k, params[k]]));
  if (!timeActive(params)) params = { ...params, last: tab === "list" ? "all" : "1m" };
  const sw = switchHtml("sltab", SL_TABS.map(([k, l, icon]) => [k, `${icon()}<span>${l}</span>`]), tab);
  view.innerHTML = `${pageHead(tt("Sleep"), timeBadge(params), sw)}<div class="charts" data-wb><div class="page-loader">${loaderHtml()}</div></div>`;
  const head = view.querySelector(".page-head");
  bindBadges(head);
  bindFilterBadges(head, tab === "list" ? "#/sleep/list" : "#/sleep", params, { allTime: "all" });
  head.querySelectorAll("[data-switch=sltab]").forEach((b) => b.onclick = () => { // a chosen period goes along
    location.hash = (b.dataset.value === "list" ? "#/sleep/list" : "#/sleep") + (Object.keys(chosen).length ? "?" + new URLSearchParams(chosen) : "");
  });
  const box = view.querySelector("[data-wb]");
  const { types, workouts, ...q } = filterQuery(params);
  const data = await api("wellbeing/sleep?" + new URLSearchParams({ person: CURRENT, ...q }));
  WB_GROUPS.forEach((g) => g.destroy());
  WB_GROUPS = [];
  if (tab === "overview") sleepOverview(box, data);
  else sleepList(box, data, { ...chosen, sort: params.sort, dir: params.dir });
}

// The measurement behind a part, as text: "19 % · ideal 16–33 %".
function slPartValue(key, p) {
  const range = (unit) => (p.lo != null && p.hi != null ? ` · ${tt("ideal {0}–{1}{2}", num(p.lo), num(p.hi), tt(unit))}` : "");
  if (p.value == null) return "";
  if (key === "duration") return slDur(p.value);
  if (key === "awakenings") return `${ttn(p.value, "{0} awakening", "{0} awakenings", num(p.value))}${range("")}`;
  if (key === "stress") return `${num(p.value)}${range("")}`;
  return tt("{0} % of the night{1}", num(p.value), range(" %"));
}

// ---- columns: one per night, or per several of them --------------------------------------

// The days of the period in columns: a night each while they fit in `max` columns, else weeks
// (from Monday), else months. The first and the last week or month are whole (they may reach
// past the period), so columns of one kind are alike.
function slBuckets(from, to, max) {
  const nights = slDayIdx(to, from) + 1;
  if (nights <= max) {
    return { step: 1, title: "", list: [...Array(nights)].map((_, k) => ({ from: slAdd(from, k), to: slAdd(from, k) })) };
  }
  const monday = slAdd(from, -((wbDow(from) + 6) % 7)), weeks = Math.floor(slDayIdx(to, monday) / 7) + 1;
  if (weeks <= max) {
    return { step: 7, title: tt("weekly average"), list: [...Array(weeks)].map((_, k) => ({ from: slAdd(monday, 7 * k), to: slAdd(monday, 7 * k + 6) })) };
  }
  const list = [];
  for (let m = from.slice(0, 7); m <= to.slice(0, 7);) {
    const [y, mm] = m.split("-").map(Number), [first, last] = monthSpan(y, mm);
    list.push({ from: first, to: last });
    m = mm === 12 ? `${y + 1}-01` : `${y}-${String(mm + 1).padStart(2, "0")}`;
  }
  return { step: 30, title: tt("monthly average"), list };
}

const slAvg = (nights, f) => wbAvg(nights, f);

// The columns of the page with their nights and averages.
function slColumns(data, max) {
  const { step, title, list } = slBuckets(data.from, data.to, max);
  const cols = list.map((b) => {
    const nights = data.nights.filter((n) => n.day >= b.from && n.day <= b.to);
    const parts = {};
    for (const [key] of SL_PARTS) {
      const level = slAvg(nights, (n) => n.parts[key]?.level ?? null);
      if (level != null) parts[key] = { level, value: slAvg(nights, (n) => n.parts[key]?.value ?? null), lo: nights.find((n) => n.parts[key])?.parts[key].lo, hi: nights.find((n) => n.parts[key])?.parts[key].hi };
    }
    // weeks are numbered as on Movement and Statistics
    const label = step === 1 ? wbDayLabel(b.from) : step === 30 ? `${MONTHS[+b.from.slice(5, 7) - 1]} ${b.from.slice(0, 4)}`
      : tt("Week {0} {1} · {2} – {3}", wbWeekNo(b.from), b.from.slice(0, 4), slShort(b.from), slShort(b.to));
    return {
      ...b, label, nights, parts, days: slDayIdx(b.to, b.from) + 1,
      ...Object.fromEntries(["score", "sleep", "deep", "light", "rem", "awake", "need"].map((k) => [k, slAvg(nights, (n) => n[k])])),
    };
  });
  return { step, title, cols, from: cols[0].from, to: cols[cols.length - 1].to };
}

// ---- the overview ------------------------------------------------------------------------

function sleepOverview(box, data) {
  if (!data.nights.length) { box.innerHTML = slEmpty(data); return; }
  const heights = { score: 140, stages: 420, times: 240, breath: 130, skin: 130, ...TAB.slHeights };
  // the two health charts only when the period has what they show
  const keys = ["score", "stages", "times",
    ...(data.nights.some((n) => slDisrupted(n) != null) ? ["breath"] : []),
    ...(data.nights.some((n) => n.skin != null) ? ["skin"] : [])];
  box.innerHTML = keys.map((k) => `<div class="card sl-card" data-sl="${k}">
    <div class="card-head"><h3 class="chart-title" data-sl-title></h3></div>
    <div class="chart-row" style="--side-w:${SL_SIDE}px"><div class="sl-plot"></div><div class="chart-stats"></div></div></div>`).join("");
  const card = (k) => box.querySelector(`[data-sl="${k}"]`);
  // one highlight for the three charts: the days of what is pointed at, else of a clicked pill
  let pinned = null, drawn = null;
  const mark = (days) => {
    const set = days && new Set(days);
    box.querySelectorAll(".sl-svg").forEach((svg) => {
      svg.classList.toggle("marking", !!set);
      svg.querySelectorAll("[data-days]").forEach((g) => g.classList.toggle("mark", !!set && g.dataset.days.split(" ").some((d) => set.has(d))));
    });
  };
  let fan = null; // the score chart's bars (slScoreChart)
  let tapped = null; // the circle a first tap brought the bars out of
  const rest = () => {
    fan?.close();
    tapped = null;
    if (pinned) { pinned.on(); return; }
    mark(null);
    box.querySelectorAll(".sl-svg").forEach((s) => { slOnlyPart(s, ""); slLine(s, null); });
  };
  const paint = () => {
    const width = card("score").querySelector(".sl-plot").clientWidth;
    if (!width || width === drawn) return;
    drawn = width;
    const pw = width - SL_L - SL_R;
    const page = slColumns(data, Math.max(4, Math.floor(pw / SL_MIN_COL)));
    const geo = { width, pw, total: slDayIdx(page.to, page.from) + 1 };
    geo.dayW = pw / geo.total;
    geo.x = (day) => SL_L + (slDayIdx(day, page.from) + 0.5) * geo.dayW; // the middle of a day
    pinned = null;
    const ctx = { data, page, geo, heights, mark, rest, fanClose: () => fan?.close(), pin: (p) => { pinned = pinned?.el === p.el ? null : p; box.querySelectorAll(".chart-stat.pinned").forEach((x) => x.classList.remove("pinned")); pinned?.el.classList.add("pinned"); rest(); } };
    fan = slScoreChart(card("score"), ctx);
    slStagesChart(card("stages"), ctx);
    slTimesChart(card("times"), ctx);
    if (keys.includes("breath")) slBreathChart(card("breath"), ctx);
    if (keys.includes("skin")) slSkinChart(card("skin"), ctx);
  };
  paint();
  const ro = new ResizeObserver(() => { if (!box.isConnected || !card("score")?.isConnected) { ro.disconnect(); return; } paint(); });
  ro.observe(box);
  for (const k of keys) {
    cardResize(card(k), () => heights[k], (h) => { heights[k] = h; TAB.slHeights = heights; drawn = null; paint(); }, k === "stages" || k === "times" ? 180 : k === "score" ? 130 : 110, 640);
    const plot = card(k).querySelector(".sl-plot");
    plot.addEventListener("mouseover", (e) => {
      const g = e.target.closest("[data-days]"), days = g?.dataset.days.split(" ").filter(Boolean);
      if (!days?.length) { rest(); return; }
      // a circle, or a column or night below: the lines out of its circle
      if (k !== "score") fan?.openDay(days[0]);
      else if (g.dataset.col != null) fan?.open(+g.dataset.col);
      mark(days);
    });
    plot.addEventListener("mouseleave", rest);
    // without a pointer to hover with, the first tap on a circle only brings its bars out
    // a night: its page; a column of several: a list to choose from
    plot.addEventListener("click", (e) => {
      const g = e.target.closest("[data-days]");
      if (!g) return;
      if (k === "score" && g.dataset.col != null && matchMedia("(hover: none)").matches && tapped !== +g.dataset.col) {
        rest();
        tapped = +g.dataset.col;
        fan?.open(tapped);
        mark(g.dataset.days.split(" "));
        return;
      }
      const nights = data.nights.filter((n) => g.dataset.days.split(" ").includes(n.day));
      if (nights.length === 1) location.hash = slHref(nights[0].day);
      else if (nights.length) slPick(nights, g);
    });
  }
}

const slEmpty = (data) => `<div class="card">${hint(data.first ? tt("No night in this period.") : tt("No sleep data yet: it comes from Garmin Connect (Settings › Data sources)."))}</div>`;
const slOnlyPart = (svg, part) => {
  svg.classList.toggle("only-part", !!part);
  svg.querySelectorAll("[data-part]").forEach((r) => r.classList.toggle("on", r.dataset.part === part));
};
// a dashed line over the whole plot at a height (an average, while its pill is pointed at)
const slLine = (svg, y) => {
  const line = svg.querySelector(".sl-avg-line");
  if (!line) return;
  line.style.display = y == null ? "none" : "";
  if (y != null) { line.setAttribute("y1", y); line.setAttribute("y2", y); }
};

// The pills right of a chart: [{ key, label, value, color, tip, on(): what pointing at it
// shows, dash: a badge framed by a dashed line, as the line it stands for }]. Pointing shows, a
// click keeps it.
function slPills(card, pills, ctx) {
  const side = card.querySelector(".chart-stats");
  side.innerHTML = pills.map((p) => `<div class="chart-stat" data-sl-stat="${p.key}" data-tip="${esc(p.tip)}"><span class="chart-stat-label">${p.label}</span><span class="chart-ribbon${p.dash ? " sl-dash" : ""}" style="--c:${p.color}">${p.value}</span></div>`).join("");
  const svg = card.querySelector(".sl-svg");
  for (const p of pills) {
    const el = side.querySelector(`[data-sl-stat="${p.key}"]`);
    if (!p.on) continue;
    const show = () => { ctx.fanClose(); ctx.mark(null); slOnlyPart(svg, ""); slLine(svg, null); p.on(svg); };
    el.onmouseenter = show;
    el.onmouseleave = () => ctx.rest();
    el.onclick = () => ctx.pin({ el, on: show });
  }
}

const slTitle = (card, icon, title, tip) => {
  const h = card.querySelector("[data-sl-title]");
  h.innerHTML = `${icon}<span>${title}</span>`;
  h.dataset.tip = tip;
};

// the x axis under the columns, as many labels as fit: the date of a night, the number of a
// week or the month, those two with the year under the first one of each year
function slXAxis(ctx, y) {
  const { page, geo } = ctx, out = [];
  const colW = geo.pw / page.cols.length, every = Math.max(1, Math.ceil((page.step === 1 ? 46 : 34) / colW));
  let year = null;
  page.cols.forEach((c, i) => {
    if ((page.cols.length - 1 - i) % every) return;
    const x = (geo.x(c.from) + ((c.days - 1) * geo.dayW) / 2).toFixed(1);
    const text = page.step === 30 ? WB_MONTHS[+c.from.slice(5, 7) - 1] : page.step === 7 ? `${WEEK_W}${wbWeekNo(c.from)}` : slShort(c.from);
    out.push(`<text class="wb-tick" x="${x}" y="${y + 13}" text-anchor="middle">${text}</text>`);
    if (page.step > 1 && c.from.slice(0, 4) !== year) {
      year = c.from.slice(0, 4);
      out.push(`<text class="wb-tick" x="${x}" y="${y + 25}" text-anchor="middle">${year}</text>`);
    }
  });
  return out.join("");
}

const slSvg = (ctx, H, ylabel, body) => `<svg class="wb-svg sl-svg" width="${ctx.geo.width}" height="${H}" viewBox="0 0 ${ctx.geo.width} ${H}">${ylabel ? `<text class="wb-xtitle" transform="translate(10 ${(H - 34) / 2}) rotate(-90)" text-anchor="middle">${ylabel}</text>` : ""}${body}</svg>`;

// A column: its days (for the highlight), a hit area over the whole height with its summary.
function slCol(ctx, col, top, height, tip, body) {
  const x = ctx.geo.x(col.from) - ctx.geo.dayW / 2, w = col.days * ctx.geo.dayW;
  return `<g class="sl-col" data-days="${col.nights.map((n) => n.day).join(" ")}"><rect class="sl-hit" x="${x.toFixed(1)}" y="${top}" width="${w.toFixed(1)}" height="${height}"${col.nights.length ? ` data-tip="${esc(tip)}"` : ""}/>${body(x + w / 2, w)}</g>`;
}
const slColTip = (col, lines) => [col.label, ...(col.nights.length > 1 ? [tt("{0} nights, on average", num(col.nights.length))] : []), ...lines.filter(Boolean)].join("\n");

// A part's line: from under the circle at (mid, cy) to its own place x at the common level
// `base`, then straight up to y.
function slRayPath(mid, cy, x, base, y) {
  const half = ((cy + base) / 2).toFixed(1), a = mid.toFixed(1), b = x.toFixed(1);
  return `M${a},${cy.toFixed(1)}C${a},${half} ${b},${half} ${b},${base.toFixed(1)}L${b},${y.toFixed(1)}`;
}

// How far a line goes straight up for a rating (1 Poor … 4 Excellent; between them for an
// average): Poor ends right after the bend (`stub`), the others in even steps up to `max`.
const slRise = (level, max, stub) => stub + ((Math.max(1, Math.min(4, level)) - 1) / 3) * (max - stub);

// Score: a circle per column in one row (bigger and its number: the score). Pointing at a
// circle unrolls a line per part of the score out of it: they part up to one level over the
// circles and from there run straight up side by side, as high as Garmin's rating (four steps).
// Returns { open(column), openDay(day), close(), col }.
const SL_RAY_STEP = 10, SL_RAY_RISE = 14; // px between the lines; from the circles' row to that level
function slScoreChart(card, ctx) {
  // little room above and below: the lines need it only while they are out
  const { page, geo, data } = ctx, H = ctx.heights.score, T = 0, B = 28;
  const colW = geo.pw / page.cols.length;
  const dmax = Math.max(14, Math.min(38, colW - 2)), dmin = Math.max(Math.min(18, dmax), dmax * 0.5);
  // the lines run straight from `base` up, `barMax` high at the best rating
  const cy = H - B - dmax / 2 - 4, row = cy - dmax / 2 - 3, base = row - SL_RAY_RISE, barMax = Math.max(20, base - T - 3);
  const size = (score) => dmin + (dmax - dmin) * Math.max(0, Math.min(1, (score - 40) / 60));
  const mids = [], body = [];
  page.cols.forEach((c, i) => {
    const tip = slColTip(c, [c.score != null && tt("Sleep score {0}", num(c.score)), c.sleep != null && tt("Slept {0}", slDur(c.sleep))]);
    const x = geo.x(c.from) - geo.dayW / 2, w = c.days * geo.dayW, mid = x + w / 2;
    mids.push(mid);
    if (c.score == null) return;
    const d = size(c.score), gold = slGold(c.score);
    body.push(`<g class="sl-col" data-col="${i}" data-days="${c.nights.map((n) => n.day).join(" ")}"><rect class="sl-hit" x="${x.toFixed(1)}" y="${row}" width="${w.toFixed(1)}" height="${H - B - row}"/><circle class="sl-score" cx="${mid.toFixed(1)}" cy="${cy}" r="${(d / 2).toFixed(1)}" style="fill:${gold.fill}" data-tip="${esc(tip)}"/>${d >= 14 ? `<text class="sl-score-text" x="${mid.toFixed(1)}" y="${cy}" text-anchor="middle" dominant-baseline="central" style="font-size:${d < 22 ? 9.5 : d < 30 ? 11 : 13}px;fill:${gold.ink}">${num(c.score)}</text>` : ""}</g>`);
  });
  body.unshift(`<g class="sl-fan"></g>`); // under the circles, so the bars come out from below
  body.push(slXAxis(ctx, H - B));
  card.querySelector(".sl-plot").innerHTML = slSvg(ctx, H, "", body.join(""));
  const layer = card.querySelector(".sl-fan");
  const fan = {
    col: null,
    close() {
      if (fan.col == null) return;
      fan.col = null;
      layer.removeAttribute("data-days");
      layer.innerHTML = "";
    },
    openDay(day) { // the column holding that night
      const i = page.cols.findIndex((c) => c.nights.some((n) => n.day === day));
      if (i < 0) fan.close(); else fan.open(i);
    },
    open(i) {
      if (fan.col === i) return;
      fan.close();
      const c = page.cols[i], shown = SL_PARTS.filter(([key]) => c.parts[key]);
      if (!shown.length || c.score == null) return;
      fan.col = i;
      const mid = mids[i], middle = (shown.length - 1) / 2;
      const wide = (shown.length - 1) * SL_RAY_STEP;
      // the straight parts centred over the circle, kept inside the plot
      const left = Math.max(SL_L + 6, Math.min(SL_L + geo.pw - wide - 6, mid - wide / 2));
      const rays = shown.map(([key, label, color], k) => {
        const p = c.parts[key], rating = SL_LEVELS[Math.round(p.level)];
        const text = [label, `${rating}${c.nights.length > 1 ? ` · ${tt("{0} of 4 on average", num(p.level, 1))}` : ""}`, slPartValue(key, p), c.label].filter(Boolean).join("\n");
        const x = (left + k * SL_RAY_STEP).toFixed(1), y = base - slRise(p.level, barMax, 3);
        const d = slRayPath(mid, cy, +x, base, y);
        return `<g class="sl-ray" data-tip="${esc(text)}" style="--delay:${Math.round(Math.abs(k - middle) * 35)}ms"><path class="sl-ray-hit" d="${d}"/><path class="sl-ray-line" d="${d}" pathLength="1" stroke="${muteDark(color)}"/></g>`;
      }).join("");
      layer.dataset.days = c.nights.map((n) => n.day).join(" ");
      // the area the pointer may move in without losing the bars: from the circles' row up
      layer.innerHTML = `<rect class="sl-hit" x="${(left - 16).toFixed(1)}" y="0" width="${wide + 32}" height="${row + 1}"/>${rays}`;
    },
  };
  slTitle(card, slMoon(), `${tt("Sleep score")}${page.title ? `, ${page.title}` : ""}`,
    tt("Garmin's sleep score (0–100), a bigger circle for a better night. Point at a circle to see its parts: duration, deep, light, REM, awakenings, restlessness and stress, as high as Garmin rates them (Poor to Excellent)."));
  const scored = data.nights.filter((n) => n.score != null);
  const best = scored.reduce((b, n) => (!b || n.score > b.score ? n : b), null);
  const worst = scored.reduce((b, n) => (!b || n.score < b.score ? n : b), null);
  slPills(card, [
    ...(best ? [{ key: "max", label: tt("Max score"), value: num(best.score), color: SL_SCORE, tip: tt("Best score: {0}, {1}", num(best.score), wbDayLabel(best.day)), on: () => ctx.mark([best.day]) }] : []),
    ...(scored.length ? [{ key: "avg", label: tt("Avg score"), value: num(slAvg(scored, (n) => n.score)), color: SL_SCORE, tip: tt("Average score of {0} nights", num(scored.length)) }] : []),
    ...(worst ? [{ key: "min", label: tt("Weakest night"), value: `${num(worst.score)} · ${slShort(worst.day)}`, color: "#e5737a", tip: tt("Lowest score: {0}, {1}", num(worst.score), wbDayLabel(worst.day)), on: () => ctx.mark([worst.day]) }] : []),
  ], ctx);
  return fan;
}

// Stages: a column of deep, light and REM sleep (together the time asleep) with the time awake
// on top; Garmin's sleep need as a dashed line.
function slStagesChart(card, ctx) {
  const { page, geo, data } = ctx, H = ctx.heights.stages, T = 8, B = 34, ph = H - T - B;
  const max = Math.max(...page.cols.map((c) => Math.max((c.sleep || 0) + (c.awake || 0), c.need || 0)), 3600);
  const step = max > 12 * 3600 ? 3 : max > 6 * 3600 ? 2 : 1, top = Math.ceil((max * 1.04) / 3600 / step) * step * 3600;
  const Y = (v) => T + ph - (v / top) * ph, body = [];
  for (let v = 0; v <= top; v += step * 3600) body.push(`<line class="wb-row-line" x1="${SL_L}" x2="${SL_L + geo.pw}" y1="${Y(v)}" y2="${Y(v)}"/><text class="wb-tick" x="${SL_L - 5}" y="${Y(v)}" text-anchor="end" dominant-baseline="central">${v / 3600}</text>`);
  const need = [];
  for (const c of page.cols) {
    const tip = slColTip(c, [c.sleep != null && tt("Slept {0}", slDur(c.sleep)), ...SL_STAGES.map(([k, l]) => c[k] != null && `${l} ${slDur(c[k])}`), c.need != null && tt("Sleep need {0}", slDur(c.need))]);
    body.push(slCol(ctx, c, T, ph, tip, (mid, w) => {
      const bw = Math.max(2, Math.min(46, w * 0.74));
      let sum = 0;
      const out = SL_STAGES.map(([k, , color]) => {
        const v = c[k] || 0;
        if (!v) return "";
        const y = Y(sum + v), h = Y(sum) - y;
        sum += v;
        return `<rect data-part="${k}" x="${(mid - bw / 2).toFixed(2)}" y="${y.toFixed(1)}" width="${bw.toFixed(2)}" height="${Math.max(0.5, h - 0.6).toFixed(1)}" rx="1.5" fill="${muteDark(color)}" data-tip="${esc(tip)}"/>`;
      }).join("");
      if (c.need != null) need.push([mid - w / 2, mid + w / 2, Y(c.need)]);
      return out;
    }));
  }
  // one stepped line over the columns that have a need
  const path = need.map(([a, b, y], i) => `${i && Math.abs(need[i - 1][1] - a) < 0.5 ? "L" : "M"}${a.toFixed(1)},${y.toFixed(1)}L${b.toFixed(1)},${y.toFixed(1)}`).join("");
  if (path) body.push(`<path class="sl-need" data-part="need" d="${path}"/>`);
  body.push(`<rect class="wb-frame" x="${SL_L}" y="${T}" width="${geo.pw}" height="${ph}"/><line class="sl-avg-line" x1="${SL_L}" x2="${SL_L + geo.pw}" style="display:none"/>`, slXAxis(ctx, H - B));
  card.querySelector(".sl-plot").innerHTML = slSvg(ctx, H, tt("Time (h)"), body.join(""));
  slTitle(card, slMoon(), `${tt("Sleep stages")}${page.title ? `, ${page.title}` : ""}`,
    tt("Deep, light and REM sleep stacked: together the time asleep. The time awake sits on top and does not count into it. Dashed: the sleep Garmin recommended for that night."));
  const longest = data.nights.reduce((b, n) => (n.sleep != null && (!b || n.sleep > b.sleep) ? n : b), null);
  const avg = slAvg(data.nights, (n) => n.sleep), avgNeed = slAvg(data.nights, (n) => n.need);
  slPills(card, [
    ...(longest ? [{ key: "max", label: tt("Max length"), value: slDur(longest.sleep), color: slColor("duration"), tip: tt("Longest sleep: {0}, {1}", slDur(longest.sleep), wbDayLabel(longest.day)), on: () => ctx.mark([longest.day]) }] : []),
    ...(avg != null ? [{ key: "avg", label: tt("Avg length"), value: slDur(avg), color: slColor("duration"), tip: tt("Average time asleep a night"), on: (svg) => slLine(svg, Y(avg)) }] : []),
    ...[...SL_STAGES].reverse().map(([k, label, color]) => ({ key: k, label: tt("{0} avg", tt(label)), value: slDur(slAvg(data.nights, (n) => n[k])), color, tip: tt("{0}: average a night. Point at it to see it alone.", tt(label)), on: (svg) => slOnlyPart(svg, k) })),
    ...(avgNeed != null ? [{ key: "need", label: tt("Sleep need avg"), value: slDur(avgNeed), color: SL_NEED, dash: true, tip: tt("The dotted line: the sleep Garmin recommended for each night."), on: (svg) => slOnlyPart(svg, "need") }] : []),
  ], ctx);
}

// Bedtime and wake-up: a bar per night from falling asleep to waking, never averaged (they get
// thinner), with a smooth trend of both.
const SL_EVENING = -4 * 3600, SL_NOON = 12 * 3600; // the usual scale, seconds from midnight
const SL_ODD = 0.1; // this share of the nights may be cut at each edge
function slTimesChart(card, ctx) {
  const { geo, data, page } = ctx, H = ctx.heights.times, T = 8, B = 34, ph = H - T - B;
  const nights = data.nights;
  // 20:00 … 12:00, wider only when the person's nights usually reach past it; the few odd ones
  // (a time zone changed on the way) are cut at the edge
  const step = 2 * 3600, odd = Math.floor(nights.length * SL_ODD);
  const starts = nights.map((n) => n.start).sort((a, b) => a - b), ends = nights.map((n) => n.end).sort((a, b) => b - a);
  const lo = Math.min(SL_EVENING, Math.floor(starts[odd] / step) * step), hi = Math.max(SL_NOON, Math.ceil(ends[odd] / step) * step);
  const inside = (v) => Math.max(lo, Math.min(hi, v));
  const Y = (v) => T + ((inside(v) - lo) / (hi - lo)) * ph, body = []; // the evening on top
  for (let v = lo; v <= hi; v += step) body.push(`<line class="wb-row-line" x1="${SL_L}" x2="${SL_L + geo.pw}" y1="${Y(v)}" y2="${Y(v)}"/><text class="wb-tick sl-time" x="${SL_L - 5}" y="${Y(v)}" text-anchor="end" dominant-baseline="central">${slTick(v)}</text>`);
  // thin rounded lines from the blue of falling asleep to the amber of waking, with a dot at
  // each end while the nights have the room
  const bw = Math.max(1.5, Math.min(6, geo.dayW * 0.28)), r = geo.dayW >= 9 ? Math.min(5, bw * 0.9) : 0;
  body.push(`<linearGradient id="sl-night" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${muteDark(SL_BED)}"/><stop offset="1" stop-color="${muteDark(SL_WAKE)}"/></linearGradient>`);
  for (const n of nights) {
    const x = geo.x(n.day), tip = `${tt("{0}\nAsleep {1} – {2}", wbDayLabel(n.day), slClock(n.start), slClock(n.end))}${n.sleep != null ? `\n${tt("Slept {0}", slDur(n.sleep))}` : ""}`;
    // a night cut at an edge has no dot there; one all outside leaves a short mark at the edge
    const from = Math.min(Y(n.start), T + ph - 4), to = Math.max(Y(n.end), from + 4);
    const dot = (v, color) => (r && v >= lo && v <= hi ? `<circle cx="${x.toFixed(2)}" cy="${Y(v).toFixed(1)}" r="${r.toFixed(1)}" fill="${muteDark(color)}"/>` : "");
    body.push(`<g class="sl-col" data-days="${n.day}"><rect class="sl-hit" x="${(x - geo.dayW / 2).toFixed(2)}" y="${T}" width="${geo.dayW.toFixed(2)}" height="${ph}" data-tip="${esc(tip)}"/><g class="sl-night" data-tip="${esc(tip)}"><rect x="${(x - bw / 2).toFixed(2)}" y="${from.toFixed(1)}" width="${bw.toFixed(2)}" height="${(to - from).toFixed(1)}" rx="${(bw / 2).toFixed(1)}" fill="url(#sl-night)"/>${dot(n.start, SL_BED)}${dot(n.end, SL_WAKE)}</g></g>`);
  }
  if (nights.length > 2) {
    const xs = nights.map((n) => wbMs(n.day) / 1000);
    for (const key of ["start", "end"]) {
      const { values } = wbTrend(xs, nights.map((n) => n[key]));
      body.push(`<polyline class="sl-trend" points="${nights.map((n, i) => `${geo.x(n.day).toFixed(1)},${Y(values[i]).toFixed(1)}`).join(" ")}"/>`);
    }
  }
  body.push(`<rect class="wb-frame" x="${SL_L}" y="${T}" width="${geo.pw}" height="${ph}"/><line class="sl-avg-line" x1="${SL_L}" x2="${SL_L + geo.pw}" style="display:none"/>`, slXAxis(ctx, H - B));
  card.querySelector(".sl-plot").innerHTML = slSvg(ctx, H, tt("Time of day"), body.join(""));
  slTitle(card, slMoon(), tt("Bedtime and wake-up"),
    ttn(page.step, "A line per night from falling asleep (blue) to waking up (amber), in the watch's local time. The fine lines: the trend of both, strongly smoothed. A few nights far from the usual hours are cut at the edge; point at one for its times.", "A line per night from falling asleep (blue) to waking up (amber), in the watch's local time (every night, also while the charts above average them). The fine lines: the trend of both, strongly smoothed. A few nights far from the usual hours are cut at the edge; point at one for its times."));
  const avgStart = slAvg(nights, (n) => n.start), avgEnd = slAvg(nights, (n) => n.end);
  const late = nights.reduce((b, n) => (!b || n.end > b.end ? n : b), null);
  const early = nights.reduce((b, n) => (!b || n.start < b.start ? n : b), null);
  slPills(card, [
    { key: "early", label: tt("Earliest bedtime"), value: `${slClock(early.start)} · ${slShort(early.day)}`, color: SL_BED, tip: tt("Earliest bedtime: {0}", wbDayLabel(early.day)), on: () => ctx.mark([early.day]) },
    { key: "bed", label: tt("Avg bedtime"), value: slClock(avgStart), color: SL_BED, tip: tt("Average time of falling asleep"), on: (svg) => slLine(svg, Y(avgStart)) },
    { key: "wake", label: tt("Avg wake-up"), value: slClock(avgEnd), color: SL_WAKE, tip: tt("Average time of waking up"), on: (svg) => slLine(svg, Y(avgEnd)) },
    { key: "late", label: tt("Latest wake-up"), value: `${slClock(late.end)} · ${slShort(late.day)}`, color: SL_WAKE, tip: tt("Latest wake-up: {0}", wbDayLabel(late.day)), on: () => ctx.mark([late.day]) },
  ], ctx);
}

// How strongly Garmin saw the breathing disturbed: the level 0 (none) … 3 (high), null when
// it could not tell.
const slDisrupted = (n) => {
  const i = SL_DISRUPTION.findIndex(([k]) => k === n.disruption);
  return i < 0 ? null : i;
};

// A column per night, never averaged (they get thinner), as Bedtime and wake-up.
function slNightBar(ctx, day, top, height, tip, y, h, color) {
  const x = ctx.geo.x(day), bw = Math.max(1.5, Math.min(18, ctx.geo.dayW * 0.6));
  return `<g class="sl-col" data-days="${day}"><rect class="sl-hit" x="${(x - ctx.geo.dayW / 2).toFixed(2)}" y="${top}" width="${ctx.geo.dayW.toFixed(2)}" height="${height}" data-tip="${esc(tip)}"/><rect x="${(x - bw / 2).toFixed(2)}" y="${y.toFixed(1)}" width="${bw.toFixed(2)}" height="${Math.max(1, h).toFixed(1)}" rx="${Math.min(1.5, bw / 2).toFixed(1)}" fill="${muteDark(color)}" data-tip="${esc(tip)}"/></g>`;
}

// Each night as high as its rating.
function slBreathChart(card, ctx) {
  const { geo, data } = ctx, H = ctx.heights.breath, T = 8, B = 34, ph = H - T - B, body = [];
  const Y = (v) => T + ph - (v / 4) * ph;
  SL_DISRUPTION.forEach(([, text], i) => body.push(`<line class="wb-row-line" x1="${SL_L}" x2="${SL_L + geo.pw}" y1="${Y(i + 1)}" y2="${Y(i + 1)}"/><text class="wb-tick" x="${SL_L - 5}" y="${Y(i + 1)}" text-anchor="end" dominant-baseline="central">${text}</text>`));
  const rated = data.nights.filter((n) => slDisrupted(n) != null);
  for (const n of rated) {
    const level = slDisrupted(n);
    body.push(slNightBar(ctx, n.day, T, ph, tt("{0}\nBreathing disruptions: {1}", wbDayLabel(n.day), SL_DISRUPTION[level][1]), Y(level + 1), Y(0) - Y(level + 1), SL_DISRUPTION[level][2]));
  }
  body.push(`<rect class="wb-frame" x="${SL_L}" y="${T}" width="${geo.pw}" height="${ph}"/>`, slXAxis(ctx, H - B));
  card.querySelector(".sl-plot").innerHTML = slSvg(ctx, H, "", body.join(""));
  slTitle(card, metricIcon("respiration_rate", 16), tt("Breathing disruptions"),
    tt("Garmin's rating of each night from the changes of Pulse Ox: None, Low, Medium or High. An estimate from the wrist, not a diagnosis; if nights are often above None, ask a doctor."));
  slPills(card, SL_DISRUPTION.map(([k, label, color]) => {
    const hit = rated.filter((n) => n.disruption === k);
    return { key: k, label: k === "NONE" ? tt("Clear nights") : tt("{0} nights", tt(label)), value: num(hit.length), color, tip: tt("{0} of {1} rated nights", num(hit.length), num(rated.length)), on: () => ctx.mark(hit.map((n) => n.day)) };
  }).filter((p) => p.value !== num(0)), ctx);
}

const SL_SKIN_USUAL = 0.5; // °C either side of the person's own usual (our choice, see MANUAL)
const slSkinColor = (v) => (v > SL_SKIN_USUAL ? "#ef8f35" : v < -SL_SKIN_USUAL ? "#5b8def" : "#8d99ae");
const slDegrees = (v) => `${v > 0 ? "+" : ""}${num(v, 1)} °C`;

// Skin temperature against the person's own usual: columns from zero, the usual range shaded.
function slSkinChart(card, ctx) {
  const { geo, data } = ctx, H = ctx.heights.skin, T = 8, B = 34, ph = H - T - B, body = [];
  const nights = data.nights.filter((n) => n.skin != null);
  const top = Math.max(1, Math.ceil(Math.max(...nights.map((n) => Math.abs(n.skin)))));
  const Y = (v) => T + ph / 2 - (v / top) * (ph / 2);
  body.push(`<rect x="${SL_L}" y="${Y(SL_SKIN_USUAL).toFixed(1)}" width="${geo.pw}" height="${(Y(-SL_SKIN_USUAL) - Y(SL_SKIN_USUAL)).toFixed(1)}" fill="#43a977" opacity=".13"/>`);
  for (const v of [-top, 0, top]) body.push(`<line class="wb-row-line" x1="${SL_L}" x2="${SL_L + geo.pw}" y1="${Y(v)}" y2="${Y(v)}"/><text class="wb-tick" x="${SL_L - 5}" y="${Y(v)}" text-anchor="end" dominant-baseline="central">${v > 0 ? "+" : ""}${num(v)} °C</text>`);
  for (const n of nights) {
    body.push(slNightBar(ctx, n.day, T, ph, tt("{0}\nSkin temperature: {1} from your usual", wbDayLabel(n.day), slDegrees(n.skin)),
      Math.min(Y(n.skin), Y(0)), Math.abs(Y(n.skin) - Y(0)), slSkinColor(n.skin)));
  }
  body.push(`<rect class="wb-frame" x="${SL_L}" y="${T}" width="${geo.pw}" height="${ph}"/>`, slXAxis(ctx, H - B));
  card.querySelector(".sl-plot").innerHTML = slSvg(ctx, H, "", body.join(""));
  slTitle(card, metricIcon("temperature", 16), tt("Skin temperature change"),
    tt("How far the skin was from your own usual during the night, as Garmin gives it. Shaded: within {0} °C. Several nights above it can go with an infection, a warm room, alcohol or hard training.", num(SL_SKIN_USUAL, 1)));
  const by = (better) => nights.reduce((b, n) => (!b || better(n.skin, b.skin) ? n : b), null);
  const high = by((a, b) => a > b), low = by((a, b) => a < b);
  const out = nights.filter((n) => Math.abs(n.skin) > SL_SKIN_USUAL);
  slPills(card, [
    { key: "high", label: tt("Highest"), value: slDegrees(high.skin), color: slSkinColor(high.skin), tip: wbDayLabel(high.day), on: () => ctx.mark([high.day]) },
    { key: "low", label: tt("Lowest"), value: slDegrees(low.skin), color: slSkinColor(low.skin), tip: wbDayLabel(low.day), on: () => ctx.mark([low.day]) },
    { key: "out", label: tt("Outside usual"), value: num(out.length), color: "#8d99ae", tip: tt("{0} of {1} measured nights", num(out.length), num(nights.length)), on: () => ctx.mark(out.map((n) => n.day)) },
  ], ctx);
}

// The nights of a column in a small window by it; a row opens the night. Closes on a click
// outside, Escape, scrolling or leaving the page.
function slPick(nights, anchor) {
  document.querySelector(".mark-pop")?.close();
  const pop = document.createElement("div");
  pop.className = "mark-pop";
  pop.innerHTML = `<div class="mark-pop-head"><b>${slShort(nights[0].day)} – ${wbShort(nights[nights.length - 1].day)}</b><span>${tt("score")}</span></div>
    ${nights.map((n) => `<a class="mark-pop-row" href="${slHref(n.day)}">${slMoon(16)}<span class="mark-pop-name">${wbDayLabel(n.day)}<small>${slDur(n.sleep)} · ${slClock(n.start)} – ${slClock(n.end)}</small></span><span class="mark-pop-load">${n.score != null ? num(n.score) : "–"}</span></a>`).join("")}`;
  document.body.append(pop);
  const r = anchor.getBoundingClientRect();
  pop.style.left = `${Math.max(8, Math.min(innerWidth - pop.offsetWidth - 8, r.left + r.width / 2 - pop.offsetWidth / 2))}px`;
  pop.style.top = `${Math.max(8, Math.min(innerHeight - pop.offsetHeight - 8, r.top + r.height / 3))}px`;
  const outside = (e) => { if (!pop.contains(e.target)) close(); };
  const esc_ = (e) => { if (e.key === "Escape") close(); };
  const scroll = (e) => { if (!pop.contains(e.target)) close(); };
  const close = () => { pop.remove(); document.removeEventListener("pointerdown", outside, true); document.removeEventListener("keydown", esc_); window.removeEventListener("hashchange", close); window.removeEventListener("scroll", scroll, true); };
  pop.close = close;
  document.addEventListener("pointerdown", outside, true);
  document.addEventListener("keydown", esc_);
  window.addEventListener("hashchange", close);
  window.addEventListener("scroll", scroll, true);
}

// ---- the list of nights ----------------------------------------------------------------------
// A table in the order of the Activities list: the day, what it was like (the score), then the
// values. Sorted by a click on a header (kept in the address).
function sleepList(box, data, params) {
  if (!data.nights.length) { box.innerHTML = slEmpty(data); return; }
  params = Object.fromEntries(Object.entries({ ...params, sort: params.sort || "date", dir: params.dir || "desc" }).filter(([, v]) => v));
  const dot = (key, text) => `<i class="sl-dot" style="background:${muteDark(slColor(key))}"></i>${text}`;
  const time = (key, label, colour = key) => ({ key, label, num: true, value: (n) => n[key], render: (n) => dot(colour, slDur(n[key])) });
  const columns = [
    { key: "date", label: tt("Date"), icon: "date", value: (n) => n.day, render: (n) => `<a class="plain-link" href="${slHref(n.day)}">${n.day}</a>` },
    { key: "score", label: tt("Score"), center: true, cls: "center", value: (n) => n.score, render: (n) => (n.score == null ? "–"
      : `<a class="sl-list-score" href="${slHref(n.day)}" style="--d:${(24 + 10 * Math.max(0, Math.min(1, (n.score - 40) / 60))).toFixed(0)}px;background:${slGold(n.score).fill};color:${slGold(n.score).ink}">${num(n.score)}</a>`) },
    { ...time("sleep", tt("Sleep time"), "duration"), icon: "sleep" },
    { key: "need", label: tt("Sleep need"), num: true, value: (n) => n.need, render: (n) => slDur(n.need) },
    { key: "start", label: tt("Bedtime"), num: true, value: (n) => n.start, render: (n) => slClock(n.start) },
    { key: "end", label: tt("Wake-up"), num: true, value: (n) => n.end, render: (n) => slClock(n.end) },
    time("deep", tt("Deep")), time("light", tt("Light")), time("rem", "REM"), time("awake", tt("Awake")),
    { key: "hr", label: tt("Avg HR"), icon: "avg_heart_rate", num: true, value: (n) => n.hr, render: (n) => (n.hr == null ? "–" : `${num(n.hr)} bpm`) },
    { key: "stress", label: tt("Stress"), num: true, value: (n) => n.stress, render: (n) => (n.stress == null ? "–" : dot("stress", num(n.stress))) },
  ].map((c) => ({ ...c, sort: true }));
  const by = columns.find((c) => c.key === params.sort) || columns[0], way = params.dir === "asc" ? 1 : -1;
  const rows = [...data.nights].sort((a, b) => {
    const x = by.value(a), y = by.value(b);
    if (x == null || y == null) return (x == null) - (y == null); // without a value last
    return (x < y ? -1 : x > y ? 1 : 0) * way || b.day.localeCompare(a.day);
  });
  box.innerHTML = `<div class="card">${tableHtml(columns, rows, params, rows.length)}</div>`;
  bindTable("#/sleep/list", params);
}

// ---- the page of one night -----------------------------------------------------------------

// Where a night came from, when not from Garmin Connect alone (pointing at its times)
const SL_SOURCE = {
  fit: tt("From the watch's sleep file."),
  "garmin+fit": tt("Score and times from Garmin Connect, curves from the watch's files."),
};

async function renderSleepNight(day) {
  const { night } = await api(`wellbeing/sleep/${encodeURIComponent(day || "")}?` + new URLSearchParams({ person: CURRENT }));
  const back = backFrom("night", "#/sleep/list", tt("Sleep list"));
  if (!night) {
    view.innerHTML = `${back}<div class="card">${hint(tt("No sleep data of this night."))}</div>`;
    return;
  }
  view.innerHTML = `${back}<div class="night-page">
    <div class="page-head"><h2 class="tb-activity-name">${slMoon(24)}<span>${wbDayLabel(night.day)}</span><span class="head-date"${SL_SOURCE[night.source] ? ` data-tip="${SL_SOURCE[night.source]}"` : ""}>${slClock(night.start)} – ${slClock(night.end)}</span></h2><span class="spacer"></span>
      ${prevNextHtml(night.prev && slHref(night.prev), night.next && slHref(night.next), "night")}</div>
    <div class="night-tiles">${slNightTiles(night)}</div>
    <div class="night-rows charts" data-charts></div></div>`;
  slArrange(view.querySelector(".night-tiles"));
  view.querySelectorAll("[data-go]").forEach((b) => b.addEventListener("click", () => { location.hash = b.dataset.go; }));
  slNightCharts(view.querySelector("[data-charts]"), night);
  // drawn in the room their cards have, again when it changes
  view.querySelectorAll(".night-cloud, .night-plot, .night-skin").forEach((box) => {
    const draw = () => (box.classList.contains("night-skin") ? slDrawSkin(box, night) : box.dataset.range ? slDrawRange(box, night, box.dataset.range) : slDrawCloud(box, night));
    const ro = new ResizeObserver(() => (box.isConnected ? draw() : ro.disconnect()));
    ro.observe(box);
    draw();
  });
  slLinks(view.querySelector(".night-page"));
}

const slTile = (cls, title, tip, body, icon = slMoon(), attrs = "") => `<div class="card night-tile ${cls}"${attrs}><h3 class="tile-title" data-tip="${esc(tip)}">${icon}<span>${title}</span></h3>${body}</div>`;
const slSvgBox = (w, h, body, view = `0 0 ${w} ${h}`) => `<svg class="wb-svg night-svg" viewBox="${view}" preserveAspectRatio="xMidYMid meet">${body}</svg>`;
const SL_NOW = "#f08c00"; // this night among others
const slBefore = (n, key) => n.around.filter((a) => a.day < n.day && a[key] != null);
const slAfter = (n, key) => n.around.filter((a) => a.day > n.day && a[key] != null);
// a night shown somewhere on its page: pointing at it marks it everywhere (slLinks)
const slNight = (day) => `data-night="${day}"`;

// The cards on top: the night as a whole, and every value without a curve through the night. A
// value with one has its card beside its chart under them (slNightCharts).
function slNightTiles(n) {
  const alone = (key, card) => (n.curves[key]?.length ? "" : card());
  return [slScoreTile(n), slDurationTile(n), slNeedTile(n), slTimesTile(n), slStagesTile(n),
    alone("hr", () => slRangeTile(n, "hr")), alone("stress", () => slStressTile(n)), alone("resp", () => slRespTile(n)),
    alone("spo2", () => slRangeTile(n, "spo2")), alone("hrv", () => slHrvTile(n)), alone("battery", () => slBatteryTile(n)),
    slSkinTile(n), slRestlessTile(n)].join("");
}

// The cards over 24 columns with no place left empty and none stretched, whatever the watch and
// the sources gave. The first row: score, time and need over 16, the stages over 8. Under them
// Bedtime and wake-up and the restlessness (each two small cards wide) and the small cards, at
// most six such places a row, each row filled to its end. With nothing but Bedtime and wake-up
// for the lower rows, it joins the first one. --span: on a wide screen, --mid: narrower.
function slArrange(box) {
  const cards = (...names) => names.map((name) => box.querySelector(`:scope > .${name}`)).filter(Boolean);
  const set = (card, span, mid) => { card.style.setProperty("--span", span); card.style.setProperty("--mid", mid); };
  const top = cards("score", "time", "need"), times = cards("times"), stages = cards("stages");
  const small = [...box.children].filter((c) => ![...top, ...times, ...stages].includes(c));
  const places = (card) => (card.matches(".stages, .times, .restless") ? 2 : 1);
  const count = (list) => list.reduce((a, c) => a + places(c), 0);
  const alone = !small.length; // no lower row for Bedtime and wake-up alone
  const first = [...top, ...stages, ...(alone ? times : [])];
  const spans = alone ? { 5: [5, 5, 4, 5, 5], 4: [6, 6, 6, 6], 3: [8, 8, 8], 2: [12, 12], 1: [24] }[first.length]
    : stages.length ? [...[[16], [8, 8], [6, 6, 4]][top.length - 1], 8] : [[24], [12, 12], [9, 9, 6]][top.length - 1];
  first.forEach((card, i) => set(card, spans[i], places(card) === 2 ? 24 : first.length % 2 && i === 2 ? 24 : 12));
  let left = alone ? [] : [...times, ...small], rest = count(left);
  // two rows: the restlessness goes up beside Bedtime and wake-up, so neither wide card has to
  // fill a row's end next to a single small one
  if (rest > 6) left.sort((a, b) => places(b) - places(a));
  box.append(...first, ...left); // the grid places them in this order
  for (let r = Math.ceil(rest / 6); r > 0; r--) {
    const row = [];
    let used = 0;
    while (left.length && (r === 1 || used < Math.round(rest / r))) { used += places(left[0]); row.push(left[0]); left = left.slice(1); }
    rest -= used;
    let done = 0, from = 0;
    for (const card of row) { // whole columns that add up to the width
      done += places(card);
      const to = Math.round((done / used) * 24);
      set(card, to - from, places(card) === 2 ? 24 : 12);
      from = to;
    }
  }
  const single = small.filter((c) => places(c) === 1);
  const odd = single.length % 2 ? single[single.length - 1] : null; // two a row on a narrower screen
  if (odd) odd.style.setProperty("--mid", 24);
}

// Linking on the page of a night, both ways: a part of the score (data-part: its line, a stage,
// the Sleep time and Stress cards) and a night shown among others (data-night).
function slLinks(page) {
  let night = null, part = null;
  const set = (nextNight, nextPart) => {
    if (nextNight !== night) {
      night = nextNight;
      page.querySelectorAll(".night-lit").forEach((el) => el.classList.remove("night-lit"));
      if (night) page.querySelectorAll(`[data-night="${night}"]`).forEach((el) => el.classList.add("night-lit"));
    }
    if (nextPart !== part) {
      part = nextPart;
      page.querySelectorAll(".lit").forEach((el) => el.classList.remove("lit"));
      page.querySelectorAll(".has-part").forEach((el) => el.classList.remove("has-part"));
      if (!part) return;
      page.querySelectorAll(`[data-part="${part}"]`).forEach((el) => {
        el.style.setProperty("--link", muteDark(slColor(part)));
        el.classList.add("lit");
        el.closest(".night-parts")?.classList.add("has-part"); // the others there fade
      });
    }
  };
  page.addEventListener("mouseover", (e) => set(e.target.closest("[data-night]")?.dataset.night || null, e.target.closest("[data-part]")?.dataset.part || null));
  page.addEventListener("mouseleave", () => set(null, null));
}

// The score as in the overview with its lines out; the night before and after faint beside it.
function slScoreTile(n) {
  if (n.score == null) return "";
  const by = new Map(n.around.map((a) => [a.day, a]));
  const draw = (night, mid, k, main) => {
    const r = (17 + 9 * Math.max(0, Math.min(1, (night.score - 40) / 60))) * k, cy = 164, base = cy - 26 * k - 16 * k;
    const shown = SL_PARTS.filter(([key]) => night.parts[key]), step = 13 * k;
    const lines = shown.map(([key, label, color], i) => {
      const p = night.parts[key], x = mid + (i - (shown.length - 1) / 2) * step, y = base - slRise(p.level, 104, 5) * k;
      const own = main ? ` data-part="${key}" data-tip="${esc([label, SL_LEVELS[p.level], slPartValue(key, p)].filter(Boolean).join("\n"))}"` : "";
      return `<path class="night-ray" d="${slRayPath(mid, cy, x, base, y)}" stroke="${muteDark(color)}" stroke-width="${(8.5 * k).toFixed(1)}"${own}/>`;
    }).join("");
    const gold = slGold(night.score);
    return `${lines}<circle class="sl-score" cx="${mid}" cy="${cy}" r="${r.toFixed(1)}" style="fill:${gold.fill}"/><text class="sl-score-text" x="${mid}" y="${cy}" text-anchor="middle" dominant-baseline="central" style="font-size:${(21 * k).toFixed(0)}px;fill:${gold.ink}">${num(night.score)}</text>`;
  };
  const side = (day, mid, word) => {
    const a = day && by.get(day);
    return a?.score != null ? `<a href="${slHref(day)}" ${slNight(day)} class="night-ghost" data-tip="${esc(tt("{0}: {1}, score {2}", tt(word), wbDayLabel(day), num(a.score)))}">${draw(a, mid, 0.58, false)}</a><text class="night-faint" x="${mid}" y="200" text-anchor="middle">${word.toLowerCase()}</text>` : "";
  };
  const rating = n.rating ? tt(n.rating[0] + n.rating.slice(1).toLowerCase()) : "";
  return slTile("score night-parts", tt("Sleep score"), tt("Garmin's score of the night and its parts, rated Poor to Excellent: duration, deep, light, REM, awakenings, restlessness, stress. Point at a line: what is behind it lights up. Faint: the night before (left) and after (right)."),
    slSvgBox(260, 212, `${side(n.prev, 34, tt("Night before"))}${side(n.next, 226, tt("Night after"))}${draw(n, 130, 1, true)}<text class="wb-xtitle" x="130" y="204" text-anchor="middle">${rating}</text>`, "0 12 260 200"));
}

// The time asleep, large; faint beside it the share of the nights around that it beat and that
// beat it, under it every one of them as a tick on one scale.
function slDurationTile(n) {
  if (n.sleep == null) return "";
  const before = slBefore(n, "sleep"), after = slAfter(n, "sleep"), others = [...before, ...after];
  const longer = others.filter((a) => a.sleep < n.sleep).length, shorter = others.filter((a) => a.sleep > n.sleep).length;
  const all = [...others.map((a) => a.sleep), n.sleep], lo = Math.min(...all), hi = Math.max(...all);
  const at = (v) => (hi > lo ? 2 + ((v - lo) / (hi - lo)) * 96 : 50).toFixed(1);
  const side = (word, count) => (others.length ? `<div class="night-side"><b>${num((count / others.length) * 100)} %</b><small>${word}</small></div>` : "<div></div>");
  const strip = others.length ? `<div class="night-bottom"><div class="night-strip">${others.map((a) => `<a href="${slHref(a.day)}" ${slNight(a.day)} style="left:${at(a.sleep)}%" data-tip="${esc(`${wbDayLabel(a.day)}: ${slDur(a.sleep)}`)}"></a>`).join("")}<u ${slNight(n.day)} style="left:${at(n.sleep)}%;background:${muteDark(slColor("duration"))}" data-tip="${esc(tt("This night: {0}", slDur(n.sleep)))}"></u></div>
    <div class="night-bar-ends"><div><small>${tt("Shortest")}</small><b>${slDur(lo)}</b></div><div><small>${tt("nights before: {0}", num(before.length))}</small><span>${tt("nights after: {0}", num(after.length))}</span></div><div><small>${tt("Longest")}</small><b>${slDur(hi)}</b></div></div></div>` : "";
  return slTile("time", tt("Sleep time"), tt("The time asleep against the nights around it (up to 30 before and 30 after): the share it was longer than and the share it was shorter than. The tall mark: this night."),
    `<div class="night-middle"><div class="night-duration" style="--c:${muteDark(slColor("duration"))}">${side(tt("longer than"), longer)}<div class="night-main"><b>${slDur(n.sleep)}</b><small>${tt("asleep")}</small></div>${side(tt("shorter than"), shorter)}</div></div>${strip}`, slMoon(), ' data-part="duration"');
}

// Sleep need and sleep on one bar: filled up to the smaller of the two, the rest the shortfall
// (dashed) or what came on top (light). The smaller one named on the left.
function slNeedTile(n) {
  if (n.need == null || n.sleep == null) return "";
  const diff = n.sleep - n.need, short = diff < 0, small = Math.min(n.sleep, n.need), large = Math.max(n.sleep, n.need);
  const ends = (short ? [[tt("Slept"), n.sleep], [tt("Needed"), n.need]] : [[tt("Needed"), n.need], [tt("Slept"), n.sleep]]);
  return slTile("need", tt("Sleep need"), tt("The time asleep against the sleep Garmin recommended for this night."),
    `<div class="night-middle"><div class="night-big ${diff < -900 ? "short" : "ok"}">${diff >= 0 ? "+" : "−"}${slDur(Math.abs(diff))}<small>${diff >= 0 ? tt("over the need") : tt("short of the need")}${n.nap ? ` · ${tt("naps {0}", slDur(n.nap))}` : ""}</small></div></div>
    <div class="night-bottom"><div class="night-need${short ? " short" : " over"}" style="--c:${muteDark(slColor("duration"))}"><i style="width:${((small / large) * 100).toFixed(1)}%"></i><em></em></div>
    <div class="night-bar-ends">${ends.map(([label, v]) => `<div><small>${label}</small><b>${slDur(v)}</b></div>`).join("")}</div></div>`);
}

// Where this night lies in the cloud of the nights around it: when they fell asleep (across)
// against when they woke up (up). Drawn by slDrawCloud, as large as the card has room.
function slTimesTile(n) {
  return slTile("times", tt("Bedtime and wake-up"), tt("Every night is a dot: further right fell asleep later, higher woke up later. The large dot is this night, the others up to 30 before it (filled) and 30 after (hollow); shaded: the middle half of them."),
    `<div class="night-cloud"></div>`);
}

function slDrawCloud(box, n) {
  const others = n.around;
  const all = [...others, n];
  const range = (key) => {
    const lo = Math.floor((Math.min(...all.map((a) => a[key])) - 1200) / 3600) * 3600;
    return [lo, Math.max(lo + 7200, Math.ceil((Math.max(...all.map((a) => a[key])) + 1200) / 3600) * 3600)];
  };
  const [x0, x1] = range("start"), [y0, y1] = range("end");
  const W = box.clientWidth, H = box.clientHeight, L = 44, R = 18, T = 6, B = 30, pw = W - L - R, ph = H - T - B;
  if (pw < 60 || ph < 60) return;
  const X = (v) => L + ((v - x0) / (x1 - x0)) * pw, Y = (v) => T + ph - ((v - y0) / (y1 - y0)) * ph;
  const body = [`<rect class="wb-frame" x="${L}" y="${T}" width="${pw}" height="${ph}"/>`];
  const mx = X(n.start), my = Y(n.end); // this night: its two times stand in place of the ticks near them
  const every = (lo, hi, room) => Math.max(1, Math.ceil((hi - lo) / 3600 / room)) * 3600;
  const ex = every(x0, x1, Math.max(2, Math.floor(pw / 60))), ey = every(y0, y1, Math.max(2, Math.floor(ph / 28)));
  for (let v = x0; v <= x1; v += ex) body.push(`<line class="wb-row-line" x1="${X(v)}" x2="${X(v)}" y1="${T}" y2="${T + ph}"/>${Math.abs(X(v) - mx) < 34 || X(v) - L < 18 ? "" : `<text class="wb-tick sl-time" x="${X(v)}" y="${T + ph + 12}" text-anchor="middle">${slTick(v)}</text>`}`);
  for (let v = y0; v <= y1; v += ey) body.push(`<line class="wb-row-line" x1="${L}" x2="${L + pw}" y1="${Y(v)}" y2="${Y(v)}"/>${Math.abs(Y(v) - my) < 12 ? "" : `<text class="wb-tick sl-time" x="${L - 5}" y="${Y(v)}" text-anchor="end" dominant-baseline="central">${slTick(v)}</text>`}`);
  if (others.length > 4) {
    const quart = (key, q) => { const v = others.map((a) => a[key]).sort((p, r) => p - r); return v[Math.round((v.length - 1) * q)]; };
    body.push(`<rect class="night-usual" x="${X(quart("start", 0.25))}" y="${Y(quart("end", 0.75))}" width="${X(quart("start", 0.75)) - X(quart("start", 0.25))}" height="${Y(quart("end", 0.25)) - Y(quart("end", 0.75))}" rx="8" data-tip="${tt("Where the middle half of the nights around lies, in both times")}"/>`);
  }
  for (const [x, y, anchor, text] of [[L + 6, T + ph - 7, "start", tt("early to bed · early up")], [L + pw - 6, T + ph - 7, "end", tt("late to bed · early up")],
    [L + 6, T + 13, "start", tt("early to bed · late up")], [L + pw - 6, T + 13, "end", tt("late to bed · late up")]]) body.push(`<text class="night-corner" x="${x}" y="${y}" text-anchor="${anchor}">${text}</text>`);
  for (const a of others) {
    body.push(`<a href="${slHref(a.day)}"><circle ${slNight(a.day)} class="night-dot ${a.day < n.day ? "before" : "after"}" cx="${X(a.start).toFixed(1)}" cy="${Y(a.end).toFixed(1)}" r="4" data-tip="${esc(`${wbDayLabel(a.day)}\n${slClock(a.start)} – ${slClock(a.end)}`)}"/></a>`);
  }
  body.push(`<path class="night-cross" d="M${mx},${T + ph}V${my}H${L}"/><circle class="night-halo" cx="${mx}" cy="${my}" r="13"/><circle ${slNight(n.day)} class="night-me" cx="${mx}" cy="${my}" r="6.5" data-tip="${esc(tt("This night\n{0} – {1}", slClock(n.start), slClock(n.end)))}"/>
    <text class="night-me-text" x="${mx}" y="${T + ph + 12}" text-anchor="middle">${slTick(n.start)}</text><text class="night-me-text" x="${L - 5}" y="${my}" text-anchor="end" dominant-baseline="central">${slTick(n.end)}</text>
    <text class="wb-xtitle" x="${L + pw / 2}" y="${H - 2}" text-anchor="middle">${tt("Fell asleep")}</text><text class="wb-xtitle" transform="translate(9 ${T + ph / 2}) rotate(-90)" text-anchor="middle">${tt("Woke up")}</text>`);
  box.innerHTML = `<svg class="wb-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${body.join("")}</svg>`;
}

// The stages as columns: each its time, its share of the night on one scale against Garmin's
// ideal range; the awakenings under the time awake.
function slStagesTile(n) {
  if (!SL_STAGES.some(([k]) => n[k])) return "";
  const inBed = SL_STAGES.reduce((t, [k]) => t + (n[k] || 0), 0);
  const stages = SL_STAGES.map(([key, label]) => {
    const part = key === "awake" ? null : n.parts[key];
    const share = part?.value ?? (key === "awake" ? ((n.awake || 0) / inBed) * 100 : n.sleep ? ((n[key] || 0) / n.sleep) * 100 : 0);
    return { key, label, share, lo: part?.lo, hi: part?.hi, color: muteDark(slColor(key)) };
  });
  const top = Math.max(40, Math.ceil(Math.max(...stages.map((s) => Math.max(s.share, s.hi || 0))) / 10) * 10);
  const at = (v) => ((v / top) * 100).toFixed(1);
  const columns = stages.map((s) => {
    const awake = s.key === "awake", count = n.awakenings;
    const below = awake
      ? (count == null ? "" : `<small>${ttn(count, "{0} awakening", "{0} awakenings", num(count))}</small><span class="night-dots">${[...Array(Math.min(count, 12))].map(() => `<i style="background:${s.color}"></i>`).join("")}</span>`)
      : (s.lo != null ? `<small>${tt("ideal {0}–{1} %", num(s.lo), num(s.hi))}</small>` : "");
    const tip = `${tt("{0}: {1}, {2} % of the {3}", tt(s.label), slDur(n[s.key] ?? 0), num(s.share), awake ? tt("time in bed") : tt("sleep"))}${s.lo != null ? `\n${tt("Garmin's ideal {0}–{1} %", num(s.lo), num(s.hi))}` : ""}`;
    return `<div class="night-stage" data-part="${awake ? "awakenings" : s.key}" style="--c:${s.color}" data-tip="${esc(tip)}"><b>${slDur(n[s.key] ?? 0)}</b>
      <div class="night-column">${s.lo != null ? `<em style="bottom:${at(s.lo)}%;height:${at(s.hi - s.lo)}%"></em>` : ""}<i style="height:${at(s.share)}%"></i><u style="bottom:${at(s.share)}%">${num(s.share)} %</u></div>
      <span>${s.label}</span><div class="night-below">${below}</div></div>`;
  }).join("");
  return slTile("stages night-parts", tt("Sleep stages"), tt("Each stage: its time, and its share of the sleep as a column (the time awake: of the time in bed), all on one scale. The dashed box is Garmin's ideal range."),
    `<div class="night-stages">${columns}</div>`);
}

// Stress of the night on a half circle of its four levels, under it the nights around.
const SL_STRESS_ZONES = [[0, 25, "#5b8def"], [25, 50, "#f0c04a"], [50, 75, "#f08a3a"], [75, 100, "#e5484d"]];
const SL_STRESS_NAMES = [tt("Rest"), tt("Low"), tt("Medium"), tt("High")];
// the one rule that puts a stress value in its level (Garmin: 0–25, 26–50, 51–75, 76–100): tiles,
// gauges, summaries and the line of a night all use it
const slStressZone = (v) => SL_STRESS_ZONES.find(([, hi]) => Math.round(v) <= hi) || SL_STRESS_ZONES[3];
// the four levels with their ranges, one line under a stress gauge
const slStressLegend = () => `<div class="stress-legend">${SL_STRESS_ZONES.map(([lo, hi, c], i) => `<span><i style="background:${c}"></i>${SL_STRESS_NAMES[i]} ${i ? lo + 1 : lo}–${hi}</span>`).join("")}</div>`;
function slStressTile(n) {
  if (n.stress == null) return "";
  const p = n.parts.stress, cx = 110, cy = 100, r = 82;
  const pt = (v, radius = r) => { const a = Math.PI * (1 - Math.max(0, Math.min(100, v)) / 100); return `${(cx + Math.cos(a) * radius).toFixed(1)},${(cy - Math.sin(a) * radius).toFixed(1)}`; };
  const arc = (a, b, radius = r) => `M${pt(a, radius)}A${radius},${radius} 0 0 1 ${pt(b, radius)}`;
  const zone = slStressZone(n.stress);
  const [mx, my] = pt(n.stress).split(",");
  const body = [
    ...SL_STRESS_ZONES.map(([a, b, c]) => `<path class="night-arc" d="${arc(a + 0.6, b - 0.6)}" stroke="${c}" opacity=".22"/>`),
    `<path class="night-arc" d="${arc(0, Math.max(1, n.stress))}" stroke="${zone[2]}"/>`,
    p?.lo != null ? `<path class="night-ideal" d="${arc(p.lo, p.hi, r + 13)}" data-tip="${esc(tt("Garmin's ideal: {0}–{1}", num(p.lo), num(p.hi)))}"/>` : "",
    `<circle cx="${mx}" cy="${my}" r="8" fill="var(--surface)" stroke="${zone[2]}" stroke-width="4"/>`,
    `<text class="night-gauge-value" x="${cx}" y="${cy - 16}" text-anchor="middle" fill="${zone[2]}">${num(n.stress)}</text><text class="wb-xtitle" x="${cx}" y="${cy + 3}" text-anchor="middle">${p ? SL_LEVELS[p.level] : tt("average")}</text>`,
    `<text class="wb-tick" x="${cx - r}" y="${cy + 16}" text-anchor="middle">0</text><text class="wb-tick" x="${cx + r}" y="${cy + 16}" text-anchor="middle">100</text>`,
  ].join("");
  const before = slBefore(n, "stress"), after = slAfter(n, "stress"), list = [...before, n, ...after];
  const top = Math.max(...list.map((a) => a.stress), 1);
  const bars = list.length > 1 ? `<div class="night-history">${list.map((a) => `<a href="${slHref(a.day)}" ${slNight(a.day)} class="${a.day === n.day ? "now" : ""}" data-tip="${esc(`${a.day === n.day ? tt("This night") : wbDayLabel(a.day)}: ${num(a.stress)}`)}"><i style="height:${Math.max(6, (a.stress / top) * 100).toFixed(0)}%${a.day === n.day ? `;background:${SL_NOW}` : ""}"></i></a>`).join("")}</div>
    <div class="night-history-ends"><small>${before.length ? tt("nights before") : ""}</small><small>${after.length ? tt("nights after") : ""}</small></div>` : "";
  return slTile("stress", tt("Stress"), tt("Average stress during the sleep (0–100, lower is calmer). The outer green arc: Garmin's ideal range. Columns: up to 30 nights before and 30 after, orange: this one."),
    `<div class="night-middle">${slSvgBox(220, 120, body)}</div>${slStressLegend()}${bars}`, DAY_CONTENT.stress[2](), ' data-part="stress"');
}

// A value of the night among the nights around it: each night an error bar from its lowest to
// its highest value with a dot at its average; this one bold, with the two numbers.
const SL_RANGES = {
  hr: { title: tt("Heart rate"), unit: "bpm", color: "#e5737a", tip: tt("heart rate"), icon: () => metricIcon("heart_rate", 18) },
  resp: { title: tt("Respiration"), unit: "brpm", color: "#2fa8bd", tip: tt("breathing rate"), icon: () => metricIcon("respiration_rate", 18) },
  spo2: { title: tt("Pulse Ox"), unit: "%", color: "#7f86f0", tip: tt("blood oxygen (SpO2)"), icon: () => metricIcon("muscle_oxygen", 18) },
};
const SL_POINTS = 30; // nights a range card shows beside this one: 15 before and 15 after
function slRangeTile(n, key, extra = "", cls = "") {
  const m = SL_RANGES[key], avg = n[key];
  if (avg == null) return "";
  return slTile(tt("range {0} {1}", key, cls), m.title, tt("The {0} of the night among the nights around it (15 before and 15 after, else more of one side): each a line from its lowest to its highest value with a dot at its average. Bold: this night.", tt(m.tip)),
    `<div class="night-range-head"><b style="color:${m.color}">${num(avg)}</b> <span>${m.unit}</span><small>${tt("night average")}</small></div><div class="night-plot" data-range="${key}"></div>${extra}`, m.icon());
}

// drawn as large as its card has room
function slDrawRange(box, n, key) {
  const m = SL_RANGES[key], avg = n[key];
  const hr = n.curves.hr.map((p) => p[1]);
  const own = { day: n.day, avg, lo: key === "hr" ? (hr.length ? Math.min(...hr) : null) : n[`${key}_low`], hi: key === "hr" ? (hr.length ? Math.max(...hr) : null) : n[`${key}_high`] };
  const of = (a) => ({ day: a.day, avg: a[key], lo: a[`${key}_low`], hi: a[`${key}_high`] });
  const before = slBefore(n, key), after = slAfter(n, key);
  // half on each side; a side short of nights leaves its room to the other
  const later = Math.min(after.length, Math.max(SL_POINTS / 2, SL_POINTS - before.length));
  const earlier = Math.min(before.length, SL_POINTS - later);
  const list = [...before.slice(before.length - earlier).map(of), own, ...after.slice(0, later).map(of)];
  const values = list.flatMap((a) => [a.avg, a.lo, a.hi]).filter((v) => v != null);
  const span = Math.max(4, Math.max(...values) - Math.min(...values));
  const min = Math.floor(Math.min(...values) - span * 0.12), max = Math.ceil(Math.max(...values) + span * 0.12);
  const W = box.clientWidth, H = box.clientHeight, T = 6, B = 8, L = 28, R = 10;
  if (W < 80 || H < 60) return;
  const Y = (v) => T + (1 - (v - min) / (max - min)) * (H - T - B);
  const gap = list.length > 1 ? (W - L - R - 12) / (list.length - 1) : 0;
  const X = (i) => (list.length > 1 ? L + 6 + i * gap : (L + W - R) / 2);
  const step = niceStep((max - min) / Math.max(3, Math.round((H - T - B) / 36))), body = [];
  for (let v = Math.ceil(min / step) * step; v <= max; v += step) body.push(`<line class="wb-row-line" x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}"/><text class="wb-tick" x="${L - 4}" y="${Y(v)}" text-anchor="end" dominant-baseline="central">${num(v)}</text>`);
  let now = "";
  list.forEach((a, i) => {
    const me = a.day === n.day, x = X(i).toFixed(1), whole = a.lo != null && a.hi != null;
    const tip = `${tt("{0}: {1} {2} on average", me ? tt("This night") : wbDayLabel(a.day), num(a.avg), tt(m.unit))}${whole ? `\n${tt("from {0} to {1}", num(a.lo), num(a.hi))}` : ""}`;
    const cap = (v) => `<line x1="${+x - 4}" x2="${+x + 4}" y1="${Y(v)}" y2="${Y(v)}"/>`;
    const g = `<a href="${slHref(a.day)}" ${slNight(a.day)} class="night-point${me ? " now" : ""}" style="--p:${m.color}" data-tip="${esc(tip)}"><rect x="${(+x - Math.max(3, gap / 2)).toFixed(1)}" y="${T}" width="${Math.max(6, gap).toFixed(1)}" height="${H - T - B}" fill="transparent"/>
      ${whole ? `<g class="night-whisker"><line x1="${x}" x2="${x}" y1="${Y(a.hi)}" y2="${Y(a.lo)}"/>${me ? cap(a.hi) + cap(a.lo) : ""}</g>` : ""}<circle cx="${x}" cy="${Y(a.avg)}" r="${me ? 5 : 2.5}"/>
      ${me && whole ? `<text x="${x}" y="${Y(a.hi) - 4}" text-anchor="middle">${num(a.hi)}</text><text x="${x}" y="${Y(a.lo) + 11}" text-anchor="middle">${num(a.lo)}</text>` : ""}</a>`;
    if (me) now = g; else body.push(g);
  });
  body.push(now); // on top of its neighbours
  box.innerHTML = `<svg class="wb-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${body.join("")}</svg>`;
}

// Respiration, and under it how strongly Garmin saw the breathing disturbed.
const SL_DISRUPTION = [["NONE", tt("None"), "#43a977"], ["LOW", tt("Low"), "#c9b037"], ["MEDIUM", tt("Medium"), "#ef8f35"], ["HIGH", tt("High"), "#e5484d"]];
function slRespTile(n) {
  const now = SL_DISRUPTION.find(([k]) => k === n.disruption);
  const block = !n.disruption ? "" : `<div class="night-disruption" data-tip="${tt("How strongly Garmin saw breathing disturbed during the night (from the changes of Pulse Ox).")}"><span>${tt("Breathing disruptions <b style=\"color:{0}\">{1}</b>", now?.[2] || "var(--muted)", now?.[1] || tt("not measurable"))}</span><span>${SL_DISRUPTION.map(([k, , color]) => `<i class="${k === n.disruption ? "on" : ""}" style="--c:${color}"></i>`).join("")}</span></div>`;
  return slRangeTile(n, "resp", block);
}

// Skin temperature: a thermometer of the person's own usual (shaded: ±0,5 °C), this night's
// level in it, and beside it the nights around as dots at their heights.
const slSkinSide = (v) => muteDark(v > 0 ? "#f76707" : v < 0 ? "#1c7ed6" : "#868e96"); // warmer, cooler
function slSkinTile(n) {
  if (n.skin == null) return "";
  const usual = wbAvg(n.around.filter((a) => a.skin != null), (a) => a.skin);
  return slTile("skin", tt("Skin temperature"), tt("How far the skin was from your own usual during the night (Garmin Connect, signed in): orange warmer, blue cooler. Dashed: 0,5 °C either side. Columns: this night and up to 4 before and 4 after."),
    `<div class="night-range-head"><b style="color:${slSkinSide(n.skin)}">${slDegrees(n.skin)}</b><small>${tt("from your usual")}</small></div><div class="night-plot night-skin"></div>
     <div class="night-note">${usual != null ? tt("Nights around: {0} on average", slDegrees(Math.round(usual * 10) / 10)) : tt("No other night measured yet")}</div>`, metricIcon("temperature", 18));
}

// drawn as large as its card has room: a column from zero per night, by date; all columns equally
// wide; only this night has its colour in full, its value and date, the others stand pale
function slDrawSkin(box, n) {
  const before = slBefore(n, "skin"), after = slAfter(n, "skin");
  const later = Math.min(after.length, Math.max(SL_STRIPS, 2 * SL_STRIPS - before.length));
  const earlier = Math.min(before.length, 2 * SL_STRIPS - later);
  const list = [...before.slice(before.length - earlier), n, ...after.slice(0, later)];
  const top = Math.max(0.8, ...list.map((a) => Math.abs(a.skin)));
  const W = box.clientWidth, H = box.clientHeight, T = 20, B = 28, L = 2, R = 2;
  if (W < 80 || H < 80) return;
  const Y = (v) => T + (1 - (v + top) / (2 * top)) * (H - T - B);
  const slot = Math.min(40, (W - L - R) / list.length), from = (W - slot * list.length) / 2, wide = Math.min(18, slot * 0.6);
  const body = [...[SL_SKIN_USUAL, -SL_SKIN_USUAL].map((v) => `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--muted)" stroke-dasharray="3 4" opacity=".45"/>`),
    `<line x1="${L}" x2="${W - R}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--muted)"/>`];
  list.forEach((a, i) => {
    const me = a.day === n.day, x = from + slot * (i + 0.5), color = slSkinSide(a.skin);
    const y = Math.min(Y(a.skin), Y(0)), h = Math.max(3, Math.abs(Y(a.skin) - Y(0)));
    body.push(`<a href="${slHref(a.day)}" ${slNight(a.day)} class="night-warm${me ? " now" : ""}" data-tip="${esc(`${me ? tt("This night") : wbDayLabel(a.day)}: ${slDegrees(a.skin)}`)}">
      <rect class="slot" x="${x - slot / 2}" y="0" width="${slot}" height="${H}" rx="6"/>
      <rect class="column" x="${x - wide / 2}" y="${y}" width="${wide}" height="${h}" rx="3" fill="${color}"/>
      ${me ? `<text x="${x}" y="${a.skin < 0 ? y + h + 13 : y - 5}" text-anchor="middle">${a.skin > 0 ? "+" : ""}${num(a.skin, 1)}</text>
      <text class="day" x="${x}" y="${H - 5}" text-anchor="middle">${slShort(a.day)}</text>` : ""}</a>`);
  });
  box.innerHTML = `<svg class="wb-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${body.join("")}</svg>`;
}

// Restlessness: this night among the ones around it as strips from falling asleep to waking, a
// mark at every restless moment, its colour by the movement in that minute.
const SL_MOVES = [[0.7, "light"], [1.3, "medium"], [Infinity, "strong"]]; // our own steps of Garmin's activity level
const slMove = (level) => (level == null ? "light" : SL_MOVES.find(([to]) => level < to)[1]);
const SL_STRIPS = 4; // nights on each side; a side short of nights leaves its room to the other
function slRestlessTile(n) {
  if (!n.restless) return "";
  const before = n.around.filter((a) => a.day < n.day && a.restless), after = n.around.filter((a) => a.day > n.day && a.restless);
  const usual = wbAvg([...before, ...after], (a) => a.restless.length);
  const later = Math.min(after.length, Math.max(SL_STRIPS, 2 * SL_STRIPS - before.length));
  const earlier = Math.min(before.length, 2 * SL_STRIPS - later);
  const strip = (a) => {
    const me = a.day === n.day, strong = a.restless.filter(([, level]) => slMove(level) === "strong").length;
    return `<a href="${slHref(a.day)}" ${slNight(a.day)} class="night-moves${me ? " now" : ""}" data-tip="${esc(tt("{0}: {1} restless moments, {2} with strong movement", me ? tt("This night") : wbDayLabel(a.day), num(a.restless.length), num(strong)))}"><small>${slShort(a.day)}</small><span>${a.restless.map(([x, level]) => `<i class="${slMove(level)}" style="left:${(x * 100).toFixed(1)}%"></i>`).join("")}</span><b>${num(a.restless.length)}</b></a>`;
  };
  const list = [...before.slice(before.length - earlier), n, ...after.slice(0, later)];
  return slTile("restless", tt("Restlessness"), tt("The restless moments Garmin saw (Garmin Connect, signed in). A strip a night from falling asleep (left) to waking (right), a mark a moment, coloured by the movement in that minute (grey light, orange medium, red strong). The tinted strip: this night."),
    `<div class="night-range-head"><b>${num(n.restless.length)}</b><small>${usual != null ? tt("usually {0}", num(Math.round(usual))) : tt("restless moments")}</small></div>
     <div class="night-middle">${list.map(strip).join("")}</div>`, slMoon(), ' data-part="restlessness"');
}

const SL_HRV_STATUS = { BALANCED: tt("Balanced"), UNBALANCED: tt("Unbalanced"), LOW: tt("Low"), POOR: tt("Poor") };
function slHrvTile(n) {
  const h = n.hrv;
  if (h.night == null) return "";
  const band = h.from != null && h.to != null ? [h.from, h.to] : null;
  const min = Math.max(0, Math.floor(Math.min(h.night, h.low ?? band?.[0] ?? h.night) - 10));
  const max = Math.ceil(Math.max(h.night, band?.[1] ?? h.night) + 10);
  const at = (v) => Math.max(0, Math.min(100, ((v - min) / (max - min)) * 100)).toFixed(1);
  // the colours of the chart beside: red below the balanced range, blue from it on
  const red = muteDark("#e5737a"), blue = muteDark("#7aa7e8"), below = band && h.night < band[0];
  const track = band ? `linear-gradient(90deg, color-mix(in srgb, ${red} 35%, var(--surface)) 0 ${at(band[0])}%, ${blue} ${at(band[0])}% ${at(band[1])}%, color-mix(in srgb, ${blue} 30%, var(--surface)) ${at(band[1])}% 100%)` : "var(--surface-2)";
  return slTile("hrv", "HRV", tt("Average heart rate variability of the night. On the scale: red below your balanced range (Garmin's baseline), full blue the range; the status compares the last 7 nights with it."),
    `<div class="night-middle"><div class="night-big" style="color:${below ? red : blue}">${num(h.night)}<span> ms</span><small>${SL_HRV_STATUS[h.status] ? tt("Status: {0}", SL_HRV_STATUS[h.status]) : tt("night average")}</small></div>
    <div class="night-gauge" style="background:${track}"><u style="left:${at(h.night)}%;border-color:${below ? red : blue}"></u></div><div class="night-ends"><small>${num(min)}</small><small>${num(max)} ms</small></div>
    <div class="night-note">${band ? tt("Balanced {0}–{1} ms", num(band[0]), num(band[1])) : ""}${h.week != null ? ` · ${tt("7 nights {0} ms", num(h.week))}` : ""}</div></div>`, metricIcon("hrv", 18));
}

// Body Battery: a large battery filled up to the wake-up level, what the night charged bright.
// Pointing at a part or its value draws it on the chart beside.
function slBatteryTile(n) {
  const { wake, gained } = n.battery;
  if (wake == null) return "";
  const before = gained != null ? Math.max(0, wake - gained) : null;
  const value = (key, label, text) => `<div class="night-charge ${key}" data-bb="${key}"><b>${text}</b><small>${label}</small></div>`;
  return slTile("battery", tt("Body Battery"), tt("Body Battery: what was left at bedtime, what the sleep charged and what you woke up with (0–100)."),
    `<div class="night-cell"><i class="was" data-bb="before" style="height:${before ?? wake}%"></i>${gained != null ? `<i class="gain" data-bb="gain" style="bottom:${before}%;height:${Math.max(0, wake - before)}%"></i>` : ""}<u data-bb="wake" style="bottom:${wake}%"></u></div>
    <div class="night-charges">${before != null ? value("before", tt("at bedtime"), num(before)) : ""}${gained != null ? value("gain", tt("charged"), `+${num(gained)}`) : ""}${value("wake", tt("at wake-up"), num(wake))}</div>`, DAY_CONTENT.body_battery[2]());
}

// The pills of the values a curve passes through, in the order they lie on its y axis: the
// highest on top. Each: [its value, the pill].
// The stage blocks [from, to, level] as a point a minute [time, level], oldest first.
function slStageSamples(stages) {
  const out = [];
  for (const [a, b, level] of stages || []) for (let t = Math.ceil(a / 60) * 60; t < b; t += 60) out.push([t, level]);
  return out.sort((p, q) => p[0] - q[0]);
}
const slLevels = (...pills) => pills.filter(([v]) => v != null).sort((a, b) => b[0] - a[0]).map(([, pill]) => pill);

// Under the tiles one row each for heart rate, HRV and Body Battery: the card, beside it the
// curve over the night. The three charts share one time scale, and a time pointed at in one is
// shown in the others.
function slNightCharts(root, n) {
  WB_GROUPS.forEach((g) => g.destroy());
  WB_GROUPS = [];
  const { hr, hrv, battery, stages = [], stress = [] } = n.curves;
  const staged = slStageSamples(stages);
  // the stages first, then the curves with their cards: heart rate, HRV, stress, respiration,
  // Body Battery. A value without a curve has its card among the cards on top (slNightTiles).
  const resp = n.curves.resp || [], spo2 = n.curves.spo2 || [];
  const rows = [["stages", () => "", staged], ["hr", () => slRangeTile(n, "hr"), hr], ["hrv", () => slHrvTile(n), hrv], ["stress", () => slStressTile(n), stress], ["resp", () => slRespTile(n), resp], ["spo2", () => slRangeTile(n, "spo2"), spo2], ["battery", () => slBatteryTile(n), battery]];
  root.innerHTML = rows.filter(([, , points]) => points.length).map(([key, tile]) => {
    const card = tile();
    return `<div class="night-row${card ? "" : " wide"}">${card}<div class="night-chart" data-night-${key}></div></div>`;
  }).join("");
  const shared = {}, groups = [];
  let busy = false;
  // a time pointed at in one chart: the nearest point of the others
  const add = (key, points, series, pointed) => {
    const el = root.querySelector(`[data-night-${key}]`);
    if (!el || !points.length) return;
    const x = points.map((p) => p[0]);
    const g = chartGroup(el, { x: { clock: x }, kind: "clock", series: [{ height: 230, values: points.map((p) => p[1]), ...series }], shared, xRange: [n.start, n.end], onHover: (i) => {
      pointed?.(i);
      if (busy) return;
      busy = true;
      const at = i == null ? null : x[i];
      for (const o of groups) {
        if (o.g === g) continue;
        o.g.hover(at == null ? null : o.x.reduce((b, v, k) => (Math.abs(v - at) < Math.abs(o.x[b] - at) ? k : b), 0));
      }
      busy = false;
    } });
    groups.push({ g, x, el });
    WB_GROUPS.push(g);
  };
  const values = (points) => points.map((p) => p[1]);
  if (staged.length) {
    // a column a minute as high as the depth (deep lowest, awake highest) in the colour of the stage
    const names = SL_STAGES.map(([, label]) => label), found = new Map(); // level -> index ranges
    staged.forEach(([, level], i) => {
      const r = found.get(level) || [];
      if (r.length && r[r.length - 1][1] === i - 1) r[r.length - 1][1] = i; else r.push([i, i]);
      found.set(level, r);
    });
    const time = (level) => stages.filter((s) => s[2] === level).reduce((a, s) => a + (s[1] - s[0]), 0);
    add("stages", staged.map(([t, level]) => [t, level + 1]), { key: "night-stages", label: tt("Sleep stages"), unit: "", dec: 0, color: SL_STAGES[1][2], height: 190, bars: true, barSize: 1,
      yMin: 0, yMax: 4, ySplits: [1, 2, 3, 4], fmt: (v) => names[Math.round(v) - 1] || "", iconHtml: slMoon(18),
      barColors: staged.map(([, level]) => muteDark(SL_STAGES[level][2])),
      tip: tt("The sleep stages through the night, one column a minute: deep lowest, then light, REM and awake on top (Garmin Connect, signed in)."),
      stats: [...SL_STAGES].map(([, label, color], level) => [label, slDur(time(level)), { ranges: found.get(level) || [], color }, tt("{0}: {1} of the night. Point at it to see where.", tt(label), slDur(time(level)))]).reverse() }, (i) => mark(i == null ? null : staged[i][1]));
    // the stages card above and this chart, both ways: a stage pointed at in one shows in the other
    const el = root.querySelector("[data-night-stages]"), page = root.closest(".night-page");
    const card = page.querySelector(".night-tile.stages");
    const column = (level) => card?.querySelector(`.night-stage[data-part="${level === 3 ? "awakenings" : SL_STAGES[level][0]}"]`);
    const mark = (level) => {
      card?.querySelectorAll(".night-stage").forEach((s) => s.classList.remove("lit"));
      const own = level == null ? null : column(level);
      own?.style.setProperty("--link", muteDark(SL_STAGES[level][2]));
      own?.classList.add("lit");
      own?.closest(".night-parts").classList.toggle("has-part", true);
      if (!own) card?.classList.remove("has-part");
    };
    SL_STAGES.forEach(([, label], level) => {
      const pill = () => [...el.querySelectorAll(".chart-stat")].find((s) => s.querySelector(".chart-stat-label")?.textContent === label);
      for (const type of ["mouseenter", "mouseleave"]) {
        column(level)?.addEventListener(type, () => pill()?.dispatchEvent(new MouseEvent(type)));
        pill()?.addEventListener(type, () => mark(type === "mouseenter" ? level : null));
      }
    });
  }
  if (hr.length) {
    const v = values(hr), avg = n.hr ?? wbAvg(v, (x) => x);
    add("hr", hr, { key: "night-hr", label: tt("Heart rate"), unit: "bpm", dec: 0, color: "#e5737a", icon: "heart_rate", tip: tt("Heart rate during the sleep."),
      stats: slLevels([Math.max(...v), [tt("Max"), `${num(Math.max(...v))} bpm`, "max"]], [avg, [tt("Avg"), `${num(avg)} bpm`, avg, tt("Average heart rate of the sleep (Garmin's)")]],
        [n.resting, [tt("Resting"), `${num(n.resting)} bpm`, n.resting, tt("Resting heart rate Garmin gives for the day (taken mostly from the night)")]], [Math.min(...v), [tt("Min"), `${num(Math.min(...v))} bpm`, "min"]]) });
  }
  if (resp.length) {
    const v = values(resp), avg = n.resp ?? wbAvg(v, (x) => x);
    add("resp", resp, { key: "night-resp", label: tt("Respiration"), unit: "brpm", dec: 0, color: SL_RANGES.resp.color, icon: "respiration_rate", tip: tt("Breathing rate through the night (Garmin Connect, signed in)."),
      stats: slLevels([Math.max(...v), [tt("Max"), tt("{0} brpm", num(Math.max(...v))), "max"]], [avg, [tt("Avg"), tt("{0} brpm", num(avg)), avg, tt("Average breathing rate of the night")]], [Math.min(...v), [tt("Min"), tt("{0} brpm", num(Math.min(...v))), "min"]]) });
  }
  if (spo2.length) {
    const v = values(spo2), avg = n.spo2 ?? wbAvg(v, (x) => x);
    // a point a minute; a minute without a reading is a gap
    const read = new Map(spo2.map(([t, x]) => [Math.round(t / 60), x])), minutes = [];
    for (let m = Math.round(spo2[0][0] / 60); m <= Math.round(spo2[spo2.length - 1][0] / 60); m++) minutes.push([m * 60, read.get(m) ?? null]);
    add("spo2", minutes, { key: "night-spo2", label: tt("Pulse Ox"), unit: "%", dec: 0, color: SL_RANGES.spo2.color, icon: "muscle_oxygen", yMax: 100, breaks: true,
      tip: tt("Blood oxygen (SpO2) every minute of the night (Garmin Connect, signed in); gaps: no reading."),
      stats: slLevels([Math.max(...v), [tt("Max"), `${num(Math.max(...v))} %`, "max"]], [avg, [tt("Avg"), `${num(avg)} %`, avg, tt("Average blood oxygen of the night (Garmin's)")]], [Math.min(...v), [tt("Min"), `${num(Math.min(...v))} %`, "min"]]) });
  }
  if (hrv.length) {
    const v = values(hrv), avg = n.hrv.night ?? wbAvg(v, (x) => x);
    const below = (x) => n.hrv.from != null && x < n.hrv.from;
    const low = v.map((x, i) => (below(x) ? [i, i] : null)).filter(Boolean);
    add("hrv", hrv, { key: "night-hrv", label: "HRV", unit: "ms", dec: 0, color: "#7aa7e8", icon: "hrv", bars: true, barSize: 0.85, yMin: 0,
      barColors: v.map((x) => muteDark(below(x) ? "#e5737a" : "#7aa7e8")),
      tip: tt("HRV every 5 minutes{0}.", n.hrv.from != null ? tt("; red: below your balanced range (under {0} ms)", num(n.hrv.from)) : ""),
      stats: [...slLevels([Math.max(...v), [tt("Max"), `${num(Math.max(...v))} ms`, "max"]], [avg, [tt("Avg"), `${num(avg)} ms`, avg, tt("Average HRV of the night")]]),
        ...(n.hrv.from != null ? [[tt("Below range"), `${num((low.length / v.length) * 100)} %`, { ranges: low }, tt("Share of the readings below your balanced range (under {0} ms), in red", num(n.hrv.from))]] : [])] });
  }
  if (stress.length) {
    const v = values(stress), avg = wbAvg(v, (x) => x);
    add("stress", stress, { key: "night-stress", label: tt("Stress"), unit: "", dec: 0, color: SL_STRESS_COLOR, yMin: 0, yMax: 100, ySplits: [0, 25, 50, 75, 100], iconHtml: DAY_CONTENT.stress[2](),
      zones: SL_STRESS_ZONES.map(([lo, hi, color], i) => ({ lo: i === 0 ? 0 : lo + 0.5, hi: i === 3 ? 101 : hi + 0.5, label: SL_STRESS_NAMES[i], color })), bands: true,
      tip: tt("Stress during the sleep (0–100, lower is calmer), Garmin Connect (signed in). The line takes the colour of Garmin's band: rest, low, medium, high."),
      stats: slLevels([Math.max(...v), [tt("Max"), num(Math.max(...v)), "max"]], [avg, [tt("Avg"), num(avg), avg, tt("Average stress of the night")]], [Math.min(...v), [tt("Min"), num(Math.min(...v)), "min"]]) });
  }
  if (battery.length) {
    const v = values(battery), { wake, gained } = n.battery;
    const before = wake != null && gained != null ? Math.max(0, wake - gained) : null;
    add("battery", battery, { key: "night-battery", label: tt("Body Battery"), unit: "", dec: 0, color: BB_COLOR, yMin: 0, iconHtml: DAY_CONTENT.body_battery[2](),
      tip: tt("Body Battery during the sleep."),
      stats: [...slLevels([Math.max(...v), [tt("Max"), num(Math.max(...v)), "max"]], [wake, [tt("At wake-up"), num(wake), wake]], [before, [tt("At bedtime"), num(before), before]]),
        ...(gained != null ? [[tt("Charged"), `+${num(gained)}`, { ranges: [[0, v.length - 1]] }, tt("What the sleep charged: the curve of the night")]] : [])] });
    // the battery card shows its values on the chart: as pointing at the chart's pill
    const el = root.querySelector("[data-night-battery]");
    const names = { wake: tt("At wake-up"), before: tt("At bedtime"), gain: tt("Charged") };
    root.querySelectorAll(".night-tile.battery [data-bb]").forEach((part) => {
      const send = (type) => [...el.querySelectorAll(".chart-stat")].find((s) => s.querySelector(".chart-stat-label")?.textContent === names[part.dataset.bb])?.dispatchEvent(new MouseEvent(type));
      const light = (on) => part.closest(".night-tile").dataset.on = on ? part.dataset.bb : "";
      part.addEventListener("mouseenter", () => { light(true); send("mouseenter"); });
      part.addEventListener("mouseleave", () => { light(false); send("mouseleave"); });
    });
  }
  // one side column for all: the plots end at the same x
  const charts = groups.map((o) => o.el);
  const side = Math.max(0, ...charts.map((r) => parseFloat(r.style.getPropertyValue("--side-w")) || 0));
  if (side) charts.forEach((r) => r.style.setProperty("--side-w", `${side}px`));
  groups.forEach(({ g }) => g.realign());
  // once more when the plots have their new widths: the y axes settle on one width
  setTimeout(() => { if (root.isConnected) groups.forEach(({ g }) => g.realign()); }, 150);
}
