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
// \uE000r:2026-09-22~2026-09-28\uE001words\uE002 (a stretch). SUM_TOKEN finds them; plain() drops them.
const SUM_TOKEN = /\uE000([drs]):([^\uE001]*)\uE001([^\uE002]*)\uE002/g;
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
