"use strict";
// Goals (goals.py, docs/SPEC.md › Goals): the window over Settings › People where a person sets
// them, and their tile on Home.

const GOAL_COLORS = { distance: "--m-speed", time: "--m-weight", ascent: "--m-elev", count: "--m-weight", calories: "--m-energy" };
const GOAL_A = { week: tt("a week"), month: tt("a month"), year: tt("a year") };
const ICON_GOAL = svg(`<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r=".8"/>`);
const goalSport = (g) => (g.sport ? groupLabel(g.sport) : tt("All sports"));
const goalIcon = (g, size) => (g.sport ? groupIcon(g.sport, size) : `<span class="goal-all" style="width:${size}px;height:${size}px">${ICON_GOAL}</span>`);
const goalUnit = (g) => (g.measure === "count" ? tt("activities") : g.unit);
// a round number without decimals, else as many as asked
const goalNum = (v, digits) => num(v, Number.isInteger(+v.toFixed(digits)) ? 0 : digits);
const goalTarget = (g, v = g.target) => `${goalNum(v, 2)} ${goalUnit(g)}`;
const goalDone = (g, v) => (g.measure === "time" ? durMin(v * 3600) : num(v, g.measure === "distance" ? 2 : 0));
const goalAmount = (g, v) => (g.measure === "time" ? durMin(v * 3600) : g.measure === "distance" ? `${num(v, 2)} km` : goalTarget(g, Math.round(v)));

// ---- the window ---------------------------------------------------------------------------

// `add`: opens with a new goal to fill in. `changed` runs after a goal was added, changed or removed.
async function goalDialog(personId, add, changed) {
  const load = () => api(`goals/${encodeURIComponent(personId)}?today=${todayIso()}`);
  let { goals, options } = await load();
  const fresh = () => ({ sport: "", measure: "distance", period: "year", target: "", monthly: false });
  let draft = add || !goals.length ? fresh() : null;
  const dlg = document.createElement("dialog");
  dlg.className = "wo-dialog goal-dialog";
  document.body.append(dlg);
  dlg.addEventListener("close", () => dlg.remove());
  const name = (list, v) => options[list].find(([k]) => k === v)[1];
  const share = () => {
    const box = dlg.querySelector("[data-goal-share]");
    if (box) box.textContent = +draft.target > 0 ? tt("({0} a month)", goalTarget({ ...draft, unit: options.measures.find(([k]) => k === draft.measure)[2] }, draft.target / 12)) : "";
  };
  const draw = () => {
    const d = draft, unit = d && (options.measures.find(([k]) => k === d.measure)[2] || tt("activities"));
    const pick = (key, label, list) => badgeHtml(`goal-${key}`, label, esc(name(list, d[key])), {
      panel: `<div class="opt-panel">${pickList(`goal.${key}`, options[list], d[key], () => "", key === "sport" ? (v) => goalIcon({ sport: v }, 16) : undefined)}</div>` });
    dlg.innerHTML = `<div class="wo-head"><h3>${tt("Goals")} <span class="title-note">(${esc(personLabel(personId))})</span></h3></div>
      ${goals.length ? `<div class="goal-list">${goals.map((g) => `<div${d?.id === g.id ? ` class="on"` : ""}>${goalIcon(g, 18)}<span><b>${esc(goalSport(g))}</b> ${goalTarget(g)} ${GOAL_A[g.period]}${g.monthly ? ` <span class="hint">${tt("checked monthly")}</span>` : ""}</span>
        <button type="button" class="badge" data-goal-edit="${g.id}">${tt("Edit")}</button><button type="button" class="badge danger" data-goal-del="${g.id}">${tt("Remove")}</button></div>`).join("")}</div>` : ""}
      ${d ? `<form class="wo-board goal-form"><div class="panel-title">${d.id ? tt("Edit goal") : tt("New goal")}</div>
        <div class="badges">${pick("sport", tt("Sport"), "sports")}${pick("measure", tt("Measure"), "measures")}${pick("period", tt("Every"), "periods")}</div>
        <label class="goal-target">${tt("Target")} <input type="number" name="target" min="0" step="any" inputmode="decimal" value="${esc(d.target)}"> ${esc(unit)} ${GOAL_A[d.period]}</label>
        ${d.period === "year" ? `<div>${checkCtl("monthly", d.monthly, `${tt("Check progress monthly")} <span class="hint" data-goal-share></span>`)}</div>` : ""}
        <div class="wo-foot"><span data-goal-msg></span><span class="spacer"></span>
          ${goals.length ? `<button type="button" class="badge" data-goal-cancel>${tt("Cancel")}</button>` : ""}<button class="badge on" data-goal-save>${d.id ? tt("Save") : tt("Add goal")}</button></div></form>` : ""}
      <div class="wo-foot">${d ? "" : `<button type="button" class="badge" data-goal-new>${tt("Add goal")}</button>`}<span class="spacer"></span><button type="button" class="badge" data-goal-close>${tt("Close")}</button></div>`;
    bindBadges(dlg);
    const on = (key, run) => dlg.querySelectorAll(`[data-goal-${key}]`).forEach((b) => { b.onclick = () => run(+b.getAttribute(`data-goal-${key}`)); });
    on("close", () => dlg.close());
    on("cancel", () => { draft = null; draw(); });
    on("new", () => { draft = fresh(); draw(); });
    on("edit", (id) => { draft = { ...goals.find((g) => g.id === id) }; draw(); });
    on("del", async (id) => {
      const g = goals.find((x) => x.id === id);
      if (!confirm(tt("Remove the goal {0}, {1} {2}?", goalSport(g), goalTarget(g), GOAL_A[g.period]))) return;
      await api(`goals/${encodeURIComponent(personId)}/${id}`, { method: "DELETE" });
      await again();
    });
    const form = dlg.querySelector("form");
    if (!form) return;
    dlg.querySelectorAll("[data-pick]").forEach((b) => { b.onclick = () => { draft[b.dataset.pick.slice(5)] = b.dataset.value; draw(); }; });
    form.target.oninput = () => { draft.target = form.target.value; share(); };
    if (form.monthly) form.monthly.onchange = () => { draft.monthly = form.monthly.checked; };
    share();
    form.onsubmit = async (e) => {
      e.preventDefault();
      const { id, sport, measure, period, monthly } = draft;
      const button = form.querySelector("[data-goal-save]");
      button.disabled = true; // one goal a click
      try {
        await api(`goals/${encodeURIComponent(personId)}${id ? `/${id}` : ""}`, { method: id ? "PUT" : "POST", body: JSON.stringify({ sport, measure, period, monthly, target: parseFloat(draft.target) || 0 }) });
        await again();
      } catch (err) {
        button.disabled = false;
        form.querySelector("[data-goal-msg]").innerHTML = state(esc(err.message), "bad");
      }
    };
  };
  const again = async () => {
    ({ goals, options } = await load());
    draft = null;
    draw();
    changed(goals.length);
  };
  draw();
  dlg.showModal();
  dlg.querySelector("input[name=target]")?.focus();
}

