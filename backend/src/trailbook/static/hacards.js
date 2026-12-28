// Home Assistant (SPEC §12b): the record notification automation, and dashboard cards made
// here (hacards.py). A card's page is #/embed/<id>: the Lovelace card `trailbook-card` shows
// it in a frame, and Cards shows the same page as its preview.

const HA_TABS = [
  ["cards", tt("Cards"), svg(`<rect x="3" y="4" width="8" height="7" rx="1.5"/><rect x="13" y="4" width="8" height="11" rx="1.5"/><rect x="3" y="13" width="8" height="7" rx="1.5"/><rect x="13" y="17" width="8" height="3" rx="1.5"/>`)],
  ["sensors", tt("Sensors"), svg(`<circle cx="12" cy="12" r="2.2"/><path d="M7.8 16.2a6 6 0 0 1 0-8.4M16.2 7.8a6 6 0 0 1 0 8.4M4.9 19.1a10 10 0 0 1 0-14.2M19.1 4.9a10 10 0 0 1 0 14.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>`)],
  ["automation", tt("Record automation"), svg(`<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3a3 3 0 0 1-3 4M7 5H4a3 3 0 0 0 3 4"/>`)],
];
const HA_KINDS = [["map", tt("Map")], ["activity", tt("Activity")], ["detail", tt("Activity detailed")], ["records", tt("Records")], ["calendar", tt("Calendar")]];
const HA_PERIODS = () => [["", tt("All time")], ...LAST_PERIODS.map(([k, , l]) => [k, l])];
const HA_WHICH = [[0, tt("Latest")], [1, tt("2nd latest")], [2, tt("3rd latest")]];
const HA_HEIGHTS = [250, 300, 400, 500, 600, 800].map((h) => [h, `${h} px`]);
const HA_ON = [[true, tt("On")], [false, tt("Off")]];
const HA_COLUMNS = [[1, "1"], [2, "2"], [3, "3"]];
// What a map card shows: the heatmap, explorer tiles, squares (the bigger tiles) or only the
// cluster with the biggest square.
const HA_LAYERS = [["heatmap", tt("Heatmap")], ["tiles", tt("Explorer tiles")], ["squares", tt("Squares")], ["cluster", tt("Cluster")]];
const haLayerOf = (s) => (s.layer !== "tiles" ? "heatmap" : s.tiles.clusterOnly ? "cluster" : s.tiles.zoom === 13 ? "squares" : "tiles");
function haSetLayer(s, v) {
  s.layer = v === "heatmap" ? "heatmap" : "tiles";
  if (v === "heatmap") return;
  s.tiles = { ...s.tiles, zoom: v === "squares" ? 13 : 14, clusterOnly: v === "cluster" };
  if (v === "cluster") s.tiles.cluster = s.tiles.square = true;
}
const HA_MAP_VIEWS = [["all", tt("All routes")], ["main", tt("Home area")], ["last", tt("Last activity")], ["fixed", tt("Fixed place")]];
// Zoom: fitted to the view's routes, or a zoom level (a fixed place set from the preview may
// have one between the steps).
const haZooms = (z) => [["auto", tt("Fit")], ...[3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15, 16].map((n) => [n, String(n)]),
  ...(Number.isFinite(z) && ![3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15, 16].includes(z) ? [[z, num(z, 1)]] : [])];
// The record tables of a card, in the order picked (cards made before: one `group`).
const haRecordGroups = (c) => (Array.isArray(c.groups) ? c.groups : [c.group || "run"]).filter((g) => HA_RECORDS.some(([k]) => k === g));
const HA_RECORDS = [["run", tt("Running")], ["power", tt("Cycling power")], ["ride", tt("Cycling")], ["virtual", tt("Cycling virtual")],
  ["walk", tt("Walking & hiking")], ["segments", tt("Segments")]];
// The values an Activity card can show, in the order they are picked.
const HA_VALUES = [
  ["distance", tt("Distance"), (a) => (a.distance_m >= 50 ? km(a.distance_m) : null)],
  ["time", tt("Time"), (a) => (a.time_s ? dur(a.time_s) : null)],
  ["elapsed", tt("Elapsed time"), (a) => (a.elapsed_s ? dur(a.elapsed_s) : null)],
  ["pace", tt("Pace / speed"), (a) => {
    const sp = a.distance_m && a.time_s ? a.distance_m / a.time_s : a.avg_speed;
    return sp && a.distance_m >= 50 ? (ON_FOOT.has(a.category) ? pace(sp) : kmh(sp)) : null;
  }],
  ["max_speed", tt("Max speed"), (a) => (a.max_speed ? kmh(a.max_speed) : null)],
  ["avg_hr", tt("Avg HR"), (a) => (a.avg_hr ? bpm(a.avg_hr) : null)],
  ["max_hr", tt("Max HR"), (a) => (a.max_hr ? bpm(a.max_hr) : null)],
  ["ascent", tt("Ascent"), (a) => (a.ascent_m ? meters(a.ascent_m) : null)],
  ["power", tt("Avg power"), (a) => (a.avg_power ? watts(a.avg_power) : null)],
  ["np", tt("Normalized power"), (a) => (a.np_power ? watts(a.np_power) : null)],
  ["cadence", tt("Cadence"), (a) => (a.avg_cadence ? cadence(a.avg_cadence, a.category) : null)],
  ["calories", tt("Calories"), (a) => (a.calories ? kcal(a.calories) : null)],
  ["load", tt("Load"), (a) => (a.load ? num(a.load) : null)],
  ["workout", tt("Training type"), (a) => (workoutOf(a) ? workoutLabel(workoutOf(a)) : null)],
];

const haLabel = (options, v) => (options.find(([k]) => String(k) === String(v)) || options[0])[1];
const haSports = () => [["", tt("All sports")], ...(TYPES?.groups || []).filter((g) => (TYPES.types || []).some((t) => t.group === g.key && t.activities))
  .map((g) => [g.key, g.en])];
const haPersonOptions = (everyone = true) => [...realPeople().map((p) => [p.id, p.label]), ...(everyone ? [["", tt("Everyone")]] : [])];

// A card's own theme (light / dark), whatever theme Trailbook or Home Assistant shows.
const HA_THEMES = [["light", tt("Light##theme")], ["dark", tt("Dark")]];
const haTheme = (c) => (c?.theme === "dark" ? "dark" : "light");
// A card's background: the theme's, clear, or a colour of its own (config.background "#rrggbb").
const HA_BACKGROUNDS = [["", tt("Theme")], ["transparent", tt("Transparent")], ["custom", tt("Custom colour")]];
const HA_COLOURS = { light: ["#ffffff", "#f3f4f6", "#f5f0e6", "#e8f1f8", "#e9f3ea", "#f7eaea"], dark: ["#1c1c1c", "#0b0c0e", "#1a2330", "#18261f", "#2a221b", "#2a1c22"] }; // calm ones: the texts stay readable
const haColour = (c) => (/^#[0-9a-f]{6}$/i.test(c?.background || "") ? c.background : null);
const haBackground = (c) => (haColour(c) ? "custom" : c?.background === "transparent" ? "transparent" : "");

// A new card's settings (or the ones a card gets when its type changes): the people and the
// theme stay.
function haDefaults(kind, prev = {}) {
  return { theme: prev.theme || themeKey(), ...(prev.background ? { background: prev.background } : {}), ...haKindDefaults(kind, prev) };
}
function haKindDefaults(kind, prev) {
  const first = CURRENT && CURRENT !== "all" ? CURRENT : realPeople()[0]?.id;
  const people = prev.people?.length ? prev.people : first ? [first] : [];
  if (kind === "map") {
    const m = loadMapSettings(); // starts from the Map tab's options
    return { people, period: "", sport: "", layer: "heatmap", view: "all", interactive: true, height: 400,
             map: m.map, heatmap: m.heatmap, tiles: { ...m.tiles, regions: [] } };
  }
  if (kind === "activity") return { people: people.slice(0, 1), which: 0, sport: "", values: ["distance", "time", "pace", "avg_hr", "ascent"], map: true, chart: false };
  if (kind === "detail") return { people: people.slice(0, 1), which: 0, sport: "" };
  if (kind === "records") return { people: (people.length ? people : first ? [first] : []).slice(0, 1), groups: ["run"], columns: 1, period: "" };
  return { people: people.slice(0, 1), weeks: 2, ahead: false, summary: true };
}

// ---- the page: Home Assistant › Cards | Sensors | Record automation ------------------------

async function renderHa(tab, params) {
  tab = HA_TABS.some(([k]) => k === tab) ? tab : "cards";
  const newBtn = tab === "cards" ? `<div class="badge-wrap"><button class="badge" data-ha-new>${tt("New card")}</button></div>` : "";
  view.innerHTML = `${pageHead("Home Assistant", newBtn, switchHtml("hatab", HA_TABS.map(([k, l, icon]) => [k, `${icon}<span>${l}</span>`]), tab))}<div id="tab" class="settings-body"></div>`;
  view.querySelectorAll("[data-switch=hatab]").forEach((b) => b.onclick = () => { location.hash = "#/ha/" + b.dataset.value; });
  const el = document.getElementById("tab");
  if (tab === "automation") await haAutomationTab(el);
  else if (tab === "sensors") await haSensorsTab(el);
  else await haCardsTab(el, params);
}

const HA_AUTOMATION = `alias: Trailbook - record notification
description: A notification for every new record from Trailbook.
triggers:
  - trigger: state
    entity_id: sensor.trailbook_records
    not_from: [unavailable, unknown]
    not_to: [unavailable, unknown, "0"]
conditions:
  # a record is always a change from a number: a restart of Home Assistant never repeats one
  - condition: template
    value_template: "{{ trigger.from_state is not none and trigger.from_state.state | is_number }}"
actions:
  # to a phone instead: action: notify.mobile_app_<your phone>
  - action: persistent_notification.create
    data:
      title: "{{ trigger.to_state.attributes.title }}"
      message: "{{ trigger.to_state.attributes.message }}"
mode: queued`;

// Text to paste in Home Assistant: a grey box with its copy icon inside.
const ICON_COPY = svg(`<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4.5A1.5 1.5 0 0 1 3 13.5v-9A1.5 1.5 0 0 1 4.5 3h9A1.5 1.5 0 0 1 15 4.5V5"/>`);
const ICON_COPIED = svg(`<path d="m5 12.5 4.5 4.5L19 7.5"/>`);
function haCopyBox(text) {
  return `<div class="ha-copy"><pre class="ha-yaml">${esc(text)}</pre><button type="button" class="ha-copy-btn" title="${tt("Copy")}" aria-label="${tt("Copy")}" data-copy>${ICON_COPY}</button></div>`;
}
// The Clipboard API exists only on https (Home Assistant is often opened over http), so the
// older copy command stands in for it.
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch (e) { /* not allowed here */ }
  const field = document.createElement("textarea");
  field.value = text;
  field.setAttribute("readonly", "");
  field.style.cssText = "position:fixed;top:0;left:0;opacity:0";
  document.body.append(field);
  field.select();
  const done = document.execCommand("copy");
  field.remove();
  return done;
}
function bindCopy(root) {
  root.querySelectorAll("[data-copy]").forEach((b) => b.onclick = async () => {
    const source = b.parentElement.querySelector("pre");
    const done = await copyText(source.textContent);
    if (!done) getSelection().selectAllChildren(source); // left selected for Ctrl+C
    b.innerHTML = done ? ICON_COPIED : tt("Press Ctrl+C");
    b.title = done ? tt("Copied") : tt("Press Ctrl+C");
    setTimeout(() => { b.innerHTML = ICON_COPY; b.title = tt("Copy"); }, 1500);
  });
}

