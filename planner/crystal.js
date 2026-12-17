// Crystallography for the planner: CIF reading, symmetry expansion, powder
// reflection lists with kinematic structure factors, and built-in calibrants.

import XDATA from "./xdata.js";

// ---- unit cell ---------------------------------------------------------------

export function reciprocalMetric(cell) {
  const [a, b, c, al, be, ga] = cell;
  const r = Math.PI / 180;
  const ca = Math.cos(al * r), cb = Math.cos(be * r), cg = Math.cos(ga * r);
  const G = [
    [a * a, a * b * cg, a * c * cb],
    [a * b * cg, b * b, b * c * ca],
    [a * c * cb, b * c * ca, c * c],
  ];
  return invert3(G);
}

function invert3(m) {
  const [[a, b, c], [d, e, f], [g, h, i]] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (!(Math.abs(det) > 1e-12)) throw new Error("The unit cell is degenerate.");
  return [
    [A / det, -(b * i - c * h) / det, (b * f - c * e) / det],
    [B / det, (a * i - c * g) / det, -(a * f - c * d) / det],
    [C / det, -(a * h - b * g) / det, (a * e - b * d) / det],
  ];
}

export function cellVolume(cell) {
  const [a, b, c, al, be, ga] = cell;
  const r = Math.PI / 180;
  const ca = Math.cos(al * r), cb = Math.cos(be * r), cg = Math.cos(ga * r);
  return a * b * c * Math.sqrt(Math.max(0, 1 - ca * ca - cb * cb - cg * cg + 2 * ca * cb * cg));
}

// ---- symmetry operators -----------------------------------------------------------

// "-x+1/2, y-x, 1/4+z" -> [[rx, ry, rz, t], ...] for each output coordinate
export function parseSymop(text) {
  const parts = text.toLowerCase().replace(/\s+/g, "").split(",");
  if (parts.length !== 3) throw new Error(`Cannot read symmetry operator "${text}".`);
  return parts.map((p) => {
    const row = [0, 0, 0, 0];
    const re = /([+-]?)(\d*\.?\d*(?:\/\d*\.?\d+)?)\*?([xyz]?)/g;
    let m, seen = false;
    while ((m = re.exec(p)) && m[0] !== "") {
      seen = true;
      const sign = m[1] === "-" ? -1 : 1;
      let num = 1;
      if (m[2]) {
        const [n, d] = m[2].split("/");
        num = parseFloat(n) / (d ? parseFloat(d) : 1);
      } else if (!m[3]) continue;
      if (m[3]) row["xyz".indexOf(m[3])] += sign * num;
      else row[3] += sign * num;
    }
    if (!seen) throw new Error(`Cannot read symmetry operator "${text}".`);
    return row;
  });
}

const CENTRING = {
  P: [[0, 0, 0]],
  A: [[0, 0, 0], [0, 0.5, 0.5]],
  B: [[0, 0, 0], [0.5, 0, 0.5]],
  C: [[0, 0, 0], [0.5, 0.5, 0]],
  I: [[0, 0, 0], [0.5, 0.5, 0.5]],
  F: [[0, 0, 0], [0, 0.5, 0.5], [0.5, 0, 0.5], [0.5, 0.5, 0]],
  R: [[0, 0, 0], [2 / 3, 1 / 3, 1 / 3], [1 / 3, 2 / 3, 2 / 3]],
};

// the 48 operations of m-3m about the origin (signed permutations)
function cubicOps() {
  const perms = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  const ops = [];
  for (const p of perms) for (let s = 0; s < 8; s++) {
    ops.push([0, 1, 2].map((i) => {
      const row = [0, 0, 0, 0];
      row[p[i]] = (s >> i) & 1 ? -1 : 1;
      return row;
    }));
  }
  return ops;
}

const wrap = (x) => { x %= 1; if (x < 0) x += 1; return x > 1 - 1e-6 ? 0 : x; };

