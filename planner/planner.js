// Experiment planner page: detector view, rings, resolution and exports.

import * as G from "./geometry.js";
import * as X from "./crystal.js";
import { DETECTORS, SENSORS } from "./detectors.js";
import XDATA from "./xdata.js";
import { PRESETS, presetId, presetFromXrdPlanner } from "./presets.js";
import * as A from "./absorption.js";

const $ = (s) => document.querySelector(s);
const DEG = G.DEG;

// ---- state ---------------------------------------------------------------------

const DEFAULTS = {
  det: "EIGER2", model: "4M",
  energy: 21, dist: 150, rota: 0, tilt: 0, yoff: 0, xoff: 0, bsdist: 40, bs: 2,
  unit: "d", overlay: "none", nlines: 10, pol: 0.99, v: 2,
  ref: "none", minint: 1,
  cell: { a: 5, b: 5, c: 5, al: 90, be: 90, ga: 90, cen: "P" },
  res: { sensor: "Si", thick: 0.45, sample: 0.3, div: 0.05, bw: 1.4e-4 },
  preset: "",
  limits: { energy: [3, 100], dist: [20, 2000], rota: [-80, 80], tilt: [-45, 45], yoff: [-400, 400], xoff: [-400, 400], bsdist: [5, 1000] },
  bsList: [1, 1.5, 2, 2.5, 3, 4, 5, 8],
  abs: { src: "ref", formula: "", density: 0, thick: 0.5, pack: 0.6, thr: 50 },
  customDet: {},
};

const SLIDERS = [
  { key: "energy", label: "Energy (keV)", min: 3, max: 100, step: 0.1 },
  { key: "dist", label: "Distance (mm)", min: 20, max: 2000, step: 1 },
  { key: "rota", label: "Rotation (°)", min: -80, max: 80, step: 0.5 },
  { key: "tilt", label: "Tilt (°)", min: -45, max: 45, step: 0.5 },
  { key: "yoff", label: "Vertical offset (mm)", min: -400, max: 400, step: 1 },
  { key: "xoff", label: "Horizontal offset (mm)", min: -400, max: 400, step: 1 },
  { key: "bsdist", label: "Beamstop distance (mm)", min: 5, max: 1000, step: 1 },
];

let S = loadState();
let geo, layout, cov;
let refStruct = null;     // {name, lines | cell+atoms, ...}
let refCache = null;      // {key, dmin, lines}
let visibleLines = [];    // lines drawn, with tth and relative intensity
let allLines = [];        // every reachable line at this energy
let selected = null;      // index into visibleLines
let cifStruct = null;     // last CIF read
let importedPreset = null; // last xrdPlanner settings file loaded

function loadState() {
  let s = null;
  try {
    const h = location.hash.match(/s=([^&]+)/);
    if (h) s = JSON.parse(decodeURIComponent(escape(atob(h[1]))));
  } catch { s = null; }
  if (!s) try { s = JSON.parse(localStorage.getItem("izipowder-planner") || "null"); } catch { s = null; }
  const st = merge(structuredClone(DEFAULTS), s || {});
  // states saved before v2 had 2θ as the default unit, whose grid does not move with energy
  if (s && !s.v) { st.unit = "d"; st.v = 2; }
  return st;
}
function mergeInto(base, extra) {
  if (!extra || typeof extra !== "object") return base;
  for (const k of Object.keys(base)) {
    if (extra[k] === undefined) continue;
    if (k === "customDet") {
      base[k] = {};
      for (const [name, spec] of Object.entries(extra[k] || {})) if (validSpec(spec)) base[k][name] = spec;
    } else if (Array.isArray(base[k])) {
      if (Array.isArray(extra[k]) && extra[k].every(Number.isFinite) && (k === "bsList" || extra[k].length === base[k].length)) base[k] = extra[k].slice();
    } else if (base[k] && typeof base[k] === "object") mergeInto(base[k], extra[k]);
    else if (typeof extra[k] === typeof base[k] && (typeof extra[k] !== "number" || Number.isFinite(extra[k]))) base[k] = extra[k];
  }
  return base;
}
// defaults overlaid with a saved state, checked against what this page offers
function merge(base, extra) {
  mergeInto(base, extra);
  const dets = { ...DETECTORS, ...base.customDet };
  if (!dets[base.det]) { base.det = DEFAULTS.det; base.model = DEFAULTS.model; }
  if (!dets[base.det].size[base.model]) base.model = Object.keys(dets[base.det].size)[0];
  if (!SENSORS[base.res.sensor]) base.res.sensor = "Si";
  return base;
}
const saveState = debounce(() => {
  try { localStorage.setItem("izipowder-planner", JSON.stringify(S)); } catch { /* private mode */ }
}, 300);

// detector specs: built-in bank plus the user's own
const allDets = () => ({ ...DETECTORS, ...S.customDet });
const detSpec = (name = S.det) => allDets()[name];

function validSpec(d) {
  if (!d || typeof d !== "object") return false;
  const pos = (x) => Number.isFinite(x) && x > 0, nn = (x) => Number.isFinite(x) && x >= 0;
  if (!(pos(d.pxs) && pos(d.hmp) && pos(d.vmp) && nn(d.hgp) && nn(d.vgp) && nn(d.cbh || 0))) return false;
  const sizes = Object.values(d.size || {});
  return sizes.length > 0 && sizes.every((v) => Array.isArray(v) && v.length === 2 && v.every((n) => Number.isInteger(n) && n > 0 && n < 50));
}

function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

// ---- messages -------------------------------------------------------------------------

function message(text, kind = "ok") {
  const box = $("#messages");
  const el = document.createElement("div");
  el.className = "msg " + kind;
  el.textContent = text;
  box.prepend(el);
  while (box.children.length > 4) box.lastChild.remove();
}

// ---- controls ------------------------------------------------------------------------------

function buildControls() {
  const dt = $("#det-type");
  const ps = $("#preset");
  const byFac = {};
  PRESETS.forEach((p, i) => (byFac[p.facility] ||= []).push(`<option value="${i}">${p.beamline} · ${p.instrument}</option>`));
  ps.innerHTML = `<option value="">Free setup (no limits)</option>` +
    Object.entries(byFac).map(([f, o]) => `<optgroup label="${f}">${o.join("")}</optgroup>`).join("");
  ps.addEventListener("change", () => {
    if (ps.value === "") freeSetup();
    else if (ps.value === "custom") { if (importedPreset) applyPreset(importedPreset, "imported"); }
    else applyPreset(PRESETS[+ps.value]);
  });
  const sliders = $("#sliders");
  sliders.innerHTML = SLIDERS.map((s) => `
    <div class="slider" data-key="${s.key}">
      <div class="sl-top"><span>${s.label}</span><input type="number" step="${s.step}"></div>
      <input type="range" min="${s.min}" max="${s.max}" step="${s.step}">
    </div>`).join("");
  for (const el of sliders.querySelectorAll(".slider")) {
    const key = el.dataset.key;
    const [num, range] = el.querySelectorAll("input");
    range.addEventListener("input", () => { S[key] = +range.value; num.value = range.value; changed(); });
    num.addEventListener("change", () => {
      const v = parseFloat(num.value);
      if (!Number.isFinite(v)) { num.value = S[key]; return; }
      // typed values may go past the slider range
      S[key] = v;
      range.value = v;
      changed();
    });
  }
  $("#r-sensor").innerHTML = Object.keys(SENSORS).map((k) => `<option>${k}</option>`).join("");
  const ref = $("#ref");
  ref.innerHTML = `<option value="none">None</option>
    <optgroup label="Calibrants">${X.CALIBRANTS.map((c) => `<option value="cal:${c}">${c}</option>`).join("")}</optgroup>
    <optgroup label="Your sample"><option value="cif">From a CIF file…</option><option value="cell">Unit cell (positions only)</option></optgroup>`;

  dt.addEventListener("change", () => { S.det = dt.value; S.model = Object.keys(detSpec().size)[0]; syncControls(); changed(); });
  $("#det-model").addEventListener("change", (e) => { S.model = e.target.value; changed(); });
  $("#bs-size").addEventListener("change", (e) => { S.bs = +e.target.value; changed(); });
  $("#wl").addEventListener("change", (e) => {
    const l = parseFloat(e.target.value);
    if (l > 0) { S.energy = +(G.HC / l).toFixed(4); syncControls(); changed(); }
  });
  $("#unit").addEventListener("change", (e) => { S.unit = e.target.value; changed(); });
  $("#overlay").addEventListener("change", (e) => { S.overlay = e.target.value; changed(); });
  $("#nlines").addEventListener("change", (e) => { S.nlines = Math.max(0, Math.min(40, Math.round(+e.target.value || 0))); changed(); });
  $("#pol").addEventListener("change", (e) => { S.pol = Math.max(0, Math.min(1, +e.target.value)); changed(); });
  $("#minint").addEventListener("change", (e) => { S.minint = Math.max(0, Math.min(100, +e.target.value || 0)); changed(); });
  ref.addEventListener("change", () => { S.ref = ref.value; selected = null; setReference(); });
  for (const k of ["a", "b", "c", "al", "be", "ga"]) {
    $("#c-" + k).addEventListener("change", (e) => { S.cell[k] = +e.target.value; setReference(); });
  }
  $("#c-cen").addEventListener("change", (e) => { S.cell.cen = e.target.value; setReference(); });
  $("#r-sensor").addEventListener("change", (e) => { S.res.sensor = e.target.value; changed(); });
  for (const k of ["thick", "sample", "div", "bw"]) {
    $("#r-" + k).addEventListener("change", (e) => { S.res[k] = Math.max(0, +e.target.value || 0); changed(); });
  }
  $("#cif-input").addEventListener("change", (e) => { if (e.target.files[0]) readCif(e.target.files[0]); e.target.value = ""; });
  $("#btn-reset").addEventListener("click", () => { S = { ...structuredClone(DEFAULTS), customDet: S.customDet }; selected = null; syncControls(); setReference(); });
  $("#btn-poni").addEventListener("click", downloadPoni);
  $("#btn-lines").addEventListener("click", downloadLines);
  $("#btn-save").addEventListener("click", () => download("planner-setup.json", JSON.stringify(S, null, 2), "application/json"));
  $("#load-input").addEventListener("change", async (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    try {
      const obj = JSON.parse(await f.text());
      const xp = presetFromXrdPlanner(obj, Object.keys(allDets()));
      if (xp) {
        applyPreset(xp, f.name);
        message(`Loaded the xrdPlanner settings ${f.name} (${presetId(xp)}).`);
        if (xp.detMissing) message(`Detector "${xp.detMissing}" is not in the bank: add it with Edit detectors.`, "warn");
        return;
      }
      S = merge(structuredClone(DEFAULTS), obj);
      if (S.ref === "cif" && !cifStruct) S.ref = "none";
      syncControls(); setReference();
      message(`Loaded ${f.name}.`);
    } catch (err) { message(`Could not read ${f.name}: ${err.message}`, "err"); }
  });
  $("#btn-link").addEventListener("click", async () => {
    const st = { ...S, ref: S.ref === "cif" ? "none" : S.ref };
    const url = location.href.split("#")[0] + "#s=" + btoa(unescape(encodeURIComponent(JSON.stringify(st))));
    history.replaceState(null, "", url);
    try { await navigator.clipboard.writeText(url); message("Link copied" + (S.ref === "cif" ? " (CIF files are not part of links)." : ".")); }
    catch { message("The link is in the address bar.", "warn"); }
  });
}

