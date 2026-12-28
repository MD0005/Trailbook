// The picture viewer of Health: the images and DICOM files of an entry, and what is in a ZIP,
// one stack to page through. Everything is read and drawn in the browser; the server only sends
// the files. DICOM shown: uncompressed little endian, JPEG Lossless, JPEG 2000 (OpenJPEG, in
// vendor/) and 8-bit JPEG; anything else says so.

const DCM_LONG_VR = new Set(["OB", "OD", "OF", "OL", "OV", "OW", "SQ", "SV", "UC", "UN", "UR", "UT", "UV"]);
const DCM_PLAIN = ["1.2.840.10008.1.2", "1.2.840.10008.1.2.1"];
const DCM_JPEG = ["1.2.840.10008.1.2.4.50", "1.2.840.10008.1.2.4.51"];
const DCM_LOSSLESS = ["1.2.840.10008.1.2.4.57", "1.2.840.10008.1.2.4.70"];
const DCM_J2K = ["1.2.840.10008.1.2.4.90", "1.2.840.10008.1.2.4.91"];
const DCM_PACKED = { "1.2.840.10008.1.2.4.80": tt("JPEG-LS"), "1.2.840.10008.1.2.4.81": tt("JPEG-LS"), "1.2.840.10008.1.2.5": "RLE", "1.2.840.10008.1.2.2": tt("big endian") };

const dcmIs = (bytes) => bytes.length > 132 && bytes[128] === 68 && bytes[129] === 73 && bytes[130] === 67 && bytes[131] === 77; // "DICM"

// The top-level elements of the file: { syntax, tags: { "00280010": bytes }, fragments }.
function dcmParse(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), size = bytes.byteLength;
  const text = (from, n) => String.fromCharCode(...bytes.subarray(from, from + n)).replace(/[\0 ]+$/, "");
  if (!dcmIs(bytes)) throw new Error(tt("This is not a DICOM file."));
  const out = { syntax: "1.2.840.10008.1.2.1", tags: {}, fragments: [] };
  let at = 132;
  const header = (implicit) => {
    const group = view.getUint16(at, true), element = view.getUint16(at + 2, true);
    at += 4;
    let length;
    if (group === 0xfffe || (implicit && group !== 2)) { length = view.getUint32(at, true); at += 4; }
    else if (DCM_LONG_VR.has(text(at, 2))) { length = view.getUint32(at + 4, true); at += 8; }
    else { length = view.getUint16(at + 2, true); at += 4; }
    return { group, element, length };
  };
  // a sequence or item without a length: walk to its delimiter
  const skip = (implicit, end) => {
    while (at + 8 <= size) {
      const h = header(implicit);
      if (h.group === 0xfffe && h.element === end) return;
      if (h.length === 0xffffffff) skip(implicit, h.group === 0xfffe ? 0xe00d : 0xe0dd);
      else at += h.length;
    }
  };
  while (at + 8 <= size) {
    const implicit = view.getUint16(at, true) !== 2 && out.syntax === "1.2.840.10008.1.2";
    const h = header(implicit);
    const tag = h.group.toString(16).padStart(4, "0") + h.element.toString(16).padStart(4, "0");
    if (h.length === 0xffffffff) {
      if (tag !== "7fe00010") { skip(implicit, 0xe0dd); continue; }
      let first = true; // the offset table, then the compressed pieces
      while (at + 8 <= size) {
        const item = header(implicit);
        if (item.element !== 0xe000) break;
        if (!first) out.fragments.push(bytes.subarray(at, at + item.length));
        first = false;
        at += item.length;
      }
      continue;
    }
    out.tags[tag] = bytes.subarray(at, Math.min(at + h.length, size));
    if (tag === "00020010") out.syntax = text(at, h.length);
    at += h.length;
  }
  return out;
}

