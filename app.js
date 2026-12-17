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
  const f = files.find((x) => x.id === selectedId);
  $("#view-title").textContent = f ? f.name : "Preview";
  renderInfo(f);
  const plotEl = $("#plot");
  const overlay = $("#opt-overlay").checked;
  const shown = overlay ? files.filter((x) => x.info) : f && f.info ? [f] : [];
  if (!shown.length || !window.Plotly) {
    if (window.Plotly && plotEl.data) Plotly.purge(plotEl);
    plotEl.innerHTML = `<div class="empty">${f && f.error ? "This file could not be read." : f ? "Reading…" : "Open a file to see its pattern."}</div>`;
    if (!window.Plotly && shown.length) window.addEventListener("load", renderView, { once: true });
    return;
  }
  const wantCps = $("#opt-cps").checked;
  // plot in Q when Q output is chosen and every shown file has a wavelength
  const plotQ = axisIsQ() && shown.every((x) => isTwoTheta(x.info.scans[0]?.x_label) && effectiveWavelength(x.info));
  const traces = [];
  let units = new Set();
  for (const file of shown) {
    file.info.scans.forEach((s, i) => {
      const y = intensity(s, wantCps);
      const converted = (wantCps && s.y_unit === "counts" && s.step_time) || (!wantCps && s.y_unit === "cps" && s.step_time);
      units.add(converted ? (wantCps ? "cps" : "counts") : s.y_unit);
      const label = shown.length > 1 ? (file.info.scans.length > 1 ? `${file.name} [${i + 1}]` : file.name) : (file.info.scans.length > 1 ? `Scan ${i + 1}` : file.name);
      traces.push({ x: plotQ ? toQ(s.x, effectiveWavelength(file.info)) : s.x, y, type: "scatter", mode: "lines", name: label, line: { width: 1.3 } });
    });
  }
  const text = cssVar("--text"), muted = cssVar("--muted"), line = cssVar("--line");
  const xLabel = shown[0].info.scans[0]?.x_label || "2Theta";
  const layout = {
    margin: { l: 64, r: 16, t: 14, b: 48 },
    paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)",
    font: { family: "system-ui, sans-serif", size: 12, color: text },
    xaxis: { title: { text: plotQ ? "Q (Å⁻¹)" : xLabel === "2Theta" ? "2θ (°)" : xLabel }, gridcolor: line, zeroline: false, color: muted },
    yaxis: { title: { text: `Intensity (${[...units].join(" / ")})` }, type: $("#opt-log").checked ? "log" : "linear", gridcolor: line, zeroline: false, color: muted, exponentformat: "SI" },
    showlegend: traces.length > 1 && traces.length <= 20,
    legend: { orientation: "h", y: -0.18 },
    colorway: ["#2563eb", "#dc2626", "#16a34a", "#9333ea", "#ea580c", "#0891b2", "#be185d", "#65a30d"],
  };
  if (plotEl.querySelector(".empty")) plotEl.innerHTML = "";
  Plotly.react(plotEl, traces, layout, { responsive: true, displaylogo: false, toImageButtonOptions: { filename: f ? f.name : "xrd" } });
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
    const res = await call("convert", { fileIds: ids, to: outSel.value, scans: $("#out-scans").value, header: $("#out-header").checked, axis });
    showList(box, res.errors, "err", "errors");
    showList(box, res.warnings, "warn", "warnings");
    if (!res.files.length) return;
    if (!asZip && res.files.length === 1) {
      const [name, bytes] = res.files[0];
      download(name, bytes);
      box.prepend(el("div", "msg ok", `Saved ${name} (${sizeText(bytes.length)}).`));
    } else {
      const names = res.files.map((x) => x[0]);
      const blobs = res.files.map((x) => x[1]);
      const zip = await call("zip", { names, blobs });
      const zipName = ids.length === 1 ? files.find((f) => f.id === ids[0]).name.replace(/\.[^.]+$/, "") + `_${outSel.value}${axisIsQ() ? "_q" : ""}.zip` : `izipowder_${outSel.value}${axisIsQ() ? "_q" : ""}.zip`;
      download(zipName, zip);
      box.prepend(el("div", "msg ok", `Saved ${zipName}: ${names.length} file${names.length > 1 ? "s" : ""} (${sizeText(zip.length)}).`));
    }
  } catch (err) {
    box.append(el("div", "msg err", err.message));
  } finally {
    refreshButtons();
  }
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
