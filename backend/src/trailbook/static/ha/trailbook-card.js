// Trailbook dashboard card for Home Assistant (SPEC §12b).
//
//   type: custom:trailbook-card
//   card: heatmap        # the id of a card made in Trailbook › Home Assistant › Cards
//
// The card asks Home Assistant for an Ingress session (as the add-on's own panel does; admin
// users only), finds the Trailbook add-on and shows the card's page (#/embed/<id>) in a frame.
// How the card looks and what it shows is set in Trailbook, not here.

const SESSION_COOKIE = "ingress_session";
const VALIDATE_MS = 60000;
const PHONE_W = 420; // Activity detailed: laid out as on a phone
const MAX_SCALE = 1.6;
const BAR_W = 24; // the room beside a card where a scroll bar is drawn, unseen
const WAIT_MS = 4000; // the longest the cards off the screen wait for one on it

const RENEW_TRIES = 3; // a frame refused (401) is loaded again with a checked session

// One session and one add-on lookup for every Trailbook card on the page.
let session = null;
let sessionCheck = null; // one check at a time
let addonPromise = null;
let lastHass = null;
const shown = new Set(); // the cards on the page

// The cards on the screen load first, the others right after them.
const first = new Set(); // cards on the screen, loading
const later = new Set(); // cards not loaded yet
function loadLater() {
  if (!first.size) for (const card of [...later]) card._start(false);
}

function setCookie(session) {
  const secure = location.protocol === "https:" ? ";Secure" : "";
  document.cookie = `${SESSION_COOKIE}=${session};path=/api/hassio_ingress/;SameSite=Strict${secure}`;
}

// Puts a session Home Assistant still takes in the cookie, before every load of a card: Home
// Assistant drops a session not checked for 15 minutes (a sleeping tab or phone), and the
// add-on's own panel or another add-on may have put theirs in the cookie since.
function ensureSession(hass) {
  sessionCheck ??= (async () => {
    if (session) {
      try {
        await hass.callWS({ type: "supervisor/api", endpoint: "/ingress/validate_session", method: "post", data: { session } });
      } catch (e) {
        session = null;
      }
    }
    session ??= (await hass.callWS({ type: "supervisor/api", endpoint: "/ingress/session", method: "post" })).session;
    setCookie(session);
  })().finally(() => { sessionCheck = null; });
  return sessionCheck;
}

// While cards are on the page the session is kept alive, and checked as soon as the page shows
// again after sleeping.
function keepSession() {
  if (shown.size && lastHass) ensureSession(lastHass).catch(() => {});
}
setInterval(keepSession, VALIDATE_MS);
document.addEventListener("visibilitychange", () => { if (!document.hidden) keepSession(); });

function findAddon(hass) {
  addonPromise ??= (async () => {
    const list = await hass.callWS({ type: "supervisor/api", endpoint: "/addons", method: "get" });
    const addon = (list.addons || []).find((a) => a.slug === "trailbook" || a.slug.endsWith("_trailbook"));
    if (!addon) throw new Error("The Trailbook app is not installed.");
    const info = await hass.callWS({ type: "supervisor/api", endpoint: `/addons/${addon.slug}/info`, method: "get" });
    if (!info.ingress_url) throw new Error("Trailbook is not running.");
    return info.ingress_url.endsWith("/") ? info.ingress_url : info.ingress_url + "/";
  })();
  addonPromise.catch(() => { addonPromise = null; });
  return addonPromise;
}

class TrailbookCard extends HTMLElement {
  setConfig(config) {
    if (!config || !config.card) throw new Error("Set `card:` to the id of a card made in Trailbook (Home Assistant › Cards).");
    this._config = config;
    if (this._frame && !later.has(this)) this._load(); // one still waiting takes it when it loads
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = lastHass = hass;
    if (first) this._build();
  }

  connectedCallback() {
    shown.add(this);
    if (this._away) { this._away = false; this._queue(); }
  }

  // A card taken off the page (another view, a closed window) loads again when it is back:
  // putting a frame back reloads it, and that must not happen with an old session.
  disconnectedCallback() {
    shown.delete(this);
    this._unqueue();
    setTimeout(loadLater); // once every card leaving with this one has left
    if (this._frame) { this._away = true; this._frame.removeAttribute("src"); }
  }

