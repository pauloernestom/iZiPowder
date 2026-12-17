// Detector geometry for the experiment planner.
//
// Lab frame: z along the primary beam, y up, x horizontal (to the right when
// looking from the sample towards the detector). The sample sits at the origin.
//
// The detector face is always tangent to a goniometer circle of radius D (the
// sample-to-detector distance) centred on the sample:
//   * rotation moves the detector up along that circle (about the x axis),
//   * tilt rolls the flat detector further along the circle, so the point of
//     normal incidence (PONI) moves by D * tilt along the face while D stays fixed,
//   * the vertical and horizontal offsets slide the detector within its own plane.
// These are the conventions described in the xrdPlanner documentation
// (L. Krause et al., J. Synchrotron Rad. 31 (2024)); the code here is an
// independent implementation.

export const HC = 12.398419843320026; // keV * Angstrom
export const DEG = Math.PI / 180;

export const keVToWavelength = (keV) => HC / keV;

// ---- detector layout -------------------------------------------------------

// spec: {pxs mm, hmp px, vmp px, hgp px, vgp px, cbh px}, size: [modules across, modules down]
// Returns modules as rectangles in face coordinates (mm, origin at the detector centre).
export function detectorLayout(spec, size) {
  const [hmn, vmn] = size;
  const p = spec.pxs;
  const mw = spec.hmp * p, mh = spec.vmp * p;
  const gx = spec.hgp * p, gy = spec.vgp * p, hole = (spec.cbh || 0) * p;
  const centreCol = hmn % 2 === 0 && hole > 0 ? hmn / 2 : -1;
  const cols = [];
  let x = 0;
  for (let i = 0; i < hmn; i++) {
    if (i > 0) x += gx + (i === centreCol ? hole : 0);
    cols.push(x);
    x += mw;
  }
  const width = x;
  const height = vmn * mh + (vmn - 1) * gy;
  const modules = [];
  for (let i = 0; i < hmn; i++) {
    for (let j = 0; j < vmn; j++) {
      modules.push({ u: cols[i] - width / 2, w: j * (mh + gy) - height / 2, du: mw, dw: mh });
    }
  }
  return { width, height, modules, pixel: p, pixelsX: Math.round(width / p), pixelsY: Math.round(height / p) };
}

// ---- detector pose -----------------------------------------------------------

// g: {energy keV, dist mm, rota deg, tilt deg, xoff mm, yoff mm}
export function makeGeometry(g) {
  const psi = (g.rota + g.tilt) * DEG;
  const tilt = g.tilt * DEG;
  const D = g.dist;
  const n = [0, Math.sin(psi), Math.cos(psi)];      // face normal (towards the detector)
  const ev = [0, Math.cos(psi), -Math.sin(psi)];    // face "up"
  const eh = [1, 0, 0];                             // face "right"
  const poniLab = [0, D * n[1], D * n[2]];
  const shift = -D * tilt + g.yoff;                 // centre relative to PONI, along ev
  const centre = [g.xoff, poniLab[1] + shift * ev[1], poniLab[2] + shift * ev[2]];
  const lambda = keVToWavelength(g.energy);
  const geo = { ...g, psi, D, n, ev, eh, centre, lambda };
  // PONI and beam centre (point of beam incidence) in face coordinates
  geo.poni = toFace(geo, poniLab) || { u: 0, w: 0 };
  geo.beam = Math.cos(psi) > 1e-9 ? toFace(geo, [0, 0, D / Math.cos(psi)]) : null;
  return geo;
}

// face coordinates -> lab point
export function toLab(geo, u, w) {
  const c = geo.centre, ev = geo.ev;
  return [c[0] + u, c[1] + w * ev[1], c[2] + w * ev[2]];
}

// lab point already in the detector plane -> face coordinates
function toFace(geo, P) {
  const c = geo.centre, ev = geo.ev;
  const r = [P[0] - c[0], P[1] - c[1], P[2] - c[2]];
  return { u: r[0], w: r[1] * ev[1] + r[2] * ev[2] };
}

// unit direction from the sample -> face coordinates, or null when it misses the plane
export function project(geo, v) {
  const vn = v[1] * geo.n[1] + v[2] * geo.n[2];
  if (vn <= 1e-9) return null;
  const t = geo.D / vn;
  return toFace(geo, [t * v[0], t * v[1], t * v[2]]);
}

// angles at a point of the face
export function anglesAt(geo, u, w) {
  const P = toLab(geo, u, w);
  const L = Math.hypot(P[0], P[1], P[2]);
  const tth = Math.acos(Math.max(-1, Math.min(1, P[2] / L)));
  const chi = Math.atan2(P[1], P[0]);
  return { tth, chi, L, v: [P[0] / L, P[1] / L, P[2] / L] };
}

export const tthAt = (geo, u, w) => {
  const P = toLab(geo, u, w);
  return Math.acos(Math.max(-1, Math.min(1, P[2] / Math.hypot(P[0], P[1], P[2]))));
};

// ---- cones -------------------------------------------------------------------