// What is needed to draw it; throws with words for the person when it cannot be drawn.
function dcmImage(bytes) {
  const { syntax, tags, fragments } = dcmParse(bytes);
  const str = (t) => (tags[t] ? String.fromCharCode(...tags[t]).replace(/[\0 ]+$/, "").trim() : "");
  const u16 = (t, other) => (tags[t]?.length >= 2 ? tags[t][0] | (tags[t][1] << 8) : other);
  const number = (t) => { const v = parseFloat(str(t).split("\\")[0]); return Number.isFinite(v) ? v : null; };
  if (DCM_PACKED[syntax]) throw new Error(tt("This file uses {0} compression, which cannot be shown yet.", DCM_PACKED[syntax]));
  if (![...DCM_PLAIN, ...DCM_JPEG, ...DCM_LOSSLESS, ...DCM_J2K].includes(syntax)) throw new Error(tt("This kind of DICOM file ({0}) cannot be shown yet.", syntax));
  const img = {
    rows: u16("00280010"), cols: u16("00280011"), bits: u16("00280100", 8), stored: u16("00280101"),
    signed: u16("00280103", 0) === 1, samples: u16("00280002", 1), planar: u16("00280006", 0),
    photometric: str("00280004"), frames: Math.max(1, number("00280008") || 1),
    series: number("00200011") ?? 0, instance: number("00200013") ?? 0,
    center: number("00281050"), width: number("00281051"), slope: number("00281053") ?? 1, intercept: number("00281052") ?? 0,
    jpeg: DCM_JPEG.includes(syntax), lossless: DCM_LOSSLESS.includes(syntax), j2k: DCM_J2K.includes(syntax), pixels: tags["7fe00010"], fragments,
  };
  img.stored ??= img.bits;
  if (!img.rows || !img.cols || !(img.pixels || fragments.length)) throw new Error(tt("This file has no picture (it may be a report or a list of images)."));
  if (!img.jpeg && !(img.bits === 8 || img.bits === 16)) throw new Error(tt("Pictures with {0} bits cannot be shown yet.", img.bits));
  if ((img.jpeg || img.lossless || img.j2k) && img.frames > 1 && fragments.length !== img.frames) throw new Error(tt("The frames of this file cannot be told apart."));
  return img;
}

// JPEG Lossless (ITU T.81, process 14) with one component: what CT and X-ray files often use.
// Returns the samples as 16-bit numbers.
function jpegLossless(data) {
  let at = 2, precision = 0, rows = 0, cols = 0, restart = 0, predictor = 1, shift = 0, table = null;
  const tables = [];
  const word = () => (data[at] << 8) | data[at + 1];
  const bad = () => new Error(tt("The compressed picture in this file cannot be read."));
  for (;;) {
    if (data[at] !== 0xff) throw bad();
    const marker = data[at + 1];
    if (marker === 0xff) { at++; continue; }
    at += 2;
    const length = word(), end = at + length;
    at += 2;
    if (marker === 0xc3) {
      precision = data[at]; rows = (data[at + 1] << 8) | data[at + 2]; cols = (data[at + 3] << 8) | data[at + 4];
      if (data[at + 5] !== 1) throw bad();
    } else if (marker === 0xc4) {
      while (at < end) {
        const id = data[at++] & 15, counts = data.subarray(at, at + 16);
        at += 16;
        const look = new Uint16Array(65536); // the next 16 bits → code length and value
        let code = 0;
        for (let bits = 1; bits <= 16; bits++) {
          for (let k = 0; k < counts[bits - 1]; k++) {
            look.fill((bits << 8) | data[at++], code << (16 - bits), (code + 1) << (16 - bits));
            code++;
          }
          code <<= 1;
        }
        tables[id] = look;
      }
    } else if (marker === 0xdd) restart = word();
    else if (marker === 0xda) {
      table = tables[data[at + 2] >> 4];
      const after = at + 1 + 2 * data[at];
      predictor = data[after]; shift = data[after + 2] & 15;
      at = end;
      break;
    } else if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc8 && marker !== 0xcc) throw bad();
    at = end;
  }
  if (!table || !rows || !cols || predictor < 1 || predictor > 7) throw bad();
  let buffer = 0, count = 0;
  const fill = () => { // at least 17 bits; FF 00 is a plain FF, a marker ends the data
    while (count <= 16) {
      let byte = 0;
      if (at < data.length && !(data[at] === 0xff && data[at + 1] !== 0)) { byte = data[at]; at += byte === 0xff ? 2 : 1; }
      buffer = ((buffer << 8) | byte) & 0xffffff;
      count += 8;
    }
  };
  const take = (n) => {
    fill();
    count -= n;
    return (buffer >>> count) & ((1 << n) - 1);
  };
  const diff = () => {
    fill();
    const entry = table[(buffer >>> (count - 16)) & 0xffff], bits = entry >> 8, size = entry & 0xff;
    if (!bits) throw bad();
    count -= bits;
    if (size === 0) return 0;
    if (size === 16) return 32768;
    const v = take(size);
    return v < 1 << (size - 1) ? v - (1 << size) + 1 : v;
  };
  const out = new Uint16Array(rows * cols), first = 1 << (precision - shift - 1);
  let left = restart, fresh = 0; // `fresh`: where prediction started again
  for (let i = 0; i < out.length; i++) {
    if (restart && left === 0) {
      at += 2; buffer = 0; count = 0; left = restart; fresh = i;
    }
    const x = i % cols;
    let p;
    if (i === fresh) p = first;
    else if (i - fresh < cols) p = out[i - 1];
    else if (x === 0) p = out[i - cols];
    else {
      const a = out[i - 1], b = out[i - cols], c = out[i - cols - 1];
      p = predictor === 1 ? a : predictor === 2 ? b : predictor === 3 ? c : predictor === 4 ? a + b - c
        : predictor === 5 ? a + ((b - c) >> 1) : predictor === 6 ? b + ((a - c) >> 1) : (a + b) >> 1;
    }
    out[i] = p + diff();
    left--;
  }
  if (shift) for (let i = 0; i < out.length; i++) out[i] <<= shift;
  return { rows, cols, samples: out };
}