// atoms: [{el, x, y, z, occ, B}], ops: list of parsed operators
export function expandAtoms(atoms, ops, centring = "P") {
  const shifts = CENTRING[centring] || CENTRING.P;
  const out = [];
  for (const at of atoms) {
    const mine = [];
    for (const op of ops) for (const t of shifts) {
      const p = op.map((r, i) => wrap(r[0] * at.x + r[1] * at.y + r[2] * at.z + r[3] + t[i]));
      const dup = mine.some((q) => {
        const dx = Math.abs(q[0] - p[0]), dy = Math.abs(q[1] - p[1]), dz = Math.abs(q[2] - p[2]);
        return Math.min(dx, 1 - dx) < 1e-3 && Math.min(dy, 1 - dy) < 1e-3 && Math.min(dz, 1 - dz) < 1e-3;
      });
      if (!dup) mine.push(p);
    }
    for (const p of mine) out.push({ el: at.el, x: p[0], y: p[1], z: p[2], occ: at.occ, B: at.B });
  }
  return out;
}

// ---- scattering factors -------------------------------------------------------------

const F0 = XDATA.f0;

// "Fe3+", "O2-", "Na+", "Fe", "D" -> key of the f0 table
export function scattererKey(sym) {
  let s = String(sym).trim();
  const m = s.match(/^([A-Za-z]{1,2})(\d*)([+-]?)/);
  if (!m) return null;
  let el = m[1][0].toUpperCase() + (m[1][1] || "").toLowerCase();
  if (!F0[el] && F0[el[0]]) el = el[0];  // "Ow1" style labels
  if (el === "D" || el === "T") el = "H";
  if (!F0[el]) return null;
  if (m[3]) {
    const ion = `${el}${m[2] || "1"}${m[3]}`;
    if (F0[ion]) return ion;
  }
  return el;
}

export function f0(key, s) {
  const [c, a, b] = F0[key];
  const s2 = s * s;
  let f = c;
  for (let i = 0; i < a.length; i++) f += a[i] * Math.exp(-b[i] * s2);
  return f;
}

// ---- reflection list ------------------------------------------------------------------

const HKL_LIMIT = 250000;

// struct: {cell, atoms (expanded, or null for positions only), centring (for
// positions only)}. Returns powder lines sorted by d: {d, F2 (summed over the
// multiplicity), mult, hkl: [h,k,l]}. dmin in Angstrom.
export function reflections(struct, dmin) {
  const Gs = reciprocalMetric(struct.cell);
  const len = struct.cell.slice(0, 3);
  let lim = len.map((x) => Math.ceil(x / dmin));
  // keep the hkl count bounded for huge cells
  let count = (2 * lim[0] + 1) * (2 * lim[1] + 1) * (2 * lim[2] + 1);
  if (count > HKL_LIMIT * 8) {
    const f = Math.cbrt((HKL_LIMIT * 8) / count);
    dmin /= f;
    lim = len.map((x) => Math.ceil(x / dmin));
  }
  const atoms = struct.atoms;
  const keys = atoms ? [...new Set(atoms.map((a) => a.el))] : [];
  const elIdx = atoms ? atoms.map((a) => keys.indexOf(a.el)) : [];
  const allowed = atoms ? null : centringRule(struct.centring || "P");
  const groups = new Map();
  const inv = 1 / (dmin * dmin);
  for (let h = -lim[0]; h <= lim[0]; h++) {
    for (let k = -lim[1]; k <= lim[1]; k++) {
      for (let l = -lim[2]; l <= lim[2]; l++) {
        // half of reciprocal space; Friedel pairs share |F|^2 without anomalous scattering
        if (h < 0 || (h === 0 && (k < 0 || (k === 0 && l <= 0)))) continue;
        const q2 = h * h * Gs[0][0] + k * k * Gs[1][1] + l * l * Gs[2][2]
          + 2 * (h * k * Gs[0][1] + h * l * Gs[0][2] + k * l * Gs[1][2]);
        if (q2 > inv) continue;
        let F2 = 1;
        if (atoms) {
          const s = Math.sqrt(q2) / 2;
          const fs = keys.map((key) => f0(key, s));
          let re = 0, im = 0;
          for (let i = 0; i < atoms.length; i++) {
            const a = atoms[i];
            const amp = fs[elIdx[i]] * a.occ * Math.exp(-a.B * s * s);
            const ph = 2 * Math.PI * (h * a.x + k * a.y + l * a.z);
            re += amp * Math.cos(ph);
            im += amp * Math.sin(ph);
          }
          F2 = re * re + im * im;
          if (F2 < 1e-6) continue;
        } else if (!allowed(h, k, l)) continue;
        const d = 1 / Math.sqrt(q2);
        const key = Math.round(d * 1e5);
        let g = groups.get(key) || groups.get(key - 1) || groups.get(key + 1);
        if (!g) { g = { d, F2: 0, mult: 0, hkl: [h, k, l] }; groups.set(key, g); }
        g.F2 += 2 * F2;
        g.mult += 2;
        if (betterLabel([h, k, l], g.hkl)) g.hkl = [h, k, l];
      }
    }
  }
  return { lines: [...groups.values()].sort((a, b) => b.d - a.d), dmin };
}

