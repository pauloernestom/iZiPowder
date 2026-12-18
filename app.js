// Page logic: file list, preview plot, conversion. Python runs in worker.js.

const $ = (sel) => document.querySelector(sel);

// ---- worker RPC ---------------------------------------------------------
const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
const pending = new Map();
let nextId = 1;
worker.onmessage = (ev) => {
  const m = ev.data;
  if (m.status) return setRuntime(m.status === "Ready" ? "ready" : "loading", m.status);
  const p = pending.get(m.id);
  if (!p) return;
  pending.delete(m.id);
  m.ok ? p.resolve(m.result) : p.reject(new Error(m.error));
};
worker.onerror = (ev) => setRuntime("failed", "Python failed to load: " + (ev.message || "see console"));
function call(cmd, args, transfer) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, cmd, args }, transfer || []);
  });
}

// ---- state --------------------------------------------------------------
let formats = [];          // from xrdconv.list_formats()
const files = [];          // {id, name, bytes, info, error, busy}
let selectedId = null;
let qSupported = false;    // xrdconv >= 0.3 can convert 2θ to Q
let bgSupported = false;   // xrdconv >= 0.4 can remove backgrounds
let fileCounter = 0;

function setRuntime(state, text) {
  const el = $("#runtime");
  el.className = "runtime " + state;
  el.querySelector("b").textContent = text;
}

// ---- boot ---------------------------------------------------------------
call("formats").then((res) => {
  formats = res.formats;
  qSupported = !!res.q;
  $("#out-axis-wrap").hidden = !qSupported;
  bgSupported = !!res.background;
  $("#bg-panel").hidden = !bgSupported;
  restoreBg();
  setRuntime("ready", "Ready");
  $("#xrdconv-version").textContent = res.version;
  fillFormatSelect();
  fillFormatsTable();
  refreshButtons();
  // files dropped while loading are waiting in the list
  files.filter((f) => !f.info && !f.error).forEach(inspectFile);
}).catch((err) => setRuntime("failed", "Could not start: " + err.message));

// ---- adding files -------------------------------------------------------
const drop = $("#drop");
$("#file-input").addEventListener("change", (e) => { addFiles([...e.target.files]); e.target.value = ""; });
["dragenter", "dragover"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add("over"); }));
["dragleave", "drop"].forEach((t) => drop.addEventListener(t, () => drop.classList.remove("over")));
drop.addEventListener("drop", (e) => { e.preventDefault(); addFiles(e.dataTransfer.files); });
// allow dropping anywhere on the page
document.addEventListener("dragover", (e) => e.preventDefault());
document.addEventListener("drop", (e) => { if (!drop.contains(e.target)) { e.preventDefault(); addFiles(e.dataTransfer.files); } });

async function addFiles(list) {
  const added = [];
  for (const file of list) {
    const f = { id: "f" + ++fileCounter, name: file.name, bytes: new Uint8Array(await file.arrayBuffer()), info: null, error: null };
    files.push(f);
    added.push(f);
  }
  if (!selectedId && added.length) selectedId = added[0].id;
  renderList();
  if (formats.length) await Promise.all(added.map(inspectFile));
}

async function inspectFile(f) {
  f.busy = true;
  renderList();
  const options = {};
  if ($("#opt-attenuation").checked) options.apply_attenuation = true;
  try {
    // copy the bytes: the worker gets its own buffer
    const res = await call("inspect", { fileId: f.id, bytes: f.bytes.slice(), filename: f.name, options });
    if (res.error) { f.error = res.error; f.info = null; } else { f.info = res; f.error = null; }
    f.bg = null;  // the data changed: recompute the background
  } catch (err) {
    f.error = err.message;
  }
  f.busy = false;
  renderList();
  if (f.id === selectedId || $("#opt-overlay").checked) renderView();
  refreshButtons();
}

$("#opt-attenuation").addEventListener("change", () => files.forEach(inspectFile));

function removeFile(id) {
  const i = files.findIndex((f) => f.id === id);
  if (i < 0) return;
  files.splice(i, 1);
  call("forget", { fileId: id }).catch(() => {});
  if (selectedId === id) selectedId = files[Math.min(i, files.length - 1)]?.id ?? null;
  renderList();
  renderView();
  refreshButtons();
}

