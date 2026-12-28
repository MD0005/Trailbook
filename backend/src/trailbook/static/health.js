// Health (SPEC §12g): a personal medical log. Tab "Health": Overview (timeline) and List (entry
// cards); header: Time, Type, Add. Entries come from the manual form or pasted JSON (schema v1).
"use strict";

// ---- icons: drawn like the project's own set (24 × 24, 2.1 stroke, round joins, a few solid parts) --

const HE_LINE = `fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"`;
const heG = (d) => `<g ${HE_LINE}>${d}</g>`;
const heDot = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="currentColor"/>`;
const HE_ICON = {
  eye: heG(`<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3.2"/>`),
  procedure: heG(`<path d="M4 20l9.5-9.5"/><path d="M12.5 11.5l5.5-5.5a2.2 2.2 0 0 1 3.1 3.1L15.6 14.6 12.5 11.5z"/><path d="M13 21h7"/>`),
  visit: heG(`<path d="M6 3.5V9a4 4 0 0 0 8 0V3.5"/><path d="M10 13v1.5a4.5 4.5 0 0 0 9 0V13.5"/>`) + heDot(6, 3.2, 1.3) + heDot(14, 3.2, 1.3) + heDot(19, 11.2, 2.3),
  vaccination: `<g transform="rotate(45 12 12)">${heG(`<rect x="8.8" y="5.5" width="6.4" height="10.5" rx="1.6"/><path d="M12 16v5M9 3.2h6M12 3.2v2.3M8.8 10.5h3"/>`)}</g>`,
  illness: heG(`<path d="M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3M5.5 5.5l2.1 2.1M16.4 16.4l2.1 2.1M18.5 5.5l-2.1 2.1M7.6 16.4l-2.1 2.1"/>`) + heDot(12, 12, 4.6) + `<circle cx="10.6" cy="10.6" r="1" fill="var(--surface)"/>`,
  blood: heG(`<path d="M12 3s6.2 6.3 6.2 10.8A6.2 6.2 0 0 1 5.8 13.8C5.8 9.3 12 3 12 3Z"/>`) + `<path d="M9 14.2a3 3 0 0 0 3 3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>`,
  hormones: heG(`<path d="m8.6 9 2.2 5.2M15.4 9l-2.2 5.2M9.4 7.2h5.2"/>`) + heDot(7, 7.2, 2.6) + heDot(17, 7.2, 2.6) + heDot(12, 16.8, 2.6),
  urine: heG(`<path d="M8 3.5h8M7 6.5h10v13a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 7 19.5Z"/>`) + `<path d="M7 13h10v6.5a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 7 19.5Z" fill="currentColor" opacity=".35"/>`,
  imaging: heG(`<path d="M4 8.5V5.5A1.5 1.5 0 0 1 5.5 4h3M15.5 4h3A1.5 1.5 0 0 1 20 5.5v3M20 15.5v3a1.5 1.5 0 0 1-1.5 1.5h-3M8.5 20h-3A1.5 1.5 0 0 1 4 18.5v-3"/><path d="M9 12h6"/>`) + heDot(12, 12, 2.4),
  cardio: heG(`<path d="M12 20.5s-8-4.7-8-10.2A4.5 4.5 0 0 1 12 7.6a4.5 4.5 0 0 1 8 2.7c0 5.5-8 10.2-8 10.2Z"/><path d="M7.5 12h2.2l1.4-2.6 2 5 1.4-2.4h2"/>`),
  functional: heG(`<path d="M4 17a8 8 0 1 1 16 0"/><path d="M12 17l3.5-5"/>`) + heDot(12, 17, 1.8),
  microbiology: heG(`<circle cx="12" cy="12" r="8.2"/><circle cx="12" cy="12" r="4.6"/>`) + heDot(10.2, 10.6, 1.1) + heDot(13.6, 12.6, 1.3) + heDot(11.4, 14, .9),
  stool: heG(`<path d="M8.5 5h7M7 8h10v11a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2Z"/>`) + `<rect x="9.5" y="11.5" width="5" height="4" rx="1" fill="currentColor"/>`,
  serology: heG(`<path d="M9 3h6M10 3v5l-4.5 9A2.6 2.6 0 0 0 8 21h8a2.6 2.6 0 0 0 2.5-4L14 8V3"/><path d="M8.5 15h7"/>`),
  endoscopy: heG(`<path d="M5 4h4v5H5zM9 6.5h3.5A5.5 5.5 0 0 1 18 12v3.5"/>`) + heDot(18, 18.5, 2.6),
  other: heG(`<rect x="5.5" y="4.5" width="13" height="16.5" rx="2"/><path d="M9.5 4.5v-1.5h5v1.5M9 11h6M9 15h4"/>`),
  orthopedics: heG(`<path d="M8 16l8-8"/><circle cx="5.8" cy="15.2" r="2.2"/><circle cx="8.8" cy="18.2" r="2.2"/><circle cx="15.2" cy="5.8" r="2.2"/><circle cx="18.2" cy="8.8" r="2.2"/>`),
  neurology: heG(`<path d="M12 5v14"/><path d="M12 6.5C10.6 4.4 7.2 4.7 6.2 7.4 4.3 8 3.9 10.5 5 12c-1.2 1.3-.8 3.8 1 4.5.7 2 3.6 2.8 6 1.5"/><path d="M12 6.5c1.4-2.1 4.8-1.8 5.8.9 1.9.6 2.3 3.1 1.2 4.6 1.2 1.3.8 3.8-1 4.5-.7 2-3.6 2.8-6 1.5"/>`),
  dermatology: heG(`<rect x="4" y="4" width="16" height="16" rx="5"/>`) + heDot(9, 9, 1.2) + heDot(14.5, 8.5, 1) + heDot(12, 13, 1.4) + heDot(16, 15, 1),
  gastroenterology: heG(`<path d="M9 3v4c0 2-3 3-3 6.5A5.5 5.5 0 0 0 11.5 19c3.5 0 6.5-2.5 6.5-6 0-2-1.5-2.5-3-2.5-1.5 0-2-1-2-2.5V3"/><path d="M9 3h5"/>`),
  ophthalmology: heG(`<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/>`) + heDot(12, 12, 3),
  ent: heG(`<path d="M7 10a5 5 0 0 1 10 0c0 3-2 3.5-2 6a3 3 0 0 1-6 0"/><path d="M10 10a2 2 0 0 1 4 0"/>`),
  gynecology: heG(`<circle cx="12" cy="9" r="4.5"/><path d="M12 13.5V21M9 18h6"/>`),
  nephrology: heG(`<path d="M9 4C5.5 4 4 8 4 12s2 8 5.5 8c2 0 3-1.5 3-3.5 0-1.5-1-2-1-3.5s1-2 1-3.5C12.5 5.5 11 4 9 4Z"/><path d="M12.5 10.5h5.5M12.5 14h4"/>`),
  pulmonology: heG(`<path d="M12 4v8"/><path d="M10 8C7 8 4 13 4 17c0 2 1 3 3 3 2.5 0 3-1.5 3-3.5V8Z"/><path d="M14 8c3 0 6 5 6 9 0 2-1 3-3 3-2.5 0-3-1.5-3-3.5V8Z"/>`),
  psychiatry: heG(`<path d="M9 20v-3.2A6.5 6.5 0 1 1 18 11l1.5 3H17v3a2 2 0 0 1-2 2h-1"/>`) + heDot(12.5, 10, 1.5),
  rheumatology: heG(`<path d="M12 9V4M12 15v5"/><circle cx="12" cy="12" r="3"/>`) + heDot(12, 3.5, 1.6) + heDot(12, 20.5, 1.6),
  oncology: heG(`<path d="M12 3a4 4 0 0 0-4 4c0 3 4 6 4 6s4-3 4-6a4 4 0 0 0-4-4Z"/><path d="M12 13l-4 8M12 13l4 8"/>`),
  physiotherapy: heG(`<path d="M6 12l5-2 3 3-2 7M14 13l5 1.5"/>`) + heDot(15, 5, 2),
  dentistry: heG(`<path d="M8 3.5c-2.6 0-4 2-4 4.4 0 2 1 3.3 1.5 5.6.5 2.4.7 7 3 7 1.6 0 1.6-3.6 3.5-3.6s1.9 3.6 3.5 3.6c2.3 0 2.5-4.6 3-7 .5-2.3 1.5-3.6 1.5-5.6 0-2.4-1.4-4.4-4-4.4-1.4 0-2.4.8-4 .8S9.4 3.5 8 3.5Z"/>`),
  folder: heG(`<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>`),
  clip: heG(`<path d="m20 11-8.5 8.5a5 5 0 0 1-7-7L13 4a3.3 3.3 0 0 1 4.7 4.7L9.2 17.2a1.7 1.7 0 0 1-2.4-2.4L14.5 7"/>`),
};
const heIcon = (k, size = 18, group = "") => `<svg class="tb-activity-icon${group ? ` he-g-${group}` : ""}" viewBox="0 0 24 24" fill="none" stroke="none" width="${size}" height="${size}" style="--tb-icon-size:${size}px" focusable="false" aria-hidden="true">${HE_ICON[k] || HE_ICON.other}</svg>`;
const heName = (k, text, size = 18, group = "") => `<span class="tb-activity-name">${heIcon(k, size, group)}<span>${esc(text)}</span></span>`;

const HE_TYPES = [["visit", tt("Doctor visits")], ["procedure", tt("Procedures")], ["test", tt("Tests and exams")], ["vaccination", tt("Vaccinations")], ["illness", tt("Infections, illnesses, injuries")]];
const HE_TYPE_NAME = { visit: tt("Doctor visit"), procedure: tt("Procedure"), test: tt("Test / exam"), vaccination: tt("Vaccination"), illness: tt("Infection / illness / injury") };
const HE_AREA_ICON = { general: "visit", cardiology: "cardio", endocrinology: "hormones", urology: "urine" };
const heAreaIcon = (area) => HE_AREA_ICON[area] || (HE_ICON[area] ? area : "visit");
// Every doctor visit is the stethoscope; the area has its own icon (the Area column).
const heIconOf = (e) => (e.type === "test" ? (HE_ICON[e.kind] ? e.kind : "other") : e.type);
// Four colour groups: doctor visits, vaccinations, infections / illnesses / injuries, every test.
const heGroup = (e) => (e.type === "illness" ? "illness" : e.type === "procedure" ? "procedure" : e.type === "test" ? "test" : e.type === "vaccination" ? "vaccination" : "visit");
const heGroupOfKey = (key) => (key === "illness" ? "illness" : key.startsWith("procedure") ? "procedure" : key.startsWith("test") ? "test" : key === "vaccination" ? "vaccination" : "visit"); // a Type filter key
// on the timeline an illness of these areas shows the area's own icon (injuries and ordinary
// illnesses at a glance); the others keep the illness icon
const HE_ILL_OWN = ["orthopedics", "general"];
const heTlIcon = (e) => (e.type === "visit" || (e.type === "illness" && HE_ILL_OWN.includes(e.area)) ? heAreaIcon(e.area) : heIconOf(e));
const heCatName = (cat, list, code) => (code ? tt(cat[list].find((x) => x.code === code)?.name || code) : "");

const heNum = (v) => {
  if (v == null || v === "") return "";
  const digits = Math.min(4, (String(v).split(".")[1] || "").length);
  return num(v, digits);
};
const heDays = (a, b) => Math.round((toDay(b) - toDay(a)) / DAY);
const heWhen = (e) => {
  if (e.date_tbd) return tt("date to be set");
  if (e.type !== "illness" || !e.end_date) return e.date;
  const n = heDays(e.date, e.end_date) + 1;
  return `${e.date} – ${e.end_date} · ${ttn(n, "{0} day", "{0} days", num(n))}`;
};
const hePerson = () => new URLSearchParams({ person: CURRENT }).toString();
const heApi = (path, opts) => api(`health/${path}${path.includes("?") ? "&" : "?"}${hePerson()}`, opts);

// ---- the page ----------------------------------------------------------------------------

// Filters of the page → the API's query: the shared Time filter and the Type choice (`htypes`:
// leaves like visit:orthopedics, test:blood, vaccination, illness).
function heQuery(params) {
  const q = {};
  for (const k of ["from", "to", "last", "years"]) if (params[k]) q[k] = params[k];
  if (params.htypes) q.picks = params.htypes;
  if (params.q) q.q = params.q;
  return q;
}

// The Type filter as in Activities: groups (visits by area, tests by kind) with their leaves.
function heGroups(cat, sel) {
  const n = cat.counts.picks;
  const leaf = (key, label, icon) => ({ key, label, icon, n: n[key] || 0 });
  const keep = (l) => l.n > 0 || sel.has(l.key);
  return [
    { key: "visit", label: tt("Doctor visits"), leaves: [...cat.areas.map((a) => leaf(`visit:${a.code}`, tt(a.name), heAreaIcon(a.code))), leaf("visit:none", tt("No area"), "visit")].filter(keep) },
    { key: "procedure", label: tt("Procedures"), leaves: [...cat.areas.map((a) => leaf(`procedure:${a.code}`, tt(a.name), heAreaIcon(a.code))), leaf("procedure:none", tt("No area"), "procedure")].filter(keep) },
    { key: "test", label: tt("Tests and exams"), leaves: [...cat.kinds.map((k) => leaf(`test:${k.code}`, tt(k.name), k.code)), leaf("test:none", tt("Unclassified"), "other")].filter(keep) },
    { key: "vaccination", label: tt("Vaccinations"), leaves: [leaf("vaccination", tt("Vaccination"), "vaccination")].filter(keep) },
    { key: "illness", label: tt("Infections, illnesses, injuries"), leaves: [leaf("illness", tt("Illness or injury"), "illness")].filter(keep) },
  ].filter((g) => g.leaves.length);
}

function heTypeBadge(params, cat) {
  const sel = new Set((params.htypes || "").split(",").filter(Boolean));
  const groups = heGroups(cat, sel);
  const html = groups.map((g) => {
    const total = g.leaves.reduce((a, l) => a + l.n, 0);
    const item = (l) => `<label class="tyf-item"><input type="checkbox" data-tyf="${esc(l.key)}" ${sel.has(l.key) ? "checked" : ""}>${heIcon(l.icon, 18, heGroupOfKey(l.key))}<span>${esc(l.label)}</span><small>${num(l.n)}</small></label>`;
    const head = g.leaves.length > 1
      ? `<label class="tyf-head"><input type="checkbox" data-tyf-all="${g.key}"><span>${esc(g.label)}</span><small>${num(total)}</small></label>`
      : `<div class="tyf-head plain"><span>${esc(g.label)}</span></div>`;
    return `<div class="tyf-group" data-tyf-g="${g.key}">${head}${g.leaves.map(item).join("")}</div>`;
  }).join("");
  const panel = `<div class="tyf">${html ? `<div class="tyf-list">${html}</div>` : hint(tt("No entries yet."))}${filterActions("htype", sel.size > 0)}</div>`;
  const names = groups.flatMap((g) => g.leaves).filter((l) => sel.has(l.key)).map((l) => l.label);
  const label = !sel.size ? tt("All") : names.length <= 2 ? names.join(", ") : tt("{0} types", names.length);
  return badgeHtml("htype", tt("Type"), esc(label), { panel, on: sel.size > 0 });
}

const heOpt = (label, hint) => `${label}<small class="opt-hint">${hint}</small>`;

// A text search over everything an entry holds: texts, results, teeth, file names (Enter applies).
function heSearchBadge(params) {
  return `<div class="badge-wrap"><label class="badge he-search ${params.q ? "on" : ""}" data-tip="${tt("Searches all text of the entries: reasons, findings, notes, drugs, results, teeth, file names. Several words must all occur. Enter applies.")}"><span class="badge-label">${tt("Search")}</span><input type="search" data-he-search value="${esc(params.q || "")}" placeholder="${tt("e.g. a drug name")}" autocomplete="off"></label></div>`;
}

// List only: what belongs to an illness is shown under it, a little indented.
function heGroupBadge(params) {
  const v = params.hgroup === "on" ? "on" : "off";
  return badgeHtml("hgroup", tt("Group related"), v === "on" ? tt("On") : tt("Off"),
    { on: v === "on", panel: `<div class="opt-panel">${pickList("hgroup", [["off", tt("Off")], ["on", tt("On")]], v)}</div>` });
}

function heAddBadge() {
  const panel = `<div class="opt-panel he-add-panel">
    ${row(heOpt(tt("Entry form"), tt("Fill in one entry by hand.")), `<button class="badge" data-he-add="form">${tt("Open form")}</button>`)}
    ${row(heOpt("JSON", tt("Import entries an AI wrote from your documents.")), `<button class="badge" data-he-add="json">${tt("Add from JSON")}</button>`)}
    ${row(heOpt(tt("AI prompt"), tt("The instructions to give the AI with your documents.")), `<button class="badge" data-he-add="prompt">${tt("Copy prompt")}</button>`)}</div>`;
  return badgeHtml("hadd", tt("Add"), "", { panel });
}

async function renderHealth(tab, params) {
  if (tab === "entry") { await renderHealthEntry(params.id); return; }
  tab = tab === "list" ? "list" : "overview";
  const route = tab === "list" ? "#/health/list" : "#/health";
  const sw = switchHtml("hetab", [["overview", `<span>${tt("Overview")}</span>`], ["list", `<span>${tt("List")}</span>`]], tab);
  view.innerHTML = `${pageHead(tt("Health"), "", sw)}<div class="he-body"><div class="page-loader">${loaderHtml()}</div></div>`;
  // both tabs open on the last 6 years (all time when the record is shorter)
  const dflt = !timeActive(params);
  if (dflt) params = { ...params, last: "6y" };
  const q = heQuery(params);
  const [data, cat] = await Promise.all([heApi("entries?" + new URLSearchParams(q)), heApi("catalog")]);
  TIME_RANGE = { first: data.span.first, last: data.span.last, years: data.span.years };
  if (dflt && data.span.first >= lastSince("6y")) params = { ...params, last: "all" };
  const head = view.querySelector(".page-head");
  head.querySelector(".badges").innerHTML = timeBadge(params, { long: true }) + heTypeBadge(params, cat) + (tab === "list" ? heGroupBadge(params) : "") + heAddBadge()
    + `<button type="button" class="badge" data-he-names data-tip="${tt("Every test name with its results: rename, join and comment.")}">${tt("Test names")}</button>` + heSearchBadge(params);
  bindBadges(head);
  head.querySelector("[data-he-names]").onclick = () => heNamesDialog().catch((e) => heAlert(e.message));
  bindFilterBadges(head, route, params, { allTime: "all" });
  const keep = Object.fromEntries(["from", "to", "last", "years", "htypes", "q", "hgroup"].filter((k) => params[k]).map((k) => [k, params[k]]));
  head.querySelectorAll("[data-switch=hetab]").forEach((b) => b.onclick = () => {
    location.hash = (b.dataset.value === "list" ? "#/health/list" : "#/health") + (Object.keys(keep).length ? "?" + new URLSearchParams(keep) : "");
  });
  const readType = bindTypePanel(head);
  const goType = (htypes) => {
    const next = { ...keep };
    if (htypes) next.htypes = htypes; else delete next.htypes;
    location.hash = route + (Object.keys(next).length ? "?" + new URLSearchParams(next) : "");
  };
  head.querySelectorAll("[data-fapply=htype]").forEach((b) => b.onclick = () => goType(readType().types));
  head.querySelectorAll("[data-fclear=htype]").forEach((b) => b.onclick = () => goType(""));
  heBindAdd(head, cat);
  head.querySelectorAll('[data-pick="hgroup"]').forEach((b) => b.onclick = () => {
    const next = { ...keep };
    if (b.dataset.value === "on") next.hgroup = "on"; else delete next.hgroup;
    location.hash = route + (Object.keys(next).length ? "?" + new URLSearchParams(next) : "");
  });
  const search = head.querySelector("[data-he-search]");
  search.onkeydown = (ev) => {
    if (ev.key !== "Enter") return;
    const next = { ...keep };
    if (search.value.trim()) next.q = search.value.trim(); else delete next.q;
    location.hash = route + (Object.keys(next).length ? "?" + new URLSearchParams(next) : "");
  };
  const box = view.querySelector(".he-body");
  if (tab === "overview") heOverview(box, data, cat, params);
  else heList(box, data, cat, params);
  box.insertAdjacentHTML("beforeend", `<p class="he-disclaimer">${tt("This is your personal record, not medical advice. Trailbook makes no diagnoses and gives no recommendations; consult a physician, not an AI assistant. Provided without warranty.")}</p>`);
}

// ---- Add ----------------------------------------------------------------------------------

function heBindAdd(head, cat) {
  head.querySelectorAll("[data-he-add]").forEach((b) => b.onclick = async () => {
    const what = b.dataset.heAdd;
    if (what === "form") heForm(null, cat);
    else if (what === "json") heImport(cat);
    else {
      try {
        const res = await fetch("api/health/prompt");
        await heCopy(await res.text());
        b.textContent = tt("Copied");
      } catch (e) { b.textContent = tt("Not copied"); }
      setTimeout(() => { b.textContent = tt("Copy prompt"); }, 2000);
    }
  });
}

async function heCopy(text) {
  try { await navigator.clipboard.writeText(text); return; } catch (e) { /* no clipboard access: select and copy */ }
  const ta = Object.assign(document.createElement("textarea"), { value: text });
  document.body.append(ta);
  ta.select();
  const ok = document.execCommand("copy");
  ta.remove();
  if (!ok) throw new Error(tt("copy failed"));
}

// What other modules show of the Health log: an illness (on the day it began) and a procedure
// as an icon with a link, `[{ day, x, icon, href, tip }]` for the days of a period (charts).
async function heBriefMarks(from, to) {
  const got = await api("health/brief?" + new URLSearchParams({ from, to, ...personParam() })).catch(() => null);
  return (got?.entries || [])
    .filter((e) => (e.type === "illness" || e.type === "procedure") && e.date >= from && e.date <= to)
    .map((e) => ({
      day: e.date, x: Date.parse(`${e.date}T00:00:00Z`) / 1000, icon: heIcon(heIconOf(e), 16, heGroup(e)), href: `#/health/entry/${e.id}`,
      type: e.type, title: e.title, end: e.end_date || null,
      tip: `${e.type === "illness" ? tt("Illness") : tt("Procedure")}: ${e.title}
${e.date}`,
    }));
}

// ---- Overview: the timeline ----------------------------------------------------------------