function syncControls() {
  const own = Object.keys(S.customDet);
  $("#det-type").innerHTML = Object.keys(DETECTORS).filter((k) => !S.customDet[k]).map((k) => `<option>${escapeHtml(k)}</option>`).join("")
    + (own.length ? `<optgroup label="Your detectors">${own.map((k) => `<option>${escapeHtml(k)}</option>`).join("")}</optgroup>` : "");
  $("#det-type").value = S.det;
  $("#det-model").innerHTML = Object.keys(detSpec().size).map((k) => `<option>${escapeHtml(k)}</option>`).join("");
  $("#det-model").value = S.model;
  for (const el of document.querySelectorAll(".slider")) {
    const [num, range] = el.querySelectorAll("input");
    const lim = S.limits[el.dataset.key];
    if (lim) { range.min = lim[0]; range.max = lim[1]; range.disabled = lim[0] === lim[1]; }
    num.value = S[el.dataset.key];
    range.value = S[el.dataset.key];
  }
  const bs = $("#bs-size");
  const sizes = [...new Set([...S.bsList, ...(S.bs > 0 ? [S.bs] : [])])].sort((a, b) => a - b);
  bs.innerHTML = `<option value="0">None</option>` + sizes.map((v) => `<option value="${v}">${v}</option>`).join("");
  bs.value = String(S.bs > 0 ? S.bs : 0);
  const pi = PRESETS.findIndex((p) => presetId(p) === S.preset);
  $("#preset").value = pi >= 0 ? String(pi) : "";
  const ps = $("#preset");
  [...ps.options].filter((o) => o.value === "custom").forEach((o) => o.remove());
  if (pi < 0 && S.preset) {
    ps.add(new Option(S.preset + " (imported)", "custom"));
    ps.value = "custom";
  }
  $("#preset-desc").textContent = S.preset
    ? "Sliders are limited to what this instrument reaches. Type a value to go past a limit."
    : "";
  syncAbsControls();
  $("#unit").value = S.unit;
  $("#overlay").value = S.overlay;
  $("#nlines").value = S.nlines;
  $("#pol").value = S.pol;
  $("#minint").value = S.minint;
  $("#ref").value = S.ref === "cif" && !cifStruct ? "none" : S.ref;
  for (const k of ["a", "b", "c", "al", "be", "ga"]) $("#c-" + k).value = S.cell[k];
  $("#c-cen").value = S.cell.cen;
  $("#r-sensor").value = S.res.sensor;
  for (const k of ["thick", "sample", "div", "bw"]) $("#r-" + k).value = S.res[k];
}

// ---- beamline presets -------------------------------------------------------------------------

function applyPreset(p, label) {
  const dets = allDets();
  if (p.det && dets[p.det]) {
    S.det = p.det;
    S.model = dets[p.det].size[p.model] ? p.model : Object.keys(dets[p.det].size)[0];
  }
  Object.assign(S, p.set);
  S.limits = { ...structuredClone(DEFAULTS.limits), ...structuredClone(p.lim) };
  // keep the starting values inside their ranges
  for (const [k, [lo, hi]] of Object.entries(S.limits)) {
    if (lo > hi) S.limits[k] = [hi, lo];
    if (S[k] < S.limits[k][0] || S[k] > S.limits[k][1]) S.limits[k] = [Math.min(S[k], S.limits[k][0]), Math.max(S[k], S.limits[k][1])];
  }
  if (p.bsList && p.bsList.length) S.bsList = p.bsList.slice();
  if (Number.isFinite(p.pol)) S.pol = p.pol;
  if (p.sensor && SENSORS[p.sensor]) {
    S.res.sensor = p.sensor;
    S.res.thick = p.sensor === "Si" ? 1.0 : p.sensor === "CsI" ? 0.6 : 1.0;
  }
  if (p.unit) S.unit = p.unit;
  S.preset = presetId(p);
  if (label) importedPreset = p;
  syncControls();
  changed();
}

function freeSetup() {
  S.preset = "";
  S.limits = structuredClone(DEFAULTS.limits);
  for (const [k, [lo, hi]] of Object.entries(S.limits)) if (S[k] < lo || S[k] > hi) S.limits[k] = [Math.min(lo, S[k]), Math.max(hi, S[k])];
  S.bsList = structuredClone(DEFAULTS.bsList);
  syncControls();
  changed();
}

// ---- reference rings ------------------------------------------------------------------------

function setReference() {
  refCache = null;
  selected = null;
  const kind = S.ref;
  $("#ref-cell").hidden = kind !== "cell";
  $("#ref-cif").hidden = kind !== "cif";
  try {
    if (kind.startsWith("cal:")) refStruct = X.calibrant(kind.slice(4));
    else if (kind === "cell") {
      const c = S.cell;
      refStruct = { name: "Unit cell", cell: [c.a, c.b, c.c, c.al, c.be, c.ga], atoms: null, centring: c.cen };
      X.reciprocalMetric(refStruct.cell);
    } else if (kind === "cif") refStruct = cifStruct;
    else refStruct = null;
  } catch (err) {
    refStruct = null;
    message(err.message, "err");
  }
  changed();
}

async function readCif(file) {
  try {
    const s = X.structureFromCif(await file.text(), file.name);
    cifStruct = s;
    S.ref = "cif";
    $("#ref").value = "cif";
    setReference();
    message(`Read ${file.name}: ${s.name}, ${s.asym} sites, ${s.atoms.length} atoms in the cell.`);
    for (const w of s.warnings) message(w, "warn");
  } catch (err) {
    message(`Could not read ${file.name}: ${err.message}`, "err");
  }
}

// lines with d >= dmin, computed once per structure and extended when needed
function refLines(dmin) {
  if (!refStruct) return [];
  if (refStruct.lines) return refStruct.lines;
  dmin = Math.max(dmin, 0.2);
  if (refCache && refCache.dmin <= dmin * 1.0001) return refCache.lines;
  const r = X.reflections(refStruct, dmin * 0.85);
  refCache = { dmin: r.dmin, lines: r.lines, limited: r.dmin > dmin * 0.85 * 1.0001 };
  return r.lines;
}

const lp = (tth) => {
  const th = tth / 2;
  return (1 + Math.cos(tth) ** 2) / (Math.sin(th) ** 2 * Math.cos(th));
};

// ---- sensor absorption ------------------------------------------------------------------------

function muElement(el, E) {
  const t = XDATA.mu[el];
  if (!t) return 0;
  if (E <= t[0][0]) return t[0][1];
  for (let i = 0; i < t.length - 1; i++) {
    const [e0, m0] = t[i], [e1, m1] = t[i + 1];
    if (E >= e0 && E < e1) {
      if (e1 === e0) continue;
      return Math.exp(Math.log(m0) + (Math.log(m1 / m0) * Math.log(E / e0)) / Math.log(e1 / e0));
    }
  }
  return t[t.length - 1][1];
}