// ---- the tile on Home ---------------------------------------------------------------------

// A goal: how much of it is done as a bar, a tick where an even pace would be today, and how far
// ahead or behind of it. A week is too short for a pace: what is left. With the monthly check a
// strip of the months, each filled with its share of a twelfth, and this month in words.
function goalRow(g) {
  const today = todayIso(), month = +today.slice(5, 7) - 1, pct = (g.done / g.target) * 100, reached = g.done >= g.target;
  const when = { week: tt("this week"), month: MONTHS[month], year: today.slice(0, 4) }[g.period];
  const left = tt("{0} to go", goalAmount(g, Math.max(0, g.target - g.done))), days = g.days_left === 1 ? tt("last day") : tt("{0} days left", g.days_left);
  const diff = g.done - g.expected, pace = g.period !== "week" && !reached;
  // less than a day of the pace is on track
  const word = reached ? [tt("Reached"), "ok"] : !pace ? [`${left} · ${days}`, ""]
    : Math.abs(diff) < g.target / g.days || (g.measure === "count" && Math.abs(diff) < 0.5) ? [tt("On track"), "ok"] : [`${goalAmount(g, Math.abs(diff))} ${diff > 0 ? tt("ahead") : tt("behind")}`, diff > 0 ? "ok" : "short"];
  const line = `${left}, ${days}`;
  const tip = [tt("{0}: {1} of {2}", goalSport(g), goalAmount(g, g.done), goalTarget(g)), reached ? "" : line, pace ? word[0] : "", pace ? tt("Tick: an even pace, {0} by now", goalAmount(g, g.expected)) : ""].filter(Boolean).join("\n");
  let months = "";
  if (g.months) {
    const each = g.target / 12, now = g.months[month] || 0;
    months = `<div class="goal-months">${WB_MONTHS.map((m, i) => {
      const v = g.months[i];
      return `<span class="${v == null ? "" : v >= each ? "full" : i === month ? "now" : "part"}" data-tip="${esc(v == null ? `${m}: ${goalTarget(g, each)}` : tt("{0}: {1} of {2}", m, goalAmount(g, v), goalTarget(g, each)))}"><i style="width:${Math.min(100, ((v || 0) / each) * 100).toFixed(1)}%"></i></span>`;
    }).join("")}</div>
    <div class="goal-foot"><span>${MONTHS[month]} <b>${goalDone(g, now)}</b> / ${goalTarget(g, each)}</span><span class="${now >= each ? "ok" : ""}">${now >= each ? tt("Month done") : tt("{0} to go", goalAmount(g, each - now))}</span></div>`;
  }
  return `<div class="goal" style="--c:var(${GOAL_COLORS[g.measure]})">
    <div class="goal-head">${goalIcon(g, 18)}<b>${esc(goalSport(g))}</b><small>${when}</small><small class="goal-sum"><b>${goalDone(g, g.done)}</b> / ${goalTarget(g)}</small><strong class="${word[1]}">${num(Math.floor(pct))} %</strong></div>
    <div class="goal-bar${reached ? " full" : ""}" data-tip="${esc(tip)}">${g.done > 0 ? `<i style="width:${Math.min(100, pct).toFixed(1)}%"></i>` : ""}${pace ? `<u style="left:${((g.expected / g.target) * 100).toFixed(1)}%"></u>` : ""}</div>
    <div class="goal-foot"><span><b>${goalDone(g, g.done)}</b> / ${goalTarget(g)}</span><span class="${word[1]}">${word[0]}</span></div>${months}</div>`;
}

// More than fits beside the activities (a monthly check takes the room of over half a goal): each
// goal in one line and its bar.
const homeGoals = (goals) => (goals.length ? homeTile("goals", ICON_GOAL, tt("Goals"), "#/settings/people", "",
  `<div class="home-goals${goals.length + 0.6 * goals.filter((g) => g.months).length > 2.6 ? " many" : ""}">${goals.map(goalRow).join("")}</div>`) : "");
