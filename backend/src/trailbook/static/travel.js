// Travels (Google Maps Timeline, travel.py): the tab's Overview, List and one day, and what
// Map and Statistics › Records take from it. Shown only for a person with such data.

// [key, label, colour], in the order of the stacks and legends. A way of travel has this one
// colour and this one icon everywhere.
// "transit" is bus, train, tram, subway and ferry together, "foot" walking, running and skiing
// (overviews, map, records); the page of a day shows each of them.
const TR_MODES = [["car", tt("Car"), "#5b8def"], ["motorcycle", tt("Motorcycle"), "#c2552f"], ["transit", tt("Public transport"), "#e0ac1f"],
  ["bus", tt("Bus"), "#e0ac1f"], ["train", tt("Train"), "#a87708"], ["tram", tt("Tram"), "#f2cb45"], ["subway", tt("Subway"), "#c99200"], ["ferry", tt("Ferry"), "#8c7a24"],
  ["flight", tt("Flight"), "#e5546c"], ["cycle", tt("Cycling"), "#c06bd0"], ["foot", tt("On foot"), "#3f9f5f"],
  ["walk", tt("Walking"), "#3f9f5f"], ["run", tt("Running"), "#f08c2e"], ["ski", tt("Skiing"), "#6cc4e8"], ["other", tt("Other"), "#8d99ae"]];
const trMode = (k) => TR_MODES.find(([m]) => m === k) || TR_MODES[TR_MODES.length - 1];
const trLabel = (k) => trMode(k)[1];
const trColor = (k) => trMode(k)[2];
const TR_PARTS = [["home", tt("Home"), "#7a9cc6"], ["work", tt("Work"), "#b5a33b"], ["other", tt("Other places"), "#c98a68"], ["move", tt("On the way"), "#2fa4a0"]];
const PLANE = "M21 15.5v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0v5l-8 5v2l8-2.5v5l-2 1.5v1.5l3.5-1 3.5 1v-1.5l-2-1.5v-5z";

// walking, running, cycling, skiing: the activities' own icons; the vehicles drawn to match
const TR_SPORT_ICON = { foot: "walk", walk: "walk", run: "run", cycle: "ride", ski: "ski_alpine" };
const trWheels = `<circle cx="7.5" cy="17.5" r="2"/><circle cx="16.5" cy="17.5" r="2"/>`;
const TR_DRAWN = {
  car: `<path d="M4 17v-4.5L6.2 7h11.6l2.2 5.5V17H4ZM4 12.5h16"/>${trWheels}`,
  motorcycle: `<circle cx="5.5" cy="16" r="3.3"/><circle cx="18.5" cy="16" r="3.3"/><path d="M5.5 16 10 10.5h5l3.5 5.5M13 7h3l2 5M8 10h5"/>`,
  transit: `<rect x="4" y="4" width="16" height="13" rx="2.5"/><path d="M4 11h16M12 4v7"/>${trWheels}`,
  bus: `<rect x="4" y="4" width="16" height="13" rx="2.5"/><path d="M4 11h16M12 4v7"/>${trWheels}`,
  train: `<rect x="5" y="3" width="14" height="14" rx="3"/><path d="M5 10h14M8.5 21l1.5-4M15.5 21 14 17M9 13.5h.01M15 13.5h.01"/>`,
  tram: `<rect x="6" y="6" width="12" height="12" rx="2.5"/><path d="M9 2h6M12 2v4M6 12h12M9 21l1-3M15 21l-1-3"/>`,
  subway: `<path d="M3 21V11a9 9 0 0 1 18 0v10"/><rect x="7.5" y="9" width="9" height="9" rx="2"/><path d="M7.5 13.5h9M9.5 21l1-3M14.5 21l-1-3"/>`,
  ferry: `<path d="M5 15 4 10.5 12 8l8 2.5-1 4.5M8 9V5h8v4M12 8v8M3 19c2 0 2-1.5 4.5-1.5S10 19 12 19s2-1.5 4.5-1.5S19 19 21 19"/>`,
  other: `<circle cx="12" cy="12" r="8.5"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .8-1 1.7M12 16.5h.01"/>`,
};
const trIcon = (k, size = 16) => `<span class="tr-ico" style="color:${trColor(k)}">${TR_SPORT_ICON[k] ? typeIcon(TR_SPORT_ICON[k], size)
  : `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true">${k === "flight" ? `<path d="${PLANE}" fill="currentColor"/>`
    : `<g fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${TR_DRAWN[k] || TR_DRAWN.other}</g>`}</svg>`}</span>`;

// Route widths over the zoom: a little thicker when zoomed out, flights much thinner (their
// long straight lines would cover everything else).
const trLineWidth = (w) => {
  const f = ["match", ["coalesce", ["get", "mode"], ""], "flight", 0.35, 1];
  return ["interpolate", ["linear"], ["zoom"], ...[[3, 1.12], [6, 1.08], [9, 1.04], [13, 1], [16, 2]].flatMap(([z, k]) => [z, ["*", w * k, f]])];
};

const hasTravel = () => !!(CURRENT && CURRENT !== "all" && person(CURRENT)?.travel);
const trKm = (m) => `${num(m / 1000, 2)} km`;
const trShare = (v, total) => `${num(total ? (v / total) * 100 : 0, 1)} %`;
const trDayHref = (day) => `#/travels/day/${day}`;
// the distance of a day or column: flights apart (their kilometres would hide everything else)
const trGround = (m) => Object.entries(m).reduce((a, [k, v]) => a + (k === "flight" ? 0 : v[0]), 0);
const trTime = (d) => Object.values(d.m).reduce((a, v) => a + v[1], 0);
const trAdd = (days) => {
  const out = {};
  for (const d of days) for (const [k, v] of Object.entries(d.m)) {
    const t = (out[k] ??= [0, 0, 0]);
    v.forEach((x, i) => { t[i] += x; });
  }
  return out;
};

// The query of the travel endpoints: the shared time filter and the ways of travel.
function trQuery(params) {
  const q = { person: CURRENT };
  for (const k of ["from", "to", "last", "years", "modes"]) if (params[k]) q[k] = params[k];
  return new URLSearchParams(q);
}

// The Time badge over the travel data. Without a choice: the last 6 months that have data.
function trTimeBadge(params, data) {
  TIME_RANGE = { first: data.first, last: data.last, years: data.years };
  return timeBadge(timeActive(params) ? params : { ...params, last: "6m" }, { available: true });
}

// Type (Travel map): as the Type filter of activities - grouped, with counts, everything ticked
// until something is chosen, so leaving one way out is one click.
const TR_GROUPS = [["active", tt("Active"), ["foot", "cycle"]], ["road", tt("Vehicles"), ["car", "motorcycle", "transit"]],
  ["far", tt("Air"), ["flight"]], ["rest", tt("Other"), ["other"]]];

// `counts`: {way: trips}, the ways the person has.
function trModeBadge(params, counts) {
  const sel = new Set((params.modes || "").split(",").filter(Boolean));
  const groups = TR_GROUPS.map(([key, title, modes]) => {
    const have = modes.filter((k) => counts[k] || sel.has(k));
    if (!have.length) return "";
    const head = have.length > 1
      ? `<label class="tyf-head"><input type="checkbox" data-trf-all="${key}"><span>${title}</span><small>${num(have.reduce((t, k) => t + (counts[k] || 0), 0))}</small></label>`
      : `<div class="tyf-head plain"><span>${title}</span></div>`;
    return `<div class="tyf-group" data-trf-g="${key}">${head}${have.map((k) =>
      `<label class="tyf-item"><input type="checkbox" data-trf="${k}" ${!sel.size || sel.has(k) ? "checked" : ""}>${trIcon(k)}<span>${trLabel(k)}</span><small>${num(counts[k] || 0)}</small></label>`).join("")}</div>`;
  }).join("");
  const label = !sel.size ? tt("All") : sel.size <= 2 ? [...sel].map(trLabel).join(", ") : tt("{0} types", num(sel.size));
  return badgeHtml("trmodes", tt("Type"), label, { panel: `<div class="tyf trf"><div class="tyf-list">${groups}</div>${filterActions("travel", sel.size > 0)}</div>`, on: sel.size > 0 });
}

function bindTrPanel(root) {
  const box = root.querySelector(".trf");
  if (!box) return null;
  const inGroup = (key) => [...box.querySelectorAll(`[data-trf-g="${key}"] [data-trf]`)];
  const sync = () => box.querySelectorAll("[data-trf-all]").forEach((all) => {
    const items = inGroup(all.dataset.trfAll), on = items.filter((i) => i.checked).length;
    all.checked = on === items.length;
    all.indeterminate = on > 0 && on < items.length;
  });
  box.addEventListener("change", (e) => {
    if (e.target.dataset.trfAll) inGroup(e.target.dataset.trfAll).forEach((i) => { i.checked = e.target.checked; });
    sync();
  });
  sync();
  return () => {
    const all = [...box.querySelectorAll("[data-trf]")], on = all.filter((i) => i.checked).map((i) => i.dataset.trf);
    return { modes: on.length === all.length ? "" : on.join(",") };
  };
}