// The compressed bytes of one frame.
function dcmFrame(img, frame) {
  const parts = img.frames > 1 ? [img.fragments[frame]] : img.fragments;
  const joined = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  parts.reduce((at, p) => { joined.set(p, at); return at + p.length; }, 0);
  return joined;
}

// JPEG 2000: the decoder is fetched the first time such a picture is shown.
let openJpeg = null;
function loadOpenJpeg() {
  openJpeg ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "vendor/openjpegwasm_decode.js";
    script.onload = () => OpenJPEGWASM({ locateFile: (name) => `vendor/${name}` }).then(resolve, reject);
    script.onerror = reject;
    document.head.append(script);
  }).catch(() => { openJpeg = null; throw new Error(tt("The JPEG 2000 decoder could not be loaded.")); });
  return openJpeg;
}

// The samples of a JPEG 2000 frame, one number each (colour: three in a row per pixel).
async function jpeg2000(data, library) {
  const decoder = new library.J2KDecoder();
  try {
    decoder.getEncodedBuffer(data.length).set(data);
    decoder.decode();
    const { width, height, bitsPerSample, componentCount } = decoder.getFrameInfo();
    const bytes = decoder.getDecodedBuffer().slice(); // a copy: the memory is the decoder's
    const samples = bitsPerSample > 8 ? new Uint16Array(bytes.buffer, 0, bytes.length / 2) : bytes;
    if (!width || samples.length !== width * height * componentCount) throw new Error("size");
    return { rows: height, cols: width, components: componentCount, samples };
  } catch (e) {
    throw new Error(tt("The compressed picture in this file cannot be read."));
  } finally {
    decoder.delete();
  }
}

// The numbers of one grey frame, already in the units of the modality. `decoded`: the samples of
// a JPEG 2000 frame, which takes a decoder that has to be loaded first.
function dcmValues(img, frame, decoded) {
  const n = img.rows * img.cols;
  let read;
  if (img.lossless || img.j2k) {
    const got = img.j2k ? decoded : jpegLossless(dcmFrame(img, frame));
    if (got.samples.length !== n) throw new Error(tt("The compressed picture does not have the size the file says."));
    read = (i) => got.samples[i];
  } else {
    const size = img.bits / 8, from = img.pixels.byteOffset + frame * n * size;
    if (from + n * size > img.pixels.byteOffset + img.pixels.length) throw new Error(tt("The picture in this file is cut short."));
    const raw = new DataView(img.pixels.buffer, from, n * size);
    read = size === 2 ? (i) => raw.getUint16(i * 2, true) : (i) => raw.getUint8(i);
  }
  const out = new Float32Array(n), up = 32 - img.stored, mask = 2 ** img.stored - 1;
  for (let i = 0; i < n; i++) {
    const v = read(i);
    out[i] = (img.signed ? (v << up) >> up : v & mask) * img.slope + img.intercept;
  }
  return out;
}