  // Waits for its turn: at once on the screen (or scrolled to), else when the cards on the
  // screen are drawn.
  _queue() {
    this._unqueue();
    later.add(this);
    // The browser tells every card at once whether it is on the screen: those start there and
    // then, so a card off it asks for its turn only after them.
    this._seen = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) this._start(true);
      else setTimeout(loadLater);
    });
    this._seen.observe(this);
    this._timers = [setTimeout(() => this._start(false), WAIT_MS)];
  }

  _start(onScreen) {
    if (!later.has(this)) return;
    this._unqueue();
    if (onScreen) {
      first.add(this);
      this._timers = [setTimeout(() => this._ready(), WAIT_MS)];
    }
    this._load();
  }

  // Drawn (or given up on): the cards waiting go once none on the screen is loading.
  _ready() {
    if (first.delete(this)) loadLater();
  }

  _unqueue() {
    this._seen?.disconnect();
    this._timers?.forEach(clearTimeout);
    later.delete(this);
    first.delete(this);
  }

  getCardSize() { return Math.ceil((this._height || 300) / 50); }

  getGridOptions() { return { columns: 12, min_columns: 3, min_rows: 2 }; }

  static getStubConfig() { return { card: "" }; }

  _build() {
    const root = this.attachShadow({ mode: "open" });
    root.innerHTML = `<style>
        :host { display: block; height: 100%; }
        ha-card { height: 100%; overflow: hidden; display: flex; flex-direction: column; }
        /* Phones and tablets may draw a scroll bar whatever the styles say: the scrolling box is
           wider than the card, so its bar falls outside the card and is cut off. */
        .scroll { flex: 1; min-height: 0; width: calc(100% + ${BAR_W}px); padding-right: ${BAR_W}px; box-sizing: border-box;
                  overflow: hidden auto; display: flex; flex-direction: column; scrollbar-width: none; }
        .scroll::-webkit-scrollbar { display: none; }
        iframe { border: 0; width: 100%; flex: 1 0 auto; display: block; background: transparent; }
        .msg { padding: 16px; color: var(--secondary-text-color); font-size: 14px; }
      </style><ha-card><div class="scroll"><div class="msg">Loading…</div><iframe hidden title="Trailbook" scrolling="no"></iframe></div></ha-card>`;
    this._msg = root.querySelector(".msg");
    this._frame = root.querySelector("iframe");
    // Ingress answers "401: Unauthorized" in place of the page when it refuses the session.
    this._frame.addEventListener("load", () => {
      let text = "";
      try { text = this._frame.contentDocument?.body?.textContent || ""; } catch (e) { return; }
      if (text.trim().startsWith("401")) this._renew();
    });
    // The card's page tells its height (all but the map, which fills the card), and when one of
    // its requests was refused ("auth").
    window.addEventListener("message", (e) => {
      if (e.source !== this._frame.contentWindow) return;
      if (e.data?.trailbook === "auth") { this._renew(); return; }
      if (e.data?.trailbook !== "size") return;
      if (Date.now() - (this._renewed || 0) > VALIDATE_MS) this._tries = 0;
      this._height = e.data.height;
      this._phone = !!e.data.phone;
      // The card's background set in Trailbook (null: the dashboard's theme). A clear page shows
      // what is behind it only in a frame of its own colour scheme.
      this._frame.style.colorScheme = e.data.scheme || "";
      if (e.data.ready) root.querySelector("ha-card").style.background = e.data.background || "";
      if (e.data.fill) { this._frame.style.height = ""; this._frame.style.minHeight = `${e.data.height}px`; }
      else { this._frame.style.minHeight = ""; this._frame.style.height = `${e.data.height}px`; }
      this._fit();
      if (e.data.ready) this._ready();
    });
    new ResizeObserver(() => this._fit()).observe(this);
    this._queue();
  }

  // The frame once more with a checked session (a new one from the second try on); a few tries
  // a minute at most.
  async _renew() {
    if (this._renewing) return;
    if (Date.now() - (this._renewed || 0) > VALIDATE_MS) this._tries = 0;
    if (this._tries >= RENEW_TRIES) return;
    this._renewing = true;
    this._tries += 1;
    this._renewed = Date.now();
    try {
      if (this._tries > 1) session = null;
      await ensureSession(this._hass);
      this._frame.contentWindow?.location.reload();
    } catch (e) { /* the next load of the card tries again */ }
    this._renewing = false;
  }

  // Activity detailed: its page is laid out phone-wide (PHONE_W) and zoomed to a wider card
  // (zoom, not a transform: the frame takes its zoomed size, so nothing is cut off). A card
  // given a fixed height in the dashboard scrolls inside, without a scroll bar.
  _fit() {
    const f = this._frame, w = this.clientWidth;
    const scale = this._phone && w > PHONE_W + 40 ? Math.min(w / PHONE_W, MAX_SCALE) : 1;
    f.style.width = scale > 1 ? `${PHONE_W}px` : "";
    f.style.zoom = scale > 1 ? String(scale) : "";
    f.style.marginLeft = scale > 1 ? `${(w - PHONE_W * scale) / 2 / scale}px` : "";
  }

  async _load() {
    try {
      const [base] = await Promise.all([findAddon(this._hass), ensureSession(this._hass)]);
      this._frame.src = `${base}#/embed/${encodeURIComponent(this._config.card)}`;
      this._frame.hidden = false;
      this._msg.hidden = true;
    } catch (e) {
      const admin = this._hass.user && !this._hass.user.is_admin;
      this._msg.textContent = admin ? "Trailbook cards are shown to administrators only." : `Trailbook: ${e.message || e}`;
      this._msg.hidden = false;
      this._frame.hidden = true;
      this._ready();
    }
  }
}

if (!customElements.get("trailbook-card")) customElements.define("trailbook-card", TrailbookCard);
window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === "trailbook-card")) {
  window.customCards.push({ type: "trailbook-card", name: "Trailbook", description: "A card made in Trailbook › Home Assistant › Cards." });
}