// A route cut where two points lie far apart (nothing recorded between them), for the tiles.
const TR_GAP_KM = 2;
function trParts(coords) {
  const parts = [[coords[0]]];
  for (let i = 1; i < coords.length; i++) {
    const [x1, y1] = coords[i - 1], [x2, y2] = coords[i];
    const far = Math.hypot((x2 - x1) * Math.cos((y1 * Math.PI) / 180), y2 - y1) * 111 > TR_GAP_KM;
    if (far) parts.push([]);
    parts[parts.length - 1].push(coords[i]);
  }
  return parts;
}

// Moves as the Map tab's tracks.
const trTracks = (items) => items.map((t) => ({ ...t, id: `t${t.id}`, travel: true, coords: lonLat(t.polyline), color: trColor(t.mode),
  activity_type: t.mode, person_id: CURRENT, time_s: t.seconds, ascent_m: 0 }));

const trVisitedItems = (v) => [
  [tt("UN countries"), tt("{0} of {1}", num(v.countries.length), num(v.un_countries)), v.countries.map(countryName).join(", ")],
  [tt("World regions"), tt("{0} of {1}", num(v.regions.length), num(v.un_regions)), v.regions.map((r) => tt(r)).join(", ")],
].map(([label, value, list]) => [label, `<span data-tip="${esc(list || tt("None"))}">${value}</span>`, ""]);

// ---- charts -----------------------------------------------------------------------------
// Drawn as the app draws its own: the rings of Statistics › Timeline, the columns, grid and
// side pills of Sleep.

const trHead = (icon, title, tip = "") => `<div class="card-head"><h3 class="chart-title"${tip ? ` data-tip="${esc(tip)}"` : ""}>${metricIcon(icon, 18)}<span>${title}</span></h3></div>`;

const TR_CARD_H = 260;
// A label of a ring: the name (the longest countries shortened) and the share.
const TR_SHORT = { "United States of America": "USA", "United Kingdom": "UK", "United Arab Emirates": "UAE",
  "Bosnia and Herzegovina": "Bosnia & Herz.", "Dominican Republic": "Dominican Rep." };
const trShareText = (share) => `${num(share * 100, share < 0.01 ? 1 : 0)}%`;
const trPieLines = (item, share) => [TR_SHORT[item.label] || item.label, trShareText(share)];

const TR_LABEL_MIN = 0.005;
// The height the labels of a ring need: those of one side stand under each other (the sides as
// tlPie gives them: the biggest slice centred on the right).
function trPieHeight(items) {
  const total = items.reduce((t, i) => t + i.value, 0);
  const sides = [0, 0];
  let at = -Math.PI * ((items[0]?.value || 0) / total);
  for (const item of items) {
    const size = (2 * Math.PI * item.value) / total, share = item.value / total;
    if (share >= TR_LABEL_MIN) sides[Math.cos(at + size / 2) >= 0 ? 1 : 0] += 16;
    at += size;
  }
  return Math.max(TR_CARD_H, ...sides.map((h) => h + 10));
}

// A ring of Statistics › Timeline, as large as its card allows beside the labels: the biggest
// slice first, none put together.
function trPie(el, items, middle, height) {
  if (!items.length) { el.innerHTML = hint(tt("Nothing in this period.")); return; }
  const W = Math.round(el.clientWidth) || 300;
  el.innerHTML = tlPie({ items, middle, radius: Math.round(Math.min(105, Math.max(52, (W - 164) / 2))), height, lines: trPieLines, inline: true, aside: true, labelMin: TR_LABEL_MIN }, W);
}

// One column cut into its parts, each named beside it with its share.
function trStack(el, items, height) {
  const total = items.reduce((t, i) => t + i.value, 0);
  if (!total) { el.innerHTML = hint(tt("Nothing in this period.")); return; }
  const W = Math.round(el.clientWidth) || 150, T = 6, ph = height - 2 * T, bw = 38, x = 2, lx = x + bw + 16;
  let y = T, bottom = 0;
  const parts = items.map((item) => {
    const h = (item.value / total) * ph, mid = y + h / 2;
    const part = { item, y, h, mid, at: Math.max(mid, bottom + 17) }; // names pushed apart
    y += h;
    bottom = part.at + 15;
    return part;
  });
  const over = bottom - (height - 2);
  if (over > 0) for (let i = parts.length - 1, limit = height - 17; i >= 0; i--, limit = parts[i + 1].at - 32) parts[i].at = Math.min(parts[i].at, limit);
  el.innerHTML = `<svg class="tl-svg tr-stack" width="${W}" height="${height}" viewBox="0 0 ${W} ${height}">${parts.map(({ item, y: top, h, mid, at }) =>
    `<rect x="${x}" y="${top.toFixed(1)}" width="${bw}" height="${Math.max(0.5, h - 1.5).toFixed(1)}" rx="3" class="tl-bar" style="--c:${muteDark(item.color)}" data-tip-html="${esc(item.tip)}"/>
    <path d="M${x + bw + 2} ${mid.toFixed(1)}L${lx - 3} ${at.toFixed(1)}" class="tl-leader"/>
    <text x="${lx}" y="${(at - 2).toFixed(1)}" class="tl-plab small" data-tip-html="${esc(item.tip)}">${esc(item.label)}<tspan x="${lx}" dy="13" class="tl-pval">${trShareText(item.value / total)}</tspan></text>`).join("")}</svg>`;
}

// A smooth line through points that never overshoots them: a monotone cubic.
function trSmooth(points) {
  const n = points.length;
  const slope = points.slice(1).map((p, i) => (p[1] - points[i][1]) / (p[0] - points[i][0]));
  const tangent = points.map((p, i) => (i === 0 ? slope[0] : i === n - 1 ? slope[n - 2]
    : slope[i - 1] * slope[i] <= 0 ? 0 : (2 * slope[i - 1] * slope[i]) / (slope[i - 1] + slope[i])));
  return points.slice(1).map((p, i) => {
    const q = points[i], dx = (p[0] - q[0]) / 3;
    return `C${(q[0] + dx).toFixed(1)},${(q[1] + tangent[i] * dx).toFixed(1)} ${(p[0] - dx).toFixed(1)},${(p[1] - tangent[i + 1] * dx).toFixed(1)} ${p[0].toFixed(1)},${p[1].toFixed(1)}`;
  }).join("");
}

// The day's 24 hours as bands flowing into each other: what each hour goes to, as shares.
function trHours(el, hours, height = TR_CARD_H) {
  const W = Math.round(el.clientWidth) || 440, H = height, L = 40, R = 8, T = 8, B = 18, pw = W - L - R, ph = H - T - B;
  const X = (h) => L + (h / 24) * pw, Y = (v) => T + ph * (1 - v / 100);
  const shares = hours.map((h) => { const total = TR_PARTS.reduce((a, [k]) => a + h[k], 0); return TR_PARTS.map(([k]) => (total ? (h[k] / total) * 100 : 0)); });
  // a point at the middle of each hour, the two ends meeting over midnight
  const xs = [0, ...shares.map((_, i) => i + 0.5), 24];
  const full = [shares[23].map((v, k) => (v + shares[0][k]) / 2), ...shares];
  full.push(full[0]);
  let below = xs.map(() => 0);
  const bands = TR_PARTS.map(([, , color], k) => {
    const above = below.map((v, i) => Math.min(100, v + full[i][k]));
    const top = xs.map((x, i) => [X(x), Y(above[i])]), base = xs.map((x, i) => [X(x), Y(below[i])]).reverse();
    below = above;
    // the lower edge is walked back mirrored, so both edges keep the same curve
    const back = trSmooth(base.map(([x, y]) => [-x, y])).replace(/(-?[\d.]+),/g, (_, x) => `${-x},`);
    return `<path d="M${top[0]}${trSmooth(top)}L${base[0]}${back}Z" fill="${muteDark(color)}" class="tr-band"/>`;
  }).join("");
  const grid = [0, 25, 50, 75, 100].map((v) => `<line x1="${L}" x2="${L + pw}" y1="${Y(v)}" y2="${Y(v)}" class="wb-row-line"/><text x="${L - 5}" y="${Y(v)}" class="wb-tick" text-anchor="end" dominant-baseline="central">${v}</text>`).join("");
  const hits = hours.map((_, i) => {
    const tip = [`<b>${i}:00 – ${i + 1}:00</b>`, ...TR_PARTS.map(([, l, c], k) => `<span class="tr-dot" style="--c:${c}"></span>${l} ${num(shares[i][k], 1)} %`)].join("\n");
    return `<rect x="${X(i).toFixed(1)}" y="${T}" width="${(pw / 24).toFixed(1)}" height="${ph}" class="tr-hit" data-tip-html="${esc(tip)}"/>`;
  }).join("");
  const ticks = [0, 6, 12, 18, 24].map((h) => `<text x="${X(h)}" y="${T + ph + 14}" class="wb-tick" text-anchor="${h === 24 ? "end" : h ? "middle" : "start"}">${h}:00</text>`).join("");
  el.innerHTML = `<svg class="wb-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${grid}${bands}<rect class="wb-frame" x="${L}" y="${T}" width="${pw}" height="${ph}"/>${ticks}
    <text class="wb-xtitle" transform="translate(10 ${T + ph / 2}) rotate(-90)" text-anchor="middle">${tt("Share of time (%)")}</text>${hits}</svg>`;
}

