// Settings › MCP: read-only access to the data for an AI assistant (mcp/ on the server) — the
// switch, what each person shares, the address, the token and the Claude Desktop extension.
"use strict";

// The address the assistant's computer uses. The Home Assistant app: its own port on the Home
// Assistant machine (the page itself comes through Ingress, whose address does not work there);
// else where this page is, "this computer" as an IP (not every client knows *.localhost).
function mcpAddress(data) {
  const host = location.hostname;
  if (data.addon) {
    const local = /^(localhost|.+\.local|10\..+|192\.168\..+|172\.(1[6-9]|2\d|3[01])\..+)$/i.test(host);
    return `http://${local ? host : tt("homeassistant.local")}:${data.port || 8100}/mcp`;
  }
  if (host === "localhost" || host.endsWith(".localhost")) return `http://127.0.0.1:${location.port || 80}/mcp`;
  return `${location.protocol}//${location.host}/mcp`;
}

// What a person can share, each on its own (mcp/access.py GROUPS). Health is a pick list: it can
// also be written (two groups: health = read, health_write = add and change entries).
const MCP_GROUPS = [
  ["activities", tt("Activities"), tt("Activities, records, training, plans, equipment")],
  ["sleep", tt("Sleep"), tt("Nights, HRV, skin temperature")],
  ["travel", tt("Travel"), tt("Google Maps Timeline: towns, countries, home and work")],
  ["fitness", tt("Fitness"), tt("Recovery, stress, resting heart rate, steps, calories, weight")],
];
const MCP_HEALTH = [["off", tt("Off")], ["read", tt("Read")], ["write", tt("Write")], ["both", tt("Read + Write")]];
const mcpHealthLevel = (shared) => shared.includes("health")
  ? (shared.includes("health_write") ? "both" : "read") : shared.includes("health_write") ? "write" : "off";
const mcpHealthGroups = (level) => level === "both" ? ["health", "health_write"]
  : level === "read" ? ["health"] : level === "write" ? ["health_write"] : [];

