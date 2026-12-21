// ---- Manual (the ? icon in the header): how Trailbook computes things and how to read them.
//
// Built from the same pieces as the rest of the app (Settings, the Fitness summary): cards with a title, grey tiles, small uppercase panel titles, plain
// data tables, ranked rows. The first card holds the contents as tiles. Every number about
// Trailbook's own rules comes from the server (/api/types: workout_families, workout_rules,
// workout_channels — the detector reads the same values), so the manual cannot drift from the
// code. Garmin's numbers (training effect) are Garmin's published scale.

const MANUAL_TABS = [
  ["types", "Training types", svg(`<path d="M4 19V9M10 19V5M16 19v-7M22 19H2"/>`)],
  ["effect", "Training effect", svg(`<path d="M3 12h4l3-8 4 16 3-8h4"/>`)],
  ["weather", "Weather help", svg(`<path d="M3 8h10a3 3 0 1 0-3-3M3 12h15a3 3 0 1 1-3 3M3 16h7"/>`)],
  ["fitness", "Fitness", svg(`<path d="M3 20h18"/><path d="M4 16l5-5 4 3 7-7"/><path d="M15 7h5v5"/>`)],
  ["next", "Next workout", svg(`<path d="M5 12h12"/><path d="M13 7l5 5-5 5"/><path d="M5 5v14"/>`)],
  ["charts", "Activity charts", svg(`<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M7 16v-3M10.5 16v-6M14 16v-4M17.5 16v-7"/>`)],
];

