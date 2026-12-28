// Wellbeing › Stress & recovery (docs/SPEC.md › Wellbeing, docs/CHARTS.md): HRV against its
// baseline, resting heart rate, the Body Battery range, the day by hour (Body Battery or heart
// rate, with the sleep and the activities on it) and the time in rest and in the stress levels.
// The frame is Sleep overview's (sleep.js): one geometry, so every plot shares both edges, the
// pills sit in one side column, a column or row pointed at marks the same days on all charts.
// Columns: a day up to 60 days, then weeks up to 52 of them (a year), then months; values are
// averages of the days in them. Data: /api/wellbeing/recovery (recovery.py).

const RC_DAYS = 60; // up to this many days: a column a day
const RC_YEAR_DAYS = 371; // up to this many days (52 weeks and a few days): weeks, then months
const RC_PAD = 8, RC_AXIS = 64; // plot right margin; with the right axis of an additional series
const RC_HRV = { ok: "#7aa7e8", off: "#f0a43a", low: "#e5737a" };
const RC_BAND = "#7aa7e8"; // the baseline band and its badge
const RC_HRV_WORD = { ok: tt("balanced"), off: tt("unbalanced"), low: tt("low") };
const RC_HEART = "#e5737a";
// the four levels of stress in Garmin's bands (the same colours as the stress gauge of a night)
const RC_STRESS = [["rest", tt("Rest"), SL_STRESS_ZONES[0][2]], ["low", tt("Low"), SL_STRESS_ZONES[1][2]],
  ["medium", tt("Medium"), SL_STRESS_ZONES[2][2]], ["high", tt("High"), SL_STRESS_ZONES[3][2]]]; // bottom to top
const RC_KEYS = ["ready", "recovery_h", "hrv", "hrv_week", "hrv_low", "hrv_from", "hrv_to", "resting_hr", "bb_low", "bb_high", "bb_charged",
  "bb_drained", "stress", "stress_max", "rest_s", "low_s", "medium_s", "high_s"];
// the layers of the day by hour: stress (the optional Garmin sign-in) comes first when there is any
const RC_LAYERS = [["st", tt("Stress")], ["bb", tt("Body Battery")], ["hr", tt("Heart rate")]];
const rcLayers = (data) => RC_LAYERS.filter(([k]) => Object.values(data.hours).some((h) => h[k]));
const RC_READY = [ // Garmin's levels of training readiness: from, name, colour
  [95, tt("Prime"), "#4ca8a0"], [75, tt("High"), "#7cc08a"], [50, tt("Moderate"), "#f2cf6b"], [25, tt("Low"), "#f0a43a"], [0, tt("Poor"), "#e5575f"],
];
const rcReady = (v) => RC_READY.find(([from]) => v >= from) || RC_READY[RC_READY.length - 1];

// where an HRV value stands against Garmin's baseline: ok (balanced), off, low
const rcState = (v, low, from, to) => (v == null ? null : low != null && v < low ? "low" : (from != null && v < from) || (to != null && v > to) ? "off" : "ok");
const rcStatusOf = (r) => ({ BALANCED: "ok", UNBALANCED: "off", LOW: "low", POOR: "low" })[r.hrv_status] || rcState(r.hrv, r.hrv_low, r.hrv_from, r.hrv_to);
const rcHour = (h) => `${h}:00`;
const rcClock = (s) => slTick(s);

// ---- columns ----------------------------------------------------------------------------

// `slow`: the periods grow this many times later (the HRV dots)
function rcBuckets(from, to, slow = 1) {
  const n = slDayIdx(to, from) + 1;
  if (n <= RC_DAYS * slow) return slBuckets(from, to, n);
  return slBuckets(from, to, n <= RC_YEAR_DAYS * slow ? n - 1 : 0); // weeks, else months
}

// The columns with their days' averages: { from, to, days, label, rows (days with data), nights,
// hrv … stress, rest_s …, state (HRV against the baseline), load (training load a day) }.
// `slow` / `within`: columns that group later than the page's, cut to the page's days.
function rcColumns(data, slow = 1, within = null) {
  const { step, title, list } = rcBuckets(data.from, data.to, slow);
  const loads = data.fitness?.length ? data.loads : null;
  const cols = list.map((b0) => {
    const b = within ? { ...b0, from: b0.from < within.from ? within.from : b0.from, to: b0.to > within.to ? within.to : b0.to } : b0;
    const rows = data.days.filter((d) => d.day >= b.from && d.day <= b.to);
    const col = {
      ...b, rows, days: slDayIdx(b.to, b.from) + 1, nights: data.nights.filter((n) => n.day >= b.from && n.day <= b.to),
      label: step === 1 ? wbDayLabel(b.from) : step === 30 ? `${MONTHS[+b.from.slice(5, 7) - 1]} ${b.from.slice(0, 4)}`
        : tt("Week {0} {1} · {2} – {3}", wbWeekNo(b.from), b.from.slice(0, 4), slShort(b.from), slShort(b.to)),
      ...Object.fromEntries(RC_KEYS.map((k) => [k, wbAvg(rows, (r) => r[k])])),
    };
    col.state = step === 1 && rows[0] ? rcStatusOf(rows[0]) : rcState(col.hrv, col.hrv_low, col.hrv_from, col.hrv_to);
    col.load = null;
    if (loads) {
      let sum = 0, n = 0;
      for (let t = wbMs(b.from > data.from ? b.from : data.from); t <= wbMs(b.to < data.to ? b.to : data.to); t += DAY) { sum += loads[isoDay(new Date(t))] || 0; n++; }
      col.load = n ? sum / n : null;
    }
    return col;
  });
  return { step, title, cols, from: cols[0].from, to: cols[cols.length - 1].to };
}

// ---- helpers shared by the charts ------------------------------------------------------

const rcTip = (c, lines) => [c.label, ...(c.days > 1 && c.rows.length ? [tt("{0}, on average", ttn(c.rows.length, "{0} day", "{0} days", num(c.rows.length)))] : []), ...lines.filter(Boolean)].join("\n");
const rcMid = (ctx, c) => ctx.geo.x(c.from) + ((c.days - 1) * ctx.geo.dayW) / 2;
const rcDay = (r) => ({ from: r.day, to: r.day });
// a dot's radius: by the width of a column, 2,5 px at least
const rcDotR = (ctx, max) => Math.max(2.5, Math.min(max, (ctx.geo.pw / ctx.page.cols.length) * 0.3));

// A y scale over the values: { Y, ticks, bottom, top }; `zero`: from 0.
function rcScale(values, T, ph, { zero = false, steps = 5 } = {}) {
  let lo = zero ? 0 : Math.min(...values), hi = Math.max(...values);
  if (hi - lo < 1) { hi += 1; lo = zero ? lo : lo - 1; }
  const pad = zero ? hi * 0.04 : (hi - lo) * 0.14;
  const step = niceStep((hi - lo + (zero ? pad : 2 * pad)) / steps);
  const bottom = zero ? 0 : Math.floor((lo - pad) / step) * step, top = Math.ceil((hi + pad) / step) * step;
  const ticks = [];
  for (let v = bottom; v <= top + 1e-9; v += step) ticks.push(v);
  return { Y: (v) => T + ph - ((v - bottom) / (top - bottom)) * ph, ticks, bottom, top };
}
const rcGrid = (ctx, s, fmt = (v) => num(v)) => s.ticks.map((v) => `<line class="wb-row-line" x1="${SL_L}" x2="${SL_L + ctx.geo.pw}" y1="${s.Y(v)}" y2="${s.Y(v)}"/><text class="wb-tick" x="${SL_L - 5}" y="${s.Y(v)}" text-anchor="end" dominant-baseline="central">${fmt(v)}</text>`).join("");

// A column: its days (for the marking), a hit area over the whole height with its summary.
function rcCol(ctx, c, top, height, tip, body) {
  const x = ctx.geo.x(c.from) - ctx.geo.dayW / 2, w = c.days * ctx.geo.dayW;
  return `<g class="sl-col${c.nights.length ? "" : " rc-none"}" data-from="${c.from}" data-to="${c.to}"><rect class="sl-hit" x="${x.toFixed(1)}" y="${top}" width="${w.toFixed(1)}" height="${height}"${tip ? ` data-tip="${esc(tip)}"` : ""}/>${body(x + w / 2, w, x)}</g>`;
}

