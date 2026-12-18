# iZiPowder

A graphical, in-browser converter for X-ray powder diffraction files, built on
the [xrdconv](https://pypi.org/project/xrdconv/) Python library.

Drop one or many diffraction files on the page to see each pattern, its
wavelength, scans and metadata, then convert them to any of the 24 writable
formats. A single file downloads directly; several files download as a zip.

![iZiPowder](docs/screenshot.jpg)

Everything runs in the browser: xrdconv runs under
[Pyodide](https://pyodide.org) (Python compiled to WebAssembly) inside a web
worker, so files are never uploaded anywhere and no server code is needed.

## Formats

Reads 28 formats and writes 24, the same as xrdconv: Bruker RAW (v1 to v4),
BRML and UXD, PANalytical XRDML, Shimadzu RAW, Philips RD, SD and UDF, Rigaku
RAS, RASX and ASC, GSAS STD, ESD and FXYE, powder CIF, MDI Jade, Sietronics
CPI, Riet7, DBWS, XDD, Fit2D CHI, PSI DMC, XPowder PLV, Excel (.xlsx),
NeXus/HDF5, and XY / XYE / CSV text. Gzip-compressed files (`.gz`) open too. Click
**Supported formats** in the app for the full table.

## Features

* Format detection from file content, as in xrdconv.
* Interactive plot (zoom, pan, PNG export), log scale, counts or cps, overlay of all open files.
* Summary of sample, date, wavelength and every scan, plus the raw metadata.
* Files with several scans: keep them all (one output per scan when the
  target holds only one), merge them, or keep the first.
* 2θ or Q (Q = 4π sin θ / λ, in Å⁻¹) on the x axis, for the plot and for XY / XYE / CSV / CHI / Excel
  output. Each file's own wavelength is used when it stores one; for files
  without one, enter the wavelength (Å) or the X-ray energy (keV, λ = 12.398 / E).
* Background removal, under the plot:
  * **Manual points**: click the pattern between the peaks to place anchor
    points (click a point, or its chip, to remove it; Undo, Clear points), and
    pick the polynomial order (1 to 10, lowered automatically when there are
    too few points). Each point takes the local intensity of the pattern.
  * **Automatic**: SNIP peak clipping (with the widest feature that counts as a
    peak, default 1/30 of the scan) or an iterative polynomial fit of a chosen order.
  * The curve is drawn live over the data. **Subtract background** plots the net
    pattern and writes it in the converted files; **Download background curve**
    saves the curve itself in the chosen format and x axis. Points are kept per
    file; the method and orders apply to every file.
  * Works in 2θ or Q; the background is always fitted on the file's own axis.
* Optional header for XY / XYE / CSV output, optional Rigaku attenuator correction on reading.
* Warnings from xrdconv (rounded counts, clipped values, uneven steps) are shown next to the result.

## Experiment planner

The second page, `planner.html`, plans a diffraction experiment with an area
detector, in the spirit of [xrdPlanner](https://github.com/LennardKrause/xrdPlanner)
(L. Krause et al., [J. Synchrotron Rad. 31 (2024)](https://doi.org/10.1107/S1600577523011086)).
It is an independent JavaScript implementation that follows the geometry
conventions documented by xrdPlanner (which is a GPL-3.0 desktop application;
none of its code is used here). Please cite the xrdPlanner article when the
planner helps your work.

* Detector bank (PILATUS3/4, EIGER2, MPCCD, Rayonix, PHOTON, Perkin-Elmer, Varex, CITIUS) drawn module by module.
* Energy (or wavelength), distance, rotation, tilt, vertical and horizontal offset, beamstop size and distance.
* Zoom into any part of the detector: drag a box, Shift + drag to pan, double-click, Ctrl + wheel or pinch, or the + / − / Fit buttons.
* Rings of constant 2θ, d, q or sinθ/λ, the highest angle and best d-spacing reached, the angle up to which rings are complete, beam centre and PONI.
* Reference rings for calibrants (LaB6, CeO2, Si, Al2O3, Cr2O3, ZnO, NaCl, Ni, Cu, Al, Au, silver behenate),
  for any unit cell and lattice centring, or from a CIF file with intensities
  calculated from the structure (kinematic, no anomalous scattering). Click a ring for its hkl.
* Overlays of polarisation, solid angle, 2θ and estimated instrumental FWHM.
  The FWHM adds pixel size, sensor parallax (from the sensor's absorption), sample size,
  divergence and bandwidth in quadrature, after
  [Chernyshov et al., Acta Cryst. A77 (2021)](https://doi.org/10.1107/S2053273321007506), with a Caglioti U, V, W fit.
* Simulated 1D powder pattern with those peak widths, with the part covered by the detector shaded.
* Absorption, transmission and fluorescence of the sample (from the CIF or calibrant, or a chemical
  formula and density): μ, attenuation length, μR, transmission versus energy, nearby absorption edges,
  and the fluorescence lines the beam excites, flagged when they lie above the detector's energy threshold.
* Beamline presets (DanMAX, NanoMAX, ID13, ID15A, P02.1, P21.1, from xrdPlanner's settings files) that set the
  detector and starting geometry and limit the sliders to what the instrument reaches. xrdPlanner settings
  files (`.json`) can be loaded directly.
* A detector editor for your own detectors (pixel size, module size, gaps, central hole, models), kept in the
  browser and saved with the setup; xrdPlanner `detector_db.json` files can be imported and exported.
* Downloads: a pyFAI `.poni` file (checked against pyFAI 2026.9), the ring list as CSV, and the setup as JSON; a shareable link.

Scattering factors (Waasmaier-Kirfel), cross sections (Elam), edges, fluorescence yields and
emission lines come from [XrayDB](https://github.com/xraypy/XrayDB) (MIT), in `planner/xdata.js`
and `planner/absdata.js`.

## Run it locally

It is a static site with no build step. Serve the folder with any web server
(opening `index.html` from disk does not work, because browsers block web
workers on `file://`):

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000. The first visit downloads the Python runtime
(about 10 MB, cached afterwards), so it needs an internet connection.

## Layout

| File | Role |
|---|---|
| `index.html`, `style.css` | Page and styles |
| `app.js` | File list, plot (Plotly), conversion and downloads |
| `worker.js` | Web worker that loads Pyodide and xrdconv |
| `py/bridge.py` | Python glue between the page and xrdconv |
| `config.js` | Pyodide and xrdconv versions |
| `planner.html`, `planner/` | Experiment planner: geometry, crystallography, detector bank, page logic |
| `wheels/` | xrdconv wheel, used only when PyPI cannot be reached |

## Updating xrdconv

After a new xrdconv release, change `XRDCONV_REQUIREMENT` in `config.js`,
and replace the wheel in `wheels/` (and `XRDCONV_FALLBACK_WHEEL`) with the new one.

## License

MIT