async function haAutomationTab(el) {
  const [setup, last] = await Promise.all([api("ha/setup"), api("ha/records").catch(() => null)]);
  el.innerHTML = `<div class="card">
      <h3>${tt("Record notification")} <span class="title-note">${tt("(sensor.trailbook_records, after each import{0})", setup.addon ? "" : tt("; only in the Home Assistant app"))}</span></h3>
      <ol class="plain steps">
        <li>${tt("Home Assistant › Settings › Automations &amp; scenes › Create automation › Create new automation.")}</li>
        <li>${tt("⋮ › Edit in YAML, paste the text below, Save: a notification for every new record.")}</li>
      </ol>
      ${haCopyBox(HA_AUTOMATION)}
    </div>
    ${last?.title ? `<div class="card">
      <h3>${tt("Latest record sent")} <span class="title-note">(${esc(last.title)})</span></h3>
      <div class="ha-msg">${esc(last.message || "")}</div>
    </div>` : ""}`;
  bindCopy(el);
}

// ---- Sensors: what the app sends to Home Assistant (hasensors.py) --------------------------

// The state: a number with its unit, or a text (an activity's name, the HRV status).
const haSensorValue = (s) => (s.value == null ? "–" : typeof s.value === "string" ? esc(s.value) : `${num(s.value, s.decimals)}${s.unit && !s.unit.startsWith("mL") ? ` ${s.unit}` : ""}`);

// A card per person: each sensor (by name) with its entity id, value now and an On / Off badge; the ones
// the person added have Remove too. Under them the buttons that add one, a kind each.
async function haSensorsTab(el) {
  const { addon, sensors, options } = await api("ha/sensors");
  const people = [...new Map(sensors.map((s) => [s.person, s.person_label]))];
  const line = (s) => `<tr data-tip="${esc(s.tip)}">
      <td><b>${esc(s.name)}</b></td><td><code>${esc(s.entity_id)}</code></td><td class="num"${s.activity != null && s.value ? ` data-tip="${esc(s.value)}"` : ""}>${haSensorValue(s)}</td>
      <td class="actions">${s.custom ? `<button class="badge" data-sensor-del="${esc(s.entity_id)}">${tt("Remove")}</button>` : ""}<button class="badge ${s.enabled ? "on" : ""}" data-sensor="${esc(s.entity_id)}" aria-pressed="${s.enabled}">${s.enabled ? tt("On") : tt("Off")}</button></td></tr>`;
  el.innerHTML = `${people.map(([pid, label]) => `<div class="card"><h3>${esc(label)}</h3><div class="table-wrap"><table class="ha-sensors">
      <tbody>${sensors.filter((s) => s.person === pid).sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true })).map(line).join("")}</tbody></table></div>
      <div class="card-row"><button class="badge" data-sensor-add="${esc(pid)}">${tt("Add summary sensor")}</button><button class="badge" data-sensor-act="${esc(pid)}">${tt("Add activity sensor")}</button><button class="badge" data-sensor-metric="${esc(pid)}">${tt("Add metric sensor")}</button></div></div>`).join("")
      || `<div class="card">${hint(tt("No sensors yet: they appear with the first activities."))}</div>`}`;
  el.querySelectorAll("[data-sensor]").forEach((b) => b.onclick = async () => {
    const s = sensors.find((x) => x.entity_id === b.dataset.sensor);
    await api("ha/sensors", { method: "PUT", body: JSON.stringify({ person: s.person, key: s.key, enabled: !s.enabled }) });
    s.enabled = !s.enabled;
    b.classList.toggle("on", s.enabled);
    b.setAttribute("aria-pressed", s.enabled);
    b.textContent = s.enabled ? tt("On") : tt("Off");
  });
  el.querySelectorAll("[data-sensor-del]").forEach((b) => b.onclick = async () => {
    const s = sensors.find((x) => x.entity_id === b.dataset.sensorDel);
    if (!confirm(`${tt("Remove the sensor \"{0}\"?", s.name)}${s.activity != null || typeof s.value === "string" ? "" : tt(" Its statistics stay in Home Assistant.")}`)) return;
    await api(`ha/sensors?${new URLSearchParams({ person: s.person, key: s.key })}`, { method: "DELETE" });
    haSensorsTab(el);
  });
  el.querySelectorAll("[data-sensor-add]").forEach((b) => b.onclick = () => haSensorDialog(el, b.dataset.sensorAdd, options, addon, "summary"));
  el.querySelectorAll("[data-sensor-act]").forEach((b) => b.onclick = () => haSensorDialog(el, b.dataset.sensorAct, options, addon, "activity"));
  el.querySelectorAll("[data-sensor-metric]").forEach((b) => b.onclick = async () => {
    const pid = b.dataset.sensorMetric; // what this person has data for is asked only now
    b.disabled = true;
    const { metrics } = await api(`ha/sensors/metrics?${new URLSearchParams({ person: pid })}`).finally(() => { b.disabled = false; });
    haSensorDialog(el, pid, { ...options, metrics }, addon, "metric");
  });
}

// The sports in groups, as the Type filter of Activities: a whole group or one type of it.
function haSportList(name, options, current) {
  const groups = [];
  options.forEach((o) => { if (o[0].startsWith("t:") && groups.length) groups.at(-1).push(o); else groups.push([o]); });
  return `<div class="tyf-list ha-sports">${groups.map((g) => `<div class="tyf-group">${pickList(name, g, current, () => "", (v) => (v.startsWith("t:") ? typeIcon(v.slice(2)) : ""))}</div>`).join("")}</div>`;
}

// The metrics under the names of the pages that show them.
function haMetricList(name, options, current) {
  const groups = [...new Set(options.map(([, , g]) => g))];
  return `<div class="tyf-list ha-metrics">${groups.map((g) => `<div class="tyf-group"><div class="panel-title">${esc(g)}</div>${pickList(name, options.filter((o) => o[2] === g), current)}</div>`).join("")}</div>`;
}

