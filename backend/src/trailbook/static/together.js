// Compare two people (SPEC §10a): Activities together (tiles and list of what both did
// together) and the page of one of them - a column per person, one route for both, charts coupled on the
// clock. Uses helpers from preview.js, charts.js and segments.js.
"use strict";

// What counts as together (Activities › Options), remembered on the server for all pairs
// (`ui_settings` key `together-match`); the same defaults as together.py.
const TOGETHER_DEFAULTS = { share: 10, radius: 50 };
const TOGETHER_SHARES = [5, 10, 20, 30, 50, 75];
const TOGETHER_RADII = [20, 30, 50, 75, 100];
const togetherMatch = () => ({ ...TOGETHER_DEFAULTS, ...(UI.data["together-match"] || {}) });
const pairColor = (id) => personColor(person(id), Math.max(0, realPeople().findIndex((p) => p.id === id)));
const personTag = (id, size = 18) => `${avatar(person(id), size)} ${esc(personLabel(id))}`;
const sharedName = (a, b) => a.name || b.name || typeLabel(a.activity_type);

// ---- Activities together ---------------------------------------------------------------

// Screen points moved `off` px to the right of the direction of travel, so two lines on the
// same road (and the way there and back) lie side by side instead of on top of each other.
function offsetRight(points, off) {
  const thin = points.filter((p, i) => !i || i === points.length - 1 || Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) > 0.5)
    .reduce((out, p) => {
      const last = out[out.length - 1];
      if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) >= 2.5) out.push(p);
      return out;
    }, []);
  if (thin.length < 2) return points;
  if (!off) return thin;
  let normal = [0, 0];
  return thin.map((p, i) => {
    const a = thin[Math.max(0, i - 1)], b = thin[Math.min(thin.length - 1, i + 1)];
    const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy);
    if (d > 0.5) normal = [-dy / d, dx / d]; // a turn back on itself keeps the last side
    return [p[0] + normal[0] * off, p[1] + normal[1] * off];
  });
}

// The two routes of a shared activity on one static map, in the people's colours, the second
// beside the first, each with the start (green) and end (red) dots of an activity map.
const PAIR_START = "#3ecf8e", PAIR_END = "#ff6b6b";
function staticPairMap(lines, colors, { W = 400, H = 160 } = {}) {
  const tracks = lines.map(decodePolyline);
  if (tracks.some((t) => t.length < 2)) return "";
  const base = staticBase(tracks.flat(), { W, H, thumb: 0 });
  const px = tracks.map((t, k) => offsetRight(t.map(base.at), k ? 3.6 : 0));
  const d = (p) => p.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
  const halo = px.map((p) => `<path d="${d(p)}" fill="none" style="stroke:var(--map-halo)" stroke-width="6" stroke-linejoin="round" stroke-linecap="round" opacity=".8"/>`).join("");
  const routes = px.map((p, k) => `<path d="${d(p)}" fill="none" stroke="${colors[k]}" stroke-width="3.2" stroke-linejoin="round" stroke-linecap="round"/>`).join("");
  const dot = ([x, y], color) => `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="5" fill="${color}" style="stroke:var(--map-halo)" stroke-width="2"/>`;
  const dots = px.map((p) => dot(p[0], PAIR_START) + dot(p[p.length - 1], PAIR_END)).join("");
  return `<svg class="tile-track" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${base.svg}${halo}${routes}${dots}</svg>`;
}

const onFoot = (x) => ["run", "walk", "hike"].includes(x.category);
// pace on foot, else speed
const ownSpeed = (x) => (!x.distance_m || !x.avg_speed ? "–" : onFoot(x) ? pace(x.avg_speed) : kmh(x.avg_speed));
const sharedLink = (it) => `#/together/${it.a.id}/${it.b.id}`;

// List: one row a shared activity; each person's own values one under the other.
function togetherColumns() {
  const lines = (values) => `<div class="pair-cell">${values.map((v) => `<span>${v}</span>`).join("")}</div>`;
  const own = (f) => (it) => lines([f(it.a), f(it.b)]);
  // one line when both have the same
  const once = (f) => (it) => (f(it.a) === f(it.b) ? f(it.a) : lines([f(it.a), f(it.b)]));
  return [
    { key: "date", label: tt("Date"), icon: "date", sort: true, render: (it) => `<a class="plain-link" href="${sharedLink(it)}">${localTime(it.a)}</a>` },
    { key: "type", label: tt("Type"), icon: "type", sort: true, render: once((x) => typeName(x.activity_type)) },
    { key: "workout", label: tt("Training type"), icon: "interval_time", sort: true,
      render: once((x) => (workoutOf(x) ? esc(workoutLabel(workoutOf(x))) : `<span class="hint">–</span>`)) },
    { key: "name", label: tt("Name"), icon: "name", sort: true, render: (it) => `<a href="${sharedLink(it)}">${esc(sharedName(it.a, it.b))}</a>` },
    { key: "distance", label: tt("Together"), icon: "distance_total", sort: true, num: true, render: (it) => km(it.together_m) },
    { key: "time", label: tt("Time together"), icon: "timer_time", sort: true, num: true, render: (it) => durMin(it.together_s) },
    { key: "share", label: tt("Share"), sort: true, num: true, render: (it) => `${num(it.share * 100)} %` },
    { key: "who", label: "", render: own((x) => `<span title="${esc(personLabel(x.person_id))}">${avatar(person(x.person_id), 18)}</span>`) },
    { key: "own-distance", label: tt("Distance"), num: true, render: own((x) => km(x.distance_m)) },
    { key: "own-time", label: tt("Time"), num: true, render: own((x) => dur(x.time_s)) },
    { key: "pace", label: tt("Pace"), icon: "avg_pace", num: true, render: own(ownSpeed) },
    { key: "hr", label: tt("Avg HR"), icon: "avg_heart_rate", num: true, render: own((x) => bpm(x.avg_hr)) },
    { key: "ascent", label: tt("Ascent"), icon: "total_ascent", num: true, render: own((x) => meters(x.ascent_m)) },
  ];
}

