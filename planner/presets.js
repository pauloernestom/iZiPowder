// Beamline presets: detector, starting geometry and the range each motor can
// reach. Values are taken from the beamline settings files distributed with
// xrdPlanner (github.com/LennardKrause/xrdPlanner/tree/main/settings).
// Check them against your beamline's current documentation before relying on them.
//
// lim: [min, max] for energy (keV), dist (mm), rota and tilt (°), yoff and xoff (mm).

const P = (facility, beamline, instrument, det, model, set, lim, extra = {}) =>
  ({ facility, beamline, instrument, det, model, set, lim, ...extra });

export const PRESETS = [
  P("MAX IV", "DanMAX", "PXRD", "PILATUS3", "2M",
    { energy: 35, dist: 450, rota: 0, tilt: 0, yoff: 0, xoff: 0, bs: 3, bsdist: 125 },
    { energy: [15, 35], dist: [200, 1200], rota: [0, 45], tilt: [0, 40], yoff: [-70, 250], xoff: [-150, 150] },
    { bsList: [2, 2.5, 3, 4], pol: 0.93, sensor: "Si" }),
  P("MAX IV", "DanMAX", "PDF", "PILATUS3", "2M",
    { energy: 35, dist: 170, rota: 0, tilt: 0, yoff: 140, xoff: 0, bs: 3, bsdist: 50 },
    { energy: [15, 35], dist: [100, 250], rota: [0, 45], tilt: [0, 40], yoff: [-70, 250], xoff: [-150, 150] },
    { bsList: [2, 2.5, 3, 4], pol: 0.93, sensor: "Si" }),
  P("MAX IV", "NanoMAX", "SAXS (EH1)", "EIGER2", "4M",
    { energy: 12, dist: 7100, rota: 0, tilt: 0, yoff: 21, xoff: -22, bs: 0, bsdist: 40 },
    { energy: [5, 100], dist: [40, 10000], rota: [-45, 45], tilt: [-40, 40], yoff: [-250, 250], xoff: [-150, 150] },
    { bsList: [1.5, 2, 2.5, 3, 5], sensor: "CdTe" }),
  P("MAX IV", "NanoMAX", "SAXS (EH2)", "EIGER2", "1M",
    { energy: 12, dist: 3610, rota: 0, tilt: 0, yoff: 21, xoff: -9, bs: 0, bsdist: 40 },
    { energy: [5, 100], dist: [40, 10000], rota: [-45, 45], tilt: [-40, 40], yoff: [-250, 250], xoff: [-150, 150] },
    { bsList: [1.5, 2, 2.5, 3, 5], sensor: "CdTe" }),
  P("MAX IV", "NanoMAX", "WAXS (EH2)", "PILATUS3", "1M",
    { energy: 15, dist: 150, rota: 0, tilt: 0, yoff: 0, xoff: 0, bs: 3, bsdist: 145 },
    { energy: [5, 100], dist: [40, 1000], rota: [-45, 45], tilt: [-40, 40], yoff: [-250, 250], xoff: [-150, 150] },
    { bsList: [1.5, 2, 2.5, 3, 5], sensor: "CdTe" }),
  P("MAX IV", "NanoMAX", "XRD (EH2, robot)", "EIGER2", "500K",
    { energy: 15, dist: 1000, rota: 0, tilt: 0, yoff: 0, xoff: 0, bs: 0, bsdist: 40 },
    { energy: [5, 100], dist: [40, 10000], rota: [-45, 45], tilt: [-40, 40], yoff: [-250, 250], xoff: [-150, 150] },
    { bsList: [1.5, 2, 2.5, 3, 5], sensor: "CdTe" }),
  P("ESRF", "ID13", "XRD", "EIGER2", "4M",
    { energy: 15, dist: 200, rota: 0, tilt: 0, yoff: 15, xoff: 10, bs: 0.5, bsdist: 25 },
    { energy: [10, 25], dist: [100, 2000], rota: [-1, 1], tilt: [-1, 1], yoff: [-300, 300], xoff: [-200, 1000] },
    { bsList: [0.25, 0.5, 1], sensor: "Si" }),
  P("ESRF", "ID15A", "XRD", "PILATUS3", "2M",
    { energy: 98, dist: 1275, rota: 0, tilt: 0, yoff: 0, xoff: 0, bs: 3, bsdist: 90 },
    { energy: [36, 120], dist: [40, 2400], rota: [-1, 1], tilt: [-1, 1], yoff: [-250, 250], xoff: [-150, 150] },
    { bsList: [0.2, 1, 2, 3], sensor: "Si" }),
  P("ESRF", "ID15A", "PDF", "PILATUS3", "2M",
    { energy: 98, dist: 275, rota: 0, tilt: 0, yoff: 0, xoff: 0, bs: 3, bsdist: 90 },
    { energy: [36, 120], dist: [40, 2400], rota: [-1, 1], tilt: [-1, 1], yoff: [-250, 250], xoff: [-150, 150] },
    { bsList: [0.2, 1, 2, 3], sensor: "Si" }),
  P("PETRA III", "P02.1", "PXRD", "Varex XRpad2", "4343",
    { energy: 60, dist: 1700, rota: 0, tilt: 0, yoff: 0, xoff: 0, bs: 4, bsdist: 452 },
    { energy: [60, 60], dist: [250, 2290], rota: [-60, 60], tilt: [-25, 25], yoff: [-250, 250], xoff: [-150, 150] },
    { bsList: [4], sensor: "CsI" }),
  P("PETRA III", "P21.1", "PXRD", "PILATUS3", "2M",
    { energy: 101, dist: 1000, rota: 0, tilt: 0, yoff: 0, xoff: 0, bs: 3, bsdist: 50 },
    { energy: [15, 105], dist: [300, 3000], rota: [-60, 60], tilt: [-25, 25], yoff: [-250, 250], xoff: [-150, 150] },
    { bsList: [2, 3, 4, 5], sensor: "CdTe" }),
  P("PETRA III", "P21.1", "PDF", "Perkin-Elmer XRD", "1621",
    { energy: 101, dist: 1000, rota: 0, tilt: 0, yoff: 0, xoff: 0, bs: 3, bsdist: 50 },
    { energy: [15, 105], dist: [300, 3000], rota: [-60, 60], tilt: [-25, 25], yoff: [-250, 250], xoff: [-150, 150] },
    { bsList: [2, 3, 4, 5], sensor: "CsI" }),
];