// The columns of the period: days while they fit (half a year on a wide screen), else weeks
// (from Monday), months, years.
function trColumns(days, from, to, max) {
  let { step, list } = slBuckets(from, to, Math.min(max, 153));
  if (step === 30 && list.length > max) {
    step = 365;
    list = [];
    for (let y = +from.slice(0, 4); y <= +to.slice(0, 4); y++) list.push({ from: `${y}-01-01`, to: `${y}-12-31` });
  }
  const cols = list.map((b) => {
    const inside = days.filter((d) => d.day >= b.from && d.day <= b.to);
    const label = step === 1 ? wbDayLabel(b.from) : step === 7 ? tt("Week {0} {1}", wbWeekNo(b.from), b.from.slice(0, 4))
      : step === 30 ? `${MONTHS[+b.from.slice(5, 7) - 1]} ${b.from.slice(0, 4)}` : b.from.slice(0, 4);
    return { ...b, label, days: inside, m: trAdd(inside) };
  });
  return { step, cols, unit: { 1: "day", 7: "week", 30: "month", 365: "year" }[step] };
}

const TR_COL_MIN = 4, TR_L = 48;

// Distance or time per column, stacked by the way of travel. By distance, flights are not
// stacked: a plane over the column with their number. Right: the key figures and a pill per way
// (pointing shows it alone, a click keeps it). on(days | null, mode | null): what is pointed at.
function trPerChart(card, days, from, to, byTime, height, on, zoom) {
  const plot = card.querySelector(".chart-plot-box");
  const W = Math.max(280, plot.clientWidth), H = height, B = 34, R = 6, pw = W - TR_L - R;
  const page = trColumns(days, from, to, Math.max(8, Math.floor(pw / TR_COL_MIN)));
  const n = page.cols.length, cw = pw / n, at = byTime ? 1 : 0, per = byTime ? 3600 : 1000;
  const stacked = (k) => byTime || k !== "flight";
  const sizeOf = (m) => TR_MODES.reduce((a, [k]) => a + (stacked(k) ? (m[k]?.[at] || 0) : 0), 0) / per;
  const top = Math.max(1, ...page.cols.map((c) => sizeOf(c.m))), step = niceStep(top / 6), max = top * 1.02;
  // above the frame: room for the planes, if any
  const T = !byTime && page.cols.some((c) => c.m.flight) ? 18 : 8, ph = H - T - B;
  const Y = (v) => T + ph - (v / max) * ph, fmt = (v) => (byTime ? durMin(v) : trKm(v));
  let body = "", year = null;
  for (let v = 0; v <= max; v += step) body += `<line class="wb-row-line" x1="${TR_L}" x2="${TR_L + pw}" y1="${Y(v)}" y2="${Y(v)}"/><text class="wb-tick" x="${TR_L - 5}" y="${Y(v)}" text-anchor="end" dominant-baseline="central">${num(v, step < 1 ? 1 : 0)}</text>`;
  const every = Math.max(1, Math.ceil((page.step === 1 ? 46 : 34) / cw));
  page.cols.forEach((c, i) => {
    const x = TR_L + i * cw, mid = x + cw / 2, bw = Math.max(1.5, Math.min(44, cw * 0.8));
    const flights = c.m.flight?.[2] || 0;
    const tip = [c.label, ...TR_MODES.filter(([k]) => c.m[k]).map(([k, l]) => `${l} ${fmt(c.m[k][at])}${k === "flight" ? ` · ${ttn(c.m[k][2], "{0} flight", "{0} flights", num(c.m[k][2]))}` : ""}`)].join("\n");
    let sum = 0, bars = "";
    for (const [k, , color] of TR_MODES) {
      const v = stacked(k) ? (c.m[k]?.[at] || 0) / per : 0;
      if (!v) continue;
      bars += `<rect data-part="${k}" x="${(mid - bw / 2).toFixed(2)}" y="${Y(sum + v).toFixed(1)}" width="${bw.toFixed(2)}" height="${Math.max(0.5, Y(sum) - Y(sum + v) - 0.6).toFixed(1)}" rx="1.5" fill="${muteDark(color)}"/>`;
      sum += v;
    }
    if (!byTime && flights) {
      const s = Math.max(9, Math.min(13, cw)), y = Math.max(2, Y(sum) - s - 2);
      bars += `<g data-part="flight" transform="translate(${(mid - s / 2).toFixed(1)} ${y.toFixed(1)}) scale(${s / 24})"><path d="${PLANE}" fill="${muteDark(trColor("flight"))}"/></g><text data-part="flight" class="tr-sub" x="${(mid + s / 2).toFixed(1)}" y="${(y + s + 1).toFixed(1)}">${num(flights)}</text>`;
    }
    body += `<g class="tr-col" data-i="${i}"><rect class="sl-hit" x="${x.toFixed(2)}" y="${T}" width="${cw.toFixed(2)}" height="${ph}"${c.days.length ? ` data-tip="${esc(tip)}"` : ""}/>${bars}</g>`;
    if ((n - 1 - i) % every === 0) {
      const text = page.step === 30 ? WB_MONTHS[+c.from.slice(5, 7) - 1] : page.step === 7 ? `${WEEK_W}${wbWeekNo(c.from)}` : page.step === 365 ? c.from.slice(0, 4) : slShort(c.from);
      body += `<text class="wb-tick" x="${mid.toFixed(1)}" y="${T + ph + 13}" text-anchor="middle">${text}</text>`;
      if (page.step > 1 && page.step < 365 && c.from.slice(0, 4) !== year) { year = c.from.slice(0, 4); body += `<text class="wb-tick" x="${mid.toFixed(1)}" y="${T + ph + 26}" text-anchor="middle">${year}</text>`; }
    }
  });
  const title = byTime ? tt("Time (h)") : tt("Distance (km)");
  plot.innerHTML = `<svg class="wb-svg sl-svg tr-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${body}<rect class="wb-frame" x="${TR_L}" y="${T}" width="${pw}" height="${ph}" pointer-events="none"/>
    <text class="wb-xtitle" transform="translate(10 ${T + ph / 2}) rotate(-90)" text-anchor="middle">${title}</text></svg>`;
  card.querySelector("h3 span").textContent = tt("{0} per {1}", byTime ? tt("Time") : tt("Distance"), tt(page.unit));

  const svgEl = plot.querySelector("svg");
  let pinned = card.trPinned || null;
  const mark = (set, mode = null, own = null) => {
    svgEl.classList.toggle("marking", !!set);
    svgEl.classList.toggle("only-mode", !!mode);
    svgEl.querySelectorAll(".tr-col").forEach((g) => g.classList.toggle("mark", !!set && page.cols[+g.dataset.i].days.some((d) => set.has(d.day))));
    svgEl.querySelectorAll("[data-part]").forEach((r) => r.classList.toggle("on", r.dataset.part === mode));
    on(set, mode, own);
  };
  const sums = trAdd(days);
  const total = days.reduce((a, d) => a + sizeOf(d.m), 0) * per;
  const best = days.reduce((b, d) => (!b || sizeOf(d.m) > sizeOf(b.m) ? d : b), null);
  const stats = [
    { label: tt("Total"), value: byTime ? durMin(total) : `${num(total / 1000)} km`, color: "#8d99ae", tip: byTime ? tt("Time on the way") : tt("Distance without flights") },
    { label: tt("Avg per day"), value: fmt(total / Math.max(1, days.length)), color: "#8d99ae", tip: tt("Over the days with data") },
    ...(best ? [{ label: tt("Max day"), value: fmt(sizeOf(best.m) * per), color: "#8d99ae", tip: wbDayLabel(best.day), set: new Set([best.day]) }] : []),
    ...TR_MODES.filter(([k]) => sums[k]).sort((a, b) => sums[a[0]][at] - sums[b[0]][at]).map(([k, label, color]) => ({ label, color, mode: k, set: new Set(days.filter((d) => d.m[k]).map((d) => d.day)),
      value: byTime ? durMin(sums[k][1]) : `${num(sums[k][0] / 1000, sums[k][0] < 10000 ? 1 : 0)} km`, tip: `${label}: ${trKm(sums[k][0])} · ${durMin(sums[k][1])} · ${ttn(sums[k][2], "{0} trip", "{0} trips", num(sums[k][2]))}` })),
  ];
  const kept = () => stats.find((s) => s.label === card.trPinned);
  const rest = () => mark(kept()?.set || null, kept()?.mode || null);
  plot.onmouseover = (e) => {
    const g = e.target.closest(".tr-col");
    if (g && page.cols[+g.dataset.i].days.length) mark(new Set(page.cols[+g.dataset.i].days.map((d) => d.day)));
  };
  plot.onmouseleave = rest;
  plot.onclick = (e) => {
    const g = e.target.closest(".tr-col");
    const c = g && page.cols[+g.dataset.i];
    if (!c?.days.length) return;
    // a day: its page; a longer column: its days to pick from
    if (page.step === 1) location.hash = trDayHref(c.from);
    else trDaysPopup(e, c, zoom);
  };
  const side = card.querySelector(".chart-stats");
  side.innerHTML = stats.map((s) => `<div class="chart-stat${s.label === pinned ? " pinned" : ""}" data-tip="${esc(s.tip)}"><span class="chart-stat-label">${s.label}</span><span class="chart-ribbon" style="--c:${s.color}">${s.value}</span></div>`).join("");
  [...side.children].forEach((el, i) => {
    const s = stats[i];
    if (!s.set) return;
    el.onmouseenter = () => mark(s.set, s.mode);
    el.onmouseleave = rest;
    el.onclick = () => {
      card.trPinned = card.trPinned === s.label ? null : s.label;
      [...side.children].forEach((x, j) => x.classList.toggle("pinned", stats[j].label === card.trPinned));
      rest();
    };
  });
  card.trShow = mark;
  card.trRest = rest;
  if (pinned) rest();
}