$("#btn-clear").addEventListener("click", () => [...files].forEach((f) => removeFile(f.id)));

// ---- file list ----------------------------------------------------------
function renderList() {
  const ul = $("#file-list");
  ul.innerHTML = "";
  for (const f of files) {
    const li = document.createElement("li");
    li.className = f.id === selectedId ? "selected" : "";
    const name = el("span", "name", f.name);
    name.title = f.name;
    let meta;
    if (f.error) meta = el("span", "meta err", "Not read: " + shortError(f.error));
    else if (f.busy || !f.info) meta = el("span", "meta", formats.length ? "Reading…" : "Waiting for Python…");
    else {
      meta = el("span", "meta");
      meta.append(el("span", "tag", f.info.format), " " + describeScans(f.info));
    }
    const rm = el("button", "remove", "×");
    rm.title = "Remove";
    rm.addEventListener("click", (e) => { e.stopPropagation(); removeFile(f.id); });
    li.append(name, rm, meta);
    li.addEventListener("click", () => { selectedId = f.id; renderList(); renderView(); refreshButtons(); });
    ul.append(li);
  }
  $("#btn-clear").hidden = files.length === 0;
}

function describeScans(info) {
  const n = info.scans.length;
  const pts = info.scans.reduce((a, s) => a + s.points, 0);
  return n === 1 ? `${pts.toLocaleString()} points` : `${n} scans, ${pts.toLocaleString()} points`;
}
function shortError(e) { return e.replace(/^\w+Error: /, ""); }

// ---- preview ------------------------------------------------------------
["#opt-overlay", "#opt-log", "#opt-cps"].forEach((s) => $(s).addEventListener("change", renderView));
window.addEventListener("resize", () => { if (window.Plotly && $("#plot").data) Plotly.Plots.resize($("#plot")); });

function cssVar(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }

function intensity(scan, wantCps) {
  if (wantCps && scan.y_unit === "counts" && scan.step_time) return scan.y.map((v) => v / scan.step_time);
  if (!wantCps && scan.y_unit === "cps" && scan.step_time) return scan.y.map((v) => v * scan.step_time);
  return scan.y;
}

