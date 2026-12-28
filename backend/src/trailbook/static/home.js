"use strict";
// Home (#/home, docs/SPEC.md › Home): the page the app opens on and the logo leads to. Tiles that
// give a taste of the other tabs, no page header; a tile's title opens its tab. A tile without
// data is left out; the order is fixed. Loaded last: it draws with the helpers of the other pages.

const HOME_DAYS = 30; // HRV (without it the nights' sleep), and the range of the resting heart rate
const HOME_FITNESS_DAYS = 30, HOME_VO2_DAYS = 182;
const HOME_ACTIVITIES = 6, HOME_ACTIVITIES_GOALS = 4; // without and with goals beside them
const HOME_WEEKS = 3; // the calendar: this week and the two before, and the next one
// The tiles in their order: columns of 20 on a wide screen and on a middle one, the rows
// taken on a wide one, and the most columns there. With goals the activities end where the
// calendar under them does, and the goals take the rest of the row (homeArrange). On a phone they stand one under another.
const HOME_COLS = 20;
const HOME_TILES = [
  ["activities", 20, 20, 1], ["goals", 6, 20, 1], ["calendar", 14, 20, 4], ["fitness", 6, 10, 1], ["intensity", 6, 10, 1], ["polarization", 6, 10, 1], ["fatigue", 6, 10, 1],
  ["sleep", 7, 10, 1], ["hrv", 7, 10, 1], ["vo2max", 3, 10, 1, 5], ["badges", 3, 10, 1, 5],
];
const HOME_WIDE = 1200, HOME_PHONE = 760; // px of the window
const HOME_WAIT = 200; // px, the height of a tile's place on the first visit

const homeTile = (key, icon, title, href, tip, body, note = "") => `<section class="card home-tile" data-home="${key}">
    <h3 class="tile-title"><a href="${href}"${tip ? ` data-tip="${esc(tip)}"` : ""}>${icon}<span>${title}</span></a>${note ? `<span class="title-note">${note}</span>` : ""}</h3>${body}</section>`;
const homeDayName = (day) => `${WB_WEEKDAYS[wbDow(day)]} ${slShort(day)}`;
const homeDate = (day) => (day.slice(0, 4) === todayIso().slice(0, 4) ? slShort(day) : wbShort(day));

// Everything the tiles show, asked for at once (route() does it before the page is drawn): a
// promise each, null where an answer failed. `ui`: the person's settings, a promise.
function askHome(ui) {
  const today = todayIso(), from = addDays(today, 1 - HOME_DAYS), monday = mondayOf(today), person = CURRENT;
  const get = (path, q = {}) => api(`${path}?${new URLSearchParams({ person, ...q })}`).catch(() => null);
  const acts = get("activities", { limit: HOME_ACTIVITIES, sort: "date", dir: "desc", track: "1" });
  const calendar = calWeeks(addDays(monday, -7 * (HOME_WEEKS - 1)), addDays(monday, 7));
  calendar.catch(() => {}); // its tile tells
  loadThumbState().catch(() => {}); // the maps of the activities
  const rec = get("wellbeing/recovery", { from });
  return {
    person, acts, calendar, rec, goals: get(`goals/${encodeURIComponent(person)}`, { today }), forecast: calForecast(),
    basemaps: (async () => { BASEMAPS ??= await api("basemaps"); })().catch(() => {}),
    fit: get("fitness", { from: addDays(today, 1 - HOME_VO2_DAYS) }), badges: get("stats/badges"),
    next: ui.then((data) => get("suggest", { today, model: data["training-model"] || "polarized" })),
    night: rec.then((r) => (r?.nights.length ? get(`wellbeing/sleep/${r.nights[r.nights.length - 1].day}`) : null)),
    // without HRV the place of its tile goes to the sleep of the nights
    sleeps: rec.then((r) => (homeHas(r, "hrv").length ? null : get("wellbeing/sleep", { from }))),
  };
}