// The days of a column of weeks, months or years, each a link to its page.
function trDaysPopup(event, column, zoom) {
  document.querySelector(".tr-pop")?.remove();
  const pop = Object.assign(document.createElement("div"), { className: "tr-pop" });
  pop.innerHTML = `<header><b>${esc(column.label)}</b><button class="badge" data-zoom>${tt("Show on chart")}</button></header><div>${column.days.map((d) => `<a class="plain-link" href="${trDayHref(d.day)}"><span>${wbDayLabel(d.day)}</span>
    <span class="tr-ways">${TR_MODES.filter(([k]) => d.m[k]).map(([k]) => trIcon(k, 15)).join("")}</span><span>${trKm(trGround(d.m))}</span></a>`).join("")}</div>`;
  document.body.appendChild(pop);
  pop.querySelector("[data-zoom]").onclick = () => { pop.remove(); zoom(column); };
  const { width, height } = pop.getBoundingClientRect();
  pop.style.left = `${Math.max(8, Math.min(innerWidth - width - 8, event.clientX - width / 2))}px`;
  pop.style.top = `${Math.max(8, Math.min(innerHeight - height - 8, event.clientY + 12))}px`;
  const close = (e) => {
    if (e.type === "pointerdown" && pop.contains(e.target)) return;
    if (e.type === "keydown" && e.key !== "Escape") return;
    pop.remove();
    for (const type of ["pointerdown", "keydown", "hashchange", "scroll"]) removeEventListener(type, close, type === "pointerdown");
  };
  for (const type of ["pointerdown", "keydown", "hashchange", "scroll"]) addEventListener(type, close, type === "pointerdown");
}

// ---- maps -------------------------------------------------------------------------------

// Moves as lines in the colour of their way of travel, stays as dots.
async function trMap(id, moves, places) {
  const tracks = trTracks(moves);
  const points = places.map(([day, lat, lon, semantic]) => ({ day, lat, lon, semantic }));
  const all = [...tracks.map((t) => t.coords), points.map((p) => [p.lon, p.lat])].filter((c) => c.length);
  const map = await createMap(id, { ...loadMapSettings().map }, { bounds: boundsOf(all), reset: true });
  map.addSource("moves", { type: "geojson", data: { type: "FeatureCollection", features: tracks.map((t) => ({ type: "Feature",
    properties: { day: t.day, mode: t.mode, id: t.id, color: t.color }, geometry: { type: "LineString", coordinates: t.coords } })) } });
  map.addSource("places", { type: "geojson", data: { type: "FeatureCollection", features: points.map((p) => ({ type: "Feature",
    properties: { day: p.day }, geometry: { type: "Point", coordinates: [p.lon, p.lat] } })) } });
  map.addLayer({ id: "moves", type: "line", source: "moves", layout: { "line-join": "round", "line-cap": "round" },
    paint: { "line-color": ["get", "color"], "line-width": trLineWidth(2.5), "line-opacity": 0.85 } });
  map.addLayer({ id: "places", type: "circle", source: "places",
    paint: { "circle-radius": 3.5, "circle-color": "#ffffff", "circle-stroke-color": "#1b1e25", "circle-stroke-width": 1.5 } });
  // only what `test` (a MapLibre condition) picks stands out; null: everything
  map.trMark = (test) => {
    map.setPaintProperty("moves", "line-opacity", test ? ["case", test, 1, 0.07] : 0.85);
    map.setPaintProperty("places", "circle-opacity", test ? ["case", test, 1, 0.07] : 1);
    map.setPaintProperty("places", "circle-stroke-opacity", test ? ["case", test, 1, 0.07] : 1);
  };
  return map;
}

// The ways shown on a map: a small bar of icons over its top left corner.
const trLegend = (modes) => TR_MODES.filter(([k]) => modes.has(k)).map(([k, l]) => `<span data-mode="${k}" data-tip="${l}">${trIcon(k)}</span>`).join("");
const trMapBox = (id) => `<div class="route-wrap"><div id="${id}" class="map tr-map"></div><div class="route-overlays"><div class="tr-maplegend" data-trkey hidden></div></div></div>`;
function trShowLegend(root, modes) {
  const bar = root.querySelector("[data-trkey]");
  bar.innerHTML = trLegend(modes);
  bar.hidden = !modes.size;
}
// The map card's height is dragged at its bottom edge, kept while the app is open.
function trMapResize(id, key, map) {
  const el = document.getElementById(id);
  if (TAB[key]) { el.style.height = `${TAB[key]}px`; map.resize(); }
  cardResize(el.closest(".card"), () => el.offsetHeight, (h) => { TAB[key] = h; el.style.height = `${h}px`; map.resize(); }, 220, 1000);
}

// ---- pages ------------------------------------------------------------------------------

const ICON_TR_LIST = svg(`<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>`);
const ICON_TR_OVERVIEW = svg(`<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>`);
const TR_MEASURES = [["distance", tt("Distance")], ["time", tt("Time")]];