// Add summary sensor: the sport, the measure and the period. Add activity sensor: the sport,
// which of the latest activities, with the route or not. Add metric sensor: the metric. Under
// them the sensor they make.
function haSensorDialog(el, personId, options, addon, kind) {
  const activity = kind === "activity", summary = kind === "summary";
  const [pick, lists, labels] = {
    summary: () => [{ sport: "", measure: "distance", period: "month" },
      { sport: options.sports[personId], measure: options.measures, period: options.periods }, [["sport", tt("Sport")], ["measure", tt("Measure")], ["period", tt("Period")]]],
    activity: () => [{ sport: "", activity: 0, map: true },
      { sport: options.sports[personId], activity: options.activities, map: HA_ON }, [["sport", tt("Sport")], ["activity", tt("Activity")], ["map", tt("Map")]]],
    metric: () => [{ metric: options.metrics[0][0] }, { metric: options.metrics }, [["metric", tt("Metric")]]],
  }[kind]();
  const dlg = document.createElement("dialog");
  dlg.className = "wo-dialog ha-dialog ha-sensor-dialog";
  dlg.innerHTML = `<div class="wo-head"><h3>${{ summary: tt("New summary sensor"), activity: tt("New activity sensor"), metric: tt("New metric sensor") }[kind]} <span class="title-note">(${esc(personLabel(personId))})</span></h3></div>
    <div class="badges" data-opts></div>
    <div class="ha-sensor-new" data-new></div>
    ${activity ? hint(tt("Distance, time, heart rate and the other values are its attributes; Map adds the route.")) : ""}
    ${addon ? hint(tt("Shows up in Home Assistant within seconds; after a restart of Home Assistant, within 5 minutes.")) : ""}
    <div class="wo-foot"><span class="spacer"></span>
      <button type="button" class="badge" data-cancel>${tt("Cancel")}</button>
      <button type="button" class="badge on" data-add disabled>${tt("Add sensor")}</button></div>`;
  document.body.append(dlg);
  dlg.addEventListener("close", () => dlg.remove());
  const add = dlg.querySelector("[data-add]"), box = dlg.querySelector("[data-new]"), bar = dlg.querySelector("[data-opts]");
  let asked = 0; // only the answer to the last choice is shown
  const draw = async () => {
    if (summary) {
      // the number of the latest activity is always 1: not offered
      lists.period = options.periods.filter(([v]) => pick.measure !== "count" || v !== "latest");
      if (!lists.period.some(([v]) => v === pick.period)) pick.period = "month";
    }
    bar.innerHTML = labels.map(([key, label]) =>
      badgeHtml(`has-${key}`, label, esc(haLabel(lists[key], pick[key])), { panel: ({ sport: haSportList, metric: haMetricList }[key] || pickList)(`has.${key}`, lists[key], pick[key]) })).join("");
    bindBadges(dlg);
    bar.querySelectorAll("[data-pick]").forEach((b) => b.onclick = () => {
      const key = b.dataset.pick.slice(4), v = b.dataset.value;
      pick[key] = key === "activity" ? +v : key === "map" ? v === "true" : v;
      draw();
    });
    const n = ++asked;
    add.disabled = true;
    const s = await api(`ha/sensors/preview?${new URLSearchParams({ person: personId, ...pick })}`);
    if (n !== asked) return;
    box.innerHTML = `<div><b>${esc(s.name)}</b><b class="num">${haSensorValue(s)}</b></div><code>${esc(s.entity_id)}</code>${s.exists ? hint(tt("This sensor is already on the list.")) : ""}`;
    add.disabled = s.exists;
  };
  dlg.querySelector("[data-cancel]").onclick = () => dlg.close();
  add.onclick = async () => {
    add.disabled = true; // one sensor a click
    await api("ha/sensors", { method: "POST", body: JSON.stringify({ person: personId, ...pick }) });
    dlg.close();
    haSensorsTab(el);
  };
  draw();
  dlg.showModal();
}

// ---- Cards: the creator ------------------------------------------------------------------

var HA = null; // { el, dlg, cards, card, draft, setup, rev }; var: the preview frame reads window.parent.HA

// Cards: New card in the page header; under it the cards made. New card and Edit open the
// creator in a window over the page (as the workout creator).
async function haCardsTab(el, params) {
  const [cards, setup] = await Promise.all([api("ha/cards"), api("ha/setup")]);
  BASEMAPS ??= await api("basemaps"); // Options › Base map
  HA = { el, dlg: null, cards, setup, card: null, draft: true, rev: 0 };
  haDrawList();
  view.querySelector("[data-ha-new]").onclick = () => haOpen(null);
  const open = cards.find((c) => c.id === params.card);
  if (open) haOpen(open);
}

const haCopy = (card) => JSON.parse(JSON.stringify(card));

// The page: what is left to do in Home Assistant, then a frame for each card made.
function haDrawList() {
  const { el, cards } = HA;
  el.innerHTML = `${haSetupHtml()}
    ${cards.length ? `<div class="cards ha-list">${cards.map(haCardFrame).join("")}</div>`
      : `<div class="card">${hint(tt("No cards yet. New card (top) makes one for a Home Assistant dashboard."))}</div>`}`;
  bindCopy(el);
  bindCardButtons(el);
}

// The creator window: a new card (`card` null) or a copy of the one edited; nothing is saved
// until Create card / Save.
function haOpen(card) {
  HA.dlg?.close();
  HA.card = card ? haCopy(card) : { name: tt("Map"), kind: "map", config: haDefaults("map") };
  HA.draft = !card;
  history.replaceState(null, "", "#/ha/cards" + (card ? "?" + new URLSearchParams({ card: card.id }) : ""));
  const dlg = document.createElement("dialog");
  dlg.className = "wo-dialog ha-dialog";
  document.body.append(dlg);
  HA.dlg = dlg;
  dlg.addEventListener("close", () => {
    dlg.remove();
    if (HA.dlg === dlg) HA.dlg = null;
    history.replaceState(null, "", "#/ha/cards");
  });
  haDraw();
  dlg.showModal();
}

// What is left to do in Home Assistant (add-on only): a card of steps, shown only when needed.
function haSetupHtml() {
  const { addon, install, url } = HA.setup;
  if (!addon) return "";
  const steps = [];
  if (!install || install.file === "no_access") steps.push(tt("Update the Trailbook app in Home Assistant, then restart it: it needs access to Home Assistant's config folder."));
  else {
    if (install.www_created) steps.push(tt("Restart Home Assistant once: it serves the new <code>www</code> folder only after a restart."));
    if (install.resource === "failed" || install.resource == null) {
      steps.push(tt("Settings › Dashboards › ⋮ › Resources › Add resource: URL <code>{0}</code>, JavaScript module.", esc(url)));
    }
  }
  return steps.length ? `<div class="card"><h3>${tt("Card in Home Assistant")} <span class="title-note">${tt("(once)")}</span></h3>
    <ol class="plain steps">${steps.map((l) => `<li>${l}</li>`).join("")}</ol></div>` : "";
}

// The creator window's content: title, the settings, the preview, the buttons.
function haDraw() {
  const { dlg, card, draft } = HA;
  dlg.innerHTML = `
    <div class="wo-head"><h3>${draft ? tt("New card") : `${tt("Edit card: {0}", esc(card.name))} <span class="title-note">(${esc(card.id)})</span>`}</h3></div>
    <div class="badges ha-bar" data-ha-opts></div>
    ${card.kind === "detail" ? `<div class="ha-split">` : ""}<div class="ha-frame ha-frame-${card.kind}"${card.kind === "records" ? ` style="max-width:${560 * (card.config.columns || 1)}px"` : ""}><iframe title="${tt("Card preview")}" data-ha-frame src="${haFrameSrc()}"></iframe></div>${card.kind === "detail" ? `<div class="ha-parts" data-ha-parts></div></div>` : ""}
    <div class="wo-foot">${draft ? "" : `<button type="button" class="badge danger" data-ha-del>${tt("Delete card")}</button>`}
      <span class="spacer"></span>
      <button type="button" class="badge" data-ha-cancel>${tt("Cancel")}</button>
      <button type="button" class="badge on" data-ha-save>${draft ? tt("Create card") : tt("Save")}</button></div>`;
  bindBadges(dlg);
  dlg.querySelector("[data-ha-cancel]").onclick = () => dlg.close();
  dlg.querySelector("[data-ha-save]").onclick = async () => {
    const body = JSON.stringify({ name: card.name, kind: card.kind, config: card.config });
    if (draft) HA.cards.push(await api("ha/cards", { method: "POST", body }));
    else {
      const saved = await api(`ha/cards/${encodeURIComponent(card.id)}`, { method: "PUT", body });
      HA.cards = HA.cards.map((c) => (c.id === saved.id ? saved : c));
    }
    HA.rev++;
    dlg.close();
    haDrawList();
  };
  dlg.querySelector("[data-ha-del]")?.addEventListener("click", async () => {
    if (!confirm(tt("Delete the card \"{0}\"? A dashboard that shows it gets an empty card.", card.name))) return;
    await api(`ha/cards/${encodeURIComponent(card.id)}`, { method: "DELETE" });
    HA.cards = HA.cards.filter((c) => c.id !== card.id);
    dlg.close();
    haDrawList();
  });
  // the preview takes the height its page asks for (the map: its height)
  const frame = dlg.querySelector("[data-ha-frame]");
  window.onmessage = (e) => {
    if (e.source !== frame.contentWindow || e.data?.trailbook !== "size") return;
    frame.style.height = `${e.data.height}px`;
    frame.style.colorScheme = haTheme(card.config); // the same as the page's: else a clear page is painted over
    if (card.kind === "detail" && e.data.ready) haDrawParts();
  };
  haDrawOptions();
}

function bindCardButtons(root) {
  const find = (id) => HA.cards.find((c) => c.id === id);
  root.querySelectorAll("[data-ha-edit]").forEach((b) => b.onclick = () => haOpen(find(b.dataset.haEdit)));
  // Duplicate: a new card with the same type and settings, at the end of the list
  root.querySelectorAll("[data-ha-dup]").forEach((b) => b.onclick = async () => {
    const { name, kind, config } = find(b.dataset.haDup);
    b.disabled = true; // one copy a click
    HA.cards.push(await api("ha/cards", { method: "POST", body: JSON.stringify({ name: tt("{0} copy", name.slice(0, 55).trim()), kind, config }) }));
    haDrawList();
  });
}

