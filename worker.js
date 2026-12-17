// Web worker: runs Python (Pyodide) and xrdconv off the main thread.
// Messages in:  {id, cmd, args}
// Messages out: {id, ok, result | error}  and  {status: "..."} while loading.

import { PYODIDE_URL, XRDCONV_REQUIREMENT, XRDCONV_FALLBACK_WHEEL } from "./config.js";

let bridge = null;

async function boot() {
  const status = (s) => postMessage({ status: s });
  status("Loading Python runtime…");
  const { loadPyodide } = await import(PYODIDE_URL + "pyodide.mjs");
  const pyodide = await loadPyodide({ indexURL: PYODIDE_URL });

  status("Installing numpy and xrdconv…");
  await pyodide.loadPackage("micropip");
  const micropip = pyodide.pyimport("micropip");
  try {
    await micropip.install(XRDCONV_REQUIREMENT);
  } catch (err) {
    // PyPI unreachable or blocked: use the wheel shipped with the site.
    status("Using the bundled xrdconv wheel…");
    await micropip.install(new URL(XRDCONV_FALLBACK_WHEEL, self.location.href).href);
  }

  status("Starting converter…");
  const src = await (await fetch(new URL("./py/bridge.py", import.meta.url))).text();
  pyodide.FS.writeFile("/home/pyodide/xrdweb_bridge.py", src);
  pyodide.runPython("import sys; sys.path.insert(0, '/home/pyodide')");
  bridge = pyodide.pyimport("xrdweb_bridge");
  return JSON.parse(bridge.formats());
}

const ready = boot();

const commands = {
  async formats() {
    return await ready;
  },
  async inspect({ fileId, bytes, filename, format, options }) {
    await ready;
    return JSON.parse(bridge.inspect(fileId, bytes, filename, format || "", JSON.stringify(options || {})));
  },
  async forget({ fileId }) {
    await ready;
    bridge.forget(fileId);
    return true;
  },
  async convert({ fileIds, to, scans, header }) {
    await ready;
    const res = bridge.convert(JSON.stringify(fileIds), to, String(scans), !!header);
    const out = res.toJs({ dict_converter: Object.fromEntries });
    res.destroy();
    // out.files: [[name, Uint8Array], ...]
    return out;
  },
  async zip({ names, blobs }) {
    await ready;
    const res = bridge.make_zip(names, blobs);
    const bytes = res.toJs();
    res.destroy();
    return bytes;
  },
};

self.onmessage = async (ev) => {
  const { id, cmd, args } = ev.data;
  try {
    const result = await commands[cmd](args || {});
    const transfer = [];
    if (result instanceof Uint8Array) transfer.push(result.buffer);
    postMessage({ id, ok: true, result }, transfer);
  } catch (err) {
    postMessage({ id, ok: false, error: String(err && err.message ? err.message : err) });
  }
};