function renderView() {
  updateQHint();
  renderBgPanel();
  const f = files.find((x) => x.id === selectedId);
  $("#view-title").textContent = f ? f.name : "Preview";
  renderInfo(f);
  const plotEl = $("#plot");
  const overlay = $("#opt-overlay").checked;
  const shown = overlay ? files.filter((x) => x.info) : f && f.info ? [f] : [];
  if (!shown.length || !window.Plotly) {
    if (window.Plotly && plotEl.data) { Plotly.purge(plotEl); delete plotEl.dataset.bgBound; }
    plotEl.innerHTML = `<div class="empty">${f && f.error ? "This file could not be read." : f ? "Reading…" : "Open a file to see its pattern."}</div>`;
    if (!window.Plotly && shown.length) window.addEventListener("load", renderView, { once: true });
    return;
  }
  const wantCps = $("#opt-cps").checked;
  // plot in Q when Q output is chosen and every shown file has a wavelength
  const plotQ = axisIsQ() && shown.every((x) => isTwoTheta(x.info.scans[0]?.x_label) && effectiveWavelength(x.info));
  const traces = [];
  let units = new Set();
  const subtract = bgSubtracting();
  const xOf = (file, x) => (plotQ ? toQ(x, effectiveWavelength(file.info)) : x);
  for (const file of shown) {
    const bgRes = bgSupported && bg.mode !== "off" ? backgroundFor(file) : null;
    file.info.scans.forEach((s, i) => {
      const curve = bgRes?.scans?.[i]?.y;
      const y = subtract && curve ? intensity({ ...s, y: s.y.map((v, k) => v - curve[k]) }, wantCps) : intensity(s, wantCps);
      const converted = (wantCps && s.y_unit === "counts" && s.step_time) || (!wantCps && s.y_unit === "cps" && s.step_time);
      units.add(converted ? (wantCps ? "cps" : "counts") : s.y_unit);
      const label = shown.length > 1 ? (file.info.scans.length > 1 ? `${file.name} [${i + 1}]` : file.name) : (file.info.scans.length > 1 ? `Scan ${i + 1}` : file.name);
      traces.push({ x: xOf(file, s.x), y, type: "scatter", mode: "lines", name: label, line: { width: 1.3 }, meta: "data" });
    });
    // the background curve and its anchor points, for the selected file
    if (bgRes && !subtract && file === f) {
      bgRes.scans.forEach((b, i) => {
        if (!b.y) return;
        const s = file.info.scans[i];
        traces.push({ x: xOf(file, s.x), y: intensity({ ...s, y: b.y }, wantCps), type: "scatter", mode: "lines",
          name: file.info.scans.length > 1 ? `Background ${i + 1}` : "Background", meta: "bg",
          line: { width: 1.6, dash: "dash", color: BG_COLOR }, hoverinfo: "skip" });
      });
      const anchors = bgRes.scans.flatMap((b, i) => b.anchors.map(([ax, ay]) => ({ ax, ay, s: file.info.scans[i] })));
      if (bg.mode === "manual" && anchors.length) {
        traces.push({ x: xOf(file, anchors.map((a) => a.ax)), y: anchors.map((a) => intensity({ ...a.s, y: [a.ay] }, wantCps)[0]),
          customdata: anchors.map((a) => a.ax), type: "scatter", mode: "markers", name: "Anchor points", meta: "anchors",
          marker: { size: 11, color: cssVar("--panel"), line: { color: BG_COLOR, width: 2.2 } },
          hovertemplate: "anchor %{x:.4g}<br>click to remove<extra></extra>" });
      }
    }
  }
  const text = cssVar("--text"), muted = cssVar("--muted"), line = cssVar("--line");
  const xLabel = shown[0].info.scans[0]?.x_label || "2Theta";
  const layout = {
    // keep the user's zoom while points are added or the background changes;
    // a new file, axis, overlay, scale or the net view starts unzoomed
    uirevision: [overlay ? "all" : selectedId, plotQ ? "q" : "2t", $("#opt-log").checked, wantCps, subtract].join("|"),
    margin: { l: 64, r: 16, t: 14, b: 48 },
    paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)",
    font: { family: "system-ui, sans-serif", size: 12, color: text },
    xaxis: { title: { text: plotQ ? "Q (Å⁻¹)" : xLabel === "2Theta" ? "2θ (°)" : xLabel }, gridcolor: line, zeroline: false, color: muted },
    yaxis: { title: { text: `${subtract ? "Net intensity" : "Intensity"} (${[...units].join(" / ")})` }, type: $("#opt-log").checked && !subtract ? "log" : "linear", gridcolor: line, zeroline: subtract, zerolinecolor: muted, color: muted, exponentformat: "SI" },
    hovermode: picking() ? "x" : "closest",
    showlegend: traces.length > 1 && traces.length <= 20,
    legend: { orientation: "h", y: -0.18 },
    colorway: ["#2563eb", "#dc2626", "#16a34a", "#9333ea", "#ea580c", "#0891b2", "#be185d", "#65a30d"],
  };
  if (plotEl.querySelector(".empty")) plotEl.innerHTML = "";
  Plotly.react(plotEl, traces, layout, { responsive: true, displaylogo: false, toImageButtonOptions: { filename: f ? f.name : "xrd" } });
  plotEl.classList.toggle("picking", picking());
  if (!plotEl.dataset.bgBound) { plotEl.on("plotly_click", onPlotClick); plotEl.dataset.bgBound = "1"; }
}

// ---- background --------------------------------------------------------------
// Settings are shared by every file, anchor points belong to each file
// (f.points, in the file's own axis, normally 2θ). The curve is computed by
// xrdconv in the worker and cached per file (f.bg) for the current settings.
const BG_COLOR = "#ea580c";
const BGKEY = "izipowder:bg";
const bg = { mode: "off", order: 3, method: "snip", width: "", porder: 4, subtract: false };

function picking() { return bgSupported && bg.mode === "manual" && !bg.subtract; }
function bgSubtracting() { return bgSupported && bg.mode !== "off" && bg.subtract; }

// The description sent to Python, or null when this file has no background.
function bgSpec(file) {
  if (!bgSupported || bg.mode === "off" || !file?.info) return null;
  if (bg.mode === "manual") {
    if (!file.points?.length) return null;
    return { mode: "manual", points: [...file.points], order: bg.order };
  }
  if (bg.method === "poly") return { mode: "auto", method: "poly", order: bg.porder };
  const w = parseFloat(bg.width);
  return { mode: "auto", method: "snip", width: w > 0 ? w : null };
}