function togetherTile(it) {
  const { a, b } = it, ids = [a.person_id, b.person_id];
  const speedLabel = onFoot(a) && onFoot(b) ? tt("Pace") : !onFoot(a) && !onFoot(b) ? tt("Speed") : tt("Pace / speed");
  const cols = [[tt("Distance"), (x) => km(x.distance_m)], [tt("Time"), (x) => dur(x.time_s)], [speedLabel, ownSpeed],
    [tt("Avg HR"), (x) => bpm(x.avg_hr)], ...(a.ascent_m || b.ascent_m ? [[tt("Ascent"), (x) => meters(x.ascent_m)]] : [])];
  const kind = workoutOf(a) || workoutOf(b);
  return `<a class="tile large pair" href="${sharedLink(it)}">
    <div class="tile-map">${it.lines ? staticPairMap(it.lines, ids.map(pairColor)) : ""}</div>
    <div class="tile-head"><span class="tile-icon">${typeIcon(a.activity_type)}</span>
      <span class="tile-title"><b>${esc(sharedName(a, b))}</b><span class="hint">${localTime(a)}${kind ? ` · ${esc(workoutLabel(kind))}` : ""}</span></span>
      <span class="tile-dist" data-tip="${tt("Together: {0}, {1} % of the shorter route, {2}", km(it.together_m), num(it.share * 100), durMin(it.together_s))}"><b>${km(it.together_m)}</b><small>${tt("{0} % together", num(it.share * 100))}</small></span></div>
    <table class="pair-stats"><thead><tr><th></th>${cols.map(([l]) => `<th>${l}</th>`).join("")}</tr></thead>
      <tbody>${[a, b].map((x) => `<tr><td title="${esc(personLabel(x.person_id))}">${avatar(person(x.person_id), 18)}</td>${cols.map(([, f]) => `<td>${f(x)}</td>`).join("")}</tr>`).join("")}</tbody></table>
  </a>`;
}

function togetherSummary(t, ids) {
  const weeks = t.first && t.last ? Math.max(1, (Date.parse(t.last) - Date.parse(t.first)) / (7 * 864e5)) : 1;
  return statStrip([
    [tt("Together"), num(t.count), tt("{0} active days", num(t.active_days))],
    [tt("Distance together"), km(t.together_m), t.count ? tt("{0} avg", km(t.together_m / t.count)) : ""],
    [tt("Time together"), hours(t.together_s), t.count ? tt("{0} per week", hours(t.together_s / weeks)) : ""],
    [tt("Longest together"), km(t.longest_m), t.longest_day || ""],
    [tt("Shared route"), t.share == null ? "–" : `${num(t.share * 100)} %`, tt("average of the shorter route")],
    // each person's whole activities (together and apart)
    ...ids.map((id, k) => {
      const p = t.people[k];
      return [personTag(id, 16), km(p.distance_m), [hours(p.time_s), p.ascent_m ? `+${meters(p.ascent_m)}` : "", p.avg_hr ? bpm(p.avg_hr) : ""].filter(Boolean).join(" · ")];
    }),
  ]);
}

function togetherOptions(match) {
  const label = (name, text) => `${name}<small class="opt-hint">${text}</small>`;
  const withCurrent = (list, v) => [...new Set([...list, v])].sort((p, q) => p - q);
  return `<div class="opt-panel">
    ${row(label(tt("Shared route"), tt("Least part of the shorter route done together")), pickList("together-share", withCurrent(TOGETHER_SHARES, match.share).map((v) => [v, `${num(v)} %`]), match.share))}
    ${row(label(tt("Accuracy"), tt("How far apart still counts as together")), pickList("together-radius", withCurrent(TOGETHER_RADII, match.radius).map((v) => [v, `${num(v)} m`]), match.radius))}
  </div>`;
}

async function renderTogetherActivities(params) {
  const ids = [...PAIR];
  const mode = TAB.view === "list" ? "list" : "large";
  params = { sort: "date", dir: "desc", ...params };
  const fetchPage = (offset) => api("together?" + new URLSearchParams({ person: ids.join(","), limit: PAGE_SIZE, offset,
    sort: params.sort, dir: params.dir, ...(mode === "large" ? { track: 1 } : {}), ...togetherMatch(), ...filterQuery(params) }));
  const [data] = await Promise.all([fetchPage(0), (async () => { BASEMAPS ??= await api("basemaps"); })()]);
  TYPE_COUNTS = data.type_counts; // the Type filter lists the types of the shared activities
  const showSummary = TAB.kpis ?? false;
  view.innerHTML = `
    ${pageHead(tt("Activities together"), `
      ${timeBadge(params)}${typeBadge(params)}${workoutBadge(params, data.workout_counts)}
      ${badgeHtml("together-options", tt("Options"), "", { panel: togetherOptions(togetherMatch()) })}
      <button class="badge ${showSummary ? "on" : ""}" data-kpis>${tt("Summary")}</button>`,
      switchHtml("view", PAIR_VIEWS.map(([k, label, icon]) => [k, `${icon}<span>${label}</span>`]), mode))}
    <div data-summary ${showSummary ? "" : "hidden"}></div>
    <div class="card" data-list></div>`;
  const list = view.querySelector("[data-list]"), summary = view.querySelector("[data-summary]");
  const columns = togetherColumns();
  const fill = (d) => {
    stopObservers();
    summary.innerHTML = togetherSummary(d.totals, ids);
    if (!d.items.length) {
      list.innerHTML = hint(tt("No activities done together{0}.", Object.keys(filterQuery(params)).length ? tt(" match the filters") : tt(" found. Options sets how much of the route and how close counts")));
      return;
    }
    list.innerHTML = mode === "list" ? tableHtml(columns, d.items, params, d.total)
      : `<div class="tiles large" data-rows>${d.items.map(togetherTile).join("")}</div>
        ${d.items.length < d.total ? `<div class="sentinel" data-sentinel>${loaderHtml()}</div>` : ""}`;
    if (mode === "list") bindTable("#/activities", params);
    infinite(view, d.items.length, d.total, async (offset) => (await fetchPage(offset)).items, (items) => {
      list.querySelector("[data-rows]").insertAdjacentHTML("beforeend", items.map((it) => (mode === "list" ? rowHtml(columns, it) : togetherTile(it))).join(""));
    });
  };
  fill(data);
  bindBadges(view.querySelector(".page-head"));
  bindFilterBadges(view.querySelector(".page-head"), "#/activities", params, { drop: ["date"] });
  // a changed option loads the list again under the open panel
  let asked = 0;
  ["share", "radius"].forEach((key) => view.querySelectorAll(`[data-pick="together-${key}"]`).forEach((b) => b.onclick = async () => {
    view.querySelectorAll(`[data-pick="together-${key}"]`).forEach((x) => { x.classList.toggle("on", x === b); x.setAttribute("aria-checked", x === b); });
    saveUi("together-match", { ...togetherMatch(), [key]: Number(b.dataset.value) });
    const mine = ++asked;
    stopObservers();
    list.innerHTML = loaderHtml();
    const d = await fetchPage(0).catch((e) => { list.innerHTML = state(tt("Error: ") + esc(e.message), "bad"); return null; });
    if (d && mine === asked && list.isConnected) { TYPE_COUNTS = d.type_counts; fill(d); }
  }));
  view.querySelector("[data-kpis]").onclick = (e) => {
    const on = !e.currentTarget.classList.contains("on");
    TAB.kpis = on;
    e.currentTarget.classList.toggle("on", on);
    summary.hidden = !on;
    if (on) window.scrollTo({ top: 0, behavior: "smooth" });
  };
  view.querySelectorAll("[data-switch=view]").forEach((b) => b.onclick = () => { TAB.view = b.dataset.value; renderTogetherActivities(params); });
}