// linear absorption coefficient of the sensor, 1/mm
function sensorMu(name, E) {
  const s = SENSORS[name];
  let mass = 0;
  for (const [el, n] of Object.entries(s.f)) mass += n * XDATA.mass[el];
  let mu = 0;
  for (const [el, n] of Object.entries(s.f)) mu += ((n * XDATA.mass[el]) / mass) * muElement(el, E);
  return (mu * s.rho) / 10;
}

function resParams() {
  return {
    pixel: detSpec().pxs,
    mu: sensorMu(S.res.sensor, S.energy),
    thick: S.res.thick,
    sample: S.res.sample,
    div: S.res.div / 1000,
    bw: S.res.bw,
  };
}

// ---- canvas ---------------------------------------------------------------------------------------

const canvas = $("#canvas");
const ctx = canvas.getContext("2d");
let view = null; // {scale, ox, oy, cssW, cssH}
let overlayImg = null, overlayKey = "";

function css(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }

const VIRIDIS = ["#440154", "#482878", "#3e4989", "#31688e", "#26828e", "#1f9e89", "#35b779", "#6ece58", "#b5de2b", "#fde725"];
function hexRgb(h) { return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)); }
const VIR_RGB = VIRIDIS.map(hexRgb);
function cmap(t) {
  t = Math.max(0, Math.min(1, t)) * (VIR_RGB.length - 1);
  const i = Math.min(VIR_RGB.length - 2, Math.floor(t)), f = t - i;
  return VIR_RGB[i].map((c, k) => Math.round(c + (VIR_RGB[i + 1][k] - c) * f));
}
const cmapCss = (t) => `rgb(${cmap(t).join(",")})`;

function fitCanvas() {
  const wrap = $("#canvas-wrap");
  const cssW = wrap.clientWidth;
  const margin = 0.06;
  const vw = layout.width * (1 + 2 * margin), vh = layout.height * (1 + 2 * margin);
  const maxH = Math.max(320, window.innerHeight * 0.68);
  let base = cssW / vw;
  if (vh * base > maxH) base = maxH / vh;
  const cssH = Math.round(vh * base);
  const dpr = window.devicePixelRatio || 1;
  canvas.style.height = cssH + "px";
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  // zoom: centre (mm on the face) and magnification over the full view
  const layoutKey = `${S.det}|${S.model}`;
  if (zoom.key !== layoutKey) zoom = { cu: 0, cw: 0, f: 1, key: layoutKey };
  clampZoom(base, cssW, cssH);
  const scale = base * zoom.f;
  view = { base, scale, cssW, cssH, dpr, ox: cssW / 2 - zoom.cu * scale, oy: cssH / 2 + zoom.cw * scale };
  view.win = { u0: -cssW / 2 / scale + zoom.cu, u1: cssW / 2 / scale + zoom.cu, w0: zoom.cw - cssH / 2 / scale, w1: zoom.cw + cssH / 2 / scale };
  $("#zoom-level").textContent = zoom.f > 1.001 ? `×${zoom.f < 10 ? zoom.f.toFixed(1) : Math.round(zoom.f)}` : "";
  $("#zoom-fit").disabled = zoom.f <= 1.001;
}

// ---- zoom and pan --------------------------------------------------------------------------------

let zoom = { cu: 0, cw: 0, f: 1, key: "" };
const ZOOM_MAX = 400;

// keep the zoom inside sensible limits and the view over the detector
function clampZoom(base, cssW, cssH) {
  zoom.f = Math.max(1, Math.min(ZOOM_MAX, zoom.f));
  if (zoom.f <= 1.0001) { zoom.cu = 0; zoom.cw = 0; zoom.f = 1; return; }
  const scale = base * zoom.f;
  const hu = Math.max(0, layout.width * 0.56 - cssW / 2 / scale), hw = Math.max(0, layout.height * 0.56 - cssH / 2 / scale);
  zoom.cu = Math.max(-hu, Math.min(hu, zoom.cu));
  zoom.cw = Math.max(-hw, Math.min(hw, zoom.cw));
}

// zoom by a factor, keeping the face point under (x, y) in place
function zoomAt(factor, x = view.cssW / 2, y = view.cssH / 2) {
  const [u, w] = toMm(x, y);
  zoom.f = Math.max(1, Math.min(ZOOM_MAX, zoom.f * factor));
  const scale = view.base * zoom.f;
  zoom.cu = u - (x - view.cssW / 2) / scale;
  zoom.cw = w + (y - view.cssH / 2) / scale;
  render();
}

function zoomToRect(x0, y0, x1, y1) {
  const [ua, wa] = toMm(Math.min(x0, x1), Math.min(y0, y1));
  const [ub, wb] = toMm(Math.max(x0, x1), Math.max(y0, y1));
  zoom.cu = (ua + ub) / 2;
  zoom.cw = (wa + wb) / 2;
  zoom.f = Math.min(ZOOM_MAX, Math.min(view.cssW / ((ub - ua) * view.base), view.cssH / ((wa - wb) * view.base)));
  render();
}

function zoomFit() { zoom.f = 1; zoom.cu = 0; zoom.cw = 0; render(); }

const toPx = (u, w) => [view.ox + u * view.scale, view.oy - w * view.scale];
const toMm = (x, y) => [(x - view.ox) / view.scale, (view.oy - y) / view.scale];

function draw() {
  fitCanvas();
  const dark = matchMedia("(prefers-color-scheme: dark)").matches;
  const c = ctx;
  c.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  c.clearRect(0, 0, view.cssW, view.cssH);
  c.fillStyle = dark ? "#0b0d10" : "#ffffff";
  c.fillRect(0, 0, view.cssW, view.cssH);

  const [x0, y0] = toPx(-layout.width / 2, layout.height / 2);
  const dw = layout.width * view.scale, dh = layout.height * view.scale;

  // modules
  c.fillStyle = dark ? "rgba(238,238,238,0.09)" : "rgba(64,64,64,0.10)";
  c.strokeStyle = dark ? "rgba(238,238,238,0.45)" : "rgba(64,64,64,0.55)";
  c.lineWidth = 1;
  for (const m of layout.modules) {
    const [mx, my] = toPx(m.u, m.w + m.dw);
    c.fillRect(mx, my, m.du * view.scale, m.dw * view.scale);
    c.strokeRect(mx + 0.5, my + 0.5, m.du * view.scale - 1, m.dw * view.scale - 1);
  }

  // overlay map
  if (S.overlay !== "none") {
    const img = overlayImage();
    const [ix, iy] = toPx(img.b.u0, img.b.w1);
    c.save();
    // only where there is sensor: modules, not the gaps between them
    c.beginPath();
    for (const m of layout.modules) {
      const [mx, my] = toPx(m.u, m.w + m.dw);
      c.rect(mx, my, m.du * view.scale, m.dw * view.scale);
    }
    c.clip();
    c.globalAlpha = 0.78;
    c.imageSmoothingEnabled = true;
    c.drawImage(img.canvas, ix, iy, (img.b.u1 - img.b.u0) * view.scale, (img.b.w1 - img.b.w0) * view.scale);
    c.restore();
  }

  const clipRect = () => { c.beginPath(); c.rect(0, 0, view.cssW, view.cssH); c.clip(); };
  c.save();
  clipRect();

  // beamstop shadow
  if (S.bs > 0 && S.bsdist > 0) {
    // the shadow is a cone around the beam; its edge is a ring at 2theta = atan(r / distance)
    const { segs, closed } = G.conic(geo, Math.atan(S.bs / 2 / S.bsdist), layout, 360);
    if (segs.length) {
      c.fillStyle = "rgba(255,0,0,0.35)";
      c.strokeStyle = "#ff0000";
      c.lineWidth = 1.5;
      for (const s of segs) {
        c.beginPath();
        s.forEach(([u, w], i) => { const [x, y] = toPx(u, w); i ? c.lineTo(x, y) : c.moveTo(x, y); });
        if (closed) { c.closePath(); c.fill(); }
        c.stroke();
      }
    }
  }

  // reference rings
  for (let i = 0; i < visibleLines.length; i++) {
    const L = visibleLines[i];
    if (i === selected) continue;
    c.strokeStyle = dark ? "rgba(200,200,200,0.55)" : "rgba(120,120,120,0.55)";
    c.lineWidth = 0.6 + 2.4 * L.rel;
    strokeConic(L.tth);
  }

  // resolution rings with labels
  const rings = gridRings();
  const labels = [];
  rings.forEach((r, i) => {
    const col = cmapCss(rings.length > 1 ? 0.1 + (0.85 * i) / (rings.length - 1) : 0.5);
    c.strokeStyle = col;
    // with a sample shown, the grid steps back so the sample's rings stand out
    c.lineWidth = refStruct ? 1.2 : 2;
    c.setLineDash(refStruct ? [6, 4] : []);
    const segs = strokeConic(r.tth);
    c.setLineDash([]);
    const lab = labelPoint(segs);
    if (lab) labels.push({ ...lab, text: r.label, col });
  });

  // selected reference ring on top
  if (selected !== null && visibleLines[selected]) {
    c.strokeStyle = "#ff3b30";
    c.lineWidth = 3;
    strokeConic(visibleLines[selected].tth);
  }

  // labels
  c.font = "600 12px system-ui, sans-serif";
  c.textAlign = "center";
  c.textBaseline = "middle";
  for (const l of labels) {
    const tw = c.measureText(l.text).width + 10;
    c.fillStyle = dark ? "rgba(0,0,0,0.75)" : "rgba(255,255,255,0.85)";
    roundRect(c, l.x - tw / 2, l.y - 9, tw, 18, 5);
    c.fill();
    c.fillStyle = dark ? "#e7eaee" : "#1b1f24";
    c.fillText(l.text, l.x, l.y + 0.5);
  }

  // beam centre and PONI
  if (geo.beam) {
    const [bx, by] = toPx(geo.beam.u, geo.beam.w);
    c.strokeStyle = dark ? "#ffffff" : "#000000";
    c.lineWidth = 1.5;
    c.beginPath(); c.arc(bx, by, 4, 0, 2 * Math.PI); c.stroke();
  }
  const [px, py] = toPx(geo.poni.u, geo.poni.w);
  c.strokeStyle = "#e11d48";
  c.lineWidth = 1.5;
  c.beginPath(); c.moveTo(px - 5, py - 5); c.lineTo(px + 5, py + 5); c.moveTo(px + 5, py - 5); c.lineTo(px - 5, py + 5); c.stroke();
  c.restore();

  // detector frame
  c.strokeStyle = dark ? "rgba(238,238,238,0.7)" : "rgba(64,64,64,0.8)";
  c.lineWidth = 1;
  c.strokeRect(x0, y0, dw, dh);
}