// The training load as faint columns on their own scale, its axis on the right: the markup of
// the columns (drawn first, under the data) and of the axis.
function rcLoad(ctx, T, ph) {
  const vals = ctx.page.cols.map((c) => c.load || 0), want = Math.max(...vals, 1) * 1.6;
  const step = niceStep(want / 4), top = Math.ceil(want / step) * step, Y = (v) => T + ph - (v / top) * ph;
  const bars = ctx.page.cols.map((c) => {
    if (!c.load) return "";
    const x = ctx.geo.x(c.from) - ctx.geo.dayW / 2, w = c.days * ctx.geo.dayW, bw = Math.max(2, Math.min(40, w * 0.7));
    return `<rect class="rc-load" x="${(x + (w - bw) / 2).toFixed(1)}" y="${Y(c.load).toFixed(1)}" width="${bw.toFixed(1)}" height="${(T + ph - Y(c.load)).toFixed(1)}"/>`;
  }).join("");
  let axis = `<text class="wb-xtitle" style="fill:${WB_LOAD}" transform="translate(${ctx.geo.width - 8} ${T + ph / 2}) rotate(90)" text-anchor="middle">${tt("Training load a day")}</text>`;
  for (let v = 0; v <= top + 1e-9; v += step) axis += `<text class="wb-tick" style="fill:${WB_LOAD}" x="${SL_L + ctx.geo.pw + 5}" y="${Y(v)}" dominant-baseline="central">${num(v)}</text>`;
  return { bars, axis };
}

// The frame of a chart: the plot's frame, the average line, the x axis, in the svg.
function rcSvg(ctx, H, T, ph, ylabel, body) {
  body.push(`<rect class="wb-frame" x="${SL_L}" y="${T}" width="${ctx.geo.pw}" height="${ph}"/><line class="sl-avg-line" x1="${SL_L}" x2="${SL_L + ctx.geo.pw}" style="display:none"/>`, slXAxis(ctx, T + ph));
  return slSvg(ctx, H, ylabel, body.join(""));
}

// The pills at the right of a chart: [{ key, label, value, color, tip, n (the level: pills with
// one stand in the order of the y axis, highest first), on(svg), dash }]. Pointing shows, a click
// keeps it.
function rcPills(card, pills, ctx) {
  const levels = pills.filter((p) => p.n != null).sort((a, b) => b.n - a.n), rest = pills.filter((p) => p.n == null);
  const list = [...levels, ...rest];
  const side = card.querySelector(".chart-stats");
  side.innerHTML = list.map((p) => `<div class="chart-stat" data-sl-stat="${p.key}" data-tip="${esc(p.tip)}"><span class="chart-stat-label">${p.label}</span><span class="chart-ribbon${p.dash ? " sl-dash" : ""}${p.tint ? " rc-tint" : ""}${p.ink ? " rc-ink" : ""}" style="--c:${p.color}">${p.value}</span></div>`).join("");
  for (const p of list) {
    if (!p.on) continue;
    const el = side.querySelector(`[data-sl-stat="${p.key}"]`);
    const show = () => { ctx.clear(); p.on(card.querySelector(".sl-svg")); };
    el.onmouseenter = show;
    el.onmouseleave = () => ctx.rest();
    el.onclick = () => ctx.pin({ el, on: show });
  }
}

const rcTitle = (card, icon, title, tip) => slTitle(card, icon, title, tip);
const rcBy = (ctx) => (ctx.page.title ? `, ${ctx.page.title}` : "");
const rcExtraBadge = (key, extra) => `<div class="badges">${badgeHtml(`rc-${key}-extra`, tt("Additional series"), WB_EXTRA.find(([k]) => k === (extra ? "load" : ""))[1],
  { panel: `<div class="opt-panel">${pickList(`rc-${key}-extra`, WB_EXTRA, extra ? "load" : "")}</div>`, right: true })}</div>`;
const rcHigh = (rows, key) => rows.reduce((b, r) => (r[key] != null && (!b || r[key] > b[key]) ? r : b), null);
const rcLow = (rows, key) => rows.reduce((b, r) => (r[key] != null && (!b || r[key] < b[key]) ? r : b), null);

// Days with long flights, as marks beside those of Health (heBriefMarks): the flights of one day
// together, from RC_FLIGHT_KM on, with a link to the day in Travels.
const RC_FLIGHT_KM = 3000;
function rcFlightMarks(data) {
  return Object.entries(data.hrv_facts?.flights || {}).filter(([day, dist]) => dist >= RC_FLIGHT_KM && day >= data.from && day <= data.to).map(([day, dist]) => ({
    day, href: trDayHref(day), type: "flight", title: `${num(dist)} km`, tip: tt("Flights: {0} km\n{1}", num(dist), day),
    icon: `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="${PLANE}" fill="${muteDark(trColor("flight"))}"/></svg>`,
  }));
}

// Illnesses and procedures of Health and long flights under the x axis of a chart: an icon with a
// link at the day (those within ~20 px share one, with a count; a click lists them). `y`: the top
// of the strip.
const RC_MARK_NAME = { illness: tt("Illness"), procedure: tt("Procedure"), flight: tt("Flights") };
function rcHealthStrip(ctx, marks, y) {
  const groups = [];
  for (const m of marks) {
    const px = ctx.geo.x(m.day), g = groups[groups.length - 1];
    if (g && px - g.px < 20) g.items.push(m); else groups.push({ px, items: [m] });
  }
  ctx.strip = groups;
  return groups.map(({ px, items }, i) => `<a href="${items[0].href}" class="rc-health" data-i="${i}" data-tip="${esc(items.map((m) => m.tip).join("\n\n"))}"><g transform="translate(${(px - 8).toFixed(1)} ${y})">${items[0].icon}</g>${items.length > 1 ? `<text class="rc-health-n" x="${(px + 7).toFixed(1)}" y="${y + 4}">${items.length}</text>` : ""}</a>`).join("");
}

// ---- HRV --------------------------------------------------------------------------------
// A dot per night in the colour of its state against Garmin's baseline (the band), the line:
// Garmin's 7-day average.