// Debye-Scherrer cone of opening 2theta (rad) traced on the detector plane.
// Returns polylines (arrays of [u, w]) broken where the cone leaves the plane
// or runs far outside the region of interest.
export function conic(geo, tth, bounds, steps = 720) {
  const s = Math.sin(tth), c = Math.cos(tth);
  const lim = bounds ? Math.max(bounds.width, bounds.height) * 4 : Infinity;
  const segs = [];
  let cur = null;
  let closed = true;
  for (let i = 0; i <= steps; i++) {
    const phi = (i / steps) * 2 * Math.PI;
    const p = project(geo, [s * Math.cos(phi), s * Math.sin(phi), c]);
    if (!p || Math.abs(p.u) > lim || Math.abs(p.w) > lim) {
      closed = false;
      if (cur && cur.length > 1) segs.push(cur);
      cur = null;
      continue;
    }
    (cur ||= []).push([p.u, p.w]);
  }
  if (cur && cur.length > 1) segs.push(cur);
  // join the wrap-around piece so an open arc that crosses phi = 0 is one line
  if (!closed && segs.length > 1) {
    const first = segs[0], last = segs[segs.length - 1];
    const a = last[last.length - 1], b = first[0];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6) {
      segs[0] = last.concat(first.slice(1));
      segs.pop();
    }
  }
  return { segs, closed };
}

// ---- coverage ------------------------------------------------------------------

// 2theta range seen by the detector frame (ignores module gaps).
// minFull: largest 2theta whose ring is complete on the detector.
export function coverage(geo, layout, n = 200) {
  const W = layout.width / 2, H = layout.height / 2;
  let max = 0, minEdge = Infinity, argmax = null;
  const edge = (u, w) => {
    const t = tthAt(geo, u, w);
    if (t > max) { max = t; argmax = { u, w }; }
    if (t < minEdge) minEdge = t;
  };
  for (let i = 0; i <= n; i++) {
    const f = -1 + (2 * i) / n;
    edge(f * W, -H); edge(f * W, H); edge(-W, f * H); edge(W, f * H);
  }
  const b = geo.beam;
  const beamInside = !!b && Math.abs(b.u) <= W && Math.abs(b.w) <= H;
  return {
    max, argmax,
    min: beamInside ? 0 : minEdge,
    minFull: beamInside ? minEdge : 0,
    beamInside,
  };
}

// ---- unit conversions ------------------------------------------------------------

export const UNITS = {
  tth: { label: "2θ", unit: "°", from: (t) => t / DEG, to: (x) => x * DEG },
  d: { label: "d", unit: "Å", from: (t, l) => l / (2 * Math.sin(t / 2)), to: (x, l) => 2 * Math.asin(Math.min(1, l / (2 * x))) },
  q: { label: "q", unit: "Å⁻¹", from: (t, l) => (4 * Math.PI * Math.sin(t / 2)) / l, to: (x, l) => 2 * Math.asin(Math.min(1, (x * l) / (4 * Math.PI))) },
  s: { label: "sinθ/λ", unit: "Å⁻¹", from: (t, l) => Math.sin(t / 2) / l, to: (x, l) => 2 * Math.asin(Math.min(1, x * l)) },
};

// ---- intensity correction factors at a direction ---------------------------------

// Apparent intensity left after polarisation, for a horizontal polarisation
// fraction p (1 = fully horizontal, 0.5 = unpolarised, 0 = vertical).
export function polarisation(v, p) {
  return 1 - (p * v[0] * v[0] + (1 - p) * v[1] * v[1]);
}

// Solid angle of a pixel relative to one at the PONI: (D / L)^3 = cos^3(incidence)
export function solidAngle(geo, v) {
  const c = v[1] * geo.n[1] + v[2] * geo.n[2];
  return c * c * c;
}

// ---- instrumental resolution -------------------------------------------------------

// res: {pixel mm, mu 1/mm (sensor), thick mm, sample mm, div rad, bw dE/E}
// Returns the estimated FWHM in 2theta (rad) at face point (u, w), with the
// contribution of each term. Terms are treated as Gaussian and added in quadrature.
export function fwhmAt(geo, res, u, w) {
  const h = 0.02;
  const gu = (tthAt(geo, u + h, w) - tthAt(geo, u - h, w)) / (2 * h);
  const gw = (tthAt(geo, u, w + h) - tthAt(geo, u, w - h)) / (2 * h);
  const g = Math.hypot(gu, gw); // rad per mm along the face
  const a = anglesAt(geo, u, w);
  const cosA = a.v[1] * geo.n[1] + a.v[2] * geo.n[2];
  // pixel size
  const pix = res.pixel * g;
  // parallax in the sensor: mean absorption depth along the ray, seen sideways
  let par = 0;
  if (res.mu > 0 && res.thick > 0) {
    const path = res.thick / cosA;
    const x = res.mu * path;
    const mean = x < 1e-6 ? path / 2 : 1 / res.mu - (path * Math.exp(-x)) / (1 - Math.exp(-x));
    const vu = a.v[0], vw = a.v[1] * geo.ev[1] + a.v[2] * geo.ev[2]; // in-plane part of the ray
    par = mean * Math.abs(vu * gu + vw * gw);
  }
  // finite sample: points of the sample see a pixel under different angles
  const samp = res.sample / a.L;
  const div = res.div;
  const bw = 2 * Math.tan(a.tth / 2) * res.bw;
  const total = Math.sqrt(pix * pix + par * par + samp * samp + div * div + bw * bw);
  return { total, pix, par, samp, div, bw, tth: a.tth };
}

// ---- pyFAI geometry ------------------------------------------------------------------

// pyFAI PONI (metres, radians) for this setup. pyFAI puts the origin at the
// detector corner; rot2 carries rotation + tilt.
export function pyfaiPoni(geo, layout) {
  const poni1 = (layout.height / 2 + geo.poni.w) / 1000;
  const poni2 = (layout.width / 2 + geo.poni.u) / 1000;
  return {
    dist: geo.D / 1000, poni1, poni2, rot1: 0, rot2: -geo.psi, rot3: 0,
    wavelength: geo.lambda * 1e-10,
  };
}