function roundRect(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}

function strokeConic(tth) {
  const { segs } = G.conic(geo, tth, layout, Math.round(540 * Math.min(16, Math.sqrt(zoom.f) * 2)));
  for (const s of segs) {
    ctx.beginPath();
    s.forEach(([u, w], i) => { const [x, y] = toPx(u, w); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.stroke();
  }
  return segs;
}

// label at the top-most point of the ring that lies on the detector
function labelPoint(segs) {
  const W = layout.width / 2, H = layout.height / 2, win = view.win;
  const mu = 30 / view.scale, mw = 12 / view.scale; // keep labels clear of the edges (px -> mm)
  const u0 = Math.max(-W * 0.97, win.u0 + mu), u1 = Math.min(W * 0.97, win.u1 - mu);
  const w0 = Math.max(-H * 0.96, win.w0 + mw), w1 = Math.min(H * 0.96, win.w1 - mw);
  let best = null;
  for (const s of segs) for (const [u, w] of s) {
    if (u < u0 || u > u1 || w < w0 || w > w1) continue;
    if (!best || w > best.w) best = { u, w };
  }
  if (!best) return null;
  const [x, y] = toPx(best.u, best.w);
  return { x, y };
}

// ---- grid rings ------------------------------------------------------------------------------------

function niceStep(raw) {
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / p;
  return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p;
}
function fmt(x, digits = 4) {
  if (!Number.isFinite(x)) return "–";
  const a = Math.abs(x);
  if (a >= 1000) return x.toFixed(0);
  return String(+x.toPrecision(digits));
}

const D_MANTISSA = [1, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.8, 2, 2.2, 2.5, 2.8, 3, 3.5, 4, 4.5, 5, 6, 7, 8, 9, 10];
function roundD(d) {
  const p = Math.pow(10, Math.floor(Math.log10(d)));
  const m = d / p;
  let best = D_MANTISSA[0];
  for (const x of D_MANTISSA) if (Math.abs(Math.log(x / m)) < Math.abs(Math.log(best / m))) best = x;
  return +(best * p).toPrecision(3);
}

function gridRings() {
  if (S.nlines <= 0) return [];
  const U = G.UNITS[S.unit];
  const lam = geo.lambda;
  const tmax = cov.max;
  if (!(tmax > 0)) return [];
  const tmin = Math.max(cov.min, 0.2 * DEG, S.bs > 0 ? Math.atan(S.bs / 2 / S.bsdist) : 0);
  const out = [];
  if (S.unit === "d") {
    // Fixed d-spacings from a list of round values, picked to spread evenly in
    // 2θ. They are the same d values at every energy, so the rings move on the
    // detector when the energy or the geometry changes.
    const seen = new Set();
    for (let i = 1; i <= S.nlines; i++) {
      const t = tmin + ((tmax - tmin) * i) / S.nlines;
      const d = roundD(U.from(t, lam));
      if (seen.has(d)) continue;
      seen.add(d);
      const tt = U.to(d, lam);
      if (tt > 0 && tt <= tmax * 1.0001) out.push({ tth: tt, label: fmt(d) + " Å" });
    }
    return out;
  }
  const a = U.from(tmin, lam), b = U.from(tmax, lam);
  const step = niceStep((b - a) / S.nlines);
  for (let v = Math.ceil(a / step) * step; v <= b + 1e-9; v += step) {
    if (v <= 0) continue;
    const t = U.to(v, lam);
    if (!(t > 0)) continue;
    const label = S.unit === "tth" ? fmt(v) + "°" : fmt(v) + " Å⁻¹";
    out.push({ tth: t, label });
  }
  return out;
}

// ---- overlay map -----------------------------------------------------------------------------------

function overlayImage() {
  const res = resParams();
  // the part of the detector in view; the colour scale spans what is visible
  const W = layout.width / 2, H = layout.height / 2, win = view.win;
  const b = { u0: Math.max(-W, win.u0), u1: Math.min(W, win.u1), w0: Math.max(-H, win.w0), w1: Math.min(H, win.w1) };
  if (!(b.u1 > b.u0 && b.w1 > b.w0)) { b.u0 = -W; b.u1 = W; b.w0 = -H; b.w1 = H; }
  const key = JSON.stringify([S.overlay, S.pol, S.energy, S.dist, S.rota, S.tilt, S.xoff, S.yoff, S.det, S.model, res,
    [b.u0, b.u1, b.w0, b.w1].map((x) => x.toFixed(3))]);
  if (overlayImg && key === overlayKey) return overlayImg;
  const N = 220;
  const bw = b.u1 - b.u0, bh = b.w1 - b.w0;
  const nx = bw >= bh ? N : Math.max(8, Math.round((N * bw) / bh));
  const ny = bw >= bh ? Math.max(8, Math.round((N * bh) / bw)) : N;
  const vals = new Float64Array(nx * ny);
  let lo = Infinity, hi = -Infinity;
  for (let j = 0; j < ny; j++) {
    const w = b.w1 - ((j + 0.5) / ny) * bh;
    for (let i = 0; i < nx; i++) {
      const u = b.u0 + ((i + 0.5) / nx) * bw;
      let v;
      if (S.overlay === "fwhm") v = G.fwhmAt(geo, res, u, w).total / DEG;
      else {
        const a = G.anglesAt(geo, u, w);
        if (S.overlay === "pol") v = G.polarisation(a.v, S.pol);
        else if (S.overlay === "sa") v = G.solidAngle(geo, a.v);
        else v = a.tth / DEG;
      }
      vals[j * nx + i] = v;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  const cv = document.createElement("canvas");
  cv.width = nx; cv.height = ny;
  const g = cv.getContext("2d");
  const im = g.createImageData(nx, ny);
  const span = hi - lo || 1;
  for (let k = 0; k < vals.length; k++) {
    const [r, gg, b] = cmap((vals[k] - lo) / span);
    im.data.set([r, gg, b, 255], k * 4);
  }
  g.putImageData(im, 0, 0);
  overlayImg = { canvas: cv, lo, hi, b };
  overlayKey = key;
  return overlayImg;
}

function updateColorbar() {
  const cb = $("#colorbar");
  if (S.overlay === "none") { cb.hidden = true; return; }
  const img = overlayImage();
  cb.hidden = false;
  const names = { pol: "Polarisation", sa: "Solid angle", fwhm: "FWHM (° 2θ)", tth: "2θ (°)" };
  $("#cb-label").textContent = names[S.overlay];
  $("#cb-min").textContent = fmt(img.lo, 3);
  $("#cb-max").textContent = fmt(img.hi, 3);
  $("#cb-grad").style.background = `linear-gradient(90deg, ${VIRIDIS.join(",")})`;
}

// ---- hover and picking -----------------------------------------------------------------------------

function pointerInfo(ev) {
  const r = canvas.getBoundingClientRect();
  const [u, w] = toMm(ev.clientX - r.left, ev.clientY - r.top);
  return { u, w, x: ev.clientX - r.left, y: ev.clientY - r.top };
}

canvas.addEventListener("mousemove", (ev) => {
  if (!view) return;
  const { u, w } = pointerInfo(ev);
  const hv = $("#hover");
  if (Math.abs(u) > layout.width / 2 || Math.abs(w) > layout.height / 2) { hv.hidden = true; return; }
  const a = G.anglesAt(geo, u, w);
  const lam = geo.lambda;
  const fw = G.fwhmAt(geo, resParams(), u, w);
  const px = Math.floor((u + layout.width / 2) / layout.pixel), py = Math.floor((layout.height / 2 - w) / layout.pixel);
  hv.hidden = false;
  hv.textContent = [
    `2θ     ${(a.tth / DEG).toFixed(3)}°`,
    `d      ${fmt(G.UNITS.d.from(a.tth, lam), 5)} Å`,
    `q      ${fmt(G.UNITS.q.from(a.tth, lam), 5)} Å⁻¹`,
    `χ      ${(a.chi / DEG).toFixed(1)}°`,
    `L      ${a.L.toFixed(1)} mm`,
    `pixel  ${px}, ${py}`,
    `P      ${G.polarisation(a.v, S.pol).toFixed(3)}`,
    `Ω      ${G.solidAngle(geo, a.v).toFixed(3)}`,
    `FWHM   ${(fw.total / DEG).toFixed(4)}°`,
  ].join("\n");
  // keep the box away from the pointer
  const left = pointerInfo(ev).x < view.cssW / 2;
  hv.style.left = left ? "auto" : "8px";
  hv.style.right = left ? "8px" : "auto";
});
canvas.addEventListener("mouseleave", () => { $("#hover").hidden = true; });

let drag = null;       // {x, y, pan, moved, cu, cw}
let justDragged = false;
canvas.addEventListener("mousedown", (ev) => {
  if (ev.button !== 0 || !view) return;
  const p = pointerInfo(ev);
  drag = { x: p.x, y: p.y, pan: ev.shiftKey || ev.button === 1, moved: false, cu: zoom.cu, cw: zoom.cw };
  ev.preventDefault();
});
window.addEventListener("mousemove", (ev) => {
  if (!drag) return;
  const r = canvas.getBoundingClientRect();
  const x = Math.max(0, Math.min(view.cssW, ev.clientX - r.left)), y = Math.max(0, Math.min(view.cssH, ev.clientY - r.top));
  if (!drag.moved && Math.hypot(x - drag.x, y - drag.y) < 5) return;
  drag.moved = true;
  if (drag.pan) {
    zoom.cu = drag.cu - (x - drag.x) / view.scale;
    zoom.cw = drag.cw + (y - drag.y) / view.scale;
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; render(); });
    return;
  }
  const sel = $("#zoom-rect");
  sel.hidden = false;
  Object.assign(sel.style, { left: Math.min(x, drag.x) + "px", top: Math.min(y, drag.y) + "px", width: Math.abs(x - drag.x) + "px", height: Math.abs(y - drag.y) + "px" });
  drag.x1 = x; drag.y1 = y;
});
window.addEventListener("mouseup", () => {
  if (!drag) return;
  const d = drag;
  drag = null;
  $("#zoom-rect").hidden = true;
  if (!d.moved) return;
  justDragged = true;
  setTimeout(() => { justDragged = false; }, 0);
  if (!d.pan && Math.abs(d.x1 - d.x) > 6 && Math.abs(d.y1 - d.y) > 6) zoomToRect(d.x, d.y, d.x1, d.y1);
});
canvas.addEventListener("wheel", (ev) => {
  // ctrl + wheel (and trackpad pinch) zooms; plain wheel scrolls the page
  if (!ev.ctrlKey && !ev.metaKey) return;
  ev.preventDefault();
  const p = pointerInfo(ev);
  zoomAt(Math.exp(-ev.deltaY * 0.0025), p.x, p.y);
}, { passive: false });
canvas.addEventListener("dblclick", (ev) => {
  const p = pointerInfo(ev);
  if (ev.shiftKey || ev.altKey) zoomAt(0.5, p.x, p.y);
  else zoomAt(2, p.x, p.y);
});
$("#zoom-in").addEventListener("click", () => zoomAt(2));
$("#zoom-out").addEventListener("click", () => zoomAt(0.5));
$("#zoom-fit").addEventListener("click", zoomFit);
window.addEventListener("keydown", (ev) => {
  if (ev.target.closest("input, select, textarea, dialog")) return;
  if (ev.key === "+" || ev.key === "=") zoomAt(1.5);
  else if (ev.key === "-") zoomAt(1 / 1.5);
  else if (ev.key === "0") zoomFit();
});

canvas.addEventListener("click", (ev) => {
  if (justDragged || !visibleLines.length) return;
  const { u, w } = pointerInfo(ev);
  const t = G.tthAt(geo, u, w);
  const g = Math.hypot(G.tthAt(geo, u + 0.05, w) - G.tthAt(geo, u - 0.05, w), G.tthAt(geo, u, w + 0.05) - G.tthAt(geo, u, w - 0.05)) / 0.1;
  let best = null, bestPx = 12;
  visibleLines.forEach((L, i) => {
    const dpx = (Math.abs(L.tth - t) / g) * view.scale;
    if (dpx < bestPx) { bestPx = dpx; best = i; }
  });
  selected = best;
  render();
});

// drop a CIF (or a saved setup) on the detector
const wrap = $("#canvas-wrap");
["dragenter", "dragover"].forEach((t) => wrap.addEventListener(t, (e) => { e.preventDefault(); wrap.classList.add("over"); }));
["dragleave", "drop"].forEach((t) => wrap.addEventListener(t, () => wrap.classList.remove("over")));
wrap.addEventListener("drop", (e) => {
  e.preventDefault();
  const f = e.dataTransfer.files[0];
  if (f) readCif(f);
});
document.addEventListener("dragover", (e) => e.preventDefault());
document.addEventListener("drop", (e) => { if (!wrap.contains(e.target)) e.preventDefault(); });

// ---- summary, reference info, resolution info ------------------------------------------------------

function kv(label, value, warn) {
  return `<div class="kv${warn ? " warn" : ""}"><span>${label}</span><b>${value}</b></div>`;
}

function renderSummary() {
  const lam = geo.lambda;
  const d = (t) => (t > 0 ? fmt(G.UNITS.d.from(t, lam), 4) + " Å" : "–");
  const px = (u, w) => `${Math.round((u + layout.width / 2) / layout.pixel)}, ${Math.round((layout.height / 2 - w) / layout.pixel)}`;
  const parts = [
    kv("Wavelength", lam.toFixed(5) + " Å"),
    kv("Detector size", `${layout.width.toFixed(1)} × ${layout.height.toFixed(1)} mm`),
    kv("Highest 2θ (corner)", (cov.max / DEG).toFixed(2) + "°"),
    kv("Best resolution d<sub>min</sub>", d(cov.max)),
    kv("Full rings up to", cov.beamInside ? `${(cov.minFull / DEG).toFixed(2)}° (${d(cov.minFull)})` : "beam off the detector", !cov.beamInside),
    kv("Beam centre (px)", geo.beam ? px(geo.beam.u, geo.beam.w) : "–"),
    kv("PONI (px)", px(geo.poni.u, geo.poni.w)),
  ];
  if (S.bs > 0) {
    const t = Math.atan(S.bs / 2 / S.bsdist);
    parts.push(kv("Beamstop shadow to", `${(t / DEG).toFixed(2)}° (${d(t)})`));
  }
  if (Math.abs(S.rota + S.tilt) >= 85) parts.push(kv("Geometry", "rotation + tilt must stay below 90°", true));
  $("#summary").innerHTML = parts.join("");
}

function computeVisibleLines() {
  visibleLines = [];
  const btn = $("#btn-lines");
  if (!refStruct) { btn.disabled = true; return; }
  const lam = geo.lambda;
  const dDet = lam / (2 * Math.sin(Math.max(cov.max, 1e-3) / 2));
  const lines = refLines(dDet);
  const all = [];
  for (const L of lines) {
    const st = lam / (2 * L.d);
    if (st >= 1) continue;
    const tth = 2 * Math.asin(st);
    const I = refStruct.atoms || refStruct.lines ? L.F2 * lp(tth) : 1;
    all.push({ ...L, tth, I });
  }
  const inRange = all.filter((L) => L.tth <= cov.max);
  const max = Math.max(1e-30, ...inRange.map((L) => L.I));
  for (const L of all) L.rel = L.I / max;
  visibleLines = inRange.filter((L) => L.rel * 100 >= S.minint).slice(0, 400);
  allLines = all;
  btn.disabled = !all.length;
}
function hklText(h) { return h.map((x) => (x < 0 ? `${-x}\u0304` : String(x))).join(" "); }

function renderRefInfo() {
  const box = $("#ref-info");
  $("#minint-wrap").hidden = !refStruct || !(refStruct.atoms || refStruct.lines);
  if (!refStruct) { box.innerHTML = S.ref === "cif" ? `<p class="muted">No CIF loaded yet.</p>` : ""; return; }
  const lam = geo.lambda;
  const rows = [];
  if (refStruct.cell) {
    const c = refStruct.cell;
    rows.push(`<tr><td>Cell</td><td>${c.slice(0, 3).map((x) => fmt(x, 6)).join(", ")} Å</td></tr>`);
    if (c.slice(3).some((x) => x !== 90)) rows.push(`<tr><td>Angles</td><td>${c.slice(3).map((x) => fmt(x, 5)).join(", ")}°</td></tr>`);
  }
  if (refStruct.spaceGroup) rows.push(`<tr><td>Space group</td><td>${escapeHtml(refStruct.spaceGroup)}</td></tr>`);
  if (refStruct.note) rows.push(`<tr><td>Reference</td><td>${refStruct.note}</td></tr>`);
  rows.push(`<tr><td>Rings on the detector</td><td>${visibleLines.length}</td></tr>`);
  if (visibleLines.length) {
    const first = visibleLines[0];
    rows.push(`<tr><td>First ring</td><td>${hklText(first.hkl)} · ${(first.tth / DEG).toFixed(3)}°</td></tr>`);
  }
  if (refCache && refCache.limited) rows.push(`<tr><td colspan="2" class="warn">Large cell: reflections calculated down to d = ${fmt(refCache.dmin, 3)} Å only.</td></tr>`);
  let sel = "";
  if (selected !== null && visibleLines[selected]) {
    const L = visibleLines[selected];
    sel = `<div class="sel"><b>hkl ${hklText(L.hkl)}</b><br>d = ${fmt(L.d, 6)} Å · 2θ = ${(L.tth / DEG).toFixed(3)}° · q = ${fmt((4 * Math.PI * Math.sin(L.tth / 2)) / lam, 5)} Å⁻¹<br>multiplicity ${L.mult}${refStruct.atoms ? ` · I = ${(L.rel * 100).toFixed(1)} %` : ""}</div>`;
  } else if (visibleLines.length) sel = `<p class="muted">Click a grey ring to see its hkl.</p>`;
  box.innerHTML = `<table>${rows.join("")}</table>${sel}`;
}

function escapeHtml(s) { return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }

// FWHM averaged over the part of a ring on the detector
function ringFwhm(tth, res) {
  const s = Math.sin(tth), c = Math.cos(tth);
  const W = layout.width / 2, H = layout.height / 2;
  let sum = 0, n = 0;
  for (let i = 0; i < 90; i++) {
    const phi = (i / 90) * 2 * Math.PI;
    const p = G.project(geo, [s * Math.cos(phi), s * Math.sin(phi), c]);
    if (!p || Math.abs(p.u) > W || Math.abs(p.w) > H) continue;
    sum += G.fwhmAt(geo, res, p.u, p.w).total;
    n++;
  }
  if (n) return sum / n;
  // ring off the detector: evaluate where it would cross the detector's vertical axis
  const p = G.project(geo, [0, s, c]);
  return p ? G.fwhmAt(geo, res, p.u, p.w).total : NaN;
}

function renderResInfo() {
  const res = resParams();
  const at = cov.argmax ? G.fwhmAt(geo, res, cov.argmax.u, cov.argmax.w) : null;
  const ctr = cov.beamInside ? G.fwhmAt(geo, res, geo.beam.u + 1, geo.beam.w) : null;
  const deg = (x) => (x / DEG).toFixed(4) + "°";
  const rows = [`<tr><td>Sensor absorption length</td><td>${res.mu > 0 ? fmt(1 / res.mu, 3) + " mm" : "–"}</td></tr>`];
  if (ctr) rows.push(`<tr><td>FWHM near the beam</td><td>${deg(ctr.total)}</td></tr>`);
  if (at) {
    rows.push(`<tr><td>FWHM at the corner (${(at.tth / DEG).toFixed(1)}°)</td><td>${deg(at.total)}</td></tr>`);
    rows.push(`<tr><td class="muted">pixel / parallax</td><td>${deg(at.pix)} / ${deg(at.par)}</td></tr>`);
    rows.push(`<tr><td class="muted">sample / divergence / bandwidth</td><td>${deg(at.samp)} / ${deg(at.div)} / ${deg(at.bw)}</td></tr>`);
  }
  // Caglioti (Thompson-Cox-Hastings Gaussian) fit: H^2 = U tan^2θ + V tanθ + W
  const pts = [];
  const tmin = Math.max(cov.min, 1 * DEG);
  for (let i = 0; i <= 24; i++) {
    const t = tmin + ((cov.max - tmin) * i) / 24;
    const H = ringFwhm(t, res) / DEG;
    if (Number.isFinite(H)) pts.push([Math.tan(t / 2), H * H]);
  }
  const uvw = fitQuadratic(pts);
  if (uvw) rows.push(`<tr><td>Caglioti U, V, W (deg²)</td><td>${uvw.map((x) => x.toExponential(2)).join(", ")}</td></tr>`);
  $("#res-info").innerHTML = `<table>${rows.join("")}</table>`;
}

function fitQuadratic(pts) {
  if (pts.length < 4) return null;
  // least squares for y = U x^2 + V x + W
  const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0];
  for (const [x, y] of pts) {
    const r = [x * x, x, 1];
    for (let i = 0; i < 3; i++) { b[i] += r[i] * y; for (let j = 0; j < 3; j++) A[i][j] += r[i] * r[j]; }
  }
  try {
    const inv = (m) => {
      const [[a, bb, c], [d, e, f], [g, h, i]] = m;
      const det = a * (e * i - f * h) - bb * (d * i - f * g) + c * (d * h - e * g);
      if (Math.abs(det) < 1e-30) throw 0;
      return [
        [(e * i - f * h) / det, (c * h - bb * i) / det, (bb * f - c * e) / det],
        [(f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det],
        [(d * h - e * g) / det, (bb * g - a * h) / det, (a * e - bb * d) / det],
      ];
    };
    const M = inv(A);
    return M.map((row) => row[0] * b[0] + row[1] * b[1] + row[2] * b[2]);
  } catch { return null; }
}

// ---- powder pattern ----------------------------------------------------------------------------

function renderPxrd() {
  const wrapEl = $("#pxrd-wrap");
  const show = !!refStruct && allLines.length > 0 && window.Plotly;
  wrapEl.hidden = !show;
  if (!show) return;
  const res = resParams();
  const lam = geo.lambda;
  const U = G.UNITS[S.unit];
  const tmax = Math.min(Math.PI * 0.999, cov.max * 1.15);
  const lines = allLines.filter((L) => L.tth <= tmax);
  const hasI = !!(refStruct.atoms || refStruct.lines);
  // peak widths along the rings
  const widths = lines.map((L) => ringFwhm(L.tth, res));
  const n = 4000;
  const t0 = 0.3 * DEG;
  const xs = [], ys = [];
  for (let i = 0; i <= n; i++) {
    const t = t0 + ((tmax - t0) * i) / n;
    let y = 0;
    for (let k = 0; k < lines.length; k++) {
      const w = widths[k] > 0 ? widths[k] : 0.01 * DEG;
      const z = (t - lines[k].tth) / (w / 2.3548);
      if (z * z < 30) y += (hasI ? lines[k].rel : 1) * Math.exp(-0.5 * z * z);
    }
    xs.push(U.from(t, lam));
    ys.push(y);
  }
  const ymax = Math.max(1e-9, ...ys);
  const dark = matchMedia("(prefers-color-scheme: dark)").matches;
  const text = css("--text"), line = css("--line"), accent = css("--accent");
  const xFull = cov.beamInside ? U.from(cov.minFull, lam) : null;
  const xMax = U.from(cov.max, lam);
  const xMin = U.from(Math.max(cov.min, t0), lam);
  const shapes = [{ type: "rect", xref: "x", yref: "paper", x0: xMin, x1: xMax, y0: 0, y1: 1, fillcolor: accent, opacity: 0.07, line: { width: 0 } }];
  if (xFull) shapes.push({ type: "rect", xref: "x", yref: "paper", x0: xMin, x1: xFull, y0: 0, y1: 1, fillcolor: accent, opacity: 0.08, line: { width: 0 } });
  const traces = [
    { x: xs, y: ys.map((y) => (100 * y) / ymax), mode: "lines", line: { color: accent, width: 1.4 }, hoverinfo: "skip", name: "pattern" },
    {
      x: lines.map((L) => U.from(L.tth, lam)), y: lines.map(() => -3),
      mode: "markers", marker: { symbol: "line-ns-open", size: 9, color: dark ? "#9aa3ae" : "#5d6673" },
      text: lines.map((L, k) => `hkl ${L.hkl.join(" ")}<br>d = ${fmt(L.d, 6)} Å<br>2θ = ${(L.tth / DEG).toFixed(3)}°<br>FWHM = ${(widths[k] / DEG).toFixed(4)}°${hasI ? `<br>I = ${(100 * L.rel).toFixed(1)} %` : ""}`),
      hovertemplate: "%{text}<extra></extra>", name: "reflections",
    },
  ];
  const unitTitle = { tth: "2θ (°)", d: "d (Å)", q: "q (Å⁻¹)", s: "sinθ/λ (Å⁻¹)" }[S.unit];
  Plotly.react("pxrd", traces, {
    margin: { l: 48, r: 12, t: 8, b: 40 },
    paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)",
    font: { color: text, size: 12 },
    xaxis: S.unit === "d"
      // d runs to infinity at low angle: show from just past the largest d-spacing down to the smallest
      ? { title: { text: unitTitle }, gridcolor: line, zeroline: false, autorange: false,
          range: [Math.min(U.from(t0, lam), Math.max(...lines.map((L) => L.d)) * 1.15), U.from(tmax, lam)] }
      : { title: { text: unitTitle }, gridcolor: line, zeroline: false, autorange: true },
    yaxis: { title: { text: "Intensity (%)" }, gridcolor: line, zeroline: false, range: [-8, 105] },
    showlegend: false, shapes,
  }, { displaylogo: false, responsive: true });
  $("#pxrd-note").textContent = cov.beamInside
    ? "Shaded: on the detector (darker: complete rings). Widths from the resolution estimate."
    : "Shaded: on the detector. Widths from the resolution estimate.";
}

// ---- downloads -------------------------------------------------------------------------------------

function download(name, text, type = "text/plain") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function downloadPoni() {
  const p = G.pyfaiPoni(geo, layout);
  const det = detSpec();
  const text = [
    "# Nota: C-Order, 1 refers to the Y axis, 2 to the X axis",
    `# Calibration planned with iZiPowder (${S.det} ${S.model}, ${S.energy} keV) on ${new Date().toISOString().slice(0, 10)}`,
    "poni_version: 2.1",
    `Detector: Detector`,
    `Detector_config: {"pixel1": ${det.pxs / 1000}, "pixel2": ${det.pxs / 1000}, "max_shape": [${layout.pixelsY}, ${layout.pixelsX}], "orientation": 3}`,
    `Distance: ${p.dist}`,
    `Poni1: ${p.poni1}`,
    `Poni2: ${p.poni2}`,
    `Rot1: ${p.rot1}`,
    `Rot2: ${p.rot2}`,
    `Rot3: ${p.rot3}`,
    `Wavelength: ${p.wavelength}`,
    "",
  ].join("\n");
  download(`${S.det}_${S.model}_${S.dist}mm_${S.energy}keV.poni`.replace(/\s+/g, "-"), text);
}

function downloadLines() {
  const lam = geo.lambda;
  const rows = ["h,k,l,d_A,two_theta_deg,q_invA,multiplicity,rel_intensity_pct,on_detector"];
  for (const L of allLines) {
    rows.push([...L.hkl, L.d.toFixed(6), (L.tth / DEG).toFixed(4), ((4 * Math.PI * Math.sin(L.tth / 2)) / lam).toFixed(5),
      L.mult, (100 * L.rel).toFixed(2), L.tth <= cov.max ? "yes" : "no"].join(","));
  }
  download(`rings_${(refStruct.name || "sample").replace(/[^\w.-]+/g, "_")}_${S.energy}keV.csv`, rows.join("\n") + "\n", "text/csv");
}

// ---- absorption, transmission and fluorescence -------------------------------------------------

function syncAbsControls() {
  $("#abs-src").value = S.abs.src;
  $("#abs-formula").value = S.abs.formula;
  $("#abs-density").value = S.abs.density > 0 ? S.abs.density : "";
  $("#abs-thick").value = S.abs.thick;
  $("#abs-pack").value = S.abs.pack;
  $("#abs-thr").value = S.abs.thr;
  $("#abs-formula-wrap").hidden = S.abs.src !== "formula";
}

function bindAbsControls() {
  $("#abs-src").addEventListener("change", (e) => { S.abs.src = e.target.value; syncAbsControls(); changed(); });
  $("#abs-formula").addEventListener("change", (e) => { S.abs.formula = e.target.value.trim(); changed(); });
  $("#abs-density").addEventListener("change", (e) => { S.abs.density = Math.max(0, +e.target.value || 0); changed(); });
  $("#abs-thick").addEventListener("change", (e) => { S.abs.thick = Math.max(0, +e.target.value || 0); changed(); });
  $("#abs-pack").addEventListener("change", (e) => { S.abs.pack = Math.max(0, Math.min(1, +e.target.value || 0)); changed(); });
  $("#abs-thr").addEventListener("change", (e) => { S.abs.thr = Math.max(0, Math.min(100, +e.target.value || 0)); changed(); });
}

// composition and density of the sample in the absorption section
function absSample() {
  if (S.abs.src === "formula") {
    if (!S.abs.formula) return { err: "Enter a chemical formula, such as Fe2O3, and its density." };
    let comp;
    try { comp = A.parseFormula(S.abs.formula); } catch (e) { return { err: e.message }; }
    if (!(S.abs.density > 0)) return { err: "Enter the density of the material (g/cm³)." , comp };
    return { comp, density: S.abs.density, name: A.formulaText(comp) };
  }
  if (!refStruct || !refStruct.atoms) {
    return { err: refStruct && refStruct.lines ? "No composition is known for this calibrant: choose Chemical formula." : "Choose a calibrant or a CIF above, or enter a chemical formula." };
  }
  const { comp, density } = A.compositionFromStructure(refStruct, X.cellVolume(refStruct.cell));
  return { comp, density: S.abs.density > 0 ? S.abs.density : density, crystalDensity: density, name: refStruct.name };
}

function renderAbs() {
  const info = $("#abs-info");
  const plot = $("#abs-plot");
  const smp = absSample();
  if (smp.err) {
    info.innerHTML = `<div class="note">${escapeHtml(smp.err)}</div>`;
    plot.hidden = true;
    return;
  }
  plot.hidden = false;
  const E = S.energy;
  const rho = smp.density * S.abs.pack;                 // effective density of the powder
  const muE = A.muRho(smp.comp, E) * rho / 10;           // 1/mm
  const t = S.abs.thick;
  const trans = Math.exp(-muE * t);
  const thrE = (E * S.abs.thr) / 100;
  const fl = A.fluorescence(smp.comp, E);
  const flMax = Math.max(1e-12, ...fl.map((l) => l.weight));
  const counted = fl.filter((l) => l.E >= thrE && l.weight / flMax > 0.01);
  // nearest edge below the beam energy
  const edges = A.edgesOf(smp.comp);
  const below = edges.filter((e) => e.E <= E).pop();
  const above = edges.find((e) => e.E > E);
  const notes = [];
  if (below && E - below.E < 1.5) notes.push(`The beam is ${(E - below.E).toFixed(2)} keV above the ${below.el} ${below.level} edge (${below.E.toFixed(3)} keV): strong fluorescence and absorption.`);
  if (above && above.E - E < 0.5) notes.push(`The ${above.el} ${above.level} edge is ${(above.E - E).toFixed(2)} keV above the beam: going lower in energy avoids it, going above makes the sample fluoresce.`);
  if (counted.length) {
    const names = [...new Set(counted.slice(0, 6).map((l) => `${l.el} ${l.name}`))].join(", ");
    notes.push(`Fluorescence above the detector threshold (${thrE.toFixed(1)} keV) will be counted: ${names}.`);
  }
  if (muE * t > 3) notes.push(`μt = ${(muE * t).toFixed(1)}: the sample is very absorbing; a thinner sample or a higher energy helps.`);
  const kvs = [
    ["Sample", escapeHtml(smp.name)],
    ["Density used", `${smp.density.toFixed(3)} g/cm³${smp.crystalDensity && !(S.abs.density > 0) ? " (crystal)" : ""} × ${S.abs.pack}`],
    ["μ/ρ at " + E.toFixed(2) + " keV", `${A.muRho(smp.comp, E).toFixed(3)} cm²/g`],
    ["μ (powder)", `${muE.toFixed(4)} mm⁻¹`],
    ["Attenuation length", muE > 0 ? `${fmt(1 / muE, 3)} mm` : "–"],
    ["μR (capillary)", (muE * t / 2).toFixed(3)],
    ["Transmission through " + t + " mm", (100 * trans).toFixed(1) + " %"],
  ];
  info.innerHTML = kvs.map(([k, v]) => `<div class="kv"><span>${k}</span><b>${v}</b></div>`).join("")
    + notes.map((n) => `<div class="note">${escapeHtml(n)}</div>`).join("");
  if (!window.Plotly) return;

  const emax = Math.min(200, Math.max(40, E * 1.6));
  const xs = [], ys = [];
  const edgeE = edges.map((e) => e.E);
  const grid = [];
  for (let i = 0; i <= 700; i++) grid.push(1 + ((emax - 1) * i) / 700);
  for (const e of edgeE) if (e < emax) grid.push(e * 0.99999, e * 1.00001);
  grid.sort((a, b) => a - b);
  for (const x of grid) {
    xs.push(x);
    ys.push(100 * Math.exp(-(A.muRho(smp.comp, x) * rho / 10) * t));
  }
  const text = css("--text"), line = css("--line"), accent = css("--accent"), warn = css("--warn"), err = css("--err");
  const flShown = fl.filter((l) => l.weight / flMax > 0.005 && l.E < emax);
  const shapes = [
    { type: "rect", xref: "x", yref: "paper", x0: 0, x1: thrE, y0: 0, y1: 1, fillcolor: line, opacity: 0.35, line: { width: 0 } },
    { type: "line", xref: "x", yref: "paper", x0: E, x1: E, y0: 0, y1: 1, line: { color: err, width: 2 } },
  ];
  const traces = [
    { x: xs, y: ys, mode: "lines", line: { color: accent, width: 1.6 }, name: "Transmission", hovertemplate: "%{x:.2f} keV: %{y:.1f} %<extra></extra>" },
    {
      x: flShown.flatMap((l) => [l.E, l.E, null]),
      y: flShown.flatMap((l) => [0, 100 * l.weight / flMax, null]),
      yaxis: "y2", mode: "lines", line: { color: warn, width: 2 }, name: "Fluorescence", hoverinfo: "skip",
    },
    {
      x: flShown.map((l) => l.E), y: flShown.map((l) => 100 * l.weight / flMax), yaxis: "y2", mode: "markers",
      marker: { color: warn, size: 5 }, text: flShown.map((l) => `${l.el} ${l.name} ${l.E.toFixed(3)} keV`),
      hovertemplate: "%{text}<br>relative %{y:.0f}<extra></extra>", showlegend: false,
    },
  ];
  Plotly.react(plot, traces, {
    margin: { l: 52, r: 52, t: 30, b: 40 },
    paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)",
    font: { color: text, size: 12 },
    xaxis: { title: { text: "Energy (keV)" }, gridcolor: line, zeroline: false, range: [1, emax] },
    yaxis: { title: { text: `Transmission, ${t} mm (%)` }, gridcolor: line, zeroline: false, range: [0, 102] },
    yaxis2: { title: { text: "Fluorescence (relative)" }, overlaying: "y", side: "right", range: [0, 105], showgrid: false, zeroline: false },
    legend: { orientation: "h", x: 1, xanchor: "right", y: 1.02, yanchor: "bottom" },
    shapes,
    annotations: [
      { x: E, y: 1, xref: "x", yref: "paper", text: `beam ${E} keV`, showarrow: false, xanchor: "left", yanchor: "top", font: { color: err, size: 11 } },
      { x: thrE / 2, y: 1, xref: "x", yref: "paper", text: "below threshold", showarrow: false, yanchor: "top", font: { size: 11, color: css("--muted") } },
    ],
  }, { displaylogo: false, responsive: true });
}

