"""Connection to Interactive Brokers TWS or IB Gateway running on this PC.

Market data comes from your own IBKR account (CME Real-Time L1, about $1.55 a
month, waived above $20 commission). Nothing here places orders: the connection
is opened read only.
"""
from __future__ import annotations

import asyncio
import logging
import math
import os
import time

log = logging.getLogger("lwtv.ibkr")

# TWS live 7496, TWS paper 7497, Gateway live 4001, Gateway paper 4002
DEFAULT_PORTS = [4001, 7496, 4002, 7497]

_ib = None
_lock = asyncio.Lock()
_down_until = 0.0
_last_error = ""


def nan_to_none(v):
    try:
        return None if v is None or math.isnan(v) else float(v)
    except TypeError:
        return None


def status() -> dict:
    return {"connected": bool(_ib and _ib.isConnected()), "port": status_port(), "last_error": _last_error}


def _ports() -> list[int]:
    p = os.getenv("IBKR_PORT", "").strip()
    return [int(p)] if p.isdigit() else DEFAULT_PORTS


async def get_ib():
    """Return a connected IB client, or raise ConnectionError fast (results cached
    for 20s so a missing TWS does not slow every request)."""
    global _ib, _down_until, _last_error
    from ib_async import IB
    from ib_async.ib import StartupFetch

    if _ib is not None and _ib.isConnected():
        return _ib
    if time.time() < _down_until:
        raise ConnectionError(_last_error or "TWS / IB Gateway not reachable")
    async with _lock:
        if _ib is not None and _ib.isConnected():
            return _ib
        host = os.getenv("IBKR_HOST", "127.0.0.1")
        client_id = int(os.getenv("IBKR_CLIENT_ID", "71"))
        errors = []
        for port in _ports():
            ib = IB()
            ib.errorEvent += _on_error
            try:
                await ib.connectAsync(host, port, clientId=client_id, timeout=3, readonly=True, fetchFields=StartupFetch(0))
                ib.reqMarketDataType(1)  # 1 = live. Without a CME subscription IB answers with error 354
                _ib = ib
                _last_error = ""
                log.info("connected to IBKR on %s:%s", host, port)
                return ib
            except Exception as e:
                errors.append(f"{port}: {type(e).__name__}")
                try:
                    ib.disconnect()
                except Exception:
                    pass
        _last_error = "TWS / IB Gateway not reachable on " + ", ".join(errors)
        _down_until = time.time() + 20
        log.warning(_last_error)
        raise ConnectionError(_last_error)


def _on_error(req_id, code, msg, *rest):
    global _last_error
    # 2104/2106/2158 etc. are "data farm connection is OK" notices
    if code in (2104, 2106, 2107, 2108, 2158, 2119):
        return
    _last_error = f"IBKR {code}: {msg}"
    log.warning("IBKR error %s (req %s): %s", code, req_id, msg)


async def reset():
    """Drop the connection so the next request reconnects with the new settings."""
    global _ib, _down_until, _last_error
    async with _lock:
        if _ib is not None:
            try:
                _ib.disconnect()
            except Exception:
                pass
        _ib = None
        _down_until = 0.0
        _last_error = ""


def status_port() -> int | None:
    try:
        return _ib.client.port if _ib is not None and _ib.isConnected() else None
    except Exception:
        return None


async def close():
    if _ib is not None:
        try:
            _ib.disconnect()
        except Exception:
            pass
