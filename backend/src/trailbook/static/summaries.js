// Chart summaries on the Fitness page: a few sentences under a chart about what it shows in
// the visible period (the Time filter and zoom). Rules, not AI: facts are found in the series,
// each with a condition it must meet in the data and a priority; the text takes the main ones
// always, the others while there is room. The same period gives the same text; the wording
// varies with the data (a choice seeded by the period). docs/MANUAL.md › Chart summaries.
//   Order of what counts: 1 quality (says something, reads well, no repeats), 2 accuracy
//   (only what the data supports), 3 depth (causes, not only numbers), 4 length (~330
//   characters as a target; no sentence is made up to reach it).

const SUM_MIN = 330, SUM_SOFT_MAX = 650, SUM_MAX_SENT = 6;
// Sport groups: [one session, more of them].
const SUM_SPORT = {
  run: ["run", "runs"], ride: ["ride", "rides"], swim: ["swim", "swims"], walk: ["walk", "walks"], hike: ["hike", "hikes"],
  winter: ["winter session", "winter sports"], water: ["water session", "water sports"], fitness: ["gym session", "gym sessions"],
  mind_body: ["mind and body session", "mind and body sessions"], climbing: ["climb", "climbing sessions"],
  racket: ["racket session", "racket sports"], team: ["team session", "team sports"], combat: ["combat session", "combat sports"],
  multisport: ["multisport session", "multisport sessions"], other: ["session", "other activities"],
};
const SUM_ZONE_WORD = { Detraining: "in detraining", Fresh: "fresh", Neutral: "neutral", Productive: "in the productive zone", Overreaching: "overreaching" };
// What each zone means, in the Manual's words (Form and ramp zones).
const SUM_ZONE_MEAN = {
  Detraining: ["a long rest, fitness is falling", "rested so long that fitness fades"],
  Fresh: ["rested, the zone to race in", "rested and ready for a hard session or a race"],
  Neutral: ["little stimulus, fitness is kept but not built", "neither fresh nor tired, so fitness is kept, not built"],
  Productive: ["a training load that builds fitness", "tired in the way that builds fitness"],
  Overreaching: ["more than you recover from, plan easy days", "deeper than you recover from: plan easy days"],
};
const SUM_BAND = { Productive: "the green band", Overreaching: "the red band", Fresh: "the blue band", Neutral: "the grey band", Detraining: "the top band" };
const SUM_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const SUM_MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// Dates and stretches in the text are marked for the chart, which draws a line on a date or
// shades a stretch while the words are hovered: \uE000d:2026-08-24\uE001words\uE002 (a day) and
// \uE000r:2026-09-22~2026-09-28\uE001words\uE002 (a stretch); t (activity-clock stretches) and l (a link)
// only in the text under the route. SUM_TOKEN finds them; plain() drops them.
const SUM_TOKEN = /\uE000([drstl]):([^\uE001]*)\uE001([^\uE002]*)\uE002/g;
const sumTok = (kind, at, words) => `\uE000${kind}:${at}\uE001${words}\uE002`;
const sumPlain = (t) => t.replace(SUM_TOKEN, "$3");
const sumMs = (d) => Date.parse(d + "T00:00:00Z");
const sumDays = (a, b) => Math.round((sumMs(b) - sumMs(a)) / 86400000);
// A number with its sign (a typographic minus in the text).
const sumSg = (v, d = 0) => { const r = Number(v.toFixed(d)) || 0; return `${r > 0 ? "+" : r < 0 ? "−" : ""}${num(Math.abs(r), d)}`; };
const sumPer = (x) => num(x, x < 2 ? 1 : 0);
const sumHm = (sec) => { const m = Math.round((sec || 0) / 60), h = Math.floor(m / 60); return h ? `${h}:${String(m % 60).padStart(2, "0")} h` : `${m} min`; };
const sumSum = (a) => a.reduce((x, y) => x + y, 0);
const sumArgmax = (v, i0 = 0, i1 = v.length) => { let b = i0; for (let i = i0; i < i1; i++) if (v[i] > v[b]) b = i; return b; };
const sumArgmin = (v, i0 = 0, i1 = v.length) => { let b = i0; for (let i = i0; i < i1; i++) if (v[i] < v[b]) b = i; return b; };
// The same key always picks the same wording.
function sumPick(key, options) {
  let h = 2166136261;
  for (const ch of key) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return options[h % options.length];
}
const sumSport = (cat, plural = false) => (SUM_SPORT[cat] || [cat, cat])[plural ? 1 : 0];
const sumFormZone = (t) => FORM_ZONES.find(([lo, hi]) => t >= lo && t < hi)?.[2] || "Neutral";

// The period: the last stretch of days without a gap (years not side by side break it).
// ill: illnesses and injuries from Health ({ day, end, title }), for the breaks they explain.
function sumContext(days, acts, first, today, ill = []) {
  let k = days.length;
  while (k > 0 && !days[k - 1].gap) k--;
  const s = days.slice(k).filter((d) => d.ctl != null);
  const dates = s.map((d) => d.date), set = new Set(dates);
  const c = {
    n: s.length, dates, ctl: s.map((d) => d.ctl), atl: s.map((d) => d.atl), tsb: s.map((d) => d.tsb ?? 0),
    load: s.map((d) => d.load || 0), ramp: s.map((d) => d.ramp ?? 0), first, days: s,
    acts: acts.filter((a) => set.has(a.day) && (a.load || 0) > 0),
  };
  if (!c.n) return c;
  c.start = dates[0]; c.end = dates[c.n - 1]; c.now = c.end === today;
  c.year = c.end.slice(0, 4); c.key = c.start + c.end;
  c.wk = c.load.map((_, i) => sumSum(c.load.slice(Math.max(0, i - 6), i + 1)));
  c.lab = (d) => `${Number(d.slice(8, 10))} ${SUM_MON[Number(d.slice(5, 7)) - 1]}${d.slice(0, 4) === c.year ? "" : " " + d.slice(0, 4)}`;
  c.day = (d) => sumTok("d", d, c.lab(d));
  c.when = c.now ? sumTok("d", c.end, "now") : `on ${c.day(c.end)}`;
  // a stretch of days i0…i1 (the words inside lose their own marks)
  c.rng = (i0, i1, words) => sumTok("r", `${dates[Math.max(0, i0)]}~${dates[Math.min(c.n - 1, i1)]}`, sumPlain(words));
  // "the last 7 days", "its last two weeks"…: the stretch they mean (not inside a mark)
  c.mark = (t) => t && t.split(/(\uE000[^\uE002]*\uE002)/).map((part) => (part.startsWith("\uE000") ? part
    : part.replace(/\b((?:[Ii]n |[Oo]ver )?(?:[Tt]he|[Ii]ts|[Yy]our) last (7 days|two weeks))\b/g, (m, all, what) => c.rng(c.n - (what === "7 days" ? 7 : 14), c.n - 1, all)))).join("");
  c.marked = (F) => F.map((f) => { const g = [...f]; g[2] = c.mark(g[2]); if (g[4]) g[4] = c.mark(g[4]); return g; });
  c.stats = (i0, i1) => {
    const ds = new Set(dates.slice(i0, i1)), a = c.acts.filter((x) => ds.has(x.day)), w = Math.max((i1 - i0) / 7, 1e-9), by = {};
    a.forEach((x) => { by[x.category] = (by[x.category] || 0) + x.load / w; });
    return { n: a.length, perWeek: a.length / w, loadWeek: sumSum(a.map((x) => x.load)) / w, by };
  };
  c.breaks = (i0, i1, min = 5) => {
    const out = []; let st = null;
    for (let i = i0; i <= i1; i++) {
      if (!c.load[i]) { if (st == null) st = i; } else { if (st != null && i - st >= min) out.push([st, i - 1]); st = null; }
    }
    if (st != null && i1 + 1 - st >= min) out.push([st, i1]);
    return out;
  };
  // the illness that explains days i0…i1 without training: under way then, or begun at most 2
  // days before (an entry without an end date counts as its first day only)
  c.illDuring = (i0, i1) => ill.filter((e) => e.day <= dates[i1] && sumDays(e.end || e.day, dates[i0]) <= 2).at(-1) || null;
  c.illName = (e) => `“${e.title}”`;
  c.longestBreak = (i0, i1, min) => c.breaks(i0, i1, min).reduce((b, x) => (!b || x[1] - x[0] > b[1] - b[0] ? x : b), null);
  // Too little training for trends: under one activity in two weeks, or fitness under 8.
  // (with no activity list at hand only by fitness)
  c.sparse = (acts.length > 0 && c.acts.length < Math.max(2, c.n / 14)) || Math.max(...c.ctl) < 8;
  return c;
}

// Phases of the fitness line (rise / fall / hold, at least 21 days), from weekly turning
// points; each inner turn is moved to the real high or low within 6 days.
function sumSegments(v, minLen = 21) {
  const n = v.length, span = Math.max(...v) - Math.min(...v) || 1;
  const kind = (i, j) => { const dv = v[j] - v[i]; return Math.abs(dv) < Math.max(2.5, 0.14 * span) ? "hold" : dv > 0 ? "rise" : "fall"; };
  if (n < 2 * minLen) return [[0, n - 1, kind(0, n - 1)]];
  const idx = []; for (let i = 0; i < n; i += 7) idx.push(i);
  if ((n - 1) % 7) idx.push(n - 1);
  const piv = [idx[0]];
  for (let k = 1; k < idx.length - 1; k++) if ((v[idx[k]] - v[idx[k - 1]]) * (v[idx[k + 1]] - v[idx[k]]) < 0) piv.push(idx[k]);
  piv.push(idx[idx.length - 1]);
  let segs = piv.slice(0, -1).map((p, k) => [p, piv[k + 1]]);
  while (segs.length > 1) {
    const same = segs.findIndex((sg, k) => k < segs.length - 1 && kind(...sg) === kind(...segs[k + 1]));
    if (same >= 0) { segs.splice(same, 2, [segs[same][0], segs[same + 1][1]]); continue; }
    let k = 0; segs.forEach((sg, i) => { if (sg[1] - sg[0] < segs[k][1] - segs[k][0]) k = i; });
    if (segs[k][1] - segs[k][0] >= minLen) break;
    if (k === 0 || (k < segs.length - 1 && segs[k - 1][1] - segs[k - 1][0] > segs[k + 1][1] - segs[k + 1][0])) segs.splice(k, 2, [segs[k][0], segs[k + 1][1]]);
    else segs.splice(k - 1, 2, [segs[k - 1][0], segs[k][1]]);
  }
  segs = segs.map((sg) => [...sg]);
  for (let k = 0; k < segs.length - 1; k++) {
    const j = segs[k][1], lo = Math.max(segs[k][0] + 1, j - 6), hi = Math.min(segs[k + 1][1] - 1, j + 6);
    const j2 = v[j] >= v[segs[k][0]] ? sumArgmax(v, lo, hi + 1) : sumArgmin(v, lo, hi + 1);
    segs[k][1] = segs[k + 1][0] = j2;
  }
  return segs.map(([i, j]) => [i, j, kind(i, j)]);
}

// Facts [order, priority, text] → the text: priority 0-1 always, 2-3 while there is room
// (up to ~650 characters), 4-5 only to reach ~330; at most 6 sentences, in narrative order.
// With cols ([[title, last order]]): the sentences in columns by their order ([{ title, text }],
// empty ones left out), each in its column wording when it has one (f[4]: without the words its
// title already says); a single column stays plain text, without a title. softMax, maxSent: more
// room where each line needs explaining (Monotony and strain).
function sumCompose(facts, cols = null, { softMax = SUM_SOFT_MAX, maxSent = SUM_MAX_SENT } = {}) {
  const chosen = []; let len = 0;
  for (const f of [...facts].sort((a, b) => a[1] - b[1])) {
    if (chosen.length >= maxSent || (f[1] >= 4 && len >= SUM_MIN)) break;
    const size = sumPlain(f[2]).length;
    if (f[1] >= 2 && len + size > softMax) continue;
    chosen.push(f); len += size + 1;
  }
  chosen.sort((a, b) => a[0] - b[0]);
  const text = (fs, col = false) => fs.map((f) => (col && f[4]) || f[2]).join(" ");
  if (!cols) return text(chosen);
  const out = cols.map(([title, upTo], k) => ({ title, text: text(chosen.filter((f) => f[0] <= upTo && (!k || f[0] > cols[k - 1][1])), true) })).filter((x) => x.text);
  return out.length > 1 ? out : text(chosen);
}
// Reading hints: the best two that fit (lowest rank; ties in the order given).
const sumHints = (cands, k = 2) => new Set(Object.entries(cands).filter(([, r]) => r != null).map(([nm, r], i) => [r, i, nm]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, k).map((x) => x[2]));
const sumSession = (a) => `${sumHm(a.time_s)} ${sumSport(a.category)}`;

// ---- Fitness and fatigue -----------------------------------------------------------------
//   fatigue: false - the fatigue line is hidden (Options), so nothing is said about it
function fitnessSummary(days, acts, first, today, { fatigue = true, ill = [] } = {}) {
  const c = sumContext(days, acts, first, today, ill);
  const { n, ctl, atl, dates, key } = c, F = [];
  if (n < 3) return "Too few days to describe: choose a longer period.";
  const total = sumSum(c.load);
  if (Math.max(...ctl) < 1 && !total) {
    return "No training with a load in this period, so there is no fitness or fatigue to show. "
      + "Fitness comes only from recorded activities with heart rate, power or pace; once you train again, both lines start from zero and rise within days.";
  }
  if (first && first > c.start) F.push([5, 0, `Your history starts on ${c.day(first)}, so the lines start from zero there.`]);
  if (!total) {
    F.push([10, 0, ctl[0] - ctl[n - 1] >= 1
      ? `No training with a load in this period: fitness kept fading from ${num(ctl[0])} to ${num(ctl[n - 1])} ${c.when}, about a third every 6 weeks without training.`
      : `No training with a load in this period, and fitness stayed near zero (${num(ctl[n - 1])} ${c.when}).`]);
    F.push([40, 0, `Fatigue ${atl[n - 1] < 1 ? "is gone" : `fell to ${num(atl[n - 1])} ${c.when}`}, so form is ${sumSg(c.tsb[n - 1])}${c.tsb[n - 1] >= 1 ? ": rested, but with less and less fitness to be fresh for." : "."}`, true]);
    F.push([50, 1, "Fitness rises again within a week or two of regular training."]);
    return sumCompose(c.marked(F.filter((f) => fatigue || !f[3])));
  }
  if (c.sparse) return sumCompose(c.marked([...F, ...sparseFitness(c)].filter((f) => fatigue || !f[3])));

  // 1. The shape of fitness.
  const segs = n >= 21 ? sumSegments(ctl) : [[0, n - 1, Math.abs(ctl[n - 1] - ctl[0]) < 1.5 ? "hold" : ctl[n - 1] > ctl[0] ? "rise" : "fall"]];
  const ch = ctl[n - 1] - ctl[0];
  const pct = ctl[0] >= 5 && Math.abs(ch) >= 1 ? ` (${sumSg((ch / ctl[0]) * 100)} %)` : "";
  const imax = sumArgmax(ctl), imin = sumArgmin(ctl);
  let covered = new Set([0, n - 1, ...segs.map((x) => x[1])]);
  const up = (k) => sumPick(key + k, ["rose", "grew", "climbed"]), down = (k) => sumPick(key + k, ["fell", "dropped", "eased"]);
  if (segs.length === 1) {
    const k = segs[0][2];
    if (k === "hold") {
      F.push([10, 0, `Fitness held steady around ${num(sumSum(ctl) / n)} (between ${num(Math.min(...ctl))} and ${num(Math.max(...ctl))}) and ${c.now ? "is" : "was"} ${num(ctl[n - 1])} ${c.when}.`]);
    } else {
      const verb = k === "rise" ? (ctl[0] < 10 ? "was built" : up("")) : down("");
      const hi = imax >= 3 && imax <= n - 4 && ctl[imax] - Math.max(ctl[0], ctl[n - 1]) >= 3 ? `, with a high of ${num(ctl[imax])} on ${c.day(dates[imax])}` : "";
      F.push([10, 0, `Fitness ${verb} from ${num(ctl[0])} to ${num(ctl[n - 1])} ${c.now ? c.when : "by " + c.day(c.end)}${pct}${hi}.`]);
      covered.add(imax);
    }
  } else if (segs.length === 2 && segs[0][2] !== "hold" && segs[1][2] !== "hold") {
    const i = segs[0][1];
    F.push([10, 0, segs[0][2] === "rise"
      ? `Fitness ${c.rng(0, i, `${up("p")} from ${num(ctl[0])} to its high of ${num(ctl[i])} on ${c.lab(dates[i])}`)}, then ${c.rng(i, n - 1, `${down("q")} to ${num(ctl[n - 1])} ${c.now ? "now" : "on " + c.lab(c.end)}`)}${pct}.`
      : `Fitness ${c.rng(0, i, `${down("p")} from ${num(ctl[0])} to ${num(ctl[i])} on ${c.lab(dates[i])}`)} and ${c.rng(i, n - 1, `${c.now ? "has risen since" : "rose again"} to ${num(ctl[n - 1])} ${c.now ? "now" : "on " + c.lab(c.end)}`)}.`]);
  } else {
    // The path through the turning points, at most 4 moves; the high and the low always on it.
    let pts = [0, ...segs.map((x) => x[1])];
    const span = Math.max(...ctl) - Math.min(...ctl), thr = Math.max(2.5, 0.08 * span);
    for (const e of [imax, imin]) if (e > 0 && e < n - 1 && pts.every((p) => Math.abs(e - p) > 7)) pts = [...pts, e].sort((a, b) => a - b);
    const mk = (i, j) => { const dv = ctl[j] - ctl[i]; return Math.abs(dv) < thr ? 0 : Math.sign(dv); };
    for (let again = true; again && pts.length > 2;) {
      again = false;
      for (let k = 1; k < pts.length - 1; k++) if (mk(pts[k - 1], pts[k]) === mk(pts[k], pts[k + 1])) { pts.splice(k, 1); again = true; break; }
    }
    while (pts.length > 5) {
      let k = 1; for (let m = 1; m < pts.length - 2; m++) if (Math.abs(ctl[pts[m]] - ctl[pts[m + 1]]) < Math.abs(ctl[pts[k]] - ctl[pts[k + 1]])) k = m;
      pts.splice(k, 2);
    }
    let bandHigh = false;
    const moves = pts.slice(0, -1).map((i, m) => {
      const j = pts[m + 1], last = j === n - 1, dv = ctl[j] - ctl[i];
      const at = last ? (c.now ? "now" : `by ${c.day(dates[j])}`) : `on ${c.day(dates[j])}`;
      const mark = j === imax ? "its high of " : j === imin && !last ? "its low of " : "";
      const from = m === 0 ? ` from ${num(ctl[i])}` : "";
      if (Math.abs(dv) < thr) {
        const part = ctl.slice(i, j + 1), lo = Math.min(...part), hi = Math.max(...part);
        if (hi - lo >= 6 && i <= imax && imax <= j) bandHigh = true;
        const band = hi - lo < 6 ? `held around ${num((lo + hi) / 2)}` : `moved between ${num(lo)} and ${num(hi)}`;
        return c.rng(i, j, !last ? `${band} until ${c.lab(dates[j])}` : c.now ? `has ${band} since (${num(ctl[j])} now)` : `${band} since, ending at ${num(ctl[j])}`);
      }
      return c.rng(i, j, `${dv > 0 ? (m === 0 && ctl[i] < 10 ? "was built" : up(i)) : down(i)}${from} to ${mark}${num(ctl[j])} ${at}`);
    });
    covered = new Set([...pts, ...(bandHigh ? [imax] : [])]);
    F.push([10, 0, `Fitness ${moves.slice(0, -1).join(", ")} and ${moves[moves.length - 1]}.`]);
  }
  if (imax >= 7 && imax <= n - 8 && [...covered].every((j) => Math.abs(imax - j) > 7) && ctl[imax] - Math.max(ctl[0], ctl[n - 1]) >= 3) {
    F.push([15, 2, `Its high was ${num(ctl[imax])} on ${c.day(dates[imax])}.`]);
  }

  // 2. Why: the load before and after the last turn, or across the period.
  let turn = null;
  if (n >= 42) {
    const ls = segs[segs.length - 1];
    if (segs.length > 1 && ls[2] !== "hold" && ls[1] - ls[0] >= 14) turn = ls[0];
    else if (segs.length === 1 && segs[0][2] !== "hold") {
      let best = 0; for (let i = 0; i < n - 28; i++) if (Math.abs(ctl[i + 28] - ctl[i]) > Math.abs(ctl[best + 28] - ctl[best])) best = i;
      if (best >= 14 && Math.abs(ctl[best + 28] - ctl[best]) >= 0.6 * Math.abs(ch)) turn = best;
    }
  }
  let usedBreak = false, mechanism = false;
  if (turn != null && turn >= 14) {
    const b = c.stats(Math.max(0, turn - 42), turn), a = c.stats(turn, n);
    const falling = ctl[n - 1] < ctl[turn], verb = falling ? "drop" : "rise";
    const ref = falling ? Math.max(...ctl) : Math.min(...ctl);
    const share = Math.abs(ctl[turn] - ctl[n - 1]) / Math.max(Math.abs(ref - ctl[n - 1]), 1e-9);
    const earlier = sumSum(segs.slice(0, -1).filter((x) => x[2] === (falling ? "fall" : "rise")).map(([i, j]) => Math.abs(ctl[j] - ctl[i]))) >= 0.5 * Math.abs(ctl[turn] - ctl[n - 1]);
    const lead = share >= 0.6 && !earlier ? `Most of the ${verb} came ${c.rng(turn, n - 1, `after ${c.lab(dates[turn])}`)}` : `The ${c.now ? "last" : "final"} ${verb} ${c.rng(turn, n - 1, `began on ${c.lab(dates[turn])}`)}`;
    const hold = 7 * ctl[turn];
    let s;
    if (Math.abs(a.loadWeek - b.loadWeek) < 0.12 * Math.max(b.loadWeek, 1)) {
      mechanism = true;
      s = `${lead}: you trained much as before (${sumPer(a.perWeek)} activities, a load of ${num(a.loadWeek)} a week), but that is ${a.loadWeek > hold ? "above" : "below"} the ${num(hold)} a week that keeps a fitness of ${num(ctl[turn])} level, so it kept ${a.loadWeek > hold ? "rising" : "falling"}`;
    } else if (Math.abs(a.perWeek - b.perWeek) < 0.25 * Math.max(a.perWeek, b.perWeek, 0.1)) {
      s = `${lead}: you trained about as often as before (${sumPer(a.perWeek)} activities a week), but ${falling ? "lighter" : "harder"}: a weekly load of ${num(a.loadWeek)} instead of ${num(b.loadWeek)}`;
    } else {
      s = `${lead}: since then you did ${sumPer(a.perWeek)} activities a week on average instead of ${sumPer(b.perWeek)}, a weekly load of ${num(a.loadWeek)} instead of ${num(b.loadWeek)}`;
    }
    const diff = {};
    new Set([...Object.keys(a.by), ...Object.keys(b.by)]).forEach((k) => { diff[k] = (a.by[k] || 0) - (b.by[k] || 0); });
    const ks = Object.keys(diff);
    if (ks.length) {
      const k = ks.reduce((p, q) => (falling ? diff[q] < diff[p] : diff[q] > diff[p]) ? q : p);
      if (Math.abs(diff[k]) >= 30 && Math.abs(diff[k]) >= 0.3 * Math.abs(a.loadWeek - b.loadWeek)) s += `, mostly ${diff[k] < 0 ? "fewer" : "more"} ${sumSport(k, true)}`;
    }
    const brk = c.longestBreak(turn, n - 1);
    if (brk) {
      usedBreak = true;
      const ln = brk[1] - brk[0] + 1;
      const sick = c.illDuring(brk[0], brk[1]);
      s += brk[1] === n - 1 ? `, and ${c.rng(brk[0], brk[1], `no training for the last ${num(ln)} days`)}${sick ? `, during ${c.illName(sick)}` : ""}`
        : `, with ${c.rng(brk[0], brk[1], `a ${num(ln)}-day break from ${c.lab(dates[brk[0]])}`)}${sick ? `, when you logged ${c.illName(sick)}` : ""}`;
    }
    F.push([20, 1, s + "."]);
  } else {
    const st = c.stats(0, n);
    let s = sumPick(key + "w", [
      `You did ${sumPer(st.perWeek)} activities a week on average, a weekly load of ${num(st.loadWeek)}`,
      `On average you trained ${sumPer(st.perWeek)} times a week, for a weekly load of ${num(st.loadWeek)}`,
      `A typical week had ${sumPer(st.perWeek)} activities and a load of ${num(st.loadWeek)}`,
    ]);
    const months = {};
    dates.forEach((d, i) => { (months[d.slice(0, 7)] ??= []).push(c.load[i]); });
    const full = Object.entries(months).filter(([, v]) => v.length >= 28).map(([m, v]) => [m, (sumSum(v) / v.length) * 7]);
    const month = (m, words) => c.rng(dates.findIndex((d) => d.startsWith(m)), dates.findLastIndex((d) => d.startsWith(m)), words);
    const mname = (m) => SUM_MONTHS[Number(m.slice(5, 7)) - 1] + (m.slice(0, 4) === c.year ? "" : " " + m.slice(0, 4));
    if (n >= 120 && full.length >= 4) {
      const hi = full.reduce((p, q) => (q[1] > p[1] ? q : p)), lo = full.reduce((p, q) => (q[1] < p[1] ? q : p));
      s += `; the busiest month was ${month(hi[0], mname(hi[0]))} (${num(hi[1])} a week), the quietest ${month(lo[0], mname(lo[0]))} (${num(lo[1])})`;
    } else if (n >= 56) {
      const b = c.stats(0, 28), a = c.stats(n - 28, n);
      if (Math.abs(a.loadWeek - b.loadWeek) >= 0.15 * Math.max(b.loadWeek, 1)) s += `, ${a.loadWeek > b.loadWeek ? "growing" : "falling"} from ${num(b.loadWeek)} ${c.rng(0, 27, "in the first 4 weeks")} to ${num(a.loadWeek)} ${c.rng(n - 28, n - 1, "in the last 4")}`;
    }
    F.push([20, 1, s + "."]);
  }
  if (!usedBreak) {
    const brk = c.longestBreak(0, n - 1);
    if (brk) {
      const ln = brk[1] - brk[0] + 1;
      const sick = c.illDuring(brk[0], brk[1]), during = sick ? `, during ${c.illName(sick)}` : "";
      F.push([25, ln >= 7 ? 2 : 4, brk[1] === n - 1 ? `${c.rng(brk[0], brk[1], `No training for the last ${num(ln)} days`)}${during}.` : `The longest break was ${c.rng(brk[0], brk[1], `${num(ln)} days, from ${c.lab(dates[brk[0]])}`)}${during}${ln >= 7 ? ", and fitness dipped with it" : ""}.`]);
    }
  }
  if (n <= 62) F.push([26, 4, `You rested on ${num(c.load.filter((x) => !x).length)} of the ${num(n)} days.`]);

  // 3. Sports, a too fast rise or the heaviest week, the biggest session.
  const by = {};
  c.acts.forEach((x) => { by[x.category] = (by[x.category] || 0) + x.load; });
  const top = Object.entries(by).sort((p, q) => q[1] - p[1]);
  if (top.length) {
    let s = `${sumSport(top[0][0], true).replace(/^./, (x) => x.toUpperCase())} gave ${num((top[0][1] / total) * 100)} % of the load`;
    if (top.length > 1 && top[1][1] / total >= 0.1) s += `, ${sumSport(top[1][0], true)} ${num((top[1][1] / total) * 100)} %`;
    F.push([30, top.length > 1 ? 4 : 5, s + "."]);
  }
  const ir = sumArgmax(c.ramp);
  if (c.ramp[ir] > 8 && n >= 14) {
    const base = ir >= 7 ? ctl[ir - 7] : ctl[0];
    if (base >= 10) F.push([35, 2, `Fitness rose too fast ${c.rng(ir - 6, ir, `in the week to ${c.lab(dates[ir])}`)} (${sumSg(c.ramp[ir], 1)} in 7 days, over 8, where the risk of overload grows): a load of ${num(c.wk[ir])}, ${num(c.wk[ir] / Math.max(base * 7, 1), 1)} × your usual then.`]);
  } else if (n >= 21) {
    const iw = sumArgmax(c.wk, 6), base = ctl[Math.max(0, iw - 7)];
    if (base >= 10 && c.wk[iw] > 1.4 * base * 7) F.push([36, 3, `${c.rng(iw - 6, iw, `The heaviest week ended on ${c.lab(dates[iw])}`)}: a load of ${num(c.wk[iw])}, ${num(c.wk[iw] / (base * 7), 1)} × your usual then.`]);
  }
  if (c.acts.length) {
    const big = c.acts.reduce((p, q) => (q.load > p.load ? q : p));
    F.push([37, 5, `The biggest single session was a ${sumSession(big)} on ${c.day(big.day)} (load ${num(big.load)}).`]);
  }

  // 4. Fatigue, with the reading hints (at most two).
  const a1 = atl[n - 1], alo = Math.min(...atl);
  const a7 = atl.map((_, i) => (i >= FATIGUE_AVG_DAYS - 1 ? sumSum(atl.slice(i - FATIGUE_AVG_DAYS + 1, i + 1)) / FATIGUE_AVG_DAYS : -Infinity));
  const i7 = n >= FATIGUE_AVG_DAYS ? sumArgmax(a7) : null;
  const ahi = i7 != null ? a7[i7] : Math.max(...atl);
  const pos = (a1 - alo) / (ahi - alo || 1);
  const H = sumHints({
    swing: n >= 14 ? (n >= 28 && Math.max(...atl) - alo > 2 * (Math.max(...ctl) - Math.min(...ctl)) ? 1 : 3) : null,
    gap: c.tsb[n - 1] >= 5 || c.tsb[n - 1] <= -10 ? 1 : 2,
    scale: mechanism || ctl[n - 1] < 10 ? null : 2,
  });
  const swingNote = H.has("swing") ? `, a peak that fitness, built over 6 weeks, barely shows` : "";
  const peak = i7 != null ? `its hardest 7 days (Max fatigue) averaged ${num(ahi)} ${c.rng(i7 - 6, i7, `in the week to ${c.lab(dates[i7])}`)}${swingNote}` : `its high was ${num(ahi)}`;
  const where = pos <= 0.15 ? sumPick(key + "lo", ["near the lowest of the period", "about as low as it got in this period"])
    : pos >= 0.85 ? sumPick(key + "hi", ["near the highest of the period", "about as high as it got in this period"])
    : `above its low of ${num(alo)}; ${peak}`;
  const is = c.now ? "is" : "was";
  const m14 = sumSum(atl.slice(-14)) / Math.min(14, n), mean = sumSum(atl) / n;
  const tail = pos <= 0.15 && ahi > 1.3 * a1 && n >= 14 && i7 != null ? `; ${peak}.` : ".";
  let fat;
  if (turn != null && ctl[n - 1] < ctl[turn] && m14 < mean) fat = sumPick(key + "f", [`Fatigue went down with fitness and ${is} ${num(a1)} ${c.when}, ${where}`, `Fatigue followed fitness down and ${is} ${num(a1)} ${c.when}, ${where}`]);
  else if (n >= 14 && m14 < 0.85 * mean) fat = sumPick(key + "f", [`Fatigue eased in the last two weeks and ${is} ${num(a1)} ${c.when}, ${where}`, `Over the last two weeks fatigue went down, to ${num(a1)} ${c.when}, ${where}`, `Fatigue ${c.now ? "has eased" : "eased"} to ${num(a1)} ${c.when} after two lighter weeks, ${where}`]);
  else if (n >= 14 && m14 > 1.15 * mean) fat = sumPick(key + "f", [`Fatigue rose in the last two weeks and ${is} ${num(a1)} ${c.when}, ${where}`, `Over the last two weeks fatigue went up, to ${num(a1)} ${c.when}, ${where}`, `Fatigue ${c.now ? "has climbed" : "climbed"} to ${num(a1)} ${c.when} in the last two weeks, ${where}`]);
  else fat = sumPick(key + "f", [`Fatigue ${is} ${num(a1)} ${c.when}, ${where}`, `${c.now ? "Now" : `On ${c.day(c.end)}`} fatigue ${is} ${num(a1)}, ${where}`]);
  F.push([40, 0, fat + (where.includes("Max fatigue") ? "." : tail), true]);
  if (H.has("gap")) {
    const t = c.tsb[n - 1], asof = c.when;
    if (t >= 5) F.push([45, 1, sumPick(key + "g", [`It ${is} below fitness, so the Form chart below shows ${sumSg(t)} ${asof}: rested.`, `With fatigue under fitness, form below ${is} ${sumSg(t)} ${asof}: rested.`]), true]);
    else if (t <= -10) F.push([45, 1, sumPick(key + "g", [`It ${is} above fitness, so the Form chart below shows ${sumSg(t)} ${asof}: tired, which is how training builds fitness.`, `With fatigue over fitness, form below ${is} ${sumSg(t)} ${asof}: tired, the way training builds fitness.`]), true]);
    else F.push([45, 2, `The two lines ${c.now ? "are" : "were"} close, so the Form chart below shows ${sumSg(t)} ${asof}: neither fresh nor tired.`, true]);
  }
  if (H.has("scale")) F.push([12, 2, sumPick(key + "s", [`A fitness of ${num(ctl[n - 1])} means you are used to about ${num(Math.round(ctl[n - 1] * 0.7) * 10)} load a week.`, `Both lines are in load per day: a fitness of ${num(ctl[n - 1])} is what about ${num(Math.round(ctl[n - 1] * 0.7) * 10)} a week keeps level.`])]);

  // 5. The last 7 days (in columns under their own title: "No training: …", "A light week: …").
  if (n >= 10) {
    const l7 = sumSum(c.load.slice(-7)), usual = ctl[n - 8] * 7, r = usual > 3 ? l7 / usual : null;
    const lead = c.now ? "In the last 7 days" : "In its last 7 days";
    const was = c.now ? "is" : "was", fit = (now, past) => (c.now ? now : past);
    if (!l7) {
      F.push([50, 1, sumPick(key + "7", [`${lead} there was no training: fitness fades by about 2 % a day without it.`, `${fit("The last 7 days were", "Its last 7 days were")} without training, and fitness fades by about 2 % a day without it.`]), false,
        "No training: fitness fades by about 2 % a day without it."]);
    } else if (r != null) {
      // compared with the average fitness stands for (7 × fitness = about the weekly load of the
      // last 6 weeks), and what the model does with it: said as its rule, not as a finding
      const of = fit("what you averaged over the last 6 weeks", "the average of the 6 weeks before");
      const avg = fit("your average of the last 6 weeks", "the average of the 6 weeks before");
      const frac = r >= 0.45 && r <= 0.55 ? "about half of" : `${num(r * 100)} % of`;
      const days = fit("The last 7 days", "Its last 7 days");
      if (r >= 1.1) {
        const again = ctl.slice(Math.max(0, n - 42), n - 8).some((v, i) => v > ctl[Math.max(0, n - 42) + i + 7] + 1) ? " again" : "";
        const rule = ctl[n - 1] > ctl[n - 8] ? "; a week over that average raises fitness." : ", but fitness has not risen yet.";
        const body = `${num(l7)}, ${num(r, 1)} × ${avg}${rule}`;
        F.push([50, 1, sumPick(key + "7", [`${fit("Your load is", "The load was")} building${again} ${lead.toLowerCase()}: ${body}`, `${days} brought more load${again}: ${body}`]), false,
          `${fit("Your load is", "The load was")} building${again}: ${body}`]);
      } else if (r >= 0.9) {
        const held = `so fitness ${fit("holds", "held")}`;
        F.push([50, 1, sumPick(key + "7", [`${lead} the load was about ${of} (${num(l7)}), ${held}.`, `${days} carried about ${of} (${num(l7)}), ${held}.`]), false,
          `About ${of} (${num(l7)}), ${held}.`]);
      } else {
        const body = r < 0.8 ? `${num(l7)}, ${frac} ${of}` : `${num(l7)}, a little under ${of} (${num(r * 100)} %)`;
        const rule = "; a week under that average lowers fitness.";
        F.push([50, 1, sumPick(key + "7", [`${lead} the load was ${body}${rule}`, `${days} brought ${body}${rule}`]), false,
          `${r < 0.6 ? "A light week" : "A lighter week"}: ${body}${rule}`]);
      }
    }
  }
  return sumCompose(c.marked(F.filter((f) => fatigue || !f[3])), [["Fitness", 39], ["Fatigue", 49], [c.rng(n - 7, n - 1, c.now ? "Last 7 days" : "Its last 7 days"), 99]]);
}

