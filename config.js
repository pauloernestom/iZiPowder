// Versions the app runs. Bump XRDCONV_REQUIREMENT after a new xrdconv release.
export const PYODIDE_URL = "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/";
export const XRDCONV_REQUIREMENT = "xrdconv==0.2.0";
// Used only when PyPI cannot be reached.
export const XRDCONV_FALLBACK_WHEEL = "./wheels/xrdconv-0.2.0-py3-none-any.whl";
