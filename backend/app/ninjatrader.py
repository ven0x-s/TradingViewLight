"""Bridge to NinjaTrader 8 on this PC.

The NinjaScript add-on in ninjatrader/LWTVBridge.cs connects to /ws/ninjatrader and
serves bars from whatever data connection NinjaTrader uses (for Rick: his Tradovate
CME subscription). The terminal sends requests, the add-on answers with base bars
(1 minute, 5 seconds, daily ...) that futures.py shapes into the chart timeframe.

Protocol, one JSON object per message:
  backend -> NT  {"op":"sub","id":"7","instrument":"NQ 03-27","period":"minute","value":1,"days":10,"live":true}
                 {"op":"unsub","id":"7"}
  NT -> backend  {"op":"hello","version":1}
                 {"op":"hist","id":"7","bars":[[end,o,h,l,c,v],...]}
                 {"op":"bar","id":"7","bar":[end,o,h,l,c,v]}
                 {"op":"err","id":"7","message":"..."}
Intraday bar times are NinjaTrader's bar END time in epoch seconds (NinjaTrader stamps
bars at their close). Daily bars carry midnight UTC of the trading date.
"""
from __future__ import annotations

import asyncio
import itertools
import logging
import time
from datetime import date, datetime, timedelta, timezone

log = logging.getLogger("lwtv.ninjatrader")

_ws = None  # the connected add-on (starlette WebSocket)
_version = None
_since = 0.0
_last_error = ""
_ids = itertools.count(1)
_pending: dict[str, asyncio.Future] = {}
_queues: dict[str, asyncio.Queue] = {}
_send_lock = asyncio.Lock()


def connected() -> bool:
    return _ws is not None


def status() -> dict:
    return {"connected": connected(), "version": _version, "since": int(_since) if _since else None, "last_error": _last_error}


# ---------------------------------------------------------------- front month
def _third_friday(y: int, m: int) -> date:
    d = date(y, m, 15)
    return d + timedelta(days=(4 - d.weekday()) % 7)


def front_contract(root: str, today: date | None = None) -> str:
    """NinjaTrader name of the front quarterly contract, e.g. 'NQ 03-27'.

    Rolls on the Thursday 8 days before expiry (third Friday of Mar, Jun, Sep, Dec),
    the same day NinjaTrader and most traders move to the next contract.
    """
    today = today or datetime.now(timezone.utc).date()
    y = today.year
    for _ in range(6):
        for m in (3, 6, 9, 12):
            if date(y, m, 1) < date(today.year, today.month, 1):
                continue
            roll = _third_friday(y, m) - timedelta(days=8)
            if today < roll:
                return f"{root} {m:02d}-{y % 100:02d}"
        y += 1
    raise ValueError("no front contract found")


# ---------------------------------------------------------------- connection handling
async def _send(msg: dict) -> None:
    ws = _ws
    if ws is None:
        raise ConnectionError("NinjaTrader is not connected")
    async with _send_lock:
        await ws.send_json(msg)


async def serve(ws) -> None:
    """Run one add-on connection until it closes (called from the websocket route)."""
    global _ws, _version, _since, _last_error
    old = _ws
    _ws, _version, _since = ws, None, time.time()
    if old is not None:
        try:
            await old.close()
        except Exception:
            pass
    log.info("NinjaTrader add-on connected")
    try:
        while True:
            msg = await ws.receive_json()
            op = msg.get("op")
            mid = str(msg.get("id", ""))
            if op == "hello":
                _version = msg.get("version")
            elif op == "hist":
                fut = _pending.pop(mid, None)
                if fut and not fut.done():
                    fut.set_result(msg.get("bars") or [])
            elif op == "bar":
                q = _queues.get(mid)
                if q is not None and msg.get("bar"):
                    q.put_nowait(msg["bar"])
            elif op == "err":
                _last_error = str(msg.get("message", ""))[:300]
                log.error("NinjaTrader: %s", _last_error)
                fut = _pending.pop(mid, None)
                if fut and not fut.done():
                    fut.set_exception(LookupError(_last_error))
                q = _queues.get(mid)
                if q is not None:
                    q.put_nowait(None)
    finally:
        if _ws is ws:
            _ws = None
            log.info("NinjaTrader add-on disconnected")
            for fut in _pending.values():
                if not fut.done():
                    fut.set_exception(ConnectionError("NinjaTrader disconnected"))
            _pending.clear()
            for q in _queues.values():
                q.put_nowait(None)


async def request(instrument: str, period: str, value: int, days: int, live: bool = False, timeout: float = 90):
    """Historical bars; with live=True also returns (id, queue) for the updates."""
    mid = str(next(_ids))
    fut = asyncio.get_running_loop().create_future()
    _pending[mid] = fut
    q: asyncio.Queue | None = None
    if live:
        q = asyncio.Queue()
        _queues[mid] = q
    try:
        await _send({"op": "sub", "id": mid, "instrument": instrument, "period": period,
                     "value": int(value), "days": int(days), "live": bool(live)})
        bars = await asyncio.wait_for(fut, timeout)
    except BaseException:
        _pending.pop(mid, None)
        if live:
            await unsubscribe(mid)
        raise
    return (bars, mid, q) if live else bars


async def unsubscribe(mid: str) -> None:
    _queues.pop(mid, None)
    try:
        await _send({"op": "unsub", "id": mid})
    except Exception:
        pass