function betterLabel(a, b) {
  const neg = (x) => x.filter((v) => v < 0).length;
  if (neg(a) !== neg(b)) return neg(a) < neg(b);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

function centringRule(c) {
  switch (c) {
    case "I": return (h, k, l) => Math.abs((h + k + l) % 2) === 0;
    case "F": return (h, k, l) => Math.abs((h + k) % 2) === 0 && Math.abs((k + l) % 2) === 0;
    case "C": return (h, k) => Math.abs((h + k) % 2) === 0;
    case "A": return (h, k, l) => Math.abs((k + l) % 2) === 0;
    case "B": return (h, k, l) => Math.abs((h + l) % 2) === 0;
    case "R": return (h, k, l) => ((((-h + k + l) % 3) + 3) % 3) === 0; // obverse, hexagonal axes
    default: return () => true;
  }
}

// ---- CIF -------------------------------------------------------------------------------

function cifTokens(text) {
  const tokens = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith(";")) {
      const buf = [line.slice(1)];
      while (++i < lines.length && !lines[i].startsWith(";")) buf.push(lines[i]);
      tokens.push({ v: buf.join("\n").trim(), q: true });
      continue;
    }
    const re = /'((?:[^']|'(?=\S))*)'(?=\s|$)|"((?:[^"]|"(?=\S))*)"(?=\s|$)|(#.*$)|(\S+)/g;
    let m;
    while ((m = re.exec(line))) {
      if (m[3]) break;
      if (m[1] !== undefined) tokens.push({ v: m[1], q: true });
      else if (m[2] !== undefined) tokens.push({ v: m[2], q: true });
      else tokens.push({ v: m[4], q: false });
    }
  }
  return tokens;
}

// Returns the data blocks of a CIF: [{name, items: {tag: value}, loops: [{tags, rows}]}]
export function parseCif(text) {
  const t = cifTokens(text);
  const blocks = [];
  let blk = null;
  const isTag = (x) => x && !x.q && x.v.startsWith("_");
  const isKey = (x) => x && !x.q && /^(loop_|data_|save_|global_)/i.test(x.v);
  for (let i = 0; i < t.length; i++) {
    const tok = t[i];
    if (!tok.q && /^data_/i.test(tok.v)) {
      blk = { name: tok.v.slice(5), items: {}, loops: [] };
      blocks.push(blk);
    } else if (!blk) {
      continue;
    } else if (!tok.q && /^loop_$/i.test(tok.v)) {
      const tags = [];
      while (isTag(t[i + 1])) tags.push(t[++i].v.toLowerCase());
      const vals = [];
      while (i + 1 < t.length && !isTag(t[i + 1]) && !isKey(t[i + 1])) vals.push(t[++i].v);
      const rows = [];
      for (let r = 0; r + tags.length <= vals.length; r += tags.length) rows.push(vals.slice(r, r + tags.length));
      blk.loops.push({ tags, rows });
    } else if (isTag(tok)) {
      const next = t[i + 1];
      if (next && !isTag(next) && !isKey(next)) { blk.items[tok.v.toLowerCase()] = next.v; i++; }
    }
  }
  return blocks;
}

const num = (s) => {
  if (s === undefined || s === null || s === "?" || s === ".") return NaN;
  return parseFloat(String(s).replace(/\(\d+\)$/, ""));
};