// Fitness with too little training for trends: the activities themselves, the fade since.
function sparseFitness(c) {
  const { n, ctl, atl, dates } = c, F = [];
  const acts = [...c.acts].sort((p, q) => p.day.localeCompare(q.day)), k = acts.length, imax = sumArgmax(ctl);
  if (!k) return [[10, 0, `Little training in this period, too little to build fitness: ${num(ctl[imax])} at most, on ${c.day(dates[imax])}.`]];
  const d0 = acts[0].day, d1 = acts[k - 1].day, burst = k > 2 && sumDays(d0, d1) <= 14;
  const big = acts.reduce((p, q) => (q.load > p.load ? q : p));
  let t;
  if (k === 1) t = `Only one activity in this period, a ${sumSession(acts[0])} on ${c.day(d0)}: too little to build fitness (${num(ctl[imax])} at most).`;
  else if (burst) t = `All ${num(k)} activities of this period came between ${c.day(d0)} and ${c.day(d1)} (the biggest a ${sumSession(big)} on ${c.day(big.day)}): a short burst builds little fitness, ${num(ctl[imax])} at most on ${c.day(dates[imax])}.`;
  else {
    const groups = [[acts[0]]];
    acts.slice(1).forEach((x) => { if (sumDays(groups[groups.length - 1].at(-1).day, x.day) < 28) groups[groups.length - 1].push(x); else groups.push([x]); });
    if (groups.length > 1 && groups.length <= 3) {
      const g = (gr) => (gr[0].day === gr.at(-1).day ? `${num(gr.length)} on ${c.day(gr[0].day)}` : `${num(gr.length)} between ${c.day(gr[0].day)} and ${c.day(gr.at(-1).day)}`);
      const longest = Math.max(...groups.slice(1).map((gr, i) => sumDays(groups[i].at(-1).day, gr[0].day)));
      t = `Only ${num(k)} activities in this period: ${groups.slice(0, -1).map(g).join(", ")} and ${g(groups.at(-1))}, with up to ${num(longest)} days without training between them; too few to build fitness (${num(ctl[imax])} at most, on ${c.day(dates[imax])}).`;
    } else {
      const two = [...acts].sort((p, q) => q.load - p.load).slice(0, 2).map((a) => `${sumSession(a)} on ${c.day(a.day)}`);
      t = `Only ${num(k)} activities in this period (${two.join(", ")}${k > 2 ? " and others" : ""}), too few to build fitness: ${num(ctl[imax])} at most, on ${c.day(dates[imax])}.`;
    }
  }
  F.push([10, 0, t]);
  const gap = sumDays(d1, c.end);
  if (gap >= 7) {
    const since = k === 1 ? "Since then" : `Since the last one on ${c.day(d1)}`, at = dates.indexOf(d1);
    F.push([20, 0, at >= 0 && ctl[at] - ctl[n - 1] >= 1
      ? `${since}, ${num(gap)} days without training ${c.now ? "have let" : "let"} it fade to ${num(ctl[n - 1])} ${c.when}.`
      : `${since}, ${num(gap)} days ${c.now ? "have passed" : "passed"} without training.`]);
  }
  const ia = sumArgmax(atl);
  if (atl[ia] >= 5) {
    const back = atl.findIndex((v, i) => i >= ia && v < 0.2 * atl[ia]);
    const many = acts.filter((x) => { const d = sumDays(x.day, dates[ia]); return d >= 0 && d < 7; }).length >= 3;
    F.push([30, 1, `Fatigue jumped to ${num(atl[ia])} on ${c.day(dates[ia])}` + (back >= 0 ? ` and was gone within ${num(back - ia)} days: ${many ? "a short burst" : "one hard day"} leaves little behind.` : ` and ${c.now ? "is" : "was"} ${num(atl[n - 1])} ${c.when}.`), true]);
  }
  F.push([40, 3, "The chart shows a trend once you train regularly: a few sessions a week for several weeks."]);
  return F;
}

// ---- Form ----------------------------------------------------------------------------------
//   bands: false - the zone bands are hidden (Options), so no band is named
function formSummary(days, acts, first, today, { bands = true, ill = [] } = {}) {
  const c = sumContext(days, acts, first, today, ill);
  const { n, tsb, dates, key } = c, F = [];
  if (n < 3) return "Too few days to describe: choose a longer period.";
  if (Math.max(...tsb.map(Math.abs)) < 1 && !sumSum(c.load)) {
    return "No training in this period, so form stays at zero: there is neither fitness to be fresh for nor fatigue to recover from. "
      + "Form shows how rested you are against your fitness (yesterday's fitness minus fatigue); it moves again from the first day you train.";
  }
  const z = sumFormZone(tsb[n - 1]), be = c.now ? "are" : "were";
  // Now (the zone, the last 7 days, the last tiring block), the period, its notable days
  const formCols = [[c.now ? sumTok("d", c.end, "Now") : `On ${c.day(c.end)}`, 19], ["In this period", 29], ["Notable days", 99]];
  const lead = c.now ? sumPick(key + "z", ["Now you", "Today you", "At the moment you"]) : `On ${c.day(c.end)} you`;
  if (c.sparse) {
    F.push([10, 0, `${lead} ${be} ${SUM_ZONE_WORD[z]} (form ${sumSg(tsb[n - 1])}): with so little training there is neither much fitness to be fresh for nor fatigue to recover from.`]);
    const it = sumArgmin(tsb);
    if (tsb[it] < -10) {
      const back = tsb.findIndex((v, i) => i >= it && v > -5);
      const src = it > 0 ? c.acts.filter((a) => a.day === dates[it - 1]) : [];
      const what = src.length ? ` after the ${sumSession(src.reduce((p, q) => (q.load > p.load ? q : p)))} on ${c.day(dates[it - 1])}` : "";
      F.push([20, 0, `The only tired spell came${what}: form fell to ${sumSg(tsb[it])} the next day${back >= 0 ? ` and was back near zero within ${num(back - it)} days` : ""}.`]);
    }
    F.push([40, 3, "Form tells more once you train regularly: then it shows when hard blocks need an easier week."]);
    return sumCompose(c.marked(F));
  }
  // rested after an illness (under way or over in the last 7 days, with a break of 3 days or
  // more in it): the break made the form, so no "ready for a race"
  const recent = ["Fresh", "Detraining"].includes(z) && n >= 8
    ? c.breaks(Math.max(0, n - 21), n - 1, 3).map((b) => c.illDuring(b[0], b[1])).filter((e) => e && (e.end || e.day) >= dates[n - 8]).at(-1) : null;
  const zoneText = recent
    ? `${SUM_ZONE_WORD[z]} (form ${sumSg(tsb[n - 1])}), but after ${c.illName(recent)}: the break, not easy training, made you fresh.`
    : `${SUM_ZONE_WORD[z]} (form ${sumSg(tsb[n - 1])}): ${sumPick(key + "m", SUM_ZONE_MEAN[z])}.`;
  F.push([10, 0, `${lead} ${be} ${zoneText}`, false, `You ${be} ${zoneText}`]); // in columns the title says when
  const ctlFell = c.ctl[n - 1] < Math.max(...c.ctl) - 3;
  let maxDrop = 0, di = 0;
  for (let i = 0; i < n - 1; i++) if (tsb[i] - tsb[i + 1] > maxDrop) { maxDrop = tsb[i] - tsb[i + 1]; di = i; }
  const H = sumHints({
    lag: maxDrop >= 5 && n >= 8 ? 1 : null,
    negative: z === "Productive" || z === "Overreaching" || tsb.filter((t) => t >= -30 && t < -10).length / n >= 0.3 ? 1 : null,
    bands: bands && n >= 14 ? 2 : null,
    freshCost: (z === "Fresh" || z === "Detraining") && ctlFell && n >= 28 ? 2 : null,
  });
  const band = (zz) => (H.has("bands") ? ` (${SUM_BAND[zz]})` : "");
  if (H.has("negative")) F.push([21, 1, bands ? sumPick(key + "n", ["Below zero is normal while you build: only the red band under −30 calls for easy days.", "Negative form is normal while you build; only the red band under −30 asks for easy days."])
    : "Below zero is normal while you build: only under −30 does form call for easy days."]);
  if (H.has("freshCost")) F.push([17, 2, "Staying fresh for long costs fitness: the chart above shows it easing."]);
  if (n >= 8) {
    const d7 = tsb[n - 1] - tsb[n - 8], l7 = sumSum(c.load.slice(-7)), p7 = sumSum(c.load.slice(-14, -7));
    if (d7 >= 8) {
      const why = l7 < 0.8 * p7 ? "after a lighter week" : "as the fatigue of the week before eases";
      F.push([15, 1, sumPick(key + "d", [`You ${c.now ? "got" : "had got"} ${num(d7)} points fresher in the last 7 days, ${why}.`, `Form ${c.now ? "has risen" : "had risen"} by ${num(d7)} in the last 7 days, ${why}.`])]);
    } else if (d7 <= -8) {
      F.push([15, 1, `Form dropped by ${num(-d7)} in the last 7 days under a load of ${num(l7)}${l7 > p7 ? ", more than the week before" : ""}.`]);
    } else {
      F.push([15, 3, sumPick(key + "d", [`Form ${c.now ? "has" : "had"} barely moved in the last 7 days (${sumSg(d7)}).`, `The last 7 days changed form little (${sumSg(d7)}).`])]);
    }
  }
  const it0 = sumArgmin(tsb), sess = c.acts.filter((a) => a.day === dates[di]);
  const bigOf = (xs) => xs.reduce((p, q) => (q.load > p.load ? q : p));
  let mergedTired = null;
  if (maxDrop >= 5 && sess.length && di + 1 === it0 && tsb[it0] < -10 && it0 < n - 1) {
    const big = bigOf(sess);
    mergedTired = `You were most tired on ${c.day(dates[it0])} (form ${sumSg(tsb[it0])}), the day after a ${sumSession(big)} (load ${num(big.load)}) that took form down from ${sumSg(tsb[di])}${H.has("lag") ? " overnight" : ""}`;
  }
  if (maxDrop >= 5 && sess.length && !mergedTired) {
    const big = bigOf(sess), what = `the ${sumSession(big)} on ${c.day(dates[di])} (load ${num(big.load)})`;
    F.push([33, 3, H.has("lag")
      ? `The biggest one-day drop followed ${what}: form shows a session the day after, here falling from ${sumSg(tsb[di])} to ${sumSg(tsb[di + 1])}.`
      : `The biggest one-day drop came after ${what}: form fell from ${sumSg(tsb[di])} to ${sumSg(tsb[di + 1])} the next day.`]);
  }
  if (n < 14) {
    F.push([12, 1, `Over these ${num(n)} days form moved between ${sumSg(Math.min(...tsb))} and ${sumSg(Math.max(...tsb))}.`]);
    return sumCompose(c.marked(F), formCols);
  }
  const share = {};
  Object.keys(SUM_ZONE_WORD).forEach((k) => { share[k] = tsb.filter((t) => sumFormZone(t) === k).length / n; });
  const top = Object.keys(share).reduce((p, q) => (share[q] > share[p] ? q : p));
  let s = !share.Productive ? "None of the days were in the productive zone" : `You spent ${num(share.Productive * 100)} % of the days in the productive zone${band("Productive")}`;
  if (top !== "Productive") s += `; most of the time (${num(share[top] * 100)} %) you were ${SUM_ZONE_WORD[top]}${band(top)}`;
  F.push([20, 1, s + "."]);
  const ov = tsb.map((t, i) => (t < -30 ? i : -1)).filter((i) => i >= 0);
  if (ov.length > 2) {
    let best = 0, cur = 0;
    tsb.forEach((t) => { cur = t < -30 ? cur + 1 : 0; best = Math.max(best, cur); });
    F.push([22, 1, `${num(ov.length)} days were overreaching${best > 1 ? `, ${num(best)} in a row` : ""}: that deep is fine for a few days, not for weeks.`]);
  }
  const det = tsb.filter((t) => t >= 25).length;
  if (det >= 5) F.push([23, 2, `${num(det)} days were in detraining: rested that long, fitness fades.`]);
  F.push([25, 5, `Form averaged ${sumSg(sumSum(tsb) / n)} over the period.`]);
  const iw = n > 6 ? sumArgmax(c.wk, 6) : 0;
  if (mergedTired) {
    F.push([30, 1, mergedTired + (ov.length === 1 ? ": the only overreaching day of the period." : ov.length === 2 ? `: ${num(2)} days in a row overreaching.` : ".")]);
  } else if (tsb[it0] < -10 && it0 < n - 1) {
    const why = it0 - iw >= 0 && it0 - iw <= 3 ? ` after ${c.rng(iw - 6, iw, "the heaviest week of the period")}` : "";
    const deep = ov.length > 0 && ov.length <= 2 ? `, overreaching for ${num(ov.length)} ${ov.length === 1 ? "day" : "days"}` : "";
    F.push([30, deep ? 1 : 2, `You were most tired on ${c.day(dates[it0])} (form ${sumSg(tsb[it0])})${why}${deep}.`]);
  }
  const iF = sumArgmax(tsb);
  if (tsb[iF] > 5 && iF < n - 1) {
    const brk = c.breaks(Math.max(0, iF - 14), iF, 4);
    const sickF = brk.length ? c.illDuring(...brk.at(-1)) : null;
    const why = brk.length ? ` after ${c.rng(brk.at(-1)[0], brk.at(-1)[1], `a ${num(brk.at(-1)[1] - brk.at(-1)[0] + 1)}-day break`)}${sickF ? ` during ${c.illName(sickF)}: rested, but not from easy training` : ""}` : c.wk[iF] < 0.6 * (sumSum(c.wk) / n) ? ` after ${c.rng(iF - 6, iF, "a lighter week")}` : "";
    F.push([31, 3, `The freshest day was ${c.day(dates[iF])} (form ${sumSg(tsb[iF])})${why}.`]);
  }
  let swings = 0, state = null;
  tsb.forEach((t) => { if (t < -10) state = "tired"; else if (t > 5 && state === "tired") { swings++; state = "fresh"; } });
  if (n >= 42 && swings >= 3) F.push([26, 3, `You went from tired to fresh ${num(swings)} times: hard blocks with easier weeks between them, the way fitness is built.`]);
  else if (n >= 42 && Math.min(...tsb) > -10) F.push([26, 2, "Form never went below −10: no block was hard enough to build much fitness."]);
  else if (n >= 42 && !swings && tsb[n - 1] < -10) {
    F.push([26, 2, c.now ? "You have been tired without an easier week since the period began: plan a few lighter days." : `Form never got above ${sumSg(Math.max(...tsb))}: there was no easier week in the whole period.`]);
  }
  if (c.now && (z === "Fresh" || z === "Detraining")) {
    const lt = tsb.map((t, i) => (t < -10 ? i : -1)).filter((i) => i >= 0).at(-1);
    if (lt != null) F.push([16, 4, `Your last tiring block ended on ${c.day(dates[lt])}, ${num(n - 1 - lt)} days ago.`]);
  }
  return sumCompose(c.marked(F), formCols);
}

// ---- Monotony and strain -----------------------------------------------------------------
// prev: the days just before the period (their load, for the first weeks of it). A column
// per line (what it is, where it is read, whether the bands are its), then the weeks that
// stand out. Trends from the typical of months (weeks in shorter periods), never from the
// first and last day: both lines jump from day to day.
const SUM_MONO_BAND = { varied: "the green band", uniform: "the yellow band", monotonous: "the red band" };
const sumMonoZone = (m) => (m >= 2 ? "monotonous" : m >= 1.5 ? "uniform" : "varied");
const sumMedian = (v) => { const a = [...v].sort((x, y) => x - y), k = a.length >> 1; return a.length % 2 ? a[k] : (a[k - 1] + a[k]) / 2; };
// A trend from blocks (months…): the typical of the first and last third apart by more than half
// the usual spread of the values, the middle between them, and the blocks mostly in that order
// (rank correlation with time 0,6 or more); 6 blocks or more. [first, last] or null.
function sumTrend(bs, v) {
  const k = bs.length, t = Math.max(1, Math.floor(k / 3));
  if (k < 6) return null;
  const a1 = sumMedian(bs.slice(0, t)), a2 = sumMedian(bs.slice(-t)), mid = sumMedian(bs.slice(t, -t));
  const [v1, v3] = sumQuart(v);
  const rank = bs.map((x, i) => [x, i]).sort((p, q) => p[0] - q[0]).reduce((r, [, i], j) => { r[i] = j; return r; }, []);
  const rho = 1 - (6 * sumSum(rank.map((r, i) => (r - i) ** 2))) / (k * (k * k - 1));
  return Math.abs(a2 - a1) > 0.5 * (v3 - v1) && mid >= Math.min(a1, a2) && mid <= Math.max(a1, a2) && Math.abs(rho) >= 0.6 && Math.sign(rho) === Math.sign(a2 - a1) ? [a1, a2] : null;
}
const sumQuart = (v) => { const a = [...v].sort((x, y) => x - y), at = (q) => a[Math.min(a.length - 1, Math.floor(q * (a.length - 1)))]; return [at(0.25), at(0.75)]; };