// A card made: its name and type, a small preview (half size, nothing to click), Edit, and the
// text for the dashboard.
function haCardFrame(c) {
  return `<div class="card ha-item" data-ha-item="${esc(c.id)}">
    <div class="card-head"><h3>${esc(c.name)} <span class="title-note">(${esc(haLabel(HA_KINDS, c.kind))})</span></h3></div>
    <div class="ha-mini"><iframe title="${esc(c.name)}" tabindex="-1" loading="lazy" style="color-scheme:${haTheme(c.config)}" src="${haMiniSrc(c)}"></iframe></div>
    ${haCopyBox(haYaml(c))}
    <div class="card-row"><button class="badge" data-ha-edit="${esc(c.id)}">${tt("Edit")}</button><button class="badge" data-ha-dup="${esc(c.id)}">${tt("Duplicate")}</button></div>
  </div>`;
}

// The creator's preview reads the card from this page (`_creator`), so it shows each change at
// once, before it is saved; the small previews read the saved card.
const haFrameSrc = () => `index.html#/embed/_creator?${new URLSearchParams({ r: HA.rev })}`;
const haMiniSrc = (c) => `index.html#/embed/${encodeURIComponent(c.id)}?${new URLSearchParams({ r: HA.rev })}`;
const haYaml = (card) => `type: custom:trailbook-card\ncard: ${card.id}`;

// The card's settings: a badge each ("Label: value" with a pick list), as the map's filters.
function haDrawOptions() {
  const card = HA.card, c = card.config, k = card.kind;
  const bar = HA.dlg.querySelector("[data-ha-opts]");
  const one = (key, label, options, value, extra = {}) => badgeHtml(`ha-${key}`, label, esc(haLabel(options, value)), { panel: pickList(`ha.${key}`, options, value), ...extra });
  const checks = (key, label, options, chosen, value) => badgeHtml(`ha-${key}`, label, esc(value), {
    panel: `<div class="pick-list ha-checks">${options.map(([v, l]) => optCheck(`hax.${key}.${v}`, chosen.includes(v), esc(l))).join("")}</div>` });
  const peopleValue = (ids) => (ids.length ? ids.map((id) => personLabel(id)).join(", ") : tt("Everyone"));
  const groupsValue = (keys) => (!keys.length ? "none" : keys.length === 1 ? haLabel(HA_RECORDS, keys[0]) : tt("{0} tables", keys.length));
  const parts = [one("kind", tt("Type"), HA_KINDS, k), one("theme", tt("Theme"), HA_THEMES, haTheme(c)),
    ...(k === "map" ? [] : [one("background", tt("Background"), HA_BACKGROUNDS, haBackground(c))]), // a map covers its card
    ...(k !== "map" && haColour(c) ? [badgeHtml("ha-colour", tt("Colour"), `<i class="ha-colour" style="background:${haColour(c)}"></i>`, { panel: `<div class="opt-panel"><div class="swatch-row small">${HA_COLOURS[haTheme(c)].map((x) => `<button type="button" class="swatch ha-swatch ${x === haColour(c).toLowerCase() ? "active" : ""}" style="background:${x}" data-color="ha-colour" data-value="${x}" aria-label="${x}"></button>`).join("")}
      <label class="swatch custom" title="${tt("Any colour")}"><input type="color" name="ha-colour" value="${esc(haColour(c))}"></label></div></div>` })] : [])];
  if (k === "map") {
    parts.push(checks("people", tt("People"), haPersonOptions(false), c.people || [], peopleValue(c.people || [])),
      one("period", tt("Period"), HA_PERIODS(), c.period || ""), one("sport", tt("Sport"), haSports(), c.sport || ""),
      one("layer", tt("Layer"), HA_LAYERS, c.layer || "heatmap"),
      one("view", tt("View"), HA_MAP_VIEWS, c.view || "all"),
      ...(c.view === "fixed" ? [`<div class="badge-wrap"><button class="badge" data-ha-here>${c.center ? tt("Set to the preview's view") : tt("Set the place: the preview's view")}</button></div>`] : []),
      one("zoom", tt("Zoom"), haZooms(c.zoom), Number.isFinite(c.zoom) ? c.zoom : "auto"),
      one("tone", tt("Colours"), haTones(), c.map?.[haToneKey(c)] || MAP_TONE[haTheme(c)]),
      one("interactive", tt("Move and zoom"), HA_ON, c.interactive !== false),
      one("menu", tt("Map buttons"), HA_ON, c.menu !== false),
      ...(c.menu !== false ? [one("who", tt("People button"), HA_ON, !!c.who)] : []),
      one("height", tt("Height"), HA_HEIGHTS, c.height || 400),
      badgeHtml("ha-options", tt("Options"), "", { panel: "<div data-settings></div>" }));
  } else if (k === "activity") {
    const values = (c.values || []).filter((v) => HA_VALUES.some(([key]) => key === v));
    parts.push(one("person", tt("Person"), haPersonOptions(), c.people?.[0] || ""), one("which", tt("Activity"), HA_WHICH, c.which || 0),
      one("sport", tt("Sport"), haSports(), c.sport || ""),
      checks("values", tt("Values"), HA_VALUES.map(([key, l]) => [key, l]), values, values.length ? tt("{0} shown", values.length) : "none"),
      one("map", tt("Map"), HA_ON, c.map !== false),
      ...(c.map !== false ? [one("base", tt("Base map"), haBases(), c.base || loadMapSettings().map.source),
        one("tone", tt("Colours"), haTones(), validTone(c.tone) ? c.tone : ROUTE_TONE[haTheme(c)]),
        one("relief", tt("Shading"), HA_RELIEF, c.relief || loadMapSettings().map.relief || "on")] : []),
      one("chart", tt("Chart"), HA_ON, !!c.chart));
  } else if (k === "detail") {
    parts.push(one("person", tt("Person"), haPersonOptions(), c.people?.[0] || ""), one("which", tt("Activity"), HA_WHICH, c.which || 0),
      one("sport", tt("Sport"), haSports(), c.sport || ""),
      one("base", tt("Base map"), haBases(), c.base || loadMapSettings().map.source),
      one("tone", tt("Colours"), haTones(), validTone(c.tone) ? c.tone : ROUTE_TONE[haTheme(c)]),
      one("relief", tt("Shading"), HA_RELIEF, c.relief || loadMapSettings().map.relief || "on"),
      one("route", tt("Route colour"), HA_ROUTE_COLOURS, c.route || "plain"));
  } else if (k === "records") {
    parts.push(one("person", tt("Person"), haPersonOptions(false), c.people?.[0] || realPeople()[0]?.id),
      checks("groups", tt("Records"), HA_RECORDS, haRecordGroups(c), groupsValue(haRecordGroups(c))),
      one("columns", tt("Columns"), HA_COLUMNS, c.columns || 1), one("period", tt("Period"), HA_PERIODS(), c.period || ""));
  } else {
    parts.push(one("person", tt("Person"), haPersonOptions(), c.people?.[0] || ""),
      one("weeks", tt("Weeks"), [1, 2, 3, 4, 6].map((n) => [n, String(n)]), c.weeks || 2),
      one(tt("ahead"), tt("Next week"), HA_ON, !!c.ahead), one("summary", tt("Week summary"), HA_ON, c.summary !== false));
  }
  parts.push(badgeHtml("ha-name", tt("Name"), esc(card.name), { panel: `<div class="opt-panel"><input type="text" class="ha-name" maxlength="60" value="${esc(card.name)}"></div>` }));
  bar.innerHTML = parts.join("");
  bindBadges(bar);
  // one choice: saved, the badges drawn again (the panel closes)
  bar.querySelectorAll("[data-pick^='ha.']").forEach((b) => b.onclick = () => {
    const key = b.dataset.pick.slice(3);
    const opts = { kind: HA_KINDS, which: HA_WHICH, height: HA_HEIGHTS, columns: HA_COLUMNS, menu: HA_ON, who: HA_ON, zoom: haZooms(c.zoom), interactive: HA_ON, map: HA_ON, chart: HA_ON, ahead: HA_ON, summary: HA_ON,
                   weeks: [1, 2, 3, 4, 6].map((n) => [n]) }[key];
    const value = opts ? opts.find(([v]) => String(v) === b.dataset.value)[0] : b.dataset.value;
    if (key === "kind") {
      if (value === card.kind) return;
      if (card.name === haLabel(HA_KINDS, card.kind)) card.name = haLabel(HA_KINDS, value); // a name never typed follows the type
      card.kind = value;
      card.config = haDefaults(value, c);
      haSave(true);
      return;
    }
    if (key === "person") c.people = value ? [value] : [];
    else if (key === "background") {
      if (value === "custom") c.background = haColour(c) || (haTheme(c) === "dark" ? "#1c1c1c" : "#ffffff"); // starts from the theme's
      else if (value) c.background = value;
      else delete c.background;
    } else if (key === "zoom") c.zoom = value === "auto" ? null : value;
    else if (key === "tone" && k === "map") c.map = { ...c.map, [haToneKey(c)]: value }; // as Options › Colours
    else c[key] = value;
    if (key === "columns" || key === "theme") { haSave(true); return; } // the preview's width / the colours panel follow
    haSave();
    haDrawOptions();
  });
  // Background › Custom colour: the panel stays open, the preview and the badge follow
  const colour = bar.querySelector('input[name="ha-colour"]');
  if (colour) {
    const swatches = [...bar.querySelectorAll('[data-color="ha-colour"]')];
    const take = (v) => {
      c.background = colour.value = v;
      swatches.forEach((x) => x.classList.toggle("active", x.dataset.value.toLowerCase() === v.toLowerCase()));
      bar.querySelector(".ha-colour").style.background = v;
      haSave();
    };
    swatches.forEach((b) => b.onclick = () => take(b.dataset.value));
    colour.onchange = () => take(colour.value);
  }
  // several choices: the panel stays open, the badge's value follows
  bar.querySelectorAll("input[type=checkbox][name^='hax.']").forEach((inp) => inp.onchange = () => {
    const [, key, v] = inp.name.split(".");
    if (key === "groups" && !c.groups) c.groups = haRecordGroups(c);
    const list = (c[key] || []).filter((x) => x !== v);
    if (inp.checked) list.push(v); // values: in the order picked
    c[key] = list;
    const shown = bar.querySelector(`[data-badge-value="ha-${key}"]`);
    if (shown) shown.textContent = key === "people" ? peopleValue(list) : key === "groups" ? groupsValue(list) : list.length ? tt("{0} shown", list.length) : tt("none");
    haSave();
  });
  // Fixed place: where the preview's map is now (move it there first), with its zoom
  const here = bar.querySelector("[data-ha-here]");
  if (here) here.onclick = () => {
    const m = HA.dlg.querySelector("[data-ha-frame]")?.contentWindow?.eval("heat && heat.map ? [heat.map.getCenter().toArray(), heat.map.getZoom()] : null");
    if (!m) return;
    c.center = m[0].map((v) => Math.round(v * 1e5) / 1e5);
    c.zoom = Math.round(m[1] * 10) / 10;
    haSave();
    haDrawOptions();
  };
  const name = bar.querySelector(".ha-name");
  name.onchange = () => {
    const v = name.value.trim();
    if (!v || v === card.name) return;
    card.name = v;
    haSave(true);
  };
  name.onkeydown = (e) => { if (e.key === "Enter") name.blur(); };
  if (k === "map") haMapOptions(bar);
}