function column(block, names) {
  for (const lp of block.loops) {
    for (const n of names) {
      const i = lp.tags.indexOf(n);
      if (i >= 0) return { loop: lp, values: lp.rows.map((r) => r[i]) };
    }
  }
  for (const n of names) if (block.items[n] !== undefined) return { loop: null, values: [block.items[n]] };
  return null;
}

// Reads the first block of a CIF that has a cell and atom sites.
export function structureFromCif(text, fileName = "") {
  const blocks = parseCif(text);
  const block = blocks.find((b) => b.items["_cell_length_a"] && column(b, ["_atom_site_fract_x"]));
  if (!block) throw new Error("No unit cell with atom sites found in this CIF.");
  const it = block.items;
  const cell = ["a", "b", "c"].map((k) => num(it["_cell_length_" + k]))
    .concat(["alpha", "beta", "gamma"].map((k) => num(it["_cell_angle_" + k] ?? "90")));
  if (cell.some((x) => !(x > 0))) throw new Error("The unit cell in this CIF is incomplete.");
  const warnings = [];

  const opCol = column(block, ["_space_group_symop_operation_xyz", "_symmetry_equiv_pos_as_xyz"]);
  let ops;
  if (opCol) ops = opCol.values.map(parseSymop);
  else {
    ops = [parseSymop("x,y,z")];
    warnings.push("No symmetry operators in the CIF: the atoms were used as listed (P1).");
  }

  const lp = column(block, ["_atom_site_fract_x"]).loop;
  const get = (name) => { const i = lp ? lp.tags.indexOf(name) : -1; return i >= 0 ? (r) => r[i] : () => undefined; };
  const label = get("_atom_site_label"), type = get("_atom_site_type_symbol");
  const fx = get("_atom_site_fract_x"), fy = get("_atom_site_fract_y"), fz = get("_atom_site_fract_z");
  const occ = get("_atom_site_occupancy"), uiso = get("_atom_site_u_iso_or_equiv"), biso = get("_atom_site_b_iso_or_equiv");
  // anisotropic U, averaged when no isotropic value is given
  const aniso = {};
  const an = block.loops.find((l) => l.tags.includes("_atom_site_aniso_u_11"));
  if (an) {
    const li = an.tags.indexOf("_atom_site_aniso_label");
    const ii = ["11", "22", "33"].map((k) => an.tags.indexOf("_atom_site_aniso_u_" + k));
    for (const r of an.rows) aniso[r[li]] = ii.reduce((s, i) => s + num(r[i]), 0) / 3;
  }
  const atoms = [];
  const unknown = new Set();
  for (const r of lp.rows) {
    const sym = type(r) ?? label(r);
    const key = scattererKey(sym);
    if (!key) { unknown.add(sym); continue; }
    let B = num(biso(r));
    if (!(B >= 0)) {
      const U = num(uiso(r));
      B = U >= 0 ? 8 * Math.PI * Math.PI * U : aniso[label(r)] >= 0 ? 8 * Math.PI * Math.PI * aniso[label(r)] : 0.5;
    }
    const o = num(occ(r));
    atoms.push({ el: key, x: num(fx(r)), y: num(fy(r)), z: num(fz(r)), occ: o >= 0 ? o : 1, B });
  }
  if (unknown.size) warnings.push("Skipped atoms of unknown type: " + [...unknown].join(", "));
  if (!atoms.length) throw new Error("None of the atoms in this CIF could be read.");
  const full = expandAtoms(atoms.filter((a) => [a.x, a.y, a.z].every(Number.isFinite)), ops);

  const name = it["_chemical_name_mineral"] || it["_chemical_name_common"] || it["_chemical_formula_sum"]
    || it["_chemical_name_systematic"] || block.name || fileName;
  return {
    name: String(name).replace(/\s+/g, " ").trim(),
    file: fileName,
    cell,
    spaceGroup: it["_space_group_name_h-m_alt"] || it["_symmetry_space_group_name_h-m"] || "",
    formula: it["_chemical_formula_sum"] || "",
    atoms: full,
    asym: atoms.length,
    warnings,
  };
}

// ---- calibrants ------------------------------------------------------------------------------