// ill: illnesses and injuries from Health ({ day, title }): the strain in the 10 days before each
// (when it came, not why: no medical reading).
function monotonySummary(days, acts, first, today, prev = [], ill = []) {
  const c = sumContext(days, acts, first, today);
  const { n, dates, key } = c, F = [];
  if (n < 3) return "Too few days to describe: choose a longer period.";
  const M = c.days.map((d) => d.monotony ?? null), S = c.days.map((d) => d.strain ?? null);
  const has = M.map((m, i) => (m != null && S[i] != null ? i : -1)).filter((i) => i >= 0);
  if (!has.length) return "No training with a load in this period, so there is no monotony or strain: both need some load in the 7 days before a day.";
  // loads of the 7 days to day i (the days before the period too, when they are next to it)
  const whole = c.n === days.filter((d) => !d.gap && d.ctl != null).length;
  const L = [...(whole ? prev.filter((d) => !d.gap).map((d) => d.load || 0) : []), ...c.load], p = L.length - n;
  const week = (i) => L.slice(Math.max(0, p + i - 6), p + i + 1);
  const load7 = (i) => sumSum(week(i)), rest = (i) => week(i).filter((x) => !x).length;
  const restWords = (r) => (r ? `${num(r)} rest day${r > 1 ? "s" : ""}` : "no rest day");
  const wk = (i, words) => c.rng(i - 6, i, words);
  const lastI = has.at(-1), m1 = M[lastI], s1 = S[lastI], z = sumMonoZone(m1), r1 = rest(lastI);
  const at = lastI === n - 1 ? c.when : `on ${c.day(dates[lastI])}`;
  if (c.sparse) {
    const iS = has.reduce((b, i) => (S[i] > S[b] ? i : b), has[0]);
    return sumCompose(c.marked([
      [10, 0, "With so little training, monotony stays low: single sessions among rest days are as varied as weeks get."],
      [20, 1, `Strain, the grey line on the right axis (the week's load × its monotony), was highest ${wk(iS, `in the week to ${c.lab(dates[iS])}`)} (${num(S[iS])}).`],
      [30, 2, "Both lines tell more once you train on most days of the week."]]));
  }
  if (lastI < n - 1 && n - 1 - lastI >= 7) F.push([9, 0, `No training in the last ${num(n - 1 - lastI)} days, so there is no monotony or strain ${c.now ? "now" : "at the end"}.`]);
  const vals = has.map((i) => M[i]), strs = has.map((i) => S[i]), typ = sumMedian(strs), nv = has.length;

  // Monotony: the last 7 days, the bands, the period
  const why = { varied: r1 >= 2 ? `${restWords(r1)} between the sessions` : "sessions of quite different size",
    uniform: `similar loads, ${restWords(r1)}`,
    monotonous: r1 ? "similar days with little rest" : "training every day at a similar load, with no easy day" }[z];
  const alike = m1 >= 3.95 ? ", 7 alike days" : "";
  // monotony is about the days' loads only (not the sport or the kind of session): said so
  const days7 = lastI === n - 1 ? (c.now ? "Your daily loads in the last 7 days were" : "The daily loads of its last 7 days were") : `The daily loads of the 7 days to ${c.day(dates[lastI])} were`;
  F.push([10, 0, sumPick(key + "m", [`${days7} ${z} (${num(m1, 1)}${alike}, ${SUM_MONO_BAND[z]}): ${why}.`,
    `${days7} ${z}, with monotony at ${num(m1, 1)}${alike} (${SUM_MONO_BAND[z]}): ${why}.`])]);
  F.push([11, 1, sumPick(key + "b", ["Monotony compares the days' loads only, whatever the sport or session type; the bands are for this line only.",
    "It looks only at how alike the days' loads were, not at the sport or the kind of session; the coloured bands belong to this line alone."])]);
  if (nv >= 28) {
    const [q1, q3] = sumQuart(vals), over = vals.filter((m) => m >= 2).length, varied = vals.filter((m) => m < 1.5).length / nv;
    // blocks: months in long periods, else weeks from the start
    const byMonth = nv >= 120, blocks = [];
    has.forEach((i) => { const k = byMonth ? dates[i].slice(0, 7) : Math.floor(i / 7); if (!blocks.length || blocks.at(-1).k !== k) blocks.push({ k, ix: [] }); blocks.at(-1).ix.push(i); });
    const bl = blocks.filter((b) => b.ix.length >= 5);
    bl.forEach((b) => { b.m = sumMedian(b.ix.map((i) => M[i])); b.s = sumMedian(b.ix.map((i) => S[i])); });
    const bm = sumMedian(bl.map((b) => b.m));
    const ep = bl.filter((b) => b.m >= 1.5 && b.m > bm + 0.3).reduce((x, b) => (!x || b.m > x.m ? b : x), null);
    // a trend (sumTrend), the standing-out block left out
    const trend = (get, v) => sumTrend(bl.filter((b) => b !== ep).map(get), v);
    const unit = byMonth ? "months" : "weeks";
    const tm = trend((b) => b.m, vals);
    const spread = `mostly between ${num(q1, 1)} and ${num(q3, 1)}`;
    if (tm) F.push([12, 1, `Monotony ${tm[1] > tm[0] ? "rose" : "fell"} over the period, from about ${num(tm[0], 1)} to about ${num(tm[1], 1)} (the typical of its first and last ${unit}); ${num(varied * 100)} % of the days were varied.`]);
    else if (bl.length >= 6) F.push([12, 1, over
      ? sumPick(key + "t", [`No lasting trend: monotony moved from week to week, ${spread}; ${num(varied * 100)} % of the days were varied.`, `Monotony had no lasting trend, only week-to-week moves, ${spread}; ${num(varied * 100)} % of the days were varied.`])
      : sumPick(key + "t", [`No lasting trend: monotony moved from week to week, ${spread}, and never went over 2.`, `Monotony had no lasting trend, only week-to-week moves, ${spread}, and it never went over 2.`])]);
    else F.push([12, 1, over ? `Over these ${num(nv)} days monotony moved ${spread}; ${num(varied * 100)} % of the days were varied.` : `Over these ${num(nv)} days monotony moved ${spread} and never went over 2.`]);
    if (ep) {
      const i0 = ep.ix[0], i1 = ep.ix.at(-1), n2 = ep.ix.filter((i) => M[i] >= 2).length;
      const name = byMonth ? SUM_MONTHS[Number(ep.k.slice(5, 7)) - 1] : `The week to ${c.lab(dates[i1])}`;
      F.push([13, 2, `${c.rng(i0, i1, name)} stands out: monotony around ${num(ep.m, 1)}${n2 ? `, ${num(n2)} day${n2 > 1 ? "s" : ""} over 2` : ""}.`]);
    }
    const ts = trend((b) => b.s, strs);
    if (ts) F.push([22, 1, `Strain ${ts[1] > ts[0] ? "rose" : "fell"} over the period, from about ${num(ts[0])} to about ${num(ts[1])} (the typical of its first and last ${unit}).`]);
  }

  // Strain: what it is, the value against the person's own typical, no bands
  const iS = has.reduce((b, i) => (S[i] > S[b] ? i : b), has[0]);
  const rel = s1 / Math.max(typ, 1);
  const vs = nv < 14 ? "" : rel < 0.6 ? `, well under your typical of this period (${num(typ)})` : rel < 0.85 ? `, under your typical of this period (${num(typ)})`
    : rel <= 1.2 ? `, about your typical of this period (${num(typ)})` : `, ${num(rel, 1)} × your typical of this period (${num(typ)})`;
  const light = z === "monotonous" && nv >= 14 && rel < 0.6 ? ": similar light days, monotonous but with little strain" : "";
  F.push([20, 0, sumPick(key + "s", [`Strain, the grey line on the right axis, is the week's load × its monotony: ${num(s1)} ${at}${vs}${light}.`,
    `The grey line is strain, read on the right axis: the week's load × its monotony, ${num(s1)} ${at}${vs}${light}.`])]);
  // no bands: Foster (1998) found the limits personal (his study only, not our rules)
  F.push([21, 1, sumPick(key + "n", ["It has no bands: in Foster's study most minor illnesses came when an athlete went over their own strain level, not a fixed one.",
    "Strain has no bands, as Foster's study found the limit personal: most minor illnesses came when an athlete went over their own strain level."])]);
  if (iS !== lastI) F.push([23, 1, sumPick(key + "h", [`Your highest here was ${num(S[iS])} on ${c.day(dates[iS])}.`, `It peaked at ${num(S[iS])} on ${c.day(dates[iS])}.`])]);

  // Notable weeks: the highest strain against the heaviest week; both high together
  if (nv >= 14) {
    const iH = has.reduce((b, i) => (load7(i) > load7(b) ? i : b), has[0]), lH = load7(iH), lS = load7(iS);
    if (Math.abs(iH - iS) >= 7 && lH >= 1.15 * lS) {
      const ratio = S[iH] / S[iS], so = ratio >= 0.4 && ratio <= 0.6 ? "half as high" : ratio < 0.4 ? "far lower" : "lower";
      F.push([30, 1, `The highest strain came ${wk(iS, `in the week to ${c.lab(dates[iS])}`)} from ${rest(iS) ? `only ${restWords(rest(iS))}` : "7 days without rest"} (monotony ${num(M[iS], 1)}), not from the heaviest week: ${wk(iH, `the week to ${c.lab(dates[iH])}`)} carried more load (${num(lH)} against ${num(lS)}) but ${rest(iH) > rest(iS) ? `had ${restWords(rest(iH))}` : `its days were less alike (monotony ${num(M[iH], 1)})`}, so its strain was ${so} (${num(S[iH])}).`]);
    } else if (Math.abs(iH - iS) < 7) {
      F.push([30, 2, `${wk(iS, `The week to ${c.lab(dates[iS])}`)} was both the heaviest (a load of ${num(lS)}) and ${rest(iS) ? `with ${restWords(rest(iS))}` : "without a rest day"}, so its strain was the highest (${num(S[iS])}).`]);
    }
    // the last two illnesses of the period: the highest strain in the 10 days before each
    const sick = ill.map((e) => ({ ...e, i: dates.indexOf(e.day) })).filter((e) => e.i >= 7).slice(-2);
    sick.forEach((e, k) => {
      const win = has.filter((i) => i >= e.i - 10 && i < e.i);
      if (win.length < 5) return;
      const ip = win.reduce((b, i) => (S[i] > S[b] ? i : b), win[0]), r = S[ip] / Math.max(typ, 1);
      const what = `“${e.title}” on ${c.day(e.day)}`;
      F.push([32 + k, 1, r >= 1.5
        ? `${what} came ${num(e.i - ip)} day${e.i - ip > 1 ? "s" : ""} after strain peaked at ${num(S[ip])} (${num(r, 1)} × your typical).`
        : `${what} did not follow a high strain: ${c.rng(e.i - 10, e.i - 1, "in the 10 days before")} it reached at most ${num(S[ip])}, ${r < 0.95 ? "under" : r <= 1.2 ? "about" : `${num(r, 1)} ×`} your typical.`]);
    });
    const both = has.filter((i) => M[i] >= 2 && S[i] >= 1.5 * typ);
    if (both.length) {
      const lb = both.at(-1);
      F.push([31, 2, `On ${num(both.length)} day${both.length > 1 ? "s" : ""} both were high, last ${wk(lb, `in the week to ${c.lab(dates[lb])}`)}: hard training without easy days.`]);
    }
  }
  return sumCompose(c.marked(F), [["Monotony", 19], ["Strain", 29], ["Notable weeks", 99]], { softMax: 1050, maxSent: 9 });
}

// ---- Durability --------------------------------------------------------------------------
// Runs and rides apart (as the chart): the median of the last 5 now and the last session, how
// the sessions of the period spread over the zones, a trend only from months. Drift is noisy
// (a slow start, hills, wind, heat), so one session is never a finding. The air temperature of
// each session outdoors (its weather) says whether heat explains a high drift, or does not;
// the morning HRV (Garmin's, against its usual range) is only a hint, from cooler sessions.
const SUM_DRIFT_ZONE = (v) => (v >= 10 ? ["a lot: the second half cost much more", "the red band"] : v >= 5 ? ["tiring or hot", "the yellow band"] : ["steady", "the green band"]);
const SUM_HOT = 22, SUM_COOL = 15; // °C: a hot session, a cool one
// a group of sessions the text counts (14 were steady…): hovering it rings their dots on the
// series of this label (durabilitySeries) and dims the other activity icons
const SUM_SET_LABEL = { run: "Running session", ride: "Cycling session" };
const sumNeg = (v, d = 1) => (v < 0 ? `−${num(-v, d)}` : num(v, d)); // a typographic minus, no plus
const sumCap = (t) => t[0].toUpperCase() + t.slice(1);
const sumList = (parts) => (parts.length > 1 ? parts.slice(0, -1).join(", ") + " and " + parts.at(-1) : parts[0]);
function durabilitySummary(days, acts, first, today) {
  const c = sumContext(days, acts, first, today);
  const { n, dates, key } = c, F = [];
  if (n < 3) return "Too few days to describe: choose a longer period.";
  const sports = [["run", "running", "run", "runs"], ["ride", "cycling", "ride", "rides"]].map(([g, adj, one, many]) => {
    const at = (f) => c.days.map((d) => d[`drift_${g}${f}`] ?? null);
    const dots = at(""), med = at("_median"), temp = at("_temp"), indoor = at("_indoor"), hrv = at("_hrv");
    return { g, adj, one, many, dots, med, temp, indoor, hrv, ix: dots.map((v, i) => (v != null ? i : -1)).filter((i) => i >= 0) };
  }).filter((x) => x.ix.length);
  const total = sumSum(sports.map((x) => x.ix.length));
  if (!total) return "No Easy or Long run or ride of 45 min or more in this period, so there is no drift to show.";
  if (sports.every((x) => x.ix.length < 5))
    F.push([20, 1, `Only ${sumList(sports.map((x) => `${num(x.ix.length)} ${x.ix.length > 1 ? x.many : x.one}`))} in this period, too few to read a trend.`]);
  const two = sports.length > 1, highs = [];
  let conditions = false, notHeat = false; // hills, wind and heat named once; "not heat" once in full
  const deg = (t) => `${sumNeg(t, 0)} °C`;
  const set = (x, ix, words) => (ix.length ? sumTok("s", `${SUM_SET_LABEL[x.g]}|${ix.map((i) => dates[i]).join(",")}`, words) : words);
  sports.forEach((x, k) => {
    const pick = (opts) => sumPick(key + x.g + opts.length, opts);
    // Now: the median of the last 5 at the end, the last session with its conditions
    const im = x.med.findLastIndex((v) => v != null), il = x.ix.at(-1);
    if (im >= 0) {
      const [word, band] = SUM_DRIFT_ZONE(x.med[im]), old = sumDays(dates[im], c.end) > 30;
      const is = c.now && !old ? "is" : "was";
      const lead = sumPick(key + "d", [`Your ${x.adj} drift ${is} ${sumNeg(x.med[im])} %`, `${sumCap(x.adj)} drift ${is} ${sumNeg(x.med[im])} %`]);
      F.push([10 + k, 0, `${lead} (median of the last 5 ${x.many}${old ? `, to ${c.lab(dates[im])}` : ""}, ${band}): ${word}.`]);
    }
    {
      const v = x.dots[il], t = x.temp[il], low = x.hrv[il] === "low";
      const where = x.indoor[il] ? " indoors" : t != null ? ` at ${deg(t)}` : "";
      const D = c.day(dates[il]), V = `${sumNeg(v)} %`;
      let text = pick([`The last ${x.one}, on ${D}, drifted ${V}${where}`, `Your last ${x.one} (${D}) drifted ${V}${where}`, `On ${D} your last ${x.one} drifted ${V}${where}`]);
      if (v >= 5 && t != null && t >= SUM_HOT) text += ": heat alone raises drift";
      else if (v >= 5 && t != null && t < SUM_COOL) text += ", so not the heat: a slow start, hills, wind or fatigue";
      if (low) text += v >= 5 ? ". That morning your HRV was under its usual range, which can add to it" : ", though your HRV that morning was under its usual range";
      F.push([12 + k, 1, text + "."]);
    }
    // In this period: the sessions over the zones
    const v = x.ix.map((i) => x.dots[i]), kk = v.length;
    if (kk >= 5) {
      const sti = x.ix.filter((i) => x.dots[i] < 5), tii = x.ix.filter((i) => x.dots[i] >= 5 && x.dots[i] < 10), mui = x.ix.filter((i) => x.dots[i] >= 10);
      const st = sti.length, ti = tii.length, mu = mui.length;
      const parts = [st && `${set(x, sti, `${num(st)} ${st > 1 ? "were" : "was"} steady`)} (under 5 %)`, ti && `${set(x, tii, `${num(ti)} tiring or hot`)} (5–10 %)`, mu && set(x, mui, `${num(mu)} over 10 %`)].filter(Boolean);
      const all = set(x, x.ix, `${num(kk)} ${x.many}`);
      const of = pick([`Of ${all}, `, `Of your ${all} here, `]);
      F.push([20 + k, 1, `${of}${sumList(parts)}.`]);
    }
    // heat: hot sessions against cooler ones, and whether heat explains the high ones
    const out = x.ix.filter((i) => x.temp[i] != null);
    const hot = out.filter((i) => x.temp[i] >= SUM_HOT), cool = out.filter((i) => x.temp[i] < SUM_HOT);
    const high = out.filter((i) => x.dots[i] >= 5), highCool = high.filter((i) => x.temp[i] < SUM_HOT);
    const mOf = (ix) => sumMedian(ix.map((i) => x.dots[i]));
    let heat = null; // false: heat does not explain the drift
    if (hot.length >= 4 && cool.length >= 4) {
      const a = mOf(hot), b = mOf(cool);
      if (a - b > 3) {
        heat = true;
        let text = `${set(x, hot, `${sumCap(x.many)} at ${SUM_HOT} °C or more`)} drifted ${sumNeg(a)} % (median of ${num(hot.length)}), ${set(x, cool, "cooler ones")} ${sumNeg(b)} % (${num(cool.length)}): heat raises drift on its own (Coyle and González-Alonso 2001), so compare hot with hot`;
        if (highCool.length >= 3 && highCool.length >= high.length / 2) text += `. Yet ${set(x, highCool, `${num(highCool.length)} of your ${num(high.length)} ${x.many} over 5 %`)} were cooler, so heat is not the whole story`;
        F.push([22 + k, 1, text + "."]);
      } else {
        heat = false;
        F.push([22 + k, 1, pick([`Heat barely changed your ${x.adj} drift: ${sumNeg(a)} % ${set(x, hot, `at ${SUM_HOT} °C or more`)} against ${sumNeg(b)} % in ${set(x, cool, `cooler ${x.many}`)}, so it does not explain the high ones.`,
          `${set(x, hot, `Your ${x.many} at ${SUM_HOT} °C or more`)} drifted ${sumNeg(a)} %, ${set(x, cool, "cooler ones")} ${sumNeg(b)} %: heat does not explain your ${x.adj} drift.`])]);
      }
    } else if (high.length >= 3 && highCool.length >= 0.6 * high.length) {
      heat = false;
      F.push([22 + k, 1, `${set(x, highCool, `${highCool.length === high.length ? `All ${num(high.length)}` : `${num(highCool.length)} of your ${num(high.length)}`} ${x.many} over 5 %`)} were under ${SUM_HOT} °C${notHeat ? " too, so not heat either" : ", so heat does not explain them: a slow start, hills, wind or fatigue matter more"}.`]);
      notHeat = true;
    }
    // indoor against outdoor
    const ins = x.ix.filter((i) => x.indoor[i]), outs = x.ix.filter((i) => x.indoor[i] === false);
    if (ins.length >= 5 && outs.length >= 5) {
      const a = mOf(ins), b = mOf(outs);
      if (Math.abs(a - b) > 4)
        F.push([23 + k, 2, `${set(x, ins, `Indoor ${x.many}`)} drifted ${a < b ? "less" : "more"} (${sumNeg(a)} %) than ${set(x, outs, "outdoor ones")} (${sumNeg(b)} %): ${a < b ? "wind, hills and pacing vary outside" : "a warm room without wind cools you less"}.`]);
    }
    // months: a trend, else the highest month (periods of 4 months or more), with their warmth
    if (n >= 120) {
      const months = [];
      x.ix.forEach((i) => { const m = dates[i].slice(0, 7); if (!months.length || months.at(-1).m !== m) months.push({ m, ix: [] }); months.at(-1).ix.push(i); });
      const full = months.filter((b) => b.ix.length >= 3);
      full.forEach((b) => { b.v = mOf(b.ix); const t = b.ix.map((i) => x.temp[i]).filter((t) => t != null); b.t = t.length >= 2 ? sumSum(t) / t.length : null; });
      const tr = sumTrend(full.map((b) => b.v), v);
      const mrng = (b) => c.rng(b.ix[0], b.ix.at(-1), SUM_MONTHS[Number(b.m.slice(5, 7)) - 1]);
      if (tr) {
        let tail = tr[1] < tr[0] ? ": more durable" : ": less durable, or harder conditions (hills, wind, heat)";
        const th = Math.max(1, Math.floor(full.length / 3)), avgT = (bs) => { const t = bs.map((b) => b.t).filter((t) => t != null); return t.length ? sumSum(t) / t.length : null; };
        const t1 = avgT(full.slice(0, th)), t2 = avgT(full.slice(-th));
        if (t1 != null && t2 != null && tr[1] > tr[0])
          tail = t2 - t1 < 5 ? `, and not from heat: the later months were not warmer (${deg(t2)} against ${deg(t1)})`
            : heat === false ? `; the later months were warmer (${deg(t2)} against ${deg(t1)}), but heat barely changes your ${x.adj} drift, so look at hills, pace or fatigue`
            : `: the later months were also warmer (${deg(t2)} against ${deg(t1)})`;
        else if (tr[1] > tr[0]) conditions = true;
        F.push([24 + k, 1, `${sumCap(x.adj)} drift ${tr[1] < tr[0] ? "fell" : "rose"} over the period, from about ${sumNeg(tr[0])} % to about ${sumNeg(tr[1])} % (the typical of its first and last months)${tail}.`]);
      } else if (full.length >= 3) {
        const hi = full.reduce((b, m) => (m.v > b.v ? m : b));
        const over = hi.v - sumMedian(full.map((m) => m.v));
        if (hi.v >= 5 && over > 2) {
          const warmest = hi.t != null && full.every((m) => m.t == null || m.t <= hi.t);
          const note = hi.t == null ? null : hi.t >= 20 ? `, ${warmest ? "also the warmest" : "a warm month"} (${deg(hi.t)} on average)` : hi.t < SUM_COOL ? `, a cool month (${deg(hi.t)} on average), so heat does not explain it` : null;
          highs.push({ k, over, note, text: `The highest month ${two ? `for ${x.many} ` : ""}was ${mrng(hi)} (${sumNeg(hi.v)} %)` });
        }
      }
    }
    // the morning HRV, cooler sessions only (heat apart)
    const hv = x.ix.filter((i) => x.hrv[i] && !(x.temp[i] >= SUM_HOT)), lo = hv.filter((i) => x.hrv[i] === "low"), ok = hv.filter((i) => x.hrv[i] === "ok");
    if (lo.length >= 4 && ok.length >= 4) {
      const a = mOf(lo), b = mOf(ok);
      F.push([26 + k, a - b > 2 ? 2 : 3, a - b > 2 ? `${set(x, lo, "On mornings when your HRV was under its usual range")}, ${x.many} drifted more (${sumNeg(a)} % against ${sumNeg(b)} % ${set(x, ok, "on the others")}, cooler sessions only): Garmin's HRV and few sessions, a hint rather than a rule.`
        : `Your morning HRV made little difference to ${x.adj} drift (${sumNeg(a)} % ${set(x, lo, "on days under its usual range")}, ${sumNeg(b)} % ${set(x, ok, "on the others")}).`]);
    }
  });
  // the month that stands out most first (with its warmth, or the note on conditions), the other only with room
  highs.sort((a, b) => b.over - a.over).forEach((h, j) => F.push([24 + h.k, j ? 3 : 2, `${h.text}${h.note ?? (j || conditions ? "" : ": hills, wind and heat raise drift too, not only fatigue")}.`]));
  // reading hints: dots and lines; a drift below 0
  F.push([15, 2, two ? sumPick(key + "h", ["Each dot is one Easy or Long session; each line is the median of 5 runs or rides, so one odd session does not move it.", "A dot is one Easy or Long session, a line the median of 5 runs or rides: one odd session does not move it."])
    : sumPick(key + "h", ["Each dot is one Easy or Long session; the line is the median of 5, so one odd session does not move it.", "A dot is one Easy or Long session, the line the median of 5: one odd session does not move it."])]);
  if (sports.some((x) => x.ix.some((i) => x.dots[i] < 0)))
    F.push([28, 3, "A drift below 0 means the second half went easier, often after a slow start; it is no sign of better durability."]);
  return sumCompose(c.marked(F), [[c.now ? sumTok("d", c.end, "Now") : `On ${c.day(c.end)}`, 19], ["In this period", 99]], { softMax: 1050, maxSent: 10 });
}