// how many rows of items one kind may take on the timeline
const HE_LANES = { visit: 4, procedure: 1, test: 3, vaccination: 1, illness: 1 };
const HE_STEP = 15; // px: how far apart two icons of one line stay at least
const HE_ROWS = [["visit", tt("Visits")], ["procedure", tt("Procedures")], ["test", tt("Tests")], ["vaccination", tt("Vaccinations")], ["illness", tt("Illnesses & injuries")]];
// the timeline has its own order: procedures under tests
const HE_TL_ORDER = ["visit", "test", "procedure", "vaccination", "illness"];
const HE_MONTHS = monthNames("short");

// the colours of the three groups (health.css: --he-g-*); vaccinations are yellow
const HE_COLORS = { visit: "#3f8f8a", procedure: "#9b6bd1", test: "#5b7fd6", vaccination: "#d4aa2f", illness: "#d9803f" };
const heHead = (icon, title, tip, right = "") => `<div class="card-head"><h3 class="chart-title" data-tip="${esc(tip)}">${icon}<span>${title}</span></h3>${right ? `<span class="spacer"></span>${right}` : ""}</div>`;

function heOverview(box, data, cat, params) {
  box.innerHTML = `<div class="card he-card-wide">${heHead(heIcon("visit", 18), tt("Timeline"), tt("Every entry on a time line. Drag across it to zoom in. A wide timeline scrolls sideways."))}<div class="he-timeline" data-he-timeline></div></div>`;
  const holder = box.querySelector("[data-he-timeline]");
  if (!data.entries.length) { holder.innerHTML = hint(tt("No entries yet. Use Add to enter a visit, a test, a vaccination or an illness.")); return; }
  box.insertAdjacentHTML("beforeend", `<div class="card" data-he-count>${heHead(heIcon("other", 18), tt("Entries per period"), tt("How many visits, tests, vaccinations and illnesses fall into each day, week, month or year of the range."))}<div class="chart-row" style="--side-w:88px"><div class="chart-plot-box"></div><div class="chart-stats"></div></div></div>`);
  box.insertAdjacentHTML("beforeend", `<div class="he-dental-row" data-he-dr></div>`);
  box.querySelector(".he-card-wide").insertAdjacentHTML("afterend", `<div class="he-minis"><div class="card" data-he-spec></div><div class="card" data-he-ill></div><div class="card" data-he-vis></div></div>`);
  const eligible = heEligible(data.entries, cat);
  if (eligible.length) box.insertAdjacentHTML("beforeend", `<div class="card" data-he-res></div>`);
  const teethHtml = `<div class="card night-tile he-tile wide he-teeth-card"><h3 class="tile-title" data-tip="${tt("The teeth today. Point at a tooth for its records and visits.")}">${heIcon("dentistry", 18)}<span>${tt("Teeth")}</span><span class="he-asof">${tt("Latest state as of {0}", esc(todayDay()))}</span></h3><div data-he-teeth></div></div>`;
  const draw = () => {
    heTimeline(holder, data.entries, cat, params);
    heCountChart(box.querySelector("[data-he-count]"), data.entries, params);
    for (const k of ["ill", "vis"]) box.querySelector(`[data-he-${k}]`).innerHTML = ""; // the row is as high as the first tile
    heSpecialtyChart(box.querySelector("[data-he-spec]"), data.entries, cat);
    const rowH = box.querySelector("[data-he-spec]").offsetHeight;
    heYearChart(box.querySelector("[data-he-ill]"), data.entries, params, "illness", tt("Illnesses and injuries per year"), tt("How many infections, illnesses and injuries began in each year: orthopedics (mostly injuries), general practice (mostly everyday illnesses) and the rest, one on another."), rowH, cat);
    heYearChart(box.querySelector("[data-he-vis]"), data.entries, params, "visit", tt("Doctor visits per year"), tt("How many doctor visits fall into each year (planned ones included)."), rowH, cat);
    const rc = box.querySelector("[data-he-res]");
    if (rc) heResultChart(rc, eligible);
  };
  draw();
  const count = box.querySelector("[data-he-count]");
  cardResize(count, () => TAB.heCountH || HE_COUNT_H, (h) => { TAB.heCountH = h; heCountChart(count, data.entries, params); }, 120, 640);
  heDentalRow(box, teethHtml, () => { const rc = box.querySelector("[data-he-res]"); if (rc) heResultChart(rc, eligible); });
  heCouple(box);
  if (window.heResize) window.removeEventListener("resize", window.heResize);
  window.heResize = () => { if (holder.isConnected) draw(); };
  window.addEventListener("resize", window.heResize);
}

// ---- Overview: entries per period ----------------------------------------------------------

// Columns of days while they fit, then weeks, months, years (as Travels › Overview).
function heColumns(lo, hi, max) {
  let { step, list } = slBuckets(lo, hi, Math.min(max, 153));
  if (step === 30 && list.length > max) {
    step = 365;
    list = [];
    for (let y = +lo.slice(0, 4); y <= +hi.slice(0, 4); y++) list.push({ from: `${y}-01-01`, to: `${y}-12-31` });
  }
  return { step, list, unit: { 1: "day", 7: "week", 30: "month", 365: "year" }[step] };
}

// heights of the two big charts until the grip on the card's bottom edge changes them (this visit)
const HE_COUNT_H = 220, HE_RESULT_H = 260;

function heCountChart(card, entries, params) {
  const plot = card.querySelector(".chart-plot-box");
  const { lo, hi } = heRange(entries, params);
  const L = 28, R = 4, B = 34, T = 8, H = TAB.heCountH || HE_COUNT_H, W = Math.max(280, plot.clientWidth), pw = W - L - R, ph = H - T - B;
  const page = heColumns(lo, hi, Math.max(8, Math.floor(pw / 4)));
  const cols = page.list.map((b) => {
    const inside = entries.filter((e) => e.date >= b.from && e.date <= b.to);
    const n = {};
    for (const e of inside) n[e.type] = (n[e.type] || 0) + 1;
    const label = page.step === 1 ? wbDayLabel(b.from) : page.step === 7 ? tt("Week {0} {1}", wbWeekNo(b.from), b.from.slice(0, 4)) : page.step === 30 ? `${WB_MONTHS[+b.from.slice(5, 7) - 1]} ${b.from.slice(0, 4)}` : b.from.slice(0, 4);
    return { ...b, label, n, total: inside.length, ids: inside.map((e) => e.id).join(" ") };
  });
  const top = Math.max(1, ...cols.map((c) => c.total)), step = Math.max(1, Math.ceil(niceStep(top / Math.max(2, Math.round(ph / 36))))), max = Math.ceil(top / step) * step;
  const Y = (v) => T + ph - (v / max) * ph, cw = pw / cols.length, every = Math.max(1, Math.ceil((page.step === 1 ? 46 : 34) / cw));
  let body = "", year = null;
  for (let v = 0; v <= max; v += step) body += `<line class="wb-row-line" x1="${L}" x2="${L + pw}" y1="${Y(v)}" y2="${Y(v)}"/><text class="wb-tick" x="${L - 5}" y="${Y(v)}" text-anchor="end" dominant-baseline="central">${num(v)}</text>`;
  cols.forEach((c, i) => {
    const x = L + i * cw, mid = x + cw / 2, bw = Math.max(1.5, Math.min(44, cw * 0.8));
    let sum = 0, bars = "";
    for (const [type] of HE_ROWS) {
      const v = c.n[type] || 0;
      if (!v) continue;
      bars += `<rect data-part="${type}" x="${(mid - bw / 2).toFixed(2)}" y="${Y(sum + v).toFixed(1)}" width="${bw.toFixed(2)}" height="${Math.max(0.5, Y(sum) - Y(sum + v) - 0.6).toFixed(1)}" rx="1.5" fill="${muteDark(HE_COLORS[type])}"/>`;
      sum += v;
    }
    const parts = HE_ROWS.filter(([t]) => c.n[t]);
    const tip = heTip(esc(c.label), [...parts.map(([t, l]) => [HE_COLORS[t], esc(l), num(c.n[t])]), ...(parts.length > 1 ? [[null, tt("Total"), num(c.total)]] : [])]);
    body += `<g class="tr-col" data-from="${c.from}" data-to="${c.to}" data-ids="${c.ids}"><rect class="sl-hit" x="${x.toFixed(2)}" y="${T}" width="${cw.toFixed(2)}" height="${ph}"${c.total ? ` data-tip-at="pointer" data-tip-html="${esc(tip)}"` : ""}/>${bars}</g>`;
    if ((cols.length - 1 - i) % every === 0) {
      const text = page.step === 30 ? WB_MONTHS[+c.from.slice(5, 7) - 1] : page.step === 7 ? `${WEEK_W}${wbWeekNo(c.from)}` : page.step === 365 ? c.from.slice(0, 4) : slShort(c.from);
      body += `<text class="wb-tick" x="${mid.toFixed(1)}" y="${T + ph + 13}" text-anchor="middle">${text}</text>`;
      if (page.step > 1 && page.step < 365 && c.from.slice(0, 4) !== year) { year = c.from.slice(0, 4); body += `<text class="wb-tick" x="${mid.toFixed(1)}" y="${T + ph + 26}" text-anchor="middle">${year}</text>`; }
    }
  });
  plot.innerHTML = `<svg class="wb-svg sl-svg tr-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${body}<rect class="wb-frame" x="${L}" y="${T}" width="${pw}" height="${ph}" pointer-events="none"/>
    <text class="wb-xtitle" transform="translate(8 ${T + ph / 2}) rotate(-90)" text-anchor="middle">${tt("Entries")}</text></svg>`;
  card.querySelector("h3 span").textContent = tt("Entries per {0}", tt(page.unit));
  const sums = {};
  for (const e of entries) sums[e.type] = (sums[e.type] || 0) + 1;
  card.querySelector(".chart-stats").innerHTML = [[tt("Total"), entries.length, "#8d99ae", tt("All entries in the range")], ...HE_ROWS.filter(([t]) => sums[t]).map(([t, l]) => [l, sums[t], HE_COLORS[t], `${l}: ${num(sums[t])}`])]
    .map(([l, v, color, tip]) => `<div class="chart-stat" data-tip="${esc(tip)}"><span class="chart-stat-label">${l}</span><span class="chart-ribbon" style="--c:${color}">${num(v)}</span></div>`).join("");
}

// ---- Overview: visits by specialty, illnesses and visits per year --------------------------

function heSpecialtyChart(card, entries, cat) {
  const n = {};
  const ids = {};
  for (const e of entries) if (e.type === "visit") { n[e.area || ""] = (n[e.area || ""] || 0) + 1; (ids[e.area || ""] ||= []).push(e.id); }
  const list = Object.entries(n).map(([code, v]) => ({ code, v, ids: ids[code].join(" "), name: code ? heCatName(cat, "areas", code) : tt("No area") })).sort((p, q) => q.v - p.v || p.name.localeCompare(q.name));
  card.innerHTML = `${heHead(heIcon("visit", 18, "visit"), tt("Visits by specialty"), tt("How many doctor visits each specialty had, the most frequent first."))}`
    + (list.length ? `<div class="he-rank">${list.map((r) => `<div class="he-rank-row" data-ids="${r.ids}" data-tip-html="${esc(heTip(esc(r.name), [[HE_COLORS.visit, tt("Visits"), num(r.v)]]))}"><span class="he-rank-name">${r.code ? heName(heAreaIcon(r.code), r.name, 16) : esc(r.name)}</span><span class="he-rank-bar"><i style="width:${(r.v / list[0].v) * 100}%"></i></span><b>${num(r.v)}</b></div>`).join("")}</div>` : hint(tt("No doctor visits yet.")));
}

// the layers of the illness chart, bottom to top
const HE_ILL_LAYERS = [["", "#d9803f"], ["general", "#d4aa2f"], ["orthopedics", "#c4586c"]];

function heYearChart(card, entries, params, type, title, tip, rowH, cat) {
  card.innerHTML = `${heHead(heIcon(type, 18, heGroup({ type })), title, tip)}<div class="chart-plot-box"></div>`;
  const plot = card.querySelector(".chart-plot-box");
  const { lo, hi } = heRange(entries, params);
  const years = [];
  for (let y = +lo.slice(0, 4); y <= +hi.slice(0, 4); y++) years.push(y);
  const inYear = years.map((y) => entries.filter((e) => e.type === type && e.date.slice(0, 4) === String(y)));
  const n = inYear.map((l) => l.length), ids = inYear.map((l) => l.map((e) => e.id).join(" "));
  if (!n.some(Boolean)) { plot.innerHTML = hint(type === "illness" ? tt("No illnesses or injuries yet.") : tt("No doctor visits yet.")); return; }
  const own = plot.getBoundingClientRect().top - card.getBoundingClientRect().top;
  const L = 28, R = 8, B = 24, T = 8, H = Math.max(150, Math.round(rowH - own - 14)), W = Math.max(280, plot.clientWidth), pw = W - L - R, ph = H - T - B;
  const top = Math.max(1, ...n), step = Math.max(1, Math.ceil(niceStep(top / 4))), max = Math.ceil(top / step) * step;
  const Y = (v) => T + ph - (v / max) * ph, cw = pw / years.length, color = HE_COLORS[type];
  let body = "";
  for (let v = 0; v <= max; v += step) body += `<line class="wb-row-line" x1="${L}" x2="${L + pw}" y1="${Y(v)}" y2="${Y(v)}"/><text class="wb-tick" x="${L - 5}" y="${Y(v)}" text-anchor="end" dominant-baseline="central">${num(v)}</text>`;
  const line = type === "illness"; // illnesses and injuries as stacked areas, visits as columns
  const X = (i) => L + i * cw + cw / 2;
  // the areas that have entries, each with its counts per year
  const layers = !line ? [] : HE_ILL_LAYERS.map(([area, c]) => ({
    name: area ? heCatName(cat, "areas", area) : tt("Other specialisations"), color: c,
    v: inYear.map((l) => l.filter((e) => (HE_ILL_OWN.includes(e.area) ? e.area : "") === area).length),
  })).filter((l) => l.v.some(Boolean));
  const base = years.map(() => 0);
  for (const l of layers) {
    const low = [...base];
    l.v.forEach((v, i) => { base[i] += v; });
    // one year only: a short stretch, so that the area can be seen
    const xs = years.length > 1 ? years.map((_, i) => X(i)) : [X(0) - 20, X(0) + 20], at = (a, k) => a[years.length > 1 ? k : 0];
    const upper = xs.map((x, k) => `${x.toFixed(1)} ${Y(at(base, k)).toFixed(1)}`);
    const lower = xs.map((x, k) => `${x.toFixed(1)} ${Y(at(low, k)).toFixed(1)}`).reverse();
    body += `<path d="M${upper.join("L")}L${lower.join("L")}Z" fill="${muteDark(l.color)}" fill-opacity=".35" pointer-events="none"/><path d="M${upper.join("L")}" fill="none" stroke="${muteDark(l.color)}" stroke-width="2" stroke-linejoin="round" pointer-events="none"/>`;
  }
  years.forEach((y, i) => {
    const mid = X(i), bw = Math.max(4, Math.min(40, cw * 0.6));
    const rows = line ? [...layers].reverse().filter((l) => l.v[i]).map((l) => [l.color, esc(l.name), num(l.v[i])]) : [[color, tt("Doctor visits"), num(n[i])]];
    if (line && rows.length !== 1) rows.push([null, tt("Total"), num(n[i])]);
    body += `<g class="tr-col" data-from="${y}-01-01" data-to="${y}-12-31" data-ids="${ids[i]}"><rect class="sl-hit" x="${(L + i * cw).toFixed(2)}" y="${T}" width="${cw.toFixed(2)}" height="${ph}" data-tip-at="pointer" data-tip-html="${esc(heTip(String(y), rows))}"/>`
      + (line ? (n[i] ? `<circle cx="${mid.toFixed(1)}" cy="${Y(n[i]).toFixed(1)}" r="3" fill="${muteDark(layers.findLast((l) => l.v[i]).color)}" pointer-events="none"/>` : "") : n[i] ? `<rect x="${(mid - bw / 2).toFixed(2)}" y="${Y(n[i]).toFixed(1)}" width="${bw.toFixed(2)}" height="${(Y(0) - Y(n[i])).toFixed(1)}" rx="2" fill="${muteDark(color)}"/>` : "") + `</g>`;
    if (years.length <= 12 || i % Math.ceil(years.length / 12) === 0) body += `<text class="wb-tick" x="${mid.toFixed(1)}" y="${T + ph + 15}" text-anchor="middle">${y}</text>`;
  });
  plot.innerHTML = `<svg class="wb-svg sl-svg tr-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${body}<rect class="wb-frame" x="${L}" y="${T}" width="${pw}" height="${ph}" pointer-events="none"/></svg>`;
}

// Pointing at a period (a column, a year, an entry) marks it in the other charts as in Activities:
// what lies outside it fades, and the timeline shows the period as a band. Elements carry their
// dates in `data-from` / `data-to`.
function heCouple(box) {
  const clear = () => {
    box.querySelectorAll(".he-dim").forEach((g) => g.classList.remove("he-dim"));
    box.querySelectorAll(".he-band").forEach((g) => g.remove());
  };
  // thin right-angle lines from what belongs to an illness to that illness, on the timeline
  const links = (src) => {
    // what belongs to the entry hovered, else what it belongs to (an illness, a visit or a procedure)
    const svg = src.ownerSVGElement, own = svg?.querySelector(`.he-item[data-ep="${src.dataset.entry}"]`), group = own ? src.dataset.entry : src.dataset.ep;
    if (!svg || !group) return;
    const ill = svg.querySelector(`.he-item[data-entry="${group}"]`);
    if (!ill) return;
    const R = 13, iy = +ill.dataset.cy;
    const edge = R; // the lines come out from under the illness icon: its edge, not its middle
    let d = "";
    for (const k of svg.querySelectorAll(`.he-item[data-ep="${group}"]`)) {
      const kx = +k.dataset.cx, ky = +k.dataset.cy, dir = Math.sign(iy - ky);
      const tx = +ill.dataset.cx;
      if (!dir) { d += `M${kx + Math.sign(tx - kx) * R} ${ky}H${tx - Math.sign(tx - kx) * edge}`; continue; }
      const y0 = ky + dir * R, y1 = iy - dir * edge;
      const mid = dir > 0 ? Math.max(y0 + 2, y1 - 6) : Math.min(y0 - 2, y1 + 6); // the sideways run, just before the icon
      d += `M${kx} ${y0}V${mid}${tx !== kx ? `H${tx}` : ""}V${y1}`;
    }
    // before the first item: the lines run under the icons, never over them
    if (d) svg.querySelector(".he-item").insertAdjacentHTML("beforebegin", `<path class="he-band he-link" pointer-events="none" d="${d}" fill="none" stroke="var(--accent)" stroke-width="1" opacity=".7"/>`);
  };
  box.onmouseleave = clear;
  box.onmouseover = (ev) => {
    const src = ev.target.closest?.("[data-ids]");
    clear();
    if (!src || !box.contains(src)) return;
    if (src.classList.contains("he-item")) {
      links(src);
      // on the timeline everything unrelated to the icon hovered steps back
      const { entry, ep } = src.dataset;
      src.ownerSVGElement.querySelectorAll(".he-item").forEach((g) => {
        const d = g.dataset;
        const related = d.entry === entry || d.ep === entry || (ep && (d.entry === ep || d.ep === ep));
        g.classList.toggle("he-dim", !related);
      });
    }
    const mine = new Set(src.dataset.ids.split(" "));
    const home = src.ownerSVGElement;
    box.querySelectorAll("[data-ids]").forEach((g) => {
      if (g === src || (home && g.ownerSVGElement === home)) return;
      g.classList.toggle("he-dim", !g.dataset.ids.split(" ").some((id) => mine.has(id)));
    });
    const tl = box.querySelector("svg[data-axis]");
    if (tl && tl !== home && src.dataset.from) {
      const [x0, w, t0, t1, y1, y2] = tl.dataset.axis.split(",").map(Number);
      const X = (d) => x0 + ((Math.min(Math.max(toDay(d), t0), t1) - t0) / (t1 - t0)) * w;
      const xa = X(src.dataset.from), xb = Math.max(X(src.dataset.to), xa + 3);
      tl.insertAdjacentHTML("afterbegin", `<rect class="he-band" pointer-events="none" x="${xa.toFixed(1)}" y="${y1}" width="${(xb - xa).toFixed(1)}" height="${y2 - y1}" rx="3" fill="var(--accent)" opacity=".12"/>`);
    }
  };
}

// ---- Overview: one numeric parameter over time, with its ranges ----------------------------

// Numeric parameters with at least two readings in the entries shown.
function heEligible(entries, cat) {
  const by = new Map();
  for (const e of entries) {
    for (const r of e.results || []) {
      const v = r.value_canon ?? (r.unit_review ? null : r.value_num);
      if (!r.code || v == null) continue;
      const p = by.get(r.code) || { code: r.code, name: tt(r.param_name || r.std_name || r.code), unit: cat.params.find((x) => x.code === r.code)?.unit || r.unit || "", points: [] };
      p.points.push({ date: e.date, id: e.id, v, lo: r.ref_low_canon ?? null, hi: r.ref_high_canon ?? null });
      by.set(r.code, p);
    }
  }
  return [...by.values()].filter((p) => p.points.length > 1).map((p) => ({ ...p, points: p.points.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id)) })).sort((a, b) => a.name.localeCompare(b.name));
}

function heResultChart(card, eligible) {
  const cur = eligible.find((p) => p.code === TAB.heParam) || [...eligible].sort((a, b) => b.points.length - a.points.length)[0];
  const options = eligible.map((p) => [p.code, `${p.name} (${num(p.points.length)})`]);
  card.innerHTML = `${heHead(heIcon("blood", 18), tt("Test results"), tt("One numeric parameter over time. The grey band is the range printed on each document; it steps where the range changed."),
    badgeHtml("he-param", tt("Parameter"), esc(cur.name), { right: true, panel: `<div class="opt-panel he-param-list">${pickList("he-param", options, cur.code)}</div>` }))}
    <div class="chart-row" style="--side-w:88px"><div class="chart-plot-box"></div><div class="chart-stats"></div></div>`;
  bindBadges(card);
  card.querySelectorAll('[data-pick="he-param"]').forEach((b) => b.onclick = () => { TAB.heParam = b.dataset.value; heResultChart(card, eligible); });
  heResultPlot(card, cur);
  cardResize(card, () => TAB.heResultH || HE_RESULT_H, (h) => { TAB.heResultH = h; heResultPlot(card, cur); }, 120, 640);
}