const R3C = ["x,y,z", "-y,x-y,z", "-x+y,-x,z", "y,x,-z+1/2", "x-y,-y,-z+1/2", "-x,-x+y,-z+1/2",
  "-x,-y,-z", "y,-x+y,-z", "x-y,x,-z", "-y,-x,z+1/2", "-x+y,y,z+1/2", "x,x-y,z+1/2"];
const ID = ["x,y,z"];

// Standard reference materials. Cell parameters are certified/literature values.
const CAL = {
  LaB6: { cell: [4.156826, 4.156826, 4.156826, 90, 90, 90], ops: "m-3m", c: "P",
    atoms: [["La", 0, 0, 0, 0.25], ["B", 0.1996, 0.5, 0.5, 0.35]], note: "NIST SRM 660c" },
  CeO2: { cell: [5.411651, 5.411651, 5.411651, 90, 90, 90], ops: ID, c: "F",
    atoms: [["Ce", 0, 0, 0, 0.3], ["O", 0.25, 0.25, 0.25, 0.6], ["O", 0.75, 0.75, 0.75, 0.6]], note: "NIST SRM 674b" },
  Si: { cell: [5.431144, 5.431144, 5.431144, 90, 90, 90], ops: ID, c: "F",
    atoms: [["Si", 0, 0, 0, 0.47], ["Si", 0.25, 0.25, 0.25, 0.47]], note: "NIST SRM 640f" },
  "Al2O3 (corundum)": { cell: [4.759397, 4.759397, 12.99295, 90, 90, 120], ops: R3C, c: "R",
    atoms: [["Al", 0, 0, 0.35216, 0.3], ["O", 0.30624, 0, 0.25, 0.35]], note: "NIST SRM 676a" },
  "Cr2O3": { cell: [4.95876, 4.95876, 13.5942, 90, 90, 120], ops: R3C, c: "R",
    atoms: [["Cr", 0, 0, 0.34748, 0.3], ["O", 0.3057, 0, 0.25, 0.4]], note: "NIST SRM 674b" },
  ZnO: { cell: [3.24982, 3.24982, 5.20661, 90, 90, 120], ops: ID, c: "P",
    atoms: [["Zn", 1 / 3, 2 / 3, 0, 0.5], ["Zn", 2 / 3, 1 / 3, 0.5, 0.5], ["O", 1 / 3, 2 / 3, 0.3819, 0.6], ["O", 2 / 3, 1 / 3, 0.8819, 0.6]], note: "NIST SRM 674b" },
  NaCl: { cell: [5.6402, 5.6402, 5.6402, 90, 90, 90], ops: ID, c: "F",
    atoms: [["Na", 0, 0, 0, 1.6], ["Cl", 0.5, 0.5, 0.5, 1.2]] },
  Ni: { cell: [3.5240, 3.5240, 3.5240, 90, 90, 90], ops: ID, c: "F", atoms: [["Ni", 0, 0, 0, 0.4]] },
  Cu: { cell: [3.6149, 3.6149, 3.6149, 90, 90, 90], ops: ID, c: "F", atoms: [["Cu", 0, 0, 0, 0.55]] },
  Al: { cell: [4.0495, 4.0495, 4.0495, 90, 90, 90], ops: ID, c: "F", atoms: [["Al", 0, 0, 0, 0.85]] },
  Au: { cell: [4.0782, 4.0782, 4.0782, 90, 90, 90], ops: ID, c: "F", atoms: [["Au", 0, 0, 0, 0.6]] },
};

export const CALIBRANTS = [...Object.keys(CAL), "AgBh (silver behenate)"];

export function calibrant(name) {
  if (name.startsWith("AgBh")) {
    // lamellar long period d(001) = 58.380 A; 00l lines only
    return { name, lines: Array.from({ length: 24 }, (_, i) => ({ d: 58.38 / (i + 1), F2: 1, mult: 2, hkl: [0, 0, i + 1] })) };
  }
  const c = CAL[name];
  const ops = (c.ops === "m-3m" ? cubicOps() : c.ops.map(parseSymop));
  const atoms = expandAtoms(c.atoms.map(([el, x, y, z, B]) => ({ el, x, y, z, occ: 1, B })), ops, c.c);
  return { name, cell: c.cell, atoms, note: c.note || "" };
}