// ---- The session (activity page) --------------------------------------------------------
// The middle column of the text under the route: why the training type is what it is and how
// near the next one was, the load against your usual, the conditions (helping, hurting or
// neutral, and what they explain), efficiency against similar sessions, and what the charts
// show, each stretch a token `t` (seconds of the activity clock, "a~b,c~d") that the page
// marks on the charts and the map. `x` = facts from /api/activities/<id>/session, `a` = the
// activity. Rules: MANUAL › Chart summaries › The session.
const SES_HOT = 22, SES_VERY_HOT = 27, SES_COLD = 0, SES_VERY_COLD = -8, SES_WIND = 20, SES_STRONG_WIND = 30, SES_RAIN = 0.5;
const SES_IDEAL = { run: [7, 15], ride: [10, 20] }; // °C, where performance is best (Ely et al. 2007 for running)
const SES_COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
const sesTok = (spans, words) => (spans?.length ? sumTok("t", spans.map(([p, q]) => `${Math.round(p)}~${Math.round(q)}`).join(","), words) : words);
const sesDay = (d) => `${Number(d.slice(8, 10))} ${SUM_MON[Number(d.slice(5, 7)) - 1]}`;
const sesA = (w) => (/^([AEIOU]|8|1[18]\b|1[18]-)/i.test(w) ? "an" : "a"); // "an Easy run", "an 11-min block"
const sesPct = (r) => `${num(Math.abs(r) * 100)} %`;
const sesPace = (mps) => { const s = Math.round(1000 / mps); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")} /km`; };
const SES_WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const sesWord = (n) => SES_WORDS[n] ?? num(n);
// 1,5 → "almost twice", 3,1 → "three times"
const sesTimes = (r) => {
  const n = Math.round(r), w = n === 2 ? "twice" : `${sesWord(n)} times`;
  return r < n - 0.1 ? `almost ${w}` : r > n + 0.2 ? `over ${w}` : w;
};
// 2:52 h → "almost three hours"; under an hour the minutes
const sesAbout = (s) => {
  const h = s / 3600, n = Math.floor(h), f = h - n;
  if (h < 0.9) return `${num(Math.round(s / 60))} min`;
  const hrs = (k) => (k === 1 ? "an hour" : `${sesWord(k)} hours`);
  if (f >= 0.75) return `almost ${hrs(n + 1)}`;
  if (f >= 0.4 && f < 0.6) return n === 1 ? "an hour and a half" : `${sesWord(n)} and a half hours`;
  if (f < 0.15) return hrs(n);
  return n < 2 ? sumHm(s) : `over ${hrs(n)}`;
};
// a share in words where it reads naturally: "a third", "half", else "37 %"
const sesShare = (z) => (z >= 0.3 && z < 0.37 ? "a third" : z >= 0.23 && z < 0.27 ? "a quarter" : z >= 0.47 && z < 0.53 ? "half"
  : z >= 0.63 && z < 0.7 ? "two thirds" : z >= 0.73 && z < 0.77 ? "three quarters" : sesPct(z));
// What counts as out of the ordinary: efficiency past the person's own swing between sessions
// (× the spread of the similar ones) and at least SES_EFF; the watch's performance condition from
// SES_PC on; a route result from SES_ROUTE on.
const SES_EFF = 0.04, SES_EFF_SPREAD = 1.3, SES_PC = 1, SES_PC_FALL = 4, SES_ROUTE = 0.03, SES_ROUTE_MAX = 0.35;
const SES_CADENCE = 0.04, SES_CADENCE_SPREAD = 1.5, SES_CADENCE_DROP = 0.03, SES_CONTACT = 1.03, SES_STAMINA = 20;
const SES_HALF = 0.05, SES_HALF_MORE = 0.04; // the second half: this much worse, and this much past its usual drop
const sesWatts = (v) => `${num(v)} W`;
// the share of FTP in words (Coggan's levels)
const sesIntensity = (r) => (r < 0.55 ? "light work" : r < 0.76 ? "endurance work" : r < 0.91 ? "tempo work" : r < 1.06 ? "work around your threshold" : "work above your threshold");
function sessionSummary(x, a) {
  if (!x || !x.kind && !x.conditions) return "";
  const F = [], pick = sesPicker(x, a, "session"), small = sesSmall(x);
  const kind = x.kind, w = x.why || {}, R = w.rules || {}, run = x.fam === "run", ride = x.fam === "ride";
  const label = (k) => (typeof workoutLabel === "function" ? workoutLabel(k) : k);
  const what = sesWhat(x), whats = `${what}s`;
  const aKind = kind ? `${sesA(label(kind))} ${label(kind)} ${what}` : what, kinds = kind ? `${label(kind)} ${whats}` : whats; // "an Easy run"
  const z3 = w.z3, blkMin = Math.floor((w.block_s || 0) / 60), blk = w.block ? [w.block] : null;
  const H = x.halves, per = ride && H?.power ? "power" : run ? "pace" : "speed";
  let hard = false; // the type sentence called it hard: a light load then reads "even so"
  // ---- why this type, and how near the next one was
  if (kind === "easy" && z3 != null) {
    const needShare = R.tempo_share || 0.4, needBlock = R.tempo_block_min || 12;
    const near = z3 >= 0.3 || blkMin >= 9, far = z3 < 0.2 && blkMin < 6, mins = sesTok(blk, `${num(blkMin)} min`);
    if (z3 < 0.005) F.push([10, 0, pick("ty", [`It was an easy ${what} all the way, with heart rate never up at tempo.`, "Easy from start to finish, without a minute at tempo heart rate.", `You kept it easy throughout. Heart rate stayed under tempo the whole ${what}.`, `A truly easy ${what}: heart rate never got up to tempo.`])]);
    else if (far) F.push([10, 0, pick("ty", [`It was an easy ${what}, with only ${sesPct(z3)} of it at tempo heart rate.`, `You kept it easy. Just ${sesPct(z3)} went by at tempo heart rate.`, `Easy, as it should be: ${sesPct(z3)} at tempo heart rate and no more.`, `Heart rate touched tempo for only ${sesPct(z3)} of this easy ${what}.`])]);
    else if (!near) F.push([10, 0, pick("ty", [`An easy ${what}, though ${sesShare(z3)} of it was at tempo heart rate and the longest stretch there lasted ${mins}.`, `Mostly easy. ${sumCap(sesShare(z3))} was at tempo heart rate, never for longer than ${mins} at a time.`, `It stayed easy overall, with ${sesShare(z3)} at tempo heart rate in stretches of up to ${mins}.`])]);
    else if (z3 >= needShare && blkMin < needBlock) F.push([10, 0, pick("ty", [`Easy by name only just. ${sumCap(sesShare(z3))} at tempo heart rate is enough for a Tempo, but the longest stretch of ${mins} was short of the ${num(needBlock)} it takes.`, `You spent ${sesShare(z3)} of it at tempo heart rate. Only because no stretch there went past ${mins} does it count as Easy and not Tempo.`])]);
    else if (blkMin >= needBlock) F.push([10, 0, pick("ty", [`Easy by name, but you held tempo heart rate for ${mins} in one go. At ${sesPct(z3)} of the ${what} it fell just short of the ${sesPct(needShare)} that makes a Tempo.`, `It was nearly a Tempo: ${mins} in one go at tempo heart rate, and ${sesPct(z3)} in all where ${sesPct(needShare)} would count as one.`])]);
    else if (z3 >= 0.3 && blkMin >= 9) F.push([10, 0, pick("ty", [`Easy, but close to a Tempo: ${sesShare(z3)} of it was at tempo heart rate and one stretch there lasted ${mins}.`, `This was harder than an Easy ${what} is meant to be, with ${sesShare(z3)} at tempo heart rate and ${mins} of it in one go.`])]);
    else if (blkMin >= 9) F.push([10, 0, pick("ty", [`Easy apart from one stretch of ${mins} at tempo heart rate. Over the whole ${what} it came to only ${sesPct(z3)}.`, `An easy ${what} with one firmer part, ${mins} at tempo heart rate.`])]);
    else F.push([10, 0, pick("ty", [`Easy, though ${sesShare(z3)} of it was at tempo heart rate, close to the ${sesPct(needShare)} of a Tempo, but never for longer than ${mins} at a time.`, `Heart rate kept drifting up to tempo, ${sesShare(z3)} of the ${what} in all, in stretches of no more than ${mins}.`])]);
    const left = w.long_at_s ? w.long_at_s - w.time_s : 0;
    if (w.long_at_s && left >= 60 && w.time_s >= 0.85 * w.long_at_s) F.push([11, 4, `At ${sumHm(w.time_s)} it was ${sumHm(left)} short of counting as a Long.`]);
  } else if (kind === "long" && w.time_s) {
    const r = w.usual_time_s ? w.time_s / w.usual_time_s : null;
    hard = z3 >= 0.3;
    F.push([10, 0, `A long ${what}, ${sesAbout(w.time_s)}${r ? `${sesAbout(w.time_s).includes(" and ") ? "," : " or"} ${sesTimes(r)} your usual` : ""}.`
      + (hard ? pick("lg", [` It was not an easy one, with ${sesShare(z3)} of it at tempo heart rate.`, ` You pushed it, too: ${sesShare(z3)} was at tempo heart rate.`]) : z3 != null && z3 < 0.1 ? pick("lg", [" You kept it easy all the way.", " Heart rate stayed easy throughout.", " The effort stayed low, as it should on a long one."]) : "")]);
  } else if (kind === "tempo" && z3 != null) {
    const z4 = w.z4 || 0, need = R.race_share || 0.6, needShare = R.tempo_share || 0.4, needBlock = R.tempo_block_min || 12;
    const justShare = z3 < needShare + 0.06, bl = sesTok(blk, `${num(blkMin)}-min`), sh = sesShare(z3);
    hard = true;
    const byPower = z3 < needShare && /(\d+)\s?% at (\d+)\s?%\+ FTP, block (\d+) min/.exec(w.detail || "");
    F.push([10, 0, byPower ? pick("ty", [`By power it was a Tempo, with ${byPower[1]} % of the ${what} at ${byPower[2]} % of FTP or more, though heart rate reached tempo for only ${sh}.`, `The legs rode a Tempo and the heart did not. ${byPower[1]} % of it was at ${byPower[2]} % of FTP or more, yet only ${sh} at tempo heart rate.`])
      : blkMin < needBlock ? pick("ty", [`A Tempo in pieces: ${sh} of the ${what} was at tempo heart rate, but never for longer than ${sesTok(blk, `${num(blkMin)} min`)} at a time.`, `You spent ${sh} of it at tempo heart rate, in stretches of up to ${sesTok(blk, `${num(blkMin)} min`)}.`])
      : justShare ? pick("ty", [`A Tempo, but only just. ${sumCap(sesPct(z3))} was at tempo heart rate, where it takes ${sesPct(needShare)}, with one block of ${sesTok(blk, `${num(blkMin)} min`)}.`, `It only just counts as a Tempo, with ${sesPct(z3)} at tempo heart rate and ${sesA(num(blkMin))} ${bl} block.`])
        : pick("ty", [`A solid Tempo, with ${sh} of the ${what} at tempo heart rate and ${sesA(num(blkMin))} ${bl} block in it.`, `You held tempo heart rate for ${sh} of the ${what}, ${sesTok(blk, `${num(blkMin)} min`)} of it in one go.`, `${sumCap(sh)} of this Tempo was at tempo heart rate, and the longest block lasted ${sesTok(blk, `${num(blkMin)} min`)}.`, `The heart of it was ${sesA(num(blkMin))} ${bl} block at tempo heart rate, out of ${sh} of the ${what} spent there.`])]);
    if (z4 >= 0.45) F.push([11, 1, `It came close to a race effort, with ${sesShare(z4)} at race heart rate where a race takes ${sesPct(need)}.`]);
    else if (z4 >= 0.1) F.push([11, 5, pick("rc", [`Only ${sesPct(z4)} was at race heart rate.`, `At race heart rate you spent ${sesPct(z4)} of it.`])]);
  } else if (kind === "intervals") {
    const bs = x.plan?.work?.length >= 2 ? x.plan.work : x.intervals?.bouts || []; // the plan's steps when there is one
    if (bs.length) {
      const md = sumMedian(bs.map((b) => b.secs)), work = sumSum(bs.map((b) => b.secs)), len = md >= 90 ? sumHm(md) : `${num(Math.round(md / 5) * 5)} s`;
      hard = true;
      F.push([10, 0, pick("ty", [`You did ${sesTok(bs.map((b) => b.span), `${sesWord(bs.length)} bouts`)} of about ${len}, ${sumHm(work)} of hard work in all.`,
        `${sesTok(bs.map((b) => b.span), `${sumCap(sesWord(bs.length))} hard bouts`)} of about ${len} added up to ${sumHm(work)} of work.`])]);
    }
  } else if (kind === "hills" && w.m_per_km != null) {
    hard = true;
    F.push([10, 0, pick("ty", [`It was a hilly ${what}, with ${num(w.m_per_km)} m of climbing for every km and ${num(w.ascent_m)} m in all.`, `You climbed ${num(w.ascent_m)} m, or ${num(w.m_per_km)} m for every km.`])]);
  } else if (kind === "race" && w.z4 != null) {
    hard = true;
    F.push([10, 0, pick("ty", [`It was a race effort, with ${sesShare(w.z4)} of it at race heart rate.`, `You went at race effort and held race heart rate for ${sesShare(w.z4)} of the ${what}.`])]);
  } else if (kind === "commute") {
    const t3 = z3 != null && z3 >= 0.05 ? sesPct(z3) : null, long = a.time_s >= 180;
    F.push([10, 1, x.fam === "foot" ? pick("ty", ["A walk from A to B, so it counts as Commute.", ...(long ? [`You walked from A to B in ${sumHm(a.time_s)}.`, `${sumCap(sesA(sumHm(a.time_s)))} ${sumHm(a.time_s).replace(" min", "-min")} walk to get somewhere.`, `${sumHm(a.time_s)} on foot, from A to B.`] : []), "A walk with a place to be at the end of it.", "Walking as transport more than as training."])
      : t3 ? pick("ty", [`A ${what} from A to B, with ${t3} of it at tempo heart rate.`, `Not only transport: ${t3} of it was at tempo heart rate.`, `You pushed on for a commute, ${t3} of it at tempo heart rate.`])
        : pick("ty", [`An easy ${what} from A to B.`, "Transport rather than training, and easy on the heart.", ...(long ? [`You got from A to B in ${sumHm(a.time_s)} without much effort.`, `${sumCap(sesA(sumHm(a.time_s)))} ${sumHm(a.time_s).replace(" min", "-min")} ${what} to get somewhere, easy all through.`, `${sumHm(a.time_s)} on the way from A to B, with heart rate low.`] : [])])]);
  } else if (x.game && ["match", "training", "recreation"].includes(kind) && !x.override) {
    // team and racket sports: the time hard (85 % of threshold or more) and the average
    const g = x.game, hd = sesPct(g.hard), av = sesPct(g.avg), ms = sesPct(g.match_share), ea = sesPct(g.easy_avg);
    F.push([10, 0, kind === "match" ? (g.hard < g.match_share + 0.05 ? pick("ty", [`A match, but only just. You went hard for ${hd} of the time, and a match starts at ${ms}.`, `With ${hd} of the time hard it only just counts as a match, which takes ${ms}.`]) : pick("ty", [`It was a match effort, hard for ${hd} of the time.`, `You went hard for ${hd} of the time, as in a match.`, `A real match: ${hd} of the time was hard work.`]))
      : kind === "recreation" ? pick("ty", [`It was a casual game. Heart rate averaged ${av} of your threshold, where training starts at ${ea}.`, `You played for fun, with heart rate at ${av} of your threshold on average.`])
        : g.hard >= g.match_share - 0.1 ? pick("ty", [`Training, but close to a match, with ${hd} of the time hard where a match takes ${ms}.`, `It was almost a match: hard for ${hd} of the time, and ${ms} would make it one.`])
          : g.avg < g.easy_avg + 0.04 ? pick("ty", [`Training, but a light one. Heart rate averaged ${av} of your threshold, just over a casual game.`, `It was little more than a casual game, with heart rate at ${av} of your threshold on average.`])
            : pick("ty", [`It was a training effort, hard for ${hd} of the time with heart rate at ${av} of your threshold on average.`, `You went hard for ${hd} of the time, well short of the ${ms} a match takes.`, `A steady training session: ${hd} of the time hard, and ${av} of your threshold on average.`])]);
    hard = kind === "match";
  } else if (x.override) {
    F.push([10, 2, `You set this one as ${label(kind)}.`]);
  }
  if (x.override && x.detected && x.override !== x.detected) F.push([12, 0, `You set it as ${label(x.override)}. By the data alone it would be ${label(x.detected)}.`]);
  // ---- the effort and its effect: load, Garmin's training load, training effect, VO2 max
  sesEffort(x, F, hard, pick);
  // ---- a ride's power: the average, what it was of FTP, and the best stretch for a long time
  const P = x.power;
  if (P && !small) {
    const np = P.np || P.avg, uneven = np / P.avg >= 1.05, r = P.ftp ? (uneven ? np : P.avg) / P.ftp : null;
    if (r) F.push([18, 2, pick("pw", uneven ? [
      `You averaged ${sesWatts(P.avg)}, but with the surges counted in it was worth ${sesWatts(np)} or ${sesPct(r)} of your FTP, ${sesIntensity(r)}.`,
      `Normalized power came to ${sesWatts(np)} over an average of ${sesWatts(P.avg)}. At ${sesPct(r)} of FTP that is ${sesIntensity(r)}.`,
      `The average of ${sesWatts(P.avg)} hides the surges. Normalized it was ${sesWatts(np)}, ${sesPct(r)} of your FTP and ${sesIntensity(r)}.`] : [
      `You averaged ${sesWatts(P.avg)}, which at ${sesPct(r)} of your FTP is ${sesIntensity(r)}.`,
      `Power averaged ${sesWatts(P.avg)}, or ${sesPct(r)} of your FTP. That is ${sesIntensity(r)}.`,
      `At ${sesWatts(P.avg)} on average you rode at ${sesPct(r)} of your FTP, ${sesIntensity(r)}.`,
      `The legs gave ${sesWatts(P.avg)} on average. With your FTP at ${num(P.ftp)} that counts as ${sesIntensity(r)}.`,
      `${sumCap(sesIntensity(r))} by the numbers: ${sesWatts(P.avg)} on average, ${sesPct(r)} of your FTP.`])]);
    else F.push([18, 3, `You averaged ${sesWatts(P.avg)}.`]);
    const B = P.best;
    if (B && (B.since || B.key === 300)) {
      const long = B.key === 3600 ? "hour" : `${num(B.key / 60)} min`, tok = sesTok(B.span && [B.span], B.key === 3600 ? "Your best hour" : `Your best ${long}`), be = B.key === 3600 ? "was" : "were", v = sesWatts(B.value);
      F.push([19, 1, B.since ? pick("bp", [`${tok} at ${v} ${be} your strongest since ${sesDay(B.since)}.`, `${tok} came to ${v}. You had not held that much since ${sesDay(B.since)}.`, `Nothing since ${sesDay(B.since)} matched the ${v} you held for ${B.key === 3600 ? "an hour" : long} here.`]) : `${tok} at ${v} ${be} the strongest you have recorded.`]);
    }
  }
  // ---- conditions: told when they were hard enough to count; ideal ones only to fill
  const c = x.conditions || {}, t = c.temp, ideal = SES_IDEAL[x.fam] || SES_IDEAL.run;
  const bad = [];
  let heat = false, explain = null, windy = false; // windy: the wind made one half faster
  if (c.indoor && x.fam !== "swim") F.push([20, 5, pick("in", ["Indoors there was no wind to fight, though a warm room lifts heart rate.", "Being indoors kept the conditions steady."])]);
  else if (!c.indoor && t != null) {
    const ws = c.wind_speed || 0, rain = Math.max(c.precip || 0, c.rain || 0), deg = `${sumNeg(Math.round(t) || 0, 0)} °C`;
    const from = c.wind_dir != null ? ` from the ${SES_COMPASS[Math.round(c.wind_dir / 45) % 8]}` : "";
    heat = t >= SES_HOT;
    if (t >= SES_VERY_HOT) bad.push(`very hot at ${deg}`);
    else if (t >= SES_HOT) bad.push(`warm at ${deg}`);
    else if (t < SES_VERY_COLD) bad.push(`very cold at ${deg}`);
    else if (Math.round(t) < SES_COLD) bad.push(`freezing at ${deg}`);
    if (ws >= SES_WIND) bad.push(`${ws >= SES_STRONG_WIND ? "very windy" : "windy"} at ${num(ws)} km/h${from}`);
    if (rain >= SES_RAIN) bad.push("raining");
    if (bad.length) {
      const why = heat ? pick("wh", ["Heat alone lifts heart rate and costs speed.", "The heart has to work harder for the same speed in heat.", "Warmth like that shows in heart rate before it shows in the legs.", "Part of the heart's work then goes into cooling."])
        : ws >= SES_WIND ? "Wind takes more on the way out than it gives back." : t < SES_COLD ? pick("wc", ["Cold muscles and cold air cost a little speed.", "In that cold the body needs longer to get going."]) : "Wet roads and cooling slow you down a little.";
      const much = t >= SES_VERY_HOT || t < SES_VERY_COLD || ws >= SES_STRONG_WIND;
      F.push([20, much ? (small ? 2 : 1) : small ? 4 : 3, `${pick("cb", ["It was", "Out there it was", "The weather did not help. It was", "Conditions were not easy. It was"])} ${sumList(bad)}. ${why}`]);
      explain = heat ? "the heat" : ws >= SES_WIND ? "the wind" : t < SES_COLD ? "the cold" : "the rain";
    } else if (t >= ideal[0] && t <= ideal[1] && ws < 12) F.push([20, 5, pick("cg", [`The weather was ideal, ${deg} and calm.`, `At ${deg} with little wind the conditions were as good as they get.`, `Calm air and ${deg} gave you good conditions.`])]);
    if (c.altitude >= 1500) F.push([21, 3, `At about ${num(Math.round(c.altitude / 100) * 100)} m the air holds less oxygen, so expect less ${per} at the same heart rate.`]);
    // into the wind against with it: only where it cost (slower into it by 4 % or more; else
    // the terrain decided) and not in intervals (bouts and recoveries mix)
    const wd = c.wind, cost = wd && wd.speed_head && wd.speed_tail ? 1 - wd.speed_head / wd.speed_tail : 0;
    windy = wd && cost >= 0.04 && ws >= 15;
    if (windy && kind !== "intervals")
      F.push([22, ws >= SES_WIND ? 2 : 3, pick("wi", [`The wind cost you something. ${sesCap(sesTok(wd.head, "into it"))} you were ${sesPct(cost)} slower than ${sesTok(wd.tail, "with it")}.`, `${sesCap(sesTok(wd.head, "Into the wind"))} you lost ${sesPct(cost)} of the speed you had ${sesTok(wd.tail, "with it behind you")}.`])]);
  }
  // ---- the day's form: efficiency at this heart rate past the usual swing, with the watch's
  // performance condition as the second witness. Without both agreeing it is not called a weaker
  // day. The hour of the start comes in as a possible reason only.
  const E = small || x.fam === "game" ? null : x.usual?.eff, pc = small ? null : x.condition, ps = pc?.start, hour = x.usual?.hour;
  let hourSaid = false;
  const sgn = (v) => sumSg(v, 0);
  const late = hour && (hour.gain > 0 === hour.later ? "later" : "earlier"); // the half of the day this start was in
  const hourWhy = (up) => {
    if (!hour || hour.gain > 0 !== up) return "";
    hourSaid = true;
    return up ? pick("hr", [" The hour may have helped, as you usually do better " + (hour.later ? "late" : "early") + " in the day.", ` Starts this ${hour.later ? "late" : "early"} tend to suit you, which may be part of it.`])
      : pick("hr", [` You usually do better ${hour.later ? "later" : "earlier"} in the day, which may be part of it.`, ` The ${hour.later ? "early" : "late"} start may have played a part, as it usually does with you.`]);
  };
  if (E) {
    const d = E.value / E.median - 1, by = E.by === "power" ? "power" : run ? "pace" : "speed", line = Math.max(SES_EFF, SES_EFF_SPREAD * (E.spread || 0));
    const hotter = t != null && E.temp != null && t - E.temp >= 6, hillier = w.m_per_km != null && E.m_per_km != null && w.m_per_km >= 1.5 * E.m_per_km + 5;
    const gap = by === "power" ? `${sesPct(d)} ${d < 0 ? "less" : "more"} power` : `${sesPct(d)} ${d < 0 ? "slower" : "faster"}`;
    const base = by === "power" ? pick("ef", [`You put out ${gap} than this heart rate usually gives you`, `At the same heart rate you had ${gap} than usual`, `For this heart rate it was ${gap} than you usually manage`])
      : pick("ef", [`You were ${gap} than this heart rate usually makes you`, `At the same heart rate you went ${gap} than usual`, `For this heart rate it was ${gap} than you usually go`]);
    if (d <= -line) F.push([30, 1, hotter ? `${base}. Those sessions were ${num(t - E.temp)} °C cooler, so the heat explains most of it.`
      : hillier ? `${base}. There was more climbing in it, which explains part of that.`
        : explain && explain !== "the cold" ? `${base}, and ${explain} explains part of it.`
          : ps != null && ps <= -SES_PC ? `${base}, and the watch saw the same with a performance condition of ${sgn(ps)}. ${pick("wk", ["It was a weaker day.", "You did not have your best legs.", "This was not one of your better days."])}${hourWhy(false)}`
            : ps != null && ps >= 0 ? `${base}, yet the watch had your performance condition at ${sgn(ps)}. ${pick("wk", ["The route or the pacing is a likelier reason than tiredness.", "So it was hardly tiredness. Look to the route or the pacing first."])}`
              : `${base}. ${hourWhy(false).trim() || pick("wk", ["One session is not enough to say why.", "A single day like that can have many reasons."])}`]);
    else if (d >= line) F.push([30, 1, ps != null && ps >= SES_PC ? `${base}, and the watch agreed with a performance condition of ${sgn(ps)}. ${pick("gd", ["It was a good day.", "You had good legs.", "This was one of your better days."])}${hourWhy(true)}`
      : `${base}${explain ? `, despite ${explain}` : ""}.${hourWhy(true)}`]);
    else F.push([30, 4, by === "power" ? pick("en", ["Your power was what this heart rate usually gives you.", "Heart rate and power matched as they usually do.", "You got the power you would expect at this heart rate.", "For this heart rate the power was normal."])
      : pick("en", [`Your ${by} was what this heart rate usually gives you.`, `Heart rate and ${by} matched as they usually do.`, `For this heart rate the ${by} was normal.`, `You went as fast as you usually do at this heart rate.`])]);
  }
  if (ps != null && !F.some((f) => f[0] === 30 && f[1] === 1)) {
    if (ps <= -3) F.push([31, 2, `${pick("pc", [`The watch saw you under your level from the start, at ${sgn(ps)}.`, `Performance condition sat at ${sgn(ps)} early on, below your normal level.`])}${hourWhy(false)}`]);
    else if (ps >= 3) F.push([31, 2, `${pick("pc", [`The watch saw you above your level from the start, at ${sgn(ps)}.`, `Performance condition was ${sgn(ps)} early on, better than your normal level.`, `You started in good form by the watch, at ${sgn(ps)}.`])}${hourWhy(true)}`]);
  }
  if (hour && !hourSaid && !small && Math.abs(hour.gain) >= 0.03 && x.before?.clock != null) F.push([32, 4, hour.gain > 0 ? `You tend to do better ${hour.later ? "late" : "early"} in the day, and this start at ${befClock(x.before.clock)} fits that.` : `You tend to do better ${hour.later ? "later" : "earlier"} in the day than this start at ${befClock(x.before.clock)}.`]);
  // ---- the same route: terrain drops out
  const Q = x.route;
  // a gap over SES_ROUTE_MAX is a recording left running or a ride with someone, not a result
  if (Q && Q.usual_speed && Math.abs(Q.speed / Q.usual_speed - 1) <= SES_ROUTE_MAX) {
    const sp = Q.speed / Q.usual_speed - 1, dh = Q.hr && Q.usual_hr ? Math.round(Q.hr - Q.usual_hr) : null, many = `${sesWord(Q.n)} earlier ${Q.n === 1 ? what : whats}`;
    // speed goes up about in step with the heart rate over the resting one
    const rest = x.before?.morning?.rhr_usual ?? x.after?.rhr_usual ?? 60, beyond = dh != null ? sp - dh / Math.max(40, Q.usual_hr - rest) : sp; // what the other heart rate does not explain
    const warmer = t != null && Q.usual_temp != null && t - Q.usual_temp >= 8, p = small ? 2 : 1;
    if (sp >= SES_ROUTE) {
      const top = Q.faster === 0 && Q.n >= 3;
      F.push([34, p, dh != null && dh >= 4 && beyond >= SES_ROUTE ? pick("rt", [`On this route you were ${sesPct(sp)} faster than usual with heart rate only ${num(dh)} bpm higher, more than the extra effort explains.`, `You gained ${sesPct(sp)} on your usual speed here for ${num(dh)} bpm more. That is better form and not only more effort.`])
        : dh != null && dh >= 4 ? pick("rt", [`On this route you were ${sesPct(sp)} faster than usual, but with heart rate ${num(dh)} bpm higher. That points to more effort rather than better form.`, `You added ${sesPct(sp)} to your usual speed on this route the hard way, with heart rate ${num(dh)} bpm up.`])
        : top ? pick("rt", [`It was your fastest time round this route in ${sesWord(Q.n + 1)} tries, ${sesPct(sp)} quicker than usual${dh != null ? " without a higher heart rate" : ""}.`, `You have done this route ${sesWord(Q.n)} times before and never this fast: ${sesPct(sp)} over your usual speed${dh != null ? " and no harder on the heart" : ""}.`])
          : pick("rt", [`On the same route you were ${sesPct(sp)} faster than usual${dh != null ? " without a higher heart rate" : ""}.`, `Against ${many} on this route you were ${sesPct(sp)} faster${dh != null ? " for about the same heart rate" : ""}.`])]);
    } else if (sp <= -SES_ROUTE) F.push([34, dh <= -4 && beyond > -SES_ROUTE ? 2 : p, dh <= -4 && beyond > -SES_ROUTE ? pick("rt", [`On this route you were ${sesPct(sp)} slower than usual, with heart rate ${num(-dh)} bpm lower. You simply took it easier.`, `You took this route ${sesPct(sp)} slower than usual and let heart rate stay ${num(-dh)} bpm lower.`])
      : `${pick("rt", [`On the same route you were ${sesPct(sp)} slower than usual`, `Against ${many} on this route you were ${sesPct(sp)} slower`])}${warmer ? `, in air ${num(t - Q.usual_temp)} °C warmer` : dh != null && dh >= 4 ? `, though heart rate was ${num(dh)} bpm higher` : dh != null && dh <= -4 ? `, more than the lower heart rate explains` : dh != null ? " at about the same heart rate" : ""}.`]);
    else F.push([34, 4, pick("rt", [`You know this route, and speed was within ${num(Math.max(1, Math.round(Math.abs(sp) * 100)))} % of your usual here.`, `On this route it was a usual ${what}, as fast as the ${sesWord(Q.n)} before it.`, `Your speed on this route was the same as ever.`])]);
  }
  // ---- what the charts show
  const steady = ["easy", "long", "tempo", "hills", "commute", "race"].includes(kind);
  let halvesSaid = false;
  const fall = pc ? pc.start - pc.end : 0, faded = pc && kind !== "intervals" && fall >= SES_PC_FALL && fall >= (pc.usual_fall ?? 0) + 2, upEnd = pc?.up_last != null && pc.up_first != null && pc.up_last >= pc.up_first + 8;
  if (x.limit && !small) {
    const lim = x.limit, prev = (lim.prev || []).filter((p) => p.time_s >= (lim.at ?? a.time_s ?? 0) + 900);
    const held = prev.filter((p) => p.at == null), last = prev.find((p) => p.at != null);
    if (lim.at != null) {
      let cmp = "";
      if (last) cmp = last.at < lim.at - 600 ? ` On ${sesDay(last.day)} that point came at ${sumHm(last.at)}, so you lasted longer.` : last.at > lim.at + 600 ? ` On ${sesDay(last.day)} you had lasted until ${sumHm(last.at)}.` : ` On ${sesDay(last.day)} it came at about the same point.`;
      else if (held.length >= 2) cmp = ` Your last ${sesWord(held.length)} ${whats} of over an hour held to the finish, so you tired sooner here.`;
      const from = sumHm(lim.at), tk = (words) => sesTok([lim.span], words), less = per === "power" ? "less power" : per === "pace" ? "less pace" : "less speed";
      F.push([40, 1, `${pick("lm", [`${tk(`From ${from} on`)} each heartbeat gave you ${less}, and it did not come back.`, `Your endurance held for ${from}. ${tk("After that")} you got ${less} for the same heart rate.`, `${tk(`After ${from}`)} the same heart rate brought ${less} until the end.`])}${faded ? ` The watch saw you fade too, from ${sgn(pc.start)} to ${sgn(pc.end)}.` : ""}${cmp}`]);
      halvesSaid = true;
    } else if ((a.time_s || 0) >= 5400 && !faded) {
      F.push([40, 2, `${pick("lh", [`Your endurance held to the end of ${sumHm(a.time_s)}.`, `You were as efficient at the end of ${sumHm(a.time_s)} as at the start.`, `After ${sumHm(a.time_s)} there was still no sign of your endurance running out.`])}${last ? ` On ${sesDay(last.day)} it had run out at ${sumHm(last.at)}.` : ""}`]);
      halvesSaid = true;
    }
  }
  if (faded && !(x.limit?.at != null) && !small) {
    F.push([41, 2, `${pick("pf", [`You faded towards the end by the watch, from ${sgn(pc.start)} to ${sgn(pc.end)} in performance condition.`, `Performance condition slid from ${sgn(pc.start)} at the start to ${sgn(pc.end)} at the end, more than it usually does.`])}${upEnd ? " The climbing came late, which explains some of it." : heat ? " The heat will have had a part in that." : ""}`]);
    halvesSaid = true;
  }
  if (x.stamina != null && x.stamina <= SES_STAMINA && !small) F.push([43, 2, pick("sm", [`You finished close to empty, with ${num(x.stamina)} % of stamina left on the watch.`, `The watch had only ${num(x.stamina)} % of your stamina left at the end.`])]);
  if (x.fast_start) {
    const fs = x.fast_start, paid = H && H.eff[0] && H.eff[1] && H.eff[1] / H.eff[0] - 1 <= -0.04;
    F.push([42, 1, `You started too fast for ${aKind}. Heart rate was at your threshold ${sesTok(fs.spans, `in the first ${num(Math.max(1, Math.round(fs.at / 60)))} min`)}${paid ? `, and ${sesTok([H.second], "the second half")} paid for it` : ""}.`]);
    if (paid) halvesSaid = true;
  }
  if (H && x.fam === "game" && H.hr[0] && H.hr[1] && Math.abs(H.hr[1] - H.hr[0]) >= 8) {
    const k = H.hr[1] > H.hr[0] ? "second" : "first", dh = num(Math.abs(H.hr[1] - H.hr[0]));
    F.push([44, 1, pick("gh", [`${sesTok([H[k]], `The ${k} half`)} was the harder one, with heart rate ${dh} bpm higher.`, `You worked harder in ${sesTok([H[k]], `the ${k} half`)}, by ${dh} bpm of heart rate.`])]);
  }
  if (H && steady && !halvesSaid && H.eff[0] && H.eff[1]) {
    const de = H.eff[1] / H.eff[0] - 1, dh = H.hr[1] - H.hr[0], sp = H.speed[0] && H.speed[1] ? H.speed[1] / H.speed[0] - 1 : 0;
    const second = sesTok([H.second], "the second half"), usual = H.usual_drop != null ? Math.max(0, H.usual_drop) : null, line = Math.max(SES_HALF, (usual ?? 0.01) + SES_HALF_MORE);
    if (de <= -line) F.push([44, small ? 3 : 2, Math.abs(sp) < 0.03 && dh >= 3 ? pick("hv", [`In ${second} heart rate ran ${num(dh)} bpm higher at the same ${run ? "pace" : "speed"}${heat ? ", the heat adding to it" : ""}.`, `${sesCap(second)} cost more, with heart rate up ${num(dh)} bpm at the same ${run ? "pace" : "speed"}.`])
      : `${pick("hv", [`${sesCap(second)} was harder: each heartbeat gave ${sesPct(de)} less ${per}.`, `You lost ${sesPct(de)} of ${per} for each heartbeat in ${second}.`])}${usual >= 0.02 && !small ? ` Your usual loss is ${sesPct(usual)}.` : ""}`]);
    else if (sp >= 0.03 && de > -0.02) !windy && F.push([44, small ? 3 : 2, pick("hn", [`You paced it well. ${sesCap(second)} was ${sesPct(sp)} faster at no extra cost.`, `${sesCap(second)} was ${sesPct(sp)} faster for the same effort, a well judged negative split.`])]);
    else if (kind === "race" && sp <= -0.02) F.push([44, 1, `You slowed down, with ${second} ${sesPct(sp)} slower than the first.`]);
    else if (!small) F.push([44, 5, pick("he", ["Both halves cost you the same.", "The second half cost no more than the first.", "The effort stayed even from the first half to the second."])]);
  }
  // climbs: only where they made most of the time at tempo heart rate, and 5 min or more of it
  const cl = x.climbs;
  if (cl && cl.secs >= 300 && cl.share_of_tempo >= 0.5 && ["easy", "long"].includes(kind)) {
    const on = sesTok(cl.spans, cl.n > 1 ? `${sesWord(cl.n)} climbs` : "one climb");
    F.push([46, 2, kind === "easy" && z3 >= 0.2 ? `Most of the tempo time came on ${on}. Easier on them, and the ${what} would have been clearly easy.`
      : pick("cl", [`Most of the tempo time came on ${on}, not from the pace.`, `It was ${on} that took heart rate up to tempo.`])]);
  }
  // ---- cadence: a slip during the session, else against the usual of the type
  const turns = !small && (run || ride), cd = turns ? x.cadence : null, uc = turns ? x.usual?.cadence : null;
  let cadSaid = false;
  if (cd && ride && cd.early) {
    const drop = 1 - cd.late / cd.early;
    if (drop >= SES_CADENCE_DROP && Math.round(cd.early) - Math.round(cd.late) >= 3) {
      cadSaid = true;
      const tk = (words) => sesTok([cd.span], words), e = num(cd.early), l = num(cd.late);
      F.push([48, 2, pick("cd", [`${tk("In the last third")} your cadence slipped from ${e} to ${l} at the same power, so the legs were pushing a harder gear.`, `You turned the pedals slower ${tk("towards the end")}, ${l} instead of ${e} for the same power. That loads the muscles more.`, `Cadence fell from ${e} to ${l} ${tk("by the last third")} while power stayed, often a sign of tiring legs.`])]);
    }
  } else if (cd && run) {
    const drop = cd.early - cd.late, sdrop = cd.speed_early && cd.speed_late ? 1 - cd.speed_late / cd.speed_early : 0, last20 = sesTok([cd.span], "the last 20 min");
    if (drop >= 4) {
      cadSaid = true;
      F.push([48, sdrop >= 0.03 ? 1 : 2, sdrop >= 0.03 ? `In ${last20} your cadence dropped by ${num(drop)} steps a minute and pace by ${sesPct(sdrop)}, so your form was tiring with your legs.`
        : `In ${last20} your cadence dropped by ${num(drop)} steps a minute at the same pace. Longer, heavier strides are a sign of fatigue.`]);
    }
  }
  if (uc && !cadSaid && kind !== "intervals") {
    const dc = uc.value / uc.median - 1, v = num(uc.value), m = num(uc.median);
    if (Math.abs(dc) >= Math.max(SES_CADENCE, SES_CADENCE_SPREAD * (uc.spread || 0))) {
      const push = uc.power_ratio ? uc.power_ratio / (1 + dc) : null, ds = uc.speed_ratio - 1, follows = run && Math.abs(ds) >= 0.03 && ds > 0 === dc > 0;
      F.push([48, follows ? 3 : 2, run ? (follows ? pick("cu", [`Cadence was ${dc > 0 ? "up" : "down"} at ${v} from your usual ${m}, which follows from the ${ds > 0 ? "faster" : "slower"} pace.`, `You took ${v} steps a minute where ${m} is usual, as you would at a ${ds > 0 ? "faster" : "slower"} pace.`])
        : `You took ${v} steps a minute where ${m} is usual, and not because of the pace. Your strides were ${dc > 0 ? "shorter and quicker" : "longer and slower"}.`)
        : `${pick("cu", [`You turned the pedals at ${v}, where your ${kinds} usually sit at ${m}.`, `Cadence averaged ${v} against your usual ${m}.`, `Your rhythm was ${dc > 0 ? "quicker" : "slower"} than usual, with cadence at ${v} instead of ${m}.`])}${push == null ? "" : push >= 1.03 && dc < 0 ? pick("cg", [" Every turn took more force, which loads the muscles.", " That is a heavier gear than you tend to ride."]) : push <= 0.97 && dc > 0 ? pick("cg", [" That spares the muscles and leaves more to the heart.", " That is a lighter gear than you tend to ride."]) : ""}`]);
    }
    else F.push([48, 5, run ? pick("ce", [`Cadence was ${v}, your usual.`, `You kept your usual rhythm of ${v} steps a minute.`]) : pick("ce", [`Cadence averaged ${v}, close to your usual ${m}.`, `You turned the pedals at ${v}, as you usually do.`])]);
  }
  if (x.contact && x.contact.ratio >= SES_CONTACT) F.push([49, 2, `${sesCap(sesTok([x.contact.span], "towards the end"))} your feet stayed on the ground longer at the same pace, ${num(x.contact.last)} ms against ${num(x.contact.first)}. Your technique was tiring.`]);
  const VI = x.usual?.vi;
  if (!small && x.surges && x.surges.n >= 5 && VI && VI.value >= 1.08) F.push([50, 2, pick("vu", [`Your power was uneven, and ${sesTok(x.surges.spans, `${sesWord(x.surges.n)} surges over 120 % of FTP`)} cost more than the average shows.`, `You surged over 120 % of FTP ${sesTok(x.surges.spans, `${sesWord(x.surges.n)} times`)}. Each of them costs more than it looks on average.`])]);
  else if (!small && VI && VI.median && VI.value <= 1.05 && VI.median >= 1.08) F.push([50, 4, pick("vi", ["Your power was much steadier than usual, the cheapest way to ride.", "You rode far more evenly than usual, which saves energy.", "The steady power spared you, as even riding costs the least."])]);
  if (!small && x.stops && (x.stops.n >= 3 || x.stops.secs >= 300) && kind !== "intervals") {
    const n = x.stops.n, times = n === 1 ? "once" : n === 2 ? "twice" : `${sesWord(n)} times`;
    const lower = x.stops.hr_drop >= 10 ? ` Heart rate came back ${num(x.stops.hr_drop)} bpm lower, so the average makes the ${what} look easier than it was.` : "";
    F.push([52, lower ? 3 : 4, `${sesTok(x.stops.spans, `You stopped ${times}`)} for ${sumHm(x.stops.secs)}${n > 1 ? " in all" : ""}.${lower}`]);
  }
  if (x.block) {
    // a creep over 20 bpm is a heart rate dropout or a strap settling, not the effort
    const b = x.block, even = b.cv <= (b.by === "power" ? 0.08 : 0.05), sure = b.hr_creep != null && b.hr_creep <= 20, creep = sure && b.hr_creep >= 5, held = sure && b.hr_creep <= 1;
    const bm = kind === "tempo" ? "that block" : `the ${num(Math.round(b.secs / 60))}-min block`, by = b.by === "power" ? "power" : run ? "pace" : "speed", the = sesTok([b.span], bm);
    const hr = creep ? pick("bh", [` Heart rate crept up ${num(b.hr_creep)} bpm through it, close to the most you can hold that long.`, ` It was near your limit, with heart rate creeping up ${num(b.hr_creep)} bpm.`]) : held ? pick("bh", [" Heart rate stayed put, well within your limit.", " You had more in you, as heart rate did not climb."]) : "";
    F.push([54, creep ? 1 : 2, (even ? pick("bk", [`You held ${the} evenly.`, `${sesCap(the)} was evenly paced.`]) : pick("bk", [`${sesCap(the)} was uneven, with ${by} swinging ${sesPct(b.cv)}.`, `Your ${by} swung by ${sesPct(b.cv)} in ${the}.`])) + hr]);
    if (b.start_ratio >= 1.05) F.push([55, 2, `It started too fast, with ${sesTok([b.start], "the first 5 min")} ${sesPct(b.start_ratio - 1)} harder than the rest.`]);
  }
  // ---- a workout from a plan on the watch: the steps against their targets
  sesPlan(x, F);
  // intervals
  const iv = x.intervals, bs = iv?.bouts || [];
  if (bs.length >= 3) {
    const works = bs.map((b) => b.work).filter(Boolean), md = sumMedian(works);
    const k = Math.min(2, Math.floor(bs.length / 2)), first = bs.slice(0, k), lastB = bs.slice(-k);
    const fade = first.every((b) => b.work) && lastB.every((b) => b.work) ? sumSum(lastB.map((b) => b.work)) / sumSum(first.map((b) => b.work)) - 1 : 0;
    const recs = bs.filter((b) => b.rec_s), ratio = recs.length ? sumMedian(recs.map((b) => b.rec_s)) / sumMedian(bs.map((b) => b.secs)) : null;
    const usual = a.hrr_usual, hrr = iv.hrr;
    const tired = hrr != null && usual && hrr < 0.8 * usual;
    if (ratio != null && ratio < 0.5 && !x.plan) F.push([60, 1, `${sesTok(recs.map((b) => b.rec), "The recoveries were short")}, ${ratio < 0.4 ? "a third" : "half"} the length of the bouts${tired ? `, and heart rate dropped only ${num(hrr)} bpm in the minute after them where it usually drops ${num(usual)}` : ""}.${fade <= -0.04 ? ` ${sesCap(sesTok(lastB.map((b) => b.span), "the last bouts"))} started tired and came out ${sesPct(fade)} weaker.` : ""}`]);
    else if (tired) F.push([60, 1, `${sesTok(recs.map((b) => b.rec), "After the bouts")} heart rate dropped only ${num(hrr)} bpm in a minute where it usually drops ${num(usual)}, so you started the next ones tired.${fade <= -0.04 ? ` That is why ${sesTok(lastB.map((b) => b.span), "the last ones")} came out ${sesPct(fade)} weaker.` : ""}`]);
    else if (fade <= -0.04) F.push([60, 1, `${sesTok(lastB.map((b) => b.span), "The last bouts")} came out ${sesPct(fade)} weaker than ${sesTok(first.map((b) => b.span), "the first")}. The set was at the edge of what you could repeat.`]);
    else if (hrr != null && usual && hrr >= 1.15 * usual) F.push([60, 2, `Heart rate dropped ${num(hrr)} bpm in the minute after the bouts, more than your usual ${num(usual)}. You recovered quickly.`]);
    if (iv.cv != null && iv.cv <= 0.03 && fade > -0.04) F.push([62, 2, pick("iv", [`You paced them very evenly, with only ${sesPct(iv.cv)} between the bouts.`, `The bouts were well paced and differed by only ${sesPct(iv.cv)}.`])]);
    else if (md) {
      const odd = bs.map((b, i) => [i, b]).filter(([, b]) => b.work && Math.abs(b.work / md - 1) >= 0.06).sort((p, q) => Math.abs(q[1].work / md - 1) - Math.abs(p[1].work / md - 1))[0];
      if (odd && fade > -0.04) F.push([62, 2, `${sesTok([odd[1].span], `Bout ${num(odd[0] + 1)}`)} stood out, ${sesPct(odd[1].work / md - 1)} ${odd[1].work > md ? "stronger" : "weaker"} than the rest.`]);
    }
    const lt = iv.lt, reach = lt ? bs.findIndex((b) => b.hr_peak >= lt) : -1;
    if (reach >= 2 && sumMedian(bs.map((b) => b.secs)) <= 180) F.push([64, 2, `Heart rate reached your threshold only ${sesTok(bs.slice(reach).map((b) => b.span), `from bout ${num(reach + 1)}`)} on. Short bouts need a few repeats before they load the heart.`]);
    else if (lt && reach < 0) F.push([64, 2, "Heart rate never reached your threshold in the bouts, so they trained speed more than the heart."]);
  }
  return sumCompose(F, null, small ? { softMax: 220, maxSent: 3 } : { softMax: 520, maxSent: 8 });
}

// The wording of a sentence that comes often: the sessions of a sport take turns through the
// variants (x.seq, the session's number in its sport), so neighbours never read the same.
function sesPicker(x, a, col) {
  return (k, opts) => {
    let h = 2166136261;
    for (const ch of `${a.category}${col}${k}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
    return opts[(h + (x.seq ?? a.id ?? 0)) % opts.length];
  };
}
const sesWhat = (x) => (x.fam === "run" ? "run" : x.fam === "ride" ? "ride" : x.fam === "swim" ? "swim" : x.fam === "foot" ? "walk" : "session");
const sesSport = (t, cat) => { const s = typeof typeLabel === "function" ? typeLabel(t) : t; return (/^[A-Z][a-z]/.test(s) ? s.toLowerCase() : s) + (["team", "racket"].includes(cat) ? " session" : ""); };
// a capital also inside a token (a marked stretch, a link)
const sesCap = (t) => (/^\uE000/.test(t) ? t.replace(/\uE001(.)/, (m, ch) => `\uE001${ch.toUpperCase()}`) : sumCap(t));
// "a 1:36 h soccer session"
const sesOne = (e) => `${sesA(sumHm(e.time_s))} ${sumHm(e.time_s).replace(" min", "-min")} ${sesSport(e.type, e.category)}`;
// commutes and walks: two or three sentences are enough
const sesSmall = (x) => x.kind === "commute" || x.fam === "foot";

// ---- Before (activity page) ----------------------------------------------------------------
// The first column of the text under the route: what was true going into the session. What
// stood out comes first (an illness, a flight, the night, the morning, the day, the days before),
// each in its own sentence; the readings that were ordinary share one. It only says what was:
// no reading here foretells a session for everyone, so the verdict on the day is in The session,
// where it was measured. `x.before` from /api/activities/<id>/session. Rules:
// MANUAL › Chart summaries › Before.
// Garmin's own levels of its scales: Body Battery very low up to 25, readiness low under 50,
// stress medium over 50, sleep score poor under 60 and good from 80. What is much or little of
// the rest for this person (sleep, stress, resting heart rate, load, form) comes with the facts
// (usual.py).
const BEF_BB_LOW = 25, BEF_READY_LOW = 50, SUM_STRESS_HIGH = 50, SUM_SLEEP_POOR = 60, SUM_SLEEP_GOOD = 80, BEF_FLIGHT_KM = 500;
const BEF_ORD = ["", "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
const befLink = (href, words) => sumTok("l", href, words);
const befClock = (s) => `${Math.floor(s / 3600)}:${String(Math.floor(s % 3600 / 60)).padStart(2, "0")}`;
// a gap in words: "half an hour", "an hour", else 50 min / 1:10 h
const befGap = (s) => (s >= 1500 && s < 2100 ? "half an hour" : s >= 3300 && s < 3900 ? "an hour" : sumHm(s));
function beforeSummary(x, a) {
  const b = x?.before;
  if (!b) return "";
  const F = [], pick = sesPicker(x, a, "before"), small = sesSmall(x), what = sesWhat(x);
  const did = { run: "ran", ride: "rode", swim: "swam", walk: "walked", session: "trained" }[what];
  const h = Math.floor(b.clock / 3600), at = befClock(b.clock);
  const fine = []; // the ordinary readings, told together
  let notable = 0;
  const note = (order, prio, text) => { notable += 1; F.push([order, prio, text]); };
  // ---- illness, travel
  const ill = b.illness;
  if (ill) {
    const name = ill.title ? ` (${ill.title})` : "", end = ill.end_date;
    if (!end || end >= b.day) note(1, 0, pick("ill", [`You were still ill${name}, and training then tends to slow the recovery.`, `This ${what} fell in the middle of an illness${name}. The body had other work to do.`, `You trained through an illness${name}, which usually makes it last longer.`]));
    else {
      const d = Math.round((Date.parse(b.day) - Date.parse(end)) / 86400000), ago = d === 1 ? "only a day" : d <= 4 ? `only ${sesWord(d)} days` : `${sesWord(d)} days`;
      note(1, 0, pick("ill", [`Your illness${name} had ended ${ago} before, so the body may still have been catching up.`, `You were ${ago} past an illness${name}, and full strength often takes longer to come back.`, `This came ${ago} after your illness${name} ended. The last of it can linger for a week or two.`]));
    }
  }
  if (b.flight_km >= BEF_FLIGHT_KM) note(2, 0, pick("fl", [`You had flown ${num(b.flight_km)} km in the two days before, and travel leaves a tiredness of its own.`, `There were ${num(b.flight_km)} km of flying behind you from the last two days.`, `You started within two days of ${num(b.flight_km)} km in the air.`, `The trip was still fresh: ${num(b.flight_km)} km by plane in the two days before.`]));
  // ---- the day so far
  const st = b.stress, bb = b.bb, awake = b.wake != null ? b.clock - b.wake : null;
  const bs = bb?.start != null ? Math.round(bb.start) : null, bw = bb?.wake != null ? Math.round(bb.wake) : null, fell = bs != null && bw != null && bw > bs;
  const told = st?.usual != null && st.step != null, heavy = told && st.avg >= st.usual + st.step, calm = told && st.avg <= st.usual - st.step;
  if (awake != null && awake >= 0 && awake < 7200) F.push([10, 2, pick("day", [`You started at ${at}, only ${sumHm(awake)} after waking${bs != null ? `, with Body Battery at ${num(bs)}` : ""}.`, `There were just ${sumHm(awake)} between waking and the start at ${at}${bs != null ? `, and Body Battery stood at ${num(bs)}` : ""}.`, `You had been up for ${sumHm(awake)} when you set off at ${at}${bs != null ? `, with Body Battery at ${num(bs)}` : ""}.`])]);
  else if (heavy) {
    const u = num(st.usual), s = num(st.avg);
    note(10, 1, pick("day", [
      `You ${did} ${h >= 17 ? "at the end of" : "in the middle of"} a heavy day. Stress averaged ${s} where ${u} is usual${fell ? `, and Body Battery had gone from ${num(bw)} to ${num(bs)}` : ""}.`,
      `The day had already taken a lot by ${at}, with stress at ${s} on average against your usual ${u}${bs != null ? ` and Body Battery at ${num(bs)}` : ""}.`,
      `A stressful day came first: ${s} on average, well over your usual ${u}${bs != null ? `. Body Battery was down to ${num(bs)} by the start` : ""}.`,
      `Stress had run high since you woke, at ${s} where you usually see ${u}${bs != null ? `, which left ${num(bs)} in Body Battery for the start` : ""}.`]));
  } else if (bs != null && bs <= BEF_BB_LOW) note(10, 1, pick("day", [`Body Battery was already down to ${num(bs)} when you started at ${at}.`, `You set off at ${at} with only ${num(bs)} left in Body Battery.`, `There was not much left in the tank at ${at}: Body Battery stood at ${num(bs)}.`]));
  else if (calm) F.push([45, 3, pick("day", [
    `It had been a calm day until ${at}, with stress at ${num(st.avg)} against your usual ${num(st.usual)}${bs != null ? ` and Body Battery still at ${num(bs)}` : ""}.`,
    `You set off at ${at} after a quiet day${bs != null ? `, with Body Battery still at ${num(bs)}` : ""}.`,
    `The hours before were quiet: stress averaged ${num(st.avg)} where ${num(st.usual)} is usual.`,
    `Little had worn you down by ${at}. Stress averaged ${num(st.avg)}${bs != null ? ` and Body Battery was still at ${num(bs)}` : ""}.`])]);
  else if (bs != null) F.push([45, 3, pick("day", [
    `You set off at ${at} with Body Battery at ${num(bs)}.`, `Body Battery stood at ${num(bs)} when you started at ${at}.`,
    fell ? `By ${at}, when you started, Body Battery had gone from ${num(bw)} to ${num(bs)}.` : `At ${at}, when you started, Body Battery was at ${num(bs)}.`,
    `The start was at ${at}, and Body Battery showed ${num(bs)}.`, `You had ${num(bs)} in Body Battery at the start, at ${at}.`])]);
  else F.push([45, 4, pick("day", [`You started at ${at}.`, `The start was at ${at}.`, `You set off at ${at}.`])]);
  // ---- earlier sessions of the day
  const E = (b.earlier || []).filter((e) => e.time_s >= 120); // a recording stopped at once is none
  if (E.length) {
    const last = E.at(-1), soon = last.ago_s < 900, ago = soon ? "straight after" : `${sumHm(last.ago_s)} after`, total = sumSum(E.map((e) => e.load || 0));
    const one = `${sesOne(last)}${last.load >= 30 ? ` with a load of ${num(last.load)}` : ""}`, n = E.length + 1, hardE = total >= (x.after?.limits?.hard ?? Infinity), p = hardE ? 1 : 2;
    if (hardE) notable += 1;
    if (E.length === 1) F.push([8, p, pick("ea", [`You started ${ago} ${one}.`, `It came ${ago} ${one}.`, `${sumCap(one)} came first, ${soon ? "right before this" : `${sumHm(last.ago_s)} earlier`}.`, `This was the second session of the day, ${ago} ${one}.`])]);
    else F.push([8, p, pick("ea", [`This was already the ${BEF_ORD[n] || `${num(n)}th`} session of the day, ${ago} ${one}.`, `${sumCap(sesWord(E.length))} sessions came before it that day, the last of them ${one}.`, `You had done ${sesWord(E.length)} sessions that day already and started ${ago} ${one}.`])]);
  }
  // ---- the night before
  const n = b.night;
  if (n) {
    const link = (w) => befLink(`#/sleep/night/${b.day}`, `${w} ↗`);
    const s = n.sleep, u = n.usual, sc = n.score, need = n.need, under = u && u > s ? befGap(u - s) : null;
    if (u && s < n.short) {
      note(20, 1, pick("nt", [
        `${link("Sleep was short")}, ${sumHm(s)}${under ? ` or ${under} under your usual` : ""}.`,
        `You had ${link(`slept only ${sumHm(s)}`)}${under ? `, ${under} less than usual` : ""}.`,
        `${link("The night")} had been a short one: ${sumHm(s)}${under ? ` where ${sumHm(u)} is usual` : ""}.`,
        under ? `You were ${under} short of ${link("your usual sleep")}, with ${sumHm(s)} in all.` : `There were only ${sumHm(s)} of ${link("sleep")} behind you.`]));
      if (need && s < need - 3600) F.push([21, 4, `Your watch had asked for ${sumHm(need)}.`]);
    } else if (sc && sc < SUM_SLEEP_POOR) note(20, 1, pick("nt", [
      `You slept ${sumHm(s)}, about as long as usual, but ${link("the night")} was restless and scored ${num(sc)}.`,
      `${link("The night")} looked long enough at ${sumHm(s)}, yet it was a restless one with a score of ${num(sc)}.`,
      `${link("Sleep")} was broken: ${sumHm(s)} in all, but only ${num(sc)} for its quality.`]));
    else fine.push(`${sc >= SUM_SLEEP_GOOD ? "a good " : n.long && s > n.long ? "a long " : ""}${sumHm(s)} of ${link("sleep")}${sc ? ` (score ${num(sc)})` : ""}`);
  }
  // ---- the morning: HRV and resting heart rate
  const m = b.morning;
  if (m) {
    const hv = m.hrv, from = m.hrv_from, to = m.hrv_to, range = from && to ? `${num(from)}–${num(to)}` : null;
    const low = hv != null && from != null && hv < from, high = hv != null && to != null && hv > to;
    const up = m.resting_hr != null && m.rhr_usual != null ? Math.round(m.resting_hr - m.rhr_usual) : null, lim = m.rhr_limits, rUp = up != null && lim != null && up >= lim.up;
    const well = m.hrv_low != null && hv < m.hrv_low ? "well " : "";
    if (low && rUp) note(30, 1, pick("hv", [
      `Both morning readings were off, with HRV at ${num(hv)} under your ${range} and resting heart rate ${num(up)} bpm above usual.`,
      `The morning showed strain: HRV was ${num(hv)} where your range is ${range}, and resting heart rate was ${num(up)} bpm up.`,
      `HRV had dropped to ${num(hv)} that morning, under your ${range}, while resting heart rate stood ${num(up)} bpm over its usual.`]));
    else if (low) {
      note(30, 1, pick("hv", [
        `Morning HRV was low at ${num(hv)}, ${well}under your ${range}.`, `HRV had come in ${well}under your range that morning: ${num(hv)} against ${range}.`,
        `You woke with an HRV of ${num(hv)}, ${well}below the ${range} that is normal for you.`, `The morning reading was a low one, HRV ${num(hv)} where ${range} is normal.`,
        `That morning's HRV of ${num(hv)} sat ${well}under your ${range}.`]));
      if (up != null) fine.push(`resting heart rate at ${num(m.resting_hr)}`);
    } else if (rUp && up >= lim.clear) { // alone it has to be a clear rise
      note(30, 1, pick("hv", [
        `Resting heart rate was ${num(m.resting_hr)}, ${num(up)} bpm over your usual, which can mean tiredness, stress or a cold on its way.`,
        `You woke with a resting heart rate ${num(up)} bpm above usual, at ${num(m.resting_hr)}.`,
        `The one odd reading that morning was resting heart rate: ${num(m.resting_hr)}, up by ${num(up)} bpm.`,
        `Resting heart rate had risen to ${num(m.resting_hr)}, ${num(up)} bpm more than usual.`]));
      if (hv != null && range) fine.push(`HRV at ${num(hv)} ${high ? "above" : "inside"} your ${range}`);
    } else {
      if (hv != null && range) fine.push(`HRV at ${num(hv)} ${high ? "above your usual" : "inside your"} ${range}`);
      if (m.resting_hr != null) fine.push(`resting heart rate at ${num(m.resting_hr)}${up != null && lim != null && up <= -lim.up ? ` (${num(-up)} under usual)` : ""}`);
    }
  }
  // ---- the watch's readiness
  const r = b.ready;
  if (r && r.ready != null) {
    if (r.ready < BEF_READY_LOW) note(34, 2, pick("rd", [`Your watch put readiness at only ${num(r.ready)}.`, `Readiness on the watch was low, at ${num(r.ready)}.`, `The watch would have had you rest, with readiness at ${num(r.ready)}.`]));
    else if (r.recovery_h >= 24) F.push([34, 3, pick("rd", [`Your watch still counted ${num(r.recovery_h)} h of recovery.`, `By the watch there were ${num(r.recovery_h)} h of recovery left to go.`])]);
    else if (r.ready >= 75) F.push([52, 4, pick("rd", [`The watch put your readiness at ${num(r.ready)}.`, `Readiness on the watch was ${num(r.ready)}.`])]);
  }
  // ---- the days before
  const f = b.form, prev = b.days?.last;
  if (f) {
    const y = f.yesterday || 0, hardY = f.level === "hard" || f.level === "heavy", s = b.days?.streak || 0, nth = BEF_ORD[s + 1] || `${num(s + 1)}th`;
    const row = s >= 3 ? ` It was also the ${nth} training day in a row.` : "";
    if (hardY) note(40, 1, pick("yd", [
      `You came off a hard day, with a load of ${num(y)}.${row}`, `The day before had been a heavy one, with a load of ${num(y)}.${row}`,
      `Behind you was a heavy day, a load of ${num(y)}.${row}`, `The load of the day before was high, at ${num(y)}.${row}`]));
    else if (s >= 3) F.push([40, 2, pick("yd", [`It was your ${nth} training day in a row.`, `You had trained ${sesWord(s)} days running before this.`, `There had been no rest day for ${sesWord(s)} days.`])]);
    else if (prev && !prev.has_load) F.push([40, 3, pick("yd", [`The day before you had done ${sesOne(prev)}, with no load data.`, `There was ${sesOne(prev)} the day before; its load is not known.`, `You had also trained the day before: ${sesOne(prev)}, without load data.`])]);
    else if (!prev) F.push([40, 3, pick("yd", ["The day before was a rest day.", "You had rested the day before.", "A day without training came before it."])]);
    if (f.tsb != null && f.tired != null && f.tsb <= f.tired) note(42, 2, pick("fm", [`The last weeks had left you tired, with form at ${sumNeg(f.tsb, 0)}.`, `Form stood at ${sumNeg(f.tsb, 0)}, the mark of a heavy stretch of training.`, `You carried fatigue from the days before: form ${sumNeg(f.tsb, 0)}.`]));
    else if (f.tsb != null && f.fresh != null && f.tsb >= f.fresh && !hardY) F.push([42, 4, pick("fm", [`The last weeks had been light, with form at ${num(f.tsb)}.`, `Form was ${num(f.tsb)} after an easy stretch.`])]);
  }
  // ---- what was ordinary, in one sentence
  if (fine.length) {
    const L = sumList(fine);
    F.push(notable ? [50, 2, pick("ok", [`Otherwise the body looked ready, with ${L}.`, `The rest was as usual: ${L}.`, `Everything else was in order, with ${L}.`, `Apart from that nothing stood out: ${L}.`, `The other readings were normal, with ${L}.`, `Beyond that you were in good shape: ${L}.`])]
      : [5, 0, pick("ok", [`Nothing stood in the way: ${L}.`, `You came in well, with ${L}.`, `The body was ready: ${L}.`, `There were no warning signs going in, with ${L}.`, `It was an ordinary day to train on, with ${L}.`, `The morning had looked good: ${L}.`, `You started from a normal footing, with ${L}.`])]);
  }
  return sumCompose(F, null, small ? { softMax: 200, maxSent: 2 } : { softMax: 320, maxSent: 5 });
}

// ---- After (activity page) -----------------------------------------------------------------
// The third column of the text under the route: what the session did and what followed. The
// effort (this app's load and Garmin's training load against the usual of the type), the effect
// (training effect against the type and the usual, VO2 max), new records (the page's best
// efforts), the rest of the day, the night after (a link to it), the next morning's HRV and
// resting heart rate against the usual change after such sessions, the second morning, the
// watch's recovery time against what the mornings showed, what came next, form. `x.after` from
// /api/activities/<id>/session, `a` = the activity. Rules: MANUAL › Chart summaries › After.
const AFT_LABEL = { AEROBIC_BASE: "base", TEMPO: "tempo", LACTATE_THRESHOLD: "threshold work", VO2MAX: "VO2 max work",
  ANAEROBIC_CAPACITY: "anaerobic work", SPEED: "speed work", RECOVERY: "recovery", NO_BENEFIT: "little effect" };
// what each type should bring: the labels that fit it
const AFT_FITS = { easy: ["AEROBIC_BASE", "RECOVERY"], long: ["AEROBIC_BASE", "TEMPO"], commute: ["RECOVERY", "AEROBIC_BASE"],
  tempo: ["TEMPO", "LACTATE_THRESHOLD"], intervals: ["VO2MAX", "ANAEROBIC_CAPACITY", "LACTATE_THRESHOLD", "SPEED"],
  race: ["LACTATE_THRESHOLD", "VO2MAX", "TEMPO", "ANAEROBIC_CAPACITY"] };
const AFT_HARD = ["tempo", "intervals", "race", "hills", "match"];
const AFT_EFFORTS = { 1609.34: "mile", 21097.5: "half marathon", 42195: "marathon" };
const aftClock = (s) => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), q = String(s % 60).padStart(2, "0"); return h ? `${h}:${String(m).padStart(2, "0")}:${q}` : `${m}:${q}`; };
// new all-time records of this activity, as the Best efforts tile shows them (runs and rides)
function aftRecords(a, what, t) {
  const ride = a.category === "ride";
  if (!ride && a.category !== "run") return null;
  const higher = (e) => ["longest", "within", "power", "speed", "ascent", "grade"].includes(e.kind);
  const shown = (e) => ["pace", "ride", "longest", "within", "ascent", "grade"].includes(e.kind) || (ride && e.kind === "speed") || (ride && e.kind === "power" && [1200, 3600].includes(e.key));
  const recs = (a.best_efforts || []).filter((e) => shown(e) && e.prev && e.record_activity === a.id
    && (higher(e) ? e.value > e.prev.value + 0.05 : e.value < e.prev.value - 0.05));
  if (!recs.length) return null;
  const dist = (e) => AFT_EFFORTS[e.key] || `${num(e.key / 1000)} km`;
  const name = (e) => (["pace", "ride"].includes(e.kind) ? `fastest ${dist(e)}` : e.kind === "longest" ? `longest ${what}` : e.kind === "within" ? (e.key === 720 ? "Cooper test" : "farthest hour")
    : e.kind === "speed" ? "best minute of speed" : e.kind === "power" ? (e.key === 1200 ? "best 20-min power" : "best hour of power") : e.kind === "ascent" ? "most climbing" : "steepest km");
  const val = (e, v) => (["pace", "ride"].includes(e.kind) ? aftClock(v) : ["longest", "within"].includes(e.kind) ? `${num(v / 1000, 2)} km` : e.kind === "speed" ? `${num(v * 3.6, 1)} km/h`
    : e.kind === "power" ? `${num(v)} W` : e.kind === "ascent" ? `${num(v)} m` : `${num(v, 1)} %`);
  const gap = (e) => { const d = Math.abs(e.value - e.prev.value);
    return ["pace", "ride"].includes(e.kind) ? `${d < 60 ? `${num(Math.round(d))} s` : aftClock(d)} quicker` : `${val(e, d)} more`; };
  const weather = t != null && (t >= SES_HOT || t < SES_COLD) ? `, despite ${sumNeg(t, 0)} °C` : "";
  if (recs.length === 1) { const e = recs[0]; return `Your ${name(e)} yet: ${val(e, e.value)}, ${gap(e)} than on ${sesDay(e.prev.start_time_utc.slice(0, 10))}${weather}.`; }
  if (recs.length === 2) return `Two records${weather}: your ${name(recs[0])}, ${val(recs[0], recs[0].value)}, and ${name(recs[1])}, ${val(recs[1], recs[1].value)}.`;
  const fast = recs.filter((e) => ["pace", "ride"].includes(e.kind)), rest = recs.filter((e) => !["pace", "ride"].includes(e.kind));
  const parts = [...(fast.length ? [`your fastest ${sumList(fast.map((e) => (AFT_EFFORTS[e.key] ? AFT_EFFORTS[e.key] : num(e.key / 1000))))}${fast.every((e) => !AFT_EFFORTS[e.key]) ? " km" : ""}`] : []), ...rest.map((e) => `the ${name(e)}`)];
  return `${sumCap(sesWord(recs.length))} records${weather}: ${sumList(parts)}.`;
}
function afterSummary(x, a) {
  const f = x?.after;
  if (!f) return "";
  const F = [], pick = sesPicker(x, a, "after"), kind = x.kind, small = sesSmall(x), what = sesWhat(x), own = a.load || 0;
  const label = (k) => (typeof workoutLabel === "function" ? workoutLabel(k) : k);
  const room = small ? { softMax: 200, maxSent: 2 } : { softMax: 320, maxSent: 5 };
  // ---- records
  const rec = aftRecords(a, what, x.conditions?.indoor ? null : x.conditions?.temp);
  if (rec) F.push([10, 0, rec]);
  // ---- several sessions in a day: the night and the morning belong to the heaviest
  const later = (f.later || []).filter((l) => l.day === f.day), same = [...(x.before?.earlier || []), ...later].filter((e) => e.time_s >= 120);
  const main = same.reduce((m, e) => ((e.load || 0) > (m ? m.load : own) ? e : m), null);
  const n = f.night, m0 = f.m0, m1 = f.m1, m2 = f.m2, ru = f.rhr_usual, rhrUp = f.rhr_limits?.up ?? Infinity, rhrClear = f.rhr_limits?.clear ?? Infinity, hardLoad = f.limits?.hard ?? Infinity; // this person's own limits (usual.py)
  if (main) {
    const it = befLink(`#/activity/${main.id}`, `${sesOne(main)} ↗`), most = same.length > 1 ? "hardest" : "harder";
    if (n || m1?.hrv != null || f.pending) F.push([20, 0, pick("mn", [
      `The night and the next morning say more about ${it} that day, the ${most} session with a load of ${num(main.load)}.`,
      `You also did ${it} that day. With a load of ${num(main.load)} against ${num(own)} here, the next morning belongs to that one.`,
      `What followed is better read on the page of ${it}, the ${most} part of the day.`,
      `The bigger effort of the day was ${it}, so the recovery is described there.`,
      `This ${what} left little mark of its own next to ${it} the same day.`])]);
    return sumCompose(F, null, room);
  }
  // ---- the rest of the day
  const st = f.stress_after, bed = f.bb_bed;
  if (st > SUM_STRESS_HIGH) F.push([40, 2, pick("ev", [
    `The evening stayed stressful, at ${num(st)} on average${bed != null && bed <= 25 ? `, and you went to bed with Body Battery at ${num(bed)}` : ""}.`,
    `There was little rest until bedtime, with stress at ${num(st)}${bed != null && bed <= 25 ? ` and only ${num(bed)} left in Body Battery` : ""}.`,
    `Stress averaged ${num(st)} for the rest of the day${bed != null && bed <= 25 ? `, which took Body Battery down to ${num(bed)} by bedtime` : ""}.`])]);
  else if (bed != null && bed <= BEF_BB_LOW) F.push([40, 3, pick("ev", [`You went to bed with Body Battery at ${num(bed)}.`, `Body Battery was down to ${num(bed)} by bedtime.`, `The day ended with ${num(bed)} left in Body Battery.`])]);
  const added = later.filter((l) => l.time_s >= 120);
  if (added.length) F.push([38, 3, pick("lt", [`Later that day came ${sumList(added.map(sesOne))}.`, `You added ${sumList(added.map(sesOne))} later that day.`, `The day went on with ${sumList(added.map(sesOne))}.`])]);
  // ---- the night after
  const link = (w) => befLink(`#/sleep/night/${sesNext(f.day)}`, `${w} ↗`);
  let short = false;
  if (n) {
    const s = n.sleep, u = n.usual, sc = n.score, under = u && u > s ? befGap(u - s) : null, score = sc ? ` and a score of ${num(sc)}` : "";
    short = !!u && s < n.short;
    if (short) F.push([50, 2, pick("nt", [`${link("The night after")} was short, with ${sumHm(s)}${score}.`, `You slept only ${link(sumHm(s))} afterwards${under ? `, ${under} under your usual` : ""}.`, `${link("Sleep")} came up short that night at ${sumHm(s)}${under ? `, ${under} less than usual` : ""}.`])]);
    else if (sc && sc < SUM_SLEEP_POOR) F.push([50, 2, pick("nt", [`${link("The night after")} was restless and scored ${num(sc)} over ${sumHm(s)}.`, `You slept ${sumHm(s)} afterwards, but ${link("restlessly")}, with a score of ${num(sc)}.`, `${link("Sleep")} was broken that night: ${sumHm(s)} for a score of ${num(sc)}.`])]);
    else if (sc >= SUM_SLEEP_GOOD || (n.long && s > n.long && !sc)) F.push([50, 3, pick("nt", [`You slept well on it, with ${link(sumHm(s))}${score}.`, `${link("A good night")} helped: ${sumHm(s)}${score}.`, `${link("The night after")} was a good one, with ${sumHm(s)}${score}.`])]);
    else F.push([50, 3, pick("nt", [`You slept ${link(sumHm(s))} that night${sc ? ` for a score of ${num(sc)}` : ""}.`, `${link("The night")} was an ordinary one, ${sumHm(s)}${score}.`, `${link("Sleep")} was as usual at ${sumHm(s)}${sc ? `, scored ${num(sc)}` : ""}.`, `An ordinary night of ${link(sumHm(s))} followed.`, `That night brought ${link(sumHm(s))} of sleep${score}.`])]);
  } else if (f.pending) F.push([30, 0, pick("pd", ["The night after is not in yet.", "How the body took it will show after the next night."])]);
  // ---- the next morning: what else could be behind it comes before the session
  const sick = f.illness && f.illness.date <= sesNext(f.day) ? f.illness : null, km = Math.max(f.flight_km || 0, x.before?.flight_km || 0), flew = km >= BEF_FLIGHT_KM;
  const real = own >= hardLoad, upOf = (m) => (m?.resting_hr != null && ru != null ? Math.round(m.resting_hr - ru) : null);
  let dip = false, toll = false, wasLow = false;
  if (m1 && m1.hrv != null) {
    const hv = num(m1.hrv), from = m1.hrv_from, to = m1.hrv_to, range = from && to ? `${num(from)}–${num(to)}` : null, was = m0?.hrv;
    const d = was != null ? m1.hrv - was : null, up = upOf(m1), low = from != null && m1.hrv < from, high = to != null && m1.hrv > to;
    const before = was != null && m0.hrv_from != null && was < m0.hrv_from, rUp = up >= rhrUp, alone = up >= rhrClear, strong = low && rUp; // alone it has to be a clear rise
    const swing = f.hrv_step ?? (to - from) / 2, half = Math.max(1, swing / 2); // an ordinary change from one night to the next, else half the width of the range
    const rhr = rUp ? ` Resting heart rate was ${num(up)} bpm up too.` : "";
    dip = low || alone;
    wasLow = before;
    const say = (p, k, opts) => F.push([30, p, pick(k, opts)]);
    if (dip && sick) say(0, "si", [`The next morning was ${low ? `low, with HRV at ${hv} under your ${range}` : `off, with resting heart rate ${num(up)} bpm up`}, but the illness explains that better than the ${what} does.`, `With an illness in the same days the next morning says little about the ${what}. ${low ? `HRV was ${hv}, under your ${range}` : `Resting heart rate was ${num(up)} bpm up`}.`, `${low ? `HRV came in at ${hv}, under your ${range}` : `Resting heart rate rose by ${num(up)} bpm`}. Put that down to the illness first and the ${what} second.`]);
    else if (dip && flew) say(0, "fy", [`${low ? `HRV was ${hv} next morning, under your ${range}` : `Resting heart rate was ${num(up)} bpm up next morning`}, but with ${num(km)} km of flying in those days the ${what} is not the only suspect.`, `The trip blurs the picture. ${low ? `HRV of ${hv} the next morning was under your ${range}` : `Resting heart rate rose by ${num(up)} bpm overnight`}, as it can be after a flight.`, `${low ? `A low HRV followed, ${hv} against ${range}` : `A raised resting heart rate followed, ${num(up)} bpm up`}. The ${num(km)} km of flying may well have done more than the ${what}.`]);
    else if (low && before) {
      if (d >= half) say(1, "bu", [`HRV had been low before the ${what} and was on its way back: from ${num(was)} to ${hv}, with ${range} as your range.`, `The body was recovering through it. HRV climbed from ${num(was)} to ${hv} overnight, still short of your ${range}.`, `Low as it still was, HRV rose from ${num(was)} to ${hv} overnight, so the ${what} did not hold you back.`]);
      else if (d <= -half) say(1, "bd", [`HRV was already low going in and slipped further, from ${num(was)} to ${hv}.${rhr}`, `The low you came in with got deeper: HRV went from ${num(was)} to ${hv} overnight.${rhr}`, `You trained on a low HRV, and it fell again from ${num(was)} to ${hv}.${rhr}`]);
      else say(1, "bs", [`HRV stayed where it had been, at ${hv} and under your ${range}, so this low did not start with the ${what}.`, `Next morning looked like the one before: HRV ${hv}, still under your ${range}. The ${what} changed little.`, `HRV was no better and no worse overnight, ${hv} against your ${range}.${rhr}`, `The low HRV you came in with held at ${hv}. Its cause lies before this ${what}.`]);
    } else if (strong && real && !short) {
      toll = true;
      say(0, "tl", [`It took its toll. Next morning HRV was down to ${hv}, under your ${range}, and resting heart rate was ${num(up)} bpm up.`, `The body felt this one: HRV fell to ${hv} overnight, below your ${range}, with resting heart rate ${num(up)} bpm higher.`, `You paid for it the next morning, with HRV at ${hv} against your ${range} and resting heart rate up by ${num(up)} bpm.`, `Both readings said tired next morning: HRV ${hv}, under your ${range}, and resting heart rate ${num(up)} bpm above usual.`]);
    } else if (low && short) say(1, "ls", [`HRV slipped to ${hv} next morning, under your ${range}, and the short night may have done as much as the ${what}.${rhr}`, `Next morning HRV was ${hv}, below your ${range}. With so little sleep it is hard to blame the ${what} alone.${rhr}`, `A short night and the ${what} together left HRV at ${hv}, under your ${range}.${rhr}`]);
    else if (low && real) say(1, "lr", [`HRV dipped to ${hv} next morning, under your ${range}, while resting heart rate held. One low reading is often just the swing from night to night.`, `Next morning HRV came in under your range at ${hv}. Resting heart rate did not follow, so it was a mild reaction at most.`, `The ${what} may have left a trace: HRV was ${hv} next morning against your ${range}, though resting heart rate stayed normal.`, `A small dip followed, HRV ${hv} where ${range} is normal. With resting heart rate steady it says little on its own.`, `HRV was a little low the morning after, ${hv} against ${range}, but resting heart rate was not raised.`]);
    else if (low) say(1, "ll", [`HRV was ${hv} next morning, under your ${range}, but a ${what} this light is hardly the reason.${rhr}`, `The next morning was a low one, HRV ${hv} against ${range}. Something other than this ${what} was behind it.${rhr}`, `Next morning's HRV of ${hv} sat under your ${range}. This ${what} was too light to explain it.${rhr}`, `A low HRV followed, ${hv} where ${range} is normal, though not because of so light a ${what}.${rhr}`]);
    else if (alone) say(1, "ru", [`Resting heart rate was ${num(up)} bpm up next morning, while HRV held at ${hv} inside your range.`, `Next morning was mixed: HRV was fine at ${hv}, but resting heart rate ran ${num(up)} bpm over its usual.`, `HRV stayed normal at ${hv}, though resting heart rate rose by ${num(up)} bpm overnight.`]);
    else if (before) say(1, "bb", [`HRV was back in range next morning, up from ${num(was)} to ${hv}, so the ${what} did not slow the recovery.`, `You came in with a low HRV and left it behind: ${num(was)} before, ${hv} the next morning.`, `The low HRV lifted overnight, from ${num(was)} to ${hv}.`]);
    else if (high) say(2, "hi", [`Next morning HRV was above your range at ${hv}, so nothing was left of the effort.`, `HRV jumped to ${hv} overnight, over your usual ${range}.`, `The next morning was one of the better ones, with HRV at ${hv} above your ${range}.`]);
    else if (d != null && d <= -swing) say(1, "dr", [`HRV came down from ${num(was)} to ${hv} overnight but stayed inside your ${range}.`, `There was a step down to ${hv} from ${num(was)} in HRV, still within your normal ${range}.`, `The next morning was a little lower, HRV ${hv} after ${num(was)}, yet inside your range.`]);
    else if (d != null && d >= swing) say(1, "rs", [`The body took it well: HRV went up from ${num(was)} to ${hv} by the next morning.`, `It cost you nothing that showed. HRV rose from ${num(was)} to ${hv} overnight.`, `You woke fresher than the day before, with HRV up from ${num(was)} to ${hv}.`]);
    else if (real) say(1, "ok", [`The body took it in its stride, with HRV at ${hv} inside your ${range} the next morning.`, `You absorbed it overnight: HRV was ${hv} in the morning, right in your range.`, `No trace was left by morning. HRV came in at ${hv}, normal for you.`, `It was well within what you can handle, as next morning's HRV of ${hv} shows.`, `By the next morning you had recovered, with HRV at ${hv} in your usual ${range}.`, `The effort did not carry over: HRV read ${hv} the morning after, as it usually does.`]);
    else say(2, "lo", [`A ${what} this light left no trace: HRV was ${hv} the next morning.`, `Next morning HRV was ${hv}, inside your ${range}.`, `HRV held at ${hv} overnight, as you would expect after so little.`, `The body hardly noticed, with HRV at ${hv} in the morning.`, `The following morning was a normal one, HRV ${hv}.`, `Nothing changed overnight. HRV was ${hv}, in your usual range.`]);
    const hc = f.hrv_cost;
    if (toll && kind && hc?.n >= 8 && d != null && d <= hc.usual - swing) F.push([31, 2, `That is more than your ${label(kind)} ${what}s usually cost.`]);
  }
  // ---- the second morning, when the first was off
  let told = null; // the next day's session, once named here
  const nx = (f.later || []).find((l) => l.day > f.day);
  if (dip && m2 && m2.hrv != null && !small) {
    const low2 = m2.hrv_from != null && m2.hrv < m2.hrv_from, up2 = upOf(m2), hv2 = num(m2.hrv);
    const next = (f.later || []).find((l) => l.day === sesNext(f.day) && (l.load || 0) >= hardLoad);
    if (!low2 && !(up2 >= rhrClear)) F.push([60, 1, pick("m2", [`The second morning was normal again, with HRV at ${hv2}.`, `One more night and you were back to normal, HRV ${hv2}.`, `By the morning after that HRV was at ${hv2} and all was normal.`, `A day later HRV read ${hv2} and nothing was off any more.`])]);
    else if (next && !wasLow) { told = next; F.push([60, 1, pick("m2", [`The second morning was no better${low2 ? ` at ${hv2}` : ""}, but ${sesOne(next)} had come in between.`, `With ${sesOne(next)} the next day ${low2 ? `HRV stayed down, at ${hv2}` : "resting heart rate stayed up"}.`, `It was still off a day later${low2 ? ` at ${hv2}` : ""}, by then with ${sesOne(next)} on top.`])]); }
    else if (toll) F.push([60, 1, pick("m2", [`Two mornings later it was still ${low2 ? `low at ${hv2}` : "not back to normal"}, so this one needed more than two days.`, `The second morning had not settled either${low2 ? `, with HRV at ${hv2}` : ""}. It was an effort that takes days to absorb.`])]);
    else F.push([60, 2, pick("m2", [`The morning after that was no different${low2 ? `, HRV ${hv2}` : ""}.`, `It had not lifted by the second morning${low2 ? ` either, with HRV at ${hv2}` : ""}.`, low2 ? `HRV was still ${hv2} a day later.` : `Resting heart rate was still ${num(up2)} bpm up a day later.`])]);
  }
  // ---- the watch's recovery time, what came next
  const rh = f.rec_h >= 12 && !small ? f.rec_h : null;
  let early = false;
  if (nx && nx !== told && (!small || !F.length)) { // a walk names it only when there is nothing else to tell
    const days = Math.round((Date.parse(nx.day) - Date.parse(f.day)) / 86400000), gapH = (days * 86400 + nx.start - f.end) / 3600;
    const when = days === 1 ? "the next day" : `${sesWord(days)} days later`, hard = AFT_HARD.includes(nx.kind), it = `${sesOne(nx)}${hard ? ` (${label(nx.kind)})` : ""}`;
    early = !!(rh && gapH < rh && (hard || (nx.load || 0) >= hardLoad));
    F.push(early ? [64, 2, pick("nx", [`Your next hard one, ${it}, came ${when}, inside the ${num(rh)} h the watch had asked for.`, `You did not wait out the watch's ${num(rh)} h. ${sumCap(it)} followed ${when}.`, `The watch had asked for ${num(rh)} h, but ${it} came ${when}.`])]
      : [64, 4, pick("nx", [`${sumCap(it)} followed ${when}.`, `You trained again ${when} with ${it}.`, `Next up was ${it}, ${when}.`, `The next session came ${when}, ${it}.`])]);
  }
  if (rh && !early) F.push([62, 4, pick("wt", [`The watch had suggested ${num(rh)} h of recovery.`, `By the watch you needed ${num(rh)} h.`, `Your watch counted ${num(rh)} h until you were recovered.`, `The recovery time on the watch was ${num(rh)} h.`])]);
  // ---- form
  const fm = f.form;
  if (fm && fm.after != null && fm.tired != null && fm.after <= fm.tired && (fm.before ?? 0) > fm.tired) F.push([80, 2, pick("fm", [`It took your form down to ${sumNeg(fm.after, 0)}, so an easier day or two would pay off.`, `Form fell to ${sumNeg(fm.after, 0)} with it, the level where fatigue starts to add up.`])]);
  return sumCompose(F, null, room);
}
const sesNext = (d) => { const t = new Date(`${d}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + 1); return t.toISOString().slice(0, 10); };

// The effort and the effect of a session (The session, orders 14–17): one verdict on the load
// against the usual of the type; Garmin's training load and the training effect speak up when
// they say something else, otherwise only while there is room. `hard`: the type sentence already
// called it hard.
const AFT_RANK = { NO_BENEFIT: 0, RECOVERY: 0, AEROBIC_BASE: 1, TEMPO: 2, LACTATE_THRESHOLD: 3, VO2MAX: 4, ANAEROBIC_CAPACITY: 4, SPEED: 4 };
const SES_LOAD_DIFF = 10; // a smaller difference of load is no finding, whatever the ratio
function sesEffort(x, F, hard, pick) {
  const f = x.after || {}, U = f.usual || {}, kind = x.kind, what = sesWhat(x);
  const label = (k) => (typeof workoutLabel === "function" ? workoutLabel(k) : k);
  const aKind = kind ? `${sesA(label(kind))} ${label(kind)} ${what}` : `${sesA(what)} ${what}`, kinds = kind ? `${label(kind)} ${what}s` : `${what}s`;
  const L = x.usual?.load, G = f.gload, Gu = U.gload, gr = G && Gu ? G / Gu : null, small = sesSmall(x);
  const earlierHard = (x.before?.earlier || []).find((e) => (e.load || 0) >= (f.limits?.hard ?? Infinity));
  let rel = 1;
  if (L && L.median && kind && L.n >= 5) {
    rel = L.value / L.median;
    const v = num(L.value), m = num(L.median), far = Math.abs(L.value - L.median) >= SES_LOAD_DIFF;
    if (far && (L.rank >= 0.9 || rel >= 1.4)) F.push([14, small ? 2 : 1, pick("ld", [
      L.rank >= 0.9 ? `It was one of your heaviest ${kinds}, with a load of ${v} where ${m} is usual.` : `The load of ${v} was well over the ${m} your ${kinds} usually bring.`,
      `For ${aKind} it was a big one: load ${v} against your usual ${m}.`, `Your ${kinds} usually come to a load of ${m}. This one reached ${v}.`, `It asked more than usual, a load of ${v} instead of ${m}.`])]);
    else if (far && (L.rank <= 0.1 || rel <= 0.6)) F.push([14, small ? 3 : 1, pick("ld", [
      hard ? `Even so it was light for ${aKind}: load ${v}, where ${m} is usual.` : `It was light for ${aKind}, with a load of ${v} against your usual ${m}.`,
      `The load stayed at ${v}, well under the ${m} your ${kinds} usually reach.`, `Your ${kinds} usually come to a load of ${m}. This one stopped at ${v}.`])]);
    else if (far && Math.abs(rel - 1) > 0.15) F.push([14, 3, pick("ld", rel > 1 ? [`The load was a little higher than usual, ${v} against ${m}.`, `At a load of ${v} it asked a bit more than your usual ${m}.`, `It came to a load of ${v}, somewhat over your usual ${m}.`]
      : [`The load was on the small side, ${v} against your usual ${m}.`, `At a load of ${v} it was a little lighter than your usual ${m}.`, `It came to a load of ${v}, somewhat under your usual ${m}.`])]);
    else if (Math.abs(rel - 1) > 0.25) F.push([14, 4, pick("ld", [`It was a small load either way, ${v} where ${m} is usual.`, `The load of ${v} was a small one, as on most of your ${kinds}.`, `At a load of ${v} it hardly counts as training, like most of your ${kinds}.`])]);
    else F.push([14, 4, pick("ld", [`The load of ${v} was normal for ${aKind}.`, `It came to a load of ${v}, much like your other ${kinds}.`, `A load of ${v} is what ${aKind} usually costs you.`, `With a load of ${v} it was a typical ${what} of its kind.`, `The load was ${v}, close to your usual ${m}.`])]);
  }
  if (small) return;
  if (G != null && G >= 10) {
    const more = gr != null && gr / rel >= 1.5 && gr >= 1.2, less = gr != null && gr / rel <= 1 / 1.5 && gr <= 0.8;
    if (more || less) F.push([15, 2, pick("gl", [`Garmin rated it ${more ? "harder" : "easier"} than that, with a training load of ${num(G)} where ${num(Gu)} is usual${more && earlierHard ? `. The ${sesSport(earlierHard.type, earlierHard.category)} before it still showed` : ""}.`,
      `By Garmin's own count it was ${more ? "heavier" : "lighter"}: ${num(G)} against your usual ${num(Gu)}.`])]);
    else F.push([15, 5, Gu ? pick("gl", [`Garmin put its training load at ${num(G)}, where ${num(Gu)} is usual.`, `On Garmin's scale the load was ${num(G)} against ${num(Gu)}.`]) : pick("gl", [`Garmin put its training load at ${num(G)}.`, `On Garmin's scale the load was ${num(G)}.`, `Garmin counted a training load of ${num(G)} for it.`])]);
  }
  if (f.bb != null && U.bb != null && f.bb <= -15 && f.bb <= 1.5 * U.bb) F.push([15.5, 3, pick("bb", [`It drained Body Battery by ${num(-f.bb)}, more than the usual ${num(-U.bb)}.`, `Body Battery dropped ${num(-f.bb)}, where ${num(-U.bb)} is usual.`])]);
  if (f.te != null) {
    const te = num(f.te, 1), lw = AFT_LABEL[f.label], fits = AFT_FITS[kind], tu = U.te, d = tu != null ? f.te - tu : null;
    const rk = AFT_RANK[f.label], lo = fits && Math.min(...fits.map((k) => AFT_RANK[k])), hi = fits && Math.max(...fits.map((k) => AFT_RANK[k]));
    const an = f.an != null && f.an >= 2 ? ` There was real anaerobic work in it too, at ${num(f.an, 1)}.` : "";
    if (lw && fits && rk > hi) F.push([16, 2, pick("te", [`The watch counted it as ${lw} with an aerobic effect of ${te}, harder than ${aKind} needs to be.${an}`, `Its effect went beyond ${aKind}: ${te} aerobic, which the watch calls ${lw}.${an}`])]);
    else if (lw && fits && rk < lo && !an) F.push([16, 2, pick("te", [`The aerobic effect of ${te} counts as ${lw}, less than ${aKind} aims for.${an}`, `By its effect it stayed at ${lw} level, ${te} aerobic, short of what ${aKind} is for.${an}`])]);
    else if (d != null && Math.abs(d) >= 0.4) F.push([16, 3, pick("te", [`The aerobic effect was ${te}, ${d > 0 ? "above" : "under"} the ${num(tu, 1)} your ${kinds} usually bring.${an}`, `It trained your endurance ${d > 0 ? "more" : "less"} than usual, with an aerobic effect of ${te} against ${num(tu, 1)}.${an}`, `Your ${kinds} usually have an aerobic effect of ${num(tu, 1)}. This one had ${te}.${an}`])]);
    else F.push([16, an ? 3 : 5, an ? `The watch saw real anaerobic work in it, at ${num(f.an, 1)}, next to an aerobic effect of ${te}.` : pick("te", [`The aerobic effect was ${te}${lw ? `, ${lw} on the watch` : ""}.`, `It had an aerobic effect of ${te}${lw ? `, counted as ${lw}` : ""}.`])]);
  }
  if (f.vo2 && f.vo2_prev && Math.abs(f.vo2 - f.vo2_prev) >= 0.5) {
    const p = num(f.vo2_prev, f.vo2_prev % 1 ? 1 : 0), v = num(f.vo2, f.vo2 % 1 ? 1 : 0), rose = f.vo2 > f.vo2_prev;
    F.push([17, 3, pick("vo", [`The watch moved its VO2 max estimate ${rose ? "up" : "down"} from ${p} to ${v}.`, `VO2 max on the watch went from ${p} to ${v}.`, `Your VO2 max estimate ${rose ? "rose" : "slipped"} to ${v} from ${p}.`])]);
  }
}

