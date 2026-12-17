"""Glue between the web page and xrdconv, run inside Pyodide.

The page keeps no Python objects: every file read is cached here under an id
chosen by the page, and the page asks for summaries, plot data and converted
bytes by that id.
"""

from __future__ import annotations

import io
import json
import math
import warnings
import zipfile
from pathlib import PurePath

import xrdconv
from xrdconv import registry

_patterns: dict = {}
_sources: dict = {}


def _jsonable(value, depth=0):
    """Make metadata printable: numbers, strings, short lists, nested dicts."""
    if depth > 4:
        return str(value)
    if isinstance(value, dict):
        return {str(k): _jsonable(v, depth + 1) for k, v in list(value.items())[:200]}
    if isinstance(value, (list, tuple)):
        items = [_jsonable(v, depth + 1) for v in list(value)[:20]]
        if len(value) > 20:
            items.append(f"... {len(value) - 20} more")
        return items
    if hasattr(value, "tolist"):  # numpy array or scalar
        return _jsonable(value.tolist(), depth)
    if isinstance(value, float):
        return value if math.isfinite(value) else str(value)
    if isinstance(value, (int, str, bool)) or value is None:
        return value
    if isinstance(value, bytes):
        return f"<{len(value)} bytes>"
    return str(value)


def _num(v):
    if v is None:
        return None
    v = float(v)
    return v if math.isfinite(v) else None


def _bytes(data) -> bytes:
    """JS Uint8Array (a JsProxy in Pyodide) or bytes-like to bytes."""
    if hasattr(data, "to_bytes"):
        return data.to_bytes()
    return bytes(data)


def formats() -> str:
    fmts = xrdconv.list_formats()
    for f in fmts:  # which writers can store a Q axis (xrdconv >= 0.3)
        f["q"] = bool(getattr(registry.get(f["name"]), "any_x_axis", False))
    return json.dumps({"version": xrdconv.__version__, "formats": fmts,
                       "q": hasattr(xrdconv.Pattern, "to_q")})


def _file_wavelength(pattern):
    """Wavelength (A) the file gives for Q, or None."""
    try:
        return _num(pattern.q_wavelength())
    except (AttributeError, ValueError):
        return None


def _describe(pattern, handler, caught) -> dict:
    w = pattern.wavelength
    scans = []
    for s in pattern.scans:
        scans.append({
            "points": len(s),
            "start": _num(s.start),
            "stop": _num(s.stop),
            "step": _num(s.step),
            "step_time": _num(s.step_time),
            "y_unit": s.y_unit,
            "x_label": s.x_label,
            "equidistant": bool(s.is_equidistant()),
            "has_sigma": s.sigma is not None,
            "x": s.x.tolist(),
            "y": s.y.tolist(),
            "metadata": _jsonable(s.metadata),
        })
    return {
        "format": handler.name,
        "format_description": handler.description,
        "sample": pattern.sample,
        "comment": pattern.comment,
        "date": pattern.date,
        "wavelength": {
            "anode": w.anode,
            "alpha1": _num(w.alpha1),
            "alpha2": _num(w.alpha2),
            "beta": _num(w.beta),
            "ratio": _num(w.ratio),
            "for_q": _file_wavelength(pattern),
        },
        "scans": scans,
        "metadata": _jsonable(pattern.metadata),
        "warnings": [str(c.message) for c in caught],
    }


def inspect(file_id: str, data, filename: str, fmt: str = "", options_json: str = "{}") -> str:
    """Read a file, cache it under ``file_id`` and return its description as JSON."""
    raw = _bytes(data)
    _sources[file_id] = (raw, filename)
    try:  # gzip-compressed input (e.g. scan.ras.gz), as xrdconv.read does
        from xrdconv.base import gunzip
        raw, filename = gunzip(raw, filename)
    except ImportError:  # xrdconv < 0.2
        pass
    except Exception as e:
        return json.dumps({"error": f"{type(e).__name__}: {e}"})
    opts = json.loads(options_json or "{}")
    bio = io.BytesIO(raw)
    bio.name = filename
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        try:
            handler = registry.get(fmt) if fmt else registry.detect(raw[:8192], filename)
            pattern = xrdconv.read(bio, format=handler.name, **opts)
        except Exception as e:  # report any failure to the page
            _patterns.pop(file_id, None)
            return json.dumps({"error": f"{type(e).__name__}: {e}"})
    _patterns[file_id] = pattern
    return json.dumps(_describe(pattern, handler, caught))


