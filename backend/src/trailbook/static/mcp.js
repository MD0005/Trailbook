// Settings › MCP: read-only access to the data for an AI assistant (mcp/ on the server) — the
// switch, the people shared, the address, the token and the Claude Desktop extension.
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

async function settingsMcp(el) {
  let data = await api("mcp");
  PERSONS = await api("persons");
  let shown = false; // the token, hidden on every visit
  let confirming = false; // Home Assistant app: the port note waits for OK before MCP is on
  const people = realPeople();
  const toggle = (attr, on) => `<button class="badge ${on ? "on" : ""}" ${attr} aria-pressed="${on}">${on ? "On" : "Off"}</button>`;

  const paint = () => {
    const url = mcpAddress(data);
    const portNote = `<p><b>The port is closed at first: enter ${data.port || 8100} in Home Assistant › Apps › Trailbook › Configuration › Network, save and restart the app.</b></p>`;
    const access = `<div class="card">
      <div class="card-head"><h3>MCP <span class="title-note">(read-only access for an AI assistant in your local network)</span></h3>
        <span class="spacer"></span><div class="badges">${toggle("data-mcp-on", data.enabled)}</div></div>
      ${hint("What the assistant reads is sent to its provider, for example Anthropic.")}
    </div>`;
    if (!data.enabled) {
      el.innerHTML = access + (confirming
        ? `<div class="card">${portNote}<div class="badges"><button class="badge" data-mcp-ok>OK</button></div></div>`
        : "");
      return bind();
    }
    const person = (p) => `<tr><td><span class="garmin-who">${avatar(p, 20)} <b>${esc(p.label)}</b></span></td>
      <td class="actions">${toggle(`data-mcp-person="${esc(p.id)}"`, data.persons.includes(p.id))}</td></tr>`;
    el.innerHTML = `${access}
      <div class="card">
        <h3>Shared people</h3>
        <div class="table-wrap"><table class="ha-sensors"><tbody>${people.map(person).join("")}</tbody></table></div>
        ${data.persons.length ? "" : state("Switch on at least one person.", "warn")}
      </div>
      <div class="card">
        <h3>Connection</h3>
        <div class="panel-title">Address</div>
        ${haCopyBox(url)}
        ${url.startsWith("http://") && !url.startsWith("http://127.0.0.1") ? hint("Not encrypted: use it only in a network you trust.") : ""}
        ${data.addon ? portNote : ""}
        <div class="panel-title">Token</div>
        <div class="ha-copy"><pre class="ha-yaml" data-mcp-token>${shown ? esc(data.token) : "•".repeat(24)}</pre>
          <button type="button" class="ha-copy-btn" title="Copy" aria-label="Copy" data-mcp-copy>${ICON_COPY}</button></div>
        <div class="badges">
          <button class="badge" data-mcp-show>${shown ? "Hide token" : "Show token"}</button>
          <button class="badge danger" data-mcp-new>New token</button>
        </div>
      </div>
      <div class="card">
        <h3>Claude Desktop</h3>
        <ol class="plain steps">
          <li>Download the extension.</li>
          <li>Claude Desktop › Settings › Extensions › Advanced settings › Install extension: pick the file (not <b>Connectors</b>, they cannot reach a local address).</li>
          <li>Check the address, paste the token, switch the extension on.</li>
          <li>Ask, for example: “Compare my marathon preparations of the last 5 years.”</li>
        </ol>
        <div class="badges"><button class="badge" data-mcp-download>Download extension</button></div>
        ${hint(`Trailbook must be running and reachable from that computer.`)}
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
    el.querySelector("[data-mcp-on]").onclick = () => {
      if (!data.enabled && data.addon) {
        confirming = !confirming;
        return paint();
      }
      save({ enabled: !data.enabled });
    };
    const ok = el.querySelector("[data-mcp-ok]");
    if (ok) ok.onclick = () => {
      confirming = false;
      save({ enabled: true });
    };
    el.querySelectorAll("[data-mcp-person]").forEach((b) => b.onclick = () => {
      const id = b.dataset.mcpPerson;
      save({ persons: data.persons.includes(id) ? data.persons.filter((p) => p !== id) : [...data.persons, id] });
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