// A workout run from a plan on the watch (The session, orders 12,5–12,6, after the type): the work steps against their
// target range, then the recoveries against theirs. `x.plan` from /api/activities/<id>/session.
function sesPlan(x, F) {
  const P = x.plan;
  if (!P || !P.work?.length) return;
  const run = x.fam === "run", W = P.work, R = P.rec || [], n = W.length, by = P.by;
  const one = (v) => (by === "hr" ? num(v) : by === "power" ? num(v) : by === "speed" ? (run ? sesPace(v).replace(" /km", "") : num(v * 3.6, 1)) : num(v));
  const unit = by === "hr" ? " bpm" : by === "power" ? " W" : by === "speed" ? (run ? " /km" : " km/h") : run ? " spm" : " rpm";
  const range = (lo, hi) => (by === "speed" && run ? `${one(hi)}–${one(lo)}` : `${one(lo)}–${one(hi)}`) + unit;
  const span = (vals) => { const lo = Math.min(...vals), hi = Math.max(...vals); return one(lo) === one(hi) ? `${one(lo)}${unit}` : by === "speed" && run ? `${one(hi)}–${one(lo)}${unit}` : `${one(lo)}–${one(hi)}${unit}`; };
  const what = by === "hr" ? "heart rate" : by === "power" ? "power" : by === "speed" ? (run ? "pace" : "speed") : "cadence";
  const low = by === "speed" && run ? "slower" : "lower", high = by === "speed" && run ? "faster" : "higher";
  const hit = (b) => b.in >= 0.6, short = (b) => !hit(b) && b.under >= b.over, over = (b) => !hit(b) && b.over > b.under;
  const T = (bs, w) => sesTok(bs.map((b) => b.span), w);
  // Intervals already counted the bouts (from the plan's steps): here only the targets
  const head = `${x.kind === "intervals" && n >= 2 ? `The plan set ${T(W, "them")}` : `From a plan: ${T(W, `${sesWord(n)} work step${n > 1 ? "s" : ""}`)}`} at ${range(W[0].lo, W[0].hi)}${R.length ? `, recoveries at ${range(R[0].lo, R[0].hi)}` : ""}`;
  const inAll = sumSum(W.map((b) => b.in * b.secs)) / sumSum(W.map((b) => b.secs));
  const firstHit = W.findIndex(hit), late = firstHit >= 1 && W.slice(firstHit).every(hit);
  const S = W.filter(short), O = W.filter(over);
  let verdict;
  if (W.every(hit)) verdict = `you held it: ${sesPct(inAll)} of the work time inside the target`;
  else if (!W.some(hit) && S.length === n) verdict = `${what} stayed under the target in every step, at ${span(W.map((b) => b.avg))}`;
  else if (!W.some(hit) && O.length === n) verdict = `${what} went over the target in every step, at ${span(W.map((b) => b.avg))}`;
  else if (late && W.slice(0, firstHit).every(short)) verdict = `${what} reached the target only ${T(W.slice(firstHit), `from step ${num(firstHit + 1)}`)} on, while ${T(W.slice(0, firstHit), firstHit === 1 ? "the first" : `the first ${sesWord(firstHit)}`)} averaged ${span(W.slice(0, firstHit).map((b) => b.avg))}`;
  else {
    const bits = [`${sesWord(W.filter(hit).length)} of ${sesWord(n)} on target`];
    if (S.length) bits.push(`${T(S, S.length === 1 ? `step ${num(W.indexOf(S[0]) + 1)}` : `${sesWord(S.length)}`)} ${low} (${span(S.map((b) => b.avg))})`);
    if (O.length) bits.push(`${T(O, O.length === 1 ? `step ${num(W.indexOf(O[0]) + 1)}` : `${sesWord(O.length)}`)} ${high} (${span(O.map((b) => b.avg))})`);
    verdict = sumList(bits);
  }
  F.push([12.5, 0, `${head}: ${verdict}.`]);
  // the recoveries: did they bring it down to the plan's rest
  if (R.length >= 2) {
    const hiR = R[0].hi, never = R.filter((r) => r.reach_s == null), slow = R.filter((r) => r.reach_s != null && r.reach_s > r.secs / 2);
    const above = R.filter((r) => r.over >= 0.4);
    if (by === "hr" && never.length >= R.length / 2) F.push([12.6, 1, `${T(never, never.length === R.length ? "The recoveries never brought it" : `${sumCap(sesWord(never.length))} of the recoveries never brought it`)} under the ${num(hiR)} ceiling: it stayed at ${span(never.map((r) => r.low))} at best, so the next steps started above the plan's rest.`]);
    else if (by === "hr" && above.length >= R.length / 2) F.push([12.6, 1, `${T(above, "The recoveries")} brought heart rate under ${num(hiR)} only ${slow.length >= above.length / 2 ? "late" : "for a while"}: it averaged ${span(above.map((r) => r.avg))}, above the plan's rest.`]);
    else if (by !== "hr" && above.length >= R.length / 2) F.push([12.6, 1, `${T(above, "The recoveries")} were harder than planned: ${span(above.map((r) => r.avg))} against ${range(R[0].lo, hiR)}.`]);
    else if (R.every((r) => r.in + r.under >= 0.8)) F.push([12.6, 3, `${T(R, "The recoveries")} stayed as easy as planned.`]);
  }
}