function rcHrvChart(card, ctx) {
  // the dots group into weeks and months 3 times later (4×) than the other charts (the title and the
  // rest of the page follow the page's own grouping)
  const { geo, data } = ctx, T = 8, B = 34, health = ctx.health || [];
  const Hb = health.length ? 22 : 0, H = ctx.heights.hrv + Hb, ph = ctx.heights.hrv - T - B; // room for the strip only when there is something in it
  const page = rcColumns(data, 4, ctx.page), cols = page.cols;
  ctx = { ...ctx, page };
  const by = rcBy(ctx); // the title follows the dots' own grouping
  const values = cols.flatMap((c) => [c.hrv, c.hrv_week, c.hrv_from, c.hrv_to]).filter((v) => v != null);
  const s = rcScale(values, T, ph), body = [rcGrid(ctx, s)];
  const load = ctx.extra.hrv ? rcLoad(ctx, T, ph) : null;
  if (load) body.push(load.bars, load.axis);
  const r = rcDotR(ctx, 5.5);
  for (const c of cols) {
    const band = c.hrv_from != null && c.hrv_to != null ? `<rect class="rc-band" data-part="band" x="${(geo.x(c.from) - geo.dayW / 2).toFixed(1)}" y="${s.Y(c.hrv_to).toFixed(1)}" width="${(c.days * geo.dayW + 0.5).toFixed(1)}" height="${(s.Y(c.hrv_from) - s.Y(c.hrv_to)).toFixed(1)}"/>` : "";
    body.push(band);
  }
  const tip = (c) => rcTip(c, [c.hrv != null && `${tt("Night {0} ms", num(c.hrv))}${c.state ? ` · ${RC_HRV_WORD[c.state]}` : ""}`, c.hrv_week != null && tt("7-day average {0} ms", num(c.hrv_week)),
    c.hrv_from != null && c.hrv_to != null && tt("Balanced {0}–{1} ms", num(c.hrv_from), num(c.hrv_to)), ctx.extra.hrv && c.load != null && tt("Training load {0} a day", num(c.load))]);
  for (const c of cols) {
    body.push(rcCol(ctx, c, T, ph, c.rows.length || c.load ? tip(c) : "", (mid) => (c.hrv == null ? ""
      : `<circle cx="${mid.toFixed(1)}" cy="${s.Y(c.hrv).toFixed(1)}" r="${r.toFixed(1)}" fill="${muteDark(RC_HRV[c.state || "ok"])}" data-tip="${esc(tip(c))}"/>`)));
  }
  const line = cols.filter((c) => c.hrv_week != null).map((c) => `${rcMid(ctx, c).toFixed(1)},${s.Y(c.hrv_week).toFixed(1)}`);
  if (line.length > 1) body.push(`<polyline class="rc-line" data-part="week" points="${line.join(" ")}"/>`);
  if (health.length) body.push(rcHealthStrip(ctx, health, T + ph + B + 2));
  card.querySelector(".sl-plot").innerHTML = rcSvg(ctx, H, T, ph, "HRV (ms)", body);
  card.querySelectorAll(".rc-health").forEach((a) => a.addEventListener("click", (e) => {
    const { items } = ctx.strip[+a.dataset.i];
    if (items.length < 2) return; // the link itself
    e.preventDefault();
    const days = [...new Set([items[0].day, items.at(-1).day])];
    rcPick(items.map((m) => ({ href: m.href, icon: m.icon, name: `${RC_MARK_NAME[m.type]}: ${m.title}`, sub: wbDayLabel(m.day), side: "" })), a, days.map(wbDayLabel).join(" – "));
  }));
  rcTitle(card, metricIcon("hrv", 18), `HRV${by}`,
    tt("Heart rate variability of the night (ms), a dot a night: blue in Garmin's balanced range, amber outside it, red when low. The line: Garmin's 7-day average; the band: your balanced range (baseline). Higher is better recovered. Weeks and months: the average of their nights."));
  const rows = data.days.filter((d) => d.hrv != null), hi = rcHigh(rows, "hrv"), lo = rcLow(rows, "hrv"), avg = wbAvg(rows, (d) => d.hrv);
  const last = rows.findLast((d) => d.hrv_week != null), based = rows.findLast((d) => d.hrv_from != null && d.hrv_to != null);
  const off = rows.filter((d) => rcStatusOf(d) !== "ok" && rcStatusOf(d) != null);
  rcPills(card, [
    { key: "max", n: hi.hrv, label: tt("Highest"), value: `${num(hi.hrv)} ms`, color: RC_HRV.ok, tip: tt("Highest night: {0} ms, {1}", num(hi.hrv), wbDayLabel(hi.day)), on: () => ctx.mark([rcDay(hi)]) },
    ...(last ? [{ key: "week", n: last.hrv_week, label: tt("7-day avg"), value: `${num(last.hrv_week)} ms`, color: RC_HRV.ok, tip: tt("Garmin's 7-day average at the last night ({0}). Point at it to see the line.", wbDayLabel(last.day)), on: (svg) => slOnlyPart(svg, "week") }] : []),
    { key: "avg", n: avg, label: tt("Avg"), value: `${num(avg)} ms`, color: RC_HRV.ok, tip: tt("Average night of {0} nights", num(rows.length)), on: (svg) => slLine(svg, s.Y(avg)) },
    { key: "min", n: lo.hrv, label: tt("Lowest"), value: `${num(lo.hrv)} ms`, color: RC_HRV.low, tip: tt("Lowest night: {0} ms, {1}", num(lo.hrv), wbDayLabel(lo.day)), on: () => ctx.mark([rcDay(lo)]) },
    { key: "off", label: tt("Out of balance"), value: tt("{0} of {1}", num(off.length), num(rows.length)), color: RC_HRV.off, tip: tt("Nights outside Garmin's balanced range (unbalanced or low). Point at it to mark them."), on: () => ctx.mark(off.map(rcDay)) },
    ...(based ? [{ key: "band", label: tt("Baseline"), value: `${num(based.hrv_from)}–${num(based.hrv_to)}`, color: RC_BAND, tint: true, tip: tt("Garmin's balanced range at the last night with one ({0}), the band.", wbDayLabel(based.day)), on: (svg) => slOnlyPart(svg, "band") }] : []),
  ], ctx);
}

// ---- resting heart rate -----------------------------------------------------------------

function rcRestingChart(card, ctx) {
  const { page, geo, data } = ctx, H = ctx.heights.rhr, T = 8, B = 34, ph = H - T - B, cols = page.cols;
  const xs = cols.map((c) => wbMs(c.from) / 1000 + ((c.days - 1) * 86400) / 2), values = cols.map((c) => c.resting_hr);
  const trend = values.filter((v) => v != null).length > 2 ? wbTrend(xs, values).values : null;
  const s = rcScale([...values, ...(trend || [])].filter((v) => v != null), T, ph), body = [rcGrid(ctx, s)];
  const load = ctx.extra.rhr ? rcLoad(ctx, T, ph) : null;
  if (load) body.push(load.bars, load.axis);
  const color = muteDark(RC_HEART), r = rcDotR(ctx, 5);
  const tip = (c) => rcTip(c, [c.resting_hr != null && tt("Resting heart rate {0} bpm", num(c.resting_hr)), ctx.extra.rhr && c.load != null && tt("Training load {0} a day", num(c.load))]);
  for (const c of cols) {
    body.push(rcCol(ctx, c, T, ph, c.rows.length || c.load ? tip(c) : "", (mid) => (c.resting_hr == null ? ""
      : `<circle cx="${mid.toFixed(1)}" cy="${s.Y(c.resting_hr).toFixed(1)}" r="${r.toFixed(1)}" fill="${color}" data-tip="${esc(tip(c))}"/>`)));
  }
  if (trend) body.push(`<polyline class="rc-line" data-part="trend" style="stroke:${color}" points="${cols.map((c, i) => (trend[i] == null ? null : `${rcMid(ctx, c).toFixed(1)},${s.Y(trend[i]).toFixed(1)}`)).filter(Boolean).join(" ")}"/>`);
  card.querySelector(".sl-plot").innerHTML = rcSvg(ctx, H, T, ph, tt("Resting heart rate (bpm)"), body);
  rcTitle(card, metricIcon("heart_rate", 18), tt("Resting heart rate{0}", rcBy(ctx)),
    tt("Garmin's resting heart rate of the day (bpm), a dot a day; the line: its trend, strongly smoothed. A rise over several days often means tiredness, illness or stress. Weeks and months: the average."));
  const rows = data.days.filter((d) => d.resting_hr != null), hi = rcHigh(rows, "resting_hr"), lo = rcLow(rows, "resting_hr"), avg = wbAvg(rows, (d) => d.resting_hr);
  const change = trend ? Math.round((trend.findLast((v) => v != null) - trend.find((v) => v != null)) * 10) / 10 : null;
  rcPills(card, [
    { key: "max", n: hi.resting_hr, label: tt("Highest"), value: `${num(hi.resting_hr)} bpm`, color, tip: tt("Highest: {0} bpm, {1}", num(hi.resting_hr), wbDayLabel(hi.day)), on: () => ctx.mark([rcDay(hi)]) },
    { key: "avg", n: avg, label: tt("Avg"), value: `${num(avg, 1)} bpm`, color, tip: tt("Average resting heart rate of {0} days", num(rows.length)), on: (svg) => slLine(svg, s.Y(avg)) },
    { key: "min", n: lo.resting_hr, label: tt("Lowest"), value: `${num(lo.resting_hr)} bpm`, color, tip: tt("Lowest: {0} bpm, {1}", num(lo.resting_hr), wbDayLabel(lo.day)), on: () => ctx.mark([rcDay(lo)]) },
    ...(change != null ? [{ key: "trend", label: tt("Trend"), value: `${change > 0 ? "+" : ""}${num(change, 1)} bpm`, color, tip: tt("How far the trend line moved over the period. Point at it to see the line."), on: (svg) => slOnlyPart(svg, "trend") }] : []),
  ], ctx);
}

// ---- Body Battery -----------------------------------------------------------------------
// A line per day from its highest level (a filled dot, mostly the level at wake-up) down to its
// lowest (a ring); it fades as it falls, so it reads as what the day drained. Never averaged:
// a line per day however long the period, as the bedtime lines of Sleep overview (thinner and
// without the dots when they are close).

