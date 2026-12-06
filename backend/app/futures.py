"""CME equity index futures: NQ1!, ES1!, MNQ1!, MES1!.

With DATABENTO_API_KEY in .env: real time CME Globex data (dataset GLBX.MDP3)
from Databento, history plus a live stream of 1 second bars.
Without a key: OpenBB yfinance continuous contracts (NQ=F ...), about 10 minutes
delayed, so the chart still works.
"""
from __future__ import annotations

import asyncio
import logging
import os
import time
from datetime import datetime, timedelta, timezone
from typing import AsyncIterator

from .openbb_data import NoData, stock_bars
from .timeframes import INTRADAY, TIMEFRAMES, cme_bucket, cme_session_start, resample_cme

log = logging.getLogger("lwtv.futures")

DATASET = "GLBX.MDP3"
# TradingView style symbol -> (Databento continuous symbol, yfinance symbol)
# ".v.0" = the contract with the highest volume, which is how most traders see the
# front month around a roll. GUESS: TradingView's own 1! roll can differ by a day or two.
FUTURES: dict[str, tuple[str, str]] = {
    "NQ1!": ("NQ.v.0", "NQ=F"),
    "ES1!": ("ES.v.0", "ES=F"),
    "MNQ1!": ("MNQ.v.0", "MNQ=F"),
    "MES1!": ("MES.v.0", "MES=F"),
}

# target timeframe -> (databento schema, days of history to request)
_PLAN: dict[str, tuple[str, float]] = {
    "30s": ("ohlcv-1s", 0.5),
    "1m": ("ohlcv-1m", 4),
    "5m": ("ohlcv-1m", 12),
    "10m": ("ohlcv-1m", 20),
    "15m": ("ohlcv-1m", 30),
    "30m": ("ohlcv-1m", 45),
    "1h": ("ohlcv-1h", 120),
    "2h": ("ohlcv-1h", 240),
    "3h": ("ohlcv-1h", 365),
    "4h": ("ohlcv-1h", 365),
    "6h": ("ohlcv-1h", 540),
    # daily and up are built from 1h bars so they follow the 18:00 New York session
    "1D": ("ohlcv-1h", 365 * 4),
    "1W": ("ohlcv-1h", 365 * 8),
    "1M": ("ohlcv-1h", 365 * 12),
}

_cache: dict[tuple[str, str, int], tuple[float, list[dict]]] = {}
CACHE_SECONDS = 60


def is_future(symbol: str) -> bool:
    return symbol.upper() in FUTURES


def has_key() -> bool:
    return bool(os.getenv("DATABENTO_API_KEY"))