export const presetId = (p) => `${p.facility} · ${p.beamline} · ${p.instrument}`;

// An xrdPlanner settings file ({geo, plo, lmt, ...}) -> preset of this page.
// Returns null when the object is not such a file.
export function presetFromXrdPlanner(obj, detNames) {
  if (!obj || typeof obj !== "object" || !obj.geo) return null;
  const g = obj.geo, l = obj.lmt || {}, p = obj.plo || {};
  const det = detNames.find((n) => n.toLowerCase() === String(g.det_type || "").toLowerCase());
  const num = (x, d) => (Number.isFinite(+x) ? +x : d);
  const range = (k, a, b) => (Number.isFinite(+l[k + "_min"]) && Number.isFinite(+l[k + "_max"]) ? [+l[k + "_min"], +l[k + "_max"]] : [a, b]);
  return {
    facility: g.facility || "Imported", beamline: g.beamline || "", instrument: g.instrument || "settings file",
    det: det || null, detMissing: det ? null : g.det_type, model: String(g.det_size || ""),
    set: {
      energy: num(g.ener, 21), dist: num(g.dist, 150), rota: num(g.rota, 0), tilt: num(g.tilt, 0),
      yoff: num(g.voff ?? g.yoff, 0), xoff: num(g.hoff ?? g.xoff, 0),
      bs: g.bssz === "None" || g.bssz == null ? 0 : num(g.bssz, 0), bsdist: num(g.bsdx, 40),
    },
    lim: {
      energy: range("ener", 3, 100), dist: range("dist", 20, 2000), rota: range("rota", -80, 80),
      tilt: range("tilt", -45, 45), yoff: range("voff", -400, 400), xoff: range("hoff", -400, 400),
    },
    bsList: Array.isArray(g.bs_list) ? g.bs_list.map(Number).filter(Number.isFinite) : undefined,
    pol: Number.isFinite(+p.polarisation_fac) ? +p.polarisation_fac : undefined,
    sensor: p.sensor_material,
    unit: ["tth", "d", "q", "s"][g.unit] || undefined,
  };
}