function rcBatteryChart(card, ctx) {
  const { page, geo, data } = ctx, H = ctx.heights.bb, T = 8, B = 34, ph = H - T - B;
  const s = { Y: (v) => T + ph - (v / 100) * ph, ticks: [0, 25, 50, 75, 100] }, body = [rcGrid(ctx, s)], color = muteDark(BB_COLOR);
  const lw = Math.max(1.5, Math.min(6, geo.dayW * 0.28)), r = geo.dayW >= 9 ? Math.min(5, lw * 0.9) : 0;
  const nightsOf = new Map(data.nights.map((x) => [x.day, [x]]));
  const daily = data.days.filter((d) => d.day >= page.from && d.day <= page.to).map((d) => ({ ...d, from: d.day, to: d.day, days: 1, rows: [d], nights: nightsOf.get(d.day) || [], label: wbDayLabel(d.day) }));
  body.push(`<linearGradient id="rc-bb" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}"/><stop offset="1" stop-color="${color}" stop-opacity=".22"/></linearGradient>`);
  const tip = (c) => rcTip(c, [c.bb_high != null && c.bb_low != null && tt("Highest {0} · lowest {1}", num(c.bb_high), num(c.bb_low)),
    c.bb_charged != null && tt("Charged +{0} · drained −{1}", num(c.bb_charged), num(c.bb_drained))]);
  for (const c of daily) {
    body.push(rcCol(ctx, c, T, ph, tip(c), (mid) => {
      if (c.bb_high == null || c.bb_low == null) return "";
      const top = s.Y(c.bb_high), bottom = s.Y(c.bb_low), x = mid.toFixed(1), t = `data-tip="${esc(tip(c))}"`;
      return `<rect x="${(mid - lw / 2).toFixed(2)}" y="${top.toFixed(1)}" width="${lw.toFixed(2)}" height="${Math.max(2, bottom - top).toFixed(1)}" rx="${(lw / 2).toFixed(1)}" fill="url(#rc-bb)" ${t}/>`
        + (r ? `<circle cx="${x}" cy="${top.toFixed(1)}" r="${r.toFixed(1)}" fill="${color}" ${t}/><circle cx="${x}" cy="${bottom.toFixed(1)}" r="${(r * 0.8).toFixed(1)}" fill="var(--surface)" stroke="${color}" stroke-width="1.6" ${t}/>` : "");
    }));
  }
  card.querySelector(".sl-plot").innerHTML = rcSvg(ctx, H, T, ph, tt("Body Battery"), body);
  rcTitle(card, DAY_CONTENT.body_battery[2](), tt("Body Battery"),
    tt("Garmin's energy reserve (0–100). Each line runs from the highest level of the day (the filled dot, mostly the level you woke up with) down to the lowest (the ring): the longer it is, the more the day drained. What it charged and drained is in the tooltip. Every day is drawn, also when the charts above average them."));
  const rows = data.days.filter((d) => d.bb_high != null && d.bb_low != null), hi = rcHigh(rows, "bb_high"), lo = rcLow(rows, "bb_low");
  const avgHigh = wbAvg(rows, (d) => d.bb_high), avgLow = wbAvg(rows, (d) => d.bb_low);
  const charged = wbAvg(data.days, (d) => d.bb_charged), drained = wbAvg(data.days, (d) => d.bb_drained);
  rcPills(card, [
    { key: "max", n: hi.bb_high, label: tt("Max"), value: num(hi.bb_high), color: BB_COLOR, tip: tt("Highest level: {0}, {1}", num(hi.bb_high), wbDayLabel(hi.day)), on: () => ctx.mark([rcDay(hi)]) },
    { key: "avgh", n: avgHigh, label: tt("Avg high"), value: num(avgHigh), color: BB_COLOR, tip: tt("Average of the daily highest level"), on: (svg) => slLine(svg, s.Y(avgHigh)) },
    { key: "avgl", n: avgLow, label: tt("Avg low"), value: num(avgLow), color: BB_COLOR, tip: tt("Average of the daily lowest level"), on: (svg) => slLine(svg, s.Y(avgLow)) },
    { key: "min", n: lo.bb_low, label: tt("Min"), value: num(lo.bb_low), color: BB_COLOR, tip: tt("Lowest level: {0}, {1}", num(lo.bb_low), wbDayLabel(lo.day)), on: () => ctx.mark([rcDay(lo)]) },
    ...(charged != null ? [{ key: "charged", label: tt("Charged avg"), value: `+${num(charged)}`, color: BB_COLOR, tip: tt("Points the battery charged on an average day (Garmin's value)") }] : []),
    ...(drained != null ? [{ key: "drained", label: tt("Drained avg"), value: `−${num(drained)}`, color: BB_COLOR, tip: tt("Points the battery drained on an average day (Garmin's value)") }] : []),
  ], ctx);
}

// ---- stress -----------------------------------------------------------------------------
// The time of a day in rest and in low, medium and high stress (Garmin's bands), stacked; the
// part of the day the watch could not tell (activity, off wrist) is not drawn.

function rcStressChart(card, ctx) {
  const { page, geo, data } = ctx, H = ctx.heights.stress, T = 8, B = 34, ph = H - T - B, cols = page.cols;
  const total = (c) => RC_STRESS.reduce((t, [k]) => t + (c[`${k}_s`] || 0), 0);
  const max = Math.max(...cols.map(total), 3600);
  const step = max > 12 * 3600 ? 3 : max > 6 * 3600 ? 2 : 1, top = Math.ceil((max * 1.04) / 3600 / step) * step * 3600;
  const Y = (v) => T + ph - (v / top) * ph;
  const ticks = [];
  for (let v = 0; v <= top; v += step * 3600) ticks.push(v);
  // one weekday alone (a pill pointed at): the columns of the others are left out, the averages
  // of weeks and months count that weekday only
  const draw = (dow = null) => {
    const own = (c) => {
      if (dow == null) return c;
      const rows = c.rows.filter((r) => wbDow(r.day) === dow);
      return { ...c, rows, ...Object.fromEntries(["rest_s", "low_s", "medium_s", "high_s", "stress"].map((k) => [k, wbAvg(rows, (r) => r[k])])) };
    };
    const body = [rcGrid(ctx, { Y, ticks }, (v) => num(v / 3600))];
    for (const c0 of cols) {
      const c = own(c0), days = dow == null ? "" : tt("{0} only", weekdayEvery(dow));
      const tip = rcTip(c, [days, ...RC_STRESS.map(([k, label]) => c[`${k}_s`] != null && `${label} ${slDur(c[`${k}_s`])}`), c.stress != null && tt("Average level {0}", num(c.stress))]);
      body.push(rcCol(ctx, c0, T, ph, c.stress != null || total(c) ? tip : "", (mid, w) => {
        const bw = Math.max(2, Math.min(46, w * 0.74));
        let sum = 0;
        return RC_STRESS.map(([k, , color]) => {
          const v = c[`${k}_s`] || 0;
          if (!v) return "";
          const y = Y(sum + v), h = Y(sum) - y;
          sum += v;
          return `<rect data-part="${k}" x="${(mid - bw / 2).toFixed(2)}" y="${y.toFixed(1)}" width="${bw.toFixed(2)}" height="${Math.max(0.5, h - 0.6).toFixed(1)}" rx="1.5" fill="${muteDark(color)}" data-tip="${esc(tip)}"/>`;
        }).join("");
      }));
    }
    card.querySelector(".sl-plot").innerHTML = rcSvg(ctx, H, T, ph, tt("Time (h)"), body);
  };
  draw();
  ctx.resets.push(() => { if (card.dataset.dow) { delete card.dataset.dow; draw(); } });
  rcTitle(card, DAY_CONTENT.stress[2](), tt("Stress") + rcBy(ctx),
    tt("The time of a day in rest and in low, medium and high stress (Garmin's levels of the stress the watch measures all day: 0–25, 26–50, 51–75, 76–100). The time it could not tell (activity, off the wrist) is not drawn. Weeks and months: an average day."));
  const rows = data.days.filter((d) => d.stress != null), calm = rcLow(rows, "stress"), hard = rcHigh(rows, "stress"), avg = wbAvg(rows, (d) => d.stress);
  const zone = (v) => slStressZone(v)[2];
  const byDow = WB_WEEKDAYS.map((_, dow) => [dow, wbAvg(rows.filter((r) => wbDow(r.day) === dow), (r) => r.stress)]).filter(([, v]) => v != null).sort((a, b) => b[1] - a[1]);
  const weekday = (label, [dow, v], key) => ({ key, label, value: `${WB_WEEKDAYS[dow].slice(0, 3)} ${num(v)}`, color: zone(v),
    tip: tt("{0}: {1} have an average stress level of {2}. Point at it to see that weekday alone.", tt(label), weekdayEvery(dow), num(v)),
    on: () => { card.dataset.dow = dow; draw(dow); } });
  const levels = RC_STRESS.map(([k, label, color], i) => ({ key: k, n: i, secs: wbAvg(data.days, (d) => d[`${k}_s`]), label: tt("{0} avg", tt(label)), name: label, color, part: k })).filter((p) => p.secs != null); // n: the place in the stack, the top one first
  rcPills(card, [
    ...levels.map((p) => ({ ...p, value: slDur(p.secs), tip: tt("{0}: the time of an average day. Point at it to see it alone.", p.name), on: (svg) => slOnlyPart(svg, p.part) })),
    ...(avg != null ? [{ key: "avg", label: tt("Avg stress"), value: num(avg), color: zone(avg), tip: tt("Average stress level (0–100, lower is calmer) of {0} days", num(rows.length)) }] : []),
    ...(hard ? [{ key: "hard", label: tt("Most stressful day"), value: `${num(hard.stress)} · ${slShort(hard.day)}`, color: zone(hard.stress), tip: tt("Highest average stress level: {0}, {1}", num(hard.stress), wbDayLabel(hard.day)), on: () => ctx.mark([rcDay(hard)]) }] : []),
    ...(calm && calm !== hard ? [{ key: "calm", label: tt("Calmest day"), value: `${num(calm.stress)} · ${slShort(calm.day)}`, color: zone(calm.stress), tip: tt("Lowest average stress level: {0}, {1}", num(calm.stress), wbDayLabel(calm.day)), on: () => ctx.mark([rcDay(calm)]) }] : []),
    ...(byDow.length > 1 ? [weekday(tt("Stressful weekday"), byDow[0], "dow-hard"), weekday(tt("Calmest weekday"), byDow[byDow.length - 1], "dow-calm")] : []),
  ], ctx);
}

