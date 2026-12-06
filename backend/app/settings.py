"""Settings that can be changed from the GUI. They are written to .env, which stays
the only place for keys. Key values are never sent back to the browser."""
from __future__ import annotations

import ipaddress
import logging
import os
import re
from pathlib import Path

log = logging.getLogger("lwtv.settings")

ROOT = Path(__file__).resolve().parents[2]
ENV = ROOT / ".env"

_HOST = re.compile(r"^[A-Za-z0-9.\-]{1,253}$")
_KEY = re.compile(r"^[A-Za-z0-9_\-]{8,128}$")


def _check_host(v: str) -> str:
    v = v.strip()
    if not _HOST.match(v):
        raise ValueError("host: alleen letters, cijfers, punten en streepjes")
    try:
        ipaddress.ip_address(v)
    except ValueError:
        pass
    return v


def _check_int(v, lo: int, hi: int, name: str) -> str:
    if v in ("", None):
        return ""
    n = int(v)
    if not lo <= n <= hi:
        raise ValueError(f"{name} moet tussen {lo} en {hi} liggen")
    return str(n)


def current() -> dict:
    return {
        "ibkr": {
            "host": os.getenv("IBKR_HOST", "127.0.0.1"),
            "port": os.getenv("IBKR_PORT", ""),
            "client_id": os.getenv("IBKR_CLIENT_ID", "71"),
        },
        "keys": {"FRED_API_KEY": bool(os.getenv("FRED_API_KEY"))},
    }


def _write_env(updates: dict[str, str]) -> None:
    lines = ENV.read_text(encoding="utf-8").splitlines() if ENV.exists() else []
    done = set()
    out = []
    for line in lines:
        m = re.match(r"^\s*([A-Z0-9_]+)\s*=", line)
        if m and m.group(1) in updates:
            k = m.group(1)
            out.append(f"{k}={updates[k]}")
            done.add(k)
        else:
            out.append(line)
    for k, v in updates.items():
        if k not in done:
            out.append(f"{k}={v}")
    ENV.write_text("\n".join(out) + "\n", encoding="utf-8")


def update(body: dict) -> dict:
    """Validate, write to .env and apply right away. Raises ValueError on bad input."""
    upd: dict[str, str] = {}
    if "ibkr_host" in body:
        upd["IBKR_HOST"] = _check_host(str(body["ibkr_host"]))
    if "ibkr_port" in body:
        upd["IBKR_PORT"] = _check_int(body["ibkr_port"], 1, 65535, "poort")
    if "ibkr_client_id" in body:
        upd["IBKR_CLIENT_ID"] = _check_int(body["ibkr_client_id"], 0, 999999, "client id") or "71"
    if body.get("fred_api_key"):
        k = str(body["fred_api_key"]).strip()
        if not _KEY.match(k):
            raise ValueError("FRED key ziet er niet geldig uit")
        upd["FRED_API_KEY"] = k
    if body.get("clear_fred_api_key"):
        upd["FRED_API_KEY"] = ""
    if not upd:
        return current()
    _write_env(upd)
    for k, v in upd.items():
        os.environ[k] = v
    log.info("settings changed: %s", ", ".join(sorted(upd)))  # names only, never values
    return current()