// The plot and its stats alone: the card's header and grip stay while the height is dragged.
function heResultPlot(card, cur) {
  const plot = card.querySelector(".chart-plot-box");
  const pts = cur.points, vals = pts.map((p) => p.v);
  const L = 52, R = 10, T = 8, B = 28, H = TAB.heResultH || HE_RESULT_H, W = Math.max(280, plot.clientWidth), pw = W - L - R, ph = H - T - B;
  const lims = pts.flatMap((p) => [p.lo, p.hi]).filter((v) => v != null);
  let vmin = Math.min(...vals, ...lims), vmax = Math.max(...vals, ...lims);
  const pad = (vmax - vmin || Math.abs(vmax) || 1) * 0.12;
  vmin -= pad; vmax += pad;
  const t0 = toDay(pts[0].date), t1 = toDay(pts[pts.length - 1].date), span = Math.max(1, t1 - t0), xp = Math.min(24, pw * 0.04);
  const X = (d) => L + xp + ((toDay(d) - t0) / span) * (pw - 2 * xp), Y = (v) => T + ph - ((v - vmin) / (vmax - vmin)) * ph;
  let body = "";
  // the printed range of each reading holds up to the middle of the way to its neighbours
  const mid = (i) => (i < 0 ? L : i >= pts.length - 1 ? L + pw : (X(pts[i].date) + X(pts[i + 1].date)) / 2);
  pts.forEach((p, i) => {
    if (p.lo == null && p.hi == null) return;
    const yt = p.hi != null ? Y(p.hi) : T, yb = p.lo != null ? Y(p.lo) : T + ph, x0 = mid(i - 1), x1 = mid(i);
    body += `<rect class="he-sband" x="${x0.toFixed(1)}" width="${(x1 - x0).toFixed(1)}" y="${yt.toFixed(1)}" height="${Math.max(1, yb - yt).toFixed(1)}"/>`;
  });
  const step = niceStep((vmax - vmin) / Math.max(3, Math.round(ph / 22)));
  for (let v = Math.ceil(vmin / step) * step; v <= vmax; v += step) body += `<line class="he-fine" x1="${L}" x2="${L + pw}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text class="wb-tick" x="${L - 5}" y="${Y(v).toFixed(1)}" text-anchor="end" dominant-baseline="central">${heNum(+v.toFixed(6))}</text>`;
  // x ticks: months, or years for a long span
  const years = span / (365 * DAY);
  const ticks = [];
  if (years >= 3) for (let y = +pts[0].date.slice(0, 4) + 1; y <= +pts[pts.length - 1].date.slice(0, 4); y++) ticks.push([`${y}-01-01`, String(y)]);
  else {
    const every = Math.max(1, Math.ceil(46 / ((pw / Math.max(1, span / (30.4 * DAY))) || 1)));
    let [y, m] = [+pts[0].date.slice(0, 4), +pts[0].date.slice(5, 7)], i = 0;
    while (`${y}-${String(m).padStart(2, "0")}` <= pts[pts.length - 1].date.slice(0, 7)) {
      const d = `${y}-${String(m).padStart(2, "0")}-01`;
      if (d >= pts[0].date && i % every === 0) ticks.push([d, m === 1 || !ticks.length ? `${WB_MONTHS[m - 1]} ${y}` : WB_MONTHS[m - 1]]);
      m += 1; i += 1;
      if (m > 12) { m = 1; y += 1; }
    }
  }
  for (const [d, label] of ticks) body += `<line class="he-fine" x1="${X(d).toFixed(1)}" x2="${X(d).toFixed(1)}" y1="${T}" y2="${T + ph}"/><text class="wb-tick" x="${X(d).toFixed(1)}" y="${T + ph + 15}" text-anchor="middle">${esc(label)}</text>`;
  const path = pts.map((p, i) => `${i ? "L" : "M"}${X(p.date).toFixed(1)} ${Y(p.v).toFixed(1)}`).join("");
  const color = "#8d99ae"; // one neutral colour, as the tiles of an entry
  body += `<path class="he-sline" d="${path}" fill="none"/>`;
  pts.forEach((p, i) => {
    const range = p.lo != null && p.hi != null ? `${heNum(+p.lo.toFixed(4))}–${heNum(+p.hi.toFixed(4))}` : p.hi != null ? `≤ ${heNum(+p.hi.toFixed(4))}` : p.lo != null ? `≥ ${heNum(+p.lo.toFixed(4))}` : tt("not printed");
    const arrow = p.hi != null && p.v > p.hi ? " ↑" : p.lo != null && p.v < p.lo ? " ↓" : "";
    const tip = heTip(esc(p.date), [[null, tt("Result"), `${heNum(+p.v.toFixed(4))}${cur.unit ? ` ${esc(cur.unit)}` : ""}${arrow}`], [null, tt("Range"), esc(range)]]);
    body += `<g class="he-pt" data-entry="${p.id}" data-from="${p.date}" data-to="${p.date}" data-ids="${p.id}"><rect class="he-hit" x="${mid(i - 1).toFixed(1)}" y="${T}" width="${(mid(i) - mid(i - 1)).toFixed(1)}" height="${ph}" data-tip-at="pointer" data-tip-html="${esc(tip)}"/><circle class="he-rhalo" cx="${X(p.date).toFixed(1)}" cy="${Y(p.v).toFixed(1)}" r="9"/><circle class="he-dot he-rdot" cx="${X(p.date).toFixed(1)}" cy="${Y(p.v).toFixed(1)}" r="3.4"/></g>`;
  });
  plot.innerHTML = `<svg class="wb-svg sl-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${body}<rect class="wb-frame" x="${L}" y="${T}" width="${pw}" height="${ph}" pointer-events="none"/>
    <text class="wb-xtitle" transform="translate(10 ${T + ph / 2}) rotate(-90)" text-anchor="middle">${esc(cur.name)}${cur.unit ? ` (${esc(cur.unit)})` : ""}</text></svg>`;
  plot.querySelectorAll("[data-entry]").forEach((g) => g.onclick = () => { location.hash = `#/health/entry/${g.dataset.entry}`; });
  const last = pts.length - 1, at = (v) => vals.indexOf(v);
  const f = (v) => `${heNum(+v.toFixed(4))}${cur.unit ? ` <small class="he-u">${esc(cur.unit)}</small>` : ""}`;
  // Last, Min and Max point at their reading, Readings at all of them
  const stats = [[tt("Last"), f(vals[last]), [last], pts[last].date], [tt("Min"), f(Math.min(...vals)), [at(Math.min(...vals))], tt("Lowest reading")], [tt("Max"), f(Math.max(...vals)), [at(Math.max(...vals))], tt("Highest reading")], [tt("Readings"), num(pts.length), pts.map((_, i) => i), tt("Number of readings")]];
  const box = card.querySelector(".chart-stats");
  box.innerHTML = stats.map(([l, v, idx, tip], k) => `<div class="chart-stat" data-stat="${k}" data-tip="${esc(tip)}"><span class="chart-stat-label">${l}</span><span class="chart-ribbon" style="--c:${color}">${v}</span></div>`).join("");
  const dots = [...plot.querySelectorAll(".he-pt")];
  box.querySelectorAll("[data-stat]").forEach((el) => {
    const idx = stats[+el.dataset.stat][2];
    el.onmouseenter = () => { el.classList.add("on"); idx.forEach((i) => dots[i]?.classList.add("hl")); };
    el.onmouseleave = () => { el.classList.remove("on"); dots.forEach((d) => d.classList.remove("hl")); };
  });
}

function heRange(entries, params) {
  const today = todayDay();
  const dates = entries.flatMap((e) => [e.date, e.end_date || e.date]);
  let lo = dates.reduce((a, b) => (a < b ? a : b));
  let hi = dates.reduce((a, b) => (a > b ? a : b));
  if (hi < today && entries.some((e) => e.planned)) hi = today;
  const ys = yearList(params);
  if (params.from) lo = params.from;
  else if (params.last && lastSince(params.last)) lo = lastSince(params.last);
  else if (ys.length) lo = `${ys[0]}-01-01`;
  if (params.to) hi = params.to;
  else if (params.last) hi = hi > today ? hi : today;
  else if (ys.length) hi = `${ys[ys.length - 1]}-12-31`;
  if (hi <= lo) hi = fromDay(toDay(lo) + 30 * DAY);
  return { lo, hi, today };
}

function heTimelineAt(entries, cat, lo, hi, today, W, kinds) {
  const left = 16, right = 18, top = 8, S = 26, GAP = 4, LW = 140;
  const span = toDay(hi) - toDay(lo);
  const x = (d) => left + ((toDay(d) - toDay(lo)) / span) * (W - left - right);
  // lanes: items of one row that would touch go one under another
  const rows = HE_TL_ORDER.map((t) => HE_ROWS.find(([k]) => k === t)).map(([type, label]) => {
    const items = entries.filter((e) => e.type === type).map((e) => {
      const a = x(e.date < lo ? lo : e.date);
      // an illness that lasted: the icon at its start, a faint capsule to its end
      const end = type === "illness" && e.end_date ? x(e.end_date > hi ? hi : e.end_date) : 0;
      return { e, end, a: a - S / 2, b: Math.max(a + S / 2, end) };
    }).sort((p, q) => p.a - q.a);
    // Items go side by side when they fit, else one row under another, up to a limit per kind;
    // past it they overlap, spread over all the rows, nudged so that none hides another.
    const lanes = [], M = HE_LANES[type] || 2;
    for (const it of items) {
      let lane = lanes.findIndex((l) => l.b + GAP <= it.a);
      if (lane < 0 && lanes.length < M) lane = lanes.length;
      if (lane < 0) {
        let best = -Infinity;
        lanes.forEach((l, i) => { if (it.a - l.a > best) { best = it.a - l.a; lane = i; } });
        it.a = Math.max(it.a, lanes[lane].a + HE_STEP);
      }
      lanes[lane] = { a: it.a, b: it.b };
      it.lane = lane;
    }
    // what the nudging pushed past the right edge moves back, together with its neighbours
    lanes.forEach((_, lane) => {
      let max = W - S - 2;
      for (let i = items.length - 1; i >= 0; i--) {
        if (items[i].lane !== lane) continue;
        items[i].a = Math.min(items[i].a, max);
        max = items[i].a - HE_STEP;
      }
    });
    const n = Math.max(1, lanes.length);
    const pitch = S + 4;
    return { type, label, items, n, pitch, h: n * pitch + 10 };
  }).filter((r) => r.items.length || kinds.has(r.type));
  let y = top;
  const body = [], labels = [];
  // vertical lines: a fine line every month (while they are at least 12 px apart), the labelled
  // ones every 1, 2, 3, 6 months or 1, 2, 5 years, as far apart as the labels need
  const ticks = [];
  const perMonth = ((W - left - right) * 30.4 * DAY) / span;
  const every = [1, 2, 3, 6, 12, 24, 60].find((n) => n * perMonth >= 64) || 120;
  // zoomed far in: lines of days instead of months
  const perDay = perMonth / 30.4;
  if (perMonth >= 200) {
    const step = [1, 2, 7, 14].find((n) => n * perDay >= 56) || 28;
    for (let t = toDay(lo), i = 0; t <= toDay(hi); t += DAY, i++) {
      const d = fromDay(t), major = i % step === 0;
      if (major || perDay >= 12) ticks.push([d, major ? `${+d.slice(8)} ${HE_MONTHS[+d.slice(5, 7) - 1]}${i === step ? ` ${d.slice(0, 4)}` : ""}` : "", major]);
    }
  } else for (let [yr, m] = [+lo.slice(0, 4), +lo.slice(5, 7)]; `${yr}-${String(m).padStart(2, "0")}` <= hi.slice(0, 7); m += 1) {
    if (m > 12) { yr += 1; m = 1; }
    const d = `${yr}-${String(m).padStart(2, "0")}-01`;
    if (d < lo || d > hi) continue;
    const major = every >= 12 ? m === 1 && yr % (every / 12) === 0 : (m - 1) % every === 0;
    if (!major && perMonth < 12) continue;
    ticks.push([d, major ? (every >= 12 ? String(yr) : m === 1 || !ticks.some((t) => t[1]) ? `${HE_MONTHS[m - 1]} ${yr}` : HE_MONTHS[m - 1]) : "", major]);
  }
  rows.forEach((r, i) => {
    if (i) { body.push(`<line class="he-sep" x1="0" x2="${W}" y1="${y - 1}" y2="${y - 1}"/>`); labels.push(`<line class="he-sep" x1="0" x2="${LW}" y1="${y - 1}" y2="${y - 1}"/>`); }
    labels.push(`<text class="he-rowlabel he-g-${heGroup({ type: r.type })}" x="0" y="${y + 18}">${esc(r.label)}</text>`);
    for (const { e, a, lane, end } of r.items) {
      const tip = heTip(esc(e.title), [[null, HE_TYPE_NAME[e.type] || e.type, esc(heWhen(e))], ...(e.planned ? [[null, tt("Status"), "planned"]] : [])]);
      const cx = a + S / 2, cy = y + 5 + lane * r.pitch + S / 2;
      const lasted = end > cx + S / 2 ? `<rect class="he-span" x="${cx}" y="${cy - 8}" width="${(end - cx).toFixed(1)}" height="16" rx="8"/>` : "";
      body.push(`<g class="he-item he-g-${heGroup(e)} ${e.planned ? "planned" : ""}" data-entry="${e.id}" data-from="${e.date}" data-to="${e.end_date || e.date}" data-ids="${e.id}" data-type="${e.type}" data-ep="${e.episode_id || ""}" data-cx="${cx}" data-cy="${cy}" data-tip-html="${esc(tip)}">${lasted}<circle cx="${cx}" cy="${cy}" r="${S / 2}"/><svg x="${cx - 9}" y="${cy - 9}" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="none">${HE_ICON[heTlIcon(e)]}</svg></g>`);
    }
    y += r.h;
  });
  const axisY = y + 4, H = axisY + 22;
  const grid = ticks.map(([d, l, major]) => `<line class="he-grid${major ? "" : " minor"}" x1="${x(d)}" x2="${x(d)}" y1="${top}" y2="${axisY}"/>${l ? `<text class="he-tick" x="${x(d)}" y="${axisY + 15}" text-anchor="middle">${esc(l)}</text>` : ""}`).join("");
  const now = today >= lo && today <= hi ? `<line class="he-today" x1="${x(today)}" x2="${x(today)}" y1="${top}" y2="${axisY}"/>` : "";
  const lanes = Math.max(0, ...rows.map((r) => r.n));
  return { lanes, H, svg: `<svg class="he-svg-chart" data-axis="${left},${W - left - right},${toDay(lo)},${toDay(hi)},${top},${axisY}" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><line class="he-axis" x1="0" x2="${W}" y1="${axisY}" y2="${axisY}"/>${grid}${now}${body.join("")}</svg>`, labels: `<svg class="he-svg-chart" width="${LW}" height="${H}" viewBox="0 0 ${LW} ${H}"><line class="he-axis" x1="0" x2="${LW}" y1="${axisY}" y2="${axisY}"/>${labels.join("")}</svg>` };
}


// The timeline is as wide as the screen, or 260 px a year and scrolled sideways, with the row
// names kept on the left. A drag across it zooms into those days (`holder.zoom`, until Reset).
function heTimeline(holder, entries, cat, params) {
  const all = entries;
  let { lo, hi, today } = heRange(entries, params);
  if (hi <= lo) hi = fromDay(toDay(lo) + 30 * DAY);
  const zoom = holder.zoom;
  const kinds = new Set(entries.map((e) => e.type)); // the rows stay while zoomed
  if (zoom) {
    [lo, hi] = zoom;
    entries = entries.filter((e) => e.date <= hi && (e.end_date || e.date) >= lo);
  }
  const view = Math.max(260, (holder.clientWidth || 800) - 148);
  const years = (toDay(hi) - toDay(lo)) / (365 * DAY);
  const t = heTimelineAt(entries, cat, lo, hi, today, Math.round(zoom ? view : Math.max(view, years * 260)), kinds);
  holder.innerHTML = `<div class="he-tl"><div class="he-tl-labels">${t.labels}</div><div class="he-tl-scroll">${t.svg}</div></div>`;
  const sc = holder.querySelector(".he-tl-scroll");
  sc.scrollLeft = sc.scrollWidth;
  holder.querySelectorAll("[data-entry]").forEach((g) => g.onclick = () => { location.hash = `#/health/entry/${g.dataset.entry}`; });
  // a vertical line at the pointer with the exact date on the axis (as the charts of an activity)
  const svg = sc.querySelector("svg[data-axis]");
  const [x0, w, t0, t1, yTop, yAxis] = svg.dataset.axis.split(",").map(Number);
  const crossHtml = `<g class="he-cross" pointer-events="none" hidden><line y1="${yTop}" y2="${yAxis}"/><rect y="${yAxis + 2}" height="17" rx="4"/><text y="${yAxis + 14}" text-anchor="middle"></text></g>`;
  // under the icons: the line runs behind them
  const firstItem = svg.querySelector(".he-item");
  if (firstItem) firstItem.insertAdjacentHTML("beforebegin", crossHtml); else svg.insertAdjacentHTML("beforeend", crossHtml);
  const cross = svg.querySelector(".he-cross");
  svg.addEventListener("mousemove", (ev) => {
    // over an icon the line sits at its centre, starts under it and shows the day of that entry
    // (over the capsule of an illness it follows the pointer as elsewhere)
    const item = ev.target.classList?.contains("he-span") ? null : ev.target.closest?.(".he-item");
    let x = ev.clientX - svg.getBoundingClientRect().left;
    if (item) x = +item.dataset.cx;
    cross.querySelector("line").setAttribute("y1", item ? +item.dataset.cy + 13 : yTop);
    if (x < x0 || x > x0 + w) { cross.setAttribute("hidden", ""); return; }
    const label = item ? item.dataset.from : fromDay(Math.round(t0 + ((x - x0) / w) * (t1 - t0)));
    cross.removeAttribute("hidden");
    cross.querySelector("line").setAttribute("x1", x); cross.querySelector("line").setAttribute("x2", x);
    const text = cross.querySelector("text"); text.setAttribute("x", x); text.textContent = label;
    const r = cross.querySelector("rect"); r.setAttribute("x", x - 36); r.setAttribute("width", 72);
  });
  svg.addEventListener("mouseleave", () => cross.setAttribute("hidden", ""));
  const redraw = (next) => { holder.zoom = next; heTimeline(holder, all, cat, params); };
  heDragZoom(svg, x0, w, yTop, yAxis, (a, b) => {
    const day = (x) => Math.round((t0 + ((x - x0) / w) * (t1 - t0)) / DAY) * DAY;
    let from = day(a), to = day(b);
    const short = 14 * DAY - (to - from); // never closer than two weeks
    if (short > 0) { from -= Math.floor(short / DAY / 2) * DAY; to = from + 14 * DAY; }
    redraw([fromDay(from), fromDay(to)]);
  });
  if (!zoom) return;
  holder.querySelector(".he-tl").insertAdjacentHTML("beforeend", `<button type="button" class="chart-reset" title="${tt("Reset zoom")}">${REFRESH_SVG}</button>`);
  holder.querySelector(".chart-reset").onclick = () => redraw(null);
}

// A drag with the mouse over the plot (not from an icon): the stretch is marked and, on release,
// handed to `done` (x of both ends). Touch keeps scrolling.
function heDragZoom(svg, x0, w, yTop, yAxis, done) {
  const at = (ev) => Math.max(x0, Math.min(x0 + w, ev.clientX - svg.getBoundingClientRect().left));
  let from = null, box = null, dragged = false;
  const end = () => { box?.remove(); box = null; from = null; };
  svg.addEventListener("pointerdown", (ev) => {
    dragged = false;
    if (ev.pointerType !== "mouse" || ev.button !== 0) return;
    if (ev.target.closest(".he-item") && !ev.target.classList.contains("he-span")) return;
    ev.preventDefault(); // no text selection
    from = at(ev);
  });
  svg.addEventListener("pointermove", (ev) => {
    if (from == null) return;
    const to = at(ev);
    if (!box && Math.abs(to - from) < 5) return;
    if (!box) {
      dragged = true;
      svg.setPointerCapture(ev.pointerId);
      svg.insertAdjacentHTML("beforeend", `<rect class="he-select" pointer-events="none" y="${yTop}" height="${yAxis - yTop}"/>`);
      box = svg.lastElementChild;
    }
    box.setAttribute("x", Math.min(from, to));
    box.setAttribute("width", Math.abs(to - from));
  });
  svg.addEventListener("pointerup", (ev) => {
    const a = from, b = at(ev), marked = box != null;
    end();
    if (marked && Math.abs(b - a) >= 5) done(Math.min(a, b), Math.max(a, b));
  });
  svg.addEventListener("pointercancel", end);
  // the click that ends a drag opens nothing
  svg.addEventListener("click", (ev) => { if (dragged) { ev.stopPropagation(); dragged = false; } }, true);
}

// ---- List: the same table as Activities › List ---------------------------------------------

const heKindName = (e, cat) => (e.type === "test" ? heCatName(cat, "kinds", e.kind) || tt("Test") : e.type === "illness" ? tt("Illness") : HE_TYPE_NAME[e.type]);
const heCut = (t, n = 70) => (t && t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t || "");
const heSummary = (e) => {
  if (e.summary) return e.summary;
  if (e.type === "illness") return heCut(e.title);
  if (e.type === "vaccination") return [e.vaccine, e.disease && tt("against {0}", e.disease)].filter(Boolean).join(" ");
  if (e.type === "test") return e.results.length ? `${ttn(e.results.length, "{0} result", "{0} results", num(e.results.length))}` : heCut(e.findings || e.exam_findings || "");
  return heCut(e.reason || e.findings || "");
};
const HE_SORT = {
  date: (e) => e.date, type: (e, cat) => heKindName(e, cat), area: (e, cat) => heCatName(cat, "areas", e.area),
  doctor: (e) => e.doctor || "", place: (e) => e.place || "", files: (e) => heFileCount(e),
};