// ---- the day by hour --------------------------------------------------------------------
// A row per column (the newest on top), a cell per hour: the average Body Battery or heart rate
// of that hour. Sleep and activities are drawn on the rows as frames and are clickable: a cell
// under a frame opens the night or the activity (several: a list to choose from).

function rcPick(items, anchor, head) {
  document.querySelector(".mark-pop")?.close();
  const pop = document.createElement("div");
  pop.className = "mark-pop";
  pop.innerHTML = `<div class="mark-pop-head"><b>${esc(head)}</b></div>${items.map((i) => `<a class="mark-pop-row" href="${i.href}">${i.icon}<span class="mark-pop-name">${esc(i.name)}<small>${esc(i.sub)}</small></span><span class="mark-pop-load">${i.side}</span></a>`).join("")}`;
  document.body.append(pop);
  const r = anchor.getBoundingClientRect();
  pop.style.left = `${Math.max(8, Math.min(innerWidth - pop.offsetWidth - 8, r.left + r.width / 2 - pop.offsetWidth / 2))}px`;
  pop.style.top = `${Math.max(8, Math.min(innerHeight - pop.offsetHeight - 8, r.bottom + 4))}px`;
  const close = () => { pop.remove(); document.removeEventListener("pointerdown", outside, true); document.removeEventListener("keydown", esc_); window.removeEventListener("hashchange", close); window.removeEventListener("scroll", scroll, true); };
  const outside = (e) => { if (!pop.contains(e.target)) close(); };
  const esc_ = (e) => { if (e.key === "Escape") close(); };
  const scroll = (e) => { if (!pop.contains(e.target)) close(); };
  pop.close = close;
  document.addEventListener("pointerdown", outside, true);
  document.addEventListener("keydown", esc_);
  window.addEventListener("hashchange", close);
  window.addEventListener("scroll", scroll, true);
}

