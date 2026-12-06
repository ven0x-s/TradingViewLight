"""CME equity index futures: NQ1!, ES1!, MNQ1!, MES1!.

Live, in this order:
1. NinjaTrader 8 on this PC with the LWTVBridge add-on (uses your own NinjaTrader or
   Tradovate data, no extra cost). See ninjatrader/README.md.
2. Interactive Brokers via TWS or IB Gateway on this PC (see README).
Fallback when TWS/Gateway is not running: OpenBB yfinance continuous contracts
(NQ=F ...), about 10 minutes delayed, so the chart still works.
"""
from __future__ import annotations

import asyncio
import logging
import time
from datetime import date, datetime, timezone
from typing import AsyncIterator

from starlette.concurrency import run_in_threadpool

from . import ibkr, ninjatrader as nt
from .openbb_data import NoData, stock_bars
from .timeframes import is_valid, resample_cme, tf_seconds

log = logging.getLogger("lwtv.futures")

# TradingView symbol -> (IB root symbol, yfinance symbol). All four trade on CME.
FUTURES: dict[str, tuple[str, str]] = {
    "NQ1!": ("NQ", "NQ=F"),
    "ES1!": ("ES", "ES=F"),
    "MNQ1!": ("MNQ", "MNQ=F"),
    "MES1!": ("MES", "MES=F"),
}

# target timeframe -> (IB bar size, history duration, live duration)
# IB minute and hour bars are clock aligned, which equals the 18:00 New York session
# alignment. Other intraday timeframes (2h, 45m, 15s ...) are built from the largest IB
# bar size that divides them, 1W/1M from daily bars, all with the CME session rules.
_IB_BASES: list[tuple[str, int, str, str]] = [  # bar size, seconds, history, live
    ("1 hour", 3600, "1 Y", "2 D"),
    ("30 mins", 1800, "2 M", "1 D"),
    ("20 mins", 1200, "40 D", "1 D"),
    ("15 mins", 900, "40 D", "1 D"),
    ("10 mins", 600, "30 D", "1 D"),
    ("5 mins", 300, "20 D", "1 D"),
    ("3 mins", 180, "10 D", "1 D"),
    ("2 mins", 120, "5 D", "1 D"),
    ("1 min", 60, "3 D", "1800 S"),
    ("30 secs", 30, "1 D", "1800 S"),
    ("15 secs", 15, "14400 S", "1800 S"),
    ("10 secs", 10, "14400 S", "1800 S"),
    ("5 secs", 5, "3600 S", "1800 S"),
]
_DAILY = {"1D": ("1 day", "5 Y", "5 D"), "1W": ("1 day", "10 Y", "1 M"), "1M": ("1 day", "15 Y", "2 M")}


def _plan(tf: str) -> tuple[str, str, str, bool]:
    """(bar size, history duration, live duration, native) for a timeframe."""
    if tf in _DAILY:
        size, hist, live = _DAILY[tf]
        return size, hist, live, tf == "1D"
    sec = tf_seconds(tf)
    for size, s, hist, live in _IB_BASES:
        if sec % s == 0:
            return size, hist, live, s == sec
    raise NoData(f"{tf} cannot be built from IBKR bars")


_front: dict[str, tuple[float, object, object]] = {}  # root -> (time, ContFuture, Future)


def is_future(symbol: str) -> bool:
    return symbol.upper() in FUTURES


async def _contracts(ib, root: str):
    """Qualified continuous contract (history) and the current front month (live)."""
    from ib_async import ContFuture, Future

    hit = _front.get(root)
    if hit and time.time() - hit[0] < 3600:
        return hit[1], hit[2]
    cf = ContFuture(root, exchange="CME", currency="USD")
    await ib.qualifyContractsAsync(cf)
    if not cf.conId:
        raise NoData(f"IBKR does not know {root} on CME")
    fut = Future(conId=cf.conId, exchange="CME")
    await ib.qualifyContractsAsync(fut)
    _front[root] = (time.time(), cf, fut)
    return cf, fut


def _bar_time(d) -> int:
    if isinstance(d, datetime):
        if d.tzinfo is None:
            d = d.replace(tzinfo=timezone.utc)
        return int(d.timestamp())
    if isinstance(d, date):  # daily bars come as the trade date
        return int(datetime(d.year, d.month, d.day, tzinfo=timezone.utc).timestamp())
    raise ValueError(f"unexpected bar date {d!r}")


def _to_bars(ib_bars) -> list[dict]:
    out = []
    for b in ib_bars:
        if b.open is None or b.open <= 0:
            continue
        out.append({
            "time": _bar_time(b.date),
            "open": float(b.open), "high": float(b.high), "low": float(b.low), "close": float(b.close),
            "volume": float(b.volume) if b.volume and b.volume > 0 else 0.0,
        })
    out.sort(key=lambda x: x["time"])
    return out