// The tiles are drawn as their answers come. Until then an empty card keeps the place of each
// tile the person had on the last visit, as high as it was then (this browser remembers).
async function renderHome(asked) {
  if (!hasActivities()) { location.replace("#/activities"); return; } // the first steps are there
  const turn = routeTurn, today = todayIso(), key = `home-tiles:${CURRENT}`;
  const { acts, goals, calendar, forecast, rec, basemaps, fit, badges, next, night, sleeps } = asked?.person === CURRENT ? asked : askHome(Promise.resolve(UI.data));
  let last = null;
  try { last = JSON.parse(store.get(key)); } catch (e) { /* as on the first visit */ }
  let grid = null;
  const draws = [], draw = () => draws.forEach((f) => f()); // each draws only at a new width
  const start = () => {
    view.innerHTML = `<div class="home">${HOME_TILES.filter(([k]) => !last || last[k]).map(([k]) => `<section class="card home-tile" data-home="${k}" data-wait style="min-height:${+last?.[k] || HOME_WAIT}px"></section>`).join("")}</div>`;
    grid = view.firstElementChild;
    // again when the window gets another width
    let width = innerWidth;
    const ro = new ResizeObserver(() => {
      if (!grid.isConnected) { ro.disconnect(); return; }
      if (innerWidth !== width) { width = innerWidth; homeArrange(grid); }
      draw();
    });
    ro.observe(grid);
  };
  // {tile: its HTML, "" without data} into their places, then their charts; false: another page
  // was opened meanwhile
  const put = (tiles, chart = null) => {
    if (turn !== routeTurn) return false;
    if (!grid) start();
    for (const [k, html] of Object.entries(tiles)) {
      grid.querySelector(`:scope > [data-home="${k}"]`)?.remove();
      if (!html) continue;
      const after = HOME_TILES.slice(HOME_TILES.findIndex(([x]) => x === k) + 1).map(([x]) => grid.querySelector(`:scope > [data-home="${x}"]`)).find(Boolean);
      const box = document.createElement("template");
      box.innerHTML = html;
      grid.insertBefore(box.content, after || null);
    }
    homeArrange(grid);
    if (chart) draws.push(chart);
    draw();
    return true;
  };
  await Promise.all([
    Promise.all([acts, goals, basemaps]).then(([d, g]) => {
      const set = g?.goals || [];
      put({ activities: homeActivities((d?.items || []).slice(0, set.length ? HOME_ACTIVITIES_GOALS : HOME_ACTIVITIES)), goals: homeGoals(set) });
    }),
    Promise.all([calendar.catch(() => {}), forecast]).then(async () => {
      if (!put({ calendar: homeTile("calendar", ICON_CAL_MONTH, tt("Calendar"), "#/calendar", "", `<div data-home-cal></div>`) })) return;
      const cal = grid.querySelector("[data-home-cal]");
      await renderCalendar({}, { box: cal, weeks: HOME_WEEKS, ahead: true, summary: true, data: calendar }).catch((e) => { cal.innerHTML = state(tt("Error: {0}", esc(e.message)), "bad"); });
    }),
    fit.then((d) => put({
      fitness: d?.series.length ? homeTile("fitness", ICON_FITNESS, tt("Fitness and fatigue"), "#/fitness", tt("Fitness: 42-day average of the daily training load. Fatigue: the same over 7 days."), `<div class="home-fitplot"></div>`, tt("last {0} days", HOME_FITNESS_DAYS)) : "",
      vo2max: homeVo2(d?.series || []),
    }, () => { homeFitnessChart(grid, (d?.series || []).slice(-HOME_FITNESS_DAYS)); homeVo2Chart(grid, d?.series || []); })),
    next.then((d) => put({ intensity: homeIntensity(d), polarization: homePolarization(d), fatigue: homeFatigue(d) })),
    Promise.all([rec, sleeps]).then(([r, s]) => (homeHas(r, "hrv").length ? put({ hrv: homeHrv(r) }, () => homeHrvChart(grid, r))
      : put({ hrv: homeSleeps(s?.nights || []) }, () => homeSleepsChart(grid, s?.nights || [], today)))),
    Promise.all([rec, night]).then(([r, n]) => put({ sleep: homeSleep(n?.night, r) }, () => homeNightChart(grid, n?.night))),
    badges.then((d) => put({ badges: homeBadges(d) })),
  ]);
  if (turn !== routeTurn) return;
  // the VO2 max chart fills the height the row has got by now
  delete grid.querySelector(".home-vo2plot")?.dataset.width;
  draw();
  store.set(key, JSON.stringify(Object.fromEntries([...grid.children].map((el) => [el.dataset.home, +el.getBoundingClientRect().height.toFixed(2)]))));
}

// ---- the places of the tiles --------------------------------------------------------------