function rcHeatmapChart(card, ctx) {
  const { data, page, geo, layer } = ctx;
  const word = RC_LAYERS.find(([k]) => k === layer)[1], unit = layer === "hr" ? " bpm" : "";
  const color = { st: cssVar("--m-stress") || "#ea7a0c", bb: BB_COLOR, hr: RC_HEART }[layer];
  const cols = [...page.cols].reverse(), n = cols.length, T = 4, B = 34, AVG = 24; // AVG: the strip of the average day under the rows
  const stored = TAB.rcHm?.rows === n && TAB.rcHm?.layer === layer ? TAB.rcHm.h : null;
  const min = T + B + AVG + n * 6, max = T + B + AVG + n * 44;
  const H = Math.max(min, Math.min(max, stored ?? T + B + AVG + n * (page.step === 30 ? 28 : 22)));
  ctx.hm = { rows: n, h: H, min, max };
  const rowH = (H - T - B - AVG) / n, cw = geo.pw / 24;
  // the average of each hour of each row
  const cell = cols.map((c) => {
    const sums = Array(24).fill(0), counts = Array(24).fill(0);
    for (let t = wbMs(c.from); t <= wbMs(c.to); t += DAY) {
      (data.hours[isoDay(new Date(t))]?.[layer] || []).forEach((v, h) => { if (v != null) { sums[h] += v; counts[h]++; } });
    }
    return sums.map((s, h) => (counts[h] ? s / counts[h] : null));
  });
  // what happened on the rows: the sleep (the night after the day too) and the activities
  const nightOf = new Map(data.nights.map((x) => [x.day, x]));
  const events = cols.map((c) => {
    const out = [];
    if (page.step === 1) {
      const a = nightOf.get(c.from), b = nightOf.get(slAdd(c.from, 1));
      if (a) out.push({ kind: "sleep", a: Math.max(0, a.start), b: Math.min(86400, a.end), night: a });
      if (b && b.start < 0) out.push({ kind: "sleep", a: 86400 + b.start, b: 86400, night: b });
      data.activities.filter((x) => x.day === c.from).forEach((x) => out.push({ kind: "act", a: x.start, b: Math.max(x.end, x.start + 600), act: x }));
    } else if (c.nights.length) {
      const s = wbAvg(c.nights, (x) => x.start), e = wbAvg(c.nights, (x) => x.end);
      if (s < 0) out.push({ kind: "sleep", a: 0, b: e, nights: c.nights }, { kind: "sleep", a: 86400 + s, b: 86400, nights: c.nights });
      else out.push({ kind: "sleep", a: s, b: e, nights: c.nights });
    }
    return out;
  });
  const sleeping = (r, h) => events[r].some((e) => e.kind === "sleep" && e.a < h * 3600 + 1800 && e.b > h * 3600 + 1800);
  const startsIn = (c, h) => (page.step === 1 ? [] : data.activities.filter((x) => x.day >= c.from && x.day <= c.to && Math.floor(x.start / 3600) === h));
  // the items a cell opens: nights and activities of that hour
  const items = (r, h) => {
    const lo = h * 3600, hi = lo + 3600, out = [];
    for (const e of events[r]) {
      if (e.kind === "sleep" && e.a < hi && e.b > lo) {
        for (const x of e.night ? [e.night] : e.nights) out.push({ href: slHref(x.day), icon: slMoon(16), name: tt("Sleep · {0}", wbDayLabel(x.day)), sub: `${slDur(x.sleep)} · ${slClock(x.start)} – ${slClock(x.end)}`, side: x.score != null ? num(x.score) : "–", note: `${tt("Sleep {0} – {1}", rcClock(x.start), rcClock(x.end))}${x.score != null ? ` · ${tt("score {0}", num(x.score))}` : ""}`, key: `s${x.day}` });
      } else if (e.kind === "act" && e.a < hi && e.b > lo) out.push(rcActItem(e.act));
    }
    startsIn(cols[r], h).forEach((x) => out.push(rcActItem(x)));
    return [...new Map(out.map((i) => [i.key, i])).values()];
  };
  // colour of a value: Body Battery on 0–100, the others between the 3rd and the 97th percentile
  const all = cell.flat().filter((v) => v != null).sort((a, b) => a - b);
  const lo = layer === "bb" ? 0 : all[Math.floor(all.length * 0.03)] ?? 0, hi = layer === "bb" ? 100 : all[Math.ceil(all.length * 0.97) - 1] ?? 1;
  const shade = (v) => (0.1 + 0.9 * Math.max(0, Math.min(1, (v - lo) / Math.max(1, hi - lo)))).toFixed(2);
  const body = [], label = (c) => (page.step === 1 ? slShort(c.from) : page.step === 7 ? `${WEEK_W}${wbWeekNo(c.from)}` : `${WB_MONTHS[+c.from.slice(5, 7) - 1]} ${c.from.slice(2, 4)}`);
  const every = Math.max(1, Math.ceil(11 / rowH));
  cols.forEach((c, r) => {
    const y = T + r * rowH, rect = [];
    for (let h = 0; h < 24; h++) {
      const v = cell[r][h], its = items(r, h);
      if (v == null && !its.length) continue;
      const notes = its.map((i) => i.note), lines = [`${c.label}, ${rcHour(h)} – ${rcHour(h + 1)}`, v != null && ttn(page.step, "{0} {1}{2}", "{0} {1}{2} on average", tt(word), num(v), tt(unit)), ...notes, its.length && ttn(its.length, "Click to open", "Click to choose")];
      rect.push(`<rect class="rc-cell${its.length ? " go" : ""}" data-r="${r}" data-h="${h}" x="${(SL_L + h * cw).toFixed(1)}" y="${y.toFixed(1)}" width="${(cw - 0.6).toFixed(1)}" height="${Math.max(1, rowH - 0.6).toFixed(1)}" rx="1.5" fill="${v == null ? "transparent" : muteDark(color)}" fill-opacity="${v == null ? 1 : shade(v)}" data-tip="${esc(lines.filter(Boolean).join("\n"))}"/>`);
    }
    // the sleep and the activities sit on the bottom edge of the row
    const lane = Math.max(1.6, Math.min(3, rowH * 0.11)), gap = 1.2;
    for (const e of events[r]) {
      const x = SL_L + (e.a / 86400) * geo.pw, w = Math.max(3, ((e.b - e.a) / 86400) * geo.pw);
      rect.push(`<rect class="rc-event ${e.kind}" x="${x.toFixed(1)}" y="${(y + rowH - lane - gap).toFixed(1)}" width="${w.toFixed(1)}" height="${lane.toFixed(1)}" rx="${(lane / 2).toFixed(1)}"/>`);
    }
    for (let h = 0; h < 24; h++) if (startsIn(c, h).length) rect.push(`<circle class="rc-dot" cx="${(SL_L + (h + 0.5) * cw).toFixed(1)}" cy="${(y + rowH - lane / 2 - gap).toFixed(1)}" r="${(lane * 0.62).toFixed(1)}"/>`);
    body.push(`<g class="sl-col rc-row" data-from="${c.from}" data-to="${c.to}">${rect.join("")}${r % every === 0 ? `<text class="wb-lab" x="${SL_L - 6}" y="${(y + rowH / 2).toFixed(1)}" text-anchor="end" dominant-baseline="central">${label(c)}</text>` : ""}</g>`);
  });
  body.push(`<rect class="wb-frame" x="${SL_L}" y="${T}" width="${geo.pw}" height="${H - T - B - AVG}"/>`);
  // under the rows: the average of all of them by hour, in the same colours (it follows the layer)
  const sy = H - B - AVG + 10, sh = AVG - 10;
  const avgs = Array.from({ length: 24 }, (_, h) => {
    const vs = cell.map((row) => row[h]).filter((v) => v != null);
    return vs.length ? { v: vs.reduce((a, b) => a + b, 0) / vs.length, n: vs.length } : null;
  });
  avgs.forEach((a, h) => {
    if (!a) return;
    body.push(`<rect class="rc-avg" x="${(SL_L + h * cw).toFixed(1)}" y="${sy}" width="${(cw - 0.6).toFixed(1)}" height="${sh}" rx="1.5" fill="${muteDark(color)}" fill-opacity="${shade(a.v)}" data-tip="${esc(tt("{0} – {1}\nAverage {2} {3}{4} of {5} {6}", rcHour(h), rcHour(h + 1), tt(word), num(a.v), tt(unit), num(a.n), page.step === 1 ? tt("days") : page.step === 7 ? tt("weeks") : tt("months")))}"/>`);
  });
  body.push(`<text class="wb-lab" x="${SL_L - 6}" y="${sy + sh / 2}" text-anchor="end" dominant-baseline="central">${tt("Avg")}</text><rect class="wb-frame" x="${SL_L}" y="${sy}" width="${geo.pw}" height="${sh}"/>`);
  for (let h = 0; h < 24; h += 3) body.push(`<line class="wb-frame" x1="${SL_L + h * cw}" x2="${SL_L + h * cw}" y1="${H - B}" y2="${H - B + 3}"/><text class="wb-tick sl-time" x="${SL_L + h * cw}" y="${H - B + 14}" text-anchor="middle">${rcHour(h)}</text>`);
  body.push(`<text class="wb-xtitle" x="${SL_L + geo.pw / 2}" y="${H - 4}" text-anchor="middle">${tt("Time of day")}</text>`);
  card.querySelector(".sl-plot").innerHTML = `<svg class="wb-svg sl-svg rc-hm" width="${geo.width}" height="${H}" viewBox="0 0 ${geo.width} ${H}">${body.join("")}</svg>`;
  card.querySelector("[data-rc-legend]").innerHTML = `<span>${layer === "bb" ? "0" : num(lo)}</span><i style="background:linear-gradient(90deg,color-mix(in srgb,${color} 10%,transparent),${color})"></i><span>${layer === "bb" ? "100" : `${num(hi)}${unit}`}</span>
    ${page.step > 1 ? `<span class="rc-hint">${tt("Rows are averages, a dot: an activity started.")}</span>` : ""}`;
  const svg = card.querySelector(".rc-hm");
  // cells marked, the others faded: a whole hour, or single cells (a row's hour)
  const markCells = (test) => {
    svg.classList.toggle("hour-marking", !!test);
    svg.querySelectorAll(".rc-cell").forEach((x) => x.classList.toggle("hmark", !!test && test(+x.dataset.r, +x.dataset.h)));
  };
  const markHour = (h) => markCells(h == null ? null : (r, hour) => hour === h);
  // the bars of one lane alone (the Sleep and Activities chips): the other lane fades
  const markLane = (kind) => { svg.classList.toggle("lane-sleep", kind === "sleep"); svg.classList.toggle("lane-act", kind === "act"); };
  ctx.resets.push(() => { markCells(null); markLane(null); });
  svg.addEventListener("click", (e) => {
    const x = e.target.closest(".rc-cell.go");
    if (!x) return;
    const list = items(+x.dataset.r, +x.dataset.h);
    if (list.length === 1) location.hash = list[0].href;
    else if (list.length) rcPick(list, x, `${cols[+x.dataset.r].label}, ${rcHour(+x.dataset.h)}`);
  });
  // the hours that stand out (awake only: at night everything is quiet)
  const need = Math.max(1, Math.ceil(n * 0.25));
  const mean = (list) => (list.length >= need ? list.reduce((a, b) => a + b, 0) / list.length : null);
  const A = Array.from({ length: 24 }, (_, h) => mean(cell.map((row) => row[h]).filter((v) => v != null)));
  const W = Array.from({ length: 24 }, (_, h) => mean(cell.filter((_, r) => !sleeping(r, h)).map((row) => row[h]).filter((v) => v != null)));
  const best = (list, f) => list.reduce((b, v, h) => (v != null && (b < 0 || f(v, list[b])) ? h : b), -1);
  const pill = (key, label, h, value, tip, n) => ({ key, label, n, value: `${rcHour(h)} · ${value}`, color, tip: tt("{0}: {1} – {2}. Point at it to mark the hour.", tt(tip), rcHour(h), rcHour(h + 1)), on: () => markHour(h) });
  const pills = [];
  if (layer === "bb") {
    const top = best(A, (v, b) => v > b), low = best(A, (v, b) => v < b);
    let drain = -1, drop = 0;
    for (let h = 1; h < 24; h++) if (W[h] != null && W[h - 1] != null && W[h - 1] - W[h] > drop) { drop = W[h - 1] - W[h]; drain = h; }
    // the heaviest drops: awake cells whose level fell by the top quarter of all the falls from the hour before
    const falls = [];
    cell.forEach((row, r) => row.forEach((v, h) => { if (h && v != null && row[h - 1] != null && !sleeping(r, h) && row[h - 1] - v > 0) falls.push(row[h - 1] - v); }));
    falls.sort((a, b) => a - b);
    const limit = falls.length >= 8 ? falls[Math.floor(falls.length * 0.75)] : null;
    const heavy = (r, h) => h > 0 && cell[r][h] != null && cell[r][h - 1] != null && !sleeping(r, h) && cell[r][h - 1] - cell[r][h] >= limit;
    if (top >= 0) pills.push(pill("top", tt("Fullest hour"), top, num(A[top]), tt("The hour with the most Body Battery on average ({0})", num(A[top])), A[top]));
    if (low >= 0) pills.push(pill("low", tt("Emptiest hour"), low, num(A[low]), tt("The hour with the least Body Battery on average ({0})", num(A[low])), A[low]));
    if (drain >= 0) pills.push({ ...pill("drain", tt("Biggest drain"), drain, `−${num(drop)}`, tt("The hour in which the battery fell most while awake, against the hour before (−{0})", num(drop, 1))), n: null });
    if (limit != null) pills.push({ key: "heavy", label: tt("Heaviest hours"), value: tt("−{0} or more", num(limit)), color, tip: tt("The most draining hours: the top quarter of all falls of Body Battery from the hour before while awake ({0} points or more). Point at it to mark those cells.", num(limit, 1)), on: () => markCells(heavy) });
  } else if (layer === "st") {
    const peak = best(W, (v, b) => v > b), calm = best(W, (v, b) => v < b);
    // the heaviest cells: awake hours of a row whose stress is in the top quarter of all of them
    const awakeCells = [];
    cell.forEach((row, r) => row.forEach((v, h) => { if (v != null && !sleeping(r, h)) awakeCells.push(v); }));
    awakeCells.sort((a, b) => a - b);
    const limit = awakeCells.length >= 8 ? awakeCells[Math.floor(awakeCells.length * 0.75)] : null;
    const heavy = (r, h) => cell[r][h] != null && !sleeping(r, h) && cell[r][h] >= limit;
    if (peak >= 0) pills.push(pill("peak", tt("Most stressful hour"), peak, num(W[peak]), tt("The awake hour with the highest stress on average ({0})", num(W[peak])), W[peak]));
    if (calm >= 0 && calm !== peak) pills.push(pill("calm", tt("Calmest hour"), calm, num(W[calm]), tt("The awake hour with the lowest stress on average ({0})", num(W[calm])), W[calm]));
    if (limit != null) pills.push({ key: "heavy", label: tt("Heaviest hours"), value: tt("{0} or more", num(limit)), color, tip: tt("The most stressful hours: the top quarter of all awake hours of the rows (a stress level of {0} or more). Point at it to mark those cells.", num(limit, 1)), on: () => markCells(heavy) });
  } else {
    const peak = best(W, (v, b) => v > b), calm = best(W, (v, b) => v < b);
    if (peak >= 0) pills.push(pill("peak", tt("Peak hour"), peak, num(W[peak]), tt("The awake hour with the highest heart rate on average ({0} bpm)", num(W[peak])), W[peak]));
    if (calm >= 0 && calm !== peak) pills.push(pill("calm", tt("Calmest hour"), calm, num(W[calm]), tt("The awake hour with the lowest heart rate on average ({0} bpm)", num(W[calm])), W[calm]));
  }
  // sleep and activities have chips, not a legend
  const slept = data.nights.filter((x) => x.day >= page.from && x.day <= page.to), done = data.activities.filter((x) => x.day >= page.from && x.day <= page.to);
  if (slept.length) pills.push({ key: "sleep", label: tt("Sleep"), value: slDur(wbAvg(slept, (x) => x.sleep)), color: cssVar("--m-sleep") || "#ca8a04", tip: tt("The gold bars: Garmin's sleep window of each night (on weeks and months the average), the average sleep of {0} nights is on the chip. Point at it to see them alone; click a cell under one to open the night.", num(slept.length)), on: () => markLane("sleep") });
  if (done.length) pills.push({ key: "act", label: tt("Activities"), value: num(done.length), ink: true, color: "var(--fg)", tip: tt("The dark bars: the {0} activities of the period (on weeks and months a dot where one started). Point at it to see them alone; click a cell under one to open it.", num(done.length)), on: () => markLane("act") });
  rcPills(card, pills, ctx);
  rcTitle(card, { st: DAY_CONTENT.stress[2](), bb: DAY_CONTENT.body_battery[2](), hr: metricIcon("heart_rate", 18) }[layer], tt("{0} by hour{1}", tt(word), rcBy(ctx)),
    tt("{0}, the average of each hour of the day; the deeper the colour, the higher. Frames: the sleep and the activities; click one to open it. Blank: no reading (Garmin keeps these curves for the last months only).", { st: tt("Garmin's stress level (0–100, lower is calmer; only what the watch measured)"), bb: tt("Garmin's Body Battery (0–100)"), hr: tt("Heart rate") }[layer]));
}