// ---- HRV and resting heart rate (Wellbeing › Stress & recovery) ---------------------------
// The text under the HRV chart: where HRV stands, what was behind its dips in the period and what
// to take from it. A night is low when its HRV is under Garmin's balanced range. The person's
// patterns are learnt from up to two years of nights up to the period's end (f.nights:
// recovery.hrv_facts); one is told only when it holds, first those that explain this period.
// docs/MANUAL.md › Chart summaries › HRV.
const HRV_MIN_NIGHTS = 14, HRV_LEARN_MIN = 60, HRV_GROUP_MIN = 10, HRV_GAP = 0.1, HRV_CHANCE = 0.05;
const HRV_FLIGHT_KM = 500, HRV_LONG_FLIGHT_KM = 3000, HRV_TRIP_DAYS = 30, HRV_LONG_DAYS = 366, HRV_LATE_S = 4 * 3600;
const HRV_IN_RANGE = 0.84; // nights not under a range of one standard deviation each way, until the person's own share is known
const HRV_COL_SOFT = 310; // characters of a column that the less important sentences may fill

// How much a reading swings in a person: a robust standard deviation (as usual.spread)
function sumSpread(v) {
  if (v.length < HRV_MIN_NIGHTS) return null;
  const mid = sumMedian(v);
  return 1.4826 * sumMedian(v.map((x) => Math.abs(x - mid)));
}