def _records_to_bars(store) -> list[dict]:
    bars = []
    for r in store:
        o = getattr(r, "pretty_open", None)
        if o is None:
            continue
        bars.append({
            "time": int(r.ts_event // 1_000_000_000),
            "open": float(r.pretty_open),
            "high": float(r.pretty_high),
            "low": float(r.pretty_low),
            "close": float(r.pretty_close),
            "volume": float(r.volume),
        })
    bars.sort(key=lambda b: b["time"])
    return bars


def _databento_history(symbol: str, tf: str) -> dict:
    import databento as db

    cont, _ = FUTURES[symbol]
    schema, days = _PLAN[tf]
    client = db.Historical(os.environ["DATABENTO_API_KEY"])
    rng = client.metadata.get_dataset_range(dataset=DATASET)
    end = rng.get("end") if isinstance(rng, dict) else None
    end_dt = datetime.fromisoformat(str(end).replace("Z", "+00:00")) if end else datetime.now(timezone.utc)
    start_dt = end_dt - timedelta(days=days)
    key = (cont, schema, int(start_dt.timestamp()) // 3600)
    hit = _cache.get(key)
    if hit and time.time() - hit[0] < CACHE_SECONDS:
        base = hit[1]
    else:
        store = client.timeseries.get_range(
            dataset=DATASET, symbols=[cont], stype_in="continuous", schema=schema,
            start=start_dt.isoformat(), end=end_dt.isoformat(),
        )
        base = _records_to_bars(store)
        _cache[key] = (time.time(), base)
    if not base:
        raise NoData(f"Databento returned no {schema} bars for {cont}")
    native = (schema == "ohlcv-1m" and tf == "1m") or (schema == "ohlcv-1h" and tf == "1h")
    bars = base if native else resample_cme(base, tf)
    return {
        "bars": bars[-5000:],
        "source": f"Databento CME {cont} ({schema}{'' if native else ' resampled to ' + tf})",
        "delayed": False,
        "exchange": "CME via Databento",
    }


def history(symbol: str, tf: str) -> dict:
    symbol = symbol.upper()
    if tf not in TIMEFRAMES:
        raise NoData(f"unknown timeframe {tf}")
    if has_key():
        try:
            return _databento_history(symbol, tf)
        except NoData:
            raise
        except Exception as e:
            log.error("Databento %s %s failed: %s: %s", symbol, tf, type(e).__name__, str(e)[:300])
            raise NoData(f"Databento failed: {type(e).__name__}. See logs/backend.log") from e
    # no key: delayed yfinance continuous contract
    if tf == "30s":
        raise NoData("30s needs DATABENTO_API_KEY (yfinance has nothing below 1 minute)")
    res = stock_bars(FUTURES[symbol][1], tf, anchor="cme")
    res["source"] = f"yfinance {FUTURES[symbol][1]}, delayed. Add DATABENTO_API_KEY to .env for live CME data"
    res["exchange"] = "yfinance (vertraagd)"
    return res


async def live(symbol: str, tf: str) -> AsyncIterator[dict]:
    """Stream bars for the running bucket from Databento 1s bars.

    The subscription replays from the start of the running bucket (Databento allows
    intraday replay up to 24h), so the first bar sent is complete. For 1W and 1M the
    bucket is older than 24h: those bars carry "merge": true and the frontend only
    extends high, low and close of the bar it already has.
    """
    import databento as db

    symbol = symbol.upper()
    if not has_key():
        yield {"type": "error", "message": "live CME data needs DATABENTO_API_KEY in .env"}
        return
    cont, _ = FUTURES[symbol]
    now = int(time.time())
    bucket = cme_bucket(now, tf)
    # 1D buckets are labelled with the trade date; the data starts at 18:00 the day before
    merge = tf in ("1W", "1M")
    replay_from = bucket if tf in INTRADAY else cme_session_start(now)
    replay_from = max(replay_from, now - 23 * 3600)

    client = db.Live(key=os.environ["DATABENTO_API_KEY"])
    client.subscribe(
        dataset=DATASET, schema="ohlcv-1s", symbols=[cont], stype_in="continuous",
        start=datetime.fromtimestamp(replay_from, timezone.utc).isoformat(),
    )
    yield {"type": "info", "exchange": "CME via Databento", "symbol": cont}
    cur: dict | None = None
    last_sent = 0.0
    try:
        async for rec in client:
            if isinstance(rec, db.ErrorMsg):
                log.error("Databento live error: %s", getattr(rec, "err", rec))
                yield {"type": "error", "message": "Databento live error, see logs/backend.log"}
                continue
            if not isinstance(rec, db.OHLCVMsg):
                continue
            ts = int(rec.ts_event // 1_000_000_000)
            start = cme_bucket(ts, tf)
            o, h, l, c, v = (float(rec.pretty_open), float(rec.pretty_high), float(rec.pretty_low), float(rec.pretty_close), float(rec.volume))
            if cur is None or start > cur["time"]:
                if cur is not None:
                    yield {"type": "bar", "bar": dict(cur), "merge": merge}  # final state of the closed bar
                cur = {"time": start, "open": o, "high": h, "low": l, "close": c, "volume": v}
            elif start == cur["time"]:
                cur["high"] = max(cur["high"], h)
                cur["low"] = min(cur["low"], l)
                cur["close"] = c
                cur["volume"] += v
            else:
                continue
            # replayed history arrives in a burst: only send about 4 updates a second
            t = time.monotonic()
            if t - last_sent >= 0.25 or ts >= time.time() - 2:
                last_sent = t
                yield {"type": "bar", "bar": dict(cur), "merge": merge}
                yield {"type": "ticker", "last": c}
    finally:
        try:
            client.stop()
        except Exception:
            pass
        await asyncio.sleep(0)