async function renderTravels(tab, params) {
  if (!hasTravel()) { view.innerHTML = `<div class="card">${hint(tt("No travel data yet: upload a Google Maps Timeline file in Settings › Data sources."))}</div>`; return; }
  if (tab === "day") return renderTravelDay(params.day);
  const list = tab === "list";
  const q = trQuery(params);
  q.set("anchor", "data");
  const [data] = await Promise.all([api("travel/overview?" + q), (async () => { BASEMAPS ??= await api("basemaps"); })()]);
  const summary = TAB.trSummary ?? true;
  const measure = () => TAB.trMeasure || "distance";
  const label = () => TR_MEASURES.find(([k]) => k === measure())[1];
  const sw = switchHtml("trtab", [["overview", `${ICON_TR_OVERVIEW}<span>${tt("Overview")}</span>`], ["list", `${ICON_TR_LIST}<span>${tt("List")}</span>`]], list ? "list" : "overview");
  view.innerHTML = pageHead(tt("Travels"), `${trTimeBadge(params, data)}${list ? "" : `${badgeHtml("tr-measure", tt("Measure"), label(), { panel: `<div class="opt-panel">${pickList("tr-measure", TR_MEASURES, measure())}</div>` })}
    <button class="badge ${summary ? "on" : ""}" data-trsum>${tt("Summary")}</button>`}`, sw);
  const head = view.querySelector(".page-head");
  bindBadges(head);
  const route = list ? "#/travels/list" : "#/travels";
  bindFilterBadges(head, route, params, { allTime: "all" });
  head.querySelectorAll("[data-switch=trtab]").forEach((b) => b.onclick = () => {
    const query = new URLSearchParams(params).toString();
    location.hash = (b.dataset.value === "list" ? "#/travels/list" : "#/travels") + (query ? "?" + query : "");
  });
  if (!data.days.length) { view.insertAdjacentHTML("beforeend", `<div class="card">${hint(tt("No travels in this period."))}</div>`); return; }
  if (list) {
    view.insertAdjacentHTML("beforeend", `<div class="card tr-days"></div>`);
    trTable(view.querySelector(".tr-days"), data);
    return;
  }

  const days = data.days;
  const from = data.from || days[0].day, to = data.to || days[days.length - 1].day;
  const sums = trAdd(days);
  const moving = Object.values(sums).reduce((a, v) => a + v[1], 0);
  const items = [
    [tt("Days"), num(days.length), tt("with data")],
    [tt("Distance"), `${num(trGround(sums) / 1000)} km`, tt("without flights")],
    [tt("By air"), `${num((sums.flight?.[0] || 0) / 1000)} km`, tt("{0} flights", num(sums.flight?.[2] || 0))],
    [tt("Time on the way"), `${num(moving / 3600)} h`, tt("{0} min a day", num(moving / 60 / days.length))],
    [tt("Trips"), num(Object.values(sums).reduce((a, v) => a + v[2], 0)), ""],
  ];
  view.insertAdjacentHTML("beforeend", `<div data-trstrip ${summary ? "" : "hidden"}>${statStrip(items)}</div>
    <div class="tr-four">
      <div class="card tl-card" data-tr="modes">${trHead("route", tt("Ways of travel"))}<div class="tl-chart" data-body></div></div>
      <div class="card tl-card" data-tr="countries">${trHead("position", tt("Countries"), tt("Days with a trip or a stay in the country"))}<div class="tl-chart" data-body></div></div>
      <div class="card tl-card" data-tr="time">${trHead("timer_time", tt("Time spent"), tt("The recorded time of the period: at home, at work, elsewhere, on the way"))}<div class="tl-chart" data-body></div></div>
      <div class="card tl-card" data-tr="hours">${trHead("timer_time", tt("Hours of the day"), tt("What each hour of the day goes to, as shares of the recorded time"))}<div class="tl-chart" data-body></div></div>
    </div>
    <div class="card" data-tr="per">${trHead("distance_total", "")}<div class="chart-row" style="--side-w:92px"><div class="chart-plot-box"></div><div class="chart-stats"></div></div></div>
    <div class="card">${trHead("position", tt("Map"))}${trMapBox("tr-map")}</div>`);
  head.querySelector("[data-trsum]").onclick = (e) => {
    const on = !(TAB.trSummary ?? true);
    TAB.trSummary = on;
    e.currentTarget.classList.toggle("on", on);
    view.querySelector("[data-trstrip]").hidden = !on;
  };

  const body = (k) => view.querySelector(`[data-tr="${k}"] [data-body]`);
  const byTime = () => measure() === "time";
  const timeRing = () => {
    const parts = TR_PARTS.map(([k, name, color]) => ({ name, color, seconds: data.hours.reduce((a, h) => a + h[k], 0) }))
      .filter((p) => p.seconds).sort((a, b) => b.seconds - a.seconds);
    return parts.map((p) => ({ label: p.name, color: p.color, value: p.seconds,
      tip: tt("<b>{0}</b> {1} h {2} a day on average", p.name, num(p.seconds / 3600), durMin(p.seconds / days.length)) }));
  };
  const modesRing = () => {
    const at = byTime() ? 1 : 0, per = byTime() ? 3600 : 1000;
    const found = TR_MODES.filter(([k]) => sums[k]?.[at]).sort((a, b) => sums[b[0]][at] - sums[a[0]][at]);
    const total = found.reduce((a, [k]) => a + sums[k][at], 0);
    return [found.map(([k, name, color]) => ({ key: k, label: name, color, value: sums[k][at],
      tip: `<b>${name}</b>\n${trKm(sums[k][0])}\n${durMin(sums[k][1])}\n${ttn(sums[k][2], "{0} trip", "{0} trips", num(sums[k][2]))}` })), [Math.round(total / per), byTime() ? "hours" : "km"]];
  };
  const countriesRing = () => {
    const count = {};
    for (const d of days) for (const c of d.c) count[c] = (count[c] || 0) + 1;
    const found = Object.entries(count).sort((a, b) => b[1] - a[1]);
    return [found.map(([c, v], i) => ({ key: c, label: countryName(data.names[c]), value: v, color: SERIES_COLORS[i % SERIES_COLORS.length], tip: `<b>${esc(countryName(data.names[c]))}</b>\n${ttn(v, "{0} day", "{0} days", num(v))}` })),
      [found.length, ttn(found.length, "country", "countries")]];
  };
  const drawRings = () => {
    const rings = { modes: modesRing(), countries: countriesRing() };
    const height = Math.max(...Object.values(rings).map(([items]) => trPieHeight(items)));
    for (const [k, [items, middle]] of Object.entries(rings)) trPie(body(k), items, middle, height);
    trStack(body("time"), timeRing(), height);
    trHours(body("hours"), data.hours, height);
  };

  let map = null;
  const card = view.querySelector('[data-tr="per"]');
  // pointing at the chart lights the rings, pointing at a ring marks the chart (and the map)
  const lightRings = (set, mode, own) => {
    const marked = set ? days.filter((d) => set.has(d.day)) : [];
    for (const [ring, has] of [["modes", (k) => (mode ? k === mode : marked.some((d) => d.m[k]))], ["countries", (c) => marked.some((d) => d.c.includes(c))]]) {
      body(ring).classList.toggle("tr-marking", !!set);
      body(ring).querySelectorAll("[data-key]").forEach((el) => el.classList.toggle("on", own?.ring === ring ? el.dataset.key === own.key : has(el.dataset.key)));
    }
  };
  for (const [ring, has, mode] of [["modes", (d, k) => d.m[k], true], ["countries", (d, k) => d.c.includes(k), false]]) {
    body(ring).onmouseover = (e) => {
      const key = e.target.closest("[data-key]")?.dataset.key;
      if (key) card.trShow(new Set(days.filter((d) => has(d, key)).map((d) => d.day)), mode ? key : null, { ring, key });
      else card.trRest();
    };
    body(ring).onmouseleave = () => card.trRest();
  }
  // one column of the chart opened alone; "Whole period" brings all of it back
  let zoomed = null;
  card.querySelector(".card-head").insertAdjacentHTML("beforeend", `<span class="spacer"></span><button class="badge" data-unzoom hidden>${tt("Whole period")}</button>`);
  const unzoom = card.querySelector("[data-unzoom]");
  const paint = () => {
    const a = zoomed ? zoomed.from : from, b = zoomed ? zoomed.to : to;
    unzoom.hidden = !zoomed;
    trPerChart(card, zoomed ? days.filter((d) => d.day >= a && d.day <= b) : days, a, b, byTime(), TAB.trHeight || 440,
      (set, mode, own) => { lightRings(set, mode, own); map?.trMark(set && (mode ? ["==", ["get", "mode"], mode] : ["in", ["get", "day"], ["literal", [...set]]])); },
      (c) => { zoomed = { from: c.from < from ? from : c.from, to: c.to > to ? to : c.to }; paint(); });
  };
  unzoom.onclick = () => { zoomed = null; paint(); };
  const all = () => { drawRings(); paint(); };
  all();
  cardResize(card, () => TAB.trHeight || 440, (h) => { TAB.trHeight = h; paint(); }, 260, 720);
  head.querySelectorAll('[data-pick="tr-measure"]').forEach((b) => b.onclick = () => {
    TAB.trMeasure = b.dataset.value;
    head.querySelectorAll('[data-pick="tr-measure"]').forEach((x) => { x.classList.toggle("on", x === b); x.setAttribute("aria-checked", x === b); });
    head.querySelector('[data-badge-value="tr-measure"]').textContent = label();
    document.onclick?.();
    all();
  });
  let width = card.clientWidth;
  const ro = new ResizeObserver(() => {
    if (!card.isConnected) { ro.disconnect(); return; }
    if (card.clientWidth !== width) { width = card.clientWidth; all(); }
  });
  ro.observe(card);

  const found = await api("travel/tracks?" + q);
  trShowLegend(view, new Set(found.items.map((t) => t.mode)));
  map = await trMap("tr-map", found.items, found.places);
  trMapResize("tr-map", "trMapHeight", map);
  view.querySelectorAll("[data-trkey] [data-mode]").forEach((el) => {
    el.onmouseenter = () => map.trMark(["==", ["get", "mode"], el.dataset.mode]);
    el.onmouseleave = () => map.trMark(null);
  });
}

// The days as a list like Activities › List: sortable columns, more as the page scrolls.
function trTable(el, data, sort = { key: "date", dir: "desc" }) {
  const columns = [
    { key: "date", label: tt("Date"), icon: "date", sort: true, by: (d) => d.day, render: (d) => d.day },
    { key: "ways", label: tt("Ways of travel"), render: (d) => `<span class="tr-ways">${TR_MODES.filter(([k]) => d.m[k]).map(([k, l]) => `<span data-tip="${esc(`${l}: ${trKm(d.m[k][0])} · ${durMin(d.m[k][1])}`)}">${trIcon(k, 18)}</span>`).join("")}</span>` },
    { key: "towns", label: tt("Places"), icon: "position", wrap: true, render: (d) => `<a href="${trDayHref(d.day)}">${esc(d.towns.slice(0, 4).join(" · ") || tt("Day"))}${d.towns.length > 4 ? ` +${num(d.towns.length - 4)}` : ""}</a>` },
    { key: "country", label: tt("Country"), render: (d) => esc(d.c.map((c) => countryName(data.names[c])).join(", ")) },
    { key: "distance", label: tt("Distance"), num: true, sort: true, icon: "distance_total", by: (d) => trGround(d.m), render: (d) => trKm(trGround(d.m)) },
    { key: "time", label: tt("Time"), num: true, sort: true, icon: "timer_time", by: trTime, render: (d) => durMin(trTime(d)) },
    { key: "air", label: tt("By air"), num: true, sort: true, by: (d) => d.m.flight?.[0] || 0, render: (d) => (d.m.flight ? trKm(d.m.flight[0]) : "–") },
  ];
  const by = columns.find((c) => c.key === sort.key).by;
  const rows = [...data.days].sort((a, b) => (by(a) < by(b) ? -1 : by(a) > by(b) ? 1 : 0) * (sort.dir === "asc" ? 1 : -1));
  let shown = Math.min(60, rows.length);
  el.innerHTML = tableHtml(columns, rows.slice(0, shown), { sort: sort.key, dir: sort.dir }, rows.length);
  el.querySelectorAll("table[data-spread]").forEach(spreadColumns);
  el.querySelectorAll("[data-sort]").forEach((a) => a.onclick = (e) => {
    e.preventDefault();
    const key = a.dataset.sort;
    trTable(el, data, { key, dir: sort.key === key && sort.dir === "desc" ? "asc" : "desc" });
  });
  el.querySelector("tbody").onclick = (e) => {
    if (e.target.closest("a")) return;
    const link = e.target.closest("tr")?.querySelector("a");
    if (link) location.hash = link.getAttribute("href");
  };
  const sentinel = el.querySelector("[data-sentinel]");
  if (!sentinel) return;
  const watch = new IntersectionObserver(([x]) => {
    if (!sentinel.isConnected) { watch.disconnect(); return; }
    if (!x.isIntersecting) return;
    el.querySelector("[data-rows]").insertAdjacentHTML("beforeend", rows.slice(shown, shown + 60).map((r) => rowHtml(columns, r)).join(""));
    shown += 60;
    if (shown >= rows.length) { watch.disconnect(); sentinel.remove(); }
  }, { rootMargin: "400px" });
  watch.observe(sentinel);
}