// `section`: a section to open (#/manual/<tab>/<section>, e.g. from a chart's "Based on …").
async function renderManual(tab, section) {
  if (tab === "kinds") tab = "types"; // old link
  tab = MANUAL_TABS.some(([k]) => k === tab) ? tab : "types";
  MAN_MISSING.clear();
  const sections = tab === "effect" ? manualEffect() : tab === "weather" ? manualWeather() : tab === "fitness" ? manualFitness()
    : tab === "next" ? manualNext() : tab === "charts" ? manualCharts() : manualTypes();
  const cols = sections.length <= 4 ? sections.length : Math.ceil(sections.length / 2);
  view.innerHTML = `${pageHead("Manual", "", switchHtml("tab", MANUAL_TABS.map(([k, l, icon]) => [k, `${icon}<span>${l}</span>`]), tab))}
    <div class="man">
      ${MAN_MISSING.size ? `<div class="card">${state("The server runs an older version than this page, so some numbers are missing. Restart the server.", "warn")}</div>` : ""}
      <div class="card"><h3>Contents</h3><div class="method-steps man-toc" style="--cols:${cols}">${sections.map((s) =>
        `<button type="button" class="method-step" data-goto="${s.id}"><b>${s.title}</b><span>${s.sum}</span></button>`).join("")}</div></div>
      ${sections.map((s) => `<section class="card man-sec" id="m-${s.id}"><h3>${s.title}</h3><div class="man-body">${s.body}</div></section>`).join("")}
    </div>`;
  view.querySelectorAll("[data-switch=tab]").forEach((b) => b.onclick = () => { location.hash = "#/manual/" + b.dataset.value; });
  view.querySelectorAll("[data-goto]").forEach((b) => b.onclick = () => {
    document.getElementById("m-" + b.dataset.goto)?.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  view.querySelectorAll("[data-goto-tab]").forEach((b) => b.onclick = () => { location.hash = "#/manual/" + b.dataset.gotoTab; });
  fitManualTables(view);
  const target = section && document.getElementById("m-" + section);
  if (target) {
    target.scrollIntoView({ block: "start" });
    target.classList.add("man-hit"); // a short highlight: this is the section the link meant
    setTimeout(() => target.classList.remove("man-hit"), 1600);
  }
}

// Fitted tables: when a table's text fits on one line per cell, every column keeps its natural
// width and only the last column takes the rest (the columns stay at the left). When it does not
// fit, the text columns share the width and wrap. Measured again when the window is resized.
function fitManualTables(root) {
  for (const t of root.querySelectorAll("table.man-fit")) {
    const all = [...t.rows].flatMap((r) => [...r.cells]);
    all.forEach((c) => { c.style.width = ""; });
    t.style.width = "max-content";
    const natural = t.offsetWidth, avail = t.parentElement.clientWidth;
    const widths = [...t.rows[0].cells].map((c) => c.offsetWidth), last = widths.length - 1;
    t.style.width = "";
    // every cell of a column gets the width (the fit class sets one on each cell)
    if (natural <= avail) all.forEach((c) => { c.style.width = c.cellIndex === last ? "auto" : `${widths[c.cellIndex]}px`; });
  }
}
let manualFitTimer = null;
addEventListener("resize", () => {
  clearTimeout(manualFitTimer);
  manualFitTimer = setTimeout(() => { const m = document.querySelector(".man"); if (m) fitManualTables(m); }, 150);
});

// Rule values from the server; a value the server does not send (it runs older code than this
// page) is noted, and the page says so at the top instead of quietly printing NaN.
const MAN_MISSING = new Set();
const manRules = (raw) => new Proxy(raw || {}, {
  get: (t, k) => {
    if (typeof k === "string" && !(k in t)) MAN_MISSING.add(k);
    return t[k];
  },
});

// ---- building blocks ----
const mPct = (x) => `${num(Math.round(x * 100))} %`;
const mX = (x) => `${num(x, Number.isInteger(x) ? 0 : Number.isInteger(x * 10) ? 1 : 2)}×`;
const mMin = (s) => `${num(s / 60)} min`;
const mType = (k) => `<b>${esc(workoutLabel(k))}</b>`;
const mTypes = (keys) => keys.map((k) => esc(workoutLabel(k))).join(", ");
const mLink = (id, text) => `<button type="button" class="man-link" data-goto="${id}">${text}</button>`;
// `widths`: column widths in %, the same for tables that sit under each other; or per column
// "fit" (as wide as its content, one line) / "*" (the rest): the columns sit at the left and
// the row lines still run across the card.
const mTable = (head, rows, widths) => {
  const fit = widths?.some((w) => typeof w === "string");
  const cls = (i) => (fit && widths[i] === "fit" ? ' class="fit"' : "");
  return `<div class="man-table"><table class="data${fit ? " man-fit" : ""}">${widths && !fit ? `<colgroup>${widths.map((w) => `<col style="width:${w}%">`).join("")}</colgroup>` : ""}${head.some(Boolean) ? `<thead><tr>${head.map((h, i) => `<th${cls(i)}>${h}</th>`).join("")}</tr></thead>` : ""}
  <tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td${cls(i)}>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
};
// Grey tiles, like the Fitness method steps: [title, text].
const mTiles = (tiles) => `<div class="method-steps man-tiles" style="--cols:${tiles.length}">${tiles.map(([t, x]) =>
  `<div class="method-step"><b>${t}</b><span>${x}</span></div>`).join("")}</div>`;
// Rules or steps in order: [name, text] as a standard two-column table, numbered; the name
// column as wide as its content, the text takes the rest.
const mRows = (rows, head = ["", ""]) => mTable(head, rows.map(([n, x], i) => [`<span class="man-n">${i + 1}</span><b>${n}</b>`, x]), ["fit", "*"]);
const mTerms = (terms) => mTable(["Term", "Meaning"], terms.map(([t, d]) => [`<b>${t}</b>`, d]), ["fit", "*"]);
const mPanel = (title) => `<div class="panel-title man-panel">${title}</div>`;
// The study a section is based on (the charts' "Based on …" opens its section): [label, text] rows.
const mDoi = (doi, text) => `<a class="man-link" href="https://doi.org/${doi}" target="_blank" rel="noopener">${text}</a>`;
const mSource = (rows) => `${mPanel("Source")}${mTable(["", ""], rows.map(([l, t]) => [`<b>${l}</b>`, t]), ["fit", "*"])}`;

// What each training type is and does — the same words everywhere.
const TYPE_TEXT = {
  easy: ["A steady session at a comfortable effort, below tempo.",
    "Builds the aerobic base: more capillaries and mitochondria, better fat use, a stronger heart. Low fatigue, so it carries most of the weekly volume.",
    "Next day anything"],
  long: ["Clearly longer than your usual session of the sport, mostly easy.",
    "Endurance and fatigue resistance: larger glycogen stores, better fat use late in the session, tendons and muscles used to the duration.",
    "1–2 easy days"],
  tempo: ["A sustained, “comfortably hard” effort around the threshold.",
    "Raises the lactate threshold — the pace or power you can hold for a long time — and teaches you to hold it.",
    "About 1 easy day"],
  intervals: ["Repeated hard bouts with easier recoveries in between.",
    "Bouts up to ~2 min: speed and anaerobic capacity; 3–5 min: VO₂max; 8–20 min: threshold. The most fitness — and fatigue — per minute.",
    "1–2 easy days"],
  hills: ["Repeated climbs of the same hill, or a clearly hilly session.",
    "Strength-endurance and power at a high heart rate, with less impact than flat speed work.",
    "1–2 easy days after repeats"],
  race: ["A near-maximal effort for its duration.",
    "The biggest single stimulus and the biggest fatigue: glycogen used up, muscle damage after long races.",
    "Several easy days; weeks after a marathon"],
  commute: ["Everyday movement: walks, hikes, easy rides from A to B.",
    "Adds easy volume and helps recovery; little training stimulus of its own.",
    "None"],
  match: ["A competitive game.", "Repeated sprints, jumps and changes of direction at a high heart rate; close to a race.", "1–2 easy days"],
  training: ["A practice session of the sport.", "Skill and game fitness; the load depends on the drills.", "As the session felt"],
  recreation: ["A casual game.", "Movement and fun; usually light.", "None"],
};
const ENDURANCE_TYPES = ["easy", "long", "tempo", "intervals", "hills", "race", "commute"];
const GAME_TYPES = ["match", "training", "recreation"];
const typeRows = (keys) => keys.map((k) => [mType(k), ...TYPE_TEXT[k].slice(0, 2), `<span class="man-nowrap">${TYPE_TEXT[k][2]}</span>`]);

function manualTypes() {
  const R = manRules(TYPES?.workout_rules);
  const F = TYPES?.workout_families || [];
  const C = TYPES?.workout_channels || {};
  const detected = F.filter((f) => f.auto && f.key !== "foot");
  const foot = F.find((f) => f.key === "foot");
  const games = F.filter((f) => !f.auto);
  const labels = (fs) => fs.flatMap((f) => f.types).map((t) => typeLabel(t)).filter((l) => !/sport$/i.test(l));
  const some = (fs, n) => { const all = labels(fs); return esc(all.slice(0, n).join(", ")) + (all.length > n ? " and more" : ""); };

  return [
    {
      id: "what", title: "What a training type is", sum: "One word for the kind of session",
      body: `<p>Every activity gets one word for the kind of session it was. It is shown in the activity's tiles and can be changed in its Edit panel; statistics count sessions by it.</p>
        ${mTiles([
          ["Endurance sports — detected", [detected.length ? `${esc(detected.map((f) => f.en).join(", "))}.` : "",
            `${mTypes(ENDURANCE_TYPES)}.`, foot ? `${esc(foot.en)} are always Commute.` : ""].filter(Boolean).join(" ")],
          ["Team and racket sports — detected", [games.length ? `${some(games, 6)}.` : "", `${mTypes(GAME_TYPES)}.`,
            "From the heart rate over the whole game."].filter(Boolean).join(" ")],
          ["Everything else — none", "Strength, yoga, climbing, motor sports, multisport and the rest."],
        ])}`,
    },
    {
      id: "types", title: "The training types", sum: "What each does to you and the recovery",
      body: `${mTable(["Type", "What it is", "What it does", "Recovery"], typeRows(ENDURANCE_TYPES), ["fit", "*", "*", "fit"])}
        ${mPanel("Team and racket sports")}${mTable(["Type", "What it is", "What it does", "Recovery"], typeRows(GAME_TYPES), ["fit", "*", "*", "fit"])}`,
    },
    {
      id: "sports", title: "Sports and their settings", sum: "Families, threshold HR share, Long and Hilly",
      body: `<p>Threshold HR is the share of your threshold heart rate the sport uses when the watch has no threshold of the sport's own: on a bike or in water the heart rate runs lower. The sport's own threshold from the watch is used as it is. Long from is the shortest Long session; it must also be ${mX(R.long_median)} your usual length of the sport.</p>
        ${mTable(["Family", "Sports", "Training types", "Threshold HR", "Long from", "Hilly from"], F.map((f) => {
          const measured = f.auto && f.key !== "foot";
          return [`<b>${esc(f.en)}</b>`, esc(f.types.map((t) => typeLabel(t)).join(", ")), mTypes(f.kinds),
            measured ? mPct(f.lthr_share) : "–", measured ? `${num(f.long_min)} min` : "–",
            f.hills ? `${num(f.hills[0])} m/km, ${num(f.hills[1])} m` : "–"];
        }), ["fit", "*", "*", "fit", "fit", "fit"])}`,
    },
    {
      id: "rules", title: "How the type is detected", sum: "The rules in order; the first that fits",
      body: `<p>The first rule that fits gives the type; a type the sport does not have is skipped. Everything is measured against you — your threshold heart rate, your FTP, your own usual sessions (${mLink("you", "Relative to you")}).</p>
        ${mRows([
          ["Commute", "Walks and hikes, always."],
          ["Intervals", `Repeated hard bouts with real recoveries (${mLink("intervals", "Intervals in detail")}). The same climb repeated ${num(R.hill_repeats)}+ times is Hills.`],
          ["Race", `≥ ${mPct(R.race_share)} of the time at ≥ ${mPct(R.race_hr)} of threshold HR, in every sport (no heart rate: never a race); rides with power also an intensity (weighted power ÷ FTP) of ${num(R.race_if, 2)}+. And ≥ ${mPct(R.race_best)} of your best intensity for a similar duration (±${mPct(R.race_peer_range)}, last ${num(R.race_days)} days), and ${mX(R.race_typical)} your typical, with few stops (elapsed at most ${mX(R.race_stops)} the timer time). A hot treadmill run has the heart rate of a race, not the performance.`],
          ["Hills", "As much climbing per kilometre as the sport's Hilly from."],
          ["Long", `${mX(R.long_median)} your median time of the sport and at least its Long from.`],
          ["Tempo", `≥ ${mPct(R.tempo_share)} of the time at ≥ ${mPct(R.tempo_hr)} of threshold HR with one ${num(R.tempo_block_min)}+ min stretch (dips up to a minute), or ≥ ${mPct(R.tempo_share_any)} in any stretches. Rides with power also: 30 s power at ≥ ${mPct(R.tempo_ftp)} of FTP for ${mPct(R.tempo_ftp_share)} of the time with a ${num(R.tempo_ftp_block_min)}+ min stretch.`],
          ["Commute", `Easy rides and skates — under ${mPct(R.commute_hr_share)} of the time at tempo or harder, intensity under ${num(R.commute_if, 2)} — shorter than ${num(R.commute_min)} min or ending ${num(R.commute_ab_m / 1000)}+ km from the start.`],
          ["Easy", "Everything else."],
        ], ["Type", "Endurance sports — the first that fits"])}
        ${mRows([
          ["Match", `≥ ${mPct(R.game_match_share)} of the game at ≥ ${mPct(R.game_hard_hr)} of threshold HR.`],
          ["Recreation", `Average heart rate under ${mPct(R.game_easy_avg)} of threshold HR.`],
          ["Training", "Everything else."],
        ], ["Type", "Team and racket sports — heart rate over the whole game, pauses included"])}`,
    },
    {
      id: "intervals", title: "Intervals in detail", sum: "Signal per sport and the checks",
      body: `<p>Detection uses the fastest-reacting signal the activity has. Heart rate comes last: it follows the effort 30–60 s late, so it only shows long bouts.</p>
        ${mTable(["Signal", "Used for", "Smoothing", "Bout vs recovery", "Shortest bout", "Shortest recovery"],
          [["power", "Power (bike)", "Cycling with a power meter"], ["rpower", "Power (other)", "Running power, rowing and ski machines"],
            ["speed", "Speed", "Runs without power (grade-adjusted on hilly runs), skating, paddling, skiing"],
            ["swim", "Pool laps", "Pool swims: speed from the laps, rests at the wall"],
            ["epower", "Estimated power", "Rides without a power meter"], ["hr", "Heart rate", "Machines without power"]]
            .filter(([k]) => C[k]).map(([k, name, use]) => [`<b>${name}</b>`, use, `${num(C[k].smooth)} s`,
              C[k].ratio ? `≥ ${mX(C[k].ratio)}` : `+${mPct(C[k].diff)} of threshold HR`, `${num(C[k].min_work)} s`, `${num(C[k].min_rec)} s`]),
          ["fit", "*", "fit", "fit", "fit", "fit"])}
        ${mRows([
          ["Bouts", "The smoothed signal is split into a hard and an easy level; a bout starts above the split and ends below it, so small wobbles do not cut it."],
          ["Cycles", `Both bouts above the recovery between them by the factor in the table; the recovery at most ${mX(R.iv_max_rest_x)} the longer bout + 3 min; a bout at most ~6× its recovery (pool 12×) — 10 min on, 1 off is a steady session with a break.`],
          ["Enough", `${num(R.iv_bouts)}+ bouts in a row, or 2 of ${mMin(R.iv_long_bout_s)}+ (2 × 20 min); ${mMin(R.iv_work_s)}+ of work (bikes ${mMin(R.iv_work_ride_s)}).`],
          ["Hard for you", `${mX(R.iv_typical)} your typical power or speed (pool ${mX(R.iv_typical_swim)}) — otherwise it is your normal pace with traffic lights. With FTP: bike ≥ ${mPct(R.iv_ftp_ride)}, running power ≥ ${mPct(R.iv_ftp_run)}; without: heart rate at the end of the bouts ≥ ${mPct(R.iv_hr_peak)} of threshold HR.`],
          ["Real recoveries", `Heart rate falls by ≥ ${mPct(R.iv_hr_drop)} of threshold HR (estimated power, heart rate alone ${mPct(R.iv_hr_drop_strict)}); in a race with surges it stays up. Not checked in the pool: wrist heart rate under water is unreliable.`],
          ["Alike", `Lengths within ${mX(R.iv_alike_len)}, intensity varying by ${mPct(R.iv_alike_cv)} at most. Bike bouts under ${num(R.iv_short_bike_s)} s only above ${mPct(R.iv_short_bike_ftp)} of FTP, longer ones above ${mPct(R.iv_bike_ftp)}. Estimated power: heart rate climbs through each bout (+${mPct(R.iv_est_rise)}), recoveries ridden (${mPct(R.iv_est_ridden)} in motion).`],
          ["Not the hill", `A bout steeper than ${mPct(R.iv_hill)} (bikes ${mPct(R.iv_hill_ride)}), or that much steeper than its recoveries, is the terrain and does not count. ${num(R.hill_repeats)}+ of them starting within ${num(R.hill_same_m)} m of each other: Hills.`],
        ], ["Check", "All must pass"])}`,
    },
    {
      id: "you", title: "Relative to you", sum: "Threshold HR, FTP, typical, best",
      body: mTiles([
        ["Threshold HR", "From Settings › People, else what the watch had set, else 90 % of your maximum heart rate. Each sport uses its share."],
        ["FTP", "Per sport: rides the cycling FTP, runs the running-power FTP. A ride without one borrows the nearest ride's. Edit corrects it per activity."],
        ["Typical", "The median of your own activities of the family: power and speed while in motion, estimated power, time."],
        ["Best", `Your highest intensity (power, else speed) in activities of the family ±${mPct(R.race_peer_range)} as long, within ${num(R.race_days)} days.`],
      ]),
    },
    {
      id: "change", title: "Changing the training type", sum: "Edit › Training type; kept",
      body: `<p>Edit › Training type: Automatic (the detected type is named next to it) or one of the types of the sport; team and racket sports start as Not set. Your choice is kept through a new import and through detection running again. Detection runs after each import for new activities, and when the activity's type, its FTP or your thresholds change.</p>`,
    },
    {
      id: "terms", title: "Terms", sum: "LTHR, FTP, weighted power and more",
      body: mTerms([
        ["Threshold heart rate (LTHR)", "The heart rate you can hold for about an hour of hard effort."],
        ["FTP", "Functional threshold power: the power you can hold for about an hour."],
        ["Weighted power, intensity", "Weighted power: the steady power that would cost the same as the actual, varying power (4th-power mean of the 30 s average). Intensity = weighted power ÷ FTP."],
        ["Grade-adjusted speed", "Running speed corrected for the slope by the energy cost of running up and down (Minetti)."],
        ["Estimated power", "Cycling power from speed, slope and acceleration with a typical rider and bike; no wind, no drafting. Used for the shape of a session only, never against FTP."],
        ["Bout, recovery", "A hard stretch of an interval session and the easier stretch after it."],
      ]),
    },
    {
      id: "source", title: "Where it comes from", sum: "Trailbook's own rules, not a study",
      body: mSource([
        ["Rules", "Trailbook's own rules, not a study: the limits are round numbers relative to your threshold heart rate, FTP and your own typical sessions. The names are the usual coaching words."],
        ["Grade-adjusted speed", `Minetti, Moia, Roi, Susta & Ferretti (2002). <i>Energy cost of walking and running at extreme uphill and downhill slopes.</i> Journal of Applied Physiology 93: 1039–1046 (${mDoi("10.1152/japplphysiol.01177.2001", "article")}).`],
      ]),
    },
  ];
}