// ---- one shared activity ---------------------------------------------------------------

// The one route of the page: both lines in the people's colours (the second beside the first),
// the start and end dots of each, the moment under the pointer and highlighted stretches.
async function pairMap(el, lines, colors, columns) {
  const coords = lines.map(lonLat), side = [0, 5];
  const map = await createMap(el, loadMapSettings().map, { bounds: boundsOf(coords), reset: true });
  const layout = { "line-join": "round", "line-cap": "round" };
  const empty = { type: "FeatureCollection", features: [] };
  coords.forEach((c, k) => map.addSource(`pair-line-${k}`, { type: "geojson", data: { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: c } } }));
  coords.forEach((c, k) => map.addLayer({ id: `pair-casing-${k}`, type: "line", source: `pair-line-${k}`, layout, paint: { "line-color": mapHalo(), "line-width": 6.5, "line-offset": side[k] } }));
  coords.forEach((c, k) => map.addLayer({ id: `pair-line-${k}`, type: "line", source: `pair-line-${k}`, layout, paint: { "line-color": colors[k], "line-width": 3.5, "line-offset": side[k] } }));
  coords.forEach((c, k) => {
    map.addSource(`pair-hl-${k}`, { type: "geojson", data: empty });
    map.addLayer({ id: `pair-hl-${k}`, type: "line", source: `pair-hl-${k}`, layout, paint: { "line-color": colors[k], "line-width": 7.5, "line-offset": side[k] } });
  });
  const ends = coords.flatMap((c) => [[PAIR_START, c[0]], [PAIR_END, c[c.length - 1]]])
    .map(([color, at]) => ({ type: "Feature", properties: { c: color }, geometry: { type: "Point", coordinates: at } }));
  map.addSource("pair-ends", { type: "geojson", data: { type: "FeatureCollection", features: ends } });
  map.addLayer({ id: "pair-ends", type: "circle", source: "pair-ends", paint: { "circle-radius": 5, "circle-color": ["get", "c"], "circle-stroke-width": 2, "circle-stroke-color": mapHalo() } });
  coords.forEach((c, k) => {
    map.addSource(`pair-pt-${k}`, { type: "geojson", data: empty });
    map.addLayer({ id: `pair-pt-${k}`, type: "circle", source: `pair-pt-${k}`, paint: { "circle-radius": 6.5, "circle-color": colors[k], "circle-stroke-width": 2.5, "circle-stroke-color": mapHalo() } });
  });
  const at = (k, i) => {
    const st = columns[k]?.st;
    return st?.lat?.[i] != null && st.lon?.[i] != null ? [st.lon[i], st.lat[i]] : null;
  };
  const api = {
    marker(k, i) {
      const p = i == null ? null : at(k, i);
      map.getSource(`pair-pt-${k}`)?.setData(p ? { type: "Feature", properties: {}, geometry: { type: "Point", coordinates: p } } : empty);
    },
    highlight(k, ranges) {
      const parts = (ranges || []).map(([i0, i1]) => {
        const out = [];
        for (let i = i0; i <= i1; i++) { const p = at(k, i); if (p) out.push(p); }
        return out;
      }).filter((p) => p.length > 1);
      map.getSource(`pair-hl-${k}`)?.setData(parts.length ? { type: "Feature", properties: {}, geometry: { type: "MultiLineString", coordinates: parts } } : empty);
    },
  };
  // hovering a route moves both people's charts to that moment
  const moveTo = (x) => columns.forEach((c, k) => {
    c?.charts()?.hoverX(x);
    if (x == null) api.marker(k, null);
  });
  map.on("mousemove", (e) => {
    let best = null, bd = 400; // within 20 px
    columns.forEach((c, k) => {
      for (let i = 0; c && i < (c.st.lat?.length || 0); i += 1) {
        const p = at(k, i);
        if (!p) continue;
        const q = map.project(p), d = (q.x - e.point.x) ** 2 + (q.y - e.point.y) ** 2;
        if (d < bd) { bd = d; best = c.chartX.together[i]; }
      }
    });
    moveTo(best);
  });
  map.getCanvas().addEventListener("mouseleave", () => moveTo(null));
  return api;
}