// ---- detector editor ------------------------------------------------------------------------------

const dlgDet = $("#dlg-det");

function openDetEditor() {
  const base = $("#de-base");
  const names = Object.keys(allDets());
  base.innerHTML = `<option value="">Empty</option>` + names.map((n) => `<option>${escapeHtml(n)}</option>`).join("");
  base.value = S.det;
  fillDetEditor(detSpec(), S.customDet[S.det] ? S.det : `${S.det} (mine)`);
  dlgDet.showModal();
}

function fillDetEditor(d, name) {
  d = d || { pxs: 0.1, hmp: 1000, vmp: 1000, hgp: 0, vgp: 0, cbh: 0, size: { "1": [1, 1] } };
  $("#de-name").value = name;
  $("#de-pxs").value = +(d.pxs * 1000).toFixed(3);
  for (const k of ["hmp", "vmp", "hgp", "vgp", "cbh"]) $("#de-" + k).value = d[k] || 0;
  const tb = $("#de-models");
  tb.innerHTML = "";
  for (const [m, [h, v]] of Object.entries(d.size)) addModelRow(m, h, v);
  $("#de-msg").textContent = "";
  $("#de-delete").disabled = !S.customDet[name];
}

function addModelRow(m = "", h = 1, v = 1) {
  const tr = document.createElement("tr");
  tr.innerHTML = `<td><input type="text" class="m" placeholder="Model" value="${escapeHtml(m)}"></td>
    <td><input type="number" class="h" min="1" max="49" step="1" value="${h}"></td><td class="x">×</td>
    <td><input type="number" class="v" min="1" max="49" step="1" value="${v}"></td>
    <td><button type="button" class="link rm" aria-label="Remove model">✕</button></td>`;
  tr.querySelector(".rm").addEventListener("click", () => tr.remove());
  $("#de-models").append(tr);
}

