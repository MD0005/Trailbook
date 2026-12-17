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
function sessionSummary(x, a) {
  if (!x || !x.kind && !x.conditions) return "";
  const F = [], key = String(a.id), pick = (k, opts) => sumPick(key + k, opts);
  const kind = x.kind, w = x.why || {}, R = w.rules || {}, run = x.fam === "run", ride = x.fam === "ride";
  const label = (k) => (typeof workoutLabel === "function" ? workoutLabel(k) : k);
  const swim = x.fam === "swim";
  const what = run ? "run" : ride ? "ride" : swim ? "swim" : "session", whats = run ? "runs" : ride ? "rides" : swim ? "swims" : "sessions";
  const aKind = kind ? `${sesA(label(kind))} ${label(kind)} ${what}` : what; // "an Easy run"
  const z3 = w.z3, blkMin = Math.round((w.block_s || 0) / 60), blk = w.block ? [w.block] : null;
  const H = x.halves, per = ride && H?.power ? "power" : run ? "pace" : "speed";
  let hard = false; // the type sentence called it hard: a light load then reads "even so"
  // ---- why this type, and how near the next one was
  if (kind === "easy" && z3 != null) {
    const needShare = R.tempo_share || 0.4, needBlock = R.tempo_block_min || 12;
    const near = z3 >= 0.3 || blkMin >= 9, far = z3 < 0.2 && blkMin < 6, mins = sesTok(blk, `${num(blkMin)} min`);
    if (z3 < 0.005) F.push([10, 0, pick("ty", [`An easy ${what} all the way: heart rate never got up to tempo.`, `Easy from start to finish: not a minute at tempo heart rate.`])]);
    else if (far) F.push([10, 0, pick("ty", [`An easy ${what}: only ${sesPct(z3)} of it at tempo heart rate, nowhere near a Tempo.`, `Easy: just ${sesPct(z3)} at tempo heart rate, far from what a Tempo takes.`])]);
    else if (!near) F.push([10, 0, pick("ty", [`An easy ${what}, though ${sesShare(z3)} of it was at tempo heart rate; the longest stretch there lasted ${mins}.`, `Mostly easy: ${sesShare(z3)} at tempo heart rate, never for longer than ${mins} at a time.`])]);
    else if (z3 >= needShare && blkMin < needBlock) F.push([10, 0, `Easy, but only just: ${sesShare(z3)} at tempo heart rate is enough for a Tempo, yet the longest stretch there, ${mins}, was ${num(needBlock - blkMin)} min short of the ${num(needBlock)} it takes.`]);
    else if (blkMin >= needBlock && z3 < needShare) F.push([10, 0, `Easy, but only just: you held tempo heart rate for ${mins} in one go, yet over the whole ${what} it came to ${sesPct(z3)}, short of the ${sesPct(needShare)} a Tempo takes.`]);
    else if (z3 >= 0.3 && blkMin >= 9) F.push([10, 0, pick("ty", [`Easy, but close to a Tempo: ${sesShare(z3)} at tempo heart rate, the longest stretch ${mins}. A little more of both and it would have counted as one.`, `Nearly a Tempo: ${sesShare(z3)} of it at tempo heart rate, with one stretch of ${mins}; a Tempo takes ${sesPct(needShare)} and ${num(needBlock)} min.`])]);
    else if (blkMin >= 9) F.push([10, 0, `Easy, though one stretch at tempo heart rate lasted ${mins}, close to the ${num(needBlock)} a Tempo takes; over the whole ${what} it was only ${sesPct(z3)}.`]);
    else F.push([10, 0, `Easy, though ${sesShare(z3)} of it was at tempo heart rate, close to the ${sesPct(needShare)} a Tempo takes; but never for longer than ${mins} at a time.`]);
    if (w.long_at_s && w.time_s >= 0.8 * w.long_at_s) F.push([11, 2, `At ${sumHm(w.time_s)} it was ${sumHm(w.long_at_s - w.time_s)} short of counting as a Long.`]);
  } else if (kind === "long" && w.time_s) {
    const r = w.usual_time_s ? w.time_s / w.usual_time_s : null;
    hard = z3 >= 0.3;
    F.push([10, 0, `A long ${what}, ${sesAbout(w.time_s)}${r ? `: ${sesTimes(r)} your usual` : ""}.`
      + (hard ? ` But not an easy one, with ${sesShare(z3)} of it at tempo heart rate.` : z3 != null && z3 < 0.1 ? ` ${pick("lg", ["Easy all the way.", "Easy heart rate throughout."])}` : "")]);
  } else if (kind === "tempo" && z3 != null) {
    const z4 = w.z4 || 0, need = R.race_share || 0.6, needShare = R.tempo_share || 0.4, needBlock = R.tempo_block_min || 12;
    const justShare = z3 < needShare + 0.06, justBlock = blkMin < needBlock + 3, bl = sesTok(blk, `${num(blkMin)}-min`);
    hard = true;
    F.push([10, 0, (justShare && justBlock ? `Tempo, but only just: ${sesPct(z3)} at tempo heart rate, where it takes ${sesPct(needShare)}, and a ${bl} block, where it takes ${num(needBlock)}. `
      : justShare ? `Tempo, but only just: ${sesPct(z3)} of the ${what} at tempo heart rate, where it takes ${sesPct(needShare)}, though with one solid ${bl} block. `
        : justBlock ? `Tempo: ${sesShare(z3)} of the ${what} at tempo heart rate, though the longest stretch, a ${bl} block, only just made the ${num(needBlock)} min it takes. `
          : `Tempo: ${sesShare(z3)} of the ${what} at tempo heart rate, with one solid ${bl} block. `)
      + (z4 >= 0.45 ? `Close to a race effort, too: ${sesShare(z4)} at race heart rate, where a race takes ${sesPct(need)}.`
        : pick("rc", [`A race would need far more at race heart rate: ${sesPct(need)}, against ${sesPct(z4)} here.`, `Well short of a race, which needs ${sesPct(need)} at race heart rate; this had ${sesPct(z4)}.`]))]);
  } else if (kind === "intervals") {
    const bs = x.plan?.work?.length >= 2 ? x.plan.work : x.intervals?.bouts || []; // the plan's steps when there is one
    if (bs.length) {
      const md = sumMedian(bs.map((b) => b.secs)), work = sumSum(bs.map((b) => b.secs)), len = md >= 90 ? sumHm(md) : `${num(Math.round(md / 5) * 5)} s`;
      hard = true;
      F.push([10, 0, pick("ty", [`Intervals: ${sesTok(bs.map((b) => b.span), `${sesWord(bs.length)} bouts`)} of about ${len}, ${sumHm(work)} of hard work in all.`,
        `${sesTok(bs.map((b) => b.span), `${sumCap(sesWord(bs.length))} hard bouts`)} of about ${len}: ${sumHm(work)} of work.`])]);
    }
  } else if (kind === "hills" && w.m_per_km != null) {
    hard = true;
    F.push([10, 0, `A hilly ${what}: ${num(w.m_per_km)} m of climbing for every km, ${num(w.ascent_m)} m in all.`]);
  } else if (kind === "race" && w.z4 != null) {
    hard = true;
    F.push([10, 0, `A race effort: ${sesShare(w.z4)} of it at race heart rate, close to your best for the time.`]);
  } else if (kind === "commute") {
    F.push([10, 1, x.fam === "foot" ? pick("ty", ["A walk from A to B, so it counts as Commute.", "A walk: Commute, unless you choose another type."])
      : `A ${what} from A to B${z3 != null && z3 >= 0.005 ? `, with ${sesPct(z3)} at tempo heart rate` : ", easy all through"}.`]);
  } else if (x.game && ["match", "training", "recreation"].includes(kind) && !x.override) {
    // team and racket sports: the time hard (85 % of threshold or more) and the average
    const g = x.game, hd = sesPct(g.hard), av = sesPct(g.avg), ms = sesPct(g.match_share), ea = sesPct(g.easy_avg);
    F.push([10, 0, kind === "match" ? (g.hard < g.match_share + 0.05 ? `A match, but only just: hard for ${hd} of the time, where a match starts at ${ms}.` : `A match effort: hard for ${hd} of the time, where a match starts at ${ms}.`)
      : kind === "recreation" ? `A casual game: heart rate averaged only ${av} of your threshold, under the ${ea} that would make it training.`
        : g.hard >= g.match_share - 0.1 ? `Training, but close to a match: hard for ${hd} of the time, where a match takes ${ms}.`
          : g.avg < g.easy_avg + 0.04 ? `Training, but only just: heart rate averaged ${av} of your threshold, a little over the ${ea} of a casual game.`
            : `Training: hard for ${hd} of the time, ${g.hard >= 0.25 ? "short" : "well short"} of the ${ms} a match takes, yet heart rate averaged ${av} of your threshold, too high for a casual game.`]);
    hard = kind === "match";
  } else if (x.override) {
    F.push([10, 2, `You set this one as ${label(kind)}.`]);
  }
  if (x.override && x.detected && x.override !== x.detected) F.push([12, 0, `You set it as ${label(x.override)}; by the data alone it would be ${label(x.detected)}.`]);
  // ---- the effort and its effect: load, Garmin's training load, training effect, VO2 max
  sesEffort(x, F, hard, pick);
  // ---- conditions: helping, hurting, neutral
  const c = x.conditions || {}, t = c.temp, ideal = SES_IDEAL[x.fam] || SES_IDEAL.run;
  const bad = [], good = [];
  let heat = false, explain = null;
  if (c.indoor && x.fam === "swim") { /* a pool: nothing to say about the room */ }
  else if (c.indoor) F.push([20, 4, pick("in", ["Indoors: no wind, but a warm room with no airflow lifts heart rate.", "Indoors, so steady conditions, though a warm room drives heart rate up."])]);
  else if (t != null) {
    const ws = c.wind_speed || 0, rain = Math.max(c.precip || 0, c.rain || 0), deg = `${sumNeg(t, 0)} °C`;
    const from = c.wind_dir != null ? ` from the ${SES_COMPASS[Math.round(c.wind_dir / 45) % 8]}` : "";
    if (t >= SES_VERY_HOT) { bad.push(`very hot at ${deg}`); heat = true; }
    else if (t >= SES_HOT) { bad.push(`hot at ${deg}`); heat = true; }
    else if (t < SES_VERY_COLD) bad.push(`very cold at ${deg}`);
    else if (t < SES_COLD) bad.push(`freezing at ${deg}`);
    if (ws >= SES_STRONG_WIND) bad.push(`a strong wind blew at ${num(ws)} km/h${from}`);
    else if (ws >= SES_WIND) bad.push(`windy at ${num(ws)} km/h${from}`);
    if (rain >= SES_RAIN) bad.push("raining");
    if (t >= ideal[0] && t <= ideal[1] && ws < 12 && !bad.length) good.push(t < 11 ? "Cool" : "Mild");
    if (bad.length) {
      const why = heat ? pick("wh", ["heat alone lifts heart rate and costs pace", "in heat the heart works harder for the same pace"])
        : t < SES_COLD ? "cold muscles and cold air cost a little speed" : rain >= SES_RAIN ? "wet roads and cooling slow you down" : "the wind takes more on the way out than it gives back";
      F.push([20, 1, pick("cb", [`It was ${sumList(bad)}, and that costs: ${why}.`, `It was ${sumList(bad)}, which works against you: ${why}.`])]);
      explain = heat ? "the heat" : ws >= SES_WIND ? "the wind" : t < SES_COLD ? "the cold" : "the rain";
    } else if (good.length) F.push([20, 3, pick("cg", [`${good[0]}, ${deg}, and calm: ideal for ${run ? "running" : ride ? "riding" : "it"}, so the numbers show your real form.`, `Good weather, ${deg} and calm: nothing in it to blame or thank.`])]);
    else F.push([20, 4, pick("cn", [`${deg}${ws ? `, wind ${num(ws)} km/h` : ""}: the weather made no difference.`, `Ordinary weather, ${deg}: neither help nor hindrance.`])]);
    if (c.altitude >= 1500) F.push([21, 2, `At about ${num(Math.round(c.altitude / 100) * 100)} m the air holds less oxygen, so expect less ${per} for each heartbeat.`]);
    // into the wind against with it: only where it cost (slower into it by 4 % or more; else
    // the terrain decided) and not in intervals (bouts and recoveries mix)
    const wd = c.wind, cost = wd && wd.speed_head && wd.speed_tail ? 1 - wd.speed_head / wd.speed_tail : 0;
    if (wd && cost >= 0.04 && ws >= 15 && kind !== "intervals")
      F.push([22, ws >= SES_WIND ? 1 : 2, `The wind cost you: ${sesTok(wd.head, "into it")}${from} you were ${sesPct(cost)} slower than ${sesTok(wd.tail, "with it")}.`]);
  }
  // ---- efficiency against similar sessions, and what explains it
  const E = ["game", "foot"].includes(x.fam) || kind === "commute" ? null : x.usual?.eff; // stops and play decide there
  let lower = false;
  if (E) {
    const d = E.value / E.median - 1, by = E.by === "power" ? "power" : run ? "pace" : "speed";
    const hotter = t != null && E.temp != null && t - E.temp >= 6, hillier = w.m_per_km != null && E.m_per_km != null && w.m_per_km >= 1.5 * E.m_per_km + 5;
    if (d <= -0.03) {
      lower = true;
      const base = `You got ${sesPct(d)} less ${by} for each heartbeat than on similar ${whats}`;
      F.push([30, 1, hotter ? `${base}, which were ${num(t - E.temp)} °C cooler, so the heat explains most of it.`
        : hillier ? `${base}; this one was hillier, which explains part of it.`
          : explain ? `${base}; ${explain} explains part of it.`
            : pick("ef", [`${base}. Not the weather or the hills, so most likely fatigue or an off day.`, `${base}, with no weather or hills to blame: fatigue or an off day.`])]);
    } else if (d >= 0.03) {
      const tail = explain ? `, despite ${explain}` : good.length ? ", in good weather" : "";
      F.push([30, 1, pick("ef", [`A good day: ${sesPct(d)} more ${by} for each heartbeat than on similar ${whats}${tail}.`, `You got ${sesPct(d)} more ${by} for each heartbeat than on similar ${whats}${tail}: a good day.`])]);
    } else F.push([30, 3, pick("ef", [`Your ${by} for each heartbeat was what it usually is on similar ${whats}.`, `Efficiency as usual for ${sesA(what)} ${what} like this.`])]);
  }
  // ---- what the charts show
  const steady = ["easy", "long", "tempo", "hills", "commute", "race"].includes(kind);
  let halvesSaid = false;
  if (x.limit) {
    const lim = x.limit, prev = (lim.prev || []).filter((p) => p.time_s >= (lim.at ?? a.time_s ?? 0) + 900);
    const held = prev.filter((p) => p.at == null), last = prev.find((p) => p.at != null);
    if (lim.at != null) {
      let cmp = "";
      if (last) cmp = ` On ${sesDay(last.day)} it came at ${sumHm(last.at)}${last.at < lim.at - 600 ? ", so you lasted longer this time" : last.at > lim.at + 600 ? ", so today it came sooner" : ", about the same"}.`;
      else if (held.length >= 2) cmp = ` Your last ${sesWord(held.length)} ${whats} of over an hour held up to the finish, so today you tired sooner.`;
      F.push([40, 1, `${sesTok([lim.span], `From ${sumHm(lim.at)} on you got less ${per} for each heartbeat`)}, and it never came back: ${pick("lm", ["that is where your endurance at this effort ended today", "that is your endurance limit at this effort for now"])}.${cmp}`]);
      halvesSaid = true;
    } else if ((a.time_s || 0) >= 5400) {
      const was = last ? `, unlike on ${sesDay(last.day)}, when it ran out at ${sumHm(last.at)}` : "";
      F.push([40, 2, `You got the same ${per} for each heartbeat to the end of ${sumHm(a.time_s)}: no sign of your endurance running out${was}.`]);
      halvesSaid = true;
    }
  }
  if (x.fast_start) {
    const fs = x.fast_start, paid = H && H.eff[0] && H.eff[1] && H.eff[1] / H.eff[0] - 1 <= -0.04;
    F.push([42, 1, `You started too fast: heart rate reached your threshold ${sesTok(fs.spans, `in the first ${num(Math.max(1, Math.round(fs.at / 60)))} min`)}, too much for ${aKind}${paid ? `, and ${sesTok([H.second], "the second half")} paid for it` : ""}.`]);
    if (paid) halvesSaid = true;
  }
  if (H && x.fam === "game" && H.hr[0] && H.hr[1] && Math.abs(H.hr[1] - H.hr[0]) >= 8) {
    const k = H.hr[1] > H.hr[0] ? "second" : "first";
    F.push([44, 1, `${sesTok([H[k]], `The ${k} half`)} was harder: heart rate ${num(Math.abs(H.hr[1] - H.hr[0]))} bpm higher than in the ${k === "second" ? "first" : "second"}.`]);
  }
  if (H && steady && !halvesSaid && H.eff[0] && H.eff[1]) {
    const de = H.eff[1] / H.eff[0] - 1, dh = H.hr[1] - H.hr[0], sp = H.speed[0] && H.speed[1] ? H.speed[1] / H.speed[0] - 1 : 0;
    const second = sesTok([H.second], "The second half");
    if (de <= -0.05) F.push([44, 1, Math.abs(sp) < 0.03 && dh >= 3 ? `${second} was harder${lower ? " still" : ""}: heart rate ${num(dh)} bpm higher at the same ${run ? "pace" : "speed"}${heat ? ", the heat adding to it" : ""}.`
      : `${second} was harder${lower ? " still" : ""}: ${sesPct(de)} less ${per} for each heartbeat than the first.`]);
    else if (sp >= 0.03 && de > -0.02) F.push([44, 2, `A negative split: ${sesTok([H.second], "the second half")} was ${sesPct(sp)} faster at the same cost, well paced.`]);
    else if (kind === "race" && sp <= -0.02) F.push([44, 1, `You slowed down: ${sesTok([H.second], "the second half")} was ${sesPct(sp)} slower than the first.`]);
    else F.push([44, 4, pick("hv", ["Both halves cost the same: efficiency held.", "Even all the way: the second half cost no more than the first."])]);
  }
  // climbs: only where they made most of the time at tempo heart rate, and 5 min or more of it
  const cl = x.climbs;
  if (cl && cl.secs >= 300 && cl.share_of_tempo >= 0.5 && ["easy", "long"].includes(kind)) {
    const on = sesTok(cl.spans, cl.n > 1 ? `${sesWord(cl.n)} climbs` : "one climb");
    F.push([46, 1, kind === "easy" && z3 >= 0.2 ? `Most of the tempo time came on ${on}, ${sumHm(cl.secs)} of it. Easier on them, and the ${what} would have been clearly easy.`
      : `Most of the tempo time came on ${on}, not from the pace.`]);
  }
  if (x.cadence) {
    const cd = x.cadence, drop = cd.early - cd.late, sdrop = cd.speed_early && cd.speed_late ? 1 - cd.speed_late / cd.speed_early : 0;
    const last20 = sesTok([cd.span], "the last 20 min");
    if (drop >= 4) F.push([48, sdrop >= 0.03 ? 1 : 2, sdrop >= 0.03 ? `In ${last20} your cadence dropped ${num(drop)} steps a minute and pace fell ${sesPct(sdrop)}: your form was tiring, not only your legs.`
      : `In ${last20} your cadence dropped ${num(drop)} steps a minute at the same pace: longer, heavier strides, a sign of fatigue.`]);
  }
  const VI = x.usual?.vi;
  if (x.surges && x.surges.n >= 5 && VI && VI.value >= 1.08) F.push([50, 1, `Your power was uneven: ${sesTok(x.surges.spans, `${sesWord(x.surges.n)} surges over 120 % of FTP`)} cost more than the average power shows.`]);
  else if (VI && VI.median && VI.value <= 1.05 && VI.median >= 1.08) F.push([50, 3, pick("vi", ["Your power was much steadier than usual: the cheapest way to ride.", "Very even power, far steadier than on your usual ride: the cheapest way to hold a speed."])]);
  if (x.stops && (x.stops.n >= 3 || x.stops.secs >= 300) && kind !== "intervals") {
    const st = x.stops, n = st.n;
    const stopped = sesTok(st.spans, `You stopped ${n === 1 ? "once" : n === 2 ? "twice" : `${sesWord(n)} times`}`);
    F.push([52, st.hr_drop >= 10 ? 2 : 3, `${stopped}, ${n === 1 ? "for " : ""}${sumHm(st.secs)}${n > 1 ? " in all" : ""}.`
      + (st.hr_drop >= 10 ? ` Heart rate came back ${num(st.hr_drop)} bpm lower, so the average makes the ${what} look easier than it was.` : "")]);
  }
  if (x.block) {
    // a creep over 20 bpm is a heart rate dropout or a strap settling, not the effort
    const b = x.block, even = b.cv <= (b.by === "power" ? 0.08 : 0.05), sure = b.hr_creep != null && b.hr_creep <= 20, creep = sure && b.hr_creep >= 5, held = sure && b.hr_creep <= 1;
    const bm = `${num(Math.round(b.secs / 60))}-min block`, blockTok = sesTok([b.span], `the ${bm}`), by = b.by === "power" ? "power" : run ? "pace" : "speed";
    const hr = creep ? `heart rate crept up ${num(b.hr_creep)} bpm: close to the most you can hold that long` : held ? "heart rate stayed put: well within your limit" : "";
    F.push([54, 1, even ? `You held ${blockTok} evenly${hr ? `, ${creep ? "but" : "and"} ${hr}` : ""}.`
      : `${sesTok([b.span], `The ${bm}`)} was uneven, your ${by} swinging ${sesPct(b.cv)}${hr ? `, and ${hr}` : ""}.`]);
    if (b.start_ratio >= 1.05) F.push([55, 2, `It started too fast: ${sesTok([b.start], "the first 5 min")} were ${sesPct(b.start_ratio - 1)} harder than the rest.`]);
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
    if (ratio != null && ratio < 0.5 && !x.plan) F.push([60, 1, `${sesTok(recs.map((b) => b.rec), "The recoveries were short")}, ${ratio < 0.4 ? "a third" : "half"} the length of the bouts${tired ? `, and heart rate dropped only ${num(hrr)} bpm in the minute after them, where it usually drops ${num(usual)}` : ""}${fade <= -0.04 ? `: ${sesTok(lastB.map((b) => b.span), "the last bouts")} started tired and came out ${sesPct(fade)} weaker` : ""}.`]);
    else if (tired) F.push([60, 1, `${sesTok(recs.map((b) => b.rec), "After the bouts")} heart rate dropped only ${num(hrr)} bpm in a minute, where it usually drops ${num(usual)}: you started the next ones tired${fade <= -0.04 ? `, which is why ${sesTok(lastB.map((b) => b.span), "the last ones")} came out ${sesPct(fade)} weaker` : ""}.`]);
    else if (fade <= -0.04) F.push([60, 1, `${sesTok(lastB.map((b) => b.span), "The last bouts")} came out ${sesPct(fade)} weaker than ${sesTok(first.map((b) => b.span), "the first")}: the set was at the edge of what you could repeat.`]);
    else if (hrr != null && usual && hrr >= 1.15 * usual) F.push([60, 2, `Heart rate dropped ${num(hrr)} bpm in the minute after the bouts, more than your usual ${num(usual)}: you recovered quickly.`]);
    if (iv.cv != null && iv.cv <= 0.03 && fade > -0.04) F.push([62, 2, pick("iv", [`Very evenly paced: the bouts differed by only ${sesPct(iv.cv)}.`, `Well paced: the bouts differed by only ${sesPct(iv.cv)}.`])]);
    else if (md) {
      const odd = bs.map((b, i) => [i, b]).filter(([, b]) => b.work && Math.abs(b.work / md - 1) >= 0.06).sort((p, q) => Math.abs(q[1].work / md - 1) - Math.abs(p[1].work / md - 1))[0];
      if (odd && fade > -0.04) F.push([62, 2, `${sesTok([odd[1].span], `Bout ${num(odd[0] + 1)}`)} stood out, ${sesPct(odd[1].work / md - 1)} ${odd[1].work > md ? "stronger" : "weaker"} than the rest.`]);
    }
    const lt = iv.lt, reach = lt ? bs.findIndex((b) => b.hr_peak >= lt) : -1;
    if (reach >= 2 && sumMedian(bs.map((b) => b.secs)) <= 180) F.push([64, 2, `Heart rate reached your threshold only ${sesTok(bs.slice(reach).map((b) => b.span), `from bout ${num(reach + 1)}`)} on: short bouts need a few repeats before they load the heart.`]);
    else if (lt && reach < 0) F.push([64, 2, "Heart rate never reached your threshold in the bouts: they trained speed more than the heart."]);
  }
  return sumCompose(F, null, { softMax: 1200, maxSent: 12 });
}

