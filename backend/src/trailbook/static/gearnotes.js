"use strict";
// Gear › Electronics and Equipment: notes and service events of one device or equipment
// (docs/SPEC.md §12d, Manual › Gear). A wrench badge in the table opens a window with the
// entries, the oldest first: Date, Use at that day (a device: time, an equipment: km), Use
// since, Note; under them a row to add one (the date can be chosen). One list for both.

const GN_WRENCH = svg(`<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>`);

const gnTip = (n) => (n ? tt("{0}: notes and service", ttn(n, "{0} entry", "{0} entries", num(n))) : tt("Notes and service"));
const gnCount = (n) => `<sup class="gn-count">${n ? num(n) : ""}</sup>`;

// The badge of a row; `d.notes`: how many entries it has (marked, with their number at the top
// right, when it has some).
const gnBadge = (kind, d, key, name) => `<button class="icon gn-icon${d.notes ? " on" : ""}" data-gn-kind="${kind}" data-gn-key="${esc(key)}" data-gn-name="${esc(name)}"
  data-tip="${gnTip(d.notes)}" aria-label="${tt("Notes and service")}">${GN_WRENCH}${gnCount(d.notes)}</button>`;

const gnUse = (kind, v) => (v == null ? "–" : kind === "device" ? hours(v) : eqKm(v));

// Opens the window for the badges inside `root`.
function gnBind(root) {
  root.querySelectorAll("[data-gn-kind]").forEach((b) => b.onclick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    gnOpen(b.dataset.gnKind, b.dataset.gnKey, b.dataset.gnName, b);
  });
}

async function gnOpen(kind, key, name, badge) {
  const dlg = document.createElement("dialog");
  dlg.className = "wo-dialog gn-dialog";
  dlg.innerHTML = `<div class="wo-head"><span class="gn-head-icon">${GN_WRENCH}</span><h3>${esc(name)}</h3><span class="hint">${tt("Notes and service")}</span></div>
    <div class="gn-list">${loaderHtml()}</div>
    <div class="gn-add">
      <label class="badge gn-date"><span>${tt("Date")}</span><input type="date" data-gn-day value="${todayDay()}"></label>
      <input type="text" maxlength="2000" data-gn-note placeholder="${tt("Note or service")}" aria-label="${tt("Note")}">
      <button class="badge on" data-gn-save>${tt("Add")}</button>
    </div>
    <div class="gn-error hint" hidden></div>
    <div class="wo-foot"><span class="spacer"></span><button class="badge" data-gn-close>${tt("Close")}</button></div>`;
  document.body.append(dlg);
  dlg.addEventListener("close", () => dlg.remove());
  dlg.querySelector("[data-gn-close]").onclick = () => dlg.close();
  const list = dlg.querySelector(".gn-list"), err = dlg.querySelector(".gn-error");
  const q = new URLSearchParams({ person: CURRENT, kind, key });
  let count = 0;
  const fail = (text) => { err.textContent = text; err.hidden = !text; };
  const draw = async () => {
    let data;
    try { data = await api(`gear-notes?${q}`); } catch (e) { list.innerHTML = hint(e.message); return; }
    count = data.items.length;
    const rows = data.items.map((n) => `<tr><td>${gearDate(n.day)}</td>
      <td class="num">${gnUse(kind, n.at)}</td><td class="num">${n.since == null ? "–" : gnUse(kind, n.since)}</td>
      <td class="gn-text">${esc(n.note)}</td>
      <td class="actions"><button class="icon delete" data-gn-del="${n.id}" title="${tt("Delete the entry")}" aria-label="${tt("Delete the entry")}">${ICON.trash}</button></td></tr>`).join("");
    list.innerHTML = count ? `<table class="gn-table"><thead><tr><th>${tt("Date")}</th>
        <th data-tip="${kind === "device" ? tt("Time recorded with it up to that day") : tt("Distance up to that day")}">${kind === "device" ? tt("Time then") : tt("Distance then")}</th>
        <th data-tip="${kind === "device" ? tt("Time recorded with it since that day") : tt("Distance since that day")}">${tt("Since")}</th><th>${tt("Note")}</th><th></th></tr></thead>
      <tbody>${rows}</tbody></table>` : hint(tt("No entries yet."));
    list.querySelectorAll("[data-gn-del]").forEach((b) => b.onclick = async () => {
      if (!(await heConfirm(tt("Delete this entry?"), tt("Delete")))) return;
      try { await api(`gear-notes/${b.dataset.gnDel}?${new URLSearchParams({ person: CURRENT })}`, { method: "DELETE" }); } catch (e) { fail(e.message); return; }
      await draw();
    });
  };
  const save = async () => {
    const note = dlg.querySelector("[data-gn-note]"), day = dlg.querySelector("[data-gn-day]").value;
    fail("");
    try {
      await api(`gear-notes?${new URLSearchParams({ person: CURRENT })}`, { method: "POST", body: JSON.stringify({ kind, key, day, note: note.value }) });
    } catch (e) { fail(e.message); return; }
    note.value = "";
    await draw();
    list.scrollTop = list.scrollHeight;
  };
  dlg.querySelector("[data-gn-save]").onclick = save;
  dlg.querySelector("[data-gn-note]").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); save(); } });
  dlg.addEventListener("close", () => {
    // the badge shows how many entries there are
    badge.classList.toggle("on", count > 0);
    badge.dataset.tip = gnTip(count);
    badge.querySelector(".gn-count").outerHTML = gnCount(count);
  });
  dlg.showModal();
  await draw();
}