// Garmin's training effect (Garmin Connect data, not in FIT files).
const TE_SCALE = [
  ["0,0–0,9", "No benefit", "Did not challenge this side of your fitness."],
  ["1,0–1,9", "Minor benefit", "A light stimulus; good for recovery days."],
  ["2,0–2,9", "Maintaining", "Keeps your fitness; most easy training sits here."],
  ["3,0–3,9", "Improving", "Improves fitness when repeated 2–4 times a week with recovery."],
  ["4,0–4,9", "Highly improving", "A strong stimulus; 1–2 a week are enough."],
  ["5,0", "Overreaching", "More than the body turns into fitness right away; fine before a rest, harmful when frequent."],
];
const TE_BENEFITS = [
  ["Recovery", "RECOVERY", "Very light activity that helps recovery.", "Short, very easy session"],
  ["Base", "AEROBIC_BASE", "Aerobic endurance and fat use at a low intensity.", "Easy or long session"],
  ["Tempo", "TEMPO", "Efficiency at a moderate, steady intensity.", "Tempo run, steady ride"],
  ["Threshold", "LACTATE_THRESHOLD", "Long stretches near the lactate threshold.", "Threshold intervals, 10 km race"],
  ["VO2 Max", "VO2MAX", "Repeated efforts near the maximum aerobic capacity.", "3–5 min intervals, 5 km race"],
  ["Anaerobic", "ANAEROBIC_CAPACITY", "Short, very hard efforts above the aerobic maximum.", "30 s – 2 min repeats"],
  ["Sprint", "SPEED", "Sprints of a few seconds at maximum speed or power.", "Strides, 10 s sprints"],
];

function manualEffect() {
  return [
    {
      id: "what", title: "What training effect is", sum: "Garmin's estimate of what a session did",
      body: `<p>Garmin computes it on the watch during the activity from your heart rate (and speed or power) and your fitness profile — VO₂max, maximum heart rate, activity class. It is relative to you: as you get fitter, the same session gives a lower number.</p>
        ${mTiles([
          ["Aerobic, 0–5", "The effect on endurance: how much load the whole session accumulated."],
          ["Anaerobic, 0–5", "The effect on short, very hard efforts: how much of the session was above your aerobic maximum."],
          ["Primary benefit", "The one thing the session trained most: Base, Tempo, Threshold…"],
          ["Source", "Garmin Connect only — not in the activity file. Activities from a folder or a ZIP have it once matched with Connect."],
        ])}
        ${mSource([
          ["Method", "Garmin (Firstbeat Analytics): EPOC — the extra oxygen the body uses after exercise — estimated from heart rate and turned into the 0–5 scale. A company method described in white papers, not an open study."],
          ["Read more", `<a class="man-link" href="https://www.firstbeat.com/en/science-and-physiology/epoc-and-training-effect/" target="_blank" rel="noopener">EPOC and training effect</a> (Firstbeat).`],
        ])}`,
    },
    {
      id: "scale", title: "The scale", sum: "No benefit to Overreaching",
      body: `<p>Aerobic and anaerobic use the same scale and the same words.</p>
        ${mTable(["Value", "Garmin says", "What it means"], TE_SCALE.map(([v, w, m]) => [`<b class="man-nowrap">${v}</b>`, w, m]), ["fit", "fit", "*"])}`,
    },
    {
      id: "benefit", title: "Primary benefit", sum: "Seven labels and their codes",
      body: `<p>Garmin picks it from how the effort was spread over the heart rate (and power or speed) zones and from the two numbers. Without heart rate, or for a very short session, there is none (UNKNOWN).</p>
        ${mTable(["Benefit", "Code in the data", "What the session trained", "Typical session"], TE_BENEFITS.map(([b, c, w, t]) => [`<b>${b}</b>`, `<code>${c}</code>`, w, t]), ["fit", "fit", "*", "*"])}`,
    },
    {
      id: "read", title: "How to read it", sum: "Examples and what to compare",
      body: `${mTable(["Reading", "Means"], [
          ["Base · aer 3,1 · an 0,3", "A steady session that improved endurance and did not touch the anaerobic side."],
          ["VO2 Max · aer 4,5 · an 2,8", "Hard intervals: a strong aerobic stimulus with a noticeable anaerobic part."],
          ["Anaerobic · aer 2,4 · an 3,6", "Short repeats with long rests: little endurance, a lot of anaerobic work."],
          ["Threshold · aer 5,0 · an 1,2", "A race or a very long day: overreaching. Plan easy days after it."],
        ].map(([r, m]) => [`<b>${r}</b>`, m]), ["fit", "*"])}
        <p>Compare similar sessions over weeks: when the same session gives a lower aerobic number, you got fitter. A week of a few sessions at 3–4 and the rest around 2 is a common balance.</p>`,
    },
    {
      id: "types", title: "Training effect and training type", sum: "What a session was vs what it did",
      body: `<p>The <button type="button" class="man-link" data-goto-tab="types">training type</button> is what the session was — its structure, worked out by Trailbook from the recording. Training effect is what it did to you, estimated by Garmin. When they disagree both can be right: a long easy ride on a hot day can be Long with an aerobic effect of 4,5.</p>
        ${mTable(["Training type", "Usual primary benefit", "Usual aerobic effect"],
          [["easy", "Recovery, Base", "2–3"], ["long", "Base, Tempo", "3–5"], ["tempo", "Tempo, Threshold", "3–4"],
            ["intervals", "Threshold, VO2 Max, Anaerobic", "3–5, anaerobic 2+"], ["hills", "Tempo, VO2 Max, Anaerobic", "3–4"],
            ["race", "Threshold, VO2 Max", "4–5"], ["commute", "Recovery, Base", "0–2"]].map(([k, b, t]) => [mType(k), b, t]),
          ["fit", "fit", "*"])}`,
    },
    {
      id: "where", title: "Where you see it", sum: "The Effect tile",
      body: "<p>The Effect tile on the activity page shows the primary benefit and the aerobic and anaerobic numbers. Hovering it shows what the scale means and the list of benefits.</p>",
    },
  ];
}