function heList(box, data, cat, params) {
  const sort = HE_SORT[params.sort] ? params.sort : "date", dir = params.dir === "asc" ? "asc" : "desc";
  const rows = [...data.entries].sort((a, b) => {
    const x = HE_SORT[sort](a, cat), y = HE_SORT[sort](b, cat);
    return (x < y ? -1 : x > y ? 1 : b.id - a.id) * (dir === "asc" ? 1 : -1);
  });
  // Group related: the entries of an illness follow it (by date among themselves, not among
  // the others); an entry whose illness is not in the list stays where its date puts it.
  const kids = new Set();
  if (params.hgroup === "on") {
    const byId = new Map(rows.map((r) => [r.id, r])), by = new Map();
    // one level: an entry under its parent, unless that parent is itself under another one
    const kid = (r) => r.episode_id && byId.has(r.episode_id) && !(byId.get(r.episode_id).episode_id && byId.has(byId.get(r.episode_id).episode_id));
    for (const r of rows) if (kid(r)) (by.get(r.episode_id) ?? by.set(r.episode_id, []).get(r.episode_id)).push(r);
    const grouped = [];
    for (const r of rows) {
      if (kid(r)) continue;
      grouped.push(r);
      for (const k of by.get(r.id) || []) { grouped.push(k); kids.add(k.id); }
    }
    rows.splice(0, rows.length, ...grouped);
  }
  const dim = (t) => (t ? esc(t) : `<span class="hint">–</span>`);
  const columns = [
    { key: "date", label: tt("Date"), icon: "date", sort: true, render: (e) => `${e.date_tbd ? `<span class="hint">${tt("to be set")}</span>` : esc(e.date)}${e.planned ? ` <span class="hint">${tt("planned")}</span>` : ""}` },
    { key: "type", label: tt("Type"), icon: "type", sort: true, render: (e) => `<span class="he-g-${heGroup(e)}">${heName(heIconOf(e), heKindName(e, cat))}</span>` + (e.review ? ` <span class="seg-badge">${tt("to review")}</span>` : "") },
    { key: "area", label: tt("Area"), sort: true, render: (e) => (e.area ? `<span class="he-area">${heName(heAreaIcon(e.area), heCatName(cat, "areas", e.area))}</span>` : dim("")) },
    { key: "doctor", label: tt("Doctor"), sort: true, render: (e) => (e.type === "illness" ? "" : dim(e.doctor)) },
    { key: "summary", label: tt("Summary"), render: (e) => dim(heSummary(e)) },
    { key: "files", label: tt("Files"), sort: true, num: true, render: (e) => (heFileCount(e) ? `<span class="he-clipn">${heIcon("clip", 14)}${num(heFileCount(e))}</span>` : `<span class="hint">–</span>`) },
    { key: "actions", label: "", cls: "actions", render: (e) => `<button class="icon delete" data-he-del="${e.id}" title="${tt("Delete entry")}" aria-label="${tt("Delete entry")}">${ICON.trash}</button>` },
  ];
  const body = data.entries.length ? tableHtml(columns, rows, { ...params, sort, dir }, rows.length) : hint(tt("No entries for these filters. Use Add to enter a visit, a test, a vaccination or an illness."));
  box.innerHTML = `<div class="card he-list">${body}</div>`;
  bindTable("#/health/list", { ...params, sort, dir });
  box.querySelectorAll("tbody tr").forEach((tr, i) => tr.classList.toggle("he-child", kids.has(rows[i]?.id)));
  const open = (id) => { location.hash = `#/health/entry/${id}`; };
  box.querySelectorAll("tbody tr").forEach((tr, i) => tr.onclick = (ev) => {
    if (ev.target.closest("[data-he-del]")) return;
    ev.preventDefault();
    open(rows[i].id);
  });
  box.querySelectorAll("[data-he-del]").forEach((b) => b.onclick = async (ev) => {
    ev.stopPropagation();
    const e = rows.find((x) => x.id === +b.dataset.heDel);
    if (!(await heConfirm(`${tt("Delete this {0} from {1}?", ttLow(heKindName(e, cat)), e.date)}${e.files.length ? tt(" Its files go too.") : ""}`, tt("Delete")))) return;
    await heApi(`entries/${e.id}`, { method: "DELETE" });
    route();
  });
  if (params.entry) location.replace(`#/health/entry/${params.entry}`);
}

// ---- one entry: its own window -----------------------------------------------------------------

const heMedlineSearch = (name) => `https://vsearch.nlm.nih.gov/vivisimo/cgi-bin/query-meta?v%3Aproject=medlineplus&query=${encodeURIComponent(name)}`;

// Where a result lies against the range printed on the document: a neutral bar (no colours of
// "good" or "bad"), only when the value and the printed range are numbers. An open range
// (≤ 5, ≥ 3) runs to the edge of the bar.
function heRangeBar(r) {
  const v = r.value_num, lo = r.ref_low, hi = r.ref_high;
  if (v == null || (lo == null && hi == null)) return "";
  const pts = [v, lo, hi].filter((x) => x != null), mn = Math.min(...pts), mx = Math.max(...pts);
  const ext = mx - mn || Math.abs(mx) * 0.5 || 1;
  let a = mn - ext * 0.25, b = mx + ext * 0.25;
  const open = Math.max(ext, Math.abs(lo ?? hi) * 0.5); // an open range gets a visible stretch of the bar
  if (lo == null) a = Math.min(a, hi - open);
  if (hi == null) b = Math.max(b, lo + open);
  const W = 120, X = (x) => ((x - a) / (b - a)) * W;
  const x0 = lo == null ? 0 : X(lo), x1 = hi == null ? W : X(hi);
  const tip = tt("Result {0}{1} · printed range {2} – {3}", heNum(v), r.unit ? " " + r.unit : "", lo != null ? heNum(lo) : "…", hi != null ? heNum(hi) : "…");
  return `<svg class="he-rbar" width="${W}" height="16" viewBox="0 0 ${W} 16" data-tip="${esc(tip)}"><rect x="0" y="6" width="${W}" height="4" rx="2" class="he-rbar-track"/><rect x="${x0.toFixed(1)}" y="4" width="${Math.max(2, x1 - x0).toFixed(1)}" height="8" rx="3" class="he-rbar-range"/><circle cx="${X(v).toFixed(1)}" cy="8" r="4.5" class="he-rbar-dot"/></svg>`;
}

// The description of a parameter in one line (the whole text on hover), the source link after it.
const heWhat = (text, link) => `<div class="he-what"><span class="he-cut" data-tip="${esc(text)}">${esc(text)}</span><span class="hint">${link}</span></div>`;

function heResultsHtml(e) {
  if (!e.results.length) return "";
  const rows = e.results.map((r) => {
    const value = r.value_num != null ? `${heNum(r.value_num)}${r.unit ? " " + esc(r.unit) : ""}` : esc(r.value_text ?? "");
    const canon = r.value_canon != null && r.unit && r.canon_unit && r.unit !== r.canon_unit ? ` <span class="hint" data-tip="${tt("In the parameter's own unit")}">≈ ${heNum(r.value_canon)} ${esc(r.canon_unit)}</span>` : "";
    const range = r.ref_text || (r.ref_low != null && r.ref_high != null ? `${heNum(r.ref_low)}–${heNum(r.ref_high)}` : r.ref_high != null ? `≤ ${heNum(r.ref_high)}` : r.ref_low != null ? `≥ ${heNum(r.ref_low)}` : "");
    const flag = r.flag === "high" ? `<span class="he-flag high" data-tip="${tt("Above the printed range")}">↑</span> ` : r.flag === "low" ? `<span class="he-flag low" data-tip="${tt("Below the printed range")}">↓</span> ` : "";
    const open = r.code ? "" : ` <span class="seg-badge" data-tip="${tt("Not matched to a parameter yet")}">${tt("to review")}</span>`;
    const unitNote = r.unit_review ? ` <span class="seg-badge" data-tip="${tt("No conversion known for this unit")}">${tt("unit?")}</span>` : "";
    const name = r.param_name || r.std_name || r.raw_name || r.code || "?";
    const link = (url, text) => `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${text}</a>`;
    const search = `${link(heMedlineSearch(name), tt("Search MedlinePlus ↗"))}`;
    // null: not looked up yet (done when the page opens); "": looked up, no sure match
    // the person's own comment takes the place of the description and its link
    const info = !r.code ? "" : r.param_comment
      ? heWhat(r.param_comment, "")
      : r.info_text
      ? heWhat(r.info_text, link(r.info_url, tt("MedlinePlus ↗")))
      : r.info_text === ""
        ? search
        : `<span class="hint" data-he-info="${esc(r.code)}" data-name="${esc(name)}" data-tip="${tt("Looks the name up at MedlinePlus (U.S. National Library of Medicine). Only the parameter's name is sent.")}">${tt("Looking up…")}</span>`;
    return `<tr${r.code ? ` data-he-code="${esc(r.code)}"` : ""}><td>${esc(tt(name))}${open}${r.test_code ? `<small class="he-tcode" data-tip="${tt("The code of the test as printed on the document")}">${esc(r.test_code)}</small>` : ""}</td><td class="num">${flag}<b>${value}</b>${canon}${unitNote}</td><td class="num"><span class="he-cut" data-tip="${esc(range)}">${esc(range) || `<span class="hint">–</span>`}</span></td><td class="he-rb">${heRangeBar(r)}</td><td class="he-info">${info}</td></tr>`;
  }).join("");
  return `<table class="data he-res he-res-r"><thead><tr><th>${tt("Parameter")}</th><th class="num">${tt("Result")}</th><th class="num">${tt("Range")}</th><th>${tt("Against the range")}</th><th>${tt("What it is")}</th></tr></thead><tbody>${rows}</tbody></table>`;
}

const heFileUrl = (f) => `api/health/files/${f.id}?${hePerson()}`;
const heIsImage = (f) => f.mime.startsWith("image/") && f.ext !== "heic";
// How the picture viewer takes a file; null: it is not one for it.
const heViewKind = (f) => (f.mime === "application/dicom" ? "dicom" : heIsImage(f) ? "image" : f.ext === "zip" ? "zip" : null);
// The pictures and DICOM files of the entry are one stack, by name; a ZIP is a stack of its own.
function hePictures(e, f) {
  const item = (x) => ({ id: x.id, name: x.name, url: heFileUrl(x), kind: heViewKind(x) });
  const list = heViewKind(f) === "zip" ? [item(f)]
    : e.files.filter((x) => ["dicom", "image"].includes(heViewKind(x))).map(item).sort(byName);
  pictureViewer(list, list.findIndex((x) => x.id === f.id));
}
// The files as a list like the activities of a day (Travels): a picture or an icon, the name, what it is.
function heFilesHtml(e) {
  if (!heFileCount(e)) return "";
  const kind = (f) => (f.mime === "application/pdf" ? "PDF" : f.mime === "application/dicom" ? "DICOM" : heIsImage(f) ? tt("Image") : f.ext.toUpperCase());
  return `<div class="tr-activities he-rows">${e.files.map((f) => `<a class="plain-link" href="${heFileUrl(f)}" data-he-view="${f.id}" title="${esc(f.name)}">
    ${heIsImage(f) ? `<img class="he-row-pic" src="${heFileUrl(f)}" alt="" loading="lazy">` : heIcon("other", 26)}
    <span><b>${esc(f.name)}</b><small>${[kind(f), fmtSize(f.size), String(f.created_at || "").slice(0, 10)].filter(Boolean).join(" · ")}</small></span>
    <button type="button" class="icon delete" data-he-file-del="${f.id}" title="${tt("Delete file")}" aria-label="${tt("Delete file")}">${ICON.trash}</button></a>`).join("")}${heNoteRow(e)}</div>`;
}

// Files kept outside the app: the folder path or note the person saved, a row like a file's.
// A browser may not open a folder from a page, so the path is copied.
const heFileCount = (e) => e.files.length + (e.files_note ? 1 : 0);
const heIsPath = (t) => /^(\\\\|[a-z]:[\\/])/i.test(t);
const HE_COPY_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/></svg>`;
const HE_EYE_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>`;
// Pick files on this computer and look at them in the viewer: a ZIP, or DICOM files and images.
function heViewLocal() {
  const input = Object.assign(document.createElement("input"), { type: "file", multiple: true });
  input.onchange = async () => {
    const items = (await Promise.all([...input.files].map(localItem))).filter(Boolean);
    const zip = items.find((x) => x.kind === "zip");
    const list = zip ? [zip] : items.sort(byName);
    if (!list.length) return heAlert(tt("Nothing to show: pick a ZIP, DICOM files or images."));
    pictureViewer(list);
  };
  input.click();
}
function heNoteRow(e) {
  const note = e.files_note;
  if (!note) return "";
  const path = heIsPath(note);
  const view = tt("Eye: view a ZIP or pictures from your disk, nothing is uploaded.");
  const tip = path ? tt("{0} To open the folder: Copy, then in File Explorer (Win+E) click the address bar (Ctrl+L), paste and press Enter.", view)
    : tt("Where the files are kept, in your own words. {0}", view);
  return `<div class="he-note-row" data-tip="${tip}">${heIcon("folder", 26)}
    <span><b>${path ? esc(note).split(String.fromCharCode(92)).join(String.fromCharCode(92) + "<wbr>") : esc(note)}</b><small>${path ? tt("Folder path") : tt("Note")}</small></span>
    <button type="button" class="icon" data-he-note-view title="${tt("View a file from there")}" aria-label="${tt("View a file from there")}">${HE_EYE_ICON}</button>
    <button type="button" class="icon" data-he-note-copy title="${tt("Copy")}" aria-label="${tt("Copy")}">${HE_COPY_ICON}</button>
    <button type="button" class="icon delete" data-he-note-del title="${tt("Remove")}" aria-label="${tt("Remove")}">${ICON.trash}</button></div>`;
}

// A tooltip in one look: a title, then rows of name and value (a small colour square optional).
const heTip = (title, rows, sections = []) => `<div class="he-tt"><div class="he-tt-title">${title}</div>${rows.map(([color, name, val]) => `<div class="he-tt-row">${color ? `<i style="background:${color}"></i>` : ""}<span>${name}</span><b>${val}</b></div>`).join("")}${sections.join("")}</div>`;
const heTipSec = (label, rows) => `<div class="he-tt-sec">${label}</div>${rows.map(([name, val]) => `<div class="he-tt-row"><span>${name}</span><b>${val}</b></div>`).join("")}`;

const heText = (t) => (t ? `<div class="he-text">${esc(t)}</div>` : "");

// ---- one entry: a page with cards, like an activity ------------------------------------------

const heKv = (rows) => {
  const list = rows.filter(([, v]) => v);
  return list.length ? `<dl class="he-kv">${list.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>` : "";
};
const heCard = (cls, title, tip, icon, body) => `<div class="card night-tile he-tile ${cls}"><h3 class="tile-title" data-tip="${esc(tip)}">${icon}<span>${title}</span></h3>${body}</div>`;

function heEntryCards(e, cat, hist = {}) {
  const exam = e.modality ? [e.modality, e.region, e.side && (e.side === "both" ? tt("both sides") : e.side === "L" ? "left" : "right")].filter(Boolean).join(" · ") : "";
  const dv = e.doctor_visits;
  const nthOf = (v) => (v?.n ? (v.total > 1 ? tt("{0} of {1} visits · first on {2}", trOrdinal(v.n), num(v.total), esc(v.first)) : tt("1 visit")) : "");
  const nth = nthOf(dv);
  const who = e.doctor || e.place
    ? `${e.doctor ? `<div class="he-who"><b>${esc(e.doctor)}</b>${nth ? `<small>${nth}</small>` : ""}</div>` : ""}
      ${e.place ? `<div class="he-where"><b>${esc(e.place)}</b>${e.place_address ? `<small>${esc(e.place_address)}</small>` : ""}${nthOf(e.place_visits) ? `<small>${nthOf(e.place_visits)}</small>` : ""}</div>` : ""}`
    : hint(tt("No doctor or place recorded."));
  const vacc = e.type === "vaccination" ? [[tt("Vaccine"), esc(e.vaccine || "")], [tt("Against"), esc(e.disease || "")], [tt("Dose"), e.dose ? num(e.dose) : ""], [tt("Batch"), esc(e.batch || "")]] : [];
  const cards = [], top = []; // top: the first row of tiles, of one size
  const typeName = e.type === "visit" || e.type === "procedure" ? heCatName(cat, "areas", e.area) || (e.type === "procedure" ? tt("Procedure") : tt("Doctor visit")) : heKindName(e, cat);
  const day = (iso) => (iso ? String(iso).slice(0, 10) : "");
  const dateLabel = e.type === "test" ? tt("Results date") : e.type === "visit" ? tt("Visit date") : e.type === "procedure" ? tt("Procedure date") : e.type === "illness" ? tt("Illness dates") : tt("Date");
  const added = day(e.created_at), revised = day(e.updated_at);
  const extra = [
    ...vacc, [tt("Exam"), esc(exam)],
    [tt("Status"), e.review ? `<span class="seg-badge">${tt("to review")}</span>` : ""],
  ];
  top.push(`<div class="card night-tile he-tile he-type"><h3 class="tile-title">${heIcon(heIconOf(e), 18, heGroup(e))}<span class="he-type-name">${esc(typeName)}</span></h3>${heKv([
    [dateLabel, esc(heWhen(e)) + (e.planned ? ` <span class="seg-badge">${tt("planned")}</span>` : "")],
    [tt("Added date"), esc(added)],
    [tt("Last revision"), e.updated_at && Date.parse(e.updated_at) - Date.parse(e.created_at) > 2000 ? esc(revised) : "none"],
    ...extra,
  ])}</div>`);
  const illness = e.type === "illness";
  const row = (id, type, title, small) => `<a class="plain-link" href="#/health/entry/${id}">${heIcon(heIconOf({ type }), 26, heGroup({ type }))}<span><b>${esc(title)}</b><small>${esc(small)}</small></span></a>`;
  // only what lies within 3 years before and 1 month after this entry
  const [from, to] = [new Date(`${e.date}T00:00:00Z`), new Date(`${e.date}T00:00:00Z`)];
  from.setUTCFullYear(from.getUTCFullYear() - 3);
  to.setUTCMonth(to.getUTCMonth() + 1);
  const near = (d) => d >= fromDay(+from) && d <= fromDay(+to);
  const links = [
    e.episode_id && near(e.episode_date || e.date) ? row(e.episode_id, e.episode_type || "illness", e.episode_title, tt("The {0} this belongs to", e.episode_type || tt("illness"))) : "",
    ...e.pinned.filter((p) => near(p.date)).map((p) => row(p.id, p.type, p.title, `${HE_TYPE_NAME[p.type] || p.type} · ${p.date}`)),
  ].join("");
  const related = () => heCard("text", tt("Related"), tt("The illness, visit or procedure this belongs to, and what belongs to this one."), heIcon("illness", 18), links ? `<div class="tr-activities he-rows">${links}</div>` : hint(tt("Nothing is linked yet.")));
  // An illness has its symptoms and what belongs to it instead of the doctor and the attachments.
  if (illness) top.push(heCard("text", tt("Symptoms"), tt("What the illness showed."), heIcon("illness", 18), heText(e.title)), related());
  else top.push(heCard("who", tt("Doctor and place"), tt("Who did it and where."), heIcon("visit", 18), who), related());
  if (!illness) top.push(heCard("files", `${tt("Attachments")}${heFileCount(e) ? ` (${num(heFileCount(e))})` : ""}`, tt("Scans, photos and documents of this entry. Add a file with the button at the top, or drop it on the page."), heIcon("clip", 18),
    heFileCount(e) ? heFilesHtml(e) : hint(tt("No files yet."))));
  const text = [];
  const texts = [
    [e.reason, tt("Reason"), tt("Why it was done."), "visit"], [e.findings, tt("Findings"), tt("What was found."), "imaging"],
    [e.recommendations, tt("Recommendations"), tt("What the doctor advises. Referrals are the last lines."), "other"], [e.notes, tt("Notes"), tt("Your own notes."), "other"],
  ].filter(([t]) => t);
  // a long text (over 300 characters) takes the empty places left in the last row of the cards
  const free = (3 - (texts.length % 3)) % 3;
  const longest = free ? texts.reduce((best, t, i) => (i >= texts.length - (3 - free) && t[0].length > 300 && (best < 0 || t[0].length > texts[best][0].length) ? i : best), -1) : -1;
  texts.forEach(([t, title, tip, icon], i) => cards.push(heCard(`text he-min3${i === longest ? ` span${1 + free}` : ""}`, title, tip, heIcon(icon, 18), heText(t))));
  const reviewAt = cards.length; // the review sits under the notes, right before the results
  if (e.results.length) cards.push(heCard("wide", tt("Results ({0})", num(e.results.length)), tt("Every measured value with the range printed on the document."), heIcon("blood", 18), heResultsHtml(e)));
  if (e.dental.length || e.area === "dentistry") cards.push(`<div class="card night-tile he-tile wide he-teeth-card"><h3 class="tile-title" data-tip="${tt("The teeth as of this visit. Point at a tooth for its records and visits; the teeth treated at this visit have a frame.")}">${heIcon("dentistry", 18)}<span>${tt("Teeth")}</span><span class="he-asof">${tt("State as of {0}", esc(e.date))}</span></h3><div data-he-teeth></div></div>`);
  const tiles = heHistoryTiles(e, hist);
  if (tiles) cards.push(tiles);
  if (e.dental.length) {
    const rows = e.dental.map((d) => `<tr data-he-row data-tooth="${d.tooth}" data-surf="${esc(d.surfaces)}"><td class="num"><b>${d.tooth}</b></td><td>${esc(d.surfaces)}</td><td data-tip="${esc(tt(d.code_description || ""))}">${esc(tt(d.code_name))}</td><td>${esc(d.material || "")}</td></tr>`).join("");
    cards.push(heCard("wide", tt("Dental records"), tt("The teeth treated or marked at this visit."), heIcon("dentistry", 18), `<table class="data he-res"><thead><tr><th class="num">${tt("Tooth")}</th><th>${tt("Surfaces")}</th><th>${tt("State")}</th><th>${tt("Material")}</th></tr></thead><tbody>${rows}</tbody></table>`));
  }
  const review = heEntryReview(e, cat);
  const first = `<div class="he-top n${top.length}">${top.join("")}</div>`;
  return first + (review ? cards.slice(0, reviewAt).join("") + review + cards.slice(reviewAt).join("") : cards.join(""));
}

// ---- Dental chart ---------------------------------------------------------------------------
// Six zones per tooth: the five surfaces of the crown seen from above (M mesial, D distal, B
// buccal, L lingual / palatal, O occlusal — incisal on the front teeth) and the root. FDI
// numbers; the right side of the patient on the left of the screen; mesial is towards the middle.

const HE_TOOTH_COLORS = { red: "#e0646c", green: "#5fb37c", beige: "#e6d3a8", "yellow-green": "#b9cf52", "grey-blue": "#8f9bb3", "pink-violet": "#b673b8", yellow: "#f0d460", orange: "#ee9f5e", blue: "#4c7fd6", brown: "#a67c52", magenta: "#d4549a", mint: "#7fd6c2", grey: "#a8aeb8", pink: "#f0a0b8", teal: "#4db6ac", rust: "#c77d4f", sand: "#d9c9a3" };
// restorations get a colour of their own, so a crown is not mistaken for a plain grey tooth
const HE_CODE_COLORS = { crown: "#d9b34a", temp_crown: "#f0a0b8", bridge_pontic: "#8fa3b8", denture: "#f0b3b3", veneer: "#9fd0e6", implant: "var(--he-steel-light)" };
const heToothColor = (c, code) => HE_CODE_COLORS[code] || HE_TOOTH_COLORS[c] || "#a8aeb8";
const HE_UPPER = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28];
const HE_LOWER = [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38];
const HE_TOOTH_NAMES = [tt("central incisor"), tt("lateral incisor"), tt("canine"), tt("first premolar"), tt("second premolar"), tt("first molar"), tt("second molar"), tt("third molar")];
const HE_QUADRANT = ["", tt("Upper right"), tt("Upper left"), tt("Lower left"), tt("Lower right")];

