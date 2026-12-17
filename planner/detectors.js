// Detector bank and sensor materials.
//
// pxs: pixel size (mm); hmp/vmp: module size (px, across/down);
// hgp/vgp: gap between modules (px); cbh: extra central gap (px, MPCCD beam hole);
// size: model -> [modules across, modules down].
// Specifications follow the manufacturers' data sheets, as collected in the
// detector bank of xrdPlanner (L. Krause).
export const DETECTORS = {
  "PILATUS3": { pxs: 0.172, hmp: 487, vmp: 195, hgp: 7, vgp: 17, cbh: 0,
    size: { "100K": [1, 1], "300K": [1, 3], "1M": [2, 5], "2M": [3, 8], "6M": [5, 12] } },
  "PILATUS4": { pxs: 0.150, hmp: 513, vmp: 255, hgp: 7, vgp: 20, cbh: 0,
    size: { "1M": [2, 4], "2M": [3, 6], "4M": [4, 8] } },
  "EIGER2": { pxs: 0.075, hmp: 1028, vmp: 512, hgp: 12, vgp: 38, cbh: 0,
    size: { "500K": [1, 1], "1M": [1, 2], "4M": [2, 4], "9M": [3, 6], "16M": [4, 8] } },
  "MPCCD": { pxs: 0.050, hmp: 1024, vmp: 512, hgp: 18, vgp: 27, cbh: 60,
    size: { "4M": [2, 4] } },
  "Rayonix MX-HS": { pxs: 0.039, hmp: 1920, vmp: 1920, hgp: 0, vgp: 0, cbh: 0,
    size: { "MX225-HS": [3, 3], "MX300-HS": [4, 4] } },
  "PHOTON II": { pxs: 0.135, hmp: 768, vmp: 512, hgp: 0, vgp: 0, cbh: 0,
    size: { "7": [1, 1], "14": [1, 2] } },
  "PHOTON III": { pxs: 0.135, hmp: 768, vmp: 512, hgp: 0, vgp: 0, cbh: 0,
    size: { "7": [1, 1], "14": [1, 2], "28": [2, 2] } },
  "Perkin-Elmer XRD": { pxs: 0.200, hmp: 1024, vmp: 1024, hgp: 0, vgp: 0, cbh: 0,
    size: { "0822": [1, 1], "1621": [2, 2] } },
  "Varex XRpad2": { pxs: 0.100, hmp: 4288, vmp: 4288, hgp: 0, vgp: 0, cbh: 0,
    size: { "4343": [1, 1] } },
  "CITIUS": { pxs: 0.0726, hmp: 728, vmp: 384, hgp: 22, vgp: 36, cbh: 0,
    size: { "20.2M": [6, 12] } },
};

// Sensor materials: density (g/cm3) and formula (element: atoms per formula unit)
export const SENSORS = {
  "Si": { rho: 2.329, f: { Si: 1 } },
  "CdTe": { rho: 5.85, f: { Cd: 1, Te: 1 } },
  "GaAs": { rho: 5.3176, f: { Ga: 1, As: 1 } },
  "Ge": { rho: 5.323, f: { Ge: 1 } },
  "CsI": { rho: 4.51, f: { Cs: 1, I: 1 } },
  "Gd2O2S": { rho: 7.34, f: { Gd: 2, O: 2, S: 1 } },
};