// Weather help: the meter in the segment tables and on the activity map. The weights come
// from HELP_PROFILES (segments.js), the same values the meter is computed with.
function manualWeather() {
  const R = HELP_PROFILES.ride, U = HELP_PROFILES.run;
  // shortest form, real minus: 0,1 · 0,035 · −3
  const d = (v) => `${v < 0 ? "−" : ""}${num(Math.abs(v), (String(Math.abs(v)).split(".")[1] || "").length)}`;
  const runEx = 20 * U.wind - Math.min(U.tempMax, (22 - U.hi) * U.heat);
  return [
    {
      id: "what", title: "What it shows", sum: "Did the weather help or hold back",
      body: mTiles([
        ["Where", "Weather column of the segment tables (per effort, on the segment), and under the weather on an activity's map (whole route)."],
        ["The meter", "From the middle axis: right and green = helped, left and orange to red = held back. A full half is 15 points."],
        ["On hover", "This case's breakdown: wind, wind both ways, temperature, rain, each with its points, and the sum."],
        ["Weather", "Open-Meteo, hourly model values for the area (~10 km) of the activity's start. One set per activity."],
      ]),
    },
    {
      id: "sports", title: "Which activities", sum: "Rides and runs outdoors",
      body: mTable(["Activity", "Meter", "Weather in the table"], [
        ["<b>Rides outdoors</b> — road, gravel, MTB, e-bike…", "Ride weights", "Yes"],
        ["<b>Runs outdoors</b> — road, trail…", "Run weights", "Yes"],
        ["<b>Indoor and virtual</b> — trainer, Zwift, treadmill…", "No", "Empty: outdoor weather does not apply"],
        ["<b>Other sports</b>", "No", "Yes"],
      ], ["fit", "fit", "*"]),
    },
    {
      id: "how", title: "How it is counted", sum: "Four parts, summed",
      body: `<p>Points: 1 point ≈ 1 km/h of tailwind on a bike. W, L, the range and the rest are the sport's ${mLink("weights", "weights")}.</p>
        ${mRows([
          ["Wind along", "Each piece of the line (the segment in the riding direction, ⇄ reversed; or the whole route) counts by its length: tailwind + , headwind − , crosswind 0. Average × wind speed × W. A loop or an out-and-back cancels out by itself."],
          ["Wind both ways", "Headwind parts take longer than tailwind parts save, so a loop is not quite neutral. The share of the line that cancels out × wind speed × L, at most L max."],
          ["Temperature", "Outside the comfortable range: per °C below × cold, per °C above × heat, at most T max."],
          ["Rain or snow", "The worst one: snow, thunderstorm, rain ≥ 3 mm, rain ≥ 0,5 mm."],
        ])}
        ${mPanel("The sum")}${mTable(["Points", "Says", "Meter"], [
          ["≥ 10", "Helped a lot", "Dark green"], ["4 to 10", "Helped", "Green"], ["1,5 to 4", "Helped a little", "Light green"],
          ["−1,5 to 1,5", "About neutral", "Grey"], ["−4 to −1,5", "Held back a little", "Light orange"],
          ["−10 to −4", "Held back", "Orange"], ["≤ −10", "Held back a lot", "Red"]].map(([a, b, c]) => [`<b class="man-nowrap">${a}</b>`, b, c]), ["fit", "fit", "*"])}`,
    },
    {
      id: "weights", title: "Weights per sport", sum: "Ride vs run",
      body: mTable(["", "Ride", "Run", "Why"], [
        ["<b>Wind W</b>", d(R.wind), d(U.wind), "A runner is slower: the same wind changes the drag far less."],
        ["<b>Both ways L / L max</b>", `${d(R.loop)} per km/h / ${d(R.loopMax)}`, `${d(U.loop)} per km/h / ${d(U.loopMax)}`, "Scaled like the wind."],
        ["<b>Comfortable</b>", `${R.lo}–${R.hi} °C`, `${U.lo}–${U.hi} °C`, "Running makes more heat and cools less by airflow."],
        ["<b>Cold / heat per °C</b>", `${d(R.cold)} / ${d(R.heat)}`, `${d(U.cold)} / ${d(U.heat)}`, "Wind chill hurts at bike speed; heat hurts a runner more."],
        ["<b>T max</b>", d(R.tempMax), d(U.tempMax), ""],
        ["<b>Rain ≥ 0,5 / ≥ 3 mm</b>", `${d(R.rain)} / ${d(R.rainHeavy)}`, `${d(U.rain)} / ${d(U.rainHeavy)}`, "Slippery roads and corners on a bike; a runner mostly gets wet."],
        ["<b>Snow / storm</b>", `${d(R.snow)} / ${d(R.storm)}`, `${d(U.snow)} / ${d(U.storm)}`, ""],
      ], ["fit", "fit", "fit", "*"]),
    },
    {
      id: "examples", title: "Examples", sum: "Wind 20 km/h from the south",
      body: mTable(["Case", "Points"], [
        ["Ride, straight north, 18 °C, dry", "+20 · helped a lot"],
        ["The same, ridden south", "−20 · held back a lot"],
        [`Ride, closed loop, 18 °C, dry`, `${signed(-Math.min(R.loopMax, R.loop * 20))} · held back a little`],
        [`Run, straight north, 22 °C, dry`, `+${num(runEx, 1)} · ${runEx >= 4 ? "helped" : "helped a little"}`],
      ].map(([a, b]) => [a, `<b class="man-nowrap">${b}</b>`]), ["fit", "*"]),
    },
    {
      id: "limits", title: "Limits", sum: "A rule of thumb",
      body: mTiles([
        ["Model, not the street", "Trees, buildings and valleys change the wind you feel; gusts are not in it."],
        ["10 m high", "The wind is the model's 10 m value; near the ground it is weaker."],
        ["One hour", "The weather of the start's hour, not the hour of each effort."],
        ["Ranking, not a correction", "The points rank conditions; they are not seconds to add or take away."],
      ]),
    },
  ];
}