// crown outlines (0..1, mesial side at the right; mirrored on the other half)
const HE_CROWNS = {
  incisor: [[0.04, 0.32], [0.16, 0.17], [0.46, 0.1], [0.81, 0.1], [0.96, 0.2], [0.97, 0.46], [0.82, 0.73], [0.56, 0.91], [0.4, 0.93], [0.19, 0.78], [0.06, 0.54]],
  canine: [[0.06, 0.48], [0.18, 0.32], [0.53, 0.08], [0.64, 0.09], [0.87, 0.28], [0.96, 0.49], [0.81, 0.77], [0.58, 0.94], [0.37, 0.87], [0.16, 0.71]],
  premolar: [[0.05, 0.42], [0.16, 0.17], [0.43, 0.07], [0.65, 0.09], [0.87, 0.23], [0.96, 0.47], [0.91, 0.7], [0.74, 0.87], [0.51, 0.94], [0.27, 0.89], [0.09, 0.71]],
  upperMolar: [[0.07, 0.35], [0.17, 0.16], [0.3, 0.11], [0.54, 0.14], [0.74, 0.06], [0.88, 0.14], [0.97, 0.37], [0.91, 0.61], [0.82, 0.75], [0.73, 0.9], [0.53, 0.95], [0.39, 0.89], [0.19, 0.86], [0.04, 0.65]],
  lowerMolar: [[0.03, 0.35], [0.12, 0.18], [0.26, 0.16], [0.41, 0.09], [0.6, 0.14], [0.78, 0.07], [0.92, 0.19], [0.98, 0.4], [0.95, 0.7], [0.83, 0.88], [0.66, 0.93], [0.5, 0.89], [0.34, 0.94], [0.15, 0.86], [0.05, 0.66]],
};
// the width of the crown (share of a cell) and its depth (share of the tallest crown)
const HE_SIZE = { incisorU1: [0.86, 0.5], incisorU2: [0.7, 0.5], incisorL: [0.56, 0.5], canine: [0.74, 0.8], premolar: [0.78, 0.86], molar: [0.98, 1] };
// Roots: one outline per kind of tooth, drawn by hand as points (u across the crown, -0.5..0.5,
// distal on the left; v along the root, 0 at the crown, 1 at the tip), smoothed in the browser.
// [length as a share of the root room, outline, canals]
const HE_ROOTS = {
  incisorU1: [0.9, [[-0.26, 0], [-0.25, 0.2], [-0.22, 0.45], [-0.17, 0.7], [-0.1, 0.9], [-0.05, 1], [0, 1.03], [0.05, 1], [0.1, 0.88], [0.16, 0.66], [0.21, 0.42], [0.24, 0.2], [0.26, 0]], [[[0, 0.02], [-0.01, 0.95]]]],
  incisorU2: [0.86, [[-0.22, 0], [-0.21, 0.25], [-0.2, 0.5], [-0.2, 0.72], [-0.22, 0.9], [-0.2, 1], [-0.15, 1.03], [-0.1, 0.95], [-0.04, 0.78], [0.05, 0.55], [0.14, 0.3], [0.22, 0]], [[[0, 0.02], [-0.15, 0.95]]]],
  incisorL1: [0.84, [[-0.2, 0], [-0.17, 0.3], [-0.13, 0.6], [-0.08, 0.85], [-0.02, 1.02], [0.04, 0.95], [0.09, 0.75], [0.14, 0.5], [0.18, 0.25], [0.2, 0]], [[[0, 0.02], [0, 0.95]]]],
  incisorL2: [0.88, [[-0.21, 0], [-0.19, 0.3], [-0.16, 0.58], [-0.12, 0.82], [-0.08, 0.98], [-0.01, 1.03], [0.05, 0.9], [0.1, 0.68], [0.15, 0.42], [0.2, 0.2], [0.21, 0]], [[[0, 0.02], [-0.04, 0.95]]]],
  canine: [1, [[-0.3, 0], [-0.28, 0.25], [-0.22, 0.5], [-0.15, 0.72], [-0.08, 0.9], [-0.03, 1.02], [0.02, 1.05], [0.07, 0.95], [0.13, 0.78], [0.2, 0.55], [0.26, 0.3], [0.3, 0]], [[[0, 0.02], [0.01, 0.97]]]],
  premolarU1: [0.9, [[-0.3, 0], [-0.3, 0.3], [-0.32, 0.55], [-0.3, 0.8], [-0.25, 0.97], [-0.2, 0.9], [-0.14, 0.68], [-0.04, 0.52], [0.06, 0.62], [0.15, 0.82], [0.2, 0.97], [0.26, 0.9], [0.3, 0.65], [0.3, 0.3], [0.3, 0]], [[[-0.17, 0.02], [-0.24, 0.9]], [[0.17, 0.02], [0.22, 0.9]]]],
  premolarU2: [0.92, [[-0.3, 0], [-0.29, 0.3], [-0.25, 0.6], [-0.18, 0.85], [-0.08, 1], [0, 1.03], [0.08, 0.98], [0.16, 0.82], [0.24, 0.58], [0.29, 0.3], [0.3, 0]], [[[0, 0.02], [0, 0.95]]]],
  premolarL: [0.94, [[-0.26, 0], [-0.24, 0.3], [-0.18, 0.6], [-0.1, 0.85], [-0.03, 1.02], [0.04, 0.98], [0.1, 0.82], [0.17, 0.58], [0.23, 0.3], [0.26, 0]], [[[0, 0.02], [0.01, 0.95]]]],
  molarU: [0.94, [[-0.43, 0], [-0.38, 0.27], [-0.43, 0.57], [-0.53, 0.83], [-0.48, 0.88], [-0.31, 0.73], [-0.25, 0.46], [-0.21, 0.66], [-0.2, 0.94], [-0.13, 1], [-0.06, 0.9], [0.02, 0.66], [0.12, 0.46], [0.2, 0.64], [0.28, 0.74], [0.37, 0.73], [0.44, 0.55], [0.43, 0.29], [0.47, 0]], [[[-0.28, 0], [-0.33, 0.43], [-0.46, 0.8]], [[-0.12, 0], [-0.09, 0.48], [-0.15, 0.94]], [[0.25, 0], [0.32, 0.33], [0.32, 0.69]]]],
  molarL: [0.98, [[-0.46, 0], [-0.41, 0.22], [-0.39, 0.43], [-0.46, 0.71], [-0.51, 0.83], [-0.47, 0.88], [-0.32, 0.8], [-0.24, 0.64], [-0.17, 0.43], [-0.06, 0.33], [0.04, 0.39], [0.13, 0.61], [0.18, 0.83], [0.27, 0.99], [0.33, 0.94], [0.36, 0.69], [0.35, 0.47], [0.42, 0.24], [0.46, 0]], [[[-0.3, 0], [-0.29, 0.44], [-0.45, 0.81]], [[0.24, 0], [0.24, 0.57], [0.29, 0.91]]]],
};

function heSmooth(pts, k = 6) {
  const n = pts.length, f = (v) => v.toFixed(1);
  let d = `M${f(pts[0][0])} ${f(pts[0][1])}`;
  for (let i = 0; i < n; i++) {
    const [p0, p1, p2, p3] = [pts[(i - 1 + n) % n], pts[i], pts[(i + 1) % n], pts[(i + 2) % n]];
    d += `C${f(p1[0] + (p2[0] - p0[0]) / k)} ${f(p1[1] + (p2[1] - p0[1]) / k)} ${f(p2[0] - (p3[0] - p1[0]) / k)} ${f(p2[1] - (p3[1] - p1[1]) / k)} ${f(p2[0])} ${f(p2[1])}`;
  }
  return d + "Z";
}

const heToothName = (t) => `${HE_QUADRANT[Math.floor(t / 10)]} ${HE_TOOTH_NAMES[(t % 10) - 1]}`;

function heToothTip(t, st) {
  const now = new Map();
  for (const [sf, m] of Object.entries(st.surfaces)) now.set(tt(m.name), [...(now.get(tt(m.name)) || []), sf]);
  const rows = [...now.entries()].map(([name, sfs]) => [esc(name), esc(sfs.join(""))]).concat(Object.values(st.marks).map((m) => [esc(tt(m.name)), ""]));
  const secs = [heTipSec(tt("Now"), rows.length ? rows : [[tt("No records"), ""]])];
  if (st.history?.length) secs.push(heTipSec(tt("Visits"), st.history.map((h) => [`${esc(h.date)} · ${esc(tt(h.name))}`, esc([h.surfaces, h.material].filter(Boolean).join(" · "))])));
  return heTip(`<b>${t}</b> · ${esc(heToothName(t))}`, [], secs);
}