// Activity detailed › Parts, beside the preview: a tick shows a part, its handle moves it, the
// map and every chart have a height, a chart its values (the pills beside it) on or off. The preview (embedDetail) tells the parts and follows each change at once.
function haDrawParts() {
  const box = HA.dlg?.querySelector("[data-ha-parts]"), win = HA.dlg?.querySelector("[data-ha-frame]")?.contentWindow;
  const list = win?.DETAIL?.list();
  if (!box || !list || box.querySelector(".moving")) return;
  const c = HA.card.config, all = !!HA.allParts;
  const own = !!(c.parts || c.mapHeight || c.charts);
  const state = JSON.stringify([list, all, own]);
  if (box.dataset.state === state) return; // drawn like that already
  box.dataset.state = state;
  const listed = (p) => p.here || all || p.key === "map"; // the map always: its height is set here
  const size = (p) => {
    if (!p.on || !(p.height > 0) || !(p.here || p.key === "map")) return "";
    const [lo, hi] = p.key === "map" ? DETAIL_MAP_H : DETAIL_CHART_H;
    return `<div class="ha-part-size"><span>${tt("Height")}</span><input type="range" class="slim" data-size="${esc(p.key)}" min="${lo}" max="${hi}" step="10" value="${p.height}" aria-label="${tt("Height: {0}", esc(p.label))}" style="--p:${slimAt(p.height, lo, hi)}"><b class="num">${num(p.height)} px</b>
      ${p.values == null ? "" : optCheck(`hav.${p.key}`, p.values, tt("Values"), tt("The values beside and above the chart"))}</div>`;
  };
  const row = (p) => `<div class="ha-part" data-part="${esc(p.key)}" ${listed(p) ? "" : "hidden"}>
      <div class="ha-part-row${p.here ? "" : " away"}"><span class="ha-grip" tabindex="0" role="button" aria-label="${tt("Move {0}", esc(p.label))}" title="${tt("Drag, or use the arrow keys")}">${ICON.grip}</span>${optCheck(`hap.${p.key}`, p.on, esc(p.label))}</div>
      ${size(p)}
      ${p.sub ? `<div class="ha-part-sub">${p.sub.map(row).join("")}</div>` : ""}</div>`;
  const focused = document.activeElement?.closest?.(".ha-part")?.dataset.part;
  box.innerHTML = `<div class="ha-parts-head"><span class="ha-parts-label">${tt("Parts")}</span><span class="spacer"></span>
      <button type="button" class="badge" data-parts-all>${all ? tt("Only this activity's") : tt("Show all")}</button>
      <button type="button" class="badge" data-parts-reset ${own ? "" : "hidden"}>${tt("Reset")}</button></div>
    <div class="ha-part-list">${list.map(row).join("")}</div>
    ${list.some((p) => listed(p) && !p.here) ? hint(tt("Grey: this activity has no such part.")) : ""}`;
  if (focused) box.querySelector(`[data-part="${CSS.escape(focused)}"] .ha-grip`)?.focus({ preventScroll: true });
  const tell = () => { HA.rev++; win.DETAIL.set(c); };
  const changed = () => { tell(); haDrawParts(); };
  // what a chart of the card has of its own (config.charts: { altitude: { height, values: false } })
  const chartSet = (part, set) => {
    const key = part.slice(6);
    c.charts = { ...c.charts, [key]: { ...c.charts?.[key], ...set } };
  };
  const parts = () => (c.parts ??= {});
  box.querySelector("[data-parts-all]").onclick = () => { HA.allParts = !all; haDrawParts(); };
  box.querySelector("[data-parts-reset]").onclick = () => { delete c.parts; delete c.mapHeight; delete c.charts; changed(); };
  box.querySelectorAll("input[name^='hav.']").forEach((inp) => inp.onchange = () => { chartSet(inp.name.slice(4), { values: inp.checked }); changed(); });
  box.querySelectorAll("input[name^='hap.']").forEach((inp) => inp.onchange = () => {
    parts().show = { ...c.parts.show, [inp.name.slice(4)]: inp.checked };
    changed();
  });
  box.querySelectorAll("[data-size]").forEach((range) => {
    range.oninput = () => {
      const h = Number(range.value), part = range.dataset.size;
      if (part === "map") c.mapHeight = h; else chartSet(part, { height: h });
      range.style.setProperty("--p", slimAt(h, range.min, range.max));
      range.nextElementSibling.textContent = `${num(h)} px`;
      box.querySelector("[data-parts-reset]").hidden = false;
      tell();
    };
  });
  // the order as the rows stand now
  const keys = (el) => [...el.querySelectorAll(":scope > .ha-part")].map((x) => x.dataset.part);
  const moved = () => {
    parts().order = keys(box.querySelector(".ha-part-list"));
    const sub = box.querySelector(".ha-part-sub");
    if (sub?.dataset.moved) c.parts.tiles = keys(sub).map((k) => k.slice(5)); // without "tile:"
    changed();
  };
  const near = (part, way) => { // the next row shown, above or below
    let x = part[way];
    while (x?.hidden) x = x[way];
    return x;
  };
  box.querySelectorAll(".ha-grip").forEach((grip) => {
    const part = grip.closest(".ha-part");
    // the neighbour moves, not the row held: the row keeps the pointer and the focus
    const step = (way) => {
      const other = near(part, way === "up" ? "previousElementSibling" : "nextElementSibling");
      if (!other) return false;
      if (way === "up") part.after(other); else part.before(other);
      if (part.parentElement.matches(".ha-part-sub")) part.parentElement.dataset.moved = "1";
      return true;
    };
    grip.onkeydown = (e) => {
      const way = { ArrowUp: "up", ArrowDown: "down" }[e.key];
      if (!way) return;
      e.preventDefault();
      if (step(way)) moved();
    };
    grip.onpointerdown = (e) => {
      if (e.button) return;
      e.preventDefault();
      grip.focus({ preventScroll: true });
      grip.setPointerCapture(e.pointerId);
      part.classList.add("moving");
      let any = false;
      grip.onpointermove = (ev) => {
        const edge = box.getBoundingClientRect(); // a long list scrolls along
        if (ev.clientY < edge.top + 28) box.scrollTop -= 10; else if (ev.clientY > edge.bottom - 28) box.scrollTop += 10;
        for (let more = true; more;) {
          const up = near(part, "previousElementSibling")?.getBoundingClientRect(), down = near(part, "nextElementSibling")?.getBoundingClientRect();
          more = up && ev.clientY < up.top + up.height / 2 ? step("up") : down && ev.clientY > down.top + down.height / 2 ? step("down") : false;
          any ||= more;
        }
      };
      grip.onlostpointercapture = () => {
        grip.onpointermove = grip.onlostpointercapture = null;
        part.classList.remove("moving");
        if (any) moved(); else haDrawParts();
      };
    };
  });
}

// How far a slider is filled: up to the middle of its ring (16 px wide).
const slimAt = (v, lo, hi) => { const f = (v - lo) / (hi - lo); return `calc(8px + ${f} * (100% - 16px))`; };

// Map › Options as on the Map tab (base map, colours, heatmap, explorer tiles), for this card.
function haMapOptions(bar) {
  const c = HA.card.config, d = defaultMapSettings();
  const settings = { ...d, layer: c.layer || "heatmap", map: { ...d.map, ...c.map }, heatmap: { ...d.heatmap, ...c.heatmap }, tiles: { ...d.tiles, ...c.tiles } };
  heat = { settings, tracks: [], years: [], tileCache: new Map(), params: {}, isAll: (c.people || []).length !== 1, map: null, card: true,
           theme: haTheme(c), panelEl: bar.querySelector("[data-settings]"),
           save: (s) => {
             c.map = s.map; c.heatmap = s.heatmap; c.tiles = s.tiles; haSave();
             const tone = bar.querySelector('[data-badge-value="ha-tone"]'); // Colours on top follows
             if (tone) tone.textContent = haLabel(haTones(), c.map[haToneKey(c)] || MAP_TONE[haTheme(c)]);
           } };
  renderSettingsPanel();
  bar.querySelector("[data-badge=ha-options]")?.addEventListener("click", () => {
    if (!bar.querySelector('[data-panel="ha-options"]').hidden) { heat.openAcc = "map"; renderSettingsPanel(); }
  });
}

