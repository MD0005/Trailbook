"use strict";
// Gear › Equipment (docs/SPEC.md §12d, docs/CHARTS.md › Gear, Manual › Gear): shoes, bikes and
// other equipment, each a Home Assistant distance sensor or a gear of the Garmin Connect sign-in
// that the person adds in Options (a gear that both bring is one: Garmin's numbers win). The same
// look as Electronics: a row of square cards, the most distance first, each ring filled
// against it; In use, from the first day Home Assistant has statistics of; a table. A click on
// a card or a name opens the activities paired with it.

const EQ_SETTING = "equipment"; // ui setting of the person: [{entity, label}]
const EQ_VIEW = "equipment-view"; // ui setting of the person: {retired: "show" | "hide"}
// ui setting of the person: {key: true | false}, only where it differs from Garmin Connect
const EQ_RETIRED = "equipment-retired";
// the integration whose gear sensors this tab is made for
const EQ_INTEGRATION = "https://github.com/cyberjunky/home-assistant-garmin_connect";
const eqList = () => (Array.isArray(UI.data[EQ_SETTING]) ? UI.data[EQ_SETTING] : []);
const eqView = () => ({ retired: "show", ...(UI.data[EQ_VIEW] || {}) });
const eqRetired = (d) => (UI.data[EQ_RETIRED] || {})[d.key] ?? !!d.retired;
const eqKm = (v) => (v == null ? "–" : `${num(v, v < 100 ? 1 : 0)} km`);
const EQ_KIND_LABEL = { shoe: tt("Shoes"), bike: tt("Bike"), ebike: tt("E-bike"), trainer: tt("Trainer"), equipment: tt("Equipment") };
// Options › Type: "" = found out from the equipment's activities
const EQ_TYPES = [["", tt("Auto")], ...Object.entries(EQ_KIND_LABEL)];

const eqGarminOnly = (d) => d.entity.startsWith("gear:");
// where the numbers come from, as small icons: Home Assistant and/or Garmin Connect
const eqSources = (d) => `<span class="eq-sources">${(d.sources || []).map((s) => (s === "ha"
  ? `<span data-tip="${tt("Home Assistant sensor")}">${ICON.ha}</span>` : `<span data-tip="${tt("Garmin Connect sign-in")}">${metricIcon("watch", 12)}</span>`)).join("")}</span>`;
const eqTip = (d) => [d.label, eqGarminOnly(d) ? null : d.entity,
  d.missing ? (eqGarminOnly(d) ? tt("Garmin Connect does not have this gear now") : tt("Home Assistant does not have this sensor now")) : `${tt("{0} now", eqKm(d.km))}${d.limit_km ? ` ${tt("of {0} km", num(d.limit_km))}` : ""}`,
  d.activities == null ? null : tt("{0} in Garmin Connect", gearCount(d.activities)),
  d.retired_on ? tt("Retired in Garmin Connect {0}", gearDate(d.retired_on)) : null,
  d.first ? tt("Used {0} – {1}", gearDate(d.first.day), gearDate(d.last.day)) : tt("No use in the history yet"),
  d.data_from ? tt("{0} paired · history since {1}", gearCount(d.paired), gearDate(d.data_from)) : null].filter(Boolean).join("\n");

// The list is saved at once (the page then asks the server again with it).
async function eqSave(list) {
  UI.data[EQ_SETTING] = list;
  await api(`ui-settings/${EQ_SETTING}?${new URLSearchParams({ person: UI.person })}`, { method: "PUT", body: JSON.stringify(list) });
  route();
}

// Options: retired shown or hidden; the equipment with its name, type and Remove; the sensors
// that can be added. `items`: the equipment as worked out (Auto names the type found).
function eqOptions(sensors, items) {
  const chosen = eqList();
  const free = sensors.filter((s) => !chosen.some((x) => x.entity === s.entity));
  const freeHa = free.filter((s) => s.source !== "garmin"), freeGarmin = free.filter((s) => s.source === "garmin");
  const found = (x) => EQ_KIND_LABEL[items.find((d) => d.entity === x.entity)?.kind];
  const type = (x) => EQ_KIND_LABEL[x.kind] || (found(x) ? tt("Auto ({0})", found(x)) : tt("Auto"));
  const names = chosen.map((x) => `<div class="eq-line" data-entity="${esc(x.entity)}">
      <div class="opt-line"><input type="text" maxlength="60" value="${esc(x.label)}" aria-label="${tt("Name")}" data-tip="${esc(x.entity.startsWith("gear:") ? "Garmin Connect" : x.entity)}">
        <button type="button" class="badge" data-eq-remove>${tt("Remove")}</button></div>
      <button type="button" class="badge" data-eq-type aria-expanded="false"><span class="badge-label">${tt("Type")}</span><span class="badge-value">${type(x)}</span>${ICON.chevron}</button>
      <div data-eq-types hidden>${pickList(`eq-type:${x.entity}`, EQ_TYPES, x.kind || "")}</div></div>`).join("");
  return `${row(`${tt("Retired equipment")}<small class="opt-hint">${tt("In the chart and table")}</small>`, pickList("eq-retired", [["show", tt("Shown")], ["hide", tt("Hidden")]], eqView().retired))}
    ${chosen.length ? row(`${tt("Equipment")}<small class="opt-hint">${tt("Names and types")}</small>`, names) : ""}
    ${APP.ha ? row(`${tt("Add")}<small class="opt-hint">${tt("Gear sensors of <a href=\"{0}\" target=\"_blank\" rel=\"noopener\">Garmin Connect by cyberjunky</a>", EQ_INTEGRATION)}</small>`, `<div data-eq-add>${freeHa.length
      ? gearChecks(freeHa.map((s) => [s.entity, s.name, eqKm(s.km)]), tt("Add")) : hint(tt("No other gear sensors."))}</div>`) : ""}
    ${APP.gear ? row(`${tt("Add")}<small class="opt-hint">${tt("Gear of the Garmin Connect sign-in (read only)")}</small>`, `<div data-eq-add>${freeGarmin.length
      ? gearChecks(freeGarmin.map((s) => [s.entity, s.name, eqKm(s.km)]), tt("Add")) : hint(tt("No other gear."))}</div>`) : ""}`;
}