// Each tile goes to the first place with room, in their order, as a dense grid does.
// Then holes are closed: the tiles of a row with room share its width, up to the most a tile may
// take; room with only tall tiles beside it goes to the tiles above.
function homeArrange(grid) {
  const size = innerWidth <= HOME_PHONE ? 0 : innerWidth <= HOME_WIDE ? 2 : 1;
  const goals = grid.querySelector(':scope > [data-home="goals"]'), beside = HOME_TILES.find(([k]) => k === "calendar")[1];
  const items = [...grid.querySelectorAll(":scope > .home-tile")].map((el) => {
    const t = HOME_TILES.find(([k]) => k === el.dataset.home);
    if (goals && size === 1 && t[0] === "activities") return { el, w: beside, h: 1, max: beside };
    return { el, w: t[size || 1], h: size === 1 ? t[3] : 1, max: (size === 1 && t[4]) || HOME_COLS };
  });
  if (!size) { items.forEach(({ el }) => { el.style.gridArea = ""; }); return; }
  const rows = [], row = (r) => (rows[r] ||= Array(HOME_COLS).fill(null));
  const cells = (t) => [...Array(t.h)].flatMap((_, i) => [...Array(t.w)].map((_, j) => [t.r + i, t.c + j]));
  for (const t of items) {
    for (let r = 0; t.r == null; r++) {
      for (let c = 0; c + t.w <= HOME_COLS && t.r == null; c++) {
        if (cells({ ...t, r, c }).every(([y, x]) => !row(y)[x])) Object.assign(t, { r, c });
      }
    }
    cells(t).forEach(([y, x]) => { row(y)[x] = t; });
  }
  while (rows.length && rows[rows.length - 1].every((x) => !x)) rows.pop(); // looked at, not used
  rows.forEach((line, r) => {
    for (let c = 0; c < HOME_COLS; c++) {
      if (line[c]) continue;
      // the free cells with the low tiles on both sides of them
      const open = (x) => x >= 0 && x < HOME_COLS && (!line[x] || line[x].h === 1);
      let a = c, b = c;
      while (open(a - 1)) a--;
      while (open(b + 1)) b++;
      const mine = [...new Set(line.slice(a, b + 1).filter(Boolean))];
      if (mine.length) {
        // a tile at its most columns keeps them, unless a tall tile stands beside
        const grow = line.some((t) => t && t.h > 1) ? mine : mine.filter((t) => t.w < t.max);
        const sum = grow.reduce((x, t) => x + t.w, 0), extra = b + 1 - a - mine.reduce((x, t) => x + t.w, 0);
        let done = 0, given = 0, at = a;
        if (grow.length) line.fill(null, a, b + 1);
        for (const t of grow.length ? mine : []) {
          if (grow.includes(t)) {
            done += t.w;
            const upTo = Math.round((done / sum) * extra);
            t.w += upTo - given;
            given = upTo;
          }
          t.c = at;
          at += t.w;
          cells(t).forEach(([y, x]) => { rows[y][x] = t; });
        }
      } else if (r) {
        for (const t of new Set(rows[r - 1].slice(a, b + 1))) {
          if (t && t.c >= a && t.c + t.w <= b + 1) { t.h++; cells(t).forEach(([y, x]) => { rows[y][x] = t; }); }
        }
      }
      c = b;
    }
  });
  items.forEach((t) => { t.el.style.gridArea = `${t.r + 1} / ${t.c + 1} / span ${t.h} / span ${t.w}`; });
}

// ---- activities ---------------------------------------------------------------------------

const homeActivities = (items) => homeTile("activities", ICON.list, tt("Latest activities"), "#/activities", "",
  `<div class="home-acts">${items.map((a) => activityTile(a, "large")).join("") || hint(tt("No activities yet."))}</div>`);

// ---- the last night -----------------------------------------------------------------------

