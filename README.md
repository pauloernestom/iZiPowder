# xrdconv web

A graphical, in-browser converter for X-ray powder diffraction files, built on
the [xrdconv](https://pypi.org/project/xrdconv/) Python library.

Drop one or many diffraction files on the page to see each pattern, its
wavelength, scans and metadata, then convert them to any of the 22 writable
formats. A single file downloads directly; several files download as a zip.

![xrdconv web](docs/screenshot.jpg)

Everything runs in the browser: xrdconv runs under
[Pyodide](https://pyodide.org) (Python compiled to WebAssembly) inside a web
worker, so files are never uploaded anywhere and no server code is needed.

## Formats

Reads 24 formats and writes 22, the same as xrdconv: Bruker RAW (v1 to v4),
BRML and UXD, PANalytical XRDML, Philips RD, SD and UDF, Rigaku RAS, RASX and
ASC, GSAS STD, ESD and FXYE, powder CIF, MDI Jade, Sietronics CPI, Riet7,
DBWS, XDD, Fit2D CHI, PSI DMC, and XY / XYE / CSV text. Click
**Supported formats** in the app for the full table.

## Features

* Format detection from file content, as in xrdconv.
* Interactive plot (zoom, pan, PNG export), log scale, counts or cps, overlay of all open files.
* Summary of sample, date, wavelength and every scan, plus the raw metadata.
* Files with several scans: keep them all (one output per scan when the
  target holds only one), merge them, or keep the first.
* Optional header for XY / XYE / CSV output, optional Rigaku attenuator correction on reading.
* Warnings from xrdconv (rounded counts, clipped values, uneven steps) are shown next to the result.

## Run it locally

It is a static site with no build step. Serve the folder with any web server
(opening `index.html` from disk does not work, because browsers block web
workers on `file://`):

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000. The first visit downloads the Python runtime
(about 10 MB, cached afterwards), so it needs an internet connection.

## Deploy

The `.github/workflows/pages.yml` workflow publishes the site to GitHub Pages.
Enable Pages with source "GitHub Actions" in the repository settings, then run
the workflow from the Actions tab (or add a `push` trigger to deploy on every
push). Pages on a private repository needs a paid GitHub plan. Any static host works as well: copy the files as they are.

## Layout

| File | Role |
|---|---|
| `index.html`, `style.css` | Page and styles |
| `app.js` | File list, plot (Plotly), conversion and downloads |
| `worker.js` | Web worker that loads Pyodide and xrdconv |
| `py/bridge.py` | Python glue between the page and xrdconv |
| `config.js` | Pyodide and xrdconv versions |
| `wheels/` | xrdconv wheel, used only when PyPI cannot be reached |

## Updating xrdconv

After a new xrdconv release, change `XRDCONV_REQUIREMENT` in `config.js`,
and replace the wheel in `wheels/` (and `XRDCONV_FALLBACK_WHEEL`) with the new one.

## License

MIT