function rcActItem(a) {
  const to = a.end;
  return { href: `#/activity/${a.id}`, icon: typeIcon(a.type, 16), key: `a${a.id}`, name: a.name || typeLabel(a.type),
    sub: `${wbDayLabel(a.day)} · ${rcClock(a.start)} – ${rcClock(to)}${a.distance_m >= 50 ? ` · ${km(a.distance_m)}` : ""}`, side: a.load != null ? num(a.load) : "–",
    note: `${a.name || typeLabel(a.type)} ${rcClock(a.start)} – ${rcClock(to)}${a.distance_m >= 50 ? ` · ${km(a.distance_m)}` : ""}` };
}

// ---- training readiness -----------------------------------------------------------------
// Garmin's score (0–100) of each day, a dot in the colour of its level on the level bands; what
// it is made of is in the tooltip. Weeks and months: the average. Needs the optional sign-in.

const RC_READY_PARTS = [["sleep", tt("Sleep")], ["hrv", "HRV"], ["stress", tt("Stress")], ["load", tt("Load")], ["recovery", tt("Recovery time")], ["history", tt("Sleep history")]];

function rcReadinessChart(card, ctx) {
  const { page, geo, data } = ctx, H = ctx.heights.ready, T = 8, B = 34, ph = H - T - B, cols = page.cols;
  const s = { Y: (v) => T + ph - (v / 100) * ph, ticks: [0, 25, 50, 75, 100] }, body = [rcGrid(ctx, s)];
  // the bands of the levels, each named in its corner
  RC_READY.forEach(([from, name, color], i) => {
    const top = i ? RC_READY[i - 1][0] : 100;
    body.push(`<rect x="${SL_L}" y="${s.Y(top)}" width="${geo.pw}" height="${s.Y(from) - s.Y(top)}" fill="${color}" fill-opacity=".1" pointer-events="none"/>`
      + (top - from >= 12 ? `<text class="wb-lab" x="${SL_L + geo.pw - 5}" y="${s.Y(top) + 11}" text-anchor="end" style="fill:${color}">${name}</text>` : ""));
  });
  const r = rcDotR(ctx, 5);
  const tip = (c) => {
    const day = c.days === 1 && c.rows[0], parts = day?.ready_parts;
    return rcTip(c, [c.ready != null && tt("Readiness {0} · {1}", num(c.ready), rcReady(c.ready)[1]), c.recovery_h != null && tt("Recovery time {0} h", num(c.recovery_h, 1)),
      parts && RC_READY_PARTS.filter(([k]) => parts[k] != null).map(([k, label]) => `${label} ${num(parts[k])} %`).join(" · ")]);
  };
  for (const c of cols) {
    body.push(rcCol(ctx, c, T, ph, c.ready != null ? tip(c) : "", (mid) => (c.ready == null ? ""
      : `<circle cx="${mid.toFixed(1)}" cy="${s.Y(c.ready).toFixed(1)}" r="${r.toFixed(1)}" fill="${muteDark(rcReady(c.ready)[2])}" data-tip="${esc(tip(c))}"/>`)));
  }
  const line = cols.filter((c) => c.ready != null).map((c) => `${rcMid(ctx, c).toFixed(1)},${s.Y(c.ready).toFixed(1)}`);
  if (line.length > 1) body.push(`<polyline class="rc-line" style="opacity:.35" points="${line.join(" ")}"/>`);
  card.querySelector(".sl-plot").innerHTML = rcSvg(ctx, H, T, ph, tt("Training readiness"), body);
  rcTitle(card, WB_TABS.find(([k]) => k === "recovery")[2](), tt("Training readiness{0}", rcBy(ctx)),
    tt("Garmin's score (0–100) of how ready you are to train, taken in the morning: Prime from 95, High from 75, Moderate from 50, Low from 25, below it Poor. It weighs your sleep, HRV, stress, load and recovery time (the tooltip). Weeks and months: the average. Needs the Garmin Connect sign-in (Settings › Data sources)."));
  const rows = data.days.filter((d) => d.ready != null), hi = rcHigh(rows, "ready"), lo = rcLow(rows, "ready"), avg = wbAvg(rows, (d) => d.ready);
  const low = rows.filter((d) => d.ready < 50), last = rows.findLast((d) => d.recovery_h != null);
  rcPills(card, [
    { key: "max", n: hi.ready, label: tt("Highest"), value: num(hi.ready), color: rcReady(hi.ready)[2], tip: tt("Highest: {0}, {1}", num(hi.ready), wbDayLabel(hi.day)), on: () => ctx.mark([rcDay(hi)]) },
    { key: "avg", n: avg, label: tt("Avg"), value: num(avg), color: rcReady(avg)[2], tip: tt("Average readiness of {0} days", num(rows.length)), on: (svg) => slLine(svg, s.Y(avg)) },
    { key: "min", n: lo.ready, label: tt("Lowest"), value: num(lo.ready), color: rcReady(lo.ready)[2], tip: tt("Lowest: {0}, {1}", num(lo.ready), wbDayLabel(lo.day)), on: () => ctx.mark([rcDay(lo)]) },
    ...(low.length ? [{ key: "low", label: tt("Low days"), value: tt("{0} of {1}", num(low.length), num(rows.length)), color: RC_READY[3][2], tip: tt("Days with a readiness under 50 (Low or Poor). Point at it to mark them."), on: () => ctx.mark(low.map(rcDay)) }] : []),
    ...(last ? [{ key: "recovery", label: tt("Recovery time"), value: `${num(last.recovery_h, 1)} h`, color: RC_READY[2][2], tip: tt("Garmin's recovery time at the end of {0} (assumed minutes in its answer, shown in hours)", wbDayLabel(last.day)), on: () => ctx.mark([rcDay(last)]) }] : []),
  ], ctx);
}