// A change in the creator: the preview shows it at once (saved with Create card / Save).
// `full`: the window is drawn again (a new name or type).
function haSave(full = false) {
  HA.rev++;
  if (full) { haDraw(); return; }
  const frame = HA.dlg?.querySelector("[data-ha-frame]");
  if (frame?.contentWindow) frame.contentWindow.location.hash = haFrameSrc().split("#")[1];
}

// ---- the card's page (#/embed/<id>) ------------------------------------------------------

async function renderEmbed(id, params) {
  document.body.classList.add("embed");
  document.body.classList.remove("fullmap", "embed-static", "embed-detail", "ed-flat", "embed-ready");
  if (!renderEmbed.bound) { // in a card nothing opens: the links stay text
    renderEmbed.bound = true;
    document.addEventListener("click", (e) => { if (e.target.closest?.("a[href]")) e.preventDefault(); }, true);
    new ResizeObserver(() => embedSize()).observe(view);
  }
  let card = null;
  // the creator's preview: the card as it is in the creator now
  if (id === "_creator") card = window.parent !== window && window.parent.HA?.card ? JSON.parse(JSON.stringify(window.parent.HA.card)) : null;
  else card = await api(`ha/cards/${encodeURIComponent(id || "")}`).catch(() => null);
  if (!card) {
    view.innerHTML = `<div class="embed-msg">${hint(tt("No Trailbook card \"{0}\". Make it in Trailbook › Home Assistant › Cards.", esc(id || "")))}</div>`;
    return;
  }
  const c = card.config || {};
  const page = document.documentElement;
  page.classList.toggle("bg-clear", haBackground(c) === "transparent");
  if (haColour(c)) page.style.setProperty("--surface", haColour(c)); else page.style.removeProperty("--surface");
  embedSize.look = { scheme: haTheme(c), background: card.kind === "map" ? null : haColour(c) || (haBackground(c) ? "transparent" : null) };
  page.dataset.theme = haTheme(c); // the card's own theme
  applyAccent();
  const ids = (c.people || []).filter((p) => person(p));
  embedSize.fill = card.kind === "map" ? c.height || 400 : 0;
  embedSize.phone = card.kind === "detail";
  CURRENT = ids.length === 1 ? ids[0] : "all";
  UI.data = await api("ui-settings?" + new URLSearchParams({ person: CURRENT })).catch(() => ({}));
  UI.person = CURRENT;
  if (card.kind === "map") await embedMap(c, ids);
  else if (card.kind === "activity") await embedActivity(c, ids);
  else if (card.kind === "detail") await embedDetail(c, ids, id === "_creator");
  else if (card.kind === "records") await embedRecords(c, ids);
  else await embedCalendar(c, ids);
  document.body.classList.add("embed-ready"); // the card's background from now on
  embedSize();
}

// The frame's height to the card around it: the map fills the card (at least its height),
// the others are as tall as they are.
function embedSize() {
  if (window.parent === window) return;
  const fill = embedSize.fill || 0;
  // `ready`: the card is drawn (the Lovelace card then loads the cards off the screen)
  // `phone` (the card zooms the frame): not while the loader shows, so cards loading side by
  // side look the same, whenever each learnt its kind
  const phone = !!embedSize.phone && !view.querySelector(":scope > .page-loader");
  window.parent.postMessage({ trailbook: "size", ...embedSize.look, fill: !!fill, phone, ready: document.body.classList.contains("embed-ready"),
    height: fill || Math.ceil(view.getBoundingClientRect().height) }, "*");
}

// The map card. Start view: all routes, the home area, the last activity or a fixed place,
// fitted or at a set zoom. With `menu` (default on) the card has buttons on the right
// (haMapMenu) that change only what it shows now; the card's settings stay.
async function embedMap(c, ids) {
  document.body.classList.add("fullmap");
  document.body.classList.toggle("embed-static", c.interactive === false);
  BASEMAPS ??= await api("basemaps");
  const d = defaultMapSettings();
  heat = { settings: { ...d, layer: "heatmap", kpis: false, map: { ...d.map, ...c.map }, heatmap: { ...d.heatmap, ...c.heatmap }, tiles: { ...d.tiles, ...c.tiles } },
           tracks: [], years: [], tileCache: new Map(), params: {}, isAll: ids.length !== 1, map: null, card: true, save: () => {} };
  haSetLayer(heat.settings, c.layer || "heatmap");
  const load = async (who) => {
    const q = { ...(who.length ? { person: who.join(",") } : {}), ...(c.period ? { last: c.period } : {}), ...(c.sport ? { types: `g:${c.sport}` } : {}) };
    const data = await api("heatmap/tracks?" + new URLSearchParams(q));
    heat.tracks = data.items.map((t) => ({ ...t, coords: lonLat(t.polyline) }));
    heat.tileCache = new Map();
    heat.glowPoints = null;
    heat.isAll = who.length !== 1;
  };
  await load(ids);
  const menu = c.menu !== false && c.interactive !== false;
  view.innerHTML = `<div id="map" class="embed-map"></div>${menu ? `<div class="embed-map-menu" data-map-menu></div>` : ""}`;
  const map = await createMap("map", heat.settings.map, { keepTone: true, interactive: c.interactive !== false, ...haMapStart(c, heat.tracks) });
  heat.map = map;
  drawHeatLayers();
  if (menu) haMapMenu(c.who ? { ids, load } : null);
}

// The start view of a map card (createMap options).
function haMapStart(c, tracks) {
  const zoom = Number.isFinite(c.zoom) ? c.zoom : null;
  if (c.view === "fixed" && Array.isArray(c.center)) return { center: c.center, zoom: zoom ?? 12 };
  let shown = tracks;
  if (c.view === "last") shown = tracks.slice(-1); // tracks come oldest first
  else if (c.view === "main") { // the routes that start in the half-degree square with the most starts
    const cell = (p) => `${Math.floor(p[0] * 2)},${Math.floor(p[1] * 2)}`;
    const n = new Map();
    for (const t of tracks) if (t.coords[0]) n.set(cell(t.coords[0]), (n.get(cell(t.coords[0])) || 0) + 1);
    const best = [...n.entries()].sort((x, y) => y[1] - x[1])[0]?.[0];
    if (best) shown = tracks.filter((t) => t.coords[0] && cell(t.coords[0]) === best);
  }
  const bounds = boundsOf(shown.map((t) => t.coords));
  if (!bounds) return {};
  if (zoom != null) return { center: [(bounds[0][0] + bounds[1][0]) / 2, (bounds[0][1] + bounds[1][1]) / 2], zoom };
  return { bounds, fitBoundsOptions: { padding: 24, maxZoom: 15 } };
}

// The buttons on a map card (right, in the middle, one under another): what the map shows
// (heatmap, explorer tiles, squares, cluster), the base map and its colours. They change only
// what the card shows now; opened again, it is back to the card's settings.
const HA_MAP_ICONS = {
  layer: svg(`<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>`),
  base: svg(`<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2z"/><path d="M9 4v14M15 6v14"/>`),
  tone: svg(`<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/>`),
  who: svg(`<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18.5 14.5c1.9.8 3 2.8 3 5.5"/>`),
};
// `people` (setting People button): { ids: the card's people, load(who) } — one person or all:
// the card's people when it has several, else everyone (a card of one person starts on them).
function haMapMenu(people) {
  const s = heat.settings;
  const many = people?.ids.length > 1;
  const pool = people ? (many ? people.ids : realPeople().map((p) => p.id)) : [];
  let who = people?.ids.length === 1 ? people.ids[0] : "all";
  haMapButtons(view.querySelector("[data-map-menu]"), () => ({
    ...(pool.length > 1 ? { who: [tt("People"), [["all", many ? tt("All of the card's") : tt("Everyone")], ...pool.map((id) => [id, personLabel(id)])], who] } : {}),
    layer: [tt("Map"), HA_LAYERS, haLayerOf(s)],
    ...haBaseButtons(s.map, mapTone(s.map)),
  }), async (k, v) => {
    if (k === "who") { who = v; await people.load(v !== "all" ? [v] : many ? people.ids : []); drawHeatLayers(); }
    else if (k === "layer") { haSetLayer(s, v); drawHeatLayers(); }
    else if (k === "base") { s.map.source = v; applyBase(true); }
    else { s.map.tone = v; applyBase(false); }
  });
}

// Base map and its colours: the buttons' lists (the base map from the map's settings `m`,
// `tone`: the colours shown).
const haBaseButtons = (m, tone) => ({
  base: [tt("Base map"), haBases(), m.source === "none" ? "none" : baseSource(m.source)?.key],
  tone: [tt("Colours"), haTones(), tone],
});