// ---- one day -----------------------------------------------------------------------------
// Laid out as the page of a night (sleep.js): tiles with one large value, set against the days
// around, each with a drawing of its own.

const trClock = (min) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")}`;
const trTile = (cls, title, tip, icon, body, attrs = "") => slTile(cls, title, tip, body, icon, attrs);
const TR_AROUND = 30;

// One value against the same value of up to 30 days before and after that have it: the share it
// beats and is beaten by, and every one of those days as a tick on one scale.
function trCompare(day, value, others, fmt, color, [more, less, low, high], unit = "") {
  const before = others.filter((o) => o.day < day).slice(-TR_AROUND), after = others.filter((o) => o.day > day).slice(0, TR_AROUND);
  const near = [...before, ...after];
  const beaten = near.filter((o) => o.v < value).length, beat = near.filter((o) => o.v > value).length;
  const all = [...near.map((o) => o.v), value], lo = Math.min(...all), hi = Math.max(...all);
  const at = (v) => (hi > lo ? 2 + ((v - lo) / (hi - lo)) * 96 : 50).toFixed(1);
  const side = (word, count) => (near.length ? `<div class="night-side"><b>${num((count / near.length) * 100)} %</b><small>${word}</small></div>` : "<div></div>");
  const strip = near.length ? `<div class="night-bottom"><div class="night-strip">${near.map((o) => `<a href="${trDayHref(o.day)}" style="left:${at(o.v)}%" data-tip="${esc(`${wbDayLabel(o.day)}: ${fmt(o.v)}`)}"></a>`).join("")}<u style="left:${at(value)}%;background:${SL_NOW}" data-tip="${esc(tt("This day: {0}", fmt(value)))}"></u></div>
    <div class="night-bar-ends"><div><small>${low}</small><b>${fmt(lo)}</b></div><div><small>${tt("days before: {0}", num(before.length))}</small><span>${tt("days after: {0}", num(after.length))}</span></div><div><small>${high}</small><b>${fmt(hi)}</b></div></div></div>`
    : `<div class="night-note">${tt("No other day to compare with.")}</div>`;
  return `<div class="night-middle"><div class="night-duration" style="--c:${muteDark(color)}">${side(more, beaten)}<div class="night-main"><b>${fmt(value)}</b><small>${unit}</small></div>${side(less, beat)}</div></div>${strip}`;
}

// Every other day with this way as a dot at its distance, this day's marked.
function trScatter(values, mine, color) {
  const W = 220, H = 46, max = Math.max(mine, ...values) || 1, X = (v) => 6 + (v / max) * (W - 12);
  return `<svg class="tr-scatter" viewBox="0 0 ${W} ${H}"><line class="wb-row-line" x1="6" x2="${W - 6}" y1="18" y2="18"/>
    ${values.map((v, i) => `<circle cx="${X(v).toFixed(1)}" cy="${10 + ((i * 7) % 17)}" r="1.7" fill="${color}" opacity=".3"/>`).join("")}
    <circle cx="${X(mine).toFixed(1)}" cy="18" r="5" fill="${color}" stroke="var(--fg)" stroke-width="1.5"/>
    <text class="wb-tick tr-end" x="4" y="${H - 3}">0</text><text class="wb-tick tr-end" x="${W - 4}" y="${H - 2}" text-anchor="end">${trKm(max)}</text></svg>`;
}

const trPin = (d) => `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const TR_PLACE_ICON = {
  Home: trPin(`<path d="M4 11 12 4l8 7M6 10v9h12v-9"/>`),
  Work: trPin(`<rect x="4" y="8" width="16" height="11" rx="2"/><path d="M9 8V5h6v3"/>`),
  other: trPin(`<path d="M12 21s7-6 7-11a7 7 0 0 0-14 0c0 5 7 11 7 11Z"/><circle cx="12" cy="10" r="2"/>`),
};
const trOrdinal = (n) => LANG !== "en" ? `${num(n)}.` : `${num(n)}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th"}`;

// The samples of the day side by side: sky, temperature, wind, hour.
function trWeather({ samples, air, error }) {
  if (!samples?.length) return `<div class="night-note">${error ? tt("The weather server is not available, it is tried again later.") : tt("No weather for this day yet.")}</div>`;
  return `<div class="tr-wx">${samples.map((s) => {
    const sky = WMO.find(([max]) => (s.code ?? 0) <= max) || WMO[WMO.length - 1];
    const from = s.wind_dir != null ? COMPASS[Math.round(s.wind_dir / 45) % 8] : "";
    const tip = [`${s.hour}:00${s.town ? ` · ${s.town}` : ""}`, sky[1], from && tt("Wind from the {0}", from), s.precip ? `${num(s.precip, 1)} mm` : ""].filter(Boolean).join("\n");
    const q = air?.find((a) => a.hour === s.hour);
    const aqi = q?.aqi != null ? `<span class="aq-day" data-tip-html="${esc(airTip(q))}">${tt("<em>AQI {0}</em>{1}", num(q.aqi), airPill(q.aqi))}</span>` : "";
    return `<div data-tip="${esc(tip)}"><svg viewBox="0 0 24 24" fill="none" aria-label="${sky[1]}">${SKY_SVG[sky[2]]}</svg><b>${num(Math.round(s.temp) || 0)} °C</b>
      <span>${s.wind_speed == null ? "–" : `<svg viewBox="0 0 24 24" style="transform:rotate(${(s.wind_dir ?? 0) + 180}deg)"><path d="M12 3v16M12 3l-4.5 5M12 3l4.5 5" stroke="currentColor" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>${num(s.wind_speed)} km/h`}</span>${aqi}<small>${s.hour}:00</small></div>`;
  }).join("")}</div>`;
}

// The day from midnight to midnight: stays grey, trips in the colour of their way.
function trDayStrip(segments) {
  const parts = segments.map((s, i) => {
    const left = (s.minute / 1440) * 100, width = Math.max(0.25, Math.min(100 - left, (s.seconds / 86400) * 100));
    const move = s.kind === "move", name = move ? trLabel(s.mode) : s.town || tt("Place");
    return `<span class="tr-seg ${move ? "move" : "stay"}" data-seg="${i}" style="left:${left}%;width:${width}%${move ? `;background:${muteDark(trColor(s.mode))}` : ""}" data-tip="${esc(`${trClock(s.minute)} ${name}\n${durMin(s.seconds)}${move ? ` · ${trKm(s.distance_m)}` : ""}`)}"></span>`;
  }).join("");
  const icons = segments.filter((s) => s.kind === "move" && s.seconds >= 900).map((s) =>
    `<span data-seg="${segments.indexOf(s)}" data-pickway style="left:clamp(9px, ${Math.min(100, ((s.minute + s.seconds / 120) / 1440) * 100).toFixed(2)}%, calc(100% - 9px))">${trIcon(s.mode, 18)}</span>`).join("");
  return `<div class="tr-strip-icons">${icons}</div><div class="tr-strip">${parts}</div><div class="tr-hours">${[0, 3, 6, 9, 12, 15, 18, 21, 24].map((h) => `<span style="left:${(h / 24) * 100}%">${h}:00</span>`).join("")}</div>`;
}