function heTeethChart(state, mine, W) {
  const pad = 8, gap = 18, cw = Math.min(80, Math.max(18, (W * 0.75 - 2 * pad - gap) / 16)), chMax = Math.min(72, cw * 0.95), rh = Math.min(84, cw * 1.2);
  const width = 16 * cw + gap + 2 * pad;
  const yUp = 42 + rh, yNum1 = yUp + chMax + 23, yNum2 = yNum1 + 26, yLow = yNum2 + 18;
  const H = yLow + chMax + rh + 34;
  let out = "";
  const draw = (list, upper) => list.forEach((t, i) => {
    const pos = t % 10, half = i < 8; // the left half of the screen: quadrants 1 and 4, mesial on the right
    const kind = pos <= 2 ? "incisor" : pos === 3 ? tt("canine") : pos <= 5 ? "premolar" : "molar";
    const [wf, hf] = HE_SIZE[kind === "incisor" ? (upper ? (pos === 1 ? "incisorU1" : "incisorU2") : "incisorL") : kind];
    const outline = HE_CROWNS[kind === "molar" ? (upper ? "upperMolar" : "lowerMolar") : kind];
    const st = state[t] || { surfaces: {}, marks: {}, history: [] }, marks = st.marks;
    const cx = pad + i * cw + (i >= 8 ? gap : 0) + cw / 2, bw = cw * 0.94 * wf, bh = chMax * hf;
    const yMid = (upper ? yUp : yLow) + chMax / 2, bx = cx - bw / 2, by = yMid - bh / 2;
    const P = (pts, sc = 1) => pts.map(([u, v]) => [cx + ((half ? u : 1 - u) - 0.5) * bw * sc, yMid + (v - 0.5) * bh * sc]);
    const crown = heSmooth(P(outline));
    const code = (c) => marks[c];
    const restoration = ["crown", "temp_crown", "bridge_pontic", "denture", "veneer"].map(code).find(Boolean);
    const hit = `<rect x="${cx - cw / 2}" y="${upper ? yMid - bh / 2 - rh : yMid - bh / 2}" width="${cw}" height="${bh + rh}" fill="transparent"/>`;
    let g = `<g class="he-tooth" data-tooth="${t}" data-tip-html="${esc(heToothTip(t, st))}">`;
    if (mine.has(t)) g += `<rect class="he-tooth-ring" x="${cx - cw / 2 + 1}" y="${(upper ? yMid - bh / 2 - rh : yMid - bh / 2) - 3}" width="${cw - 2}" height="${bh + rh + 6}" rx="8"/>`;
    g += hit;
    if (code("missing")) { out += g + `<path d="${crown}" fill="none" stroke="#b8bdc7" stroke-dasharray="3 3"/></g>`; return; }
    // root: one zone, coloured by what was done to it
    const rootKey = kind === "molar" ? (upper ? "molarU" : "molarL") : kind === "canine" ? tt("canine") : kind === "premolar" ? (upper ? (pos === 4 ? "premolarU1" : "premolarU2") : "premolarL") : upper ? (pos === 1 ? "incisorU1" : "incisorU2") : pos === 1 ? "incisorL1" : "incisorL2";
    const baseY = upper ? by + bh * 0.1 : by + bh * 0.9, dir = upper ? -1 : 1;
    const rootColor = code("implant") ? heToothColor(null, "implant") : code("root_canal") ? heToothColor("yellow-green") : code("needs_endo") ? heToothColor("beige") : code("resected") ? heToothColor("grey-blue") : null;
    // every tooth is a little different: the length and the bend of the tip vary with its number
    const rnd = (k) => { const v = Math.sin(t * 12.9898 + k * 78.233) * 43758.5453; return v - Math.floor(v); };
    const [lenShare, outline2, canals] = HE_ROOTS[rootKey], lenPx = rh * lenShare * (0.88 + rnd(1) * 0.11), tipShift = (rnd(2) - 0.5) * 0.1;
    const RP = ([u, v]) => [cx + (half ? u : -u) * bw * 0.84 + (half ? 1 : -1) * Math.max(0, v - 0.6) * tipShift * bw, baseY + dir * v * lenPx];
    const rootPath = heSmooth(outline2.map(RP), 6);
    const tipPt = RP(outline2.reduce((m, p) => (p[1] > m[1] ? p : m)));
    const rootCanals = canals.map((c) => {
      const points = c.map(RP).map((p) => p.map((n) => n.toFixed(1)).join(" "));
      return points.length === 3 ? `M${points[0]}Q${points[1]} ${points[2]}` : `M${points.join("L")}`;
    }).join("");
    if (code("implant")) {
      const w = Math.min(bw * 0.34, 12), top = baseY, bottom = baseY + dir * rh * 0.85;
      g += `<rect x="${cx - w / 2}" y="${Math.min(top, bottom)}" width="${w}" height="${Math.abs(bottom - top)}" rx="2" fill="${heToothColor(null, "implant")}" opacity=".9"/>`;
      for (let k = 1; k < 8; k++) { const yy = top + (bottom - top) * (k / 8); g += `<path d="M${cx - w / 2 - 1.5} ${yy.toFixed(1)}H${cx + w / 2 + 1.5}" stroke="var(--he-steel)" stroke-width="1.1"/>`; }
    } else {
      g += `<path class="he-root-body" d="${rootPath}" fill="${rootColor || "url(#he-dentin)"}"/><path class="he-root-canal${code("root_canal") ? " treated" : ""}" d="${rootCanals}"/>`;
      if (code("fibre_post") || code("cast_post") || code("standard_post")) g += `<path d="M${cx} ${baseY.toFixed(1)}V${(baseY + dir * rh * 0.6).toFixed(1)}" stroke="var(--he-steel)" stroke-width="2.4" stroke-linecap="round"/>`;
      if (code("periapical_lesion")) g += `<circle cx="${tipPt[0].toFixed(1)}" cy="${(tipPt[1] - dir * 3).toFixed(1)}" r="${Math.max(3.5, bw * 0.15)}" fill="${heToothColor("red")}" fill-opacity=".8"/>`;
    }
    // crown: surfaces by wedges around the middle, the chewing surface in the middle
    const x1 = bx + bw, y1 = by + bh, ix = cx - bw * 0.23, iy = yMid - bh * 0.23, ix1 = cx + bw * 0.23, iy1 = yMid + bh * 0.23;
    const insetX = bw * 0.085, insetY = bh * 0.085;
    const inner = `M${ix} ${iy}Q${cx} ${iy - insetY} ${ix1} ${iy}Q${ix1 + insetX} ${yMid} ${ix1} ${iy1}Q${cx} ${iy1 + insetY} ${ix} ${iy1}Q${ix - insetX} ${yMid} ${ix} ${iy}Z`;
    const top = upper ? "B" : "L", bottom = upper ? "L" : "B", lside = half ? "D" : "M", rside = half ? "M" : "D";
    const fillOf = (sf) => { const m = st.surfaces[sf]; return m ? heToothColor(m.color, m.code) : "none"; };
    const wedge = (sf, d) => `<path class="he-tooth-zone" data-s="${sf}" d="${d}" fill="${fillOf(sf)}"/>`;
    const id = `hc${t}`;
    if (code("retained_root")) { out += g + `<path d="${crown}" fill="none" stroke="#b8bdc7" stroke-dasharray="3 3"/></g>`; return; }
    g += `<clipPath id="${id}"><path d="${crown}"/></clipPath><path d="${crown}" fill="${code("implant") ? "var(--surface)" : "url(#he-enamel)"}"/><g clip-path="url(#${id})">`;
    g += wedge(top, `M${bx} ${by}H${x1}L${ix1} ${iy}Q${cx} ${iy - insetY} ${ix} ${iy}Z`)
      + wedge(bottom, `M${bx} ${y1}H${x1}L${ix1} ${iy1}Q${cx} ${iy1 + insetY} ${ix} ${iy1}Z`)
      + wedge(lside, `M${bx} ${by}V${y1}L${ix} ${iy1}Q${ix - insetX} ${yMid} ${ix} ${iy}Z`)
      + wedge(rside, `M${x1} ${by}V${y1}L${ix1} ${iy1}Q${ix1 + insetX} ${yMid} ${ix1} ${iy}Z`)
      + wedge("O", inner) + "</g>";
    if ((kind === "molar" || kind === "premolar") && !st.surfaces.O && !restoration && !code("implant")) {
      const xy = ([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`;
      const groove = ([u, v]) => xy([cx + u * bw * (half ? 1 : -1), yMid + v * bh]);
      g += `<path class="he-tooth-groove" d="M${groove([-.16, -.01])}Q${groove([-.07, -.08])} ${groove([0, .02])}T${groove([.15, -.03])}${kind === "molar" ? `M${groove([-.05, -.13])}Q${groove([.02, -.04])} ${groove([0, .02])}T${groove([.06, .14])}` : ""}"/>`;
    }
    if (restoration && !code("implant")) {
      const c = heToothColor(restoration.color, restoration.code);
      g += `<path d="${crown}" fill="${c}" fill-opacity=".55" stroke="${c}" stroke-width="2.4"/><path d="${heSmooth(P(outline, 0.7))}" fill="none" stroke="#fff" stroke-opacity=".75" stroke-width="1.2"/><path d="${heSmooth(P(outline, 0.4))}" fill="${c}" fill-opacity=".5" stroke="none"/>`;
    } else if (code("implant")) {
      g += `<path d="${crown}" fill="none" stroke="#b8bdc7" stroke-dasharray="3 3"/><circle cx="${cx}" cy="${yMid}" r="${Math.min(bw, bh) * 0.28}" fill="${heToothColor(null, "implant")}" stroke="var(--he-steel)" stroke-width="1.2"/><path d="M${cx - 2.6} ${yMid}H${cx + 2.6}M${cx} ${yMid - 2.6}V${yMid + 2.6}" stroke="#fff" stroke-width="1.2"/>`;
    } else g += `<path class="he-tooth-outline" d="${crown}"/>`;
    if (code("to_extract")) g += `<path d="M${bx + 3} ${by + 3}L${x1 - 3} ${y1 - 3}M${x1 - 3} ${by + 3}L${bx + 3} ${y1 - 3}" stroke="${heToothColor("red")}" stroke-width="2.2" stroke-linecap="round"/>`;
    if (code("calculus")) g += `<circle cx="${bx + bw * 0.12}" cy="${by + bh * 0.14}" r="2.2" fill="${heToothColor("blue")}"/><circle cx="${x1 - bw * 0.12}" cy="${y1 - bh * 0.14}" r="2.2" fill="${heToothColor("blue")}"/>`;
    if (code("orthodontic_bracket")) g += `<path d="M${bx - 2} ${yMid}H${x1 + 2}" stroke="var(--he-steel-light)" stroke-width="1.2"/><rect x="${cx - 3.5}" y="${yMid - 3.5}" width="7" height="7" rx="1.5" fill="#cfd5dc" stroke="var(--he-steel-light)" stroke-width="1.2"/>`;
    if (code("retainer")) g += `<path d="M${bx + 1} ${y1 - 3}H${x1 - 1}" stroke="var(--he-steel-light)" stroke-width="2.2" stroke-linecap="round"/>`;
    if (code("mobility")) g += `<text x="${cx}" y="${upper ? y1 + 11 : by - 4}" text-anchor="middle" font-size="11" font-weight="700" fill="${heToothColor("orange")}">↔</text>`;
    if (code("periodontal_pocket")) g += `<path d="M${cx - 4} ${baseY.toFixed(1)}l4 ${dir * 7}l4 ${-dir * 7}z" fill="${heToothColor("red")}" fill-opacity=".85"/>`;
    if (code("recession")) g += `<path d="M${cx - bw * 0.3} ${(baseY + dir * rh * 0.3).toFixed(1)}H${cx + bw * 0.3}" stroke="${heToothColor("red")}" stroke-width="1.6" stroke-dasharray="3 2"/>`;
    if (code("bone_graft")) g += [[-0.2, 0.7], [0.15, 0.8], [0, 0.95], [-0.12, 0.88], [0.22, 0.65]].map(([u, v]) => `<circle cx="${(cx + u * bw).toFixed(1)}" cy="${(baseY + dir * v * rh).toFixed(1)}" r="1.7" fill="#d2b48c"/>`).join("");
    if (code("impacted")) g += `<path d="M${bx} ${y1 + 4}H${x1}" stroke="#9aa1ad" stroke-dasharray="2 2"/>`;
    out += g + `</g>`;
  });
  draw(HE_UPPER, true);
  draw(HE_LOWER, false);
  const labels = (list, yy) => list.map((t, i) => `<text class="he-tooth-num" x="${pad + i * cw + (i >= 8 ? gap : 0) + cw / 2}" y="${yy}" text-anchor="middle">${t}</text>`).join("");
  return `<svg class="he-teeth" width="${width}" height="${H}" viewBox="0 0 ${width} ${H}">
    <defs>
      <radialGradient id="he-enamel" cx="43%" cy="30%" r="72%"><stop stop-color="var(--he-enamel-light)"/><stop offset=".63" stop-color="var(--he-enamel-mid)"/><stop offset="1" stop-color="var(--he-enamel-edge)"/></radialGradient>
      <linearGradient id="he-dentin"><stop stop-color="var(--he-dentin-edge)"/><stop offset=".42" stop-color="var(--he-dentin-light)"/><stop offset="1" stop-color="var(--he-dentin-edge)"/></linearGradient>
    </defs>
    <g class="he-tooth-orientation" text-anchor="middle">
      <text x="${pad + 4 * cw}" y="13">${tt("Patient’s right")}</text><text x="${width - pad - 4 * cw}" y="13">${tt("Patient’s left")}</text>
      <text x="${width / 2}" y="34">${tt("Upper jaw")}</text><text x="${width / 2}" y="${H - 10}">${tt("Lower jaw")}</text>
    </g>
    <path class="he-tooth-dividers" d="M${pad} ${yNum1 + 9}H${width - pad}M${width / 2} 42V${H - 30}"/>
    ${labels(HE_UPPER, yNum1)}${labels(HE_LOWER, yNum2)}${out}
  </svg>`;
}

// The Teeth card: fetches the state of the teeth up to a date and paints it as wide as the card.
// ---- Overview: the eyes ------------------------------------------------------------------
const heSigned = (v) => (v > 0 ? "+" : v < 0 ? "−" : "") + num(Math.abs(v), 2);
const HE_EYE_MEASURES = {
  sphere: [tt("Sph"), tt("Sphere"), heSigned, "D", `<circle cx="12" cy="12" r="8"/><ellipse cx="12" cy="12" rx="3.5" ry="8"/><path d="M4 12h16"/>`],
  cylinder: [tt("Cyl"), tt("Cylinder"), heSigned, "D", `<ellipse cx="12" cy="6" rx="6" ry="3"/><path d="M6 6v12c0 1.7 2.7 3 6 3s6-1.3 6-3V6m-6 3v12"/>`],
  axis: [tt("Axis"), tt("Cylinder axis"), (v) => `${num(v, 0)}°`, "", `<path d="M4 17h16M8 17l7-12m-5 8a5 5 0 0 1 4 4"/>`],
  visual_acuity: [tt("Acuity"), tt("Visual acuity"), (v) => num(v, Number.isInteger(v * 10) ? 1 : 2), "", `<path d="M7 5h10M7 5v14h10M7 12h8"/>`],
  iop: ["IOP", tt("Intraocular pressure"), (v) => num(v, 0), "mmHg", `<path d="M5 18a8 8 0 1 1 14 0ZM12 14l3-4"/><circle cx="12" cy="14" r="1"/>`],
};

const HE_EYE_TICKS = Array.from({ length: 13 }, (_, i) =>
  `<path d="M${i % 3 ? 140 : 136} 79h7" transform="rotate(${-i * 15} 80 79)"/>`).join("");
const HE_IRIS_FIBRES = Array.from({ length: 36 }, (_, i) =>
  `<path d="M79 67Q${76 + i % 4} 62 ${79 + i % 3} 55" transform="rotate(${i * 10} 80 79)"/>`).join("");

function heEyeDiagram(side, axis) {
  // The axis is a meridian: 0° and 180° are horizontal, 90° is vertical.
  const meridian = Number.isFinite(axis) && axis >= 0 && axis <= 180
    ? `<g class="he-eye-meridian" transform="rotate(${-axis} 80 79)"><path d="M18 79h124"/><circle cx="18" cy="79" r="2.6"/><circle cx="142" cy="79" r="2.6"/></g>` : "";
  return `<svg class="he-eye-diagram" viewBox="0 0 160 147" aria-hidden="true" focusable="false">
    <defs>
      <radialGradient id="he-sclera-${side}" cx="38%" cy="30%" r="70%"><stop stop-color="var(--he-eye-glint)"/><stop offset=".62" stop-color="var(--he-eye-sclera)"/><stop offset="1" stop-color="var(--he-eye-edge)"/></radialGradient>
      <radialGradient id="he-iris-${side}">
        <stop offset=".24" stop-color="color-mix(in srgb, var(--accent) 42%, #14181e)"/>
        <stop offset=".65" stop-color="color-mix(in srgb, var(--accent) 82%, #fff)"/>
        <stop offset=".9" stop-color="var(--accent)"/>
        <stop offset="1" stop-color="color-mix(in srgb, var(--accent) 48%, #14181e)"/>
      </radialGradient>
    </defs>
    <circle class="he-eye-reticle" cx="80" cy="79" r="62"/>
    <g class="he-eye-ticks">${HE_EYE_TICKS}</g>
    <circle class="he-eye-globe" cx="80" cy="79" r="51" fill="url(#he-sclera-${side})"/>
    <circle class="he-eye-sphere-guide" cx="80" cy="79" r="44"/>
    <path class="he-eye-crosshair" d="M29 79h102M80 28v102"/>
    <circle cx="80" cy="79" r="25" fill="url(#he-iris-${side})"/>
    <g class="he-eye-fibres">${HE_IRIS_FIBRES}</g>
    <circle class="he-eye-pupil" cx="80" cy="79" r="10.5"/>
    <ellipse cx="73" cy="70" rx="7" ry="4" transform="rotate(-36 73 70)" fill="#fff" opacity=".8"/>
    <circle cx="87" cy="86" r="2" fill="#fff" opacity=".38"/>
    ${meridian}
    <g class="he-eye-degrees"><text x="80" y="9" text-anchor="middle">90°</text><text x="1" y="96">180°</text><text x="159" y="96" text-anchor="end">0°</text></g>
  </svg>`;
}

function heEyePanel(state, side, name) {
  const reading = (key) => {
    const [label, full, fmt, unit, glyph] = HE_EYE_MEASURES[key];
    const r = state[`${key}_${side}`];
    const cls = `he-eye-reading he-eye-${key}`;
    const value = r ? fmt(r.value) : "–";
    const icon = `<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" focusable="false"><g ${HE_LINE}>${glyph}</g></svg>`;
    const content = `<span class="he-eye-label">${icon}${label}</span><b>${value}${r && unit ? `<small>${unit}</small>` : ""}</b>`;
    if (!r) return `<span class="${cls} missing" aria-label="${tt("{0}: no measurement", full)}">${content}</span>`;
    const formattedUnit = unit ? ` ${unit}` : "";
    const previous = r.prev ? `${fmt(r.prev.value)}${formattedUnit} · ${r.prev.date}` : "";
    const rows = [[null, tt("Date"), esc(r.date)]];
    if (previous) rows.push([null, tt("Before"), esc(previous)]);
    const tip = heTip(`${full} · ${name}`, rows);
    const accessible = `${tt("{0}, {1}, {2}{3}, measured {4}", tt(name), full, value, formattedUnit, r.date)}${previous ? tt(". Previous reading {0}", previous) : ""}`;
    return `<a class="${cls}" href="#/health/entry/${r.entry_id}" aria-label="${esc(accessible)}" data-tip-html="${esc(tip)}">${content}</a>`;
  };
  const hasReadings = Object.keys(HE_EYE_MEASURES).some((key) => state[`${key}_${side}`]);
  return `<section class="he-eye-panel${hasReadings ? "" : " empty"}" aria-label="${name}">
    <h4 class="he-eye-side">${name}</h4>
    <div class="he-eye-dial">${heEyeDiagram(side, state[`axis_${side}`]?.value)}${hasReadings ? reading("axis") : ""}</div>
    ${hasReadings ? `<div class="he-eye-metrics">${reading("sphere")}${reading("cylinder")}${reading("visual_acuity")}${reading("iop")}</div>` : `<span class="he-eye-empty">${tt("No measurements")}</span>`}
  </section>`;
}

function heEyesCard(card, state) {
  const latest = Object.values(state).map((r) => r.date).sort().pop();
  card.innerHTML = `<h3 class="tile-title" data-tip="${tt("Latest readings from eye exams. Select a reading to open its exam. The eye diagram shows the recorded cylinder axis.")}">${heIcon("eye", 18)}<span>${tt("Eyes")}</span><span class="he-asof">${tt("Latest state as of {0}", esc(latest))}</span></h3>
    <div class="he-eyes">${heEyePanel(state, "od", tt("Right eye"))}${heEyePanel(state, "os", tt("Left eye"))}</div>`;
}

// Teeth and eyes share a row when both have data. The eyes sit beside Test results when alone.
async function heDentalRow(box, teethHtml, redraw) {
  const row = box.querySelector("[data-he-dr]");
  const [dental, eyes] = await Promise.all([
    heApi(`dental?upto=${todayDay()}`).catch(() => ({})),
    heApi(`eyes?upto=${todayDay()}`).catch(() => ({})),
  ]);
  if (!row.isConnected) return;
  const t = Object.keys(dental).length > 0, e = Object.keys(eyes).length > 0;
  row.className = `he-dental-row ${t && e ? "he-dr-both" : t ? "he-dr-teeth" : "he-dr-eyes"}`;
  if (t) row.insertAdjacentHTML("beforeend", teethHtml);
  if (e) row.insertAdjacentHTML("beforeend", `<div class="card night-tile he-tile wide he-eyes-card" data-he-eyes></div>`);
  if (t) heTeethCard(row.querySelector(".he-teeth-card"), `dental?upto=${todayDay()}`, new Set(), dental);
  if (e) heEyesCard(row.querySelector("[data-he-eyes]"), eyes);
  const res = box.querySelector("[data-he-res]");
  if (e && !t && res) { row.append(res); redraw(); }
}

async function heTeethCard(card, path, mine, preset) {
  const box = card.querySelector("[data-he-teeth]");
  const state = preset || await heApi(path).catch(() => ({}));
  const paint = () => {
    if (!box.isConnected) return;
    if (!Object.keys(state).length && !mine.size) { box.innerHTML = hint(tt("No dental records yet. Add a visit to a dentist with teeth.")); return; }
    box.innerHTML = heTeethChart(state, mine, Math.max(320, box.clientWidth));
  };
  paint();
  window.heTeethPaint = paint;
  if (!window.heTeethBound) { window.heTeethBound = true; window.addEventListener("resize", () => window.heTeethPaint?.()); }
}

// One tile per parameter of this entry that was read more than once (the card of Pulse Ox in the
// sleep page, rebuilt): the value now, the readings before and after, and where they were.
// The tiles of repeated parameters share the width: all in one row while each stays at least
// 150 px wide (never wider than 220 px, so a few tiles are not stretched), else further rows
// with the same columns.
function heFitHist(box) {
  const fit = () => {
    const n = box.children.length, gap = 12, min = 200, max = 260, w = box.clientWidth;
    if (!n || !w) return;
    const cols = Math.max(1, Math.min(n, Math.floor((w + gap) / (min + gap))));
    const width = Math.min(max, Math.floor((w - (cols - 1) * gap) / cols));
    box.style.gridTemplateColumns = `repeat(${cols}, ${width}px)`;
  };
  fit();
  new ResizeObserver(fit).observe(box);
}

function heHistoryTiles(e, hist) {
  const items = Object.entries(hist).sort(([, a], [, b]) => tt(a.param?.name || "").localeCompare(tt(b.param?.name || ""))); // by the heading
  if (!items.length) return "";
  const tile = ([code, { param, points }]) => {
    const at = Math.max(0, points.findIndex((p) => p.entry_id === e.id)), me = points[at];
    // 15 readings with this one in the middle; when there are fewer after it, more before (and the other way round)
    const size = Math.min(15, points.length), from = Math.min(Math.max(0, at - 7), points.length - size), around = points.slice(from, from + size);
    const unit = param?.unit || me.unit || "";
    const off = me.flag === "high" || me.flag === "low";
    const icon = heIcon("blood", 18);
    const go = (p, label, cls = "") => `<button class="he-go ${cls}" data-he-goto="${p.entry_id}" data-tip="${tt("Open this entry ({0})", esc(p.date))}">${label}</button>`;
    // a number in a unit with no conversion is shown as printed
    const val = (p) => (p.value != null ? `${heNum(+p.value.toFixed(4))}${unit ? ` ${esc(unit)}` : ""}` : p.num != null ? `${heNum(p.num)}${p.unit ? ` ${esc(p.unit)}` : ""}` : esc(p.text || "?"));
    let body;
    if (me.value != null || (me.num != null && around.some((p) => p.value != null))) {
      // Values over time (spaced by date), each reading with the range printed on its own
      // document: the grey band steps where the range changed.
      // A reading in a unit with no conversion keeps its date, as a question mark.
      const shown = around.filter((p) => p.value != null || p.num != null);
      const pts = shown.filter((p) => p.value != null);
      const vs = pts.flatMap((p) => [p.value, p.ref_low, p.ref_high]).filter((v) => v != null);
      const vlo = Math.min(...vs), vhi = Math.max(...vs), pad = (vhi - vlo || Math.abs(vhi) * 0.2 || 1) * 0.12;
      const dlo = vlo - pad, dhi = vhi + pad;
      const W = 220, H = 150, L = 36, R = 8, T = 8, B = 20, PW = W - L - R, PH = H - T - B;
      const d0 = toDay(shown[0].date), d1 = toDay(shown[shown.length - 1].date);
      const X = (p) => L + (d1 > d0 ? ((toDay(p.date) - d0) / (d1 - d0)) * (PW - 12) + 6 : PW / 2);
      const Y = (v) => T + (1 - (v - dlo) / (dhi - dlo)) * PH;
      const tick = (v) => heNum(+v.toPrecision(3));
      const grid = [dlo + pad, (dlo + dhi) / 2, dhi - pad].map((v) => `<line class="he-sgrid" x1="${L}" x2="${L + PW}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text class="he-stick" x="${L - 4}" y="${Y(v).toFixed(1)}" text-anchor="end" dominant-baseline="central">${tick(v)}</text>`).join("");
      const midsOf = (list) => list.map((p, i) => [i ? (X(list[i - 1]) + X(p)) / 2 : L, i < list.length - 1 ? (X(p) + X(list[i + 1])) / 2 : L + PW]);
      const mids = midsOf(pts), cols = midsOf(shown);
      // the question mark sits where the line passes that date
      const lineY = (p) => {
        const i = pts.findIndex((q) => X(q) >= X(p));
        const a = pts[i < 0 ? pts.length - 1 : Math.max(0, i - 1)], b = pts[i < 0 ? pts.length - 1 : i];
        const k = X(b) > X(a) ? (X(p) - X(a)) / (X(b) - X(a)) : 0;
        return Y(a.value + (b.value - a.value) * k);
      };
      const band = pts.map((p, i) => {
        if (p.ref_low == null && p.ref_high == null) return "";
        const yt = p.ref_high != null ? Y(p.ref_high) : T, yb = p.ref_low != null ? Y(p.ref_low) : T + PH;
        return `<rect class="he-sband" x="${mids[i][0].toFixed(1)}" y="${yt.toFixed(1)}" width="${(mids[i][1] - mids[i][0]).toFixed(1)}" height="${Math.max(1, yb - yt).toFixed(1)}"/>`;
      }).join("");
      const line = pts.map((p, i) => `${i ? "L" : "M"}${X(p).toFixed(1)} ${Y(p.value).toFixed(1)}`).join("");
      const rangeText = (p) => (p.ref_low != null && p.ref_high != null ? `${heNum(p.ref_low)}–${heNum(p.ref_high)}` : p.ref_high != null ? `≤ ${heNum(p.ref_high)}` : p.ref_low != null ? `≥ ${heNum(p.ref_low)}` : tt("not printed"));
      const dots = shown.map((p, i) => {
        const known = p.value != null, mine = p.entry_id === e.id, x = X(p).toFixed(1), y = (known ? Y(p.value) : lineY(p)).toFixed(1);
        const tip = heTip(esc(p.date), [[null, tt("Result"), `${val(p)}${p.flag === "high" ? " ↑" : p.flag === "low" ? " ↓" : ""}`], [null, tt("Range"), known ? esc(rangeText(p)) : tt("no unit conversion")]]);
        const mark = known ? `<circle class="he-dot" cx="${x}" cy="${y}" r="${mine ? 5.2 : 2.6}"/>` : `<text class="he-unknown" x="${x}" y="${y}" text-anchor="middle" dominant-baseline="central">?</text>`;
        return `<g class="he-pt${mine ? " me" : ""}" data-he-goto="${p.entry_id}"><rect class="he-hit" x="${cols[i][0].toFixed(1)}" y="${T}" width="${(cols[i][1] - cols[i][0]).toFixed(1)}" height="${PH}" data-tip-at="pointer" data-tip-html="${esc(tip)}"/>${mine ? `<line class="he-drop" x1="${x}" x2="${x}" y1="${y}" y2="${T + PH}"/><circle class="he-halo" cx="${x}" cy="${y}" r="9"/>` : ""}${mark}</g>`;
      }).join("");
      const axis = `<line class="he-saxis" x1="${L}" x2="${L + PW}" y1="${T + PH}" y2="${T + PH}"/><text class="he-stick" x="${L}" y="${H - 5}" text-anchor="start">${esc(shown[0].date)}</text>${shown.length > 1 ? `<text class="he-stick" x="${L + PW}" y="${H - 5}" text-anchor="end">${esc(shown[shown.length - 1].date)}</text>` : ""}`;
      body = `<div class="he-big">${me.value != null ? heNum(+me.value.toFixed(4)) : heNum(me.num)}<small>${esc(me.value != null ? unit : me.unit || "")}</small>${off ? `<span class="he-flag">${me.flag === "high" ? "↑" : "↓"}</span>` : ""}</div>
        <svg class="he-spark" viewBox="0 0 ${W} ${H}" width="100%">${band}${grid}<path class="he-sline" d="${line}" fill="none"/>${axis}${dots}</svg>`;
    } else {
      const chips = around.map((p) => `<button class="he-chip${p.entry_id === e.id ? " me" : ""}" data-he-goto="${p.entry_id}" data-tip="${esc(`${p.date}\n${p.text || "?"}`)}"><i></i><span>${esc(p.date.slice(2))}</span></button>`).join("");
      body = `<div class="he-big txt${off ? " off" : ""}">${esc(me.text || "?")}</div><div class="he-chips">${chips}</div>
        <div class="he-nb"><span>${tt("{0} before", num(at))}</span><span>${tt("{0} after", num(points.length - 1 - at))}</span></div>`;
    }
    return `<div class="card night-tile he-tile he-hist-tile" data-he-code="${esc(code)}"><h3 class="tile-title" data-tip="${esc(tt("Every reading of {0}. Click a point to open that entry.", tt(param?.name || "this parameter")))}">${icon}<span>${esc(tt(param?.name || tt("Parameter")))}</span></h3>${body}</div>`;
  };
  return `<div class="he-hist">${items.map(tile).join("")}</div>`;
}

async function renderHealthEntry(id) {
  view.innerHTML = `<div class="page-loader">${loaderHtml()}</div>`;
  let e, cat, hist = {};
  try { [e, cat, hist] = await Promise.all([heApi(`entries/${id}`), heApi("catalog"), heApi(`entries/${id}/history`).catch(() => ({}))]); } catch (err) { view.innerHTML = `<div class="card">${hint(esc(err.message))}</div>`; return; }
  const kind = heKindName(e, cat);
  view.innerHTML = `${backFrom("hentry", "#/health/list", tt("Health list"))}
    <div class="page-head"><h2 class="tb-activity-name">${heIcon(heIconOf(e), 24, heGroup(e))}<span>${esc(kind)}</span><span class="head-date">${esc(heWhen(e))}</span></h2>
      <div class="badges"><button class="badge" data-edit>${tt("Edit")}</button>${e.type !== "illness" ? `<button class="badge" data-add-file>${tt("Add file")}</button>` : ""}
        ${e.planned ? `<button class="badge" data-done>${tt("Mark done")}</button>` : ""}${e.review ? `<button class="badge" data-confirm>${tt("Mark reviewed")}</button>` : ""}
        </div><span class="spacer"></span>
      ${prevNextHtml(e.prev_id && `#/health/entry/${e.prev_id}`, e.next_id && `#/health/entry/${e.next_id}`, "entry")}</div>
    <div class="night-page he-cards">${heEntryCards(e, cat, hist)}</div>`;
  view.querySelectorAll("[data-go]").forEach((b) => b.addEventListener("click", () => { location.hash = b.dataset.go; }));
  const q = (sel) => view.querySelector(sel);
  q("[data-edit]").onclick = () => heForm(e, cat);
  const act = (sel, path) => { const b = q(sel); if (b) b.onclick = async () => { await heApi(`entries/${id}/${path}`, { method: "POST" }); route(); }; };
  act("[data-done]", "done");
  act("[data-confirm]", "confirm");
  const add = async (files) => { await heUploadAll(+id, files); route(); };
  q("[data-add-file]")?.addEventListener("click", () => heAddFileDialog(e));
  const look = q("[data-he-note-view]");
  if (look) look.onclick = heViewLocal;
  const copy = q("[data-he-note-copy]");
  if (copy) copy.onclick = async () => {
    try { await heCopy(e.files_note); copy.closest(".he-note-row").classList.add("copied"); setTimeout(() => copy.closest(".he-note-row")?.classList.remove("copied"), 1500); }
    catch (err) { heAlert(tt("Not copied: select the text and copy it.")); }
  };
  const drop = q("[data-he-note-del]");
  if (drop) drop.onclick = async () => {
    if (!(await heConfirm(tt("Remove this location? The files themselves stay where they are."), tt("Remove")))) return;
    await heSaveNote(+id, "");
    route();
  };
  // the description of each parameter from MedlinePlus (once; only the name is sent); without a
  // sure match a link to its search
  const pending = [...view.querySelectorAll("[data-he-info]")];
  (async () => {
    const done = {};
    for (const el of pending) {
      const code = el.dataset.heInfo;
      try {
        done[code] ??= await heApi(`catalog/params/${code}/info`, { method: "POST" });
        const r = done[code], td = el.closest("td");
        if (!td?.isConnected) return;
        const link = (url, text) => `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${text}</a>`;
        td.innerHTML = r.found ? heWhat(r.text, link(r.url, tt("MedlinePlus ↗"))) : `${link(heMedlineSearch(el.dataset.name), tt("Search MedlinePlus ↗"))}`;
      } catch (err) { el.closest("td")?.replaceChildren(); }
    }
  })();
  const histBox = q(".he-hist");
  if (histBox) heFitHist(histBox);
  const page = q(".he-cards");
  page.addEventListener("dragover", (ev) => { if (ev.dataTransfer?.types?.includes("Files")) ev.preventDefault(); }); // i18n: raw
  page.addEventListener("drop", (ev) => { ev.preventDefault(); if (e.type === "illness") return;
    const files = [...ev.dataTransfer.files];
    if (heTooBig(files)) return heAlert(HE_TOO_BIG);
    add(files);
  });
  view.querySelectorAll("[data-he-view]").forEach((b) => b.onclick = async (ev) => {
    const f = e.files.find((x) => x.id === +b.dataset.heView);
    if (ev.target.closest("[data-he-file-del]")) {
      ev.preventDefault();
      if (!(await heConfirm(tt("Delete the file \"{0}\"?", f.name), tt("Delete")))) return;
      await heApi(`files/${f.id}`, { method: "DELETE" });
      return route();
    }
    const pdf = f.mime === "application/pdf";
    if (!pdf && !heViewKind(f)) return; // any other file: the link downloads it
    ev.preventDefault();
    if (pdf) hePdfViewer(f);
    else hePictures(e, f);
  });
  heBindReview(view, cat);
  // records and teeth point at each other, and so do results and their charts
  const clear = () => { view.querySelectorAll(".hl").forEach((x) => x.classList.remove("hl")); view.querySelector(".he-teeth")?.classList.remove("marking"); };
  page.addEventListener("mouseover", (ev) => {
    const result = ev.target.closest("tr[data-he-code], .he-hist-tile");
    const row = ev.target.closest("[data-he-row]"), tooth = ev.target.closest(".he-tooth");
    clear();
    const svg = view.querySelector(".he-teeth");
    if (result) {
      const both = [...view.querySelectorAll(`[data-he-code="${CSS.escape(result.dataset.heCode)}"]`)];
      if (both.some((x) => x.matches(".he-hist-tile"))) both.forEach((x) => x.classList.add("hl")); // read once: no chart
    } else if (row && svg) {
      const g = svg.querySelector(`.he-tooth[data-tooth="${row.dataset.tooth}"]`);
      if (!g) return;
      svg.classList.add("marking");
      g.classList.add("hl");
      row.classList.add("hl");
      const surfaces = row.dataset.surf;
      g.querySelectorAll("[data-s]").forEach((p) => p.classList.toggle("hl-s", !surfaces || surfaces.includes(p.dataset.s)));
    } else if (tooth) {
      const rows = [...view.querySelectorAll(`[data-he-row][data-tooth="${tooth.dataset.tooth}"]`)];
      rows.forEach((r) => r.classList.add("hl"));
    }
  });
  page.addEventListener("mouseleave", () => { clear(); view.querySelectorAll(".hl-s").forEach((x) => x.classList.remove("hl-s")); });
  const teethCard = q(".he-teeth-card");
  if (teethCard) heTeethCard(teethCard, `dental?upto=${encodeURIComponent(e.date)}`, new Set(e.dental.map((d) => d.tooth)));
  view.querySelectorAll("[data-he-goto]").forEach((b) => b.onclick = () => { location.hash = `#/health/entry/${b.dataset.heGoto}`; });
}

// ---- Test names: one table to tidy up the names -----------------------------------------------

const HE_CHART_MARK = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4v16h16"/><path d="m7 15 4-5 3 3 5-6"/></svg>`;

const HE_TAGS = ["od", "os"].flatMap((side) => ["sph", "cyl", "ax", "va", "iop"].map((m) => `${m} ${side}`));
const HE_TAG_MEASURE = { sph: "Sphere", cyl: "Cylinder", ax: "Axis", va: "Visual acuity", iop: "Intraocular pressure" }; // i18n: raw
// "va os" → "Visual acuity, left eye"
const heTagName = (t) => { const [m, side] = t.split(" "); return `${HE_TAG_MEASURE[m]}, ${side === "od" ? "right" : "left"} eye`; }; // i18n: raw, shown through tt()

// Every name with how often and where it was measured. Name and comment are saved on leaving the
// field; a name another test already has joins the two. A result opens its entry (to fix a unit).
async function heNamesDialog() {
  let rows = await heApi("names");
  let changed = false;
  const dlg = heDialog("he-names", `<div class="wo-head"><h3>${tt("Test names")}</h3></div>
    <div class="hint">${tt("A new name applies to every entry, values stay as they are; two tests with the same name are merged. Synonyms are other names a new result is recognised by. The chart icon marks tests the Test results chart can draw (two or more numbers).")}</div>
    <div class="he-tags" data-tags></div>
    <div class="he-names-scroll" data-body></div>
    <div class="wo-foot"><span class="spacer"></span><button type="button" class="badge" data-close>${tt("Close")}</button></div>`);
  const body = dlg.querySelector("[data-body]");
  const val = (u) => `${u.value_num != null ? heNum(u.value_num) : u.value_text ?? "?"}${u.unit ? ` ${u.unit}` : ""}`;
  // The fields of the Eyes card: a tag lights up when a test has it (as its name or a synonym);
  // a free one is given to a test from its list.
  const tagBox = dlg.querySelector("[data-tags]");
  const paintTags = () => {
    // only eye measurements: a tag moves results, so a blood test must never be offered
    const free = rows.filter((r) => !r.tag && r.eye && r.uses.some((u) => u.value_num != null));
    tagBox.innerHTML = `<span class="hint" data-tip="${tt("Each tag is a field of the Eyes card (od right, os left). Lit: a test has it. To move one, remove it from its test below, then click it here and choose the test.")}">${tt("Eyes card tags")}</span>
      <div class="badges">${HE_TAGS.map((t, i) => {
        const held = rows.find((r) => r.tag === t);
        return held ? `<span class="he-tag on" data-tip="${esc(held.name === heTagName(t) ? tt(held.name) : `${tt(heTagName(t))}: ${tt(held.name)}`)}">${t}</span>`
          : badgeHtml(`he-tag-${i}`, t, "", { panel: `<div class="opt-panel he-tag-panel">${free.length ? pickList(`he-tag-${i}`, free.map((r) => [rows.indexOf(r), tt(r.name)])) : hint(tt("No eye test without a tag."))}</div>` });
      }).join("")}</div>`;
    bindBadges(tagBox);
    HE_TAGS.forEach((t, i) => { const b = tagBox.querySelector(`[data-badge="he-tag-${i}"]`); if (b) b.dataset.tip = tt("{0}: no test yet", tt(heTagName(t))); });
    HE_TAGS.forEach((t, i) => tagBox.querySelectorAll(`[data-pick="he-tag-${i}"]`).forEach((b) => b.onclick = () => {
      const r = rows[+b.dataset.value];
      document.onclick?.();
      change({ code: r.code, old: r.name, tag: t });
    }));
  };
  const paint = () => {
    if (!rows.length) { body.innerHTML = hint(tt("No test results yet.")); paintTags(); return; }
    rows.sort((a, b) => tt(a.name).localeCompare(tt(b.name)));
    body.innerHTML = `<table class="data he-names-table"><thead><tr><th>${tt("Name")}</th><th class="num">${tt("Count")}</th><th>${tt("Results")}</th><th>${tt("Comment")}</th></tr></thead><tbody>${rows.map((r, i) => `<tr data-i="${i}">
      <td><div class="he-name-cell"><input data-k="name" value="${esc(tt(r.name))}" data-tip="${esc(tt(r.name))}" aria-label="${tt("Name")}" maxlength="200">${r.chart ? `<span class="he-onchart" data-tip="${tt("Has a chart in Test results")}" aria-label="${tt("Has a chart")}">${HE_CHART_MARK}</span>` : `<span class="he-onchart"></span>`}</div>
        ${r.tag || r.synonyms.length ? `<div class="he-syn">${r.tag ? `<span class="he-tag on" data-tip="${tt("Feeds the Eyes card")}">${r.tag}<button type="button" data-untag="${r.tag}" data-tip="${tt("Take this test off the Eyes card")}" aria-label="${tt("Remove the tag {0}", r.tag)}">×</button></span>` : ""}${r.synonyms.map((s) => s.built_in ? `<span data-tip="${tt("Built-in synonym")}">${esc(s.name)}</span>` : `<span>${esc(s.name)}<button type="button" data-syn="${esc(s.name)}" data-tip="${tt("Remove this synonym")}" aria-label="${tt("Remove the synonym {0}", esc(s.name))}">×</button></span>`).join("")}</div>` : ""}</td><td class="num">${num(r.count)}</td>
      <td><div class="he-uses">${r.uses.map((u) => `<a class="chart-ribbon" style="--c:#8d99ae" href="#/health/entry/${u.entry_id}" data-go="${u.entry_id}" data-tip="${tt("Open the entry")}"><span class="chart-ribbon-label">${esc(u.date)}</span>${esc(val(u))}</a>`).join("")}</div></td>
      <td><input data-k="comment" value="${esc(r.comment ?? "")}" placeholder="${tt("Add a comment")}" aria-label="${tt("Comment")}"></td></tr>`).join("")}</tbody></table>`;
    paintTags();
  };
  let saving = Promise.resolve();
  // a change to a tag or a synonym: saved, then the table is painted where it was
  const change = (send) => {
    saving = saving.then(async () => {
      try {
        const next = await heApi("names", { method: "PUT", body: JSON.stringify(send) });
        changed = true;
        const at = body.scrollTop;
        rows = next;
        paint();
        body.scrollTop = at;
      } catch (e) { heAlert(e.message); }
    });
  };
  paint();
  body.addEventListener("change", (ev) => {
    const input = ev.target.closest("input[data-k]");
    if (!input) return;
    const r = rows[+input.closest("tr").dataset.i], key = input.dataset.k, value = input.value.trim();
    if (key === "name" && !value) { input.value = tt(r.name); return; }
    if (value === (key === "name" ? tt(r.name) : r[key] ?? "")) return;
    const send = { code: r.code, old: r.name, [key]: value };
    saving = saving.then(async () => {
      try {
        const next = await heApi("names", { method: "PUT", body: JSON.stringify(send) });
        changed = true;
        r[key] = value;
        // a comment changes nothing else: the table stays, with the field being typed in
        if (key === "comment" && r.code) return;
        const at = body.scrollTop;
        rows = next;
        paint();
        body.scrollTop = at;
      } catch (e) { input.value = r[key] ?? ""; heAlert(e.message); }
    });
  });
  body.addEventListener("keydown", (ev) => { if (ev.key === "Enter" && ev.target.matches("input")) { ev.preventDefault(); ev.target.blur(); } });
  let to = 0;
  body.addEventListener("click", (ev) => {
    const syn = ev.target.closest("[data-syn], [data-untag]");
    if (syn) {
      const r = rows[+syn.closest("tr").dataset.i];
      change({ code: r.code, old: r.name, ...(syn.dataset.untag ? { remove_tag: syn.dataset.untag } : { remove_synonym: syn.dataset.syn }) });
      return;
    }
    const go = ev.target.closest("[data-go]");
    if (go) { ev.preventDefault(); to = +go.dataset.go; dlg.close(); }
  });
  dlg.querySelector("[data-close]").onclick = () => dlg.close();
  dlg.addEventListener("close", async () => {
    await saving;
    if (to) location.hash = `#/health/entry/${to}`;
    else if (changed) route();
  });
  dlg.showModal();
}

// ---- files ----------------------------------------------------------------------------------

// One file; larger ones stay on the person's disk, only their path is saved.
const HE_TOO_BIG = tt("A file may be at most 50 MB. Keep larger ones on your own disk and save their folder path with Add files.");
const heTooBig = (files) => files.some((f) => f.size > 50 * 1024 * 1024);
const heSaveNote = (entryId, text) => heApi(`entries/${entryId}/files-note`, { method: "PUT", body: JSON.stringify({ text }) });

async function heUpload(entryId, file) {
  const res = await fetch(`api/health/entries/${entryId}/files?${hePerson()}&name=${encodeURIComponent(file.name)}`, {
    method: "POST", body: file, headers: { "Content-Type": file.type || "application/octet-stream" },
  });
  if (!res.ok) throw new Error(`${file.name}: ${ttError((await res.json().catch(() => ({}))).error) || res.statusText}`);
}

async function heUploadAll(entryId, files) {
  const errors = [];
  for (const f of files) {
    try { await heUpload(entryId, f); } catch (e) { errors.push(e.message); }
  }
  if (errors.length) heAlert(errors.join("\n"));
}

function heDialog(cls, html) {
  const dlg = document.createElement("dialog");
  dlg.className = `wo-dialog he-dialog ${cls}`;
  dlg.innerHTML = html;
  document.body.append(dlg);
  dlg.addEventListener("close", () => dlg.remove());
  return dlg;
}

function heAlert(text) {
  const dlg = heDialog("he-ask", `<div class="wo-head"><h3>${tt("Something went wrong")}</h3></div><div class="hint he-pre">${esc(text)}</div>
    <div class="wo-foot"><span class="spacer"></span><button class="badge on" data-ok>${tt("OK")}</button></div>`);
  dlg.querySelector("[data-ok]").onclick = () => dlg.close();
  dlg.showModal();
}

function heConfirm(text, ok) {
  return new Promise((resolve) => {
    const dlg = heDialog("he-ask", `<div class="wo-head"><h3>${esc(text)}</h3></div>
      <div class="wo-foot"><span class="spacer"></span><button class="badge" data-no>${tt("Cancel")}</button><button class="badge danger" data-yes>${esc(ok)}</button></div>`);
    let answer = false;
    dlg.querySelector("[data-no]").onclick = () => dlg.close();
    dlg.querySelector("[data-yes]").onclick = () => { answer = true; dlg.close(); };
    dlg.addEventListener("close", () => resolve(answer));
    dlg.showModal();
  });
}

// A small window to drop files into or to browse for them, and under it the place to say where
// files that stay outside the app are kept.
function heAddFileDialog(e) {
  const dlg = heDialog("he-addfile", `<div class="wo-head"><h3>${tt("Add files")}</h3></div>
    <div class="he-zone" data-he-zone><span>${tt("Drop files here")}</span><span class="hint">${tt("or")}</span><button type="button" class="badge" data-he-pick>${tt("Browse")}</button><input type="file" multiple hidden></div>
    <div class="he-toobig" data-he-big hidden></div>
    <label class="he-note-field"><span>${tt("Or save the folder path, or a note on where you keep the files")}</span>
      <input type="text" data-he-note maxlength="1000" value="${esc(e.files_note || "")}" placeholder="\\\\server\\share\\folder"></label>
    <div class="wo-foot"><span class="spacer"></span><button class="badge" data-close>${tt("Cancel")}</button><button class="badge on" data-save>${tt("Save")}</button></div>`);
  const input = dlg.querySelector("input[type=file]"), zone = dlg.querySelector("[data-he-zone]");
  const note = dlg.querySelector("[data-he-note]"), big = dlg.querySelector("[data-he-big]");
  const fail = (text) => { big.textContent = text; big.hidden = false; };
  const saveNote = async () => { if (note.value.trim() !== (e.files_note || "")) await heSaveNote(e.id, note.value); };
  const take = async (list) => {
    if (!list.length) return;
    if (heTooBig(list)) { fail(HE_TOO_BIG); input.value = ""; note.focus(); return; }
    try { await saveNote(); } catch (err) { return fail(err.message); }
    dlg.close();
    await heUploadAll(e.id, list);
    route();
  };
  const save = async () => {
    try { await saveNote(); } catch (err) { return fail(err.message); }
    dlg.close();
    route();
  };
  dlg.querySelector("[data-close]").onclick = () => dlg.close();
  dlg.querySelector("[data-save]").onclick = save;
  note.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); save(); } });
  dlg.querySelector("[data-he-pick]").onclick = () => input.click();
  input.onchange = () => take([...input.files]);
  zone.addEventListener("dragover", (ev) => { ev.preventDefault(); zone.classList.add("dropping"); });
  zone.addEventListener("dragleave", () => zone.classList.remove("dropping"));
  zone.addEventListener("drop", (ev) => { ev.preventDefault(); ev.stopPropagation(); zone.classList.remove("dropping"); take([...ev.dataTransfer.files]); });
  dlg.showModal();
}