def _shape(base: list[dict], tf: str) -> list[dict]:
    return base if _plan(tf)[3] else resample_cme(base, tf)


async def _ib_history(symbol: str, tf: str) -> dict:
    ib = await ibkr.get_ib()
    root = FUTURES[symbol][0]
    cf, fut = await _contracts(ib, root)
    size, duration, _, native = _plan(tf)
    bars = await ib.reqHistoricalDataAsync(
        cf, endDateTime="", durationStr=duration, barSizeSetting=size,
        whatToShow="TRADES", useRTH=False, formatDate=2, timeout=60,
    )
    base = _to_bars(bars or [])
    if not base:
        raise NoData(f"IBKR returned no bars for {root} ({ibkr.status()['last_error'] or 'no reason given'})")
    return {
        "bars": _shape(base, tf)[-5000:],
        "source": f"IBKR CME {getattr(fut, 'localSymbol', '') or root} ({size}{'' if native else ' resampled to ' + tf})",
        "delayed": False,
        "exchange": "CME via IBKR",
    }


# ---------------------------------------------------------------- NinjaTrader
# (period, value, base seconds, history days, live days); base sizes all divide the
# 23 hour CME session, so end time minus the bar length is the exact bar start.
_NT_BASES: list[tuple[str, int, int, int, int]] = [
    ("minute", 60, 3600, 365, 4),
    ("minute", 30, 1800, 120, 4),
    ("minute", 15, 900, 60, 4),
    ("minute", 5, 300, 30, 3),
    ("minute", 1, 60, 10, 3),
    ("second", 30, 30, 3, 1),
    ("second", 15, 15, 2, 1),
    ("second", 10, 10, 2, 1),
    ("second", 5, 5, 1, 1),
    ("second", 1, 1, 1, 1),
]
_NT_DAILY = {"1D": (800, 5), "1W": (1500, 12), "1M": (3000, 40)}


def _nt_plan(tf: str) -> tuple[str, int, int, int, int, bool]:
    """(period, value, base seconds, history days, live days, native)."""
    if tf in _NT_DAILY:
        hist, live = _NT_DAILY[tf]
        return "day", 1, 0, hist, live, tf == "1D"
    sec = tf_seconds(tf)
    for period, value, s, hist, live in _NT_BASES:
        if sec % s == 0:
            return period, value, s, hist, live, s == sec
    raise NoData(f"{tf} cannot be built from NinjaTrader bars")


def _nt_bar(raw, base_sec: int) -> dict | None:
    try:
        end, o, h, low, c, v = (float(x) for x in raw[:6])
    except (TypeError, ValueError):
        return None
    if o <= 0:
        return None
    return {"time": int(end) - base_sec, "open": o, "high": h, "low": low, "close": c, "volume": max(v, 0.0)}


def _nt_shape(base: list[dict], tf: str) -> list[dict]:
    return base if _nt_plan(tf)[5] else resample_cme(base, tf)


async def _nt_history(symbol: str, tf: str) -> dict:
    root = FUTURES[symbol][0]
    inst = nt.front_contract(root)
    period, value, base_sec, days, _, native = _nt_plan(tf)
    try:
        raw = await nt.request(inst, period, value, days)
    except LookupError as e:
        raise NoData(f"NinjaTrader: {e}") from e
    base = sorted((b for b in (_nt_bar(r, base_sec) for r in raw) if b), key=lambda b: b["time"])
    if not base:
        raise NoData(f"NinjaTrader returned no bars for {inst}. Is NinjaTrader connected to your data?")
    label = f"{value} {period}{'s' if value > 1 else ''}"
    return {
        "bars": _nt_shape(base, tf)[-5000:],
        "source": f"NinjaTrader CME {inst} ({label}{'' if native else ' resampled to ' + tf})",
        "delayed": False,
        "exchange": "CME via NinjaTrader",
    }