async function renderTogether(aId, bId) {
  const ids = [Number(aId), Number(bId)];
  let shared;
  try {
    shared = await api(`together/${ids[0]}/${ids[1]}?` + new URLSearchParams({ ...togetherMatch(), ...filterQuery(TAB.filter || {}) }));
  } catch (e) {
    view.innerHTML = `${backFrom("together", "#/activities", tt("Activities"))}<div class="card">${state(esc(e.message), "bad")}</div>`;
    return;
  }
  // opened by its address with someone else chosen: choose these two
  if (!PAIR || !shared.people.every((p) => PAIR.includes(p))) {
    const key = pairKey(shared.people);
    selectPeople(key);
    if (PAIR) { store.set("person", key); await route(); return; }
  }
  const [a, b] = await Promise.all(ids.map((id) => api(`activities/${id}`)));
  const colors = shared.people.map(pairColor);
  view.innerHTML = `
    ${backFrom("together", "#/activities", tt("Activities"))}
    <div class="page-head"><h2 class="tb-activity-name">${typeIcon(a.activity_type, 24)}<span>${esc(sharedName(a, b))}</span><span class="head-date">${tt("{0} · {1} together · {2} · {3} %", localTime(a), km(shared.together_m), durMin(shared.together_s), num(shared.share * 100))}</span></h2>
      <div class="badges" data-pair-badges></div><span class="spacer"></span>
      ${prevNextHtml(shared.prev && `#/together/${shared.prev.a}/${shared.prev.b}`, shared.next && `#/together/${shared.next.a}/${shared.next.b}`)}</div>
    <div class="pair-grid">
      <div class="pair-col"></div><div class="pair-col"></div>
      <div class="card route-card pair-route"><div class="card-head"><h3 class="tile-title">${metricIcon("route", 18)}<span>${tt("Route")}</span></h3><span class="spacer"></span>
          <span class="pair-people">${shared.people.map((id) => `<span title="${esc(personLabel(id))}">${avatar(person(id), 26)}</span>`).join("")}</span></div>
        <div class="route-wrap"><div id="route-map" class="map"></div><div class="route-overlays"><div class="route-weather" data-pair-weather hidden></div></div></div></div>
    </div>`;
  view.querySelectorAll(".page-head [data-go]").forEach((el) => el.addEventListener("click", () => { location.hash = el.dataset.go; }));
  const roots = [...view.querySelectorAll(".pair-col")];
  const columns = [null, null];
  let map = null;
  const other = (side) => columns[1 - side]?.charts();
  const columns_ = await Promise.all([0, 1].map((side) => renderActivity(ids[side], {
    root: roots[side],
    offset: shared.offsets[side],
    // the charts: the same clock on both sides; what is done on one is done on the other
    pair: { range: shared.span, runs: shared.runs[side], cursor: (x) => other(side)?.hoverX(x),
      zoom: (r) => other(side)?.zoom(r), pin: (x, on) => other(side)?.pin(x, on), reset: () => other(side)?.reset() },
    // the page's one map, and the same stretch of time on the other charts
    route: {
      hover: (i) => map?.marker(side, i),
      highlight: (ranges) => {
        map?.highlight(side, ranges);
        const x = columns[side]?.chartX?.together;
        other(side)?.highlightX(ranges && x ? ranges.map(([i0, i1]) => [x[i0], x[i1]]) : null);
      },
    },
    onOrder: () => columns[1 - side]?.refreshCharts(),
  })));
  if (!roots[0].isConnected) return; // another page was opened meanwhile
  columns_.forEach((c, k) => { columns[k] = c; });
  // charts both have come first, so the two columns line up
  const both = new Set(columns[0].series().map((s) => s.key).filter((k) => columns[1].series().some((s) => s.key === k)));
  columns.forEach((c) => c.mount(both));
  bindPairBadges(columns);
  pairMap("route-map", shared.lines, colors, columns).then((m) => { map = m; }).catch((e) => {
    const el = document.getElementById("route-map");
    if (el) el.outerHTML = state(tt("Map unavailable: ") + esc(e.message), "bad");
  });
  const mapEl = document.getElementById("route-map");
  cardResize(mapEl.closest(".card"), () => mapEl.offsetHeight, (h) => { mapEl.style.height = `${h}px`; activeMap?.resize(); }, 220, 1000);
  const outdoors = [a, b].find((x) => x.has_gps && !x.indoor);
  if (outdoors) {
    api(`activities/${outdoors.id}/weather`).then((w) => {
      const box = view.querySelector("[data-pair-weather]");
      if (box && w && w.temp != null) { box.innerHTML = weatherHtml(w); box.hidden = false; }
    }).catch(() => {});
  }
}

// Page header of a shared activity: Charts and Options act on both columns.
function bindPairBadges(columns) {
  const box = view.querySelector("[data-pair-badges]");
  const all = new Map();
  columns.forEach((c) => c.series().forEach((s) => all.set(s.key, s)));
  const shown = () => [...all.keys()].filter((k) => columns.some((c) => c.series().some((s) => s.key === k) && c.isShown(k))).length;
  const opt = columns[0].options;
  const label = (name, text) => `${name}<small class="opt-hint">${text}</small>`;
  const power = columns.some((c) => c.options.hasPower);
  const charts = `<div class="opt-panel"><div class="checks checks-col">${[...all.values()].map((x) =>
    `<label class="check"><input type="checkbox" data-pair-chart="${x.key}" ${columns.some((c) => c.series().some((s) => s.key === x.key) && c.isShown(x.key)) ? "checked" : ""}> ${metricIcon(x.icon, 16)} ${esc(x.label)}</label>`).join("")}</div></div>`;
  const options = `<div class="opt-panel">${row(label(tt("Smoothing"), tt("Power and cadence lines: rolling average")), pickList("pair-power-avg", opt.powerAvgs, opt.powerAvg))}</div>`;
  box.innerHTML = `${all.size ? badgeHtml("charts", tt("Charts"), tt("{0} of {1}", shown(), all.size), { panel: charts }) : ""}${power ? badgeHtml("chart-options", tt("Options"), "", { panel: options }) : ""}`;
  bindBadges(view);
  box.querySelectorAll("[data-pair-chart]").forEach((el) => el.onchange = () => {
    saveUi("activity-charts", { ...(UI.data["activity-charts"] || {}), [el.dataset.pairChart]: el.checked });
    columns.forEach((c) => c.refreshCharts());
    box.querySelector('[data-badge-value="charts"]').textContent = tt("{0} of {1}", shown(), all.size);
  });
  box.querySelectorAll('[data-pick="pair-power-avg"]').forEach((b) => b.onclick = () => {
    box.querySelectorAll('[data-pick="pair-power-avg"]').forEach((x) => { x.classList.toggle("on", x === b); x.setAttribute("aria-checked", x === b); });
    saveUi("activity-power-avg", Number(b.dataset.value));
    columns.forEach((c) => c.setPowerAvg(Number(b.dataset.value)));
  });
}

// ---- Statistics of two -------------------------------------------------------------------
// One vertical line down the page: the first person on its left, the second on its right. On
// top bars growing from the line (a row per year, or per year and sport group; both on one scale), then the
// charts of Compare years for each: the running total by week and the values by month.

const PS_BY = [["total", tt("Total")], ["year", tt("Year")], ["group", tt("Activity type")]];
const psMetrics = () => [...YEAR_BARS, ["time_s", tt("Time"), "h", (v) => v / 3600, "timer_time"]];
const PS_GROUPS = 6; // the largest sport groups of the metric; the rest together as Other

// The page of both views: the header, the names over the line and the box the cards go to.
function pairStatsPage(params, tab, sw) { // Records: the Time filter only
  const pair = [...PAIR];
  view.innerHTML = `${pageHead(tt("Statistics"), timeBadge(params) + (tab === "records" ? "" : typeBadge(params)), sw)}
    <div class="ps-page">
      <div class="ps-names">${pair.map((id, k) => (k ? `<span>${avatar(person(id), 26)}${esc(personLabel(id))}</span>` : `<span>${esc(personLabel(id))}${avatar(person(id), 26)}</span>`)).join("")}</div>
      <div data-ps><div class="page-loader">${loaderHtml()}</div></div>
    </div>`;
  const head = view.querySelector(".page-head");
  bindBadges(head);
  bindFilterBadges(head, "#/stats", { ...params, tab }, { allTime: "all" });
  return { pair, head, box: view.querySelector("[data-ps]") };
}
// A card with a half for each person; icon: a metric's name or the icon itself; `tip` explains the title.
function pairCard(pair, icon, title, badges = "", tip = "") {
  const card = document.createElement("div");
  card.className = "card ps-card";
  card.innerHTML = `<div class="card-head"><h3 class="chart-title"${tip ? ` data-tip="${esc(tip)}"` : ""}>${icon.startsWith("<") ? icon : metricIcon(icon, 18)}<span>${title}</span></h3><span class="spacer"></span>
      ${badges ? `<div class="badges">${badges}</div>` : ""}</div>
    <div class="ps-two">${pair.map((id) => `<div><div class="ps-who">${personTag(id)}</div><div data-half></div></div>`).join("")}</div>`;
  return card;
}

async function renderPairStats(params, sw) {
  const { pair, box } = pairStatsPage(params, "years", sw);
  const of = (load) => Promise.all(pair.map(load));
  const [totals, weeks, months] = await Promise.all([
    of((id) => api("stats/totals?" + new URLSearchParams({ person: id, by: "year", by_group: 1, ...filterQuery(params) }))),
    of((id) => yearCharts(params, "week", id)), of((id) => yearCharts(params, "month", id))]);
  STAT_CHARTS.forEach((c) => c?.destroy?.());
  STAT_CHARTS = [];
  if (!box.isConnected) return;
  if (!weeks.some(Boolean)) { box.innerHTML = `<div class="card ps-none">${hint(tt("No activities match the filters."))}</div>`; return; }
  box.innerHTML = `<div class="card ps-card" data-ps-bars></div><div data-ps-charts></div>`;
  pairBars(box.querySelector("[data-ps-bars]"), pair, totals.map((t) => t.by_group));
  pairCharts(box.querySelector("[data-ps-charts]"), pair, weeks, months);
}

// The choice badges in a card's head: [name, label, options, value, on choose].
function pairPicks(el, picks) {
  bindBadges(el);
  for (const [name, set] of picks) el.querySelectorAll(`[data-pick="${name}"]`).forEach((b) => b.onclick = () => { document.onclick?.(); set(b.dataset.value); });
}
const pairPickBadge = (name, label, options, value) => badgeHtml(name, label, options.find(([k]) => k === value)[1],
  { right: true, panel: `<div class="opt-panel">${pickList(name, options, value)}</div>` });

function pairBars(el, pair, rows) {
  const by = PS_BY.some(([k]) => k === TAB.psBy) ? TAB.psBy : PS_BY[0][0]; // both kept while on the tab
  const [key, title, unit, conv, icon] = psMetrics().find(([k]) => k === TAB.psMetric) || YEAR_BARS[0];
  // Total: a year a row, its bar split as the columns of Compare years (running at the line)
  const partOf = (g) => (BAR_PARTS.some(([p]) => p === g) ? g : "other");
  const total = {};
  for (const r of rows.flat()) total[r.category] = (total[r.category] || 0) + conv(r[key] || 0);
  const ranked = Object.keys(total).filter((g) => g !== "other" && total[g] >= 0.5).sort((a, b) => total[b] - total[a]);
  const main = ranked.slice(0, PS_GROUPS);
  const groups = Object.keys(total).some((g) => !main.includes(g) && total[g] >= 0.5) ? [...main, "other"] : main;
  const val = (k, y, g) => conv(rows[k].reduce((s, r) => s + (r.period === y && (main.includes(r.category) ? r.category : "other") === g ? r[key] || 0 : 0), 0));
  const years = [...new Set(rows.flat().map((r) => r.period))].sort().reverse();
  const sumOf = (k, y, part = null) => conv(rows[k].reduce((s, r) => s + (r.period === y && (!part || partOf(r.category) === part) ? r[key] || 0 : 0), 0));
  const max = by === "total" ? Math.max(1e-9, ...years.flatMap((y) => [sumOf(0, y), sumOf(1, y)])) : Math.max(1e-9, ...groups.flatMap((g) => years.flatMap((y) => [val(0, y, g), val(1, y, g)])));
  const fmt = (v) => (v ? `${num(v, (unit === "km" || unit === "h") && v < 10 ? 1 : 0)}${unit ? ` ${unit}` : ""}` : "–");
  const name = (g) => (g === "other" ? tt("Other") : groupLabel(g));
  const line = (y, g = null) => {
    const v = g ? [val(0, y, g), val(1, y, g)] : [sumOf(0, y), sumOf(1, y)];
    if (Math.max(...v) < 0.05) return "";
    const label = by === "year" ? groupIcon(g, 15) : y;
    const parts = g ? [] : BAR_PARTS.map(([p, t, shade]) => ({ t, shade, v: [sumOf(0, y, p), sumOf(1, y, p)] })).filter((p) => Math.max(...p.v) >= 0.05);
    // one tooltip for both, its divider on the line
    const tip = `<div class="ps-tip"><b>${g ? `${esc(name(g))} ${y}` : y}</b>${v.map((x, k) => `<div><span>${esc(personLabel(pair[k]))}</span><b>${fmt(x)}</b>${
      parts.map((p) => `<span>${p.t} <b>${fmt(p.v[k])}</b>${p.v[k] ? ` · ${num((p.v[k] / x) * 100)}%` : ""}</span>`).join("")}</div>`).join("")}</div>`;
    return `<div class="ps-row" data-tip-at="center" data-tip-html="${esc(tip)}">${v.map((x, k) => `<div class="ps-side">
        <i class="${g ? "" : "parts"}" style="min-width:${x ? 3 : 0}px;width:calc((100% - var(--ps-room)) * ${(x / max).toFixed(4)});--c:${pairColor(pair[k])}">${
          parts.filter((p) => p.v[k]).map((p) => `<u style="flex-grow:${(p.v[k] / x).toFixed(4)};--p:${p.shade}%"></u>`).join("")}</i><b class="${x ? "" : "none"}">${fmt(x)}</b><span>${label}</span></div>`).join("")}</div>`;
  };
  const clusters = by === "total" ? [["", years.map((y) => line(y))]] : by === "group" ? groups.map((g) => [`${groupIcon(g, 18)}${esc(name(g))}`, years.map((y) => line(y, g))])
    : years.map((y) => [y, groups.map((g) => line(y, g))]);
  el.innerHTML = `<div class="card-head"><h3 class="chart-title">${metricIcon(icon, 18)}<span>${tt("{0} per year", tt(title))}</span></h3><span class="spacer"></span>
      <div class="badges">${pairPickBadge("ps-by", tt("Group by"), PS_BY, by)}${pairPickBadge("ps-metric", tt("Data"), psMetrics().map(([k, t]) => [k, t]), key)}</div></div>
    <div class="ps-bars">${clusters.map(([t, lines]) => (lines.some(Boolean) ? `${t ? `<div class="ps-head"><span>${t}</span></div>` : ""}${lines.join("")}` : "")).join("") || `<div class="ps-none">${hint(tt("None of it in this time."))}</div>`}</div>`;
  const redraw = () => pairBars(el, pair, rows);
  pairPicks(el, [["ps-by", (v) => { TAB.psBy = v; redraw(); }], ["ps-metric", (v) => { TAB.psMetric = v; redraw(); }]]);
}

// The month most of week k of year y lies in (null: the year has no such week).
function weekMonth(y, k) {
  const [a, b] = weekSpan(+y, k).map(dayMs);
  return a > b ? null : new Date((a + b) / 2).getUTCMonth() + 1;
}

// The charts of Compare years, one of each person in a card, on one scale; a click on a year's
// pill hides the year on all of them. Hovering a point shows the same week or month of that
// year on the other three: a week its month, a month its last week.
function pairCharts(el, pair, weeks, months) {
  STAT_CHARTS.forEach((c) => c?.destroy?.());
  STAT_CHARTS = [];
  const metrics = STAT_METRICS.filter(([k]) => months.some((b) => b?.series.some((s) => s.key === k)));
  const metric = metrics.find(([k]) => k === TAB.statMetric) || metrics[0];
  const shared = {}; // one y axis width and one pill column: the two halves mirror each other
  const onToggle = (label, off) => STAT_CHARTS.forEach((c) => c.toggleLine(label, off));
  const linked = []; // { chart, kind, lines }
  const onFocus = (from) => (f) => {
    const { kind } = linked.find((x) => x.key === from);
    let other = null; // the same time on the charts with the other x axis
    if (f && kind === "week") other = weekMonth(f.label, f.i + 1) - 1;
    else if (f) {
      const inMonth = [...Array(53)].map((_, k) => k).filter((k) => weekMonth(f.label, k + 1) === f.i + 1);
      const filled = linked.flatMap((x) => (x.kind === "week" ? x.lines.filter((l) => l.label === f.label) : []));
      other = inMonth.findLast((k) => filled.some((l) => l.values[k] != null)) ?? inMonth[inMonth.length - 1];
    }
    for (const x of linked) if (x.key !== from) x.chart.follow(f && { label: f.label, i: x.kind === kind ? f.i : other });
  };
  el.innerHTML = "";
  [[weeks, `${metric[0]}-cum`], [months, metric[0]]].forEach(([builds, key], n) => {
    const found = builds.map((b) => b?.series.find((s) => s.key === key));
    const first = found.find(Boolean);
    if (!first) return;
    const top = Math.max(0, ...found.flatMap((s) => s?.lines.flatMap((l) => l.values) || []).filter((v) => v != null));
    const card = el.appendChild(pairCard(pair, first.icon, first.title, n ? "" : pairPickBadge("stat-metric", tt("Data"), metrics.map(([k, t]) => [k, t]), metric[0])));
    const groups = [];
    card.querySelectorAll("[data-half]").forEach((half, k) => {
      if (found[k]) {
        const own = `${n}-${k}`;
        const chart = chartGroup(half, { ...builds[k], series: [{ ...found[k], yMax: top * 1.06 || 1, padRight: 8 }], onToggle, onFocus: onFocus(own), shared });
        groups.push(chart);
        linked.push({ key: own, chart, kind: builds[k].kind, lines: found[k].lines });
      } else half.innerHTML = hint(tt("No data in this time."));
    });
    STAT_CHARTS.push(...groups);
    cardResize(card, () => groups[0].height, (h) => groups.forEach((g) => g.setHeight(h)), 120, 640); // one grip for both
  });
  pairPicks(el, [["stat-metric", (v) => { TAB.statMetric = v; pairCharts(el, pair, weeks, months); }]]);
  STAT_CHARTS.forEach((c) => c.realign());
}

// Timeline of two: the charts of Timeline (training.js), one of each person in a card on one
// scale, the same type or country in the same colour on both sides. Hovering an hour, a day, a
// type, a country or a distance shows the same one at the other person; on the points chart the
// same date. Left out: the summary strip, weather, temperature and Explorer tiles.
async function renderPairTimeline(params, sw) {
  const { pair, box } = pairStatsPage(params, "timeline", sw);
  const of = (load) => Promise.all(pair.map(load));
  const [data, badges] = await Promise.all([
    of((id) => api("stats/activities?" + new URLSearchParams({ person: id, ...filterQuery(params) }))),
    of((id) => api("stats/badges?" + new URLSearchParams({ person: id })))]);
  STAT_CHARTS.forEach((c) => c?.destroy?.());
  STAT_CHARTS = [];
  if (!box.isConnected) return;
  const acts = data.map((d) => d.items.map((r) => Object.fromEntries(d.fields.map((f, i) => [f, r[i]]))));
  if (!acts.some((l) => l.length)) { box.innerHTML = `<div class="card ps-none">${hint(tt("No activities match the filters."))}</div>`; return; }
  tlDefaults();
  box.innerHTML = `<div data-ps-charts><div data-pt-cards></div><div data-pt-points></div></div>`;
  const cards = box.querySelector("[data-pt-cards]"), points = box.querySelector("[data-pt-points]");
  const onFoot = acts.flat().every((a) => ON_FOOT.has(a.group));
  const draw = () => {
    cards.innerHTML = "";
    const add = (key, title, icon, tip, kinds, two, extra = "") => {
      const kind = TAB.tlKind[key];
      const card = cards.appendChild(pairCard(pair, icon, title, extra + tlKindSwitch(key, kinds), tip));
      const most = Math.max(...two.flatMap((d) => d.items.map((i) => i.value))), height = Math.max(...two.map((d) => pieHeight(d.items)));
      card.querySelectorAll("[data-half]").forEach((half, k) => {
        const W = Math.round(half.clientWidth) || 480;
        half.innerHTML = !acts[k].length ? hint(tt("No data in this time.")) : !two[k].items.some((i) => i.value) ? hint(tt("Nothing to show.")) : kind === "pie" ? tlPie({ ...two[k], height }, W) : tlBars({ ...two[k], most }, false, W);
      });
      pairHover(card);
      card.querySelectorAll(`[data-switch="tl-kind-${key}"]`).forEach((b) => b.onclick = () => { TAB.tlKind[key] = b.dataset.value; draw(); }); // this card only
    };
    const shares = (key, two, xTitle) => pairShares(two, TAB.tlKind[key] === "pie").map((d) => ({ ...d, xTitle }));
    add("hours", tt("Time of day"), "timer_time", tt("Activities going on in each hour (an activity counts in every hour it spans)"), DIST_CHOICES,
      acts.map((l) => ({ ...tlHours(l, onFoot), xTitle: tt("Hour") })));
    add("days", tt("Day of the week"), "date", tt("Activities by the day they started"), DIST_CHOICES, acts.map((l) => ({ ...tlDays(l, onFoot), xTitle: tt("Day") })));
    add("types", tt("Activity types"), "type", tt("Activities per type"), SHARE_CHOICES, shares("types", acts.map(tlTypes), tt("Type")));
    add("countries", tt("Countries"), "route", tt("Activities per country of the route. Indoor: without a route (treadmill, trainer). Virtual excluded: the virtual ones are not counted."),
      SHARE_CHOICES, shares("countries", acts.map((l, k) => tlCountries(l, data[k].countries, TAB.tlVirtual === "in")), tt("Country")),
      pairPickBadge("tl-virtual", tt("Virtual"), [["in", tt("Included")], ["out", tt("Excluded")]], TAB.tlVirtual));
    const dist = acts.map((l) => tlDistSections(l, acts.flat()));
    if (dist[0].length) {
      const card = cards.appendChild(pairCard(pair, "distance_total", tt("Distance breakdown"), "", DIST_TIP));
      card.querySelectorAll("[data-half]").forEach((half, k) => { half.innerHTML = tlTables(dist[k]); });
      pairHover(card);
    }
    pairPicks(cards, [["tl-virtual", (v) => { TAB.tlVirtual = v; draw(); }]]);
  };
  draw();
  pairPoints(points, pair, badges, params);
}

// Types or countries of both: one colour for each on both sides (ranked by the two together);
// as columns also the same order, with the ones a person does not have at 0.
function pairShares(two, pie) {
  const total = new Map();
  for (const i of two.flatMap((d) => d.items)) total.set(i.label, (total.get(i.label) || 0) + i.value);
  const order = [...total.keys()].sort((a, b) => total.get(b) - total.get(a));
  const paint = (i) => ({ ...i, color: shareColor(order.indexOf(i.label)) });
  return two.map((d) => ({ ...d, items: pie ? d.items.map(paint)
    : order.map((label) => paint(d.items.find((i) => i.label === label) || { label, value: 0, tip: tlTip(label, 0, []) })) }));
}

// Hovering a column, slice or row marks the same one in the other half, with its own tooltip.
function pairHover(card) {
  const halves = [...card.querySelectorAll("[data-half]")];
  const tip = card.appendChild(Object.assign(document.createElement("div"), { className: "tb-tip", hidden: true }));
  const clear = () => {
    tip.hidden = true;
    card.querySelectorAll(".ps-on, .ps-mark").forEach((e) => e.classList.remove("ps-on", "ps-mark"));
  };
  card.onmouseleave = clear;
  card.onmouseover = (e) => {
    clear();
    const item = e.target.closest("[data-item]"), half = item?.closest("[data-half]");
    const twin = half && [...halves.find((h) => h !== half).querySelectorAll("[data-item]")].find((t) => t.dataset.item === item.dataset.item);
    if (!twin) return;
    twin.classList.add("ps-on");
    twin.closest("svg")?.classList.add("ps-mark");
    if (!twin.dataset.tipHtml) return;
    tip.innerHTML = twin.dataset.tipHtml; // placed as the tooltip of the hovered one (charts.js)
    tip.hidden = false;
    const r = twin.getBoundingClientRect();
    tip.style.left = `${Math.min(innerWidth - 290, Math.max(8, r.left))}px`;
    tip.style.top = `${r.bottom + 6}px`;
  };
}

// Garmin points (or badges) so far of both, week by week, on the same dates and one scale.
function pairPoints(el, pair, data, params) {
  STAT_CHARTS.forEach((c) => c?.destroy?.());
  STAT_CHARTS = [];
  el.innerHTML = "";
  const since = data.filter((d) => d.days.length).map((d) => d.days[0][0]).sort()[0];
  if (!since) return;
  const builds = data.map((d) => (d.days.length ? badgeChart(d, params, "week", since) : null));
  const own = builds.map((b) => b?.series[0]), one = own.find(Boolean), values = own.flatMap((s) => s?.values || []);
  const card = el.appendChild(pairCard(pair, one.icon, one.title, badgeSwitch(), one.tip));
  const shared = {}, groups = [];
  const lo = Math.min(...values), hi = Math.max(...values);
  const range = { yMin: lo, yMax: hi + ((hi - lo) * 0.06 || 1) };
  let leading = false; // the other chart follows: what it reports is not sent back
  card.querySelectorAll("[data-half]").forEach((half, k) => {
    if (!own[k]) { half.innerHTML = hint(tt("No data in this time.")); return; }
    groups[k] = chartGroup(half, { ...builds[k], series: [{ ...own[k], ...range }], shared, onHover: (i) => {
      if (leading) return;
      leading = true;
      groups[1 - k]?.follow(i == null ? null : { i });
      leading = false;
    } });
  });
  STAT_CHARTS = groups.filter(Boolean);
  cardResize(card, () => STAT_CHARTS[0].height, (h) => STAT_CHARTS.forEach((c) => c.setHeight(h)), 120, 640); // one grip for both
  card.querySelectorAll('[data-switch="tl-badges"]').forEach((b) => b.onclick = () => { TAB.tlBadges = b.dataset.value; pairPoints(el, pair, data, params); });
  STAT_CHARTS.forEach((c) => c.realign());
}

// Records of two: the tables and curves of Records (training.js) under each other, each table
// followed by its curve, with the same rows on both sides ("–" where a person has no result) and
// the curves on one scale. Hovering a row or a point of a curve shows the same one everywhere:
// the rows of both tables and the points of both curves.
async function renderPairRecords(params, sw) {
  const { pair, box } = pairStatsPage(params, "records", sw);
  const tq = Object.fromEntries(Object.entries(filterQuery(params)).filter(([k]) => ["from", "to", "last", "years"].includes(k)));
  const data = await Promise.all(pair.map((id) => api("stats/records?" + new URLSearchParams({ person: id, ...tq }))));
  RECORD_CHARTS.forEach((c) => c?.destroy());
  RECORD_CHARTS = [];
  if (!box.isConnected) return;
  for (const group of ["run", "ride", "walk", "segments"]) pairRecordRows(data, group);
  const label = timeLabel(params), sets = data.map((d) => recordTiles(d, label)), period = recordPeriod(sets[0].filtered, label);
  const curves = sets.map((s, k) => recordCurves(s, data[k].critical, label));
  box.innerHTML = `<div data-ps-charts class="ps-rec"></div>`;
  const page = box.firstElementChild, charts = {}; // charts: key -> [first person's curve, second's]
  // the row and the points of a key on both sides; null clears
  let busy = false; // a curve told to show a point reports it as hovered
  const light = (key, at, from = null) => {
    if (busy) return;
    busy = true;
    page.querySelectorAll(`.effort[data-curve="${key}"]`).forEach((r) => r.classList.toggle("hot", at != null && Number(r.dataset.key) === at));
    charts[key]?.forEach((c, k) => { if (k !== from) c?.show(at); });
    busy = false;
  };
  const add = (icon, title, tip) => {
    const card = page.appendChild(pairCard(pair, icon, title, "", tip));
    card.classList.add("rec-tile");
    return [card, [...card.querySelectorAll("[data-half]")]];
  };
  const curve = (key, title, icon) => {
    const opts = curves.map((c) => c[key]), points = opts.flatMap((o) => o.points);
    const values = points.flatMap((p) => [p.value, p.compare]).filter((v) => v != null);
    if (opts[0].points.length < 2 || !values.length) return;
    const all = [...values, ...opts.map((o) => o.level?.value).filter((v) => v != null)];
    const [, halves] = add(icon, title, "");
    charts[key] = halves.map((half, k) => {
      half.innerHTML = `<div class="curve-box"></div>${criticalRow(key, data[k].critical, period)}`;
      const el = half.firstElementChild;
      const c = curveChart(el, { ...opts[k], span: [Math.min(...all), Math.max(...all)], onHover: (p) => light(key, p ? p.key : null, k) });
      if (!c) half.innerHTML = hint(tt("No data in this time."));
      return c;
    });
    RECORD_CHARTS.push(...charts[key].filter(Boolean));
  };
  const table = (key) => {
    const [icon, title, tip, rows] = sets[0].tables[key];
    if (!rows.length) return;
    const [card, halves] = add(icon, title, key === "segments" ? tt("Every segment one of them has an effort on: the fastest times") : tip);
    halves.forEach((half, k) => { half.innerHTML = sets[k].table(sets[k].tables[key][3]); });
    const lists = halves.map((half) => half.querySelector(".rec-efforts")); // too wide for a half: both scroll together
    lists.forEach((l, k) => { l.onscroll = () => { lists[1 - k].scrollLeft = l.scrollLeft; }; });
    pairHover(card);
  };
  table("run"); curve("run", tt("Running speed curve"), "speed");
  table("power"); curve("power", tt("Power curve"), "power");
  table("ride"); curve("ride", tt("Cycling speed curve"), "speed");
  ["virtual", "walk", "segments"].forEach(table);
  if (!page.children.length) { box.innerHTML = `<div class="card ps-none">${hint(tt("No runs or rides with records yet."))}</div>`; return; }
  fitRecordTables(page, false, page.querySelector("[data-half]").clientWidth);
  page.querySelectorAll(".effort[data-curve]").forEach((r) => {
    r.addEventListener("mouseenter", () => light(r.dataset.curve, Number(r.dataset.key)));
    r.addEventListener("mouseleave", () => light(r.dataset.curve, null));
  });
}

// The records of a group in both answers: what only one person has is added empty to the other,
// in one order (recordTiles sorts the sports; the segments go by name).
function pairRecordRows(data, group) {
  const all = new Map();
  for (const e of data.flatMap((d) => d[group] || [])) if (!all.has(recordId(e))) all.set(recordId(e), { ...e, ever: [], range: null });
  const ids = [...all.keys()];
  if (group === "segments") ids.sort((a, b) => (all.get(a).segment.name || "").localeCompare(all.get(b).segment.name || ""));
  for (const d of data) {
    const own = new Map((d[group] || []).map((e) => [recordId(e), e]));
    d[group] = ids.map((id) => own.get(id) || all.get(id));
  }
}
