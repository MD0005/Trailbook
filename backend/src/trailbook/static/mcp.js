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
    return `http://${local ? host : "homeassistant.local"}:${data.port || 8100}/mcp`;
  }
  if (host === "localhost" || host.endsWith(".localhost")) return `http://127.0.0.1:${location.port || 80}/mcp`;
  return `${location.protocol}//${location.host}/mcp`;
}

// What a person can share, each on its own (mcp/access.py GROUPS); Health has no data yet.
const MCP_GROUPS = [
  ["activities", "Activities", "Activities, records, training, plans, equipment"],
  ["sleep", "Sleep", "Nights, HRV, skin temperature"],
  ["travel", "Travel", "Google Maps Timeline: towns, countries, home and work"],
  ["fitness", "Fitness", "Recovery, stress, resting heart rate, steps, calories, weight"],
  ["health", "Health", "Medical tests: not available yet", true],
];

async function settingsMcp(el) {
  let data = await api("mcp");
  PERSONS = await api("persons");
  let shown = false; // the token, hidden on every visit
  const people = realPeople();
  const toggle = (attr, on) => `<button class="badge ${on ? "on" : ""}" ${attr} aria-pressed="${on}">${on ? "On" : "Off"}</button>`;
  const fit = (box) => box.replace('class="ha-copy"', 'class="ha-copy fit"');

  const paint = () => {
    const url = mcpAddress(data);
    const on = data.enabled;
    // The connection steps: the switch is the first one, the rest appears once MCP is on.
    const steps = `<div>Instructions:</div>
        <ol class="plain steps">
          <li>Switch MCP on.
            <div class="badges mcp-below">${toggle("data-mcp-on", on)}</div></li>
          ${data.addon ? `<li>Open the port: enter <b>${data.port || 8100}</b> in Home Assistant › Apps › Trailbook › Configuration › Network, save and restart the app.</li>` : ""}
          ${on ? `<li>Download the extension.
            <div class="badges mcp-below"><button class="badge" data-mcp-download>Download extension</button></div></li>
          <li>Claude Desktop › Settings › Extensions › Advanced settings › Install extension: pick the file (not <b>Connectors</b>, they cannot reach a local address).</li>
          <li>Check the address, paste the token (both are below), switch the extension on.</li>
          <li>Ask, for example: “Compare my marathon preparations of the last 5 years.”</li>` : ""}
        </ol>`;
    const access = `<div class="card gen-card">
      <h3>MCP</h3>
      <div class="hint">Read-only access for an AI assistant in your local network.</div>
      <div class="hint">Trailbook must be running and reachable from the computer with Claude Desktop.</div>
      ${state("So far your data has stayed private. What the assistant reads leaves your own environment and goes to an AI company, for example Anthropic.", "warn")}
      <div class="mcp-steps">${steps}</div>
    </div>`;
    if (!on) {
      el.innerHTML = access;
      return bind();
    }
    const person = (p) => {
      const shared = data.persons[p.id] || [];
      const badge = ([key, label, about, later]) => `<button class="badge ${shared.includes(key) ? "on" : ""}" title="${esc(about)}"
        ${later ? "disabled" : `data-mcp-person="${esc(p.id)}" data-mcp-group="${key}"`} aria-pressed="${shared.includes(key)}">${label}</button>`;
      return `<div class="garmin-person mcp-person ${shared.length ? "on" : ""}"><span class="garmin-who">${avatar(p, 20)} <b>${esc(p.label)}</b></span>
        <div class="badges">${MCP_GROUPS.map(badge).join("")}</div></div>`;
    };
    el.innerHTML = `${access}
      <div class="card gen-card">
        <h3>Shared data</h3>
        <div class="hint">The assistant sees only what is switched on.</div>
        <div class="garmin-people">${people.map(person).join("")}</div>
        ${Object.keys(data.persons).length ? "" : state("Switch on at least one kind of data.", "warn")}
      </div>
      <div class="card gen-card">
        <h3>Connection</h3>
        <div class="hint">Paste both into the extension.</div>
        <div class="panel-title">Address</div>
        ${fit(haCopyBox(url))}
        ${url.startsWith("http://") && !url.startsWith("http://127.0.0.1") ? hint("Not encrypted: use it only in a network you trust.") : ""}
        <div class="panel-title">Token</div>
        <div class="ha-copy fit"><pre class="ha-yaml" data-mcp-token>${shown ? esc(data.token) : "•".repeat(24)}</pre>
          <button type="button" class="ha-copy-btn" title="Copy" aria-label="Copy" data-mcp-copy>${ICON_COPY}</button></div>
        <div class="badges">
          <button class="badge" data-mcp-show>${shown ? "Hide token" : "Show token"}</button>
          <button class="badge danger" data-mcp-new>New token</button>
        </div>
      </div>`;
    bind();
  };

  const save = async (body, path = "mcp", method = "PUT") => {
    try {
      data = await api(path, { method, body: JSON.stringify(body) });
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
    const q = (s) => el.querySelector(s);
    if (!data.enabled) return;
    q("[data-mcp-show]").onclick = () => { shown = !shown; paint(); };
    q("[data-mcp-new]").onclick = () => {
      if (confirm("Make a new token? Assistants connected with the old one stop working until you paste the new one.")) {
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