// Cached curve for the current settings; asks the worker when it is stale
// (and keeps showing the old curve until the new one arrives).
function backgroundFor(file) {
  const spec = bgSpec(file);
  if (!spec) return null;
  const key = JSON.stringify(spec);
  if (file.bg?.key === key) return file.bg;
  if (file.bgPending !== key) {
    file.bgPending = key;
    call("background", { fileId: file.id, spec }).then((res) => {
      if (file.bgPending !== key) return;
      file.bgPending = null;
      file.bg = { key, ...res };
      renderView();
    }).catch((err) => { file.bgPending = null; file.bg = { key, error: err.message, scans: [] }; renderView(); });
  }
  return file.bg && !file.bg.error && file.bg.scans?.length === file.info.scans.length ? file.bg : null;
}

function selectedFile() { return files.find((x) => x.id === selectedId && x.info); }

// 2θ for a position on the plot (the plot may be in Q).
function plotToFileX(file, x) {
  const plotQ = axisIsQ() && isTwoTheta(file.info.scans[0]?.x_label) && effectiveWavelength(file.info);
  if (!plotQ) return x;
  const s = (x * effectiveWavelength(file.info)) / (4 * Math.PI);
  return Math.abs(s) <= 1 ? (360 / Math.PI) * Math.asin(s) : null;
}

function onPlotClick(ev) {
  if (!picking()) return;
  const f = selectedFile();
  if (!f || !ev?.points?.length) return;
  const hit = ev.points.find((p) => p.data.meta === "anchors");
  if (hit) {   // a click on an anchor removes it
    const ax = hit.customdata;
    const i = f.points.reduce((best, v, k) => (Math.abs(v - ax) < Math.abs(f.points[best] - ax) ? k : best), 0);
    f.points.splice(i, 1);
  } else {
    const p = ev.points.find((q) => q.data.meta === "data") || ev.points[0];
    const x = plotToFileX(f, p.x);
    if (x === null || !Number.isFinite(x)) return;
    f.points = [...(f.points || []), +x.toPrecision(8)];
  }
  renderView();
}

function setBgMode(mode) {
  bg.mode = mode;
  saveBg();
  renderView();
}

$("#bg-mode").addEventListener("click", (e) => { const b = e.target.closest("button[data-mode]"); if (b) setBgMode(b.dataset.mode); });
$("#bg-order").addEventListener("change", (e) => { bg.order = +e.target.value; saveBg(); renderView(); });
$("#bg-porder").addEventListener("change", (e) => { bg.porder = +e.target.value; saveBg(); renderView(); });
$("#bg-method").addEventListener("change", (e) => { bg.method = e.target.value; saveBg(); renderView(); });
let widthTimer = null;
$("#bg-width").addEventListener("input", (e) => {
  clearTimeout(widthTimer);
  widthTimer = setTimeout(() => { bg.width = e.target.value; saveBg(); renderView(); }, 250);
});
$("#bg-subtract").addEventListener("change", (e) => { bg.subtract = e.target.checked; saveBg(); renderView(); });
$("#bg-undo").addEventListener("click", () => { const f = selectedFile(); if (f?.points?.length) { f.points.pop(); renderView(); } });
$("#bg-clear").addEventListener("click", () => { const f = selectedFile(); if (f) { f.points = []; renderView(); } });
$("#bg-download").addEventListener("click", () => downloadBackground());

function saveBg() {
  const { mode, order, method, width, porder, subtract } = bg;
  localStorage.setItem(BGKEY, JSON.stringify({ mode: mode === "manual" ? "off" : mode, order, method, width, porder, subtract }));
}
function restoreBg() {
  try { Object.assign(bg, JSON.parse(localStorage.getItem(BGKEY) || "{}")); } catch { /* ignore */ }
  $("#bg-order").value = bg.order;
  $("#bg-porder").value = bg.porder;
  $("#bg-method").value = bg.method;
  $("#bg-width").value = bg.width;
  $("#bg-subtract").checked = bg.subtract;
  renderBgPanel();
}