async function renderTravelDay(day) {
  const [d, all] = await Promise.all([api(`travel/day/${day}?` + new URLSearchParams({ person: CURRENT })),
    api("travel/overview?" + new URLSearchParams({ person: CURRENT, last: "all", raw: "1" })),
    (async () => { BASEMAPS ??= await api("basemaps"); })()]);
  const back = backFrom("tday", "#/travels", tt("Travels"));
  const moves = d.segments.filter((s) => s.kind === "move"), visits = d.segments.filter((s) => s.kind === "visit");
  const mine = trAdd(moves.map((s) => ({ m: { [s.mode]: [s.distance_m || 0, s.seconds, 1] } })));
  const countries = [...new Set(d.segments.map((s) => s.country_name).filter(Boolean))];
  view.innerHTML = `${back}<div class="night-page tr-page">
    <div class="page-head"><h2 class="tb-activity-name">${metricIcon("position", 24)}<span>${wbDayLabel(day)}</span><span class="head-date">${esc(countries.join(", "))}</span></h2><span class="spacer"></span>
      ${prevNextHtml(d.prev && trDayHref(d.prev), d.next && trDayHref(d.next), "day")}</div></div>`;
  view.querySelectorAll("[data-go]").forEach((b) => b.addEventListener("click", () => { location.hash = b.dataset.go; }));
  const page = view.querySelector(".tr-page");
  if (!d.segments.length) { page.insertAdjacentHTML("beforeend", `<div class="card">${hint(tt("No travel data on this day."))}</div>`); return; }

  // the other days that have a value
  const series = (get) => all.days.filter((x) => x.day !== day).map((x) => ({ day: x.day, v: get(x) })).filter((x) => x.v > 0);
  const moving = moves.reduce((a, s) => a + s.seconds, 0);
  const FAR = [tt("longer than"), tt("shorter than"), tt("Shortest"), tt("Longest")], MANY = [tt("more than"), tt("fewer than"), tt("Fewest"), tt("Most")];
  const kindOf = (v) => (/HOME$/.test(v.semantic || "") ? tt("Home") : /WORK$/.test(v.semantic || "") ? tt("Work") : "");
  const places = visits.length ? `<div class="tr-timeline">${visits.map((v, i) => {
    const kind = kindOf(v), where = [kind && v.town, v.country_name].filter(Boolean).join(" · ");
    return `<div data-visit="${i}"><time>${trClock(v.minute)}</time><i class="${kind.toLowerCase()}">${TR_PLACE_ICON[kind] || TR_PLACE_ICON.other}</i><span><b>${esc(kind || v.town || tt("Place"))}</b><small>${esc(where)}</small></span><em>${durMin(v.seconds)}</em></div>`;
  }).join("")}</div>` : `<div class="night-middle"><div class="night-note">${tt("No stays recorded.")}</div></div>`;

  const top = [
    trTile("", tt("Distance"), tt("The distance of the day without flights, against up to 30 days before and 30 after. Orange: this day."), metricIcon("distance_total", 18),
      trCompare(day, trGround(mine), series((x) => trGround(x.m)), trKm, "#5b8def", FAR, tt("without flights"))),
    trTile("", tt("Time on the way"), tt("The time spent moving, flights included, against up to 30 days before and 30 after."), metricIcon("timer_time", 18),
      trCompare(day, moving, series(trTime), durMin, "#8b5cf6", FAR, tt("on the way"))),
    d.steps != null ? trTile("", tt("Steps"), tt("Garmin's steps of the day against up to 30 days before and 30 after."), metricIcon("steps", 18),
      trCompare(day, d.steps, d.steps_around.map((o) => ({ day: o.day, v: o.steps })).sort((a, b) => a.day.localeCompare(b.day)), (v) => num(v), cssVar("--m-cadence") || "#0d9488", MANY, "steps")) : "",
    trTile("", tt("Weather"), tt("At 8, 12, 16 and 20, where you were then. Open-Meteo: model data for the hour and the area (~10 km)."), metricIcon("temperature", 18),
      `<div class="night-middle" data-weather-day><div class="night-note">${tt("Loading…")}</div></div>`),
  ].filter(Boolean);
  // the ways as small tiles side by side
  const ways = TR_MODES.filter(([k]) => mine[k]).map(([k, label, color]) => {
    const [metres, seconds, count] = mine[k];
    const others = all.days.filter((x) => x.day !== day && x.m[k]).map((x) => x.m[k][0]);
    const rank = others.filter((v) => v > metres + 0.5).length + 1;
    return trTile("tr-way", label, tt("Each dot: the distance of another day with {0}, from 0 on the left to the longest on the right. The large dot: this day.", ttLow(label)), trIcon(k, 20),
      `<div class="tr-way-value" style="color:${muteDark(color)}">${trKm(metres)}</div><div class="hint">${durMin(seconds)} · ${ttn(count, "{0} trip", "{0} trips", num(count))}${seconds ? ` · ${num((metres / seconds) * 3.6, 1)} km/h` : ""}</div>
      ${trScatter(others, metres, muteDark(color))}<div class="hint">${tt("{0} of {1} days", rank === 1 ? tt("Longest") : tt("{0} longest", trOrdinal(rank)), num(others.length + 1))}</div>`, ` data-mode="${k}"`);
  });
  const used = TR_MODES.filter(([k]) => mine[k]?.[1]);
  const pie = trTile("", tt("Time by way"), tt("The time on the way, split by the way of travel."), metricIcon("route", 18), `<div class="tr-day-pie"></div>`);
  // the night that ended on this day stands over the activities; those go newest first
  const n = d.sleep;
  const sleep = n ? `<a class="plain-link" href="${slHref(day)}">${slMoon(26)}<span><b>${tt("Sleep")}</b><small>${[n.sleep != null && slDur(n.sleep), `${slClock(n.start)} – ${slClock(n.end)}`, n.score != null && tt("score {0}", num(n.score))].filter(Boolean).join(" · ")}</small></span></a>` : "";
  const done = d.activities.map((a, i) =>
    `<a class="plain-link" href="#/activity/${a.id}" data-activity="${i}">${typeIcon(a.activity_type, 26)}<span><b>${esc(a.name || typeLabel(a.activity_type))}</b><small>${[a.distance_m && trKm(a.distance_m), a.time_s && durMin(a.time_s)].filter(Boolean).join(" · ")}</small></span></a>`).reverse().join("");
  // what Health has for this day (visits, procedures, tests, vaccinations; an illness on each of its days)
  const log = typeof heIcon === "function"
    ? (await api("health/brief?" + new URLSearchParams({ from: day, to: day, person: CURRENT })).catch(() => null))?.entries || [] : [];
  const health = log.map((e) => {
    const what = e.type === "test" ? e.kind_name || HE_TYPE_NAME.test : HE_TYPE_NAME[e.type] || e.type;
    const span = e.type === "illness" && e.end_date && e.end_date !== e.date ? `${e.date} – ${e.end_date}` : "";
    const small = [what, span, e.type !== "illness" && e.area_name, e.type === "visit" && e.doctor].filter(Boolean).join(" · ");
    return `<a class="plain-link" href="#/health/entry/${e.id}">${heIcon(heIconOf(e), 26, heGroup(e))}<span><b>${esc(e.title)}</b><small>${esc(small)}</small></span></a>`;
  }).join("");
  const activities = trTile("", tt("Activities and sleep"), tt("The activities of this day, the night that ended on it and what the Health log has for it: visits, procedures, tests, vaccinations and illnesses (an illness on each of its days)."), metricIcon("route", 18),
    done || sleep || health ? `<div class="tr-activities">${sleep}${done}${health}</div>` : `<div class="night-middle"><div class="night-note">${tt("No activities and no sleep on this day.")}</div></div>`);

  const stays = trTile("", tt("Places visited ({0})", num(visits.length)), tt("The stays of the day in order. Point at one to find it on the map."), metricIcon("position", 18), places);
  page.insertAdjacentHTML("beforeend", `<div class="tr-row1 tr-top" style="--n:${top.length}">${top.join("")}</div><div class="tr-row1 tr-mid">${pie}${stays}${activities}</div><div class="tr-waytiles" style="--n:${Math.max(6, ways.length)}">${ways.join("")}</div>
    <div class="card tr-hourly">${trHead("timer_time", tt("The day hour by hour"), tt("Click a trip to change its way of travel."))}${trDayStrip(d.segments)}</div>
    <div class="card">${trHead("position", tt("Routes"))}${trMapBox("tr-day-map")}</div>`);
  trShowLegend(page, new Set(Object.keys(mine)));

  const box = page.querySelector(".tr-day-pie");
  api(`travel/weather/${day}?` + new URLSearchParams({ person: CURRENT })).then((w) => {
    const at = page.querySelector("[data-weather-day]");
    if (at) at.innerHTML = trWeather(w);
  });
  if (used.length) {
    const W = Math.round(box.clientWidth) || 400;
    box.innerHTML = tlPie({ middle: [durMin(moving), tt("on the way")], height: 231, radius: Math.round(Math.min(88, Math.max(50, W / 2 - 100))), lines: (i, share) => [i.label, `${num(share * 100)}% · ${i.text}`],
      items: used.map(([k, name, color]) => ({ key: k, label: name, color, value: mine[k][1], text: durMin(mine[k][1]), tip: `<b>${name}</b>\n${durMin(mine[k][1])}\n${trKm(mine[k][0])}` })) }, W);
  }
  let map = null;
  map = await trMap("tr-day-map", moves.map((s) => ({ ...s, day })), visits.map((v) => [day, v.lat, v.lon, v.semantic]));
  trMapResize("tr-day-map", "trDayMapHeight", map);
  const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
  const none = { type: "FeatureCollection", features: [] };
  // what a tile points at: a line (in its own colour) or a place
  const point = (data, color = accent) => {
    if (!map.getSource("pointed")) {
      map.addSource("pointed", { type: "geojson", data: none });
      map.addLayer({ id: "pointed-casing", type: "line", source: "pointed", filter: ["==", ["geometry-type"], "LineString"],
        layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-width": 10, "line-color": mapHalo() } });
      map.addLayer({ id: "pointed-line", type: "line", source: "pointed", filter: ["==", ["geometry-type"], "LineString"],
        layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-width": 6 } });
      map.addLayer({ id: "pointed-dot", type: "circle", source: "pointed", filter: ["==", ["geometry-type"], "Point"],
        paint: { "circle-radius": 8, "circle-stroke-color": "#fff", "circle-stroke-width": 2 } });
    }
    map.setPaintProperty("pointed-line", "line-color", color);
    map.setPaintProperty("pointed-dot", "circle-color", color);
    map.getSource("pointed").setData(data);
  };
  const line = (polyline) => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: lonLat(polyline) } });
  const dot = (v) => ({ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [v.lon, v.lat] } });
  // A way (tile, ring, legend, strip) or a stay (list, strip) pointed at is lit everywhere.
  const strip = [...page.querySelectorAll(".tr-seg")];
  page.querySelector(".tr-hourly").onclick = (e) => {
    const seg = d.segments[e.target.closest("[data-seg]")?.dataset.seg];
    if (seg?.kind === "move") trWayMenu(e, seg, () => renderTravelDay(day));
  };
  let shownNow = "";
  const link = (el) => {
    const seg = el?.dataset.seg != null ? d.segments[+el.dataset.seg] : null;
    const mode = seg ? (seg.kind === "move" ? seg.mode : null) : el?.dataset.mode || el?.dataset.key || null;
    const visit = seg?.kind === "visit" ? seg : el?.dataset.visit != null ? visits[+el.dataset.visit] : null;
    const activity = el?.dataset.activity != null ? d.activities[+el.dataset.activity] : null;
    const now = el ? [mode, el.dataset.seg, el.dataset.visit, el.dataset.activity].join() : "";
    if (now === shownNow) return;
    shownNow = now;
    page.querySelectorAll(".tr-lit").forEach((x) => x.classList.remove("tr-lit"));
    page.classList.toggle("tr-on-mode", !!mode);
    page.classList.toggle("tr-on-visit", !!visit);
    if (mode) page.querySelectorAll(`[data-mode="${mode}"], [data-key="${mode}"]`).forEach((x) => x.classList.add("tr-lit"));
    // on the strip: the one trip pointed at there, else every trip of the way
    if (seg && mode) el.classList.add("tr-lit");
    else if (mode) strip.filter((x) => d.segments[+x.dataset.seg].mode === mode).forEach((x) => x.classList.add("tr-lit"));
    if (visit) {
      strip.find((x) => d.segments[+x.dataset.seg] === visit)?.classList.add("tr-lit");
      page.querySelector(`[data-visit="${visits.indexOf(visit)}"]`)?.classList.add("tr-lit");
    }
    if (!map) return;
    map.trMark(mode ? ["==", ["get", "mode"], mode] : null);
    // one trip: it alone stands out, the other trips of its way stay faintly for the whole route
    if (seg?.kind === "move") map.setPaintProperty("moves", "line-opacity", ["case", ["==", ["get", "mode"], mode], 0.3, 0.07]);
    point(seg?.kind === "move" ? line(seg.polyline) : visit ? dot(visit) : activity?.polyline ? line(activity.polyline) : none,
      seg?.kind === "move" ? trColor(seg.mode) : accent);
  };
  page.onmouseover = (e) => link(e.target.closest("[data-seg], [data-visit], [data-activity], [data-mode], [data-key]"));
  page.onmouseleave = () => link(null);
}

