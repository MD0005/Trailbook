// Backgrounds of the activity thumbnails (thumbs.py): drawn here (base map, colours, relief)
// into one image, which the server keeps for the newest activities. The route is SVG on top.
// Their look is one setting for everyone, the light and the dark theme apart.
"use strict";

const THUMB_TONES = [["pale", tt("Pale")], ["pale-dark", tt("Pale dark")], ...BASE_TONES.map(([k, l]) => [k, l])];
let thumbState = null; // GET /api/thumbs, asked again on every list
const THUMB_URLS = new Map(); // theme, look and place -> the drawn image (a promise)
const loadThumbState = () => (thumbState ??= api("thumbs").catch((e) => { thumbState = null; throw e; }));
function forgetThumbState() { thumbState = null; }

// The colours as a function of one pixel [r, g, b] (0…1), in place.
function thumbTone(key) {
  const clamp = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const each = (p, f) => { for (let i = 0; i < 3; i++) p[i] = clamp(f(p[i])); };
  const saturate = (p, s) => { const l = 0.213 * p[0] + 0.715 * p[1] + 0.072 * p[2]; each(p, (v) => l + (v - l) * s); };
  const contrast = (p, c) => each(p, (v) => (v - 0.5) * c + 0.5);
  if (key === "pale") return (p) => { saturate(p, 0.2); contrast(p, 0.7); each(p, (v) => v * 1.15); };
  if (key === "pale-dark") return (p) => { saturate(p, 0); each(p, (v) => 1 - v); each(p, (v) => v * 0.78); contrast(p, 0.82); };
  // the Map tab's tones, worked out as MapLibre draws a raster layer
  const t = { ...TONE_DEFAULTS, ...toneOf(key) };
  const sat = t["raster-saturation"], con = t["raster-contrast"], lo = t["raster-brightness-min"], hi = t["raster-brightness-max"];
  const a = (t["raster-hue-rotate"] * Math.PI) / 180, s = Math.sin(a), c = Math.cos(a);
  const spin = [(2 * c + 1) / 3, (-Math.sqrt(3) * s - c + 1) / 3, (Math.sqrt(3) * s - c + 1) / 3];
  const sf = sat > 0 ? 1 - 1 / (1.001 - sat) : -sat, cf = con > 0 ? 1 / (1 - con) : 1 + con;
  return (p) => {
    const [r, g, b] = p;
    p[0] = r * spin[0] + g * spin[1] + b * spin[2];
    p[1] = r * spin[2] + g * spin[0] + b * spin[1];
    p[2] = r * spin[1] + g * spin[2] + b * spin[0];
    const mean = (p[0] + p[1] + p[2]) / 3;
    each(p, (v) => lo + clamp((v + (mean - v) * sf - 0.5) * cf + 0.5) * (hi - lo));
  };
}

const thumbImage = (src) => new Promise((resolve) => {
  const img = new Image();
  img.onload = () => resolve(img);
  img.onerror = () => resolve(null);
  img.src = src;
});

// {url, blob, whole}: whole = no tile was missing, so the image may be kept.
async function composeThumb(cfg, theme, { z, x0, y0, W, H }) {
  BASEMAPS ??= await api("basemaps");
  const src = baseSource(cfg.source), n = 2 ** z, left = Math.round(x0), top = Math.round(y0);
  const cells = [];
  for (let tx = Math.floor(left / TILE_PX); tx <= Math.floor((left + W - 1) / TILE_PX); tx++) {
    for (let ty = Math.floor(top / TILE_PX); ty <= Math.floor((top + H - 1) / TILE_PX); ty++) {
      if (ty >= 0 && ty < n) cells.push({ x: ((tx % n) + n) % n, y: ty, at: [tx * TILE_PX - left, ty * TILE_PX - top] });
    }
  }
  let whole = true;
  const [base, relief] = await Promise.all([
    src ? Promise.all(cells.map((c) => thumbImage(`api/basemap/${src.key}/${z}/${c.x}/${c.y}.png`))) : [],
    cfg.relief === "on" ? Promise.all(cells.map((c) => reliefCanvas(z, c.x, c.y).catch(() => null))) : [],
  ]);
  const cv = document.createElement("canvas");
  cv.width = W; cv.height = H;
  const ctx = cv.getContext("2d", { willReadFrequently: true });
  // JPEG has no see-through parts: the frame's own colour under the map
  ctx.fillStyle = cssVar(theme === "dark" ? "--bg" : "--surface-2") || "#888";
  ctx.fillRect(0, 0, W, H);
  base.forEach((img, i) => { if (img) ctx.drawImage(img, ...cells[i].at); else whole = false; });
  if (src && base.every(Boolean)) {
    const data = ctx.getImageData(0, 0, W, H), d = data.data, tone = thumbTone(cfg.tone), p = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) {
      p[0] = d[i] / 255; p[1] = d[i + 1] / 255; p[2] = d[i + 2] / 255;
      tone(p);
      d[i] = p[0] * 255; d[i + 1] = p[1] * 255; d[i + 2] = p[2] * 255;
    }
    ctx.putImageData(data, 0, 0);
  }
  ctx.globalAlpha = theme === "dark" ? 0.55 : 0.8;
  relief.forEach((shade, i) => { if (shade) ctx.drawImage(shade, ...cells[i].at); else whole = false; });
  const blob = await new Promise((resolve) => cv.toBlob(resolve, "image/jpeg", 0.86));
  return { url: URL.createObjectURL(blob), blob, whole };
}