function renderBgPanel() {
  if (!bgSupported) return;
  for (const b of $("#bg-mode").querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.mode === bg.mode));
  $("#bg-manual").hidden = bg.mode !== "manual";
  $("#bg-auto").hidden = bg.mode !== "auto";
  $("#bg-foot").hidden = bg.mode === "off";
  $("#bg-width-wrap").hidden = bg.method !== "snip";
  $("#bg-porder-wrap").hidden = bg.method !== "poly";
  const f = selectedFile();
  const plotQ = f && axisIsQ() && isTwoTheta(f.info.scans[0]?.x_label) && effectiveWavelength(f.info);
  const label = f?.info.scans[0]?.x_label || "2Theta";
  const own = isTwoTheta(label) ? "°2θ" : label;
  $("#bg-width-label").textContent = `Peak width (${own})`;
  if (f) {
    const s = f.info.scans;
    const range = Math.max(...s.map((x) => x.stop)) - Math.min(...s.map((x) => x.start));
    $("#bg-width").placeholder = `auto (${roundTo(Math.abs(range) / 30, 3)})`;
  }
  $("#bg-auto-hint").textContent = bg.method === "snip"
    ? "Features narrower than the width are clipped as peaks; broader humps stay in the background."
    : "Fits the polynomial, pulls down the points above it and refits until only the baseline is left.";

  // manual points
  const pts = f?.points || [];
  const res = f && f.bg && f.bg.key === JSON.stringify(bgSpec(f)) ? f.bg : null;
  const eff = res?.scans?.map((x) => x.order).filter((o) => o !== null) ?? [];
  let hint;
  if (!f) hint = "Open a file, then click its pattern to place points.";
  else if (bg.subtract) hint = "Untick “Subtract background” to edit the points.";
  else if (!pts.length) hint = "Click the pattern between the peaks to place anchor points; click a point to remove it.";
  else {
    hint = `${pts.length} point${pts.length > 1 ? "s" : ""}.`;
    if (eff.length && Math.min(...eff) < bg.order) hint += ` Order lowered to ${Math.min(...eff)}: add points for order ${bg.order} (needs ${bg.order + 1}).`;
  }
  $("#bg-points-hint").textContent = hint;
  const chips = $("#bg-chips");
  chips.innerHTML = "";
  [...pts].map((x, i) => ({ x, i })).sort((a, b) => a.x - b.x).forEach(({ x, i }) => {
    const shown = plotQ ? toQ([x], effectiveWavelength(f.info))[0] : x;
    const c = el("span", "chip", fmt(+shown.toPrecision(5)));
    const rm = el("button", "", "×");
    rm.type = "button";
    rm.title = "Remove this point";
    rm.addEventListener("click", () => { f.points.splice(i, 1); renderView(); });
    c.append(rm);
    chips.append(c);
  });
  $("#bg-undo").disabled = !pts.length;
  $("#bg-clear").disabled = !pts.length;
  $("#bg-download").disabled = !bgSpec(f);

  const errs = res ? [res.error, ...(res.scans || []).map((x) => x.error)].filter(Boolean) : [];
  $("#bg-msg").hidden = !errs.length;
  $("#bg-msg").textContent = errs.join(" ");
}

// Background description per file id, for the files to convert.
function bgForConvert(ids) {
  if (!bgSubtracting()) return { bg: {}, skipped: [] };
  const out = {}, skipped = [];
  for (const id of ids) {
    const f = files.find((x) => x.id === id);
    const spec = bgSpec(f);
    if (spec) out[id] = spec; else skipped.push(f.name);
  }
  return { bg: out, skipped };
}

async function downloadBackground() {
  const f = selectedFile();
  const spec = bgSpec(f);
  if (!spec) return;
  const box = $("#messages");
  box.innerHTML = "";
  try {
    const axis = axisIsQ() ? { x_axis: "q", wavelength: enteredWavelength(), override: $("#q-override").checked } : {};
    const res = await call("convert", { fileIds: [f.id], to: outSel.value, scans: $("#out-scans").value, header: $("#out-header").checked, axis, bg: { [f.id]: spec }, part: "background" });
    showList(box, res.errors, "err", "errors");
    showList(box, res.warnings, "warn", "warnings");
    await saveResults(res.files, [f.id], "_bg");
  } catch (err) {
    box.append(el("div", "msg err", err.message));
  }
}

