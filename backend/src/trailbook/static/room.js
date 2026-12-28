// Indoor conditions from Home Assistant sensors (SPEC §12f, docs/MANUAL.md › Indoor
// conditions): the card in Settings › General and the badge of an indoor activity.

// ---- settings ----------------------------------------------------------------------------

// Only in the Home Assistant app: elsewhere there are no sensors to pick.
function roomCardHtml(room) {
  return room?.addon ? `<div class="card gen-card" data-room-card><h3>${tt("Temperature and air sensors")}</h3>
    <div class="hint">${tt("Sensors where you train indoors. Pick the ones you have.")}</div></div>` : "";
}

function bindRoom(card, room) {
  const draft = { sensors: { ...room.sensors }, types: [...room.types] };
  const saved = JSON.stringify(draft);
  const name = (id) => room.found.find((s) => s.entity === id)?.name || id;
  const label = (id) => (id ? esc(name(id)) : tt("None"));
  const indoor = TYPES.types.filter((t) => t.indoor);
  const typesLabel = () => (!draft.types.length ? tt("None") : draft.types.length <= 2 ? draft.types.map(typeLabel).join(", ") : tt("{0} types", draft.types.length));

  const fieldBadge = (f) => {
    const found = room.found.filter((s) => s.field === f.key);
    const chosen = draft.sensors[f.key] || "";
    if (!found.length && !chosen) return "";
    const options = [["", tt("None")], ...found.map((s) => [s.entity, `${s.name} · ${roomValue(s)}`])];
    if (chosen && !found.some((s) => s.entity === chosen)) options.push([chosen, tt("{0} · not available", chosen)]);
    return badgeHtml(`room-${f.key}`, f.name, label(chosen), { on: Boolean(chosen), panel: `<div class="opt-panel">${pickList(`room-${f.key}`, options, chosen)}</div>` });
  };
  const typesPanel = () => `<div class="tyf"><div class="tyf-list">${TYPES.groups.map((g) => {
    const types = indoor.filter((t) => t.group === g.key);
    if (!types.length) return "";
    return `<div class="tyf-group" data-tyf-g="${g.key}"><div class="tyf-head plain"><span>${esc(g.en)}</span></div>${types.map((t) =>
      `<label class="tyf-item"><input type="checkbox" data-tyf="${t.key}" ${draft.types.includes(t.key) ? "checked" : ""}>${typeIcon(t.key)}<span>${esc(t.en)}</span></label>`).join("")}</div>`;
  }).join("")}</div></div>`;

  const fields = room.fields.map(fieldBadge).join("");
  card.insertAdjacentHTML("beforeend", `
    ${fields ? `<div class="badges">${fields}</div>` : hint(tt("Home Assistant has no temperature, humidity or air quality sensor."))}
    <div class="badges room-types">${badgeHtml("room-types", tt("Activity types"), typesLabel(), { panel: typesPanel() })}</div>
    <div class="card-row"><button class="primary small" data-room-save disabled>${tt("Save")}</button>
      <span data-room-msg>${room.pending ? state(tt("{0} activities waiting to be read", num(room.pending))) : ""}</span></div>`);

  const save = card.querySelector("[data-room-save]");
  const changed = () => { save.disabled = JSON.stringify(draft) === saved; };
  bindBadges(card.closest(".settings-body") || card.parentElement);
  room.fields.forEach((f) => card.querySelectorAll(`[data-pick="room-${f.key}"]`).forEach((b) => b.onclick = () => {
    const v = b.dataset.value;
    if (v) draft.sensors[f.key] = v;
    else delete draft.sensors[f.key];
    card.querySelectorAll(`[data-pick="room-${f.key}"]`).forEach((x) => { x.classList.toggle("on", x === b); x.setAttribute("aria-checked", x === b); });
    card.querySelector(`[data-badge-value="room-${f.key}"]`).innerHTML = label(v);
    card.querySelector(`[data-badge="room-${f.key}"]`).classList.toggle("on", Boolean(v));
    document.onclick?.();
    changed();
  }));
  card.querySelectorAll("[data-tyf]").forEach((box) => box.onchange = () => {
    const on = new Set([...card.querySelectorAll("[data-tyf]:checked")].map((x) => x.dataset.tyf));
    draft.types = indoor.map((t) => t.key).filter((k) => on.has(k));
    card.querySelector('[data-badge-value="room-types"]').innerHTML = typesLabel();
    changed();
  });

  const send = async (history) => {
    const out = card.querySelector("[data-room-msg]");
    save.disabled = true;
    try {
      const now = await api("room", { method: "PUT", body: JSON.stringify({ ...draft, history }) });
      card.querySelectorAll(":scope > :not(h3, .hint)").forEach((x) => x.remove());
      bindRoom(card, now);
      card.querySelector("[data-room-msg]").innerHTML = state(history && now.pending ? tt("Saved · reading {0} activities in the background", num(now.pending)) : tt("Saved"), "ok");
    } catch (e) { out.innerHTML = state(esc(e.message), "bad"); changed(); }
  };
  save.onclick = () => (Object.keys(draft.sensors).length && draft.types.length ? roomAsk(send) : send(false));
}