// The night as one picture: the stages as steps in four lanes, under them on the same clock the
// stress of the night. Without the stages' times: a bar of their shares.
function homeSleep(n, rec) {
  if (!n || n.sleep == null) return "";
  const diff = n.need != null ? n.sleep - n.need : null, gold = n.score != null ? slGold(n.score) : null;
  const rating = n.rating ? tt(n.rating[0] + n.rating.slice(1).toLowerCase()) : "";
  const value = (big, small, cls = "", color = "") => `<div class="home-num ${cls}"><b${color ? ` style="color:${color}"` : ""}>${big}</b><small>${small}</small></div>`;
  const rest = homeHas(rec, "resting_hr"), lo = rest.length ? rcLow(rest, "resting_hr") : null, hi = rest.length ? rcHigh(rest, "resting_hr") : null;
  const shares = (n.curves.stages || []).length ? "" : `<div class="home-stagebar">${SL_STAGES.map(([k, label, color]) => (n[k] ? `<i style="flex:${n[k]};background:${muteDark(color)}" data-tip="${esc(`${label}: ${slDur(n[k])}`)}"></i>` : "")).join("")}</div>
    <div class="home-legend">${SL_STAGES.filter(([k]) => n[k] != null).map(([k, label, color]) => `<span><i style="background:${muteDark(color)}"></i>${label} <b>${slDur(n[k])}</b></span>`).join("")}</div>`;
  return homeTile("sleep", slMoon(), tt("Sleep"), slHref(n.day), "", `
    <div class="home-fill"><div class="home-nums">
      ${gold ? `<div class="home-num"><span class="sl-list-score" style="--d:40px;background:${gold.fill};color:${gold.ink}" data-tip="${tt("Garmin's sleep score (0–100)")}">${num(n.score)}</span><small>${rating}</small></div>` : ""}
      ${value(slDur(n.sleep), tt("asleep"))}
      ${diff != null ? value(`${diff >= 0 ? "+" : "−"}${slDur(Math.abs(diff))}`, diff >= 0 ? tt("over the need") : tt("short of the need"), diff < -900 ? "short" : "ok") : ""}
      ${n.resting != null ? value(`${num(n.resting)} bpm`, `${tt("resting")}${lo ? ` · ${tt("{0}–{1} in {2} days", num(lo.resting_hr), num(hi.resting_hr), HOME_DAYS)}` : ""}`, "", muteDark(RC_HEART)) : ""}
    </div>${shares}<div class="home-nightplot"></div></div>`,
  tt("Night from {0} to {1}", homeDayName(slAdd(n.day, -1)), homeDayName(n.day)));
}

// Draws again only when the tile got another width: the new width, else 0.
function homeWidth(box) {
  const width = box?.clientWidth || 0;
  if (!width || +box.dataset.width === width) return 0;
  box.dataset.width = width;
  return width;
}

function homeNightChart(grid, n) {
  const box = grid.querySelector(".home-nightplot"), W = homeWidth(box);
  if (!W) return;
  const stages = n.curves.stages || [], stress = n.curves.stress || [];
  if (!stages.length && stress.length < 2) return;
  const L = 62, R = 66, LANE = 21, BAR = 15, STRESS = 70, lanes = stages.length ? 4 * LANE : 0;
  const X = (t) => L + ((Math.min(n.end, Math.max(n.start, t)) - n.start) / (n.end - n.start)) * (W - L - R);
  const bottom = lanes + (stress.length > 1 ? (lanes ? 12 : 0) + STRESS : 0), out = [], f = (v) => v.toFixed(1);
  const text = (x, y, word, attrs = "") => `<text x="${f(x)}" y="${f(y)}" ${attrs}>${word}</text>`;
  // the clock: both ends of the night and the full hours between, as many as fit
  const hour = (W - L - R) / ((n.end - n.start) / 3600), step = Math.ceil(44 / hour) * 3600;
  for (let t = Math.ceil(n.start / step) * step; t < n.end; t += step) {
    out.push(`<line class="home-hour" x1="${f(X(t))}" x2="${f(X(t))}" y1="0" y2="${bottom}"/>`);
    if (X(t) - L > 38 && W - R - X(t) > 38) out.push(text(X(t), bottom + 15, slTick(t), `class="wb-tick" text-anchor="middle"`));
  }
  out.push(text(L, bottom + 15, slTick(n.start), `class="home-edge" text-anchor="middle"`), text(W - R, bottom + 15, slTick(n.end), `class="home-edge" text-anchor="middle"`));
  if (lanes) {
    const y = (level) => (3 - level) * LANE + (LANE - BAR) / 2;
    SL_STAGES.forEach(([k, label], level) => {
      const mid = y(level) + BAR / 2 + 4;
      out.push(`<rect x="${L}" y="${f(y(level))}" width="${f(W - L - R)}" height="${BAR}" rx="4" class="home-lane"/>`, text(0, mid, label, `class="wb-tick"`));
      if (n[k] != null) out.push(text(W, mid, slDur(n[k]), `class="home-edge" text-anchor="end"`));
    });
    // a step from stage to stage
    out.push(`<path class="home-step" d="${stages.slice(1).map(([a, , level], i) => `M${f(X(a))},${f(y(stages[i][2]) + BAR / 2)}V${f(y(level) + BAR / 2)}`).join("")}"/>`);
    out.push(...stages.map(([a, b, level]) => `<rect x="${f(X(a))}" y="${f(y(level))}" width="${f(Math.max(2, X(b) - X(a)))}" height="${BAR}" rx="${Math.min(4, (X(b) - X(a)) / 2).toFixed(1)}" fill="${muteDark(SL_STAGES[level][2])}" data-tip="${esc(`${SL_STAGES[level][1]}\n${slClock(a)} – ${slClock(b)}`)}"/>`));
  }
  if (stress.length > 1) {
    const v = stress.map((p) => p[1]), top = Math.max(50, ...v), each = Math.min(...stress.slice(1).map(([t], i) => t - stress[i][0])), w = Math.max(1, X(n.start + each) - L - 0.6);
    const avg = n.stress ?? wbAvg(v, (x) => x), mid = bottom - STRESS / 2;
    const zone = (x) => ttLow(SL_STRESS_NAMES[SL_STRESS_ZONES.indexOf(slStressZone(x))]);
    out.push(...stress.map(([t, x]) => { const h = Math.max(1.5, (x / top) * STRESS); return `<rect x="${f(X(t))}" y="${f(bottom - h)}" width="${f(Math.min(w, W - R - X(t)))}" height="${f(h)}" fill="${muteDark(slStressZone(x)[2])}"/>`; }),
      `<line class="home-axis" x1="${L}" x2="${W - R}" y1="${bottom}" y2="${bottom}"/>`, text(0, mid + 4, tt("Stress"), `class="wb-tick"`),
      text(W, mid - 3, tt("Average"), `class="wb-tick" text-anchor="end"`), text(W, mid + 11, num(avg), `class="home-edge" text-anchor="end"`));
    // the value under the pointer, every 10 minutes
    for (let t = n.start; t < n.end; t += 600) {
      const part = stress.filter(([x]) => x >= t && x < t + 600);
      if (!part.length) continue;
      const here = wbAvg(part, (p) => p[1]);
      out.push(`<rect x="${f(X(t))}" y="${bottom - STRESS}" width="${f(X(t + 600) - X(t))}" height="${STRESS}" fill="transparent" data-tip="${esc(tt("{0}\nStress {1} · {2}", slClock(t), num(here), tt(zone(here))))}"/>`);
    }
  }
  box.innerHTML = `<svg class="wb-svg" width="${W}" height="${bottom + 20}">${out.join("")}</svg>`;
}

// ---- training: intensity, polarization, fatigue, fitness -------------------------------------

// The time easy, moderate and hard of the last 7 days as a pyramid: easy the base. Dashed: what
// the person's model (Calendar › Next workout) asks.
function homeIntensity(d) {
  if (!d) return "";
  const total = Object.values(d.done).reduce((a, b) => a + b, 0);
  const body = total ? `<div class="home-pyramid">${[...NEXT_LEVELS].reverse().map(([k, label, color, what]) => {
    const share = d.done[k] / total, asked = d.target[k];
    const tip = tt("{0} ({1}): {2} · the model asks {3} %", tt(label), d.limits ? nextRange(k, d.limits, d.limits_by_sport) : what, hm(d.done[k]), num(asked * 100));
    return `<div data-tip="${esc(tip)}"><span>${label}</span><div><i style="width:${(share * 100).toFixed(1)}%;background:${muteDark(color)}"></i><u style="width:${(asked * 100).toFixed(1)}%"></u></div><b>${num(share * 100)} %</b></div>`;
  }).join("")}</div><div class="stat-note">${tt("Dashed: {0} model", esc(ttLow(d.models[d.model])))}</div>` : hint(tt("No training with heart rate in the last 7 days."));
  return homeTile("intensity", ICON_NEXT, tt("Intensity"), "#/calendar", "", `<div class="home-fill">${body}</div>`, tt("last 7 days"));
}

// the tiles of Calendar › Next workout, their label given by the tile's title
const homePolarization = (d) => {
  const t = d?.polarization?.time;
  return t && t.easy + t.moderate + t.hard ? homeTile("polarization", ICON_BARS, tt("Polarization"), "#/manual/next/polarization", "", `<div class="cal-next home-nx">${polarizationItem(d, true)}</div>`, tt("last 30 days")) : "";
};
const homeFatigue = (d) => (d?.fatigue ? homeTile("fatigue", ICON_FORM, tt("Fatigue"), "#/fitness", "", `<div class="cal-next home-nx">${fatigueItem(d, true)}</div>`, tt("last 7 days")) : "");

// Two weeks of both lines, every day named below; the latest values at their ends.
function homeFitnessChart(grid, s) {
  const box = grid.querySelector(".home-fitplot"), W = homeWidth(box);
  if (!W || s.length < 2) return;
  const f = (v) => v.toFixed(1), lines = [[tt("Fitness"), "ctl", muteDark(COLORS.ctl)], [tt("Fatigue"), "atl", muteDark(COLORS.atl)]];
  const all = s.flatMap((d) => [d.ctl, d.atl]).filter((v) => v != null), L = 26, R = 56, T = 6, H = 118;
  const span = Math.max(2, Math.max(...all) - Math.min(...all)), lo = Math.max(0, Math.min(...all) - span * 0.12), hi = Math.max(...all) + span * 0.12;
  const X = (i) => L + (i / (s.length - 1)) * (W - L - R), Y = (v) => T + ((hi - v) / (hi - lo)) * H, out = [], day = X(1) - X(0);
  const step = [0.5, 1, 2, 5, 10, 20, 50].find((x) => (hi - lo) / x <= 4.5) || 100;
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) out.push(`<line class="home-hour" x1="${L}" x2="${W - R}" y1="${f(Y(v))}" y2="${f(Y(v))}"/><text class="wb-tick" x="${L - 6}" y="${f(Y(v) + 4)}" text-anchor="end">${num(v, step < 1 ? 1 : 0)}</text>`);
  // every day, or every second one (or more) where they do not fit; the month at the first and at
  // its start
  const every = [1, 2, 3, 5, 7].find((k) => day * k >= 17) || 7;
  s.forEach((d, i) => {
    if ((s.length - 1 - i) % every) return;
    const month = i < every || +d.date.slice(8) <= every;
    out.push(`<line class="home-axis" x1="${f(X(i))}" x2="${f(X(i))}" y1="${T + H}" y2="${T + H + 4}"/><text class="wb-tick" x="${f(X(i))}" y="${T + H + 16}" text-anchor="middle">${+d.date.slice(8)}</text>${month ? `<text class="wb-tick" x="${f(X(i))}" y="${T + H + 29}" text-anchor="middle">${WB_MONTHS[+d.date.slice(5, 7) - 1]}</text>` : ""}`);
  });
  const path = (k) => s.map((d, i) => `${f(X(i))},${f(Y(d[k] ?? lo))}`).join("L"), last = s[s.length - 1];
  out.push(`<path d="M${L},${T + H}L${path("ctl")}L${f(W - R)},${T + H}Z" fill="${lines[0][2]}" opacity=".16"/>`, `<line class="home-axis" x1="${L}" x2="${W - R}" y1="${T + H}" y2="${T + H}"/>`);
  // the two values at the ends, kept apart
  const ends = lines.map(([label, k, color]) => ({ label, color, v: last[k], y: Y(last[k]) })).sort((a, b) => a.y - b.y);
  const apart = 29, mid = (ends[0].y + ends[1].y) / 2;
  if (ends[1].y - ends[0].y < apart) { ends[0].y = mid - apart / 2; ends[1].y = mid + apart / 2; }
  const push = Math.max(0, T + 12 - ends[0].y) - Math.max(0, ends[1].y - (T + H - 12));
  for (const [, k, color] of lines) out.push(`<path d="M${path(k)}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linejoin="round"/><circle cx="${f(W - R)}" cy="${f(Y(last[k]))}" r="4" fill="${color}" stroke="var(--surface)" stroke-width="1.5"/>`);
  for (const e of ends) out.push(`<text class="wb-tick" x="${W - R + 10}" y="${f(e.y + push - 3)}">${e.label}</text><text class="home-edge" x="${W - R + 10}" y="${f(e.y + push + 11)}" style="font-size:14px;fill:${e.color}">${num(e.v)}</text>`);
  s.forEach((d, i) => out.push(`<rect x="${f(X(i) - day / 2)}" y="${T}" width="${f(day)}" height="${H}" fill="transparent" data-tip="${esc([homeDayName(d.date), ...lines.map(([label, k]) => `${label} ${num(d[k])}`)].join("\n"))}"/>`));
  box.innerHTML = `<svg class="wb-svg" width="${W}" height="${T + H + 32}">${out.join("")}</svg>`;
}

// ---- VO2 max, HRV ------------------------------------------------------------------------------

// Running and cycling on one chart: how the watch's estimate went over half a year.
const homeVo2Sports = (s) => [["run", tt("Running")], ["ride", tt("Cycling")]].map(([g, label]) => ({ g, label, color: muteDark(VO2_COLORS[g]),
  points: s.map((d, i) => [i, d[`vo2_${g}`]]).filter(([, v]) => v != null) })).filter((x) => x.points.length);
function homeVo2(s) {
  const sports = homeVo2Sports(s);
  if (!sports.length) return "";
  return homeTile("vo2max", ICON_VO2, "VO2 max", "#/fitness", tt("VO2 max the watch estimated (ml/kg/min); running and cycling have their own."),
    `<div class="home-nums home-vo2">${sports.map((x) => `<div class="home-num"><b style="color:${x.color}">${groupIcon(x.g, 18)}${num(x.points.at(-1)[1])}</b><small>${tt("{0}<br>highest {1}", tt(x.label), num(Math.max(...x.points.map((p) => p[1]))))}</small></div>`).join("")}</div>
     <div class="home-vo2plot"></div>`, tt("last 6 months"));
}

function homeVo2Chart(grid, s) {
  const box = grid.querySelector(".home-vo2plot"), W = homeWidth(box);
  if (!W) return;
  const sports = homeVo2Sports(s), all = sports.flatMap((x) => x.points.map((p) => p[1])), f = (v) => v.toFixed(1);
  const L = 24, R = 7, T = 6, H = Math.max(110, box.clientHeight - T - 22), lo = Math.floor(Math.min(...all)) - 1, hi = Math.ceil(Math.max(...all)) + 1;
  const X = (i) => L + (i / Math.max(1, s.length - 1)) * (W - L - R), Y = (v) => T + ((hi - v) / (hi - lo)) * H, out = [];
  const step = [1, 2, 5, 10, 20].find((x) => (hi - lo) / x <= 4) || 50;
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) out.push(`<line class="home-hour" x1="${L}" x2="${W - R}" y1="${f(Y(v))}" y2="${f(Y(v))}"/><text class="wb-tick" x="${L - 6}" y="${f(Y(v) + 4)}" text-anchor="end">${num(v)}</text>`);
  let last = -Infinity;
  s.forEach((d, i) => { // the months' names at their first days
    if (!d.date.endsWith("-01") || X(i) - last < 34 || X(i) > W - 20) return;
    last = X(i);
    out.push(`<text class="wb-tick" x="${f(X(i))}" y="${T + H + 16}" text-anchor="middle">${WB_MONTHS[+d.date.slice(5, 7) - 1]}</text>`);
  });
  out.push(`<line class="home-axis" x1="${L}" x2="${W - R}" y1="${T + H}" y2="${T + H}"/>`);
  for (const x of sports) {
    const [i, v] = x.points.at(-1);
    out.push(`<path d="M${x.points.map(([k, p]) => `${f(X(k))},${f(Y(p))}`).join("L")}" fill="none" stroke="${x.color}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>`,
      `<circle cx="${f(X(i))}" cy="${f(Y(v))}" r="4.5" fill="${x.color}" stroke="var(--surface)" stroke-width="2"/>`);
  }
  for (let i = 0; i < s.length; i += 4) { // the values under the pointer
    const lines = sports.map((x) => [x.label, s[i][`vo2_${x.g}`]]).filter(([, v]) => v != null).map(([label, v]) => `${label} ${num(v, 1)}`);
    if (lines.length) out.push(`<rect x="${f(X(i - 2))}" y="${T}" width="${f(X(4) - X(0))}" height="${H}" fill="transparent" data-tip="${esc([homeDate(s[i].date), ...lines].join("\n"))}"/>`);
  }
  box.innerHTML = `<svg class="wb-svg" width="${W}" height="${T + H + 20}">${out.join("")}</svg>`;
}