function readDetEditor() {
  const name = $("#de-name").value.trim();
  if (!name) throw new Error("Give the detector a name.");
  if (DETECTORS[name]) throw new Error(`"${name}" is a built-in detector: choose another name.`);
  const spec = {
    pxs: +$("#de-pxs").value / 1000,
    hmp: Math.round(+$("#de-hmp").value), vmp: Math.round(+$("#de-vmp").value),
    hgp: Math.round(+$("#de-hgp").value || 0), vgp: Math.round(+$("#de-vgp").value || 0), cbh: Math.round(+$("#de-cbh").value || 0),
    size: {},
  };
  for (const tr of $("#de-models").querySelectorAll("tr")) {
    const m = tr.querySelector(".m").value.trim();
    if (!m) continue;
    spec.size[m] = [Math.round(+tr.querySelector(".h").value), Math.round(+tr.querySelector(".v").value)];
  }
  if (!Object.keys(spec.size).length) throw new Error("Add at least one model.");
  if (!validSpec(spec)) throw new Error("Check the numbers: sizes must be positive and models need 1 to 49 modules each way.");
  return { name, spec };
}

function bindDetEditor() {
  $("#btn-det-editor").addEventListener("click", openDetEditor);
  $("#de-base").addEventListener("change", (e) => {
    const n = e.target.value;
    fillDetEditor(n ? allDets()[n] : null, n ? (S.customDet[n] ? n : `${n} (mine)`) : "My detector");
  });
  $("#de-add-model").addEventListener("click", () => addModelRow("", 1, 1));
  $("#de-save").addEventListener("click", () => {
    try {
      const { name, spec } = readDetEditor();
      S.customDet = { ...S.customDet, [name]: spec };
      S.det = name;
      if (!spec.size[S.model]) S.model = Object.keys(spec.size)[0];
      syncControls();
      changed();
      $("#de-msg").textContent = `Saved "${name}" and switched to it.`;
      $("#de-delete").disabled = false;
    } catch (err) { $("#de-msg").textContent = err.message; }
  });
  $("#de-delete").addEventListener("click", () => {
    const name = $("#de-name").value.trim();
    if (!S.customDet[name]) return;
    const rest = { ...S.customDet };
    delete rest[name];
    S.customDet = rest;
    if (S.det === name) { S.det = DEFAULTS.det; S.model = DEFAULTS.model; }
    syncControls();
    changed();
    $("#de-msg").textContent = `Deleted "${name}".`;
    $("#de-delete").disabled = true;
  });
  $("#de-export").addEventListener("click", () => {
    if (!Object.keys(S.customDet).length) { $("#de-msg").textContent = "You have no detectors of your own yet."; return; }
    download("detector_db.json", JSON.stringify(S.customDet, null, 4), "application/json");
  });
  $("#de-import").addEventListener("change", async (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    try {
      const obj = JSON.parse(await f.text());
      const added = [], skipped = [];
      const mine = { ...S.customDet };
      for (const [name, d] of Object.entries(obj || {})) {
        const spec = d && { pxs: +d.pxs, hmp: +d.hmp, vmp: +d.vmp, hgp: +d.hgp || 0, vgp: +d.vgp || 0, cbh: +d.cbh || 0,
          size: Object.fromEntries(Object.entries(d.size || {}).map(([m, v]) => [m, Array.isArray(v) ? v.map(Number) : v])) };
        // built-in names with identical specs need no copy
        if (DETECTORS[name] && JSON.stringify(DETECTORS[name]) === JSON.stringify(spec)) continue;
        const key = DETECTORS[name] ? `${name} (imported)` : name;
        if (validSpec(spec)) { mine[key] = spec; added.push(key); } else skipped.push(name);
      }
      S.customDet = mine;
      syncControls();
      changed();
      $("#de-msg").textContent = (added.length ? `Imported ${added.join(", ")}.` : "Nothing new to import.")
        + (skipped.length ? ` Skipped (unreadable): ${skipped.join(", ")}.` : "");
    } catch (err) { $("#de-msg").textContent = `Could not read ${f.name}: ${err.message}`; }
  });
}