async function thumbUrl(state, theme, id, geo) {
  const k = `${geo.z}.${Math.round(geo.x0)}.${Math.round(geo.y0)}`, v = state.versions[theme];
  if (id && state.have[theme][id] === k) return `api/thumbs/${theme}/${id}/${k}.jpg?v=${v}`;
  const key = `${theme}/${v}/${id}/${k}/${geo.W}x${geo.H}`;
  if (!THUMB_URLS.has(key)) THUMB_URLS.set(key, composeThumb(state.settings[theme], theme, geo).then((r) => {
    if (id && r.whole) fetch(`api/thumbs/${theme}/${id}?v=${v}&k=${k}`, { method: "PUT", headers: { "Content-Type": "image/jpeg" }, body: r.blob }).catch(() => {});
    return r.url;
  }));
  return THUMB_URLS.get(key);
}

// Fill the thumbnail backgrounds on the page (staticMap leaves them empty).
async function fillThumbs(all = false) {
  const images = [...document.querySelectorAll(all ? "image[data-thumb]" : "image[data-thumb]:not([href])")];
  if (!images.length) return;
  const state = await loadThumbState().catch(() => null);
  if (!state) return;
  const theme = themeKey();
  images.forEach((im) => {
    const [id, z, x0, y0, W, H] = im.dataset.thumb.split(",").map(Number);
    thumbUrl(state, theme, id, { z, x0, y0, W, H }).then((u) => im.setAttribute("href", u), () => {});
  });
}
new MutationObserver(() => fillThumbs(true)).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

// ---- Settings › General › Activity thumbnails ----------------------------------------------

const THUMB_ROWS = (cfg) => [
  ["source", tt("Map"), [...BASEMAPS.map((b) => [b.key, b.label]), ["none", tt("None")]], cfg.source],
  ["tone", tt("Colours"), THUMB_TONES, cfg.tone],
  ["relief", tt("Relief"), [["on", tt("On")], ["off", tt("Off")]], cfg.relief],
];

function thumbSettingsHtml(state) {
  const column = (theme, title) => `<div><div class="panel-title">${title}</div><div class="badges thumb-badges">${THUMB_ROWS(state.settings[theme]).map(([key, label, options, cur]) =>
    badgeHtml(`thumb-${theme}-${key}`, label, esc((options.find(([k]) => k === cur) || options[0])[1].split(" (")[0]),
      { panel: `<div class="opt-panel">${pickList(`thumb-${theme}-${key}`, options, cur)}</div>` })).join("")}</div></div>`;
  return `<div class="card gen-card" data-thumbs>
      <h3>${tt("Activity thumbnails")}</h3>
      <div class="hint">${tt("Used by everyone. A change redraws that theme's thumbnails.")} <span data-msg></span></div>
      <div class="thumb-split"><div class="appearance-grid">${column("light", tt("Light theme"))}${column("dark", tt("Dark theme"))}</div>
        <div class="thumb-samples" data-samples></div></div>
    </div>`;
}

// The newest activity with a route as it looks in both themes, whichever theme is on now.
async function showThumbSamples(box, state) {
  BASEMAPS ??= await api("basemaps");
  const found = await api("activities?" + new URLSearchParams({ ...personParam(), track: "1", limit: "20" })).catch(() => null);
  const a = found?.items.find((x) => x.polyline);
  if (!a || !box.isConnected) return;
  const accent = ACCENTS.find(([k]) => k === store.get("accent")) || ACCENTS[0];
  box.innerHTML = [["light", tt("Light theme"), accent[2]], ["dark", tt("Dark theme"), accent[3]]].map(([theme, title, colour]) =>
    `<figure data-sample="${theme}" style="--accent:${colour}"><figcaption>${title}</figcaption><div class="tile-map">${staticMap(a.polyline, { W: 400, H: 160, cls: "tile-track", thumb: 0 }).replace("data-thumb=", "data-sample-thumb=")}</div></figure>`).join("");
  box.querySelectorAll("[data-sample]").forEach((figure) => {
    const theme = figure.dataset.sample, image = figure.querySelector("image[data-sample-thumb]");
    const [, z, x0, y0, W, H] = image.dataset.sampleThumb.split(",").map(Number);
    thumbUrl(state, theme, 0, { z, x0, y0, W, H }).then((u) => image.setAttribute("href", u), () => {});
  });
}

function bindThumbSettings(el, state, reload) {
  const card = el.querySelector("[data-thumbs]");
  if (card) showThumbSamples(card.querySelector("[data-samples]"), state);
  card?.querySelectorAll("[data-pick]").forEach((b) => b.onclick = async () => {
    const [, theme, key] = b.dataset.pick.split("-");
    try {
      await api("thumbs/settings", { method: "PUT", body: JSON.stringify({ [theme]: { ...state.settings[theme], [key]: b.dataset.value } }) });
      forgetThumbState();
      THUMB_URLS.clear();
      reload();
    } catch (e) { card.querySelector("[data-msg]").innerHTML = `<span class="state bad">${esc(e.message)}</span>`; }
  });
}