async function settingsMcp(el) {
  let data = await api("mcp");
  PERSONS = await api("persons");
  let shown = false; // the token, hidden on every visit
  let changed = false; // something was switched here: the assistant must reload its tools
  const people = realPeople();
  const toggle = (attr, on) => `<button class="badge ${on ? "on" : ""}" ${attr} aria-pressed="${on}">${on ? tt("On") : tt("Off")}</button>`;
  const fit = (box) => box.replace('class="ha-copy"', 'class="ha-copy fit"');

  const paint = () => {
    const url = mcpAddress(data);
    const on = data.enabled;
    // The connection steps: the switch is the first one, the rest appears once MCP is on.
    const steps = `<div>${tt("Instructions:")}</div>
        <ol class="plain steps">
          <li>${tt("Switch MCP on.")}
            <div class="badges mcp-below">${toggle("data-mcp-on", on)}</div></li>
          ${data.addon ? `<li>${tt("Open the port: enter <b>{0}</b> in Home Assistant › Apps › Trailbook › Configuration › Network, save and restart the app.", data.port || 8100)}</li>` : ""}
          ${on ? `<li>${tt("Download the extension.")}
            <div class="badges mcp-below"><button class="badge" data-mcp-download>${tt("Download extension")}</button></div></li>
          <li>${tt("Claude Desktop › Settings › Extensions › Advanced settings › Install extension: pick the file (not <b>Connectors</b>, they cannot reach a local address).")}</li>
          <li>${tt("Check the address, paste the token (both are below), switch the extension on.")}</li>
          <li>${tt("Ask, for example: “Compare my marathon preparations of the last 5 years.”")}</li>` : ""}
        </ol>`;
    const access = `<div class="card gen-card">
      <h3>${tt("MCP")}</h3>
      <div class="hint">${tt("Read-only access for an AI assistant in your local network. Only Health can also be written, and only after you approve what it adds in the chat.")}</div>
      <div class="hint">${tt("Trailbook must be running and reachable from the computer with Claude Desktop.")}</div>
      ${state(tt("So far your data has stayed private. What the assistant reads leaves your own environment and goes to an AI company, for example Anthropic."), "warn")}
      <div class="mcp-steps">${steps}</div>
    </div>`;
    if (!on) {
      el.innerHTML = access;
      return bind();
    }
    const person = (p) => {
      const shared = data.persons[p.id] || [];
      const badge = ([key, label, about]) => `<button class="badge ${shared.includes(key) ? "on" : ""}" title="${esc(about)}"
        data-mcp-person="${esc(p.id)}" data-mcp-group="${key}" aria-pressed="${shared.includes(key)}">${label}</button>`;
      const level = mcpHealthLevel(shared);
      const health = badgeHtml(`mcp-health-${esc(p.id)}`, tt("Health"), esc(MCP_HEALTH.find(([v]) => v === level)[1]),
        { on: level !== "off", panel: `<div class="opt-panel">${pickList(`mcp-health-${esc(p.id)}`, MCP_HEALTH, level)}</div>` });
      return `<div class="garmin-person mcp-person ${shared.length ? "on" : ""}"><span class="garmin-who">${avatar(p, 20)} <b>${esc(p.label)}</b></span>
        <div class="badges">${MCP_GROUPS.map(badge).join("")}${health}</div></div>`;
    };
    el.innerHTML = `${access}
      <div class="card gen-card">
        <h3>${tt("Shared data")}</h3>
        <div class="hint">${tt("The assistant sees only what is switched on.")}</div>
        ${changed ? state(tt("After every change restart your AI app, so that it fetches the new MCP tools."), "warn") : ""}
        <div class="garmin-people">${people.map(person).join("")}</div>
        ${Object.keys(data.persons).length ? "" : state(tt("Switch on at least one kind of data."), "warn")}
      </div>
      <div class="card gen-card">
        <h3>${tt("Connection")}</h3>
        <div class="hint">${tt("Paste both into the extension.")}</div>
        <div class="panel-title">${tt("Address")}</div>
        ${fit(haCopyBox(url))}
        ${url.startsWith("http://") && !url.startsWith("http://127.0.0.1") ? hint(tt("Not encrypted: use it only in a network you trust.")) : ""}
        <div class="panel-title">${tt("Token")}</div>
        <div class="ha-copy fit"><pre class="ha-yaml" data-mcp-token>${shown ? esc(data.token) : "•".repeat(24)}</pre>
          <button type="button" class="ha-copy-btn" title="${tt("Copy")}" aria-label="${tt("Copy")}" data-mcp-copy>${ICON_COPY}</button></div>
        <div class="badges">
          <button class="badge" data-mcp-show>${shown ? tt("Hide token") : tt("Show token")}</button>
          <button class="badge danger" data-mcp-new>${tt("New token")}</button>
        </div>
      </div>`;
    bind();
  };

  const save = async (body, path = "mcp", method = "PUT") => {
    try {
      data = await api(path, { method, body: JSON.stringify(body) });
      if (body.persons) changed = true;
    } catch (e) {
      alert(e.message);
    }
    if (el.isConnected) paint();
  };

  const bind = () => {
    bindCopy(el);
    el.querySelector("[data-mcp-on]").onclick = () => save({ enabled: !data.enabled });
    el.querySelectorAll("[data-mcp-person]").forEach((b) => b.onclick = () => {
      const { mcpPerson: id, mcpGroup: group } = b.dataset;
      const shared = data.persons[id] || [];
      save({ persons: { ...data.persons, [id]: shared.includes(group) ? shared.filter((g) => g !== group) : [...shared, group] } });
    });
    bindBadges(el);
    el.querySelectorAll('[data-pick^="mcp-health-"]').forEach((b) => b.onclick = () => {
      const id = b.dataset.pick.slice("mcp-health-".length);
      const rest = (data.persons[id] || []).filter((g) => !g.startsWith("health"));
      save({ persons: { ...data.persons, [id]: [...rest, ...mcpHealthGroups(b.dataset.value)] } });
    });
    const q = (s) => el.querySelector(s);
    if (!data.enabled) return;
    q("[data-mcp-show]").onclick = () => { shown = !shown; paint(); };
    q("[data-mcp-new]").onclick = () => {
      if (confirm(tt("Make a new token? Assistants connected with the old one stop working until you paste the new one."))) {
        save({}, "mcp/token", "POST");
      }
    };
    q("[data-mcp-copy]").onclick = async (e) => {
      const button = e.currentTarget;
      if (await copyText(data.token)) {
        button.innerHTML = ICON_COPIED;
        setTimeout(() => { button.innerHTML = ICON_COPY; }, 1500);
      } else {
        shown = true; // to be copied by hand
        paint();
        getSelection().selectAllChildren(q("[data-mcp-token]"));
      }
    };
    q("[data-mcp-download]").onclick = () => {
      location.href = "api/mcp/extension?" + new URLSearchParams({ url: mcpAddress(data) });
    };
  };

  paint();
}
