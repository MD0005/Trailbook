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
const SUM_TOKEN = /\uE000([dr]):([^\uE001]*)\uE001([^\uE002]*)\uE002/g;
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
function sumContext(days, acts, first, today) {
  let k = days.length;
  while (k > 0 && !days[k - 1].gap) k--;
  const s = days.slice(k).filter((d) => d.ctl != null);
  const dates = s.map((d) => d.date), set = new Set(dates);
  const c = {
    n: s.length, dates, ctl: s.map((d) => d.ctl), atl: s.map((d) => d.atl), tsb: s.map((d) => d.tsb ?? 0),
    load: s.map((d) => d.load || 0), ramp: s.map((d) => d.ramp ?? 0), first,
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
    : part.replace(/\b((?:[Ii]n |[Oo]ver )?(?:[Tt]he|[Ii]ts) last (7 days|two weeks))\b/g, (m, all, what) => c.rng(c.n - (what === "7 days" ? 7 : 14), c.n - 1, all)))).join("");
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
// title already says); a single column stays plain text, without a title.
function sumCompose(facts, cols = null) {
  const chosen = []; let len = 0;
  for (const f of [...facts].sort((a, b) => a[1] - b[1])) {
    if (chosen.length >= SUM_MAX_SENT || (f[1] >= 4 && len >= SUM_MIN)) break;
    const size = sumPlain(f[2]).length;
    if (f[1] >= 2 && len + size > SUM_SOFT_MAX) continue;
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
function fitnessSummary(days, acts, first, today, { fatigue = true } = {}) {
  const c = sumContext(days, acts, first, today);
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
      s += brk[1] === n - 1 ? `, and ${c.rng(brk[0], brk[1], `no training for the last ${num(ln)} days`)}` : `, with ${c.rng(brk[0], brk[1], `a ${num(ln)}-day break from ${c.lab(dates[brk[0]])}`)}`;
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
      F.push([25, ln >= 7 ? 2 : 4, brk[1] === n - 1 ? `${c.rng(brk[0], brk[1], `No training for the last ${num(ln)} days`)}.` : `The longest break was ${c.rng(brk[0], brk[1], `${num(ln)} days, from ${c.lab(dates[brk[0]])}`)}${ln >= 7 ? ", and fitness dipped with it" : ""}.`]);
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

  // 5. The last 7 days (in columns under their own title: "No training: …", "The load was light …").
  if (n >= 10) {
    const l7 = sumSum(c.load.slice(-7)), usual = ctl[n - 8] * 7, r = usual > 3 ? l7 / usual : null;
    const lead = c.now ? "In the last 7 days" : "In its last 7 days";
    const was = c.now ? "is" : "was", fit = (now, past) => (c.now ? now : past);
    if (!l7) {
      F.push([50, 1, sumPick(key + "7", [`${lead} there was no training: fitness fades by about 2 % a day without it.`, `${fit("The last 7 days were", "Its last 7 days were")} without training, and fitness fades by about 2 % a day without it.`]), false,
        "No training: fitness fades by about 2 % a day without it."]);
    } else if (r != null && r >= 1.1) {
      const again = ctl.slice(Math.max(0, n - 42), n - 8).some((v, i) => v > ctl[Math.max(0, n - 42) + i + 7] + 1) ? " again" : "";
      const lift = ctl[n - 1] > ctl[n - 8] ? "" : ", but not yet enough to lift fitness";
      F.push([50, 1, c.now
        ? sumPick(key + "7", [`Your load is building${again} in the last 7 days (${num(l7)}, ${num(r, 1)} × your usual)${lift}.`, `The last 7 days brought more load${again}: ${num(l7)}, ${num(r, 1)} × your usual${lift}.`])
        : `The load was building${again} in its last 7 days (${num(l7)}, ${num(r, 1)} × your usual)${lift}.`, false,
        `${fit("Your load is", "The load was")} building${again}: ${num(l7)}, ${num(r, 1)} × your usual${lift}.`]);
    } else if (r != null && r < 0.6) {
      F.push([50, 1, sumPick(key + "7", [`${lead} the load was light (${num(l7)}, ${num(r * 100)} % of your usual), so fitness ${fit("keeps", "kept")} easing.`, `${fit("The last 7 days were", "Its last 7 days were")} light, a load of ${num(l7)} or ${num(r * 100)} % of your usual, so fitness ${fit("keeps", "kept")} easing.`]), false,
        sumPick(key + "7c", [`A light load: ${num(l7)}, ${num(r * 100)} % of your usual, so fitness ${fit("keeps", "kept")} easing.`, `The load was light (${num(l7)}, ${num(r * 100)} % of your usual), so fitness ${fit("keeps", "kept")} easing.`])]);
    } else if (r != null) {
      F.push([50, 1, sumPick(key + "7", [`${lead} the load was close to your usual (${num(l7)}), so fitness ${fit("holds", "held")}.`, `${fit("The last 7 days", "Its last 7 days")} carried about your usual load (${num(l7)}), enough to keep fitness where it ${was}.`]), false,
        sumPick(key + "7c", [`About your usual load (${num(l7)}), so fitness ${fit("holds", "held")}.`, `The load was close to your usual (${num(l7)}), enough to keep fitness where it ${was}.`])]);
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
function formSummary(days, acts, first, today, { bands = true } = {}) {
  const c = sumContext(days, acts, first, today);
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
  const zoneText = `${SUM_ZONE_WORD[z]} (form ${sumSg(tsb[n - 1])}): ${sumPick(key + "m", SUM_ZONE_MEAN[z])}.`;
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
    const why = brk.length ? ` after ${c.rng(brk.at(-1)[0], brk.at(-1)[1], `a ${num(brk.at(-1)[1] - brk.at(-1)[0] + 1)}-day break`)}` : c.wk[iF] < 0.6 * (sumSum(c.wk) / n) ? ` after ${c.rng(iF - 6, iF, "a lighter week")}` : "";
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