// A stack of icon buttons on a map (right, in the middle); each opens its list to the left.
// `panels()`: {key: [title, options, value]}; `pick(key, value)` applies a choice.
function haMapButtons(box, panels, pick) {
  if (!box) return;
  let open = null;
  const draw = () => {
    const p = panels();
    box.innerHTML = Object.entries(p).map(([k, [title]]) => `<div class="map-menu-item">
        <button type="button" class="map-menu-btn ${open === k ? "on" : ""}" data-menu="${k}" title="${title}" aria-label="${title}" aria-expanded="${open === k}">${HA_MAP_ICONS[k]}</button>
      </div>`).join("") + (open ? `<div class="map-menu-panel">${section(p[open][0], pickList(`m-${open}`, p[open][1], p[open][2]))}</div>` : "");
    box.querySelectorAll("[data-menu]").forEach((b) => b.onclick = (e) => {
      e.stopPropagation();
      open = open === b.dataset.menu ? null : b.dataset.menu;
      draw();
    });
    box.querySelectorAll("[data-pick]").forEach((b) => b.onclick = (e) => {
      e.stopPropagation();
      pick(b.dataset.pick.slice(2), b.dataset.value);
      open = null;
      draw();
    });
  };
  box.onclick = (e) => e.stopPropagation();
  document.addEventListener("click", () => { if (open) { open = null; draw(); } });
  draw();
}

// A route map's colours: the card's, else the route maps' of the theme.
const haRouteTone = (ms) => (validTone(ms.tone) ? ms.tone : routeTone());
// A route map's base map or colours changed: the base layers swapped, the route kept.
function haSwapBase(map, ms) {
  swapBase(map, baseStyle({ ...ms, tone: haRouteTone(ms) }));
}

// The buttons on an activity card's route map (for now only; the card's settings stay).
function haRouteButtons(holder, map, ms) {
  holder.insertAdjacentHTML("beforeend", `<div class="embed-map-menu" data-route-menu></div>`);
  haMapButtons(holder.querySelector("[data-route-menu]"), () => haBaseButtons(ms, haRouteTone(ms)), (k, v) => {
    if (k === "base") ms.source = v; else ms.tone = v;
    haSwapBase(map, ms);
  });
}

async function embedActivity(c, ids) {
  const q = { limit: 1, offset: c.which || 0, track: "1", chart: "chart", ...(ids.length ? { person: ids[0] } : {}), ...(c.sport ? { types: `g:${c.sport}` } : {}) };
  const first = (await api("activities?" + new URLSearchParams(q))).items[0];
  if (!first) { view.innerHTML = `<div class="embed-msg">${hint(tt("No activity yet."))}</div>`; return; }
  const a = { ...first, ...(await api(`activities/${first.id}`)) };
  const kind = workoutOf(a) ? workoutLabel(workoutOf(a)) : "";
  const values = (c.values || []).map((k) => HA_VALUES.find(([key]) => key === k)).filter(Boolean)
    .map(([, label, f]) => [label, f(a)]).filter(([, v]) => v != null);
  view.innerHTML = `<div class="embed-act">
      <div class="tile-head">
        <span class="tile-icon">${typeIcon(a.activity_type)}</span>
        <span class="tile-title"><b>${esc(a.name || typeLabel(a.activity_type))}</b>
        <span class="hint">${a.name ? `${esc(typeLabel(a.activity_type))} · ` : ""}${localTime(a)}${kind ? ` · ${esc(kind)}` : ""}${ids.length ? "" : ` · ${esc(personLabel(a.person_id))}`}</span></span>
      </div>
      ${c.map !== false && a.polyline ? `<div class="embed-act-map"><div id="act-map" class="map"></div></div>` : ""}
      ${c.chart && a.tile_chart ? `<div class="embed-act-chart">${tileChart(a.tile_chart)}</div>` : ""}
      ${values.length ? statStrip(values.map(([l, v]) => [l, esc(v), ""])) : ""}
    </div>`;
  if (c.map !== false && a.polyline) await haRouteMap("act-map", a.polyline, c);
}

// The route of an Activity card: a map that does not move (the card's base map and shading,
// the route colours of the theme), the line and its ends as on the activity page.
async function haRouteMap(el, polyline, c) {
  BASEMAPS ??= await api("basemaps");
  const coords = lonLat(polyline);
  const ms = { ...loadMapSettings().map, ...(c.base ? { source: c.base } : {}), ...(c.relief ? { relief: c.relief } : {}), ...(c.tone ? { tone: c.tone } : {}) };
  const map = await createMap(el, ms, { bounds: boundsOf([coords]), fitBoundsOptions: { padding: 22, maxZoom: 15 }, interactive: false });
  const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
  map.addSource("route", { type: "geojson", data: { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: coords } } });
  map.addLayer({ id: "route-halo", type: "line", source: "route", layout: { "line-join": "round", "line-cap": "round" },
                 paint: { "line-color": mapHalo(), "line-width": 6.5, "line-opacity": 0.8 } });
  map.addLayer({ id: "route", type: "line", source: "route", layout: { "line-join": "round", "line-cap": "round" },
                 paint: { "line-color": accent, "line-width": 3.5 } });
  map.addSource("ends", { type: "geojson", data: { type: "FeatureCollection", features: [
    { type: "Feature", properties: { c: "#3ecf8e" }, geometry: { type: "Point", coordinates: coords[0] } },
    { type: "Feature", properties: { c: "#ff6b6b" }, geometry: { type: "Point", coordinates: coords[coords.length - 1] } }] } });
  map.addLayer({ id: "ends", type: "circle", source: "ends", paint: { "circle-radius": 5, "circle-color": ["get", "c"], "circle-stroke-width": 2, "circle-stroke-color": mapHalo() } });
  haRouteButtons(document.getElementById(el).parentElement, map, ms);
}

// Activity detailed: the activity's page as a phone shows it (the card is drawn phone-wide),
// with the route map (5:4) on top; nothing to edit or open.
// The parts of Activity detailed (the card's `parts`: { order, tiles, show }): [key, label, where
// it is on the activity page]. This order is only for parts the previewed activity does not have.
const DETAIL_MAP_H = [120, 800]; // px, at the card's 420 px width
const DETAIL_CHART_H = [80, 480];
const DETAIL_PARTS = [["map", tt("Map"), ".route-wrap"], ["title", tt("Name and date"), ".ed-head"], ["tiles", tt("Small cards"), "[data-tiles]"],
  ["gear", tt("Gear"), ".act-devices"], ["surface", tt("Surface"), ".act-surface"], ["hr_zones", tt("Heart rate in zones"), ".act-hr"],
  ["power_zones", tt("Power in zones"), ".act-pzones"], ["room", tt("Indoor conditions"), ".act-room"], ["curve", tt("Power or heart rate curve"), ".act-power"],
  ["efforts", tt("Best efforts"), ".act-efforts"], ["description", tt("Description"), ".act-description"], ["summary", tt("Summary"), "[data-brief]"],
  ...CHART_DEFS.filter(([k]) => k !== "stamina_potential").map(([k, l]) => [`chart:${k}`, tt("Chart: {0}", l === "Body Battery" ? l : ttLow(l, true)), `.chart-block[data-key="${k}"]`]),
  ["segments", tt("Segments"), ".act-seg"], ["laps", tt("Laps"), ".act-laps"]];
// The small cards by their titles on the activity page (stat() in preview.js), row by row.
const DETAIL_TILES = [["distance", tt("Distance")], ["type", tt("Training type")], ["time", tt("Time")], ["effect", tt("Effect")], ["calories", tt("Calories")],
  ["effort", tt("Effort")], ["durability", tt("Durability")], ["hrr", tt("Heart rate recovery")], ["pace", tt("Average pace")], ["avg_hr", tt("Average heart rate")],
  ["max_hr", tt("Maximum heart rate")], ["avg_power", tt("Average power")], ["weighted_power", tt("Weighted power")], ["cadence", tt("Average cadence")],
  ["ascent", tt("Total ascent")], ["descent", tt("Total descent")]];
var DETAIL = null; // the card's page: { list, set }, for the creator's Parts
var EMBED_PARTS = null; // what the activity page asks: { chart(key), map }

// `order` with every key of `all` in it: a missing one goes after the one before it in `all`.
function fullOrder(order, all) {
  const out = [...order];
  all.forEach((k, i) => { if (!out.includes(k)) out.splice(i ? out.indexOf(all[i - 1]) + 1 : 0, 0, k); });
  return out;
}