// ---- Before (activity page) ----------------------------------------------------------------
// The first column of the text under the route: what was true going into the session. The day
// so far (stress since waking against the usual at those hours, Body Battery), earlier sessions,
// the night before (a link `l` to it in Sleep), the morning's HRV against its normal range and
// resting heart rate against the usual, the watch's readiness, the load of the days before, a
// recent illness or flight, then a verdict: the signs of tiredness, and whether the session
// (The session's facts) bore them out. `x.before` from /api/activities/<id>/session. Rules:
// MANUAL › Chart summaries › Before.
const BEF_SHORT_S = 2400, BEF_LONG_S = 2400; // a night 40 min under or over the usual
const BEF_RHR_UP = 4; // resting heart rate this many bpm over the usual: a sign
const BEF_STRESS_UP = 8, BEF_STRESS_DOWN = 4; // stress since waking against the usual
const BEF_BB_LOW = 30, BEF_READY_LOW = 40, BEF_TSB_TIRED = -15, BEF_TSB_FRESH = 10;
const BEF_ORD = ["", "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
const befLink = (href, words) => sumTok("l", href, words);
const befClock = (s) => `${Math.floor(s / 3600)}:${String(Math.floor(s % 3600 / 60)).padStart(2, "0")}`;
// a gap in words: "half an hour", "an hour", else 50 min / 1:10 h
const befGap = (s) => (s >= 1500 && s < 2100 ? "half an hour" : s >= 3300 && s < 3900 ? "an hour" : sumHm(s));
function beforeSummary(x, a) {
  const b = x?.before;
  if (!b) return "";
  const F = [], key = String(a.id) + "b", pick = (k, opts) => sumPick(key + k, opts);
  const run = x.fam === "run", ride = x.fam === "ride", swim = x.fam === "swim";
  const what = run ? "run" : ride ? "ride" : swim ? "swim" : "session";
  const sport = (t) => { const s = typeof typeLabel === "function" ? typeLabel(t) : t; return /^[A-Z][a-z]/.test(s) ? s.toLowerCase() : s; };
  const signs = []; // [name], the signs of tiredness going in
  const h = Math.floor(b.clock / 3600), at = befClock(b.clock);
  const part = h < 5 ? "night" : h < 12 ? "morning" : h < 14 ? "midday" : h < 18 ? "afternoon" : h < 22 ? "evening" : "late-evening";
  const opener = `${sesA(part)} ${part} ${what} at ${at}`;
  // ---- the day so far
  const st = b.stress, bb = b.bb, awake = b.wake != null ? b.clock - b.wake : null;
  const bbStart = bb?.start != null ? Math.round(bb.start) : null, bbWake = bb?.wake != null ? Math.round(bb.wake) : null;
  const heavy = st && st.usual != null && st.avg >= st.usual + BEF_STRESS_UP, calm = st && st.usual != null && st.avg <= st.usual - BEF_STRESS_DOWN;
  const bbLow = bbStart != null && bbStart < BEF_BB_LOW;
  if (awake != null && awake >= 0 && awake < 7200) F.push([10, 1, `${sumCap(opener)}, only ${sumHm(awake)} after waking${bbStart != null ? `, Body Battery at ${num(bbStart)}` : ""}: the body is still waking up too.`]);
  else if (heavy) {
    signs.push("a stressful day");
    F.push([10, 1, `${h >= 17 ? "At the end of a heavy day" : `A stressful ${part === "late-evening" ? "evening" : part} before it`}: stress averaged ${num(st.avg)} since you woke, where it is usually ${num(st.usual)}${bbStart != null ? `, and Body Battery was down to ${num(bbStart)}${bbWake != null ? ` from ${num(bbWake)} in the morning` : ""}` : ""}.`]);
  } else if (calm) F.push([10, 1, `${sumCap(opener)}, after a calm day: stress averaged ${num(st.avg)}, ${st.avg <= st.usual - 8 ? "well under" : "under"} your usual ${num(st.usual)}${bbStart != null ? pick("bc", [`, and Body Battery was still at ${num(bbStart)} when you set off`, `, Body Battery ${num(bbStart)} at the start`]) : ""}.`]);
  else if (st) F.push([10, 2, `${sumCap(opener)}, after an ordinary day${bbStart != null ? `: Body Battery ${num(bbStart)} at the start${bbWake != null && bbWake - bbStart >= 35 ? `, down from ${num(bbWake)} in the morning` : ""}` : ""}.`]);
  else if (bbStart != null) F.push([10, 2, `${sumCap(opener)}, with Body Battery at ${num(bbStart)}${bbLow ? ", low" : bbStart >= 70 ? ", still high" : ""}${bbWake != null ? ` (${num(bbWake)} in the morning)` : ""}.`]);
  else F.push([10, 3, `${sumCap(opener)}.`]);
  if (bbLow && !heavy) signs.push("low Body Battery");
  // ---- earlier sessions of the day
  const E = b.earlier || [];
  if (E.length) {
    const last = E.at(-1), ago = last.ago_s < 120 ? "right after" : `${sumHm(last.ago_s)} after`;
    const one = (e) => `${sesA(sumHm(e.time_s))} ${sumHm(e.time_s).replace(" min", "-min")} ${sport(e.type)}${["team", "racket"].includes(e.category) ? " session" : ""}${e.load >= 30 ? ` (load ${num(e.load)})` : ""}`;
    const total = sumSum(E.map((e) => e.load || 0));
    if (E.length === 1) F.push([12, 1, pick("ea", [`It came ${ago} ${one(last)}.`, `${sumCap(ago)} ${one(last)} the same day.`])]);
    else F.push([12, 1, `The ${BEF_ORD[E.length + 1] || `${num(E.length + 1)}th`} session of the day, ${ago} ${one(last)}, with ${E.length === 2 ? `${sesA(sport(E[0].type))} ${sport(E[0].type)}` : `${sesWord(E.length - 1)} more`} before it.`]);
    if (total >= 50) signs.push("today's earlier sessions");
  }
  // ---- the night before
  const n = b.night;
  if (n) {
    const link = (w) => befLink(`#/sleep/night/${b.day}`, `${w} ↗`);
    const s = n.sleep, u = n.usual, sc = n.score, need = n.need;
    if (u && (s < u - BEF_SHORT_S || s < 6 * 3600)) {
      signs.push("a short night");
      F.push([20, 1, `${link("A short night")} too: ${sumHm(s)}${u > s ? `, ${befGap(u - s)} under your usual` : ""}${need && s < need - 3600 ? ` and well under the ${sumHm(need)} your watch asked for` : ""}.`.replace(" too:", heavy ? " too:" : ":")]);
    } else if (u && s > u + BEF_LONG_S) F.push([20, 2, sc >= 80 ? `${link("A long, good night")}: ${sumHm(s)}, score ${num(sc)}.` : `${link("A long night")}: ${sumHm(s)}, ${befGap(s - u)} over your usual${sc ? `, score ${num(sc)}` : ""}.`]);
    else if (sc && sc < 70) { signs.push("a restless night"); F.push([20, 1, `${link("The night before")} was ${sumHm(s)}, about usual, but restless: score ${num(sc)}.`]); }
    else if (sc >= 85) F.push([20, 2, `${link("A good night")}: ${sumHm(s)}, score ${num(sc)}.`]);
    else F.push([20, 3, pick("nt", [`${link("The night before")} was ordinary: ${sumHm(s)}${sc ? `, score ${num(sc)}` : ""}.`, `${link("Sleep")} ${sumHm(s)}, about your usual${sc ? `, score ${num(sc)}` : ""}.`])]);
  }
  // ---- the morning: HRV and resting heart rate
  const m = b.morning;
  if (m) {
    const hv = m.hrv, from = m.hrv_from, to = m.hrv_to, range = from && to ? `${num(from)}–${num(to)}` : null;
    const low = hv != null && from != null && hv < from, high = hv != null && to != null && hv > to;
    const up = m.resting_hr != null && m.rhr_usual != null ? Math.round(m.resting_hr - m.rhr_usual) : null;
    const rUp = up != null && up >= BEF_RHR_UP;
    if (low) signs.push("low HRV");
    if (rUp) signs.push("a raised resting heart rate");
    if (low && rUp) F.push([30, 0, `Both morning signs were off: HRV ${num(hv)}, under your normal ${range}, and resting heart rate ${num(up)} bpm over your usual.`]);
    else if (low) F.push([30, 0, `Morning HRV was low: ${num(hv)}, ${m.hrv_low != null && hv < m.hrv_low ? "well " : ""}under your normal ${range}${up >= 2 ? `, and resting heart rate ${num(up)} bpm up` : ""}.`]);
    else if (rUp) F.push([30, 0, `${hv != null ? `HRV ${num(hv)} was fine, but r` : "R"}esting heart rate was ${num(m.resting_hr)}, ${num(up)} bpm over your usual: often a sign of fatigue, stress or a coming cold.`]);
    else if (high) F.push([30, 2, `Morning HRV ${num(hv)}, above your normal ${range}: often after a rest, sometimes before a cold.`]);
    else if (hv != null && range) F.push([30, 2, pick("hv", [`Morning HRV ${num(hv)}, inside your normal ${range}, and resting heart rate ${num(m.resting_hr)}${up != null && up <= -3 ? `, ${num(-up)} bpm under your usual` : ", as usual"}.`, `HRV ${num(hv)}, in your normal range, resting heart rate ${num(m.resting_hr)}: a normal morning.`])]);
    else if (m.resting_hr != null && up != null) F.push([30, 3, `Resting heart rate ${num(m.resting_hr)}${up <= -3 ? `, ${num(-up)} bpm under your usual` : ", as usual"}.`]);
  }
  // ---- the watch's readiness
  const r = b.ready;
  if (r && r.ready != null) {
    if (r.ready < BEF_READY_LOW) { signs.push("low readiness"); F.push([34, 1, `Your watch put readiness at ${num(r.ready)}, low${r.recovery_h >= 12 ? `, with ${num(r.recovery_h)} h of recovery still to go` : ""}.`]); }
    else if (r.recovery_h >= 24) F.push([34, 2, `Your watch still counted ${num(r.recovery_h)} h of recovery, readiness ${num(r.ready)}.`]);
    else if (r.ready >= 75) F.push([34, 3, `Readiness ${num(r.ready)}: your watch saw you as ready.`]);
  }
  // ---- the days before
  const f = b.form;
  if (f) {
    const y = f.yesterday || 0, hardY = f.ctl && y >= Math.max(1.5 * f.ctl, 60), s = f.streak || 0;
    const row = s >= 2 ? `the ${BEF_ORD[s + 1] || `${num(s + 1)}th`} training day in a row` : "";
    if (hardY) { signs.push("yesterday's heavy session"); F.push([40, 1, `The day after a heavy session (load ${num(y)})${row ? `, ${row}` : ""}.`]); }
    else if (!y && f.tsb >= 5) F.push([40, 2, pick("rs", ["After a rest day you came in fresh.", "A rest day before it: you came in fresh."])]);
    else if (s >= 3) F.push([40, 2, `${sumCap(row)}.`]);
    if (f.tsb != null && f.tsb <= BEF_TSB_TIRED) { signs.push("fatigue from the days before"); F.push([42, 1, `You came in carrying fatigue: form ${sumNeg(f.tsb, 0)}.`]); }
    else if (f.tsb >= BEF_TSB_FRESH + 5 && y) F.push([42, 3, `Well rested from the days before: form ${num(f.tsb)}.`]);
  }
  // ---- illness, travel
  const ill = b.illness;
  if (ill) {
    const name = ill.title ? ` (${ill.title})` : "", end = ill.end_date;
    signs.push("a recent illness");
    if (!end || end >= b.day) F.push([44, 0, `During an illness${name}: training now slows the recovery.`]);
    else {
      const d = Math.round((Date.parse(b.day) - Date.parse(end)) / 86400000);
      F.push([44, 0, `Only ${d === 1 ? "a day" : `${num(d)} days`} after your illness${name} ended: the body may still be catching up.`]);
    }
  }
  if (b.flight_km >= 500) { signs.push("the flight"); F.push([46, 1, `${num(b.flight_km)} km of flying in the two days before: travel tires more than it seems.`]); }
  // ---- verdict, and whether the session bore it out
  const hasBody = n || m || (r && r.ready != null);
  const Ef = ["game", "foot"].includes(x.fam) || x.kind === "commute" ? null : x.usual?.eff;
  const d = Ef ? Ef.value / Ef.median - 1 : null, per = Ef?.by === "power" ? "power" : run ? "pace" : "speed";
  const perLim = ride && x.halves?.power ? "power" : run ? "pace" : "speed"; // as The session says it
  const lim = x.limit?.at != null ? x.limit.at : null;
  if (signs.length) {
    const lead = signs.length === 1 ? `One sign of tiredness going in: ${signs[0]}` : `${sumCap(sesWord(signs.length))} signs of tiredness going in: ${sumList(signs)}`;
    const after = d != null && d <= -0.03 ? `, and the ${what} showed it: ${sesPct(d)} less ${per} for each heartbeat than usual`
      : lim != null ? `, and the ${what} showed it: your endurance ran out after ${sumHm(lim)}`
        : d != null && d >= 0.03 ? `, yet the ${what} went well: ${sesPct(d)} more ${per} for each heartbeat than usual` : "";
    F.push([50, 0, `${lead}${after}.`]);
  } else if (hasBody) {
    // what The session puts the lower efficiency down to: the heat, the hills, else the session
    const t = x.conditions?.indoor ? null : x.conditions?.temp, mk = x.why?.m_per_km;
    const cause = t != null && Ef?.temp != null && t - Ef.temp >= 6 ? "the heat" : mk != null && Ef?.m_per_km != null && mk >= 1.5 * Ef.m_per_km + 5 ? "the hills" : `the ${what} itself`;
    F.push([50, 1, d != null && d <= -0.03 ? `Everything pointed to a good ${what}, so the ${sesPct(d)} less ${per} for each heartbeat came from ${cause}, not from how rested you were.`
      : lim != null ? `Everything pointed to a good ${what}, so the early drop in ${perLim} for each heartbeat was not about how rested you were.`
        : d != null && d >= 0.03 ? `Well rested, and it showed: ${sesPct(d)} more ${per} for each heartbeat than usual.`
          : pick("vd", [`Everything pointed to a good ${what}.`, "Well rested going in."])]);
  }
  return sumCompose(F, null, { softMax: 1100, maxSent: 10 });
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
  const F = [], key = String(a.id) + "a", pick = (k, opts) => sumPick(key + k, opts);
  const kind = x.kind, run = x.fam === "run", ride = x.fam === "ride", swim = x.fam === "swim";
  const what = run ? "run" : ride ? "ride" : swim ? "swim" : "session", whats = run ? "runs" : ride ? "rides" : swim ? "swims" : "sessions";
  const label = (k) => (typeof workoutLabel === "function" ? workoutLabel(k) : k);
  const aKind = kind ? `${sesA(label(kind))} ${label(kind)} ${what}` : `${sesA(what)} ${what}`, kinds = kind ? `${label(kind)} ${whats}` : whats;
  const sport = (t, cat) => { const s = typeof typeLabel === "function" ? typeLabel(t) : t; return (/^[A-Z][a-z]/.test(s) ? s.toLowerCase() : s) + (["team", "racket"].includes(cat) ? " session" : ""); };
  // a hard session the same day (before or after) explains the next morning
  const earlierHard = (x.before?.earlier || []).find((e) => (e.load || 0) >= 50);
  const laterHard = (f.later || []).find((l) => l.day === f.day && (l.load || 0) >= 50), other = earlierHard || laterHard;
  // ---- records
  const rec = aftRecords(a, what, x.conditions?.indoor ? null : x.conditions?.temp);
  if (rec) F.push([30, 0, rec]);
  // ---- the rest of the day
  const later = (f.later || []).filter((l) => l.day === f.day);
  const st = f.stress_after, bbBed = f.bb_bed;
  if (later.length) F.push([40, 2, `Later that day: ${sumList(later.map((l) => `${sesA(sumHm(l.time_s))} ${sumHm(l.time_s).replace(" min", "-min")} ${sport(l.type, l.category)}${l.load >= 30 ? ` (load ${num(l.load)})` : ""}`))}.`]);
  if (st >= 40) F.push([42, 1, `The rest of the day was hard: stress averaged ${num(st)} until bedtime${bbBed != null && bbBed <= 25 ? `, and you went to bed with Body Battery at ${num(bbBed)}` : ""}.`]);
  else if (bbBed != null && bbBed <= 20) F.push([42, 1, `You went to bed with Body Battery at ${num(bbBed)}, low.`]);
  // ---- the night after
  const n = f.night, link = (w) => befLink(`#/sleep/night/${sesNext(f.day)}`, `${w} ↗`);
  let shortNight = false;
  if (n) {
    const s = n.sleep, u = n.usual, sc = n.score;
    if (u && (s < u - BEF_SHORT_S || s < 6 * 3600)) { shortNight = true; F.push([50, 1, `${link("A short night after")}: ${sumHm(s)}${u > s ? `, ${befGap(u - s)} under your usual` : ""}${sc ? `, score ${num(sc)}` : ""}.`]); }
    else if (u && s > u + BEF_LONG_S) F.push([50, 2, `${link("A long night after")}: ${sumHm(s)}, ${befGap(s - u)} over your usual${sc ? `, score ${num(sc)}` : ""}.`]);
    else if (sc && sc < 70) F.push([50, 1, `${link("The night after")} was restless: ${sumHm(s)}, score ${num(sc)}.`]);
    else if (sc >= 85) F.push([50, 2, `${link("A good night after")}: ${sumHm(s)}, score ${num(sc)}.`]);
    else F.push([50, 3, pick("nt", [`${link("The night after")} was ordinary: ${sumHm(s)}${sc ? `, score ${num(sc)}` : ""}.`, `${link("Sleep after")} ${sumHm(s)}, about your usual${sc ? `, score ${num(sc)}` : ""}.`])]);
  } else if (f.pending) F.push([50, 0, "The night after is not in yet."]);
  // ---- the next morning, against the usual change after such sessions
  const m0 = f.m0, m1 = f.m1, m2 = f.m2, ru = f.rhr_usual;
  let dip = false, costly = false, cheap = false;
  if (m1 && m1.hrv != null) {
    const hv = m1.hrv, from = m1.hrv_from, to = m1.hrv_to, range = from && to ? `${num(from)}–${num(to)}` : null;
    const d = m0?.hrv != null ? hv - m0.hrv : null, up = m1.resting_hr != null && ru != null ? Math.round(m1.resting_hr - ru) : null;
    const cu = f.hrv_cost?.n >= 3 ? f.hrv_cost.usual : null, worse = d != null && cu != null && d <= cu - 3;
    const rhr = up >= 4 ? `, and resting heart rate was ${num(up)} bpm up` : up >= 2 ? `, resting heart rate ${num(up)} bpm up` : "";
    const low = from != null && hv < from;
    dip = low || up >= 4;
    costly = (low && (worse || d <= -3)) || (shortNight && low);
    if (low) F.push([60, 0, `${d != null && d >= 0 ? `Next morning HRV was still low: ${num(hv)}` : `Next morning HRV fell to ${num(hv)}`}, ${m0?.hrv_from != null && m0.hrv < m0.hrv_from ? "further " : ""}under your normal ${range}${rhr}${worse && !other ? `: more than your ${kinds} usually cost` : ""}.`]);
    else if (to != null && hv > to) F.push([60, 2, `Next morning HRV ${num(hv)}, above your normal range${rhr}.`]);
    else if (d != null && d >= 2 && !(up >= 4)) { cheap = true; F.push([60, 1, `Next morning HRV was ${num(hv)}, in range and up from ${num(m0.hrv)}${rhr}: ${pick("ch", [`a cheap ${what} for the body`, "it cost the body little"])}.`]); }
    else if (d != null && d <= -3) F.push([60, 1, `Next morning HRV dipped to ${num(hv)}, from ${num(m0.hrv)}, but stayed in range${rhr}.`]);
    else F.push([60, 2, `Next morning HRV ${num(hv)}, in your normal range${up >= 4 ? `, though resting heart rate was ${num(up)} bpm up` : rhr}.`]);
  }
  // ---- the second morning, when the first showed a dip
  let back = null;
  if (m1 && !dip) back = 1;
  if (dip && m2 && m2.hrv != null) {
    const low2 = m2.hrv_from != null && m2.hrv < m2.hrv_from, up2 = m2.resting_hr != null && ru != null && m2.resting_hr - ru >= 4;
    if (!low2 && !up2) { back = 2; F.push([62, 1, `By the second morning HRV was back at ${num(m2.hrv)}${m2.resting_hr != null ? ` and resting heart rate at ${num(m2.resting_hr)}` : ""}: recovered in two days.`]); }
    else { back = 3; costly = true; F.push([62, 1, `Two days later it was still ${low2 ? `${num(m2.hrv)}, under range` : `up: resting heart rate ${num(m2.resting_hr)}`}: the ${what} took more than two days to absorb.`]); }
  }
  // ---- the watch's recovery time against what the mornings showed, and what came next
  const rh = f.rec_h, nx = (f.later || []).find((l) => l.day > f.day);
  const watch = !(rh >= 12 && back) ? "" : back === 1 ? (rh >= 30 ? `The watch asked for ${num(rh)} h, more than the body needed` : `The watch asked for ${num(rh)} h, and the next morning agreed`)
    : back === 2 ? (rh >= 36 ? `The watch's ${num(rh)} h was about right` : `The watch asked for ${num(rh)} h, but the body needed about two days`)
      : rh <= 48 ? `The watch's ${num(rh)} h was too short` : `The watch's ${num(rh)} h was about right`;
  let next = "", early = false;
  if (nx) {
    const days = Math.round((Date.parse(nx.day) - Date.parse(f.day)) / 86400000), gapH = (days * 86400 + nx.start - f.end) / 3600;
    const when = days === 1 ? "the next day" : `${sesWord(days)} days later`, hardNx = AFT_HARD.includes(nx.kind);
    early = !!(rh && gapH < rh && (hardNx || (nx.load || 0) >= 60));
    next = `your next session, ${sesA(sumHm(nx.time_s))} ${sumHm(nx.time_s).replace(" min", "-min")} ${sport(nx.type, nx.category)}${hardNx ? ` (${label(nx.kind)})` : ""}, came ${when}${early ? (watch ? ", before they were over" : `, before the watch's ${num(rh)} h were over`) : ""}`;
  }
  if (watch || next) F.push([64, early || back > 1 ? 1 : 3, `${watch ? `${watch}${next ? `; ${next}` : ""}` : sumCap(next)}.`]);
  // ---- form, and the cost
  const fm = f.form;
  if (fm && fm.after != null && fm.after <= BEF_TSB_TIRED && (fm.before ?? 0) > BEF_TSB_TIRED) F.push([80, 2, `It left you carrying fatigue: form ${sumNeg(fm.after, 0)} the next day.`]);
  if (costly && other) F.push([90, 1, `With the ${sport(other.type, other.category)} ${other === earlierHard ? "before it" : "later that day"}, the day cost more than usual.`]);
  else if (costly) F.push([90, 1, kind ? `It cost more than ${aKind} usually does.` : "It cost the body more than usual."]);
  else if (cheap && rec) F.push([90, 2, "The records cost you nothing."]);
  return sumCompose(F, null, { softMax: 1200, maxSent: 11 });
}
const sesNext = (d) => { const t = new Date(`${d}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + 1); return t.toISOString().slice(0, 10); };

// The effort and the effect of a session (The session, orders 14–17): this app's load and Garmin's
// training load against the usual of the type, Body Battery, the training effect against what the
// type should bring and against the usual, VO2 max. `hard`: the type sentence already called it hard.
function sesEffort(x, F, hard, pick) {
  const f = x.after || {}, U = f.usual || {}, kind = x.kind, run = x.fam === "run", ride = x.fam === "ride", swim = x.fam === "swim";
  const what = run ? "run" : ride ? "ride" : swim ? "swim" : "session", whats = run ? "runs" : ride ? "rides" : swim ? "swims" : "sessions";
  const label = (k) => (typeof workoutLabel === "function" ? workoutLabel(k) : k);
  const aKind = kind ? `${sesA(label(kind))} ${label(kind)} ${what}` : `${sesA(what)} ${what}`, kinds = kind ? `${label(kind)} ${whats}` : whats;
  const sport = (t, cat) => { const s = typeof typeLabel === "function" ? typeLabel(t) : t; return (/^[A-Z][a-z]/.test(s) ? s.toLowerCase() : s) + (["team", "racket"].includes(cat) ? " session" : ""); };
  const L = x.usual?.load, G = f.gload, Gu = U.gload, gr = G && Gu ? G / Gu : null;
  const earlierHard = (x.before?.earlier || []).find((e) => (e.load || 0) >= 50);
  // Garmin's training load (its own scale) against what the same type usually gets from it
  const gTxt = G != null && G >= 10 ? `Garmin's training load was ${num(G)}${Gu ? (gr >= 1.6 ? `, ${sesTimes(gr)} what your ${kinds} usually get (${num(Gu)})` : `, where your ${kinds} usually get ${num(Gu)}`) : ""}${gr >= 1.6 && earlierHard ? `: the ${sport(earlierHard.type, earlierHard.category)} before it still showed` : ""}` : "";
  if (L && L.median && kind) {
    const rel = L.value / L.median, v = num(L.value), m = num(L.median);
    const head = L.rank <= 0.1 || rel <= 0.6 ? (hard ? `Even so, the load was light for ${aKind}: ${v}, where yours usually reach ${m}`
      : `Light for ${aKind}: load ${v}, ${rel <= 0.6 ? "about half" : `${sesPct(1 - rel)} under`} your usual ${m}`)
      : L.rank >= 0.9 || rel >= 1.4 ? pick("ld", [`A heavy one: load ${v}, where your ${kinds} usually reach ${m}`, `One of your heaviest ${kinds}: load ${v} against your usual ${m}`])
        : rel <= 0.85 ? `A smaller load than usual: ${v} against ${m}` : rel >= 1.15 ? `A bigger load than usual: ${v} against ${m}` : null;
    if (head) F.push([14, hard || gr >= 1.6 ? 1 : 2, `${head}${gTxt ? `. ${gTxt}` : ""}.`]);
    else F.push([14, gr >= 1.6 ? 1 : 3, `Load ${v}, about your usual for ${aKind}${gTxt ? `. ${gTxt}` : ""}.`]);
  } else if (gTxt) F.push([14, 2, `${gTxt}.`]);
  if (f.bb != null && U.bb != null && f.bb <= -15 && f.bb <= 1.5 * U.bb) F.push([15, 2, `Body Battery fell ${num(-f.bb)}, more than the ${num(-U.bb)} it usually does.`]);
  if (f.te != null) {
    const lw = AFT_LABEL[f.label], fits = AFT_FITS[kind], tu = U.te, d = tu != null ? f.te - tu : null;
    const cmp = d == null ? "" : d >= 0.4 ? `, above your usual ${num(tu, 1)}` : d <= -0.4 ? `, under the ${num(tu, 1)} your ${kinds} usually bring` : `, about your usual ${num(tu, 1)}`;
    const good = lw && fits && fits.includes(f.label), off = lw && fits && !good;
    const fit = good && (AFT_HARD.includes(kind) || kind === "long") ? `, as ${aKind} should be` : "";
    const miss = off ? (["easy", "commute"].includes(kind) ? `: more than ${aKind} needs` : `: less than ${aKind} aims for`) : "";
    const an = f.an != null && f.an >= 2 ? `, with real anaerobic work (${num(f.an, 1)})` : f.an != null && f.an < 0.5 && U.an >= 1 ? ", and no anaerobic work" : "";
    F.push([16, off ? 1 : 2, `Aerobic effect ${num(f.te, 1)}${lw ? `, ${lw}` : ""}${fit}${cmp}${an}${miss}.`]);
  }
  if (f.vo2 && f.vo2_prev && Math.abs(f.vo2 - f.vo2_prev) >= 0.5) F.push([17, 2, `VO2 max ${f.vo2 > f.vo2_prev ? "rose" : "fell"} from ${num(f.vo2_prev, f.vo2_prev % 1 ? 1 : 0)} to ${num(f.vo2, f.vo2 % 1 ? 1 : 0)}.`]);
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
  else if (late && W.slice(0, firstHit).every(short)) verdict = `${what} reached the target only ${T(W.slice(firstHit), `from step ${num(firstHit + 1)}`)} on; ${T(W.slice(0, firstHit), firstHit === 1 ? "the first" : `the first ${sesWord(firstHit)}`)} averaged ${span(W.slice(0, firstHit).map((b) => b.avg))}`;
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
// The text under the HRV chart: what lowers this person's HRV, how it comes back, and what is
// happening in the chosen period, with the likely cause and what can be changed. A night is low
// when its HRV is under Garmin's balanced range. The patterns are learnt from up to two years
// of nights up to the period's end (f.nights: recovery.hrv_facts) and each is told only when it
// holds for this person; the period's own stretches are then read with them.
// docs/MANUAL.md › Chart summaries › HRV.
const HRV_MIN_NIGHTS = 14, HRV_LEARN_MIN = 60, HRV_GROUP_MIN = 10, HRV_GAP = 0.1, HRV_HARD = 50, HRV_REST = 20;
const HRV_FLIGHT_KM = 500, HRV_RHR_UP = 3, HRV_LONG_DAYS = 366;
const HRV_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function hrvSummary(f, from, to) {
  const H = (f?.nights || []).filter((n) => n.hrv != null && n.from != null && n.day <= to);
  const P = H.filter((n) => n.day >= from);
  if (P.length < HRV_MIN_NIGHTS) return "";
  const F = [], pick = (k, o) => sumPick(`${from}${to}hrv${k}`, o);
  const low = (n) => n.hrv < n.from, share = (g) => g.filter(low).length / g.length;
  const by = Object.fromEntries(H.map((n) => [n.day, n]));
  const shift = (d, k) => new Date(sumMs(d) + k * 86400000).toISOString().slice(0, 10);
  const years = from.slice(0, 4) !== to.slice(0, 4);
  const lab = (d) => `${sesDay(d)}${years ? " " + d.slice(0, 4) : ""}`;
  const span = (a, b) => (a === b ? lab(a) : a.slice(0, 7) === b.slice(0, 7) ? `${Number(a.slice(8, 10))}–${lab(b)}` : `${lab(a)} – ${lab(b)}`);
  const pct = (x) => `${num(Math.round(x * 100))} %`;
  // 0,33 → "one night in three"; half and more as words
  const often = (x) => (x >= 0.7 ? "most nights" : x >= 0.45 ? "half the nights" : x < 0.1 ? "hardly ever" : `one night in ${sesWord(Math.round(1 / x))}`);
  // two shares side by side: in words when the words differ, else in per cent
  const pair = (a, b) => (often(a) !== often(b) && a >= 1.5 * b ? [often(a), often(b)] : [`${pct(a)} of the time`, pct(b)]);
  const clock = (h) => `${h}:00`;
  const outOf = (k, n) => (n > 12 ? `${num(k)} times out of ${num(n)}` : `${sesWord(k)} times out of ${sesWord(n)}`);
  const learn = H.length >= HRV_LEARN_MIN;
  // a pattern holds when both groups are large enough and the first is low clearly more often
  const test = (yes, no, min = HRV_GROUP_MIN, gap = HRV_GAP) => {
    if (yes.length < min || no.length < min) return null;
    const a = share(yes), b = share(no);
    return a - b >= gap ? { a, b, n: yes.length, k: yes.filter(low).length } : null;
  };

  // ---- what lowers it
  const hardDay = (n) => n.load1 >= HRV_HARD, restDay = (n) => n.load1 < HRV_REST;
  const train = learn && test(H.filter(hardDay), H.filter(restDay));
  const rebound = H.filter((n) => n.load2 >= HRV_HARD && restDay(n));
  const evening = (() => { // the clock hour after which a hard session lowers it most
    if (!learn) return null;
    const hard = H.filter((n) => n.hard);
    let best = null;
    for (const h of [18, 19, 20, 21]) {
      const t = test(hard.filter((n) => n.hard.hour >= h), hard.filter((n) => n.hard.hour < h));
      if (t && (!best || t.a - t.b > best.a - best.b)) best = { ...t, h };
    }
    return best;
  })();
  const flights = f.flights || {}, flew = (d) => (flights[d] || 0) >= HRV_FLIGHT_KM;
  const flight = (() => { // the night before a flight (an early start) or the one after it
    if (!learn) return null;
    const pre = test(H.filter((n) => flew(n.day)), H.filter((n) => !flew(n.day)), 6, 0.2);
    const post = test(H.filter((n) => flew(shift(n.day, -1))), H.filter((n) => !flew(shift(n.day, -1))), 6, 0.2);
    return pre && (!post || pre.a >= post.a) ? { ...pre, when: "before" } : post ? { ...post, when: "after" } : null;
  })();
  const slept = H.filter((n) => n.sleep != null && n.sleep_usual != null);
  const shortN = (n) => n.sleep <= n.sleep_usual - 3600, longN = (n) => n.sleep >= n.sleep_usual + 1800;
  const short = learn && test(slept.filter(shortN), slept.filter((n) => !shortN(n)));
  const longer = !short && learn && (() => { const t = test(slept.filter((n) => !longN(n)), slept.filter(longN)); return t && { a: t.b, b: t.a }; })();

  if (train) {
    const back = rebound.length >= HRV_GROUP_MIN && share(rebound) <= train.b + 0.02;
    const [x, y] = pair(train.a, train.b);
    F.push([11, 0, `Training shows in your HRV the next night: after a hard day it was under your range ${x}, after a rest day ${y}${back ? "; one rest day after it is enough to bring it back" : ""}.`]);
  } else if (learn && H.filter(hardDay).length >= HRV_GROUP_MIN && H.filter(restDay).length >= HRV_GROUP_MIN) {
    F.push([11, 1, "Training barely shows in your HRV: after a hard day it was low about as often as after a rest day, so a low night points elsewhere."]);
  }
  if (evening) F.push([12, 0, `${train && evening.a - evening.b >= train.a - train.b ? "When you train matters more than how much: h" : "H"}ard sessions that ended after ${clock(evening.h)} left it low ${pct(evening.a)} of the time, earlier ones ${pct(evening.b)}.`]);
  if (flight) F.push([13, 0, `Flights cost you a night: the night ${flight.when} one was low ${outOf(flight.k, flight.n)}${flight.when === "before" ? " — an early start and travel nerves, probably" : ""}.`]);
  if (short) { const [x, y] = pair(short.a, short.b); F.push([14, 1, `Short sleep shows too: after a night an hour or more shorter than usual it was low ${x}, otherwise ${y}.`]); }
  else if (longer) { const [x, y] = pair(longer.b, longer.a); F.push([14, 1, `Sleep helps: after nights half an hour longer than usual it was low ${x}, otherwise ${y}.`]); }

  // ---- how it comes back
  const runs = []; // stretches of low nights in a row, by what came before the first
  for (const n of H) {
    if (!low(n)) continue;
    const prev = by[shift(n.day, -1)];
    if (prev && low(prev)) continue;
    let k = 1;
    while (by[shift(n.day, k)] && low(by[shift(n.day, k)])) k++;
    const up = H.filter((m) => m.day >= n.day && m.day < shift(n.day, k) && m.rhr != null && m.rhr_usual != null);
    runs.push({ n, k, trained: hardDay(n), rested: restDay(n), rhr: up.length ? up.some((m) => m.rhr >= m.rhr_usual + HRV_RHR_UP) : null });
  }
  const avg = (g) => g.reduce((s, r) => s + r.k, 0) / g.length;
  const rT = runs.filter((r) => r.trained), rR = runs.filter((r) => r.rested);
  if (learn && rT.length >= 8) {
    const gone = rT.filter((r) => r.k === 1).length;
    if (gone >= rT.length * 0.6) F.push([21, 0, `A low night after training is usually gone by the next one (${outOf(gone, rT.length)}).`]);
    if (rR.length >= 8 && avg(rR) >= avg(rT) + 0.5) {
      const week = rR.filter((r) => r.k >= 7).length;
      F.push([22, 0, `A low night with no training before it lasts longer — ${num(avg(rR), 1)} nights on average${week ? `, ${week === 1 ? "once" : week === 2 ? "twice" : sesWord(week) + " times"} a week or more` : ""}: those point to something other than training, such as an illness, stress or travel.`]);
    }
  }
  const rU = runs.filter((r) => r.rhr === true), rN = runs.filter((r) => r.rhr === false);
  if (learn && rU.length >= 4 && rN.length >= 4 && avg(rU) >= avg(rN) + 1) F.push([23, 1, `When resting heart rate rose with it, the dip lasted ${num(avg(rU), 1)} nights against ${num(avg(rN), 1)}: both signs together are the one to take seriously.`]);
  if (learn) { // the waking weekday after a hard day
    const days = HRV_DAYS.map((name, i) => [name, H.filter((n) => hardDay(n) && new Date(sumMs(n.day)).getUTCDay() === i), i]).filter(([, g]) => g.length >= 12);
    if (days.length >= 4) {
      const s = days.map(([name, g, i]) => [name, share(g), i]).sort((x, y) => y[1] - x[1]);
      const [hi, lo] = [s[0], s.at(-1)];
      if (hi[1] - lo[1] >= 0.25) F.push([24, 1, `${hi[0]} is your weak spot: after a training day its HRV was low ${often(hi[1]) === "half the nights" ? "on half the nights" : often(hi[1])}, ${lo[0]}'s ${often(lo[1])}${hi[2] >= 2 && hi[2] <= 5 && [0, 1, 6].includes(lo[2]) ? " — something outside training probably adds up during the week" : ""}.`]);
    }
  }

  // ---- this period: the trend and its likely cause, the stretches read with the patterns
  const last = H.at(-1), today = new Date().toISOString().slice(0, 10);
  const lately = sumDays(to, today) <= 7 && sumDays(last.day, to) <= 7;
  const mean = (g, k = "hrv") => g.reduce((s, n) => s + n[k], 0) / g.length;
  const months = {};
  for (const n of H) (months[n.day.slice(0, 7)] ||= []).push(n);
  const recent = H.filter((n) => sumDays(n.day, last.day) < 30);
  let said = false, seasonSaid = false;
  if (lately && recent.length >= 15) {
    const cand = Object.entries(months).filter(([m, g]) => g.length >= 15 && m < recent[0].day.slice(0, 7) && sumDays(`${m}-01`, last.day) <= 210);
    const now = mean(recent);
    const peak = cand.reduce((x, c) => (!x || mean(c[1]) > mean(x[1]) ? c : x), null);
    const trough = cand.reduce((x, c) => (!x || mean(c[1]) < mean(x[1]) ? c : x), null);
    const fell = peak && mean(peak[1]) - now >= Math.max(2, 0.06 * now), rose = !fell && trough && now - mean(trough[1]) >= Math.max(2, 0.06 * now);
    if (fell || rose) {
      said = true;
      const [m, g] = fell ? peak : trough, since = `${m}-01`;
      const S = recent, B = g, start = recent[0].day; // what changed: the last 30 nights against that month
      const moon = SUM_MONTHS[Number(m.slice(5, 7)) - 1], gone = share(recent);
      const what = `${fell ? "fallen" : "risen"} since ${moon}, from ${num(mean(g), 1)} to ${num(now, 1)} ms`;
      const tail = fell && gone >= 0.4 ? `, with ${gone >= 0.5 ? "more than half" : "four in ten"} of the last 30 nights under your range` : "";
      F.push([31, 0, `Your HRV has ${sumTok("r", `${since}~${last.day}`, what)}${tail}`]);
      // what changed against the two months before
      const why = [], not = [];
      const ld = mean(S, "load1") / Math.max(1, mean(B, "load1"));
      const sl = (g) => { const v = g.filter((n) => n.sleep).map((n) => n.sleep).sort((a, b) => a - b); return v.length ? v[v.length >> 1] : null; };
      const sS = sl(S), sB = sl(B);
      const km = Object.entries(flights).filter(([d]) => d >= shift(start, -2)).reduce((s, [, k]) => s + k, 0);
      const ill = (f.health || []).filter((h) => h.type === "illness" && (h.end || h.day) >= shift(start, -2));
      if (fell) {
        if (ld >= 1.2) why.push("as your training rose"); else if (ld <= 0.85) not.push("you trained less"); else not.push("you trained as before");
        if (sS && sB && sS <= sB - 1200) why.push("on shorter sleep"); else if (sS && sB) not.push("slept as usual");
        if (km >= 2000) why.push(`with ${num(km)} km of flights`);
        if (ill.length) why.push(`during “${ill.at(-1).title}”`);
      } else {
        if (ld <= 0.85) why.push("as your training eased"); if (sS && sB && sS >= sB + 1200) why.push("with longer sleep");
      }
      // the season: the same months a year before were low more often than the rest of the year
      const prev = (mm) => months[`${Number(mm.slice(0, 4)) - 1}${mm.slice(4)}`];
      const season = fell ? [...new Set(recent.map((n) => n.day.slice(0, 7)))].map(prev).filter(Boolean) : [];
      const then = season.flat(), rest = H.filter((n) => sumDays(n.day, start) > 0 && !then.includes(n));
      const yearAgo = then.length >= 20 && rest.length >= 60 && share(then) >= 1.25 * share(rest);
      const named = season && season.length ? sumList(season.map((g) => SUM_MONTHS[Number(g[0].day.slice(5, 7)) - 1])) : "";
      if (why.length) F[F.length - 1][2] += ` ${sumList(why)}.`;
      else F[F.length - 1][2] += not.length ? ` — while ${sumList(not)}, so training does not explain it.` : ".";
      seasonSaid = fell && !why.length && yearAgo;
      if (fell && !why.length) F.push([32, 0, yearAgo ? `The same happened last ${named}, so the season is a likely cause; a cold you did not log would look the same.`
        : "Nothing in your data explains it: stress, work or an illness you did not log are the likely causes."]);
      const late = evening && recent.filter((n) => n.hard && n.hard.hour >= evening.h);
      if (fell && late && late.length >= 2) F.push([33, 0, `Until it is back in range, the clearest thing you can change is ending hard sessions before ${clock(evening.h)} — ${sesWord(late.length)} ended later in the last month.`]);
      else if (fell && train) F.push([33, 0, "Until it is back in range, keep the day before an important session easy: that is what brings yours back."]);
    }
  }
  // the period's stretches of two low nights or more (one night between allowed)
  const groups = [];
  for (const n of P.filter(low)) {
    const g = groups.at(-1);
    if (g && sumDays(g.at(-1).day, n.day) <= 2) g.push(n); else groups.push([n]);
  }
  const D = groups.filter((g) => g.length >= 2);
  const quick = rT.length >= 8 && rT.filter((r) => r.k === 1).length >= rT.length * 0.6;
  const reads = (g) => {
    const n = g[0], why = [], nights = sumDays(n.day, g.at(-1).day) + 1;
    const up = g.some((m) => m.rhr != null && m.rhr_usual != null && m.rhr >= m.rhr_usual + HRV_RHR_UP);
    const tok = sumTok("r", `${n.day}~${g.at(-1).day}`, span(n.day, g.at(-1).day));
    const ill0 = (f.health || []).find((h) => h.type === "illness" && h.day <= g.at(-1).day && (h.end || h.day) >= shift(n.day, -2));
    if (quick && nights >= 4 && !ill0) // longer than training explains for this person
      return `${tok} lasted ${sesWord(nights)} nights — longer than training explains, since yours is usually back the next night${up ? "; with resting heart rate up as well, an illness or stress is the likelier cause" : ""}.`;
    const ill = (f.health || []).find((h) => h.type === "illness" && h.day <= g.at(-1).day && (h.end || h.day) >= shift(n.day, -2));
    const shot = (f.health || []).find((h) => h.type !== "illness" && h.day >= shift(n.day, -2) && h.day <= g.at(-1).day);
    if (ill) why.push(`during “${ill.title}”`);
    if (shot) why.push(`after the ${shot.type} “${shot.title}”`);
    if (evening && n.hard && n.hard.hour >= evening.h) why.push(`after a session that ended at ${n.hard.at}`);
    else if (train && hardDay(n)) why.push("after a hard day");
    if (flight && (flight.when === "before" ? g.some((m) => flew(m.day)) : g.some((m) => flew(shift(m.day, -1))))) why.push(`around a flight`);
    if (short && n.sleep != null && n.sleep_usual != null && shortN(n)) why.push(`after a short night (${sumHm(n.sleep)})`);
    if (why.length) return `${tok} came ${sumList(why)}${up ? ", and resting heart rate rose with it" : ""}.`;
    if (restDay(n)) return `${tok} came with no training before it${up ? " and with resting heart rate up — the pair that points to an illness or stress rather than training" : " — the kind that points to something other than training"}.`;
    return `${tok} has no clear cause in your data${up ? ", but resting heart rate rose with it — worth watching" : learn ? ": nothing that usually lowers yours came before it" : ""}.`;
  };
  if (sumDays(from, to) <= HRV_LONG_DAYS && D.length) {
    const longest = D.reduce((x, g) => (g.length > x.length ? g : x));
    const told = [...new Set([longest, D.at(-1)])].sort((x, y) => x[0].day.localeCompare(y[0].day));
    told.forEach((g, i) => F.push([35 + i * 0.1, said ? 2 : 0, reads(g)]));
  }
  if (!said && !D.length && P.filter(low).length <= 1) F.push([31, 0, `HRV stayed in your range ${P.some(low) ? "but for one night" : "every night"} of this period: nothing pulled it down.`]);
  if (sumDays(from, to) > HRV_LONG_DAYS) { // over years: the months that come back low
    const ys = {};
    for (const n of P) ((ys[n.day.slice(0, 4)] ||= {})[Number(n.day.slice(5, 7)) - 1] ||= []).push(n);
    const tops = Object.values(ys).map((ms) => Object.entries(ms).filter(([, g]) => g.length >= 15).sort((x, y) => share(y[1]) - share(x[1])).slice(0, 2).map(([k]) => Number(k))).filter((t) => t.length);
    const again = tops.length >= 2 ? tops[0].filter((k) => tops.slice(1).every((t) => t.includes(k))) : [];
    if (again.length && !seasonSaid) F.push([34, 1, `Your HRV is low most often in ${sumList(again.map((k) => SUM_MONTHS[k]))}, ${tops.length === 2 ? "in both years" : "year after year"}: a seasonal pattern, such as colds or less daylight, rather than training.`]);
  }
  if (!learn) F.push([11, 1, "Too few nights yet to learn what lowers your HRV: that takes about two months of them."]);
  if (f.first && sumDays(from, f.first) > 30) F.push([10, 0, `Your watch's HRV starts on ${lab(f.first)}, so this covers the time since.`]);
  return sumCompose(F, [["What lowers it", 19], ["How it comes back", 29], [lately ? "Lately" : "In this period", 39]], { softMax: 1300, maxSent: 12 });
}