// ---- update loop -------------------------------------------------------------------------------

let frame = 0;
function changed() {
  saveState();
  if (!frame) frame = requestAnimationFrame(() => { frame = 0; render(); });
}

function render() {
  const spec = detSpec();
  layout = G.detectorLayout(spec, spec.size[S.model]);
  geo = G.makeGeometry({ energy: S.energy, dist: S.dist, rota: S.rota, tilt: S.tilt, xoff: S.xoff, yoff: S.yoff });
  cov = G.coverage(geo, layout);
  $("#wl").value = geo.lambda.toFixed(5);
  $("#det-desc").textContent = `${layout.pixelsX} × ${layout.pixelsY} px of ${(spec.pxs * 1000).toFixed(1)} µm, ${spec.size[S.model][0] * spec.size[S.model][1]} module${spec.size[S.model][0] * spec.size[S.model][1] > 1 ? "s" : ""}`;
  computeVisibleLines();
  if (selected !== null && selected >= visibleLines.length) selected = null;
  draw();
  updateColorbar();
  renderSummary();
  renderRefInfo();
  renderResInfo();
  renderPxrdDebounced();
  renderAbsDebounced();
}
const renderPxrdDebounced = debounce(renderPxrd, 120);
const renderAbsDebounced = debounce(() => renderAbs(), 150);

new ResizeObserver(() => changed()).observe($("#canvas-wrap"));
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { overlayImg = null; changed(); });
window.addEventListener("load", () => { renderPxrd(); renderAbs(); });

buildControls();
bindAbsControls();
bindDetEditor();
syncControls();
setReference();