// The chance that a split at least this uneven comes up with no pattern behind it (Fisher's
// exact test, one side): k low nights of n against l of m.
function hrvChance(k, n, l, m) {
  const lf = [0]; for (let i = 1; i <= n + m; i++) lf.push(lf[i - 1] + Math.log(i));
  const c = (a, b) => lf[a] - lf[b] - lf[a - b], all = k + l;
  let p = 0;
  for (let i = k; i <= Math.min(n, all); i++) if (all - i <= m) p += Math.exp(c(n, i) + c(m, all - i) - c(n + m, all));
  return p;
}

// Each column: the sentences of priority 0–1 always, the others (2 before 3 before 4) while the
// column has room; told in their order. One column alone stays plain text.
function hrvCompose(F, cols) {
  const out = cols.map(([title, upTo], k) => {
    const own = F.filter((f) => f[0] < upTo && (!k || f[0] >= cols[k - 1][1])).sort((a, b) => a[1] - b[1]), chosen = [];
    let len = 0;
    for (const f of own) {
      const size = sumPlain(f[2]).length + 1;
      if (f[1] >= 2 && len + size > HRV_COL_SOFT) continue;
      chosen.push(f); len += size;
    }
    return { title, text: chosen.sort((a, b) => a[0] - b[0]).map((f) => f[2]).join(" ") };
  }).filter((x) => x.text);
  return out.length > 1 ? out : out[0]?.text || "";
}