function eqBindOptions(panel, sensors, redraw) {
  panel.querySelectorAll('[data-pick="eq-retired"]').forEach((b) => b.onclick = () => {
    panel.querySelectorAll('[data-pick="eq-retired"]').forEach((o) => { o.classList.toggle("on", o === b); o.setAttribute("aria-checked", o === b); });
    saveUi(EQ_VIEW, { retired: b.dataset.value });
    redraw();
  });
  panel.querySelectorAll("[data-eq-add]").forEach((box) => gearBindChecks(box, 1, (entities) => eqSave([...eqList(),
    ...sensors.filter((s) => entities.includes(s.entity)).map((s) => ({ entity: s.entity, label: String(s.name).slice(0, 60) }))])));
  panel.querySelectorAll(".eq-line").forEach((line) => {
    const entity = line.dataset.entity, input = line.querySelector("input");
    const change = (what) => eqSave(eqList().map((x) => (x.entity === entity ? { ...x, ...what } : x)));
    input.onchange = () => {
      const label = input.value.trim();
      if (label) change({ label });
    };
    const badge = line.querySelector("[data-eq-type]"), types = line.querySelector("[data-eq-types]");
    badge.onclick = () => {
      types.hidden = !types.hidden;
      badge.classList.toggle("open", !types.hidden);
      badge.setAttribute("aria-expanded", !types.hidden);
    };
    types.querySelectorAll("[data-pick]").forEach((b) => b.onclick = () => change({ kind: b.dataset.value || undefined }));
    line.querySelector("[data-eq-remove]").onclick = () => eqSave(eqList().filter((x) => x.entity !== entity));
  });
}