// ---- 2θ to Q --------------------------------------------------------------
const HC_KEV_A = 12.398419843320026;   // λ[Å] = 12.398 / E[keV]
const QKEY = "izipowder:q";

function axisIsQ() { return qSupported && $("#out-axis").value === "q"; }
function isTwoTheta(label) { const l = (label || "2Theta").toLowerCase().replace(/[\s-]/g, ""); return l.includes("2theta") || l.includes("twotheta"); }
function enteredWavelength() { const v = parseFloat($("#q-wl").value); return v > 0 ? v : null; }

// The file's own wavelength wins, unless "use for every file" is ticked.
function effectiveWavelength(info) {
  const own = info?.wavelength?.for_q ?? null;
  const entered = enteredWavelength();
  if ($("#q-override").checked && entered) return entered;
  return own || entered;
}

function toQ(x, wl) { return x.map((t) => (4 * Math.PI * Math.sin((t * Math.PI) / 360)) / wl); }

function roundTo(v, digits) { return String(+v.toPrecision(digits)); }

$("#q-wl").addEventListener("input", () => {
  const w = enteredWavelength();
  $("#q-kev").value = w ? roundTo(HC_KEV_A / w, 6) : "";
  qChanged();
});
$("#q-kev").addEventListener("input", () => {
  const e = parseFloat($("#q-kev").value);
  $("#q-wl").value = e > 0 ? roundTo(HC_KEV_A / e, 7) : "";
  qChanged();
});
$("#q-override").addEventListener("change", qChanged);
$("#out-axis").addEventListener("change", () => { applyAxisToFormats(); qChanged(); });

function qChanged() {
  localStorage.setItem(QKEY, JSON.stringify({ axis: $("#out-axis").value, wl: $("#q-wl").value, override: $("#q-override").checked }));
  $("#q-opts").hidden = !axisIsQ();
  updateQHint();
  renderView();
  refreshButtons();
}

function restoreQ() {
  try {
    const q = JSON.parse(localStorage.getItem(QKEY) || "{}");
    if (q.axis) $("#out-axis").value = q.axis;
    if (q.wl) { $("#q-wl").value = q.wl; $("#q-kev").value = roundTo(HC_KEV_A / parseFloat(q.wl), 6); }
    $("#q-override").checked = !!q.override;
  } catch { /* ignore a broken saved value */ }
  applyAxisToFormats();
  $("#q-opts").hidden = !axisIsQ();
  updateQHint();
}

// Only XY, XYE, CSV, CHI and Excel can hold a Q axis: grey out the rest.
function applyAxisToFormats() {
  const q = axisIsQ();
  for (const o of outSel.options) {
    const f = formats.find((x) => x.name === o.value);
    o.disabled = q && !(f && f.q);
  }
  if (q && outSel.selectedOptions[0]?.disabled) { outSel.value = "xy"; updateOutInfo(); }
}

function updateQHint() {
  const hint = $("#q-hint");
  hint.className = "hint";
  if (!axisIsQ()) { hint.textContent = ""; return; }
  const read = files.filter((f) => f.info);
  const sel = files.find((f) => f.id === selectedId && f.info);
  const entered = enteredWavelength();
  const missing = read.filter((f) => !effectiveWavelength(f.info));
  const parts = [];
  if (sel) {
    const own = sel.info.wavelength.for_q;
    const anode = sel.info.wavelength.anode ? ` (${sel.info.wavelength.anode} Kα1)` : "";
    if (own && !($("#q-override").checked && entered)) parts.push(`${sel.name} stores λ = ${roundTo(own, 7)} Å${anode}, used for Q.`);
    else if (entered) parts.push(`${sel.name}: Q uses λ = ${roundTo(entered, 7)} Å (${roundTo(HC_KEV_A / entered, 6)} keV).`);
  }
  if (missing.length) {
    hint.className = "hint err";
    parts.push(missing.length === 1 && missing[0] === sel
      ? "This file holds no wavelength: enter the wavelength or the energy."
      : `${missing.length} file${missing.length > 1 ? "s hold" : " holds"} no wavelength: enter the wavelength or the energy.`);
  } else if (!read.length) {
    parts.push("Each file's own wavelength is used when it has one; the value above is for files without one.");
  }
  hint.textContent = parts.join(" ");
}