function hePdfViewer(f) {
  const dlg = heDialog("he-viewer he-pdf-view", `<iframe src="${heFileUrl(f)}" title="${esc(f.name)}"></iframe><div class="wo-foot"><span class="he-viewer-name">${esc(f.name)}</span><span class="spacer"></span><a class="badge" href="${heFileUrl(f)}" target="_blank" rel="noopener">${tt("Open in a tab</a>")}<button class="badge" data-close>${tt("Close")}</button></div>`);
  dlg.querySelector("[data-close]").onclick = () => dlg.close();
  dlg.addEventListener("click", (ev) => { if (ev.target === dlg) dlg.close(); });
  dlg.showModal();
}

// A drop zone with a list of staged files: `files` is the array it fills.
function heDropZone(zone, files, repaint) {
  const take = (list) => { for (const f of list) files.push({ file: f, entry: 0 }); repaint(); };
  const input = zone.querySelector("input[type=file]");
  zone.querySelector("[data-he-pick]").onclick = () => input.click();
  input.onchange = () => { take([...input.files]); input.value = ""; };
  zone.addEventListener("dragover", (ev) => { if (ev.dataTransfer?.types?.includes("Files")) { ev.preventDefault(); zone.classList.add("dropping"); } }); // i18n: raw
  zone.addEventListener("dragleave", () => zone.classList.remove("dropping"));
  zone.addEventListener("drop", (ev) => { ev.preventDefault(); zone.classList.remove("dropping"); take([...ev.dataTransfer.files]); });
}
const heZoneHtml = () => `<div class="he-zone" data-he-zone><span>${tt("Drop files here: scans, photos, PDFs, any document")}</span><button type="button" class="badge" data-he-pick>${tt("Choose files")}</button><input type="file" multiple hidden></div>`;

// ---- review: proposed catalog items and unclassified results ---------------------------------

const heFindParam = (cat, text) => {
  const t = (text || "").trim().toLowerCase();
  return cat.params.find((p) => p.name.toLowerCase() === t || tt(p.name).toLowerCase() === t || p.code === t || p.aliases.includes(t));
};

// What is not in the catalog yet, on the page of its own entry: assign to a parameter of the same
// group, or add it to the group as a new one.
function heEntryReview(e, cat) {
  const open = e.results.filter((r) => !r.code);
  const proposed = [...new Map(e.results.filter((r) => r.code && r.param_status === "proposed").map((r) => [r.code, r])).values()];
  if (!open.length && !proposed.length) return "";
  const group = e.kind ? heCatName(cat, "kinds", e.kind) : "";
  const list = cat.params.filter((p) => p.status === "accepted" && (!e.kind || p.kind === e.kind));
  const value = (r) => (r.value_num != null ? `${heNum(r.value_num)}${r.unit ? " " + esc(r.unit) : ""}` : esc(r.value_text ?? ""));
  const into = `<input list="he-rv-list" placeholder="${tt("Parameter of {0}…", esc(group || tt("any group")))}" data-he-into>`;
  const rows = open.map((r) => `<div class="he-rev" data-result="${r.id}"><div><b>${esc(r.std_name || r.raw_name || "?")}</b>
      <small>${r.std_name && r.raw_name ? `${tt("printed “{0}”", esc(r.raw_name))} · ` : ""}${value(r)}</small></div>
      <div class="he-rev-act">${into}<button class="badge" data-he-assign>${tt("Assign")}</button><button class="badge on" data-he-new>${tt("Add as new")}</button></div></div>`).join("")
    + proposed.map((r) => `<div class="he-rev" data-code="${esc(r.code)}"><div><b>${esc(tt(r.param_name || r.code))}</b> <small>${tt("new in the catalog, waiting for your OK")}</small></div>
      <div class="he-rev-act">${into}<button class="badge" data-he-merge>${tt("Merge")}</button><button class="badge on" data-he-accept>${tt("Accept")}</button></div></div>`).join("");
  return heCard(tt("wide review"), tt("To review"), tt("Not in the catalog yet. Pick a parameter of the group {0}, or add it to the group.", group || tt("of this test")), heIcon(e.kind && HE_ICON[e.kind] ? e.kind : "other", 18),
    `${hint(tt("Group: {0}. “Add as new” puts the parameter in this group; the text in the box (if any) becomes its name.", esc(group || tt("none"))))}${rows}
    <datalist id="he-rv-list">${list.map((p) => `<option value="${esc(tt(p.name))}"></option>`).join("")}</datalist>`);
}

function heBindReview(root, cat) {
  const go = async (fn) => { try { await fn(); route(); } catch (err) { heAlert(err.message); } };
  const typed = (b) => b.closest(".he-rev").querySelector("[data-he-into]").value.trim();
  const target = (b) => heFindParam(cat, typed(b));
  root.querySelectorAll("[data-he-accept]").forEach((b) => b.onclick = () => go(() => heApi(`catalog/params/${b.closest(".he-rev").dataset.code}/accept`, { method: "POST" })));
  root.querySelectorAll("[data-he-merge]").forEach((b) => b.onclick = () => go(async () => {
    const t = target(b);
    if (!t) throw new Error(tt("Pick an existing parameter from the list."));
    await heApi(`catalog/params/${b.closest(".he-rev").dataset.code}/merge`, { method: "POST", body: JSON.stringify({ into: t.code }) });
  }));
  root.querySelectorAll("[data-he-assign]").forEach((b) => b.onclick = () => go(async () => {
    const t = target(b);
    if (!t) throw new Error(tt("Pick an existing parameter from the list, or use “Add as new”."));
    await heApi(`results/${b.closest(".he-rev").dataset.result}/assign`, { method: "POST", body: JSON.stringify({ code: t.code }) });
  }));
  root.querySelectorAll("[data-he-new]").forEach((b) => b.onclick = () => go(() => heApi(`results/${b.closest(".he-rev").dataset.result}/new-param`, { method: "POST", body: JSON.stringify({ name: typed(b) }) })));
}

// ---- the manual form -------------------------------------------------------------------------

const hePick = (name, label, options, current) => badgeHtml(`hf-${name}`, label, esc(options.find(([v]) => v === current)?.[1] ?? tt("None")), { panel: `<div class="opt-panel">${pickList(`hf-${name}`, options, current)}</div>` });
const heIn = (key, value, attrs = "") => `<input data-f="${key}" value="${esc(value ?? "")}" ${attrs}>`;
const heField = (label, control) => `<div class="wo-field"><span class="opt-label">${label}</span><div class="wo-control">${control}</div></div>`;
const heBoard = (inner) => `<div class="wo-board">${inner}</div>`;