// After a change: the activities there are already too, or only the ones added from now on.
function roomAsk(send) {
  const dlg = document.createElement("dialog");
  dlg.className = "region-dialog";
  dlg.innerHTML = `<div class="region-dialog-head">${tt("Which activities get these sensors?")}</div>
    <div class="hint">${tt("All indoor activities as far back as Home Assistant has their history, or only activities added from now on.")}</div>
    <div class="region-dialog-foot"><button class="badge" data-answer="">${tt("Cancel")}</button><span class="spacer"></span>
      <button class="badge" data-answer="new">${tt("From now on")}</button><button class="badge on" data-answer="all">${tt("All history")}</button></div>`;
  document.body.append(dlg);
  dlg.addEventListener("close", () => dlg.remove());
  dlg.querySelectorAll("[data-answer]").forEach((b) => b.onclick = () => {
    dlg.close();
    if (b.dataset.answer) send(b.dataset.answer === "all");
  });
  dlg.showModal();
}

const roomValue = (s) => (Number.isFinite(Number(s.value)) ? `${num(Number(s.value), 1)} ${s.unit}`.trim() : tt("no value"));

// ---- the badge of an activity ------------------------------------------------------------

const ROOM_SVG = `<svg class="wx-sky" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" aria-label="${tt("Indoors")}"><path d="M3.5 11 12 4l8.5 7M6 9.5V20h12V9.5M10 20v-5h4v5"/></svg>`;

// Like the weather widget, without sky and wind: temperature range, CO₂ and air quality,
// whatever of them was measured. Humidity is in a tooltip: of the temperature, else of the air.
function roomHtml(r) {
  const range = r.temp == null ? "" : Math.round(r.temp_min) !== Math.round(r.temp_max) ? `${num(r.temp_min)}–${num(r.temp_max)} °C` : `${num(r.temp)} °C`;
  const humidity = r.humidity == null ? "" : tt("Humidity {0} %", num(r.humidity));
  const air = ["pm2_5", "pm10", "no2", "o3", "so2", "co"].some((k) => r[k] != null);
  const tempTip = r.temp == null ? "" : `<div>${tt("Average {0} °C, {1}–{2} °C", num(r.temp, 1), num(r.temp_min, 1), num(r.temp_max, 1))}</div>${humidity ? `<div>${humidity}</div>` : ""}`;
  const spare = r.temp == null ? humidity : ""; // no temperature: humidity moves to the next one
  const airHtml = air ? `${airTip(r, true)}${spare ? `<div>${spare}</div>` : ""}` : "";
  const co2Tip = [tt("Carbon dioxide, ppm"), air ? "" : spare].filter(Boolean).join(". ");
  const parts = [
    r.temp == null ? "" : `<span data-tip-html="${esc(tempTip)}">${range}</span>`,
    r.co2 == null ? "" : `<span class="room-co2" data-tip="${co2Tip}"><small>${tt("CO₂")}</small>${num(r.co2)}</span>`,
    !air ? "" : `<span class="wx-aqi" data-tip-html="${esc(airHtml)}"><small>${tt("AQI")}</small>${r.aqi == null ? "–" : airPill(r.aqi)}</span>`,
    // humidity alone
    r.temp == null && r.co2 == null && !air && humidity ? `<span>${humidity}</span>` : "",
  ].filter(Boolean);
  // the house stays with the first value when the tile spreads them out
  return `<div class="wx room-wx"><span class="room-first">${ROOM_SVG}${parts[0] || ""}</span>${parts.slice(1).join("")}</div>`;
}