// Fitness: training load per activity and the fitness model. The numbers come from the server
// (/api/types: fitness_rules) and from the zones the Fitness charts draw (FORM_ZONES,
// RAMP_ZONES in training.js).
function manualFitness() {
  const R = TYPES?.fitness_rules || {};
  const ctl = R.ctl_days ?? 42, atl = R.atl_days ?? 7;
  const k = (days) => `${num((1 - Math.exp(-1 / days)) * 100, 2)} %`;
  const n = (v) => `${v < 0 ? "−" : ""}${num(Math.abs(v))}`; // real minus
  const range = (lo, hi) => (lo === -Infinity ? `below ${n(hi)}` : hi === Infinity ? `above ${n(lo)}` : `${n(lo)} to ${n(hi)}`);
  const FORM_TEXT = {
    Detraining: "Long rest: fitness is falling.",
    Fresh: "Rested. The zone to race in.",
    Neutral: "Little stimulus: fitness is kept, not built.",
    Productive: "Training load that builds fitness.",
    Overreaching: "More than you recover from. Plan easy days.",
  };
  const RAMP_TEXT = { "Too fast": "Risk of overload and injury.", Building: "Sustainable growth.", "Losing fitness": "Less training than before." };
  const zone = (name, color) => `<span class="man-zone"><i style="background:${color}"></i><b>${name}</b></span>`;
  return [
    {
      id: "what", title: "What the charts show", sum: "Load, fitness, fatigue, form",
      body: mTiles([
        ["Load", "Per activity, no unit: one hour at your threshold = 100. An easy hour is about 50, a hard race hour 100+."],
        ["Fitness (CTL)", `Average of the daily load over ~${num(ctl)} days. Grows slowly with steady training.`],
        ["Fatigue (ATL)", `Average of the daily load over ~${num(atl)} days. Jumps after every hard day.`],
        ["Form (TSB)", "Yesterday's fitness − fatigue. Positive = rested, negative = tired."],
      ]),
    },
    {
      id: "load", title: "Load per activity", sum: "Power, running pace or heart rate",
      body: `<p>Every sport counts. Each activity uses the first method from the top it has the data for; hours = the timer time.</p>
        ${mTable(["Method", "Load", "Activities"], [
          ["<b>Power</b>", "Load = hours × intensity² × 100, intensity = weighted power ÷ FTP", `A power stream covering at least ${mPct(R.power_min_share ?? 0.75)} of the timer time and an FTP: rides (cycling FTP) and runs with running power (running FTP) from the watch; any sport with your FTP. Less power: the next method; with no other, the measured power counts for the whole time.`],
          ["<b>Running pace</b>", "The same, intensity = average speed ÷ threshold speed", "Outdoor runs, with a threshold pace set by you."],
          ["<b>Heart rate</b>", "TRIMP per second, 1 hour at threshold HR = 100", "Any sport with heart rate; without a stream, the average HR over the timer time."],
          ["<b>No load</b>", "–", "No power and no heart rate (e.g. strength without a strap): in totals, not in fitness."],
        ], ["fit", "fit", "*"])}
        ${mPanel("Heart rate in detail")}
        <p>Each second: HRr = (HR − resting) ÷ (HR max − resting), weight = HRr × 0,64 × e<sup>1,92 × HRr</sup> for men, HRr × 0,86 × e<sup>1,67 × HRr</sup> for women (Banister; sex in Settings › People, not set: men's). The weights are summed and divided by one hour at threshold HR. Hard minutes weigh more than easy ones; at least one minute of heart rate is needed. Timer time without samples (sparse recording, a strap that dropped out) counts at the activity's average heart rate.</p>
        ${mSource([
          ["Study", `Morton, Fitz-Clarke & Banister (1990). <i>Modeling human performance in running.</i> Journal of Applied Physiology 69: 1171–1177 (${mDoi("10.1152/jappl.1990.69.3.1171", "abstract")}).`],
          ["Trailbook takes", "The heart rate weights for men and women."],
        ])}`,
    },
    {
      id: "model", title: "Fitness, fatigue and form", sum: `${num(ctl)} and ${num(atl)} days, form from yesterday`,
      body: `${mTable(["Value", "Each day", "Reads"], [
          ["<b>Daily load</b>", "Sum of the day's activities (local date); a day without training = 0.", "–"],
          ["<b>Fitness</b>", `Fitness + (daily load − fitness) × ${k(ctl)}`, "The load you are used to."],
          ["<b>Fatigue</b>", `Fatigue + (daily load − fatigue) × ${k(atl)}`, "The load of the last days."],
          ["<b>Form</b>", "Yesterday's fitness − yesterday's fatigue", "How fresh you start the day."],
          ["<b>Ramp rate</b>", "Fitness − fitness 7 days ago", "How fast fitness grows (Summary)."],
        ], ["fit", "fit", "*"])}
        <p>Both averages start at 0 on the first day with a load, so the first ~6 weeks show less fitness than you have. Changing a threshold recomputes every activity.</p>
        ${mSource([
          ["Study", "Banister, Calvert, Savage & Bach (1975). <i>A systems model of training for athletic performance.</i> Australian Journal of Sports Medicine 7: 57–61."],
          ["Trailbook takes", `Fitness and fatigue as decaying sums of the daily load, over ${num(ctl)} and ${num(atl)} days (the usual fixed form, not fitted to you).`],
          ["Free to read", `Clarke & Skiba (2013), Advances in Physiology Education 37: 134–152 (${mDoi("10.1152/advan.00078.2011", "article")}).`],
        ])}`,
    },
    {
      id: "zones", title: "Form and ramp zones", sum: "Where you are and what it means",
      body: `${mTable(["Form", "Value", "Means"], FORM_ZONES.map(([lo, hi, n, c]) => [zone(n, c), range(lo, hi), FORM_TEXT[n] || ""]), ["fit", "fit", "*"])}
        ${mPanel("Ramp rate")}${mTable(["Ramp", "Fitness per 7 days", "Means"], RAMP_ZONES.map(([lo, hi, n, c]) => [zone(n, c), range(lo, hi), RAMP_TEXT[n] || ""]), ["fit", "fit", "*"])}
        ${mSource([
          ["Study", "Banister, Calvert, Savage & Bach (1975). <i>A systems model of training for athletic performance.</i> Australian Journal of Sports Medicine 7: 57–61."],
          ["Trailbook takes", "Form = yesterday's fitness − yesterday's fatigue."],
          ["Zone limits", `After Joe Friel's coaching practice (${[...new Set(FORM_ZONES.map(([lo]) => lo).filter(Number.isFinite))].sort((a, b) => a - b).map(n).join(", ")}), not a study.`],
        ])}`,
    },
    {
      id: "monotony", title: "Monotony and strain", sum: "How alike your days were, and the load with it",
      body: `<p>Monotony says how alike your training days were in the last 7: easy and hard days mixed, or every day the same. Strain is the load of those 7 days weighted by it. Fitness › Monotony and strain shows both for every day; rest days count as 0.</p>
        ${mTable(["You see", "It means"], [
          [`<b>monotony ${num(1.2, 1)}</b>`, "Easy, hard and rest days mixed: the body gets time to adapt."],
          [`<b>monotony ${num(2.3, 1)}</b>`, "Every day alike, often without a rest day: add easy or rest days, even when each day feels fine."],
          [`<b>monotony ${num(4, 1)}</b>`, "The top of the scale: 7 days with exactly the same load (or no spread at all)."],
          ["<b>strain near Max strain</b>", "Your heaviest 7 days of the period: much load and little variety. The study tied illness to such peaks, each athlete at their own level."],
          ["<b>both low</b>", "A light week, or a week of rest."],
        ], ["fit", "*"])}
        ${mTable(["Value", "How"], [
          ["<b>Monotony</b>", "The average daily load of the last 7 days ÷ its standard deviation. Zones: under 1,5 varied, 1,5–2 uniform, over 2 monotonous."],
          ["<b>Strain</b>", "The load of the last 7 days × monotony. No fixed zones: compare it with your own Max strain."],
          ["<b>Days</b>", "Each day with the 6 before it; rest days count as 0; no value for 7 days without any load."],
        ], ["fit", "*"])}
        ${mSource([
          ["Study", `Foster (1998). <i>Monitoring training in athletes with reference to overtraining syndrome.</i> Medicine & Science in Sports & Exercise 30: 1164–1168 (${mDoi("10.1097/00005768-199807000-00023", "abstract")}).`],
          ["Trailbook takes", "Monotony and strain as in the study, over the last 7 days of each day instead of calendar weeks."],
          ["Scale", "The monotony zones (1,5 and 2) are a common coaching rule, not from the study; the study found the strain that matters to be each athlete's own."],
        ])}`,
    },
    {
      id: "durability", title: "Durability", sum: "Heart rate drift in long easy sessions",
      body: `<p>Durability is how well you keep your efficiency late in a long session. The activity page shows it in its tiles, Fitness › Durability over time: for Easy and Long runs, and rides with a power meter (a ride's speed depends too much on the wind), with at least ${num((R.durability_min_s ?? 2700) / 60)} min of moving time with heart rate.</p>
        ${mTable(["You see", "It means"], [
          [`<b>drift ${num(2, 1)} %</b>`, "Heart rate stayed in step with your speed: the second half cost about as much as the first."],
          [`<b>drift ${num(8, 1)} %</b>`, "Each heartbeat gave 8 % less speed in the second half: tiring, heat, too little to drink or eat, or a pace too high for the day."],
          [`<b>drift below 0</b>`, "The second half went easier: a slow start, a tailwind or a pause. Far below (−10 % or less) is often the heart rate reading, not you."],
          [`<b>efficiency ${num(1.47, 2)}</b>`, `${num(1.47, 2)} m/min of grade-adjusted speed per heartbeat, e.g. 220 m/min (4:33 /km) at 150 bpm. Higher than usual in the same kind of session = fitter, or a cooler day.`],
          ["<b>Fitness chart</b>", "A dot is one session, the line the median of the last 5 (the middle value: one odd session does not move it) in the colour of its zone. A line going down over months = more durable; one high dot alone says little."],
        ], ["fit", "*"])}
        ${mTable(["Value", "How"], [
          ["<b>Efficiency</b>", "Runs: grade-adjusted speed (m/min) ÷ heart rate. Rides: weighted power ÷ heart rate. Compare it only between similar sessions."],
          ["<b>Drift</b>", "(Efficiency of the first half − of the second half) ÷ of the first half. Positive: each heartbeat gave less speed or power later on. Lower = more durable."],
          ["<b>Scale</b>", "Drift under 5 % steady, 5–10 % tiring or hot, over 10 % much: a common coaching rule, not from the study. Efficiency has no fixed scale: it depends on the person."],
          ["<b>Seconds</b>", `Moving, with heart rate; the first ${num((R.durability_warmup_s ?? 600) / 60)} min are left out (warm-up), the rest is split into two halves of equal time.`],
        ], ["fit", "*"])}
        <p>Heat raises the drift: compare sessions in similar weather.</p>
        ${mSource([
          ["Study", `Maunder, Seiler, Mildenhall, Kilding & Plews (2021). <i>The importance of 'durability' in the physiological profiling of endurance athletes.</i> Sports Medicine 51: 1619–1628 (${mDoi("10.1007/s40279-021-01459-0", "abstract")}).`],
          ["Trailbook takes", "Durability as the change of efficiency over a long session."],
          ["Measure", "Heart rate drift as the drop of efficiency from the first to the second half: a common way to measure it, not the study's own protocol."],
        ])}`,
    },
    {
      id: "hrr", title: "Heart rate recovery", sum: "How far your heart rate falls in the minute after a work bout",
      body: `<p>After each work bout of an Intervals session, how far your heart rate fell in the next 60 s. The activity page shows the median of the bouts and your usual value in similar sessions. A bigger drop than usual usually means better fitness.</p>
        ${mTable(["You see", "It means"], [
          [`<b>${num(31)} bpm · usual ${num(28)} bpm</b>`, "A faster drop than in your similar sessions: usually fitter."],
          [`<b>${num(22)} bpm · usual ${num(28)} bpm</b>`, "Slower than usual: check the heat, a harder or longer session, or fatigue."],
          ["<b>no similar sessions yet</b>", "Fewer than 3 earlier Intervals sessions of the sport with bouts of a similar length."],
          ["<b>no tile</b>", "Not Intervals, no heart rate, or fewer than 2 bouts with 60 s of rest after them."],
          ["<b>Fitness: the line going up</b>", "Your heart rate falls faster after the bouts than a few weeks ago: usually fitter. Running and cycling are apart; each dot is a session, the line the median of the last 5 (from 3)."],
        ], ["fit", "*"])}
        ${mTable(["Value", "How"], [
          ["<b>Drop</b>", "The heart rate at the end of a work bout minus the heart rate 60 s later, each the average of 5 s."],
          ["<b>Bouts</b>", "The detected work bouts of 60 s or more with at least 60 s before the next one; the value is the median of them (at least 2)."],
          ["<b>Usual</b>", "The median of your last 5 earlier Intervals sessions of the same sport whose bouts were as long within ±30 %; at least 3 of them."],
        ], ["fit", "*"])}
        ${mSource([
          ["Study", `Daanen, Lamberts, Kallen, Jin & Van Meeteren (2012). <i>A Systematic Review on Heart-Rate Recovery to Monitor Changes in Training Status in Athletes.</i> International Journal of Sports Physiology and Performance 7: 251–260 (${mDoi("10.1123/ijspp.7.3.251", "abstract")}).`],
          ["Trailbook takes", "The 60-s drop after each detected work bout, compared only with similar sessions of the same sport: the review names the intensity and duration before it, the heat and age as what makes values hard to compare."],
          ["Scale", "No fixed scale: compare with your own similar sessions."],
        ])}`,
    },
    {
      id: "critical", title: "Critical speed and power", sum: "The border between a pace you can hold and one that tires you fast",
      body: `<p>Critical speed (runs) and critical power (rides) are the border between an effort you can hold for long and one that tires you ever faster. Statistics › Records shows them under the running speed curve and the power curve, from the best efforts of the period in the Time filter: the peak of that period, not today's value; pick a recent period (e.g. 3 months) to come close to it.</p>
        ${mTable(["You see", "It means"], [
          [`<b>Max critical speed 4:28 /km</b>`, "About your 30–60 min race pace: a 10 km near it is hard but even; faster, you tire quickly. A marathon is run slower: starting faster than about 94 % of it often ends in a big slowdown."],
          [`<b>D′ 210 m</b>`, "How far you can go faster than critical speed, e.g. a finishing sprint. It drains above critical speed and refills below."],
          [`<b>Max critical power 265 W</b>`, "About the power of a hard 30–60 min effort; above it you tire quickly."],
          [`<b>W′ ${num(18.4, 1)} kJ</b>`, "The work you can do above critical power: 1 min at 300 W above it uses 18 kJ."],
          ["<b>–</b>", `Too few best efforts in the period: at least ${num(3)} of the distances or durations below.`],
        ], ["fit", "*"])}
        ${mTable(["Value", "How"], [
          ["<b>Model</b>", "Distance = critical speed × time + D′ (rides: work = critical power × time + W′): a straight line fitted to the best efforts (least squares)."],
          ["<b>Runs</b>", "The best 400 m, 1 km, 1 mile and 5 km of the period; at least 3 of them."],
          ["<b>Rides</b>", "The best mean power over 2, 5, 10 and 20 min of the period, outdoor and indoor; at least 3 of them."],
          ["<b>Limits</b>", "Best efforts from training, not all-out tests: when they were not your hardest, the values come out low. A line that makes no sense (D′ or W′ not above 0) shows –."],
        ], ["fit", "*"])}
        ${mSource([
          ["Runs", `Smyth & Muniz-Pumares (2020). <i>Calculation of critical speed from raw training data in recreational marathon runners.</i> Medicine & Science in Sports & Exercise 52: 2637–2645 (${mDoi("10.1249/MSS.0000000000002412", "free to read")}).`],
          ["Rides", `Jones, Vanhatalo, Burnley, Morton & Poole (2010). <i>Critical power: implications for determination of V̇O2max and exercise tolerance.</i> Medicine & Science in Sports & Exercise 42: 1876–1890 (${mDoi("10.1249/MSS.0b013e3181d9cf7f", "abstract")}).`],
          ["Trailbook takes", "Runs: critical speed from the best efforts of training, as the study does (it used 400 m to 5 km). Rides: the same model with the best power of training in place of the tests the review describes: Trailbook's choice."],
        ])}`,
    },
    {
      id: "thresholds", title: "Thresholds", sum: "Yours, the watch, estimates",
      body: `<p>Each value separately, the first source from the top that has it. Set or correct them with the pencil in Settings › People.</p>
        ${mTable(["Source", "Values", "Rule"], [
          ["<b>Yours</b>", "Any", "Settings › People, valid from a date: older activities keep older values. Replaces the watch."],
          ["<b>The watch</b>", "HR max, threshold HR, FTP, resting HR", `What the watch had set for the activity (FIT file); missing: the nearest activity's. FTP only within the sport (${esc((R.ftp_groups || ["ride", "run"]).map((g) => groupLabel(g)).join(", "))}); a running FTP that has always been 200 W, or the same value over 20 runs in half a year, is the watch's default and is left out. One activity's FTP can be corrected in its Edit panel.`],
          ["<b>Estimate</b>", "HR max, resting HR, threshold HR", `HR max = your highest recorded HR (${num(R.hr_max_range?.[0] ?? 100)}–${num(R.hr_max_range?.[1] ?? 230)} bpm); resting HR = ${num(R.default_hr_rest ?? 60)} bpm; threshold HR = ${mPct(R.lthr_share_of_max ?? 0.9)} of HR max.`],
        ], ["fit", "fit", "*"])}
        ${mPanel("The ⚠ next to Fitness")}
        <p>Only when the load can really be off: resting HR is the default or HR max comes from your recordings, not the watch; or a year uses watch values more than ${num(Math.round((R.stale_days ?? 365) / 365))} year away. <i>Use estimate</i> in the editor stops the warning for that value.</p>`,
    },
    {
      id: "terms", title: "Terms", sum: "Load, CTL, ATL, TSB, weighted power",
      body: mTerms([
        ["Load", "The training load of a session; one hour at threshold = 100."],
        ["CTL, ATL, TSB", "Chronic and acute training load and the balance of the two — the usual abbreviations of fitness, fatigue and form."],
        ["Weighted power, intensity", "Weighted power: the steady power that would cost the same as the actual one. Intensity = weighted power ÷ FTP."],
        ["Threshold HR, FTP", "The heart rate and the power you can hold for about an hour."],
        ["HR max, resting HR", "Your highest and your lowest heart rate; the range the heart rate load is measured in."],
        ["TRIMP", "Training impulse: time weighted by how high the heart rate is."],
      ]),
    },
  ];
}

// Activity charts: the small charts of Activities › Charts. The numbers come from the server
// (/api/types: tile_chart_rules, the values tilechart.py draws with) and from TILE_CLIMB
// (preview.js) for the climbs on Hills tiles.
function manualCharts() {
  const R = manRules(TYPES?.tile_chart_rules);
  const share = (k) => R.block_share?.[k] ?? R.default_share;
  const part = (x) => `1/${num(Math.round(1 / x))} of the time`;
  return [
    {
      id: "what", title: "What the tiles show", sum: "One small chart per activity",
      body: mTiles([
        ["Where", "Activities › Charts: smaller tiles than Tiles, one more per row, a chart instead of the map."],
        ["One kind per type", "The chart follows the activity's training type: what matters for that kind of session."],
        ["No numbers", "Only the shape: blocks, a profile or the route. The numbers are on the activity page."],
        ["Colours", "The activity charts' colours: heart rate zones green to red, altitude green, speed blue."],
      ]),
    },
    {
      id: "which", title: "Which chart", sum: "Per training type",
      body: `<p>The first chart from the left the activity has the data for; without any, speed over time.</p>
        ${mTable(["Training type", "Chart", "Without the data"], [
          [mType("intervals"), `Heart rate blocks over the ${mLink("intervals", "interval sections")}.`, "Heart rate blocks over the phases."],
          [`<b>${mTypes(["easy", "tempo", "race"])}</b>`, `Heart rate blocks over the ${mLink("phases", "phases")}, each at least ${part(share("easy"))}.`, "Speed over time."],
          [mType("long"), `The same, each phase at least ${part(share("long"))}: a long session shows more of them.`, "Speed over time."],
          [`<b>${mTypes(["match", "training", "recreation"])}</b>`, `Heart rate blocks over the phases, each at least ${part(R.default_share)}.`, "Speed over time."],
          [mType("hills"), `The ${mLink("profile", "altitude profile")}, the climbs darker.`, "Speed over time."],
          [`<b>${esc(workoutLabel("commute"))}, no type</b>`, `The ${mLink("profile", "route alone")} in heart rate zone colours.`, "Heart rate blocks, else speed."],
        ], ["fit", "*", "fit"])}`,
    },
    {
      id: "blocks", title: "Heart rate blocks", sum: "Width, height, colour",
      body: `${mTiles([
          ["Width", "The block's time; the blocks together are the whole activity, side by side."],
          ["Height", "Its average heart rate between your resting HR (bottom) and HR max (top)."],
          ["Colour", "The zone of that average: Garmin's heart rate zones of the activity."],
          ["Dashed line", "The activity's average heart rate on the same scale."],
        ])}
        <p>Averages are weighted by time; a recording gap counts at most ${num(R.max_gap_s)} s. HR max is the top of Garmin's zones, else the activity's maximum.</p>
        ${mPanel("Without heart rate")}
        <p>A bike computer with a power meter and no strap: the same blocks from power. Height from 0 W to the top of Garmin's power zones (an open last zone ends ${mPct((R.open_zone ?? 1) - 1)} above its start), colour = the power zone in the power zone colours (grey, blue, green, yellow, red, violet, black).</p>`,
    },
    {
      id: "phases", title: "How the phases are found", sum: "Stretches of one zone",
      body: `<p>Easy, Tempo, Race, Long and the games are split into stretches the heart rate spent in one zone — warm-up, the steady part, a hard finish — not into laps.</p>
        ${mRows([
          ["Steps", `The heart rate averaged over ${num(R.step_s)} s steps.`],
          ["Zone", `Each step's zone. A step changes the zone only when it is ${num(R.hysteresis_bpm)} bpm past the limit (from power: ${mPct(R.hysteresis_power ?? 0)} of the scale), so a heart rate hovering at a limit stays one block.`],
          ["Join", "Neighbouring steps in the same zone form one block."],
          ["Merge", `The shortest block under the minimum joins the neighbour closer in heart rate, again and again. Minimum: the share of the time from ${mLink("which", "Which chart")}, at least ${mMin(R.min_block_s)}.`],
        ], ["Step", "What happens"])}`,
    },
    {
      id: "intervals", title: "Interval sections", sum: "The lines from the activity page",
      body: `<p>An Intervals tile has a block per section between the interval lines on the activity's charts: work, recovery, work… — so the hard bouts stand out as tall red blocks.</p>
        ${mTable(["Lines", "From"], [
          ["<b>Yours</b>", "Lines you moved or saved on the activity page."],
          ["<b>Detected</b>", `Found the same way as the training type Intervals (<button type="button" class="man-link" data-goto-tab="types">Training types</button> › Intervals in detail).`],
          ["<b>None found</b>", "The phases, like an Easy session."],
        ], ["fit", "*"])}`,
    },
    {
      id: "profile", title: "Profile, route, speed", sum: "Hills, Commute, the fallback",
      body: mTable(["Chart", "How it is drawn"], [
        ["<b>Altitude profile</b>", `${num(R.points)} points along the distance (else the time), each the mean altitude there. A climb is a rise between turning points of at least ${num(TILE_CLIMB.min_m)} m and ${mPct(TILE_CLIMB.share)} of the profile's height; it is darker.`],
        ["<b>Route alone</b>", `About ${num(R.track_points)} points of the route, north up, kept in proportion. Each piece in the zone of the heart rate there; below zone 1 and without heart rate in the zone 1 colour.`],
        ["<b>Speed</b>", `${num(R.points)} points over the time, each the mean speed there.`],
      ], ["fit", "*"]),
    },
    {
      id: "limits", title: "Limits", sum: "What the shape does not say",
      body: mTiles([
        ["Zones of the watch", "The zones Garmin set for the activity; another watch or new zones can colour the same effort differently."],
        ["Phases, not laps", "Blocks follow the heart rate, not the laps you pressed."],
        ["Heart rate lags", "Short sprints show little: the heart rate rises after the effort."],
        ["Computed on demand", "From the stored streams when the tiles load; nothing is saved."],
      ]),
    },
  ];
}

