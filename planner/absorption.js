// Sample absorption, transmission and fluorescence for the planner.
// Data (XrayDB): Elam photoabsorption and scattering cross sections, absorption
// edges with fluorescence yields and jump ratios, and emission lines.

import ABS from "./absdata.js";
import XDATA from "./xdata.js";

export const ELEMENTS = Object.keys(ABS.photo);

function loglog(t, E) {
  if (!t || !t.length) return 0;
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

// mass attenuation coefficients, cm^2/g
export const muPhoto = (el, E) => loglog(ABS.photo[el], E);
export const muTotal = (el, E) => loglog(ABS.photo[el], E) + loglog(ABS.scat[el], E);

const elementOf = (key) => {
  const m = String(key).match(/^[A-Z][a-z]?/);
  return m && ABS.photo[m[0]] ? m[0] : null;
};

// "Ca(OH)2", "O2 Ti", "La B6", "Fe0.95O" -> {El: count}
export function parseFormula(text) {
  const src = String(text).replace(/\s+/g, "");
  if (!src) throw new Error("Enter a chemical formula, such as Fe2O3.");
  let i = 0;
  const group = () => {
    const out = {};
    while (i < src.length && src[i] !== ")") {
      let part;
      if (src[i] === "(") {
        i++;
        part = group();
        if (src[i] !== ")") throw new Error("Unbalanced parentheses in the formula.");
        i++;
      } else {
        const m = src.slice(i).match(/^[A-Z][a-z]?/);
        if (!m) throw new Error(`Cannot read the formula at "${src.slice(i)}".`);
        if (!ABS.photo[m[0]]) throw new Error(`Unknown element "${m[0]}".`);
        part = { [m[0]]: 1 };
        i += m[0].length;
      }
      const n = src.slice(i).match(/^\d*\.?\d+/);
      const k = n ? parseFloat(n[0]) : 1;
      if (n) i += n[0].length;
      for (const [el, c] of Object.entries(part)) out[el] = (out[el] || 0) + c * k;
    }
    return out;
  };
  const f = group();
  if (i < src.length) throw new Error("Unbalanced parentheses in the formula.");
  if (!Object.keys(f).length) throw new Error("Enter a chemical formula, such as Fe2O3.");
  return f;
}

export function formulaText(comp) {
  const fmt = (n) => (Math.abs(n - 1) < 1e-6 ? "" : String(+n.toPrecision(4)));
  return Object.entries(comp).map(([el, n]) => el + fmt(n)).join("");
}

export const molarMass = (comp) => Object.entries(comp).reduce((s, [el, n]) => s + n * XDATA.mass[el], 0);

// composition of the unit cell and crystal density (g/cm3) from an expanded structure
export function compositionFromStructure(struct, volume) {
  const comp = {};
  for (const a of struct.atoms) {
    const el = elementOf(a.el);
    if (el) comp[el] = (comp[el] || 0) + a.occ;
  }
  const density = volume > 0 ? molarMass(comp) / (volume * 0.602214076) : 0;
  return { comp, density };
}

export function massFractions(comp) {
  const M = molarMass(comp);
  return Object.fromEntries(Object.entries(comp).map(([el, n]) => [el, (n * XDATA.mass[el]) / M]));
}

// mu/rho of a compound, cm^2/g
export function muRho(comp, E, total = true) {
  const w = massFractions(comp);
  let mu = 0;
  for (const [el, f] of Object.entries(w)) mu += f * (total ? muTotal(el, E) : muPhoto(el, E));
  return mu;
}

// Fluorescence lines excited by a beam of energy E (keV). The weight of a line
// estimates the photons it emits per absorbed beam photon: share of
// photoabsorption by the element, share of that in the shell (1 - 1/jump),
// fluorescence yield, and the line's branching ratio. Coster-Kronig
// transitions between L subshells are ignored.
export function fluorescence(comp, E) {
  const w = massFractions(comp);
  let muAll = 0;
  for (const [el, f] of Object.entries(w)) muAll += f * muPhoto(el, E);
  const out = [];
  for (const [el, f] of Object.entries(w)) {
    const share = (f * muPhoto(el, E)) / muAll;
    const edges = ABS.edges[el] || {};
    // the beam reaches deeper shells only after the shallower edges: weight the L shells by what K leaves
    let left = 1;
    for (const lv of ["K", "L1", "L2", "L3"]) {
      const ed = edges[lv];
      if (!ed || ed[0] > E) continue;
      const [, yieldF, jump] = ed;
      const pShell = left * (1 - 1 / jump);
      left -= pShell;
      for (const [name, init, Eline, rel] of ABS.lines[el] || []) {
        if (init !== lv) continue;
        out.push({ el, name, shell: lv, E: Eline, weight: share * pShell * yieldF * rel });
      }
    }
  }
  return out.sort((a, b) => b.weight - a.weight);
}

// absorption edges of the composition, sorted by energy
export function edgesOf(comp) {
  const out = [];
  for (const el of Object.keys(comp)) {
    for (const [lv, ed] of Object.entries(ABS.edges[el] || {})) out.push({ el, level: lv, E: ed[0] });
  }
  return out.sort((a, b) => a.E - b.E);
}