// ---- ZIP: the files inside, unpacked by the browser itself ------------------------------------

const ZIP_MAX = 4 * 1024 ** 3, ZIP_MAX_FILES = 5000; // unpacked; more is not opened

function zipList(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && end > bytes.length - 65558 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0 || view.getUint32(end, true) !== 0x06054b50) throw new Error(tt("This ZIP file cannot be read."));
  const count = view.getUint16(end + 10, true), out = [];
  let at = view.getUint32(end + 16, true), total = 0;
  for (let i = 0; i < count && view.getUint32(at, true) === 0x02014b50; i++) {
    const flags = view.getUint16(at + 8, true), method = view.getUint16(at + 10, true);
    const packed = view.getUint32(at + 20, true), size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true), local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    if (name.endsWith("/") || flags & 1 || (method !== 0 && method !== 8)) continue; // folders, locked ones
    total += size;
    if (total > ZIP_MAX || out.length >= ZIP_MAX_FILES) throw new Error(tt("This ZIP file is too large to open here."));
    const data = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    out.push({
      name,
      read: async () => {
        const raw = bytes.subarray(data, data + packed);
        if (method === 0) return raw;
        const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
        return new Uint8Array(await new Response(stream).arrayBuffer());
      },
    });
  }
  return out;
}

const pictureType = (b) => (b[0] === 0xff && b[1] === 0xd8 ? "image/jpeg" : b[0] === 0x89 && b[1] === 0x50 ? "image/png"
  : b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50 ? "image/webp" : null);
const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });

// The pictures of a ZIP as items of the viewer: DICOM by series and number, then the others.
async function zipPictures(bytes, progress) {
  const files = zipList(bytes).sort(byName), out = [];
  for (let i = 0; i < files.length; i++) {
    if (i % 10 === 0) progress(tt("Reading {0} / {1}…", num(i + 1), num(files.length)));
    const data = await files[i].read(), name = files[i].name.split("/").pop();
    const folder = files[i].name.slice(0, -name.length);
    if (dcmIs(data)) {
      let img = null;
      try { img = dcmImage(data); } catch (e) {
        if (e.message.includes("no picture")) continue; // a DICOMDIR or a report
      }
      out.push({ name, read: files[i].read, kind: "dicom", series: `${folder}${img?.series ?? 0}`, number: img?.series ?? 0, instance: img?.instance ?? 0 });
    } else if (pictureType(data)) {
      out.push({ name, read: files[i].read, kind: "image", series: folder, number: Infinity, instance: out.length });
    }
  }
  return out.sort((a, b) => a.number - b.number || a.series.localeCompare(b.series) || a.instance - b.instance);
}

// ---- the window --------------------------------------------------------------------------------

// A file picked from the person's own disk as an item of the viewer; null: not one for it.
// Nothing of it is sent anywhere.
async function localItem(file) {
  const head = new Uint8Array(await file.slice(0, 133).arrayBuffer());
  const zip = head[0] === 0x50 && head[1] === 0x4b && head[2] === 3 && head[3] === 4;
  const kind = dcmIs(head) ? "dicom" : pictureType(head) ? "image" : zip ? "zip" : null;
  return kind && { name: file.name, url: URL.createObjectURL(file), kind, local: true };
}