// Next workout: the panel of Calendar › Next workout. The numbers come from the server
// (/api/types: next_rules, the values suggest.py decides with).
function manualNext() {
  const R = manRules(TYPES?.next_rules);
  const F = TYPES?.fitness_rules || {};
  const n = (v) => `${v < 0 ? "−" : v > 0 ? "+" : ""}${num(Math.abs(v))}`; // real minus, sign
  const pts = (x) => `${num(Math.round(x * 100))} points`;
  const days = (d) => `${num(d)} days`;
  const models = Object.entries(R.models || {});
  const level = (name, color) => `<span class="man-zone"><i style="background:${color}"></i><b>${name}</b></span>`;
  return [
    {
      id: "what", title: "What the panel shows", sum: "Intensity, form, the next session",
      body: mTiles([
        ["Where", "Calendar › Next workout, for one person."],
        ["Intensity", `Time easy, moderate and hard in the last ${days(R.window_days)} and the next ${days(R.plan_days)} planned, against a model.`],
        ["Fatigue", `The load of the last ${days(F.atl_days ?? 7)} against your usual ${num(Math.round((F.ctl_days ?? 42) / 7))} weeks.`],
        ["Form", "Now, and estimated after the planned workouts."],
        ["Next session", "Rest, easy, long, tempo or intervals, a sport and a length, with the reasons."],
      ]),
    },
    {
      id: "split", title: "Easy, moderate, hard", sum: "Split by two heart rate thresholds",
      body: `${mTable(["Level", "Heart rate", "Without thresholds"], [
          [level("Easy", "#43a047"), "Below the aerobic threshold (LT1)", "Zones 1–2 and below"],
          [level("Moderate", "#f2c200"), "LT1 to the lactate threshold (LTHR)", "Zones 3–4"],
          [level("Hard", "#e53935"), "Above LTHR", "Zone 5"],
        ], ["fit", "fit", "*"])}
        <p>Every second of the heart rate counts. LTHR is the activity's (the watch's, yours, or ${mPct(F.lthr_share_of_max ?? 0.9)} of HR max); Garmin records no aerobic threshold, so LT1 = ${mPct(R.lt1_share)} of LTHR. Each sport uses its own LTHR. Without a heart rate stream or a threshold: Garmin's time in zones. Activities without heart rate do not count.</p>
        ${mPanel("Planned workouts")}
        <p>Each step by its target: heart rate by the middle of its range; pace and heart rate without thresholds by zone 1–2 / 3–4 / 5; power zones 1–2 / 3–4 / 5–7; no target or rest = easy. Today's plan counts only while nothing of its sport is done today.</p>`,
    },
    {
      id: "models", title: "Models", sum: "The share each intensity should have",
      body: `<p>Pick the model with the Model badge on the panel; it is remembered per person.</p>
        ${mTable(["Model", "Easy", "Moderate", "Hard"], models.map(([k, t]) => [`<b>${esc(k[0].toUpperCase() + k.slice(1))}</b>`, ...t.map(mPct)]), ["fit", "fit", "fit", "*"])}
        ${mSource([
          ["Study", `Stöggl & Sperlich (2015). <i>The training intensity distribution among well-trained and elite endurance athletes.</i> Frontiers in Physiology 6: 295 (${mDoi("10.3389/fphys.2015.00295", "article")}, free to read).`],
          ["Trailbook takes", "Three intensities split at the aerobic and the lactate threshold, and the polarized, pyramidal and threshold models."],
          ["Shares", "Trailbook's round numbers for each model, not a study's exact values."],
        ])}`,
    },
    {
      id: "polarization", title: "Polarization index", sum: "One number for the split of the last 30 days",
      body: `<p>One number for how your easy, moderate and hard time was split in the last 30 days: over 2 means polarized. Next workout shows it after the split of the last 7 days, from the sessions done (no plan), split by the same thresholds.</p>
        ${mTable(["You see", "It means"], [
          [`<b>${num(2.38, 2)} · polarized</b>`, "Mostly easy, a real share of hard, little in between. The polarized model (80 / 5 / 15) gives this."],
          [`<b>${num(1.07, 2)} · not polarized</b>`, "Too little hard, or too much moderate: a pyramidal or threshold mix. Not wrong, just not polarized."],
          [`<b>${num(0, 2)} · not polarized</b>`, "No hard time at all in the 30 days."],
          ["<b>– · not polarized</b>", "More hard than easy time: the index is not valid then."],
        ], ["fit", "*"])}
        ${mTable(["Value", "How"], [
          ["<b>Index</b>", "log₁₀(easy ÷ moderate × hard × 100), each a share of the time (0–1). Over 2,00 = polarized."],
          ["<b>No moderate time</b>", `0,01 for it and 0,01 off hard, as in the study: 80 / 0 / 20 gives ${num(3.18, 2)}.`],
          ["<b>Shares</b>", "Under the value: easy, moderate and hard time of the 30 days, every second of the heart rate."],
        ], ["fit", "*"])}
        ${mSource([
          ["Study", `Treff, Winkert, Sareban, Steinacker & Sperlich (2019). <i>The Polarization-Index: A Simple Calculation to Distinguish Polarized From Non-polarized Training Intensity Distributions.</i> Frontiers in Physiology 10: 707 (${mDoi("10.3389/fphys.2019.00707", "article")}, free to read).`],
          ["Trailbook takes", "The three intensities of Next workout over the last 30 days, done sessions only."],
          ["Scale", "The 2,00 line is from the study."],
        ])}`,
    },
    {
      id: "fatigue", title: "Fatigue", sum: `${num(F.atl_days ?? 7)} days against ${num(Math.round((F.ctl_days ?? 42) / 7))} weeks`,
      body: `<p>Fatigue (the ${num(F.atl_days ?? 7)}-day average of the daily load, Fitness › Fatigue) against your usual load (the ${num(F.ctl_days ?? 42)}-day average, Fitness › Fitness).</p>
        ${mTable(["Level", "Fatigue", "Note"], FATIGUE_LEVELS.map(([r, note, color], i) => [
          level(["Usual", "High", "Excessive"][i] || "", color || COLORS.atl),
          i === 0 ? `up to ${mX(r)} the usual load` : r === Infinity ? `over ${mX(FATIGUE_LEVELS[i - 1][0])}` : `${mX(FATIGUE_LEVELS[i - 1][0])} to ${mX(r)}`,
          note,
        ]), ["fit", "fit", "*"])}
        <p>The line on the bar is the limit (${mX(FATIGUE_LIMIT)}). Hatched: the fatigue after the planned workouts, from their estimated load.</p>
        ${mSource([
          ["Study", `Gabbett (2016). <i>The training–injury prevention paradox: should athletes be training smarter and harder?</i> British Journal of Sports Medicine 50: 273–280 (${mDoi("10.1136/bjsports-2015-095788", "article")}, free to read).`],
          ["Trailbook takes", `The limits ${mX(FATIGUE_LIMIT)} and ${mX(FATIGUE_HIGH)} of the ${num(F.atl_days ?? 7)}-day load against the ${num(Math.round((F.ctl_days ?? 42) / 7))}-week load.`],
          ["Caution", `Later work questions this ratio as a predictor of injury (Impellizzeri et al. 2020, International Journal of Sports Physiology and Performance 15: 907–913, ${mDoi("10.1123/ijspp.2019-0864", "abstract")}). Trailbook shows the load only, not an injury risk.`],
        ])}`,
    },
    {
      id: "rules", title: "The next session", sum: "The first rule that fits",
      body: `<p>For today, or for tomorrow when something is already done today. Form = fitness − fatigue (<button type="button" class="man-link" data-goto-tab="fitness">Fitness</button>).</p>
        ${mRows([
          ["Rest", `Form below ${n(R.rest_form)}.`],
          ["Easy", `A hard day (at least ${mMin(R.hard_min_s)} hard) yesterday or today and form below ${n(R.fresh_form)}: keep 48 h between hard sessions. Rest with form below ${n(R.tired_form)}.`],
          ["Long", `No session of ${mMin(R.long_s)} or more in the last ${days(R.window_days)} and none planned.`],
          ["Intervals", `Hard time short of the model by the most, at least ${pts(R.gap_min)}.`],
          ["Tempo", `Moderate time short of the model by at least ${pts(R.gap_min)}.`],
          ["Easy", "Otherwise."],
        ], ["Session", "When"])}
        <p>Long, intervals and tempo need form ${n(R.tired_form)} or higher.</p>`,
    },
    {
      id: "sport", title: "Sport and length", sum: `From the last ${days(R.sport_days)}`,
      body: mTable(["What", "Rule"], [
        ["<b>Sport</b>", `Of the endurance sports done at least twice in the last ${days(R.sport_days)} (${esc((R.endurance || []).map((g) => groupLabel(g).toLowerCase()).join(", "))}), the one whose share of the time fell most this week, plan included.`],
        ["<b>Length</b>", `The sport's usual session (median of ${days(R.sport_days)}); long = ${mX(R.long_factor)} that, at least ${mMin(R.long_s)}. Rounded to 5 min.`],
      ], ["fit", "*"]),
    },
    {
      id: "form", title: "Form and plan notes", sum: "Now, after the plan, what to change",
      body: mTable(["What", "Rule"], [
        ["<b>Form now</b>", `From the training done, as on <button type="button" class="man-link" data-goto-tab="fitness">Fitness</button> › Form; planned workouts not counted.`],
        ["<b>After the plan</b>", "The fitness model run on with the planned workouts' estimated loads, for the day after the last one."],
        ["<b>Plan note</b>", `An intensity more than ${pts(R.plan_off)} past the model with the plan: the planned workout with the most of it is named, to make easier (or to add hard work when easy is too much).`],
      ], ["fit", "*"]),
    },
  ];
}