function renderInfo(f) {
  const box = $("#info");
  box.innerHTML = "";
  if (!f) return;
  if (f.error) { box.append(el("div", "msg err", f.error)); return; }
  if (!f.info) return;
  const info = f.info;
  const w = info.wavelength;
  const grid = el("div", "grid");
  const kv = (k, v) => { if (v === null || v === undefined || v === "") return; const d = el("div", "kv"); d.append(el("span", "", k), el("b", "", String(v))); grid.append(d); };
  kv("Format", `${info.format_description} (${info.format})`);
  kv("Sample", info.sample);
  kv("Date", info.date);
  kv("Anode", w.anode);
  kv("Kα1 (Å)", w.alpha1);
  kv("Kα2 (Å)", w.alpha2);
  kv("Kα2/Kα1", w.ratio);
  kv("Comment", info.comment);
  box.append(grid);

  const t = document.createElement("table");
  t.innerHTML = "<thead><tr><th>Scan</th><th>Points</th><th>Start</th><th>Stop</th><th>Step</th><th>Time/step (s)</th><th>Unit</th></tr></thead>";
  const tb = document.createElement("tbody");
  info.scans.forEach((s, i) => {
    const tr = document.createElement("tr");
    [i + 1, s.points.toLocaleString(), fmt(s.start), fmt(s.stop), s.equidistant ? fmt(s.step) : fmt(s.step) + " (uneven)", s.step_time ? fmt(s.step_time) : "–", s.y_unit + (s.has_sigma ? " ± σ" : "")]
      .forEach((v) => tr.append(el("td", "", String(v))));
    tb.append(tr);
  });
  t.append(tb);
  const wrap = el("div", "table-wrap");
  wrap.style.padding = "0";
  wrap.append(t);
  box.append(wrap);

  info.warnings.forEach((m) => box.append(el("div", "msg warn", m)));

  const hasMeta = Object.keys(info.metadata || {}).length || info.scans.some((s) => Object.keys(s.metadata || {}).length);
  if (hasMeta) {
    const d = document.createElement("details");
    d.append(el("summary", "", "File metadata"));
    const pre = document.createElement("pre");
    const meta = { ...info.metadata };
    info.scans.forEach((s, i) => { if (Object.keys(s.metadata).length) meta[`scan ${i + 1}`] = s.metadata; });
    pre.textContent = JSON.stringify(meta, null, 2);
    d.append(pre);
    box.append(d);
  }
}

function fmt(v) {
  if (v === null || v === undefined) return "–";
  return Number.isInteger(v) ? String(v) : String(+v.toPrecision(7));
}

// ---- conversion ---------------------------------------------------------
const outSel = $("#out-format");
const STORE_KEY = "izipowder:out-format";

function fillFormatSelect() {
  outSel.innerHTML = "";
  const writable = formats.filter((f) => f.write);
  const groups = { "Instrument formats": [], "Refinement programs": [], "Plain text": [] };
  const text = new Set(["xy", "xye", "csv"]);
  const refine = new Set(["gsas", "gsas_esd", "fxye", "cif", "riet7", "dbws", "xdd", "chi", "mdi", "cpi"]);
  for (const f of writable) (text.has(f.name) ? groups["Plain text"] : refine.has(f.name) ? groups["Refinement programs"] : groups["Instrument formats"]).push(f);
  for (const [label, list] of Object.entries(groups)) {
    if (!list.length) continue;
    const og = document.createElement("optgroup");
    og.label = label;
    for (const f of list) {
      const o = document.createElement("option");
      o.value = f.name;
      o.textContent = `${f.description}  (${f.extensions[0]})`;
      og.append(o);
    }
    outSel.append(og);
  }
  outSel.value = localStorage.getItem(STORE_KEY) || "xy";
  if (!outSel.value) outSel.value = "xy";
  outSel.disabled = false;
  updateOutInfo();
  restoreQ();
}
outSel.addEventListener("change", () => { localStorage.setItem(STORE_KEY, outSel.value); updateOutInfo(); });

function updateOutInfo() {
  const f = formats.find((x) => x.name === outSel.value);
  if (!f) return;
  $("#out-desc").textContent = `Extension ${f.extensions.join(", ")}. ${f.multi_scan ? "Holds several scans per file." : "Holds one scan per file, so files with several scans give one file per scan."}${f.binary ? " Binary." : ""}`;
  const headerable = ["xy", "xye", "csv"].includes(f.name);
  $("#out-header-wrap").hidden = !headerable;
  if (headerable) $("#out-header").checked = f.name === "csv";
}