function hrvSummary(f, from, to) {
  const H = (f?.nights || []).filter((n) => n.hrv != null && n.from != null && n.day <= to);
  const P = H.filter((n) => n.day >= from);
  if (P.length < HRV_MIN_NIGHTS) return "";
  const F = [], pick = (k, o) => sumPick(`${from}${to}hrv${k}`, o);
  const withR = H.filter((n) => n.rhr != null && n.rhr_usual != null), rs = sumSpread(withR.map((n) => n.rhr - n.rhr_usual));
  // resting heart rate against the person's own swing, whole bpm: raised from one standard
  // deviation on, clearly raised from two (as usual.rhr_limits)
  const rhrUp = rs == null ? Infinity : Math.max(2, Math.ceil(rs)), rhrClear = rs == null ? Infinity : Math.max(rhrUp + 1, Math.ceil(2 * rs));
  const low = (n) => n.hrv < n.from, up = (n) => n.rhr != null && n.rhr_usual != null && n.rhr >= n.rhr_usual + rhrUp;
  const lows = (g) => g.filter(low).length, share = (g) => lows(g) / g.length;
  const mean = (g, k = "hrv") => g.reduce((s, n) => s + n[k], 0) / g.length;
  const by = Object.fromEntries(H.map((n) => [n.day, n]));
  const shift = (d, k) => new Date(sumMs(d) + k * 86400000).toISOString().slice(0, 10);
  const years = from.slice(0, 4) !== to.slice(0, 4) && sumDays(from, to) > 120;
  const lab = (d) => `${sesDay(d)}${years ? " " + d.slice(0, 4) : ""}`;
  const span = (a, b) => (a === b ? lab(a) : a.slice(0, 7) === b.slice(0, 7) ? `${Number(a.slice(8, 10))}–${lab(b)}` : `${lab(a)} – ${lab(b)}`);
  const tok = (a, b, words = span(a, b)) => sumTok("r", `${a}~${b}`, words);
  const pct = (x) => `${num(Math.round(x * 100))} %`, ms = (v) => `${num(v)} ms`, ms1 = (v) => `${num(v, 1)} ms`;
  const days = (n) => (n === 1 ? "a day" : `${sesWord(n)} days`);
  const learn = H.length >= HRV_LEARN_MIN, last = H.at(-1), today = new Date().toISOString().slice(0, 10);
  const lately = sumDays(to, today) <= 7 && sumDays(last.day, to) <= 7;
  const isHard = (l) => l === "hard" || l === "heavy", hardDay = (n) => isHard(n.level1), easyDay = (n) => n.level1 === "easy"; // for this person (usual.load_level)
  const shortN = (n) => n.short;
  const flights = f.flights || {}, flew = (d) => (flights[d] || 0) >= HRV_FLIGHT_KM;

  // ---- the person's patterns: a pattern holds when it is clear enough and not likely a chance
  // (`tries`: how many ways it was looked for)
  const test = (yes, no, { min = HRV_GROUP_MIN, gap = HRV_GAP, tries = 1 } = {}) => {
    if (!learn || yes.length < min || no.length < min) return null;
    const a = share(yes), b = share(no);
    return { a, b, n: yes.length, k: lows(yes), holds: a - b >= gap && hrvChance(lows(yes), yes.length, lows(no), no.length) * tries <= HRV_CHANCE };
  };
  const slept = H.filter((n) => n.sleep != null);
  const ended = H.filter((n) => n.hard?.before_s != null), late = (n) => n.hard.before_s < HRV_LATE_S;
  const T = {
    rhr: test(withR.filter(up), withR.filter((n) => !up(n))),
    train: test(H.filter(hardDay), H.filter(easyDay)),
    sleep: test(slept.filter(shortN), slept.filter((n) => !shortN(n))),
    late: test(ended.filter(late), ended.filter((n) => !late(n))),
    flight: test(H.filter((n) => flew(n.day)), H.filter((n) => !flew(n.day)), { min: 6, gap: 0.2 }),
  };

  // ---- the stretches of low nights (one night in range between allowed)
  const stretches = (N) => {
    const out = [];
    for (const n of N.filter(low)) { const g = out.at(-1); if (g && sumDays(g.at(-1).day, n.day) <= 2) g.push(n); else out.push([n]); }
    return out;
  };
  // read from their real start, also when the period begins in the middle of one
  const G = stretches(H).filter((g) => g.at(-1).day >= from), D = G.filter((g) => g.length >= 2), singles = G.filter((g) => g.length === 1);
  const illness = (g) => (f.health || []).findLast((h) => h.type === "illness" && h.day <= shift(g.at(-1).day, 2) && shift(h.end || h.day, 7) >= g[0].day);
  const shot = (g) => (f.health || []).findLast((h) => h.type !== "illness" && h.day >= shift(g[0].day, -2) && h.day < g[0].day);
  const far = Object.keys(flights).filter((d) => flights[d] >= HRV_LONG_FLIGHT_KM).sort();
  const trip = (g) => { // [flight before, flight after or null]: between two long flights, or one at most 2 days before it or inside it
    const s = g[0].day, a = far.findLast((d) => d <= s), b = a && far.find((d) => d > shift(a, 2) && d >= s);
    if (b && sumDays(a, b) <= HRV_TRIP_DAYS) return [a, b];
    const near = far.find((d) => d >= shift(s, -2) && d <= g.at(-1).day);
    return near ? [near, null] : null;
  };
  // how often resting heart rate rises clearly after a hard day of this person
  const afterHard = withR.filter(hardDay), jumped = afterHard.filter((n) => n.rhr >= n.rhr_usual + rhrClear).length;
  const knowHard = afterHard.length >= 2 * HRV_GROUP_MIN, oftenUp = knowHard && jumped > 0.1 * afterHard.length;
  // the cause of a stretch, the strongest first; resting heart rate up on half of its nights or on
  // two of them is a sign of its own. After a hard day a small rise is also what training
  // does, so it leaves both open ("mixed"); a clear one outweighs the hard day, unless this
  // person's rises that much after hard days often enough
  const read = (g) => {
    const n = g[0], risen = g.filter(up), strained = risen.length >= 2 || risen.length >= g.length / 2;
    const c = { g, n, strained, rise: risen.length ? Math.round(Math.max(...risen.map((m) => m.rhr - m.rhr_usual))) : 0,
      tok: tok(n.day, g.at(-1).day), span: sumDays(n.day, g.at(-1).day) + 1 };
    c.ill = illness(g); c.shot = shot(g); c.trip = trip(g); c.hard = hardDay(n); c.two = c.hard && isHard(n.level2); c.short = shortN(n);
    c.heavy = n.level1 === "heavy" || (c.two && n.level2 === "heavy");
    c.why = c.ill ? "ill" : c.shot ? "shot" : c.trip ? "trip" : strained ? (c.hard && (c.rise < rhrClear || oftenUp) ? "mixed" : "rhr") : c.hard ? (c.span >= 4 ? "long" : "hard") : c.short ? "short" : "none";
    return c;
  };
  const rareUp = learn && knowHard && jumped <= HRV_CHANCE * afterHard.length ? `${num(jumped)} of ${num(afterHard.length)} mornings` : "";
  // two stretches told in one text do not use the same phrasing
  const usedWords = {}, vary = (kind, o) => {
    let i = o.indexOf(pick(kind, o));
    while (usedWords[kind]?.has(i) && usedWords[kind].size < o.length) i = (i + 1) % o.length;
    (usedWords[kind] ||= new Set()).add(i);
    return o[i];
  };
  const loadsOf = (n) => (isHard(n.level2) ? `two hard days in a row (load ${num(n.load2)} and ${num(n.load1)})` : `a hard day (load ${num(n.load1)})`);
  const backOn = (g) => H.find((n) => n.day > g.at(-1).day);

  // ---- now: where HRV stands, against the range and the time before
  const week = H.filter((n) => sumDays(n.day, last.day) < 7), w = mean(week), inR = P.length - lows(P), rate = inR / P.length;
  const range = `${num(last.from)}–${ms(last.to)}`;
  if (lately) {
    const L = low(last), W = w < last.from;
    F.push([10, 0, L && W ? pick("n1", [`Your HRV is down: ${ms(last.hrv)} last night and ${ms1(w)} over seven nights, where your range is ${range}.`,
      `HRV is still under your range of ${range}. Last night was ${ms(last.hrv)} and the last seven nights averaged ${ms1(w)}.`,
      `You are not recovered yet by HRV: ${ms(last.hrv)} last night, with ${num(last.from)} as the bottom of your range and a weekly average of ${num(w, 1)}.`])
      : L ? pick("n2", [`Last night was low, ${ms(last.hrv)}, but the week as a whole is fine: it averages ${ms1(w)} in a range of ${range}.`,
        `One low night for now: ${ms(last.hrv)}. The seven-night average of ${ms1(w)} is still inside your range of ${range}.`,
        `HRV slipped to ${ms(last.hrv)} last night. The week behind it averages ${ms1(w)}, which is in your range of ${range}.`,
        `A dip last night, ${ms(last.hrv)}, after a week that averages ${ms1(w)}. Your range is ${range}.`,
        `The week still looks good at ${ms1(w)}, only last night fell short with ${ms(last.hrv)}. Your range is ${range}.`])
        : W ? pick("n3", [`You are nearly back, but not settled: ${ms(last.hrv)} last night is inside your range of ${range}, while the last seven nights still average ${num(w, 1)}.`,
          `HRV is on its way back. Last night's ${ms(last.hrv)} made it into your range of ${range}, the weekly average of ${num(w, 1)} has not yet.`,
          `Last night was in range again with ${ms(last.hrv)}. Give it a few more: the last seven average ${num(w, 1)}, under the ${num(last.from)} where your range starts.`])
          : last.hrv > last.to ? pick("n4", [`Last night's ${ms(last.hrv)} was above your range of ${range}. That is often a well rested body, and now and then the start of an illness.`,
            `HRV is unusually high: ${ms(last.hrv)} with a range of ${range}. Mostly a good sign, unless you feel off.`])
            : pick("n5", [`HRV is where it should be: ${ms(last.hrv)} last night and ${ms1(w)} over the week, in a range of ${range}.`,
              `You look recovered. Last night was ${ms(last.hrv)} and the week averages ${num(w, 1)}, both inside your range of ${range}.`,
              `Nothing to worry about now: the last seven nights average ${ms1(w)}, inside your range of ${range}, and last night was ${num(last.hrv)}.`,
              `HRV is steady. The week averages ${ms1(w)} and last night brought ${num(last.hrv)}, with ${range} as your range.`,
              `Your body is keeping up: ${ms(last.hrv)} last night, ${num(w, 1)} on average this week and a range of ${range}.`,
              `All normal at the moment. HRV was ${ms(last.hrv)} last night and averaged ${num(w, 1)} over seven nights, with ${range} as your range.`])]);
  }
  const hs = sumSpread(H.map((n) => n.hrv));
  const usual = learn ? 1 - share(H) : null, ref = usual ?? HRV_IN_RANGE;
  const count = `${num(inR)} of ${num(P.length)} nights`;
  if (lately) F.push([11, 1, pick("c1", [`In this period ${count} were in range`, `Over the whole period ${count} stayed in range`, `${num(inR)} of the ${num(P.length)} nights in view were in range`, `You were in range on ${count}`, `HRV kept to its range on ${count}`, `Of the ${num(P.length)} nights here ${num(inR)} were in range`]) + (usual != null && Math.abs(rate - usual) >= 0.1 ? `, ${rate < usual ? "fewer" : "more"} than your usual ${pct(usual)}.` : usual != null ? pick("c1u", [", about your usual share.", ", much as usual.", ", which is normal for you."]) : ".")]);
  else {
    F.push([11, 0, inR === P.length ? pick("c2", [`HRV stayed in your range every night: nothing pulled it down.`, `Not one low night in this period, ${num(P.length)} in a row.`])
      : rate >= Math.min(0.95, ref + 0.1) ? pick("c3", [`A good stretch: HRV was in your range on ${count}.`, `Your body coped well: ${count} were in your range.`, `HRV held up, with ${count} in your range.`])
        : rate > ref - 0.1 ? pick("c4", [`An ordinary stretch: ${count} were in your range.`, `HRV was in your range on ${count}, with a few dips on the way.`, `Mostly steady, with ${count} in your range.`])
          : pick("c5", [`A demanding stretch: only ${count} were in your range.`, `HRV struggled here, with only ${count} in your range.`, `Recovery was hard to come by: ${count} were in your range.`])]);
    if (usual != null && Math.abs(rate - usual) >= 0.1) F.push([11.5, 2, `Your usual share is ${pct(usual)}.`]);
  }
  // the same number of days before it: HRV, and what changed in training and sleep
  const len = sumDays(from, to) + 1, Q = H.filter((n) => n.day < from && n.day >= shift(from, -len));
  const before = len <= HRV_LONG_DAYS && Q.length >= Math.max(HRV_MIN_NIGHTS, 0.6 * P.length) ? Q : null;
  if (before) {
    const a = mean(P), b = mean(before), d = a - b, still = Math.abs(d) < 0.2 * (hs || 0), words = `the ${num(len)} days before`;
    F.push([12, still ? 4 : 2, still ? pick("t0", [`The average, ${ms1(a)}, is the same as in ${words}.`, `Nothing moved against ${words}: the average is still ${ms1(a)}.`, `On average HRV stayed put at ${ms1(a)}, as in ${words}.`, `At ${ms1(a)} the average matches ${words}.`, `Compared with ${words} the average has hardly changed, ${ms1(a)} now.`])
      : pick("t1", [`Against ${words} the average is ${d < 0 ? "lower" : "higher"}, ${ms1(a)} after ${num(b, 1)}.`, `Your average ${d < 0 ? "dropped" : "rose"} to ${ms1(a)}, from ${num(b, 1)} in ${words}.`, `The average went from ${num(b, 1)} to ${ms1(a)} against ${words}.`, `HRV averaged ${ms1(a)}, ${d < 0 ? "down" : "up"} from ${num(b, 1)} in ${words}.`])]);
    const la = mean(P, "load1") * 7, lb = mean(before, "load1") * 7, r = la / Math.max(1, lb);
    const med = (g) => { const v = g.filter((n) => n.sleep).map((n) => n.sleep); return v.length >= HRV_GROUP_MIN ? sumMedian(v) : null; };
    const sa = med(P), sb = med(before), ds = sa && sb ? sa - sb : null;
    const tr = `${r >= 1.1 ? "Training went up" : r <= 0.9 ? "Training went down" : "Training stayed level"}, ${num(la)} of load a week against ${num(lb)}`;
    F.push([29, 3, `${tr}${ds == null ? "" : Math.abs(ds) < 1200 ? `, and sleep did not change (${sumHm(sa)})` : `, and you slept ${sumHm(Math.abs(ds))} ${ds < 0 ? "less" : "more"} a night`}.`]);
  }
  const months = {};
  for (const n of H) (months[n.day.slice(0, 7)] ||= []).push(n);
  if (lately && len <= 120) { // the best of the last months, only as a mark to compare with
    const best = Object.entries(months).filter(([m, g]) => g.length >= 15 && m < last.day.slice(0, 7) && sumDays(`${m}-01`, last.day) <= 210).reduce((x, c) => (!x || mean(c[1]) > mean(x[1]) ? c : x), null);
    if (best && mean(best[1]) >= w + 0.5 * (hs || Infinity)) {
      const m = SUM_MONTHS[Number(best[0].slice(5, 7)) - 1], v = ms1(mean(best[1]));
      F.push([13, 5, pick("bm", [`Your best month lately was ${m}, with ${v}.`, `For comparison, ${m} averaged ${v}, your best month lately.`, `You have been higher: ${m} averaged ${v}.`])]);
    }
  }

  // ---- what was behind it: the longest stretch and the latest one, each with its cause
  const toldIll = new Set();
  const tell = (g, at, prio) => {
    const c = read(g), { n } = c, R = c.strained ? `resting heart rate was up to ${num(c.rise)} bpm over your usual` : "";
    if (c.ill) {
      const h = c.ill, end = h.end || h.day, name = `“${h.title}”`, since = h.end ? "it ended" : "it began"; // no end date: counted from its first day
      if (toldIll.has(h)) return;
      toldIll.add(h);
      F.push([at, prio, vary("i", [`Most of ${c.tok} was the illness you logged, ${name}.`, `${c.tok} was not about training: you were ill (${name}).`, `${name} explains most of the dip of ${c.tok}.`])]);
      const sign = H.find((m) => m.day >= shift(h.day, -3) && m.day < h.day && low(m));
      const ahead = sign && sumDays(sign.day, h.day);
      if (sign) F.push([at + 0.1, prio + 1, vary("s", [`Your body showed it early: HRV dropped to ${ms(sign.hrv)} ${days(ahead)} before you logged it.`, `The first sign came ${days(ahead)} before you logged it, with HRV at ${ms(sign.hrv)}.`, `HRV gave it away first: ${ms(sign.hrv)}, ${days(ahead)} before your entry.`])]);
      const back = backOn(g), tail = sumDays(end, g.at(-1).day); // days of it after the illness
      if (tail >= 2) {
        const trained = Array.from({ length: tail }, (_, i) => by[shift(end, i + 2)]).filter((m) => m && !easyDay(m)).length;
        const slow = tail >= 3 && trained >= tail / 2 ? `, and you trained on ${trained === tail ? "every one" : sesWord(trained)} of the ${sesWord(tail)} days in between. That may have slowed it` : "";
        F.push([at + 0.2, prio, back ? vary("b", [`HRV was back in range on ${tok(back.day, back.day)}, ${days(sumDays(end, back.day))} after ${since}${slow}.`, `It took ${days(sumDays(end, back.day))} after ${since} for HRV to return, on ${tok(back.day, back.day)}${slow}.`])
          : `HRV is still under your range ${days(tail)} after ${since}${slow}.`]);
        const worst = g.filter(up).at(-1), calm = worst && H.find((m) => m.day > worst.day && m.rhr != null && !up(m));
        if (calm && back && sumDays(calm.day, back.day) >= 3) F.push([at + 0.3, 2, `Resting heart rate settled sooner, by ${sesDay(calm.day)}.`]);
        const past = (f.health || []).filter((x) => x.type === "illness" && (x.end || x.day) < h.day && by[shift(x.end || x.day, 1)]).map((x) => { // how long it took after the earlier ones
          const ok = H.find((m) => m.day > (x.end || x.day) && !low(m) && by[shift(m.day, 1)] && !low(by[shift(m.day, 1)]));
          return ok ? sumDays(x.end || x.day, ok.day) : null;
        }).filter((v) => v != null);
        if (back && past.length >= 2) F.push([at + 0.4, 2, `After your ${sesWord(past.length)} earlier illnesses it took ${days(Math.round(sumMedian(past)))} on average.`]);
      }
      return;
    }
    const extra = [c.two || c.hard ? loadsOf(n) : "", c.short ? `a short night (${sumHm(n.sleep)})` : ""].filter(Boolean);
    let t;
    if (c.shot) t = vary("v", [`${c.tok} came right after the ${c.shot.type} “${c.shot.title}”, which is the likely reason.`, `The ${c.shot.type} “${c.shot.title}” probably explains ${c.tok}.`]);
    else if (c.trip) {
      const [a, b] = c.trip, leg = b ? `between your flights of ${sesDay(a)} and ${sesDay(b)}` : `with ${num(flights[a])} km of flying on ${sesDay(a)}`;
      t = vary("f", [`${c.tok} came ${leg}.`, `You were travelling: ${c.tok} came ${leg}.`]) + (c.strained ? ` Since ${R}, the travel or a bug you picked up fits better than training.` : " Travel is the likely reason: other beds, meals and hours.");
    } else if (c.why === "mixed") {
      t = vary("m", [`${c.tok} followed ${sumList(extra)}, and ${R}. Training can do that by itself, but so can a cold or stress.`,
        `Training fits ${c.tok}, as it followed ${sumList(extra)}. Still, ${R}, so something else may have added to it.`,
        `Before ${c.tok} came ${sumList(extra)}. With ${R} it may be the training, or the start of something else. The data cannot tell them apart.`,
        `${c.tok} has two possible reasons. It followed ${sumList(extra)}, which is enough for a dip, but ${R} and that also happens with stress or a cold.`,
        `${sumCap(sumList(extra))} came first, then the dip of ${c.tok}. ${sumCap(R)}, a little more than most hard days leave behind.`]);
    } else if (c.strained) {
      t = c.hard ? vary("r", [`${c.tok} followed ${sumList(extra)}, but ${R} as well. Training alone hardly explains that, so an illness or stress is more likely.`,
        `Training is only part of ${c.tok}. It did follow ${sumList(extra)}, yet ${R}, which looks more like an illness or stress.`,
        `${c.tok} was probably more than tired legs. It came after ${sumList(extra)}, but ${R}, and a cold or stress does that sooner than training.`,
        `Something besides training was going on during ${c.tok}. It followed ${sumList(extra)}, yet ${R}.`])
        : c.short ? vary("rs", [`${c.tok} came with ${extra[0]} and ${R}. Short sleep can be part of it, and so can an illness or stress.`, `Before ${c.tok} you slept little, ${sumHm(n.sleep)}, and ${R}. It may have been the sleep, stress or a cold.`, `A short night (${sumHm(n.sleep)}) opened ${c.tok}, and ${R}. No hard day came before it, so look at sleep and stress first.`])
        : vary("r", [`On ${c.tok} ${R}, with no hard day before it. An illness or stress fits better than training.`, `Training was not behind ${c.tok}: no hard day came before it and ${R}. Think of an illness or stress.`,
          `No hard day came before ${c.tok}, yet ${R}. Your body was busy with something else, perhaps a cold or stress.`]);
    } else if (c.why === "long") {
      const kept = H.filter((m) => m.day > n.day && m.day <= g.at(-1).day && hardDay(m)).length;
      t = kept >= 2 ? vary("l", [`${c.tok} began after ${sumList(extra)} and went on while you kept training: ${sesWord(kept)} more hard days fell inside it.`, `${c.tok} had little chance to end early. After ${sumList(extra)} came ${sesWord(kept)} more hard days.`, `You trained on through ${c.tok}. It began after ${sumList(extra)}, and ${sesWord(kept)} more hard days followed before it was over.`])
        : vary("l", [`${c.tok} began after ${sumList(extra)}, but ${sesWord(c.span)} nights is a long time for that alone. Something else probably added to it.`, `${sumCap(sumList(extra))} may have started the dip of ${c.tok}. It then held for ${sesWord(c.span)} nights with little hard training, so there was likely more to it.`, `${c.tok} outlasted the training before it. It followed ${sumList(extra)}, yet took ${sesWord(c.span)} nights to pass.`]);
    } else if (c.hard && T.train && !T.train.holds) t = vary("h", [`${c.tok} followed ${sumList(extra)}, though hard days rarely show in your HRV.`, `Before ${c.tok} came ${sumList(extra)}. That is a possible reason, but not a usual one for you.`]);
    else if (c.hard) t = c.heavy ? vary("h", [`${c.tok} was most likely the training: it followed ${sumList(extra)}, and resting heart rate stayed normal.`, `After ${sumList(extra)} HRV went down on ${c.tok}. Resting heart rate stayed calm, so it reads as ordinary fatigue.`, `The likely reason for ${c.tok} is ${sumList(extra)}. Nothing else stood out, and resting heart rate was normal.`, `${sumCap(sumList(extra))} probably led to the dip of ${c.tok}. Resting heart rate did not join in, a sign of plain tiredness.`])
      : vary("h", [`${c.tok} fits the training before it, ${sumList(extra)}. Resting heart rate stayed normal.`, `${c.tok} followed ${sumList(extra)}. That may well be the reason, as resting heart rate stayed calm.`, `Before ${c.tok} came ${sumList(extra)}. It would explain a dip this short, and nothing else stood out.`, `Ordinary fatigue would fit ${c.tok}, which followed ${sumList(extra)} with a normal resting heart rate.`]);
    else if (c.short) t = vary("z", [`${c.tok} came with ${extra[0]} and no hard training, so sleep is the likely reason.`, `The likely reason for ${c.tok} is sleep: ${sumHm(n.sleep)} that night.`]);
    else t = vary("x", [`${c.tok} has no clear cause in your data: no hard day, no short night and a normal resting heart rate.`, `Nothing in your data explains ${c.tok}. Stress, alcohol or a late meal would not show here.`]);
    F.push([at, prio, t]);
    if (c.why === "rhr" && c.hard && rareUp) F.push([at + 0.05, 2, vary("ru", [`After hard days yours has risen ${num(rhrClear)} bpm or more on only ${rareUp}.`, `A hard day alone rarely does that to you: ${num(rhrClear)} bpm or more on ${rareUp}.`])]);
    const back = backOn(g);
    if (c.why === "hard" && back && sumDays(g.at(-1).day, back.day) === 1 && easyDay(back)) F.push([at + 0.1, 2, pick("off", ["After an easy day it was back in range.", "One easy day later HRV was normal again.", "It was over after one easy day."])]);
    else if (c.span >= 4) {
      const all = stretches(H.filter((m) => m.day < n.day)), as = all.filter((x) => sumDays(x[0].day, x.at(-1).day) + 1 >= c.span).length;
      if (all.length >= 15 && as <= all.length / 3) F.push([at + 0.1, 2, as ? `Only ${sesWord(as)} of your ${num(all.length)} earlier dips ran that long.` : `None of your ${num(all.length)} earlier dips ran that long.`]);
    }
  };
  if (D.length) {
    const longest = D.reduce((x, g) => (g.length > x.length ? g : x)), newest = D.at(-1);
    tell(longest, 20, 0);
    if (newest !== longest) tell(newest, newest[0].day > longest[0].day ? 22 : 19, 1);
    const other = D.length - new Set([longest, newest]).size;
    if (other) F.push([24, 3, `${other === 1 ? "One more dip" : `${sumCap(sesWord(other))} more dips`} of two nights or more ${other === 1 ? "was" : "were"} shorter${singles.length ? `, and ${sesWord(singles.length)} single ${singles.length === 1 ? "night was" : "nights were"} low` : ""}.`]);
  } else if (singles.length) {
    const one = singles.map((g) => g[0]), h = one.filter(hardDay).length, z = one.filter((n) => !hardDay(n) && shortN(n)).length, m = one.length;
    F.push([20, 0, m === 1 ? `The one low night, ${tok(one[0].day, one[0].day)}, was gone by the next.` : pick("o1", [`The ${sesWord(m)} low nights came one at a time, and each was gone by the next.`, `No dip lasted: each of the ${sesWord(m)} low nights was followed by a normal one.`])]);
    if (h || z) F.push([21, 1, m === 1 ? (h ? `It followed ${loadsOf(one[0])}.` : `You had slept only ${sumHm(one[0].sleep)}.`) : `${sumCap(sumList([h && `${h === m ? "all" : sesWord(h)} followed a hard day`, z && `${sesWord(z)} came with a short night`].filter(Boolean)))}.`]);
    const worst = one.reduce((x, n) => (n.hrv < x.hrv ? n : x));
    if (m > 1) F.push([22, 3, `The lowest was ${tok(worst.day, worst.day)} with ${ms(worst.hrv)}${hardDay(worst) ? `, after a load of ${num(worst.load1)}` : ""}.`]);
  } else F.push([20, 0, lately ? "There was no low night to explain in this period." : "So there is nothing to explain here."]);
  // the same months a year before, when they were low as well
  const prev = [...new Set(P.map((n) => n.day.slice(0, 7)))].map((m) => months[`${Number(m.slice(0, 4)) - 1}${m.slice(4)}`]).filter(Boolean), then = prev.flat();
  const rest = H.filter((n) => n.day < from && !then.includes(n));
  if (len <= 120 && rate <= ref - 0.1 && then.length >= 20 && rest.length >= 60 && share(then) >= 1.25 * share(rest))
    F.push([28, 2, `${sumList(prev.map((g) => SUM_MONTHS[Number(g[0].day.slice(5, 7)) - 1]))} last year ${prev.length > 1 ? "were" : "was"} low too, so the season may play a part.`]);

  // ---- what to take from it: first what explains this period, the rest of the patterns after it
  if (learn) {
    const C = D.map(read), seen = (w) => C.some((c) => c.why === w), X = T.rhr, A = T.train, sick = seen("ill");
    const other = ["ill", "shot", "trip", "rhr", "mixed"].some(seen), long = C.some((c) => c.span >= 4); // dips that training alone does not explain
    const rises = P.filter(up), hards = P.filter(hardDay), pairOf = (t) => [pct(t.a), pct(t.b)];
    // [explains this period, sentence]: those that do come first, the others take turns by the period
    const K = [];
    if (X?.holds) {
      const [x, y] = pairOf(X), here = rises.length >= 4 && lows(rises) >= rises.length / 2;
      K.push([C.some((c) => c.strained), here ? pick("p1", [`Resting heart rate was up on ${num(rises.length)} of these nights, and HRV was low on ${num(lows(rises))} of them. The two go together in you, so take both at once as a call for an easy day.`,
        `Keep an eye on resting heart rate. It rose ${num(rhrUp)} bpm or more on ${num(rises.length)} nights here and ${num(lows(rises))} of those had low HRV. In the long run ${x} of such nights are low, of the others ${y}.`,
        `HRV and resting heart rate told the same story: of the ${num(rises.length)} nights with a raised heart rate ${num(lows(rises))} were low. When both go off, believe them.`,
        `${sumCap(sesWord(lows(rises)))} of the ${num(rises.length)} nights with a raised resting heart rate were low in HRV too. One sign alone can be chance, both together are worth an easy day.`,
        `Resting heart rate backs HRV up in you. On ${num(lows(rises))} of the ${num(rises.length)} nights it was raised here, HRV was low as well.`,
        `For you the two numbers belong together: ${x} of nights with resting heart rate ${num(rhrUp)} bpm up are low, of the others ${y}. Here it was ${num(lows(rises))} of ${num(rises.length)}.`,
        `The warning to trust is both signs at once. That happened on ${num(lows(rises))} nights here, ${rises.length > lows(rises) ? `and a raised resting heart rate alone on ${sesWord(rises.length - lows(rises))}` : "and resting heart rate never rose without it"}.`])
        : pick("p1", [`Watch resting heart rate along with HRV. When it is ${num(rhrUp)} bpm or more over your usual, ${x} of nights are low, otherwise ${y}.`,
          `Resting heart rate is your best cross-check. With it ${num(rhrUp)} bpm up, ${x} of your nights are low, without it ${y}.`,
          `One low night with a normal resting heart rate is rarely a problem for you. With it ${num(rhrUp)} bpm up the odds change: ${x} of nights are low against ${y}.`,
          `If you check one more number in the morning, make it resting heart rate: ${num(rhrUp)} bpm up means low HRV on ${x} of nights, and ${y} when it is not.`])]);
    }
    if (A?.holds) {
      const [x, y] = pairOf(A), two = H.filter((n) => isHard(n.level2) && easyDay(n)), back = two.length >= HRV_GROUP_MIN && share(two) <= A.b + 0.02, tail = !back || other ? "" : long ? pick("p3c", [" One easy day is usually enough for that, so look for more behind a dip that lasts longer.", " It is usually gone after an easy day. A longer dip has more behind it.", " Normally an easy day settles it, unlike the longer dip here."]) : pick("p3b", [" One easy day is usually enough.", " A single day off usually resets it.", " After one easy day it is mostly gone.", " It seldom outlasts an easy day."]);
      const per = hards.length >= 6 && Math.abs(share(hards) - A.a) >= 0.1 && !(other && share(hards) > A.a) ? ` Here it was ${num(lows(hards))} of ${num(hards.length)}, so you took the training ${share(hards) < A.a ? "better" : "worse"} than usual.` : "";
      K.push([(seen("hard") || seen("long")) && !sick, pick("p3", [`A hard day costs you a little: the night after it is low ${x} of the time, after an easy day ${y}.`, `Expect some of this after hard days. They leave ${x} of nights low against ${y} after easy days.`,
        `Training shows, but not strongly: ${x} low nights after a hard day, ${y} after an easy one.`, `Most hard days leave no mark on your HRV. They do raise the odds of a low night, from ${y} after an easy day to ${x}.`,
        `You absorb most hard days. ${sumCap(x)} of them are followed by a low night, against ${y} of easy days.`, `After an easy day ${y} of your nights are low, after a hard one ${x}. Training counts, but it is not the whole story.`]) + (per || tail)]);
    } else if (A) K.push([seen("hard") || seen("long"), `Hard days hardly show in your HRV (${pct(A.a)} low nights after them, ${pct(A.b)} after easy ones), so look elsewhere first when it drops.`]);
    if (T.sleep?.holds) K.push([seen("short"), pick("p4", [`Short nights cost you: ${pct(T.sleep.a)} of them are low, of the others ${pct(T.sleep.b)}.`, `Sleep matters for yours. After a short night HRV is low ${pct(T.sleep.a)} of the time, otherwise ${pct(T.sleep.b)}.`, `Protect your sleep when you can. Short nights are low ${pct(T.sleep.a)} of the time, the others ${pct(T.sleep.b)}.`])]);
    if (T.flight?.holds) K.push([seen("trip"), pick("p6", [`The night before a flight is often low for you, ${num(T.flight.k)} of ${num(T.flight.n)} so far. An early start and a short sleep would do that.`, `Flights start costing you the night before: ${num(T.flight.k)} of ${num(T.flight.n)} of those were low. Sleep in advance if the start is early.`])]);
    if (T.late?.holds) K.push([C.some((c) => c.hard && c.n.hard?.before_s < HRV_LATE_S), pick("p5", [`Late sessions show: when a hard one ends less than four hours before sleep, ${pct(T.late.a)} of nights are low, else ${pct(T.late.b)}.`, `Finish hard sessions four hours before bed if you can. Later ones leave ${pct(T.late.a)} of nights low, earlier ones ${pct(T.late.b)}.`])]);
    else if (T.late) K.push([false, pick("p5", [`The hour of a hard session makes no clear difference for you: ${pct(T.late.a)} low nights after late ones, ${pct(T.late.b)} after the others.`, `Late training does not seem to hurt your HRV. Hard sessions within four hours of sleep leave ${pct(T.late.a)} of nights low, earlier ones ${pct(T.late.b)}.`])]);
    if (sick) F.push([30, 1, pick("p2", ["After an illness, wait until HRV and resting heart rate are both back to normal before the hard sessions return.", "Next time you are ill, let HRV and resting heart rate settle first, then bring the hard sessions back.", "An illness ends later for the body than for you. Keep it easy until HRV and resting heart rate are both back."])]);
    const first = K.filter(([w]) => w), others = K.filter(([w]) => !w), turn = others.length ? others.indexOf(pick("turn", others)) : 0;
    [...first, ...others.slice(turn), ...others.slice(0, turn)].forEach(([w, t], i) => F.push([31 + i * 0.1, (w && i === 0) ? 1 : 2 + i * 0.1, t]));
  } else F.push([30, 1, "There are too few nights yet to learn what lowers your HRV. That takes about two months."]);
  if (len > HRV_LONG_DAYS) { // over years: the months that come back low
    const ys = {};
    for (const n of P) ((ys[n.day.slice(0, 4)] ||= {})[Number(n.day.slice(5, 7)) - 1] ||= []).push(n);
    const tops = Object.values(ys).map((m) => Object.entries(m).filter(([, g]) => g.length >= 15).sort((x, y) => share(y[1]) - share(x[1])).slice(0, 2).map(([k]) => Number(k))).filter((t) => t.length);
    const again = tops.length >= 2 ? tops[0].filter((k) => tops.slice(1).every((t) => t.includes(k))) : [];
    if (again.length) F.push([27, 1, `HRV is low most often in ${sumList(again.map((k) => SUM_MONTHS[k]))}, ${tops.length === 2 ? "in both years" : "year after year"}. That may be the season: colds, less daylight.`]);
  }
  if (f.first && sumDays(from, f.first) > 30) F.push([9, 0, `Your watch's HRV starts on ${lab(f.first)}, so this covers the time since.`]);
  return hrvCompose(F, [[lately ? "Now" : "This period", 19], ["What was behind it", 30], ["What to take from it", 40]]);
}