// `items`: [{ name, url, kind: "dicom" | "image" | "zip", local }], opened at `start`. Left drag moves,
// right drag changes brightness and contrast, the wheel pages through a stack (with Ctrl, or
// with one picture only, it zooms).
async function pictureViewer(items, start = 0) {
  const dlg = heDialog("he-viewer he-dcm", `<div class="he-dcm-body"><div class="he-dcm-stage" tabindex="-1" autofocus><span class="hint">${tt("Loading…")}</span><canvas hidden></canvas></div>
    <div class="he-dcm-frames" hidden><button type="button" class="badge" data-prev aria-label="${tt("Previous")}">‹</button><input type="range" min="1" value="1" aria-label="${tt("Picture")}"><button type="button" class="badge" data-next aria-label="${tt("Next")}">›</button><span></span></div>
    <div class="he-dcm-help"></div>
    <div class="he-dcm-note">${tt("Not for diagnosis. A simple preview, not a medical device.")}</div>
    <div class="wo-foot"><span class="he-viewer-name"></span><span class="spacer"></span><div class="badges" data-series></div>
      <button type="button" class="badge" data-out aria-label="${tt("Zoom out")}">−</button><button type="button" class="badge" data-in aria-label="${tt("Zoom in")}">+</button>
      <button type="button" class="badge" data-full>${tt("Full screen")}</button>
      <button type="button" class="badge" data-reset>${tt("Reset")}</button><a class="badge" data-download>${tt("Download</a>")}<button type="button" class="badge" data-close>${tt("Close")}</button></div></div>`);
  dlg.querySelector("[data-close]").onclick = () => dlg.close();
  dlg.showModal();
  // Fills the window, and the whole screen where the browser allows it.
  const body = dlg.querySelector(".he-dcm-body"), fullButton = dlg.querySelector("[data-full]");
  const full = (on) => {
    dlg.classList.toggle("full", on);
    fullButton.textContent = on ? tt("Exit full screen") : tt("Full screen");
    if (on) body.requestFullscreen?.().catch(() => {});
    else if (document.fullscreenElement) document.exitFullscreen();
  };
  fullButton.onclick = () => full(!dlg.classList.contains("full"));
  body.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement && dlg.classList.contains("full")) full(false); });
  dlg.addEventListener("close", () => {
    if (document.fullscreenElement) document.exitFullscreen();
    items.forEach((x) => { if (x.local) URL.revokeObjectURL(x.url); });
  });
  const stage = dlg.querySelector(".he-dcm-stage"), canvas = stage.querySelector("canvas"), note = stage.querySelector(".hint");
  const bar = dlg.querySelector(".he-dcm-frames"), slider = bar.querySelector("input");
  const ctx = canvas.getContext("2d");
  const say = (text) => { note.textContent = text; note.hidden = false; canvas.hidden = true; };
  const loaded = new Map(); // url → the bytes of the file, once fetched
  let unpacked = [null, null]; // the last file taken out of a ZIP
  const bytesOf = async (item) => {
    if (item.read) {
      if (unpacked[0] !== item.read) unpacked = [item.read, await item.read()];
      return unpacked[1];
    }
    if (!loaded.has(item.url)) {
      const res = await fetch(item.url);
      if (!res.ok) throw new Error(tt("The file could not be read."));
      loaded.set(item.url, new Uint8Array(await res.arrayBuffer()));
    }
    return loaded.get(item.url);
  };
  const download = (item) => {
    const a = dlg.querySelector("[data-download]");
    a.hidden = Boolean(item.local); // it is on the person's disk already
    const name = item.zip || item.name;
    a.href = item.url;
    a.download = item.kind === "dicom" && !item.zip && !/\.dcm$/i.test(name) ? `${name}.dcm` : name;
  };

  // a ZIP is replaced by what is in it
  let list = items, index = start;
  if (items[start].kind === "zip") {
    download(items[start]);
    dlg.querySelector(".he-viewer-name").textContent = items[start].name;
    try {
      list = await zipPictures(await bytesOf(items[start]), say);
      loaded.clear();
      list.forEach((x) => { x.url = items[start].url; x.zip = items[start].name; x.local = items[start].local; });
      index = 0;
      if (!list.length) return say(tt("There are no pictures in this ZIP file."));
    } catch (e) { return say(e instanceof RangeError ? tt("This file is too large to open here.") : e.message); }
  }

  let img = null, shown = null, key = "", frame = 0, values = null, windowed = null; // `windowed`: chosen by hand
  let zoom = 1, x = 0, y = 0;
  const place = () => { canvas.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`; };
  const grey = () => img && !img.jpeg && img.samples === 1;
  const paintGrey = () => {
    const data = ctx.createImageData(img.cols, img.rows), flip = img.photometric === "MONOCHROME1";
    const { center, width } = windowed || img;
    const low = center - width / 2, scale = 255 / Math.max(width, 1e-6);
    for (let i = 0; i < values.length; i++) {
      let v = Math.max(0, Math.min(255, (values[i] - low) * scale));
      if (flip) v = 255 - v;
      data.data[i * 4] = data.data[i * 4 + 1] = data.data[i * 4 + 2] = v;
      data.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(data, 0, 0);
  };
  const bitmap = async (parts, type) => {
    const picture = await createImageBitmap(new Blob(parts, { type })).catch(() => { throw new Error(tt("The browser cannot show this picture.")); });
    canvas.width = picture.width; canvas.height = picture.height;
    ctx.drawImage(picture, 0, 0);
  };
  const paintColour = (decoded) => {
    const n = img.rows * img.cols, src = decoded ? decoded.samples : img.pixels?.subarray(frame * n * 3, (frame + 1) * n * 3);
    if (img.lossless || img.bits !== 8 || img.samples !== 3 || !src || src.length < n * 3) throw new Error(tt("This colour picture cannot be shown yet."));
    const data = ctx.createImageData(img.cols, img.rows), ybr = img.photometric === "YBR_FULL", planar = img.planar && !decoded;
    for (let i = 0; i < n; i++) {
      let [a, b, c] = planar ? [src[i], src[n + i], src[2 * n + i]] : [src[i * 3], src[i * 3 + 1], src[i * 3 + 2]];
      if (ybr) [a, b, c] = [a + 1.402 * (c - 128), a - 0.344136 * (b - 128) - 0.714136 * (c - 128), a + 1.772 * (b - 128)];
      data.data.set([a, b, c, 255], i * 4); // a clamped array keeps them in 0–255
    }
    ctx.putImageData(data, 0, 0);
  };

  const draw = async () => {
    const item = list[index], bytes = await bytesOf(item);
    frame = item.frame || 0;
    if (item.kind === "image") {
      img = shown = null;
      await bitmap([bytes], pictureType(bytes) || "");
      return;
    }
    if (bytes !== shown) {
      img = shown = null;
      img = dcmImage(bytes);
      shown = bytes;
      // brightness set by hand stays for the pictures that came with the same one
      const next = `${item.series}|${img.series}|${img.center}|${img.width}`;
      if (next !== key) windowed = null;
      key = next;
    }
    // a file with many frames takes that many places in the stack
    if (img.frames > 1 && item.frame === undefined) {
      list.splice(index, 1, ...Array.from({ length: img.frames }, (_, i) => ({ ...item, frame: i })));
    }
    if (img.jpeg) await bitmap(img.frames > 1 ? [img.fragments[frame]] : img.fragments, "image/jpeg");
    else {
      canvas.width = img.cols; canvas.height = img.rows;
      const decoded = img.j2k ? await jpeg2000(dcmFrame(img, frame), await loadOpenJpeg()) : null;
      if (!grey()) paintColour(decoded);
      else {
        values = dcmValues(img, frame, decoded);
        if (img.center == null || !img.width) {
          let lo = Infinity, hi = -Infinity;
          for (const v of values) { if (v < lo) lo = v; if (v > hi) hi = v; }
          img.center = (lo + hi) / 2; img.width = Math.max(1, hi - lo);
        }
        paintGrey();
      }
    }
  };
  const series = [...new Set(list.map((p) => p.series))];
  const label = () => {
    const item = list[index];
    dlg.querySelector(".he-viewer-name").textContent = item.zip ? `${item.zip} · ${item.name}` : item.name;
    bar.hidden = list.length < 2;
    slider.max = list.length;
    slider.value = index + 1;
    bar.querySelector("span").textContent = `${num(index + 1)} / ${num(list.length)}`;
    dlg.querySelector(".he-dcm-help").textContent = [tt("Left drag: move"), grey() ? tt("right drag: brightness and contrast") : "",
      list.length > 1 ? tt("wheel: next picture (Ctrl: zoom)") : tt("wheel: zoom")].filter(Boolean).join(" · ");
    const value = dlg.querySelector('[data-badge-value="dcm-series"]');
    if (value) {
      const at = series.indexOf(item.series);
      value.textContent = `${at + 1} / ${series.length}`;
      dlg.querySelectorAll('[data-pick="dcm-series"]').forEach((b) => { b.classList.toggle("on", +b.dataset.value === at); b.setAttribute("aria-checked", +b.dataset.value === at); });
    }
  };
  let wanted = null, busy = false;
  const go = async (n) => {
    wanted = Math.max(0, Math.min(list.length - 1, n));
    if (busy) return;
    busy = true;
    while (wanted !== null) {
      index = wanted;
      wanted = null;
      download(list[index]);
      try { await draw(); note.hidden = true; canvas.hidden = false; }
      catch (e) { img = shown = null; say(e.message); }
      label();
      await new Promise((done) => setTimeout(done)); // lets the screen follow a fast wheel
    }
    busy = false;
  };

  // a ZIP with several series: jump to the first picture of one
  if (list[0].zip && series.length > 1) {
    const box = dlg.querySelector("[data-series]");
    const names = series.map((s, i) => {
      const n = list.filter((p) => p.series === s).length;
      return [i, ttn(n, "{0} · {1} picture", "{0} · {1} pictures", i + 1, num(n))];
    });
    box.innerHTML = badgeHtml("dcm-series", tt("Series"), `1 / ${series.length}`, { panel: `<div class="opt-panel">${pickList("dcm-series", names, 0)}</div>` });
    bindBadges(box);
    box.querySelectorAll('[data-pick="dcm-series"]').forEach((b) => b.onclick = () => {
      document.onclick?.();
      go(list.findIndex((p) => p.series === series[+b.dataset.value]));
    });
  }

  const zoomBy = (k) => { zoom = Math.max(0.5, Math.min(12, zoom * k)); place(); };
  dlg.querySelector("[data-in]").onclick = () => zoomBy(1.3);
  dlg.querySelector("[data-out]").onclick = () => zoomBy(1 / 1.3);
  dlg.querySelector("[data-reset]").onclick = () => { zoom = 1; x = y = 0; place(); windowed = null; if (grey() && values) paintGrey(); };
  bar.querySelector("[data-prev]").onclick = () => go(index - 1);
  bar.querySelector("[data-next]").onclick = () => go(index + 1);
  slider.oninput = () => go(slider.value - 1);
  dlg.addEventListener("keydown", (ev) => {
    if (ev.target === slider) return;
    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[ev.key];
    if (step) { ev.preventDefault(); go(index + step); }
  });
  stage.addEventListener("wheel", (ev) => {
    ev.preventDefault();
    if (list.length > 1 && !ev.ctrlKey) go((wanted ?? index) + Math.sign(ev.deltaY));
    else zoomBy(ev.deltaY < 0 ? 1.15 : 1 / 1.15);
  }, { passive: false });

  let drag = null, queued = false;
  stage.addEventListener("contextmenu", (ev) => ev.preventDefault());
  stage.addEventListener("pointerdown", (ev) => {
    const light = ev.button === 2;
    if ((ev.button !== 0 && !light) || (light && !(grey() && values))) return;
    drag = { light, px: ev.clientX, py: ev.clientY, x, y, ...(light ? { center: (windowed || img).center, width: (windowed || img).width } : {}) };
    stage.setPointerCapture(ev.pointerId);
  });
  stage.addEventListener("pointermove", (ev) => {
    if (!drag) return;
    const dx = ev.clientX - drag.px, dy = ev.clientY - drag.py;
    if (!drag.light) { x = drag.x + dx; y = drag.y + dy; place(); return; }
    // right: less contrast; down: darker
    const step = Math.max(1, drag.width) / 300;
    windowed = { width: Math.max(1, drag.width + dx * step), center: drag.center + dy * step };
    if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; if (grey() && values) paintGrey(); }); }
  });
  const stop = () => { drag = null; };
  stage.addEventListener("pointerup", stop);
  stage.addEventListener("pointercancel", stop);

  await go(index);
}