// Shows, hides and orders the parts of the page drawn. Without a choice of the card's own the
// page stays as it is; else its parts stand one under another (CSS order), out of their columns.
function detailParts(c, charts, refit) {
  let parts = c.parts, height = c.mapHeight, own = c.charts || {};
  const mapHeight = () => height || Math.round(view.querySelector("#route-map")?.offsetHeight || 336);
  const on = (key) => parts?.show?.[key] ?? (key.startsWith("chart:") ? charts?.shown(key.slice(6)) ?? false : true);
  const boxes = (sel) => [...view.querySelectorAll(sel)].filter((x) => !x.hidden);
  const tiles = () => new Map([...view.querySelectorAll("[data-tiles] .stat-card")].map((x) => [DETAIL_TILES.find(([, l]) => l === x.dataset.stat)?.[0], x]));
  // as the page has them, before any order: from top to bottom
  const pageOrder = () => {
    const found = DETAIL_PARTS.filter(([k]) => !k.startsWith("chart:")).map(([k, , sel]) => [k, view.querySelector(sel)]).filter(([, x]) => x);
    found.sort(([, x], [, y]) => (x.compareDocumentPosition(y) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    const out = found.map(([k]) => k), own = (charts?.keys() || []).map((k) => `chart:${k}`);
    const at = found.findIndex(([, x]) => charts?.root && charts.root.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_FOLLOWING);
    out.splice(at < 0 ? out.length : at, 0, ...own);
    return out;
  };
  const order = () => fullOrder(parts?.order || pageOrder(), DETAIL_PARTS.map(([k]) => k));
  const tileOrder = () => fullOrder((parts?.tiles || []).filter((k) => DETAIL_TILES.some(([x]) => x === k)), DETAIL_TILES.map(([k]) => k));
  // each chart's height and values; charts drawn again get them back
  const applyCharts = () => charts?.keys().forEach((k) => {
    charts.height(k, own[k]?.height);
    charts.root.querySelector(`.chart-block[data-key="${k}"]`)?.classList.toggle("ed-plain", own[k]?.values === false);
  });
  const apply = () => {
    applyCharts();
    const own = !!(parts?.order || parts?.tiles || Object.keys(parts?.show || {}).length);
    document.body.classList.toggle("ed-flat", own);
    const map = view.querySelector("#route-map");
    if (map) { map.style.height = height ? `${height}px` : ""; map.style.aspectRatio = height ? "auto" : ""; }
    const box = view.querySelector("[data-tiles]"), cards = tiles();
    const shown = tileOrder().filter((k) => cards.has(k) && on(`tile:${k}`));
    cards.forEach((x, k) => x.classList.toggle("ed-off", own && !shown.includes(k)));
    if (box && own) box.classList.toggle("two", shown.length > 1);
    // the small cards in rows: as the page has them the n-th card of each column side by side,
    // starting level; with a choice of the card's own one after another
    if (own) shown.forEach((k, i) => { cards.get(k).style.gridColumn = String(shown.length > 1 ? i % 2 + 1 : 1); cards.get(k).style.gridRow = String(Math.floor(i / 2) + 1); });
    else {
      box?.classList.toggle("two", box.querySelectorAll(":scope > .stat-col").length > 1);
      view.querySelectorAll(".act-col-stats.two > .stat-col").forEach((col, ci) => [...col.children].forEach((x, ri) => {
        x.style.gridColumn = String(ci + 1);
        x.style.gridRow = String(ri + 1);
      }));
    }
    let first = null;
    const sel = new Map(DETAIL_PARTS.map(([k, , s]) => [k, s]));
    order().forEach((k, i) => boxes(sel.get(k) || "x-none").forEach((x) => {
      const off = own && (!on(k) || (k === "tiles" && !shown.length));
      x.classList.toggle("ed-off", off);
      x.style.order = own ? String(i + 1) : "";
      if (!off) first ??= k;
    }));
    const seq = order().filter((k) => on(k) && boxes(sel.get(k) || "x-none").length);
    view.querySelector(".route-wrap")?.classList.toggle("ed-to-title", own && seq[seq.indexOf("map") + 1] === "title");
    view.classList.toggle("ed-card-first", own && first !== "map" && first !== "title");
  };
  apply();
  // cards drawn again later (gear, best efforts, charts) take their places
  const again = new MutationObserver(apply);
  [view.querySelector("[data-top]"), view.querySelector("[data-brief]"), charts?.root].forEach((x) => x && again.observe(x, { childList: true }));
  DETAIL = {
    list: () => {
      const here = new Set(charts?.keys().map((k) => `chart:${k}`)), cards = tiles();
      const names = new Map(DETAIL_PARTS.map(([k, l, s]) => [k, [l, s]]));
      return order().filter((k) => names.has(k)).map((k) => ({ key: k, label: names.get(k)[0], on: on(k), here: k.startsWith("chart:") ? here.has(k) : boxes(names.get(k)[1]).length > 0,
        ...(k === "map" ? { height: mapHeight() } : {}),
        ...(k.startsWith("chart:") && here.has(k) ? { height: charts.height(k.slice(6), own[k.slice(6)]?.height), values: own[k.slice(6)]?.values !== false } : {}),
        ...(k === "tiles" ? { sub: tileOrder().map((t) => ({ key: `tile:${t}`, label: DETAIL_TILES.find(([x]) => x === t)[1], on: on(`tile:${t}`), here: cards.has(t) })) } : {}) }));
    },
    set: (card) => {
      const p = card.parts;
      const chartsWere = JSON.stringify(charts?.keys().map((k) => on(`chart:${k}`))), size = [on("map"), height].join();
      parts = p ? JSON.parse(JSON.stringify(p)) : undefined;
      height = card.mapHeight;
      own = JSON.parse(JSON.stringify(card.charts || {}));
      EMBED_PARTS.show = parts?.show;
      if (JSON.stringify(charts?.keys().map((k) => on(`chart:${k}`))) !== chartsWere) charts?.draw();
      apply();
      if ([on("map"), height].join() !== size) refit?.();
    },
  };
}

var EMBED_ROUTE_MAP = null; // a card's base map and shading for the route map (showRouteMap)
const HA_RELIEF = [["on", tt("Hills shaded")], ["off", tt("Off")]];
// Colours of the base map (Faded light, Soft dark, …): a card's default; the map card keeps one
// per theme as the Map tab does.
const haTones = () => BASE_TONES.map(([k, l]) => [k, l]);
const haToneKey = (c) => (haTheme(c) === "dark" ? "toneDark" : "toneLight");
// Activity detailed › Route colour: the activity page's Data choice (single colour without that data)
const HA_ROUTE_COLOURS = [["plain", tt("Single colour")], ["speed", tt("Speed")], ["hr", tt("Heart rate")], ["power", tt("Power")],
  ["cadence", tt("Cadence")], ["altitude", tt("Altitude")], ["surface", tt("Surface")], ["intervals", tt("Intervals")]];
const haBases = () => [...(BASEMAPS || []).map((b) => [b.key, b.label.split(" (")[0]]), ["none", tt("None")]];

async function embedDetail(c, ids, preview) {
  DETAIL = null;
  document.body.classList.add("embed-detail");
  BASEMAPS ??= await api("basemaps");
  EMBED_ROUTE_MAP = { ...(c.base ? { source: c.base } : {}), ...(c.relief ? { relief: c.relief } : {}), ...(c.tone ? { tone: c.tone } : {}), mode: c.route || "plain" };
  // a part switched off is not loaded (the creator has the map at hand)
  EMBED_PARTS = { show: c.parts?.show, chart: (key) => EMBED_PARTS.show?.[`chart:${key}`], map: preview || c.parts?.show?.map !== false };
  const q = { limit: 1, offset: c.which || 0, ...(ids.length ? { person: ids[0] } : {}), ...(c.sport ? { types: `g:${c.sport}` } : {}) };
  const first = (await api("activities?" + new URLSearchParams(q))).items[0];
  if (!first) { view.innerHTML = `<div class="embed-msg">${hint(tt("No activity yet."))}</div>`; return; }
  await renderActivity(first.id);
  // the map on top without its card, then the name and the date, then the tiles
  const head = `<div class="ed-head"><h2>${typeIcon(first.activity_type, 20)}<span>${esc(first.name || typeLabel(first.activity_type))}</span></h2>
    <div class="ed-date">${localTime(first)}${first.name ? ` · ${esc(typeLabel(first.activity_type))}` : ""}${ids.length ? "" : ` · ${esc(personLabel(first.person_id))}`}</div></div>`;
  const route = view.querySelector(".route-card"), wrap = route?.querySelector(".route-wrap");
  if (!wrap) { view.insertAdjacentHTML("afterbegin", head); detailParts(c, SHOWN_CHARTS); return; }
  view.prepend(wrap);
  route.remove();
  wrap.insertAdjacentHTML("afterend", head);
  // the map is now wider: the route fitted again once the map has it
  const track = SHOWN_TRACK;
  let tries = 40;
  const refit = () => {
    if (!wrap.offsetHeight) return; // switched off
    if (!track?.polyline || !tries--) return;
    if (!activeMap?.getSource("route")) { setTimeout(refit, 150); return; }
    if (!wrap.querySelector("[data-route-menu]")) haRouteButtons(wrap, activeMap, { ...loadMapSettings().map, ...EMBED_ROUTE_MAP });
    activeMap.resize();
    activeMap.fitBounds(boundsOf([lonLat(track.polyline)]), { padding: 28, maxZoom: 15, duration: 0 });
  };
  detailParts(c, SHOWN_CHARTS, () => { tries = 40; refit(); });
  refit();
}

async function embedRecords(c, ids) {
  const pid = ids[0] || realPeople()[0]?.id;
  const data = await api("stats/records?" + new URLSearchParams({ person: pid, ...(c.period ? { last: c.period } : {}) }));
  const label = haLabel(HA_PERIODS(), c.period || "");
  const parts = recordTiles(data, label).parts;
  const tables = haRecordGroups(c).map((g) => parts[g]).filter(Boolean);
  view.innerHTML = tables.length ? `<div class="embed-rec" style="--rec-n:${Math.min(3, Math.max(1, c.columns || 1))}">${tables.join("")}</div>`
    : `<div class="embed-msg">${hint(tt("No records yet."))}</div>`;
}

async function embedCalendar(c, ids) {
  const who = ids.length ? "?" + new URLSearchParams({ person: ids[0] }) : "";
  TIME_RANGE = await api("time-range" + who).catch(timeRangeFallback);
  await renderCalendar({}, { weeks: c.weeks || 2, ahead: !!c.ahead, summary: c.summary !== false });
}