function refreshButtons() {
  const ready = formats.length > 0;
  const sel = files.find((f) => f.id === selectedId);
  $("#btn-convert-one").disabled = !(ready && sel && sel.info);
  $("#btn-convert-all").disabled = !(ready && files.some((f) => f.info));
  const n = files.filter((f) => f.info).length;
  $("#btn-convert-all").textContent = n > 1 ? `Convert all ${n} files (.zip)` : "Convert all files (.zip)";
}

$("#btn-convert-one").addEventListener("click", () => runConvert([selectedId], false));
$("#btn-convert-all").addEventListener("click", () => runConvert(files.filter((f) => f.info).map((f) => f.id), true));

async function runConvert(ids, asZip) {
  const box = $("#messages");
  box.innerHTML = "";
  const btns = [$("#btn-convert-one"), $("#btn-convert-all")];
  btns.forEach((b) => (b.disabled = true));
  try {
    const axis = axisIsQ() ? { x_axis: "q", wavelength: enteredWavelength(), override: $("#q-override").checked } : {};
    const { bg: bgs, skipped } = bgForConvert(ids);
    const res = await call("convert", { fileIds: ids, to: outSel.value, scans: $("#out-scans").value, header: $("#out-header").checked, axis, bg: bgs });
    showList(box, res.errors, "err", "errors");
    showList(box, [...skipped.map((n) => `${n}: no background points picked, written without subtraction.`), ...res.warnings], "warn", "warnings");
    await saveResults(res.files, ids, "", asZip);
  } catch (err) {
    box.append(el("div", "msg err", err.message));
  } finally {
    refreshButtons();
  }
}

// Download one file, or a zip when there are several (or asZip).
async function saveResults(results, ids, suffix, asZip = false) {
  const box = $("#messages");
  if (!results.length) return;
  if (!asZip && results.length === 1) {
    const [name, bytes] = results[0];
    download(name, bytes);
    box.prepend(el("div", "msg ok", `Saved ${name} (${sizeText(bytes.length)}).`));
    return;
  }
  const names = results.map((x) => x[0]);
  const blobs = results.map((x) => x[1]);
  const zip = await call("zip", { names, blobs });
  const tag = `${suffix}_${outSel.value}${axisIsQ() ? "_q" : ""}`;
  const zipName = ids.length === 1 ? files.find((f) => f.id === ids[0]).name.replace(/\.[^.]+$/, "") + `${tag}.zip` : `izipowder${tag}.zip`;
  download(zipName, zip);
  box.prepend(el("div", "msg ok", `Saved ${zipName}: ${names.length} file${names.length > 1 ? "s" : ""} (${sizeText(zip.length)}).`));
}

// Show up to 4 messages; fold the rest away.
function showList(box, list, cls, what) {
  list.slice(0, 4).forEach((m) => box.append(el("div", "msg " + cls, m)));
  if (list.length <= 4) return;
  const d = document.createElement("details");
  d.append(el("summary", "", `${list.length - 4} more ${what}`));
  list.slice(4).forEach((m) => d.append(el("div", "msg " + cls, m)));
  box.append(d);
}

function download(name, bytes) {
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function sizeText(n) {
  return n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`;
}

// ---- formats dialog -----------------------------------------------------
$("#btn-formats").addEventListener("click", () => $("#dlg-formats").showModal());
function fillFormatsTable() {
  const t = $("#formats-table");
  t.innerHTML = "<thead><tr><th>Name</th><th>Format</th><th>Extensions</th><th>Read</th><th>Write</th></tr></thead>";
  const tb = document.createElement("tbody");
  for (const f of formats) {
    const tr = document.createElement("tr");
    const code = document.createElement("code");
    code.textContent = f.name;
    const td0 = document.createElement("td");
    td0.append(code);
    tr.append(td0, el("td", "", f.description), el("td", "", f.extensions.join(" ")), el("td", "c", f.read ? "✓" : "–"), el("td", "c", f.write ? "✓" : "–"));
    tb.append(tr);
  }
  t.append(tb);
}

// ---- helpers ------------------------------------------------------------
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
