"""Live crypto via ccxt. Binance first; when Binance is blocked (HTTP 451, geo
restriction, network error) we fall back to Kraken, then Coinbase."""
from __future__ import annotations

import asyncio
import logging
from typing import AsyncIterator

import ccxt.async_support as ccxt_async
import ccxt.pro as ccxtpro

from .timeframes import TIMEFRAMES, bucket_start, pick_base, resample, tf_seconds

log = logging.getLogger("lwtv.crypto")

EXCHANGES = ["binance", "kraken", "coinbase"]
# our labels -> ccxt labels
ALIASES = {"1D": "1d", "1W": "1w", "1M": "1M"}

_chosen: str | None = None
_lock = asyncio.Lock()
_rest: dict[str, ccxt_async.Exchange] = {}


async def _probe(ex_id: str) -> ccxt_async.Exchange | None:
    ex = getattr(ccxt_async, ex_id)({"enableRateLimit": True})
    try:
        await ex.load_markets()
        return ex
    except Exception as e:
        log.warning("%s not usable: %s: %s", ex_id, type(e).__name__, str(e)[:200])
        await ex.close()
        return None


async def exchange() -> ccxt_async.Exchange:
    """Return a REST client for the first exchange that works from here."""
    global _chosen
    async with _lock:
        if _chosen and _chosen in _rest:
            return _rest[_chosen]
        for ex_id in EXCHANGES:
            ex = await _probe(ex_id)
            if ex:
                _chosen = ex_id
                _rest[ex_id] = ex
                log.info("crypto exchange: %s", ex_id)
                return ex
        raise RuntimeError("no crypto exchange reachable (binance, kraken, coinbase)")


def resolve_symbol(ex: ccxt_async.Exchange, symbol: str) -> str:
    """BTC/USDT on Binance may be BTC/USD or BTC/USDC elsewhere."""
    symbol = symbol.upper()
    if symbol in ex.markets:
        return symbol
    base, _, quote = symbol.partition("/")
    for q in [quote, "USDT", "USD", "USDC", "EUR"]:
        s = f"{base}/{q}"
        if s in ex.markets:
            return s
    raise ValueError(f"{symbol} not listed on {ex.id}")


async def close_all():
    for ex in _rest.values():
        try:
            await ex.close()
        except Exception:
            pass


async def history(symbol: str, tf: str, target_bars: int = 1500) -> dict:
    ex = await exchange()
    sym = resolve_symbol(ex, symbol)
    base = pick_base(tf, list(ex.timeframes.keys()), ALIASES)
    if base is None:
        raise ValueError(f"{tf} is not available on {ex.id} (smallest candle there is {min(ex.timeframes, key=_ccxt_sec)}); 30s needs Binance")
    base_sec = TIMEFRAMES.get(base) or _ccxt_sec(base)
    tf_sec = tf_seconds(tf)
    factor = 1 if tf_sec <= base_sec else max(1, tf_sec // base_sec)
    want = min(target_bars * factor, 10000)
    page = 1000 if ex.id == "binance" else 720 if ex.id == "kraken" else 300
    since = ex.milliseconds() - want * base_sec * 1000
    rows: list[list] = []
    cursor = since
    for _ in range(12):
        batch = await ex.fetch_ohlcv(sym, base, since=cursor, limit=page)
        if not batch:
            break
        rows.extend(batch)
        nxt = batch[-1][0] + base_sec * 1000
        if nxt <= cursor or len(batch) < 2:
            break
        cursor = nxt
        if cursor >= ex.milliseconds():
            break
    seen = set()
    bars = []
    for t, o, h, l, c, v in rows:
        if t in seen or o is None:
            continue
        seen.add(t)
        bars.append({"time": t // 1000, "open": o, "high": h, "low": l, "close": c, "volume": v or 0.0})
    bars.sort(key=lambda b: b["time"])
    if ALIASES.get(tf, tf) != base:
        bars = resample(bars, tf, anchor="epoch")
    if not bars:
        raise ValueError(f"{ex.id} returned no candles for {sym}")
    return {
        "bars": bars[-target_bars:],
        "source": f"ccxt {ex.id} {sym} ({base}{'' if ALIASES.get(tf, tf) == base else ' resampled to ' + tf})",
        "exchange": ex.id,
        "symbol": sym,
        "base": base,
        "delayed": False,
    }


def _ccxt_sec(label: str) -> int:
    units = {"s": 1, "m": 60, "h": 3600, "d": 86400, "w": 604800, "M": 2592000}
    return int(label[:-1]) * units[label[-1]]


async def live(symbol: str, tf: str) -> AsyncIterator[dict]:
    """Yield {"type": "bar", ...} and {"type": "ticker", ...} messages forever."""
    rest = await exchange()
    sym = resolve_symbol(rest, symbol)
    base = pick_base(tf, list(rest.timeframes.keys()), ALIASES)
    ws = getattr(ccxtpro, rest.id)({"enableRateLimit": True})
    queue: asyncio.Queue = asyncio.Queue(maxsize=1000)
    same = ALIASES.get(tf, tf) == base

    async def candles():
        cur: int | None = None
        parts: dict[int, list] = {}
        if not same:
            # seed the running bucket with the base candles it already holds, so the
            # first live bar is complete and not just what arrived after connect
            try:
                now_s = rest.milliseconds() // 1000
                cur = bucket_start(now_s, tf)
                for t, o, h, l, c, v in await rest.fetch_ohlcv(sym, base, since=cur * 1000, limit=1000):
                    if t // 1000 >= cur:
                        parts[t // 1000] = [o, h, l, c, v or 0.0]
            except Exception as e:
                log.error("seed %s %s: %s", rest.id, sym, e)
                cur, parts = None, {}
        while True:
            try:
                rows = await ws.watch_ohlcv(sym, base)
            except Exception as e:
                log.error("watch_ohlcv %s %s: %s", rest.id, sym, e)
                await queue.put({"type": "error", "message": f"live candles failed on {rest.id}"})
                await asyncio.sleep(5)
                continue
            for t, o, h, l, c, v in rows:
                ts = t // 1000
                if same:
                    await queue.put({"type": "bar", "bar": {"time": ts, "open": o, "high": h, "low": l, "close": c, "volume": v or 0.0}})
                    continue
                start = bucket_start(ts, tf)
                if cur is not None and start < cur:
                    continue
                if cur is None or start != cur:
                    cur, parts = start, {}
                parts[ts] = [o, h, l, c, v or 0.0]
                ks = sorted(parts)
                bar = {
                    "time": start,
                    "open": parts[ks[0]][0],
                    "high": max(p[1] for p in parts.values()),
                    "low": min(p[2] for p in parts.values()),
                    "close": parts[ks[-1]][3],
                    "volume": sum(p[4] for p in parts.values()),
                }
                await queue.put({"type": "bar", "bar": bar})

    async def ticker():
        while True:
            try:
                t = await ws.watch_ticker(sym)
            except Exception as e:
                log.error("watch_ticker %s %s: %s", rest.id, sym, e)
                await asyncio.sleep(5)
                continue
            await queue.put({
                "type": "ticker",
                "last": t.get("last"),
                "bid": t.get("bid"),
                "ask": t.get("ask"),
                "change_pct": t.get("percentage"),
                "high": t.get("high"),
                "low": t.get("low"),
                "volume": t.get("baseVolume"),
            })

    tasks = [asyncio.create_task(candles()), asyncio.create_task(ticker())]
    try:
        yield {"type": "info", "exchange": rest.id, "symbol": sym, "base": base}
        while True:
            yield await queue.get()
    finally:
        for t in tasks:
            t.cancel()
        await ws.close()