// Did the room help? Without wind it never does: warmth first (worse when humid), a little for
// the cold and for stale air. Runs and rides only (docs/MANUAL.md › Indoor conditions).
const ROOM_PROFILES = {
  ride: { label: tt("riding"), lo: 14, hi: 20, cold: 0.3, heat: 1, tempMax: 12 },
  run: { label: tt("running"), lo: 12, hi: 18, cold: 0.3, heat: 1, tempMax: 12 },
};
function roomHelp(activityType, r) {
  const prof = ROOM_PROFILES[typeOf(activityType)?.group];
  if (!prof || (r.temp == null && r.co2 == null)) return null;
  const t = r.temp, rh = r.humidity;
  const humid = 1 + Math.max(0, (rh ?? 50) - 50) / 100;
  const tempTerm = t == null ? 0 : t < prof.lo ? -Math.min(prof.tempMax, (prof.lo - t) * prof.cold)
    : t > prof.hi ? -Math.min(prof.tempMax, (t - prof.hi) * prof.heat * humid) : 0;
  // 1 point above 1 200 ppm, one more for every 100 ppm above 1 350, 10 at most
  const airTerm = r.co2 == null || r.co2 <= 1200 ? 0 : -Math.min(10, 1 + Math.max(0, Math.ceil((r.co2 - 1350) / 100)));
  const score = tempTerm + airTerm;
  const level = score > -1.5 ? 0 : score > -4 ? -1 : score > -10 ? -2 : -3;
  const at = (v, min, max) => Math.max(0, Math.min(100, ((v - min) / (max - min)) * 100));
  const block = (title, points, a, b, value, lo, hi, why) =>
    `<div class="wh-part"><div class="aq-head"><span>${title}</span><b>${signed(points)}</b></div>
      <u><i style="left:${a.toFixed(1)}%;width:${(b - a).toFixed(1)}%"></i><em class="${points <= -0.5 ? "neg" : ""}" style="left:${value.toFixed(1)}%"></em></u>
      <div class="wh-ends"><span>${lo}</span><span>${hi}</span></div><small>${why}</small></div>`;
  const parts = [
    t == null ? "" : block(`${tt("Temperature {0} °C", num(t, 1))}${rh == null ? "" : ` · ${num(rh)} %`}`, tempTerm, at(prof.lo, 5, 35), at(prof.hi, 5, 35), at(t, 5, 35), "5 °C", "35 °C",
      tt("{0}–{1} °C is best for {2} indoors; humidity above 50 % makes heat cost more", prof.lo, prof.hi, tt(prof.label))),
    r.co2 == null ? "" : block(tt("CO₂ {0} ppm", num(r.co2)), airTerm, 0, at(1200, 400, 3500), at(r.co2, 400, 3500), "400", "3 500 ppm", tt("Above 1 200 ppm: 1 point; then 1 more for every 100 ppm above 1 350, 10 at most. The room needs air")),
  ].join("");
  const title = `${HELP_WORDS[level]} (${signed(score)})`;
  return { score, level, title, tip: `<div class="wh-tip"><div class="aq-head"><b>${title}</b><small>${tt("points")}</small></div>${parts}<div class="aq-foot">${tt("Green: no points lost · dot: this activity")}</div></div>` };
}

function roomMeterHtml(activityType, r) {
  const help = roomHelp(activityType, r);
  return help ? `<div class="route-wx-help">${helpMeter(help)}</div>` : "";
}

const ROOM_TIP = tt("The room during the activity: temperature (lowest–highest), CO₂ in ppm and air quality (AQI, lower is better). The bar: how much it held you back.\nSource: your Home Assistant sensors (Manual › Indoor conditions).");

// The small tile of an activity without a route.
const roomTileHtml = (a, r) => (r ? `<div class="card act-tile act-room"><h3 class="tile-title"${tileTip(ROOM_TIP)}>${metricIcon("temperature", 18)}<span>${tt("Indoor conditions")}</span></h3><div class="room-row">${roomHtml(r)}${roomMeterHtml(a.activity_type, r)}</div></div>` : "");