def forget(file_id: str) -> None:
    _patterns.pop(file_id, None)
    _sources.pop(file_id, None)


def _to_q(pattern, axis: dict):
    """Apply the page's x-axis choice: {"x_axis": "q", "wavelength": A, "override": bool}."""
    if (axis or {}).get("x_axis") != "q":
        return pattern
    if not hasattr(pattern, "to_q"):
        raise ValueError(f"xrdconv {xrdconv.__version__} cannot convert to Q (needs 0.3 or later)")
    given = axis.get("wavelength")
    own = _file_wavelength(pattern)
    if own is not None and not axis.get("override"):
        return pattern.to_q()
    if not given:
        raise ValueError("the file holds no wavelength: enter the X-ray wavelength or energy")
    return pattern.to_q(float(given))


def _outputs(file_id: str, to_fmt: str, scans: str, header: bool, axis: dict = None):
    """Yield (name, bytes, warnings) for one input file."""
    pattern = _to_q(_patterns[file_id], axis)
    _raw, filename = _sources[file_id]
    handler = registry.for_writing(to_fmt)
    ext = handler.extensions[0]
    if filename.lower().endswith(".gz"):
        filename = filename[:-3]
    stem = PurePath(filename).stem or "pattern"
    if (axis or {}).get("x_axis") == "q":
        stem += "_q"
    opts = {}
    if handler.name in ("xy", "xye", "csv"):
        opts["header"] = bool(header)

    if scans == "merge":
        jobs = [(stem, pattern.merged())]
    elif scans not in ("all", ""):
        jobs = [(stem, pattern.select(int(scans)))]
    elif len(pattern.scans) > 1 and not handler.multi_scan:
        # a single-scan format: one file per scan, as PowDLL does
        jobs = [(f"{stem}_scan{i + 1}", pattern.select(i)) for i in range(len(pattern.scans))]
    else:
        jobs = [(stem, pattern)]

    for name, p in jobs:
        with warnings.catch_warnings(record=True) as caught:
            warnings.simplefilter("always")
            data = handler.dumps(p, **opts)
        yield name + ext, data, [str(c.message) for c in caught]


def convert(file_ids_json: str, to_fmt: str, scans: str = "all", header: bool = False,
            axis_json: str = "{}") -> dict:
    """Convert files; returns {"files": [(name, bytes)], "errors": [...], "warnings": [...]}

    ``axis_json`` picks the x axis: ``{"x_axis": "q", "wavelength": 1.54,
    "override": false}`` writes Q, with the file's own wavelength unless it
    has none or ``override`` is set.
    """
    axis = json.loads(axis_json or "{}")
    files, errors, warns = [], [], []
    used = set()
    for fid in json.loads(file_ids_json):
        src_name = _sources.get(fid, (b"", fid))[1]
        try:
            for name, data, w in _outputs(fid, to_fmt, scans, header, axis):
                base, n = name, 2
                while name in used:  # two inputs with the same stem
                    p = PurePath(base)
                    name = f"{p.stem}_{n}{p.suffix}"
                    n += 1
                used.add(name)
                files.append((name, data))
                warns.extend(f"{name}: {m}" for m in w)
        except Exception as e:
            errors.append(f"{src_name}: {type(e).__name__}: {e}")
    return {"files": files, "errors": errors, "warnings": warns}


def make_zip(names, blobs) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for name, blob in zip(names, blobs):
            z.writestr(str(name), _bytes(blob))
    return buf.getvalue()