async def _nt_live(symbol: str, tf: str) -> AsyncIterator[dict]:
    root = FUTURES[symbol][0]
    inst = nt.front_contract(root)
    period, value, base_sec, _, live_days, _ = _nt_plan(tf)
    raw, mid, q = await nt.request(inst, period, value, live_days, live=True)
    by_time: dict[int, dict] = {}
    for r in raw:
        b = _nt_bar(r, base_sec)
        if b:
            by_time[b["time"]] = b
    keep = 400 if period == "day" else max(50, (tf_seconds(tf) or 60) // max(base_sec, 1) + 5)
    yield {"type": "info", "exchange": "CME via NinjaTrader", "symbol": inst}
    last_bar: dict | None = None
    try:
        while True:
            shaped = _nt_shape([by_time[t] for t in sorted(by_time)][-keep:], tf)
            if shaped:
                cur = shaped[-1]
                if cur != last_bar:
                    if last_bar and cur["time"] > last_bar["time"] and len(shaped) > 1:
                        yield {"type": "bar", "bar": shaped[-2]}
                    last_bar = dict(cur)
                    yield {"type": "bar", "bar": last_bar}
                    yield {"type": "ticker", "last": cur["close"]}
            item = await q.get()
            if item is None:
                yield {"type": "error", "message": f"NinjaTrader stopped the stream ({nt.status()['last_error'] or 'disconnected'})"}
                return
            items = [item]
            while not q.empty():  # coalesce bursts
                nxt = q.get_nowait()
                if nxt is None:
                    break
                items.append(nxt)
            for r in items:
                b = _nt_bar(r, base_sec)
                if b:
                    by_time[b["time"]] = b
            if len(by_time) > keep * 2:
                for t in sorted(by_time)[:-keep]:
                    del by_time[t]
    finally:
        await nt.unsubscribe(mid)


async def history(symbol: str, tf: str) -> dict:
    symbol = symbol.upper()
    if not is_valid(tf):
        raise NoData(f"unknown timeframe {tf}")
    if nt.connected():
        try:
            return await _nt_history(symbol, tf)
        except Exception as e:
            log.error("NinjaTrader history %s %s failed: %s", symbol, tf, e)
    try:
        return await _ib_history(symbol, tf)
    except ConnectionError as e:
        reason = str(e)
    except NoData as e:
        log.error("IBKR history %s %s: %s", symbol, tf, e)
        reason = str(e)
    except Exception as e:
        log.exception("IBKR history %s %s failed", symbol, tf)
        reason = f"IBKR failed: {type(e).__name__}"
    # fallback: delayed yfinance continuous contract
    if tf_seconds(tf) < 60:
        raise NoData(f"{tf} needs NinjaTrader or IBKR. {reason}")
    res = await run_in_threadpool(stock_bars, FUTURES[symbol][1], tf, "cme")
    res["source"] = f"yfinance {FUTURES[symbol][1]}, delayed. Live: start NinjaTrader with the LWTVBridge add-on, or TWS / IB Gateway ({reason})"
    res["exchange"] = "yfinance (vertraagd)"
    return res


async def live(symbol: str, tf: str) -> AsyncIterator[dict]:
    """Stream the running bar and last price from IBKR.

    Uses historical bars with keepUpToDate: IB keeps the forming base bar current,
    so the first bar we send is complete. Base bars are aggregated into the target
    timeframe with the same CME session rules as the history.
    """
    symbol = symbol.upper()
    if nt.connected():
        async for msg in _nt_live(symbol, tf):
            yield msg
        return
    try:
        ib = await ibkr.get_ib()
    except ConnectionError as e:
        yield {"type": "error", "message": f"live needs NinjaTrader (LWTVBridge add-on) or TWS / IB Gateway: {e}"}
        return
    root = FUTURES[symbol][0]
    cf, fut = await _contracts(ib, root)
    size, _, live_dur, _native = _plan(tf)
    bars = await ib.reqHistoricalDataAsync(
        fut, endDateTime="", durationStr=live_dur, barSizeSetting=size,
        whatToShow="TRADES", useRTH=False, formatDate=2, keepUpToDate=True, timeout=60,
    )
    ticker = ib.reqMktData(fut, "", False, False)
    yield {"type": "info", "exchange": "CME via IBKR", "symbol": getattr(fut, "localSymbol", "") or root}
    last_bar: dict | None = None
    last_px = None
    try:
        while ib.isConnected():
            shaped = _shape(_to_bars(bars), tf)
            if shaped:
                cur = shaped[-1]
                if cur != last_bar:
                    if last_bar and cur["time"] > last_bar["time"] and len(shaped) > 1:
                        yield {"type": "bar", "bar": shaped[-2]}  # final state of the bar that just closed
                    last_bar = dict(cur)
                    yield {"type": "bar", "bar": last_bar}
            px = ibkr.nan_to_none(ticker.last)
            if px is not None and px != last_px:
                last_px = px
                yield {
                    "type": "ticker", "last": px,
                    "bid": ibkr.nan_to_none(ticker.bid), "ask": ibkr.nan_to_none(ticker.ask),
                    "high": ibkr.nan_to_none(ticker.high), "low": ibkr.nan_to_none(ticker.low),
                    "volume": ibkr.nan_to_none(ticker.volume),
                }
            await asyncio.sleep(0.25)
        yield {"type": "error", "message": "IBKR connection lost"}
    finally:
        try:
            ib.cancelHistoricalData(bars)
            ib.cancelMktData(fut)
        except Exception:
            pass