const homeHas = (rec, key) => (rec?.days || []).filter((d) => d[key] != null);
function homeHrv(rec) {
  const rows = homeHas(rec, "hrv");
  if (!rows.length) return "";
  const week = rows.findLast((d) => d.hrv_week != null), st = rows[rows.length - 1], status = rcStatusOf(st);
  const word = SL_HRV_STATUS[st.hrv_status] || (status && RC_HRV_WORD[status][0].toUpperCase() + RC_HRV_WORD[status].slice(1));
  return homeTile("hrv", metricIcon("hrv", 18), "HRV", "#/wellbeing/recovery", tt("A dot a night: blue in Garmin's balanced range (the band), amber outside it, red when low. The line: the 7-day average."),
    `<div class="home-nums">${week ? `<div class="home-num"><b>${num(week.hrv_week)} ms</b><small>${tt("7-day average")}</small></div>` : ""}${word ? `<div class="home-num"><b style="color:${muteDark(RC_HRV[status] || RC_HRV.ok)}">${word}</b><small>${tt("status")}</small></div>` : ""}</div>
     <div class="home-hrv"><span data-sl-title hidden></span><div class="sl-plot"></div><div class="chart-stats" hidden></div></div>`, tt("last {0} days", HOME_DAYS));
}

// The chart of Stress & recovery in the tile, without its pills and axis title.
function homeHrvChart(grid, rec) {
  const card = grid.querySelector(".home-hrv"), own = homeWidth(card);
  if (!own) return;
  // without the axis title the room it has on the left goes to the plot
  const cut = 40, width = own + cut;
  card.style.setProperty("--cut", `${-cut}px`);
  const page = rcColumns(rec), geo = { width, pw: width - SL_L - SL_R, total: slDayIdx(page.to, page.from) + 1 };
  geo.dayW = geo.pw / geo.total;
  geo.x = (day) => SL_L + (slDayIdx(day, page.from) + 0.5) * geo.dayW;
  rcHrvChart(card, { data: rec, page, geo, heights: { hrv: 210 }, extra: {}, health: [] });
  card.onclick = (e) => {
    const day = e.target.closest("[data-from]")?.dataset.from;
    if (rec.nights.some((n) => n.day === day)) location.hash = slHref(day);
  };
}