async function renderEquipment(sw, params = {}) {
  const time = Object.fromEntries(Object.entries(filterQuery(params)).filter(([k]) => TIME_KEYS.includes(k)));
  const window = Object.keys(time).length ? statWindow(params) : null;
  view.innerHTML = `${pageHead(tt("Gear"), timeBadge(params) + badgeHtml("eq-options", tt("Options"), "", { panel: `<div class="opt-panel gear-panel">${loaderHtml()}</div>` }), sw)}<div class="page-loader">${loaderHtml()}</div>`;
  const head = view.querySelector(".page-head");
  bindBadges(head);
  bindGearTabs(head);
  bindFilterBadges(head, "#/gear/equipment", params, { allTime: "all" });
  const [data, found] = await Promise.all([api("equipment?" + new URLSearchParams({ person: CURRENT, ...(window ? { from: window[0], to: window[1] } : {}) })), api("equipment/sensors?" + new URLSearchParams({ person: CURRENT }))]);
  const loader = view.querySelector(".page-loader");
  if (!loader || !head.isConnected) return; // another page meanwhile
  loader.remove();
  const panel = head.querySelector(".gear-panel");
  let redraw = () => {};
  panel.innerHTML = eqOptions(found.sensors, data.items);
  eqBindOptions(panel, found.sensors, () => redraw());
  const items = data.items;
  if (!items.length) {
    if (window) {
      view.insertAdjacentHTML("beforeend", `<div class="card">${hint(tt("No equipment used in this period."))}</div>`);
      return;
    }
    view.insertAdjacentHTML("beforeend", `<div class="card">${hint(APP.ha ? tt("Add a shoe or bike sensor from Home Assistant, or a gear of the Garmin Connect sign-in, in Options.") : tt("Add a gear of the Garmin Connect sign-in in Options."))}</div>`);
    return;
  }
  const colors = [...SERIES_COLORS, ...GEAR_MORE_COLORS];
  items.forEach((d) => {
    d.color = colors[d.order % colors.length];
    d.href = "#/activities?" + new URLSearchParams({ equipment: d.key });
    d.image = null;
  });
  const days = window || (data.first_day ? [data.first_day, todayDay()] : null);
  view.insertAdjacentHTML("beforeend", `<div class="gear-rings"></div>
    ${days ? `<div class="card gear-span-card"><h3 class="chart-title" data-tip="${tt("The days the sensor grew; a break of 30 days or more is left empty")}">${metricIcon("date", 18)}<span>${tt("In use")}</span></h3>${gearSpans(eqRows(items), days, eqBar)}</div>` : ""}
    <div class="card gear-table-card"><h3 class="chart-title" data-tip="${tt("The most distance first")}">${metricIcon("distance_total", 18)}<span>${tt("Equipment")}</span></h3>${eqTable(items)}
      ${data.history || !data.addon ? "" : hint(tt("Home Assistant did not give the history: no use and no activities."))}</div>`);
  if (days) bindGearSpans(view.querySelector(".gear-span"), days);
  const table = view.querySelector(".gear-table-card table");
  const trs = [...table.tBodies[0].rows];
  trs.forEach((tr, i) => { tr.dataset.key = items[i].key; });
  const rowsOf = (sel) => [...view.querySelectorAll(sel)];
  const labels = rowsOf(".gear-ylab"), tracks = rowsOf(".gear-row");
  const linked = view.querySelector(".gear-span");
  if (linked) gearLink(linked);
  gearLink(table.tBodies[0]);
  gnBind(table);
  table.querySelectorAll("[data-retire]").forEach((b) => b.onclick = () => {
    const d = items.find((x) => x.key === b.dataset.retire), own = { ...UI.data[EQ_RETIRED] }, on = !eqRetired(d);
    if (on === !!d.retired) delete own[d.key]; else own[d.key] = on;
    saveUi(EQ_RETIRED, own);
    redraw();
  });
  redraw = () => {
    if (!table.isConnected) return;
    const retired = new Set(items.filter(eqRetired).map((d) => d.key));
    view.querySelectorAll(".gear-span-card, .gear-table-card").forEach((c) => c.classList.toggle("gear-hide-retired", eqView().retired === "hide"));
    gearOrder([trs, labels, tracks], retired);
    gearMarkRetired(table, retired);
    const cards = items.filter((d) => !eqRetired(d) && d.km != null);
    gearCards(cards, {
      max: cards[0]?.km, amount: (d) => d.km, tip: eqTip,
      body: (d) => `<b class="gear-value">${eqKm(d.km)}</b><span class="gear-name">${esc(d.label)}</span>${d.activities == null ? "" : `<span class="gear-sub">${gearCount(d.activities)}</span>`}`,
    });
  };
  redraw();
  spreadColumns(table);
}

// The chart's rows: one per equipment, the first used on top.
const eqRows = (items) => items.map((d) => ({ start: d.first?.day || d.data_from || "9999", order: d.order, members: [d] }));
const eqBar = {
  label: (d) => eqTip(d),
  bar: (d, when) => tt("In use {0}\n\n{1}", when, eqTip(d)),
};

function eqTable(items) {
  const day = (m) => (!m ? "–" : m.activity_id ? `<a class="plain-link" href="#/activity/${m.activity_id}">${m.day}</a>` : m.day);
  const name = (d) => `${devicePic(d)}<span><b><i class="gear-dot" style="background:${d.color}"></i>${esc(d.label)}</b><span>${esc(EQ_KIND_LABEL[d.kind])} ${eqSources(d)}</span></span>`;
  const columns = [
    { key: "equipment", label: tt("Equipment"), render: (d) => `<a class="plain-link gear-dev" href="${esc(d.href)}" data-tip="${tt("Show its activities")}">${name(d)}</a>` },
    { key: "distance", label: tt("Distance"), icon: "distance_total", num: true, render: (d) => eqKm(d.km) },
    { key: "limit", label: tt("Limit"), num: true, render: (d) => (d.limit_km && d.km != null ? `<span data-tip="${esc(tt("{0} of {1} km", eqKm(d.km), num(d.limit_km)))}">${num(Math.round((d.km / d.limit_km) * 100))} %</span>` : "–") },
    { key: "count", label: tt("Activities"), icon: "type", num: true, render: (d) => (d.activities == null ? "–" : num(d.activities)) },
    { key: "paired", label: tt("Paired"), num: true, render: (d) => `<span data-tip="${tt("Activities of this gear that Trailbook has (for a sensor: those paired with a growth of it)")}">${num(d.paired)}</span>` },
    { key: "time", label: tt("Time"), icon: "timer_time", num: true, render: (d) => (d.time_s == null ? "–" : durMin(d.time_s)) },
    { key: "types", label: tt("Activity types"), render: (d) => `<span class="gear-types">${d.types.map((t) => `<span data-tip="${esc(`${typeLabel(t.type)}: ${gearCount(t.activities)}`)}">${typeIcon(t.type)}</span>`).join("")}</span>` },
    { key: "first", label: tt("First used"), icon: "date", render: (d) => day(d.first) },
    { key: "last", label: tt("Last used"), icon: "date", render: (d) => day(d.last) },
    { key: "notes", label: "", cls: "actions", render: (d) => gnBadge("equipment", d, d.key, d.label) },
    { key: "retired", label: "", cls: "actions", render: (d) => gearRetireBadge(d.key, tt("Retired equipment")) },
  ];
  return tableHtml(columns, items, {}, items.length);
}