// ---- the page ---------------------------------------------------------------------------

// The text under the HRV chart (summaries.js › hrvSummary), in its columns; a date or stretch
// named in it marks those days on every chart while pointed at.
function rcSummary(el, text, ctx) {
  const html = (t) => esc(t).replace(SUM_TOKEN, (m, kind, at, words) => {
    const [a, b = a] = at.split("~");
    return `<span class="sum-at" data-from="${a}" data-to="${b}">${words}</span>`;
  });
  const cols = Array.isArray(text);
  el.classList.toggle("cols", cols);
  el.style.setProperty("--n", cols ? text.length : 1);
  el.innerHTML = cols ? text.map((c) => `<span class="chart-summary-col"><span class="chart-summary-head">${esc(c.title)}</span>${html(c.text)}</span>`).join("") : html(text);
  if (!text.length) { el.remove(); return; }
  el.addEventListener("mouseover", (e) => {
    const at = e.target.closest(".sum-at");
    if (at) ctx.mark([{ from: at.dataset.from, to: at.dataset.to }]);
    else ctx.rest();
  });
  el.addEventListener("mouseleave", () => ctx.rest());
}

function recoveryPage(box, data, redraw) {
  const has = {
    hrv: data.days.some((d) => d.hrv != null), rhr: data.days.some((d) => d.resting_hr != null),
    bb: data.days.some((d) => d.bb_high != null && d.bb_low != null), stress: data.days.some((d) => d.stress != null),
    hm: rcLayers(data).length > 0, ready: data.days.some((d) => d.ready != null),
  };
  const order = ["hrv", "rhr", "bb", "hm", "stress", "ready"].filter((k) => has[k]);
  // every visit opens on Stress, or on Body Battery without it; a choice lasts while on the page
  const layers = rcLayers(data), layer = layers.some(([k]) => k === TAB.rcLayer) ? TAB.rcLayer : layers[0]?.[0];
  if (!order.length) {
    box.innerHTML = `<div class="card">${hint(data.first ? tt("No stress or recovery data in this period.") : tt("No stress or recovery data yet: it comes from Garmin Connect (Settings › Data sources)."))}</div>`;
    return;
  }
  TAB.rcExtra ??= { hrv: "", rhr: "" };
  const extra = { hrv: Boolean(data.fitness?.length) && TAB.rcExtra.hrv === "load", rhr: Boolean(data.fitness?.length) && TAB.rcExtra.rhr === "load" };
  const R = extra.hrv || extra.rhr ? RC_AXIS : RC_PAD;
  const heights = { hrv: 260, rhr: 220, bb: 240, stress: 340, ready: 260, ...TAB.rcHeights };
  const head = { hrv: data.fitness?.length ? rcExtraBadge("hrv", extra.hrv) : "", rhr: data.fitness?.length ? rcExtraBadge("rhr", extra.rhr) : "",
    hm: layers.length ? `<div class="badges">${badgeHtml("rc-layer", tt("Show"), RC_LAYERS.find(([k]) => k === layer)[1], { panel: `<div class="opt-panel">${pickList("rc-layer", layers, layer)}</div>`, right: true })}</div>` : "" };
  box.innerHTML = order.map((k) => `<div class="card sl-card" data-rc="${k}">
    <div class="card-head"><h3 class="chart-title" data-sl-title></h3><span class="spacer"></span>${head[k] || ""}</div>
    <div class="chart-row" style="--side-w:${SL_SIDE}px"><div class="sl-plot"></div><div class="chart-stats"></div></div>
    ${k === "hm" ? `<div class="rc-legend" data-rc-legend></div>` : ""}${k === "hrv" ? `<div class="chart-summary"></div>` : ""}</div>`).join("");
  const card = (k) => box.querySelector(`[data-rc="${k}"]`);
  bindBadges(box);
  document.onclick = () => view.querySelectorAll(".badge-panel").forEach((p) => { p.hidden = true; });
  for (const key of ["hrv", "rhr"]) {
    box.querySelectorAll(`[data-pick="rc-${key}-extra"]`).forEach((b) => b.onclick = () => { TAB.rcExtra = { ...TAB.rcExtra, [key]: b.dataset.value }; document.onclick?.(); redraw(); });
  }
  box.querySelectorAll('[data-pick="rc-layer"]').forEach((b) => b.onclick = () => { TAB.rcLayer = b.dataset.value; document.onclick?.(); redraw(); });
  // one marking for every chart: the days of what is pointed at (ranges of days), else of a clicked pill
  let pinned = null, drawn = null;
  const flights = rcFlightMarks(data);
  const ctx = { data, extra, heights, layer, resets: [], health: flights };
  ctx.mark = (ranges) => {
    box.querySelectorAll(".sl-svg").forEach((svg) => {
      svg.classList.toggle("marking", !!ranges);
      svg.querySelectorAll("[data-from]").forEach((g) => g.classList.toggle("mark", !!ranges && ranges.some((r) => g.dataset.from <= r.to && r.from <= g.dataset.to)));
    });
  };
  ctx.clear = () => {
    ctx.mark(null);
    box.querySelectorAll(".sl-svg").forEach((svg) => { slOnlyPart(svg, ""); slLine(svg, null); });
    ctx.resets.forEach((f) => f());
  };
  ctx.rest = () => { if (pinned) pinned.on(); else ctx.clear(); };
  ctx.pin = (p) => {
    pinned = pinned?.el === p.el ? null : p;
    box.querySelectorAll(".chart-stat.pinned").forEach((x) => x.classList.remove("pinned"));
    pinned?.el.classList.add("pinned");
    ctx.rest();
  };
  const charts = { hrv: rcHrvChart, rhr: rcRestingChart, bb: rcBatteryChart, hm: rcHeatmapChart, stress: rcStressChart, ready: rcReadinessChart };
  const paint = () => {
    const width = card(order[0]).querySelector(".sl-plot").clientWidth;
    if (!width || width === drawn) return;
    drawn = width;
    pinned = null;
    ctx.resets = [];
    const page = rcColumns(data);
    ctx.page = page;
    ctx.geo = { width, pw: width - SL_L - R, total: slDayIdx(page.to, page.from) + 1 };
    ctx.geo.dayW = ctx.geo.pw / ctx.geo.total;
    ctx.geo.x = (day) => SL_L + (slDayIdx(day, page.from) + 0.5) * ctx.geo.dayW;
    for (const k of order) charts[k](card(k), ctx);
  };
  paint();
  if (order.includes("hrv")) rcSummary(card("hrv").querySelector(".chart-summary"), hrvSummary(data.hrv_facts, data.from, data.to), ctx);
  if (order.includes("hrv") && typeof heBriefMarks === "function") heBriefMarks(data.from, data.to).then((h) => { if (h.length && box.isConnected) { ctx.health = [...flights, ...h].sort((x, y) => x.day.localeCompare(y.day)); drawn = null; paint(); } });
  const ro = new ResizeObserver(() => { if (!box.isConnected || !card(order[0])?.isConnected) { ro.disconnect(); return; } paint(); });
  ro.observe(box);
  for (const k of order) {
    if (k === "hm") cardResize(card(k), () => ctx.hm?.h || 300, (h) => { TAB.rcHm = { rows: ctx.hm.rows, layer: ctx.layer, h: Math.max(ctx.hm.min, Math.min(ctx.hm.max, h)) }; drawn = null; paint(); }, 60, 2000);
    else cardResize(card(k), () => heights[k], (h) => { heights[k] = h; TAB.rcHeights = heights; drawn = null; paint(); }, 180, 640);
    const plot = card(k).querySelector(".sl-plot");
    let over = false; // a column or row is marked by the pointer
    plot.addEventListener("mouseover", (e) => {
      const g = e.target.closest("[data-from]");
      if (!g) { if (over) { over = false; ctx.rest(); } return; }
      over = true;
      ctx.mark([{ from: g.dataset.from, to: g.dataset.to }]);
    });
    plot.addEventListener("mouseleave", () => { over = false; ctx.rest(); });
    // a column: a night opens its page, several of them a list to choose from
    if (k !== "hm") plot.addEventListener("click", (e) => {
      const g = e.target.closest("[data-from]");
      if (!g) return;
      const nights = data.nights.filter((n) => n.day >= g.dataset.from && n.day <= g.dataset.to);
      if (nights.length === 1) location.hash = slHref(nights[0].day);
      else if (nights.length) slPick(nights, g);
    });
  }
}