const TR_CHOICES = ["car", "motorcycle", "bus", "train", "tram", "subway", "ferry", "flight", "cycle", "walk", "run", "ski", "other"];

// A trip of the strip: pick its way of travel and save it.
function trWayMenu(event, seg, saved) {
  document.querySelector(".tr-pop")?.remove();
  const pop = Object.assign(document.createElement("div"), { className: "tr-pop tr-waymenu" });
  pop.innerHTML = `<header><b>${trClock(seg.minute)} · ${trKm(seg.distance_m || 0)}</b><button class="badge" data-save>${tt("Save")}</button></header>
    <div>${pickList("tr-way", TR_CHOICES.map((k) => [k, trLabel(k)]), seg.mode, () => "", (k) => trIcon(k))}</div>`;
  document.body.appendChild(pop);
  let mode = seg.mode;
  pop.querySelectorAll("[data-pick]").forEach((b) => b.onclick = () => {
    mode = b.dataset.value;
    pop.querySelectorAll("[data-pick]").forEach((x) => { x.classList.toggle("on", x === b); x.setAttribute("aria-checked", x === b); });
  });
  const types = ["pointerdown", "keydown", "hashchange", "scroll"];
  const close = (e) => {
    if (e && ((e.type !== "hashchange" && pop.contains(e.target)) || (e.type === "keydown" && e.key !== "Escape"))) return;
    pop.remove();
    types.forEach((t) => removeEventListener(t, close, true));
  };
  types.forEach((t) => addEventListener(t, close, true));
  pop.querySelector("[data-save]").onclick = async () => {
    if (mode !== seg.mode) {
      await api(`travel/segment/${seg.id}?` + new URLSearchParams({ person: CURRENT }), { method: "PATCH", body: JSON.stringify({ mode }) });
      const at = scrollY;
      close();
      await saved();
      scrollTo(0, at);
    } else close();
  };
  const { width, height } = pop.getBoundingClientRect();
  pop.style.left = `${Math.max(8, Math.min(innerWidth - width - 8, event.clientX - width / 2))}px`;
  pop.style.top = `${Math.max(8, Math.min(innerHeight - height - 8, event.clientY + 12))}px`;
}

// ---- Statistics › Records ----------------------------------------------------------------

const TR_PERIODS = [["day", tt("Days")], ["week", tt("Weeks")], ["month", tt("Months")]];

// The travel records as a table of the Records page: a row per way of travel, the days, weeks
// or months by a switch in its head.
function trRecordTiles(data, rangeLabel) {
  const cols = data.filtered ? [[esc(rangeLabel), tt("Best in: {0}", esc(rangeLabel))], [tt("All time"), tt("Best of all time")]]
    : [[tt("Best"), tt("Best of all time")], [tt("2nd"), tt("Second best of all time")], [tt("3rd"), tt("Third best of all time")]];
  const href = (period, key) => (period === "day" ? trDayHref(key) : "#/travels?" + new URLSearchParams(
    period === "week" ? { from: key, to: slAdd(key, 6) } : { from: `${key}-01`, to: monthSpan(+key.slice(0, 4), +key.slice(5, 7))[1] }));
  const cell = (period, r) => (r
    ? `<a class="effort-rec plain-link rec-span2" href="${href(period, r.key)}">${num(r.value / 1000, 2)} km</a><span class="effort-speed rec-date">${r.key}</span>`
    : `<span class="effort-rec"></span><span></span><span></span>`);
  const same = (a, b) => a && b && a.key === b.key && a.value === b.value;
  const have = TR_PERIODS.filter(([period]) => data.periods[period].length);
  if (!have.length) return "";
  const chosen = have.some(([k]) => k === TAB.trRecords) ? TAB.trRecords : have[0][0];
  const table = ([period]) => `<div class="efforts rec-efforts" data-trrec="${period}" ${period === chosen ? "" : "hidden"} style="--rec-cols:${cols.length}"><div class="effort effort-head"><span></span>${cols.map(([c, tip]) => `<span class="eh-col" data-tip="${tip}">${c}</span>`).join("")}</div>
    ${data.periods[period].map((row) => `<div class="effort"><span class="effort-name">${trIcon(row.mode)}${trLabel(row.mode)}</span>${data.filtered
      ? (same(row.range, row.ever[0]) ? `<span class="rec-laurel" data-tip="${tt("The all-time best, set in this period")}">${LAUREL_SVG}</span>` : cell(period, row.range)) + cell(period, row.ever[0])
      : [0, 1, 2].map((k) => cell(period, row.ever[k])).join("")}</div>`).join("")}</div>`;
  return `<div class="card act-tile rec-tile tr-records"><h3 class="tile-title">${metricIcon("distance_total", 18)}<span>${tt("Travel distance")}</span>${LAUREL_SVG}<span class="spacer"></span>${switchHtml("trrec", have, chosen)}</h3>
    ${have.map(table).join("")}</div>`;
}

function bindTrRecords(root, fit) {
  root.querySelectorAll("[data-switch=trrec]").forEach((b) => b.onclick = () => {
    TAB.trRecords = b.dataset.value;
    root.querySelectorAll("[data-switch=trrec]").forEach((x) => x.classList.toggle("on", x === b));
    root.querySelectorAll("[data-trrec]").forEach((t) => { t.hidden = t.dataset.trrec !== b.dataset.value; });
    fit();
  });
}