function heFormState(e) {
  const f = {
    type: e?.type || "visit", date: e?.date || todayDay(), end_date: e?.end_date || "", planned: e?.planned || false, date_tbd: e?.date_tbd || false,
    summary: e?.summary || "", symptoms: e?.type === "illness" ? e.title || "" : "", kind: e?.kind || "", area: e?.area || "", doctor: e?.doctor || "", place: e?.place || "", place_address: e?.place_address || "", recommendations: e?.recommendations || "",
    reason: e?.reason || "", findings: e?.type === "test" ? "" : e?.findings || "", notes: e?.notes || "",
    episode_id: e?.episode_id || 0, modality: e?.modality || "", region: e?.region || "", side: e?.side || "",
    examFindings: e?.type === "test" && e?.modality ? e.findings || "" : "",
    vaccine: e?.vaccine || "", disease: e?.disease || "", dose: e?.dose || "", batch: e?.batch || "", next_due: e?.next_due || "",
    results: (e?.results || []).map((r) => ({ name: tt(r.param_name || r.raw_name || ""), orig: tt(r.param_name || r.raw_name || ""), raw: r.param_name || r.raw_name || "", code: r.code || null,
      value: r.value_num ?? r.value_text ?? "", unit: r.unit || "", ref_low: r.ref_low ?? "", ref_high: r.ref_high ?? "", test_code: r.test_code || "",
      kept: { printed: r.raw_name || null, comment: r.comment || null, ref_text: r.ref_text || null, flag: r.flag || null, value: r.value_num ?? r.value_text ?? "", ref_low: r.ref_low ?? "", ref_high: r.ref_high ?? "" } })),
    dental: (e?.dental || []).map((d) => ({ tooth: d.tooth, surfaces: d.surfaces, code: tt(d.code_name), material: d.material || "", baseline: !!d.baseline })),
    files: [],
  };
  if (e?.type === "test" && !e.modality) f.findings = e.findings || "";
  return f;
}

const isVis = (t) => t === "visit" || t === "procedure"; // the two types that share every field

function heFormTitle(f, cat) {
  // The stored title is a label made from the classification; the form never asks for one.
  const area = cat.areas.find((a) => a.code === f.area)?.name;
  if (f.type === "illness") return String(f.symptoms).trim().slice(0, 200) || tt("Illness");
  if (f.type === "vaccination") return String(f.vaccine).trim() || tt("Vaccination");
  if (f.type === "test") return (f.modality || "").trim() || cat.kinds.find((k) => k.code === f.kind)?.name || tt("Test");
  return area || (f.type === "procedure" ? tt("Procedure") : tt("Visit"));
}

function heFormEntry(f, cat) {
  const t = (v) => (String(v ?? "").trim() || null);
  const e = { type: f.type, date: f.date, title: heFormTitle(f, cat), summary: t(f.summary), planned: f.type === "illness" ? false : f.planned, ...(f.type !== "illness" && f.planned && f.date_tbd ? { date: null, date_tbd: true } : {}), area: f.area || null, notes: t(f.notes) };
  if (isVis(f.type)) Object.assign(e, { doctor: t(f.doctor), place: t(f.place), place_address: t(f.place_address), reason: t(f.reason), findings: t(f.findings), recommendations: t(f.recommendations), episode_id: f.episode_id || null });
  if (f.type === "test") {
    Object.assign(e, { kind: f.kind || null, doctor: t(f.doctor), place: t(f.place), place_address: t(f.place_address), findings: t(f.findings), recommendations: t(f.recommendations), episode_id: f.episode_id || null });
    if (f.kind === "imaging" || f.modality) e.exam = { modality: t(f.modality), region: t(f.region), side: f.side || null, findings: t(f.examFindings) };
    e.results = f.results.filter((r) => r.name.trim() && String(r.value).trim() !== "").map((r) => {
      const m = heFindParam(cat, r.name);
      const number = /^\s*-?\d+([.,]\d+)?\s*$/.test(String(r.value)) ? Number(String(r.value).replace(",", ".")) : String(r.value).trim();
      const n = (v) => (String(v).trim() === "" ? null : Number(String(v).replace(",", ".")));
      // what the form does not show stays: the comment always, the rest while it still fits the row
      const k = r.kept || {}, same = (key) => String(r[key]) === String(k[key]);
      const range = same("ref_low") && same("ref_high");
      // a name of the catalog is stored as the catalog has it, not in the language of the interface
      const name = r.orig === r.name ? r.raw.trim() : m && r.name.trim() === tt(m.name) ? m.name : r.name.trim();
      const printed = (m || r.orig === r.name) && k.printed !== name ? k.printed : null;
      return { code: m?.code || (r.code && r.orig === r.name ? r.code : null), name, value: number, unit: t(r.unit), ref_low: n(r.ref_low), ref_high: n(r.ref_high), test_code: t(r.test_code),
        printed: printed || null, comment: k.comment || null, ref_text: range ? k.ref_text || null : null, flag: range && same("value") ? k.flag || null : null };
    });
  }
  if (f.type === "vaccination") Object.assign(e, { vaccine: t(f.vaccine), disease: t(f.disease), dose: f.dose ? Number(f.dose) : null, batch: t(f.batch), next_due: t(f.next_due), doctor: t(f.doctor), place: t(f.place), place_address: t(f.place_address) });
  if (f.type === "illness") Object.assign(e, { end_date: t(f.end_date) });
  if (isVis(f.type) && f.area === "dentistry") {
    e.dental = f.dental.filter((d) => String(d.tooth).trim()).map((d) => ({
      tooth: Number(d.tooth), surfaces: String(d.surfaces || "").toUpperCase(), baseline: !!d.baseline, material: t(d.material),
      code: cat.dental_codes.find((c) => c.name.toLowerCase() === String(d.code).toLowerCase() || tt(c.name).toLowerCase() === String(d.code).toLowerCase() || c.code === String(d.code).toLowerCase())?.code || String(d.code).trim(),
    }));
  }
  return e;
}

function heForm(entry, cat) {
  const f = heFormState(entry);
  const editing = Boolean(entry);
  heApi("entries?types=illness,visit,procedure").then((r) => { f.illnesses = r.entries; paint(); }).catch(() => {});
  const dlg = heDialog("he-form", `<div class="wo-head"><h3>${editing ? tt("Edit entry") : tt("Add an entry")}</h3></div><div data-body></div>
    <div class="he-msg" data-msg></div>
    <div class="wo-foot">${editing ? `<button class="badge danger" data-delete>${tt("Delete")}</button>` : ""}<span class="spacer"></span><button class="badge" data-cancel>${tt("Cancel")}</button><button class="badge on" data-save>${editing ? tt("Save") : tt("Add")}</button></div>`);
  const body = dlg.querySelector("[data-body]");
  const msg = dlg.querySelector("[data-msg]");
  const kinds = cat.kinds.map((k) => [k.code, tt(k.name)]);
  const areas = [["", tt("None")], ...cat.areas.map((a) => [a.code, tt(a.name)])];
  function paint() {
    const t = f.type;
    // an illness, a visit or a procedure (an illness only goes under another illness)
    const episodes = [[0, tt("None")], ...(f.illnesses || []).filter((i) => (!entry || (i.id !== entry.id && i.episode_id !== entry.id)) && (i.type === "illness" || t !== "illness")).map((i) => [String(i.id), `${i.title} (${i.date})${i.type === "illness" ? "" : ` · ${i.type}`}`])];
    const dateBadge = (key, label) => `<label class="badge he-date"><span>${label}</span><input type="date" data-f="${key}" value="${esc(f[key])}"></label>`;
    const cell = (k, r, ph, cls = "") => `<td><input class="${cls}" placeholder="${ph}" data-k="${k}" value="${esc(r[k])}"></td>`;
    const resultRows = f.results.map((r, i) => `<tr data-row="results" data-i="${i}">
      <td><input list="he-params" placeholder="${tt("e.g. Hemoglobin")}" data-k="name" value="${esc(r.name)}"></td>${cell("value", r, tt("Value"), "num")}${cell("unit", r, tt("Unit"))}${cell("ref_low", r, tt("From"), "num")}${cell("ref_high", r, tt("To"), "num")}${cell("test_code", r, tt("e.g. LOINC 718-7"))}
      <td class="actions"><button type="button" class="icon delete" data-del="results" data-i="${i}" title="${tt("Remove")}" aria-label="${tt("Remove")}">${ICON.trash}</button></td></tr>`).join("");
    const dentalRows = f.dental.map((d, i) => `<tr data-row="dental" data-i="${i}">
      ${cell("tooth", d, tt("FDI, e.g. 16"), "num")}${cell("surfaces", d, "MDOBL")}<td><input list="he-dental" placeholder="${tt("State or mark")}" data-k="code" value="${esc(d.code)}"></td>${cell("material", d, tt("Material"))}
      <td class="actions"><button type="button" class="icon delete" data-del="dental" data-i="${i}" title="${tt("Remove")}" aria-label="${tt("Remove")}">${ICON.trash}</button></td></tr>`).join("");
    const area = (k, label, n = 3, extra = "") => heField(label, `<textarea data-f="${k}" rows="${n}" ${extra}>${esc(f[k])}</textarea>`);
    const input = (k, label, attrs = "") => heField(label, heIn(k, f[k], attrs));
    const imaging = t === "test" && (f.kind === "imaging" || f.modality);
    const parts = [heBoard(input("summary", tt("Summary"), `maxlength="80" placeholder="${tt("What it is about, 5–6 words")}"`))];
    if (t !== "illness") parts.push(heBoard(input("doctor", tt("Doctor"), `placeholder="${tt("Title and name")}"`) + input("place", tt("Place")) + input("place_address", tt("Address"))));
    if (t === "vaccination") parts.push(heBoard(input("vaccine", tt("Vaccine")) + input("disease", tt("Against")) + input("dose", tt("Dose"), 'type="number" min="1"') + input("batch", tt("Batch")) + input("next_due", tt("Next dose due"), 'type="date"')));
    if (t === "illness") parts.push(heBoard(area("symptoms", tt("Symptoms"), 3, 'maxlength="200"')));
    if (isVis(t)) parts.push(heBoard(area("reason", tt("Reason"))));
    if (imaging) parts.push(heBoard(input("modality", tt("Modality"), 'list="he-modality" placeholder="X-ray, MRI, CT, ultrasound…"') + input("region", tt("Region")) + heField(tt("Side"), hePick("side", tt("Side"), [["", tt("None")], ["L", tt("Left")], ["R", tt("Right")], ["both", tt("Both")]], f.side)) + area("examFindings", tt("Exam findings"))));
    if (t === "test") parts.push(`<div class="wo-board he-results-board"><table class="data he-edit"><thead><tr><th>${tt("Parameter")}</th><th class="num">${tt("Value")}</th><th>${tt("Unit")}</th><th class="num">${tt("Range from")}</th><th class="num">${tt("Range to")}</th><th>${tt("Test code")}</th><th></th></tr></thead><tbody>${resultRows}</tbody></table>
      <div class="he-board-foot"><button type="button" class="badge" data-add="results">${tt("Add a result")}</button>${hint(tt("Pick the parameter from the list; its unit fills in by itself."))}</div></div>`);
    if (isVis(t) || t === "test") parts.push(heBoard(area("findings", tt("Findings")) + area("recommendations", tt("Recommendations"))));
    if (isVis(t) && f.area === "dentistry") parts.push(`<div class="wo-board he-results-board"><table class="data he-edit he-edit-dental"><thead><tr><th class="num">${tt("Tooth")}</th><th>${tt("Surfaces")}</th><th>${tt("State")}</th><th>${tt("Material")}</th><th></th></tr></thead><tbody>${dentalRows}</tbody></table>
      <div class="he-board-foot"><button type="button" class="badge" data-add="dental">${tt("Add a tooth")}</button></div></div>`);
    parts.push(heBoard(area("notes", tt("Notes"))));
    if (!editing) parts.push(`${heZoneHtml()}<div class="he-staged" data-staged></div>`);
    body.innerHTML = `<div class="he-badges">${hePick("type", tt("Type"), HE_TYPES.filter(([k]) => !editing || !isVis(f.type) || isVis(k)).map(([k]) => [k, HE_TYPE_NAME[k]]), t)}
        ${t !== "vaccination" ? hePick("area", tt("Area"), areas, f.area) : ""}
        ${t !== "illness" ? hePick("planned", tt("Planned"), [["no", tt("No")], ["yes", tt("Yes")], ["tbd", tt("Yes, date to be set")]], f.planned ? (f.date_tbd ? "tbd" : "yes") : "no") : ""}
        ${f.planned && f.date_tbd && t !== "illness" ? "" : dateBadge("date", t === "illness" ? tt("Start") : tt("Date"))}${t === "illness" ? dateBadge("end_date", tt("End")) : ""}
        ${t === "test" ? hePick("kind", tt("Kind"), kinds, f.kind) : ""}
        ${(isVis(t) || t === "test") && episodes.length > 1 ? hePick("episode", tt("Belongs to"), episodes, String(f.episode_id)) : ""}</div>
      
      ${parts.join("")}
      <datalist id="he-params">${cat.params.map((p) => `<option value="${esc(tt(p.name))}"></option>`).join("")}</datalist>
      <datalist id="he-dental">${cat.dental_codes.map((d) => `<option value="${esc(tt(d.name))}"></option>`).join("")}</datalist>
      <datalist id="he-modality">${[tt("X-ray"), tt("MRI"), tt("CT"), tt("Ultrasound"), ...cat.modalities].filter((v, i, a) => a.indexOf(v) === i).map((m) => `<option value="${esc(m)}">`).join("")}</datalist>`;
    bind();
  }
  function staged() {
    const el = body.querySelector("[data-staged]");
    if (el) el.innerHTML = f.files.map((x, i) => `<div class="he-stage"><span>${esc(x.file.name)}</span><small>${num(x.file.size / 1024)} KB</small><button type="button" class="badge" data-unstage="${i}">${tt("Remove")}</button></div>`).join("");
    body.querySelectorAll("[data-unstage]").forEach((b) => b.onclick = () => { f.files.splice(+b.dataset.unstage, 1); staged(); });
  }
  function bind() {
    bindBadges(dlg);
    body.querySelectorAll("[data-f]").forEach((el) => el.oninput = () => { f[el.dataset.f] = el.value; });
    body.querySelectorAll("[data-row] [data-k]").forEach((el) => el.oninput = () => { f[el.closest("[data-row]").dataset.row][+el.closest("[data-row]").dataset.i][el.dataset.k] = el.value; });
    body.querySelectorAll('[data-row="results"] [data-k="name"]').forEach((el) => el.onchange = () => {
      const m = heFindParam(cat, el.value), r = f.results[+el.closest("[data-row]").dataset.i];
      if (m && !r.unit && m.unit) { r.unit = m.unit; paint(); }
    });
    body.querySelectorAll("[data-add]").forEach((b) => b.onclick = () => { f[b.dataset.add].push(b.dataset.add === "results" ? { name: "", orig: "", code: null, value: "", unit: "", ref_low: "", ref_high: "", test_code: "" } : { tooth: "", surfaces: "", code: "", material: "" }); paint(); });
    body.querySelectorAll("[data-del]").forEach((b) => b.onclick = () => { f[b.dataset.del].splice(+b.dataset.i, 1); paint(); });
    const set = (name, fn) => body.querySelectorAll(`[data-pick="hf-${name}"]`).forEach((b) => b.onclick = () => { fn(b.dataset.value); paint(); });
    if (!editing || isVis(f.type)) set("type", (v) => { f.type = v; if (v === "test") { f.kind ||= "blood"; if (!f.results.length) f.results.push({ name: "", orig: "", code: null, value: "", unit: "", ref_low: "", ref_high: "", test_code: "" }); } }); else body.querySelector('[data-badge="hf-type"]')?.setAttribute("disabled", "");
    set("kind", (v) => { f.kind = v; });
    set("area", (v) => { f.area = v; });
    set("planned", (v) => { f.planned = v !== "no"; f.date_tbd = v === "tbd"; });
    set("episode", (v) => { f.episode_id = +v; });
    set("side", (v) => { f.side = v; });
    const zone = body.querySelector("[data-he-zone]");
    if (zone) { heDropZone(zone, f.files, staged); staged(); }
  }
  dlg.querySelector("[data-cancel]").onclick = () => dlg.close();
  const del = dlg.querySelector("[data-delete]");
  if (del) del.onclick = async () => {
    if (!(await heConfirm(`${tt("Delete this {0} from {1}?", ttLow(heKindName(entry, cat)), entry.date)}${entry.files.length ? tt(" Its files go too.") : ""}`, tt("Delete")))) return;
    try {
      await heApi(`entries/${entry.id}`, { method: "DELETE" });
      dlg.close();
      // the entry's page is gone: back to where it was opened from
      location.hash = view.querySelector("a.back")?.getAttribute("href") || "#/health/list";
    } catch (err) { msg.textContent = err.message; }
  };
  dlg.querySelector("[data-save]").onclick = async (ev) => {
    const btn = ev.currentTarget;
    btn.disabled = true;
    msg.textContent = "";
    try {
      const e = heFormEntry(f, cat);
      const saved = await heApi(editing ? `entries/${entry.id}` : "entries", { method: editing ? "PUT" : "POST", body: JSON.stringify(e) });
      const errors = [];
      if (heTooBig(f.files.map((x) => x.file))) errors.push(HE_TOO_BIG);
      else for (const x of f.files) { try { await heUpload(saved.id, x.file); } catch (err) { errors.push(err.message); } }
      dlg.close();
      if (errors.length) heAlert(errors.join("\n"));
      route();
    } catch (err) { msg.textContent = err.message; btn.disabled = false; }
  };
  paint();
  dlg.showModal();
}

// ---- the JSON import -------------------------------------------------------------------------

const HE_STATUS = { new: tt("New"), duplicate: tt("Duplicate"), review: tt("To review"), invalid: tt("Invalid") };

function heImport(cat) {
  const st = { doc: null, items: [], pick: new Set(), files: [] };
  const dlg = heDialog("he-form", `<div class="wo-head"><h3>${tt("Add entries from JSON")}</h3></div>
    <div class="hint">${tt("Paste what the AI prompt produced and add the documents it read. Nothing is stored until you press Import.")}</div>
    <textarea class="he-json" rows="9" data-json placeholder='{ "schema_version": 1, "entries": [ … ] }'></textarea>
    ${heZoneHtml()}<div class="he-staged" data-staged></div>
    <div class="he-preview" data-preview></div><div class="he-msg" data-msg></div>
    <div class="wo-foot"><span class="spacer"></span><button class="badge" data-cancel>${tt("Cancel")}</button>
      <button class="badge" data-check>${tt("Check")}</button><button class="badge on" data-import hidden>${tt("Import")}</button></div>`);
  const area = dlg.querySelector("[data-json]"), prev = dlg.querySelector("[data-preview]"), msg = dlg.querySelector("[data-msg]");
  const importBtn = dlg.querySelector("[data-import]");
  const entryName = (i) => (st.items[i] ? `${st.items[i].entry.title || tt("Entry")} (${st.items[i].entry.date})` : tt("None"));
  const chosen = () => st.items.filter((it) => st.pick.has(it.index));
  function matchFiles() {
    for (const x of st.files) {
      if (x.set) continue;
      const hit = st.items.find((it) => it.entry.files?.includes?.(x.file.name));
      x.entry = hit ? hit.index : st.items.length === 1 ? 0 : -1;
    }
  }
  function paint() {
    prev.innerHTML = `<div class="he-pis">${st.items.map((it) => `<label class="he-pi ${it.status}"><input type="checkbox" data-pick-item="${it.index}" ${st.pick.has(it.index) ? "checked" : ""} ${it.status === "invalid" || it.status === "duplicate" ? "disabled" : ""}>
        <span class="he-tag ${it.status === "invalid" ? "bad" : it.status === "review" ? "warn" : ""}">${HE_STATUS[it.status]}</span>
        <span class="he-item-t"><b>${esc(it.entry.title || tt("(no title)"))}</b> <small>${esc(it.entry.date || "")} · ${esc(HE_TYPE_NAME[it.entry.type] || "")}${it.entry.results?.length ? ` · ${tt("{0} results", num(it.entry.results.length))}` : ""}</small>
        ${[...it.errors, ...it.notes].map((n) => `<small class="he-note">${esc(n)}</small>`).join("")}</span></label>`).join("")}</div>
`;
    prev.querySelectorAll("[data-pick-item]").forEach((c) => c.onchange = () => { c.checked ? st.pick.add(+c.dataset.pickItem) : st.pick.delete(+c.dataset.pickItem); importBtn.textContent = tt("Import {0}", chosen().length); importBtn.disabled = !chosen().length; });
    staged();
    importBtn.hidden = false;
    importBtn.textContent = tt("Import {0}", chosen().length);
    importBtn.disabled = !chosen().length;
  }
  function staged() {
    matchFiles();
    const el = dlg.querySelector("[data-staged]");
    const options = [[-1, tt("None")], ...st.items.filter((it) => it.status !== "invalid").map((it) => [it.index, entryName(it.index)])];
    el.innerHTML = st.files.map((x, i) => `<div class="he-stage"><span>${esc(x.file.name)}</span><small>${num(x.file.size / 1024)} KB</small>
      ${st.items.length > 1 ? badgeHtml(`hs-${i}`, tt("Entry"), esc(x.entry >= 0 ? entryName(x.entry) : tt("None")), { panel: `<div class="opt-panel">${pickList(`hs-${i}`, options, x.entry)}</div>` }) : ""}
      <button type="button" class="badge" data-unstage="${i}">${tt("Remove")}</button></div>`).join("");
    bindBadges(dlg);
    el.querySelectorAll("[data-unstage]").forEach((b) => b.onclick = () => { st.files.splice(+b.dataset.unstage, 1); staged(); });
    st.files.forEach((x, i) => el.querySelectorAll(`[data-pick="hs-${i}"]`).forEach((b) => b.onclick = () => { x.entry = +b.dataset.value; x.set = true; staged(); }));
  }
  heDropZone(dlg.querySelector("[data-he-zone]"), st.files, staged);
  dlg.querySelector("[data-cancel]").onclick = () => dlg.close();
  dlg.querySelector("[data-check]").onclick = async () => {
    msg.textContent = "";
    try {
      st.doc = JSON.parse(area.value);
    } catch (err) { msg.textContent = tt("This is not valid JSON: {0}", err.message); return; }
    try {
      const r = await heApi("import/preview", { method: "POST", body: JSON.stringify(st.doc) });
      st.items = r.items;
      st.pick = new Set(r.items.filter((it) => it.status === "new" || it.status === "review").map((it) => it.index));
      paint();
    } catch (err) { msg.textContent = err.message; }
  };
  importBtn.onclick = async () => {
    importBtn.disabled = true;
    msg.textContent = "";
    try {
      const r = await heApi("import", { method: "POST", body: JSON.stringify({ doc: st.doc, only: [...st.pick] }) });
      const ids = Object.fromEntries(r.stored.map((s) => [s.index, s.id]));
      const errors = [];
      for (const x of st.files) {
        if (ids[x.entry] == null) { if (x.entry < 0) errors.push(tt("{0}: not attached to an entry", x.file.name)); continue; }
        try { await heUpload(ids[x.entry], x.file); } catch (err) { errors.push(err.message); }
      }
      dlg.close();
      if (errors.length) heAlert(errors.join("\n"));
      location.hash = "#/health/list";
      route();
    } catch (err) { msg.textContent = err.message; importBtn.disabled = false; }
  };
  dlg.showModal();
}