// Without HRV: the sleep of each night, a bar a night with its stages on one another (deep at
// the bottom), so the bar is as tall as the sleep. In the HRV tile's place.
const HOME_SLEEP_STAGES = SL_STAGES.filter(([k]) => k !== "awake");
function homeSleeps(nights) {
  if (!nights.some((n) => n.sleep != null)) return "";
  return homeTile("hrv", slMoon(), tt("Sleep"), "#/sleep", tt("A bar a night: the time asleep, its stages on one another."),
    `<div class="home-sleeps"></div><div class="home-legend">${HOME_SLEEP_STAGES.map(([, label, color]) => `<span><i style="background:${muteDark(color)}"></i>${label}</span>`).join("")}</div>`,
    tt("last {0} days", HOME_DAYS));
}

function homeSleepsChart(grid, nights, today) {
  const box = grid.querySelector(".home-sleeps"), W = homeWidth(box);
  if (!W) return;
  const by = new Map(nights.map((n) => [n.day, n])), days = [...Array(HOME_DAYS)].map((_, i) => addDays(today, i + 1 - HOME_DAYS));
  const L = 26, R = 8, T = 6, H = 150, f = (v) => v.toFixed(1), out = [];
  const hi = Math.max(8, ...nights.map((n) => (n.sleep || 0) / 3600)) * 1.05;
  const slot = (W - L - R) / days.length, X = (i) => L + (i + 0.5) * slot, Y = (h) => T + ((hi - h) / hi) * H, bar = Math.max(2, slot * 0.7);
  for (let h = 0; h <= hi; h += 2) out.push(`<line class="home-hour" x1="${L}" x2="${W - R}" y1="${f(Y(h))}" y2="${f(Y(h))}"/><text class="wb-tick" x="${L - 6}" y="${f(Y(h) + 4)}" text-anchor="end">${num(h)}h</text>`);
  // a day's number under its bar where they fit, else every second (or more); the month at its start
  const every = [1, 2, 3, 5, 7].find((k) => slot * k >= 17) || 7;
  days.forEach((day, i) => {
    const n = by.get(day);
    if (!((days.length - 1 - i) % every)) {
      const month = i < every || +day.slice(8) <= every;
      out.push(`<text class="wb-tick" x="${f(X(i))}" y="${T + H + 16}" text-anchor="middle">${+day.slice(8)}</text>${month ? `<text class="wb-tick" x="${f(X(i))}" y="${T + H + 29}" text-anchor="middle">${WB_MONTHS[+day.slice(5, 7) - 1]}</text>` : ""}`);
    }
    if (!n || n.sleep == null) return;
    // the stages, else the time asleep as one bar
    const parts = HOME_SLEEP_STAGES.some(([k]) => n[k]) ? HOME_SLEEP_STAGES.filter(([k]) => n[k]) : [["sleep", tt("Asleep"), SL_STAGES[1][2]]];
    let top = 0;
    for (const [k, , color] of parts) {
      const h = n[k] / 3600;
      out.push(`<rect x="${f(X(i) - bar / 2)}" y="${f(Y(top + h))}" width="${f(bar)}" height="${f(Y(top) - Y(top + h))}" fill="${muteDark(color)}"/>`);
      top += h;
    }
    const tip = [homeDayName(day), tt("Asleep {0}", slDur(n.sleep)), ...HOME_SLEEP_STAGES.filter(([k]) => n[k] != null).map(([k, label]) => `${label} ${slDur(n[k])}`)];
    out.push(`<rect x="${f(X(i) - slot / 2)}" y="${T}" width="${f(slot)}" height="${H}" fill="transparent" data-tip="${esc(tip.join("\n"))}" data-day="${day}" style="cursor:pointer"/>`);
  });
  out.push(`<line class="home-axis" x1="${L}" x2="${W - R}" y1="${T + H}" y2="${T + H}"/>`);
  box.innerHTML = `<svg class="wb-svg" width="${W}" height="${T + H + 32}">${out.join("")}</svg>`;
  box.onclick = (e) => { const day = e.target.closest("[data-day]")?.dataset.day; if (day) location.hash = slHref(day); };
}

// ---- badges -----------------------------------------------------------------------------------

function homeBadges(d) {
  if (!d?.total?.badges) return "";
  return homeTile("badges", metricIcon("garmin_badge", 18), tt("Garmin badges"), "#/stats?tab=timeline", tt("All Garmin badges; a repeated badge counts every time. Below the latest ones."),
    `<div class="home-nums"><div class="home-num badge-sum"><b>${tt("{0} points", num(d.total.points))}</b><small>${tt("{0} badges", num(d.total.badges))}</small></div></div>
     <div class="home-badges">${d.latest.map((b) => `<div><span title="${esc(b.name)}">${esc(b.name)}</span><small>${homeDate(b.day)}</small></div>`).join("")}</div>`);
}
