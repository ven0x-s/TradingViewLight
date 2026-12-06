"""All non crypto market data goes through OpenBB.

OpenBB 4 exposes obb.equity.price.historical, OpenBB 5 moved it to
obb.yfinance.equity.price.historical. `_route` tries both so either version works.
Nothing here ever fills a gap with a made up number: on failure we raise and the
API answers with "no data".
"""
from __future__ import annotations

import logging
import os
from datetime import date, datetime, timedelta, timezone
from functools import lru_cache
from typing import Any

from .timeframes import is_intraday, is_valid, resample, resample_cme, tf_seconds

log = logging.getLogger("lwtv.openbb")


class NoData(Exception):
    pass


@lru_cache(maxsize=1)
def _obb():
    from openbb import obb  # imported lazily: first import builds the package and takes a while

    key = os.getenv("FRED_API_KEY")
    if key:
        try:
            obb.user.credentials.fred_api_key = key
        except Exception as e:  # pragma: no cover
            log.error("could not set FRED key in OpenBB: %s", type(e).__name__)
    return obb


def set_fred_key(key: str) -> None:
    """Apply a FRED key changed from the GUI without a restart."""
    if _obb.cache_info().currsize:
        try:
            _obb().user.credentials.fred_api_key = key or None
        except Exception as e:
            log.error("could not update FRED key in OpenBB: %s", type(e).__name__)


def _route(*paths: str):
    obb = _obb()
    for p in paths:
        o: Any = obb
        try:
            for part in p.split("."):
                o = getattr(o, part)
            return o
        except AttributeError:
            continue
    raise NoData(f"OpenBB command not found: {paths[0]} (is the provider extension installed?)")


def _records(res) -> list[dict]:
    rows = getattr(res, "results", None) or []
    out = []
    for r in rows:
        if hasattr(r, "model_dump"):
            out.append(r.model_dump())
        elif isinstance(r, dict):
            out.append(r)
    return out


def _ts(d) -> int:
    if isinstance(d, datetime):
        if d.tzinfo is None:
            d = d.replace(tzinfo=timezone.utc)
        return int(d.timestamp())
    if isinstance(d, date):
        return int(datetime(d.year, d.month, d.day, tzinfo=timezone.utc).timestamp())
    if isinstance(d, str):
        return _ts(datetime.fromisoformat(d))
    raise ValueError(f"unknown date {d!r}")


# yfinance native intervals and how far back yahoo serves them
# target -> (yfinance interval, days of history)
_YF_PLAN: dict[str, tuple[str, int | None]] = {
    "1m": ("1m", 7),
    "5m": ("5m", 59),
    "10m": ("5m", 59),
    "15m": ("15m", 59),
    "30m": ("30m", 59),
    "1h": ("1h", 729),
    "2h": ("1h", 729),
    "3h": ("1h", 729),
    "4h": ("1h", 729),
    "6h": ("1h", 729),
    "1D": ("1d", None),
    "1W": ("1W", None),
    "1M": ("1M", None),
}


_YF_BASES = [("1h", 3600, 729), ("30m", 1800, 59), ("15m", 900, 59), ("5m", 300, 59), ("1m", 60, 7)]


def stock_bars(symbol: str, tf: str, anchor: str = "session") -> dict:
    if not is_valid(tf):
        raise NoData(f"unknown timeframe {tf}")
    if tf_seconds(tf) < 60:
        raise NoData(f"{tf} is not available here: yfinance has no data below 1 minute")
    if tf in _YF_PLAN:
        interval, days = _YF_PLAN[tf]
    else:
        # custom intraday timeframe: the largest yfinance interval that divides it
        sec = tf_seconds(tf)
        interval, days = next((i, d) for i, s, d in _YF_BASES if sec % s == 0)
    start = (date.today() - timedelta(days=days)).isoformat() if days else "1990-01-01"
    fn = _route("equity.price.historical", "yfinance.equity.price.historical")
    try:
        res = fn(symbol, provider="yfinance", interval=interval, start_date=start)
    except Exception as e:
        log.error("yfinance %s %s failed: %s", symbol, interval, e)
        raise NoData(f"yfinance returned no data for {symbol}") from e
    bars = []
    for r in _records(res):
        try:
            o, h, l, c = (float(r[k]) for k in ("open", "high", "low", "close"))
        except (KeyError, TypeError, ValueError):
            continue
        bars.append({
            "time": _ts(r["date"]),
            "open": o,
            "high": h,
            "low": l,
            "close": c,
            "volume": float(r.get("volume") or 0.0),
        })
    if not bars:
        raise NoData(f"yfinance returned no data for {symbol}")
    bars.sort(key=lambda b: b["time"])
    native = {"1m", "5m", "15m", "30m", "1h", "1D", "1W", "1M"}
    if tf not in native:
        bars = resample_cme(bars, tf) if anchor == "cme" else resample(bars, tf, anchor="session")
    return {"bars": bars, "source": f"OpenBB yfinance ({interval}{'' if tf in native else ' resampled to ' + tf})", "delayed": True}


def quote(symbol: str) -> dict:
    fn = _route("equity.price.quote", "yfinance.equity.price.quote")
    try:
        rows = _records(fn(symbol, provider="yfinance"))
    except Exception as e:
        log.error("quote %s failed: %s", symbol, e)
        raise NoData(f"no quote for {symbol}") from e
    if not rows:
        raise NoData(f"no quote for {symbol}")
    r = rows[0]
    keep = ("symbol", "name", "last_price", "prev_close", "open", "high", "low", "volume", "currency", "exchange")
    return {k: r.get(k) for k in keep if r.get(k) is not None}


def fred_series(series: str, start: str | None = None) -> dict:
    if not os.getenv("FRED_API_KEY"):
        raise NoData("FRED_API_KEY missing")
    fn = _route("economy.fred_series", "fred.economy.fred_series")
    try:
        res = fn(series, provider="fred", start_date=start)
    except Exception as e:
        log.error("FRED %s failed: %s", series, e)
        raise NoData(f"FRED returned no data for {series}") from e
    pts = []
    for r in _records(res):
        v = r.get(series) if series in r else r.get("value")
        if v is None:
            continue
        pts.append({"time": _ts(r["date"]), "value": float(v)})
    if not pts:
        raise NoData(f"FRED returned no data for {series}")
    return {"series": series, "points": pts}


def sec_filings(symbol: str, limit: int = 40) -> list[dict]:
    fn = _route("equity.fundamental.filings", "sec.company_filings")
    try:
        try:
            res = fn(symbol=symbol, provider="sec")
        except TypeError:
            res = fn(symbol)
    except Exception as e:
        log.error("SEC filings %s failed: %s", symbol, e)
        raise NoData(f"SEC returned no filings for {symbol}") from e
    out = []
    for r in _records(res)[:limit]:
        out.append({
            "date": str(r.get("filing_date") or r.get("report_date") or ""),
            "type": r.get("report_type") or r.get("form_type") or "",
            "title": r.get("primary_doc_description") or r.get("description") or "",
            "url": r.get("report_url") or r.get("filing_detail_url") or r.get("url") or "",
        })
    if not out:
        raise NoData(f"SEC returned no filings for {symbol}")
    return out


def central_banks() -> dict:
    """Latest values from the Federal Reserve, ECB and IMF providers. Each block is
    independent: one failing source shows 'no data' without hiding the others."""
    out: dict[str, Any] = {}

    try:
        fn = _route("fixedincome.government.treasury_rates", "federal_reserve.treasury_rates")
        start = (date.today() - timedelta(days=20)).isoformat()
        rows = _records(fn(start_date=start, provider="federal_reserve"))
        r = rows[-1]
        out["fed"] = {
            "label": "US Treasury rates (Federal Reserve H.15)",
            "date": str(r.get("date")),
            "values": {k: r[k] for k in ("month_3", "year_2", "year_10", "year_30") if r.get(k) is not None},
        }
    except Exception as e:
        log.error("Federal Reserve failed: %s", e)
        out["fed"] = None

    try:
        fn = _route("ecb.key_interest_rates", "fixedincome.rate.ecb")
        rows = _records(fn(provider="ecb"))
        rows = [r for r in rows if r.get("date")]
        rows.sort(key=lambda r: str(r["date"]))
        r = rows[-1]
        out["ecb"] = {
            "label": "ECB key interest rates",
            "date": str(r.get("date")),
            "values": {k: r[k] for k in ("deposit_facility", "main_refinancing", "marginal_lending") if r.get(k) is not None},
        }
    except Exception as e:
        log.error("ECB failed: %s", e)
        out["ecb"] = None

    try:
        fn = _route("imf.cpi", "economy.cpi")
        start = (date.today() - timedelta(days=550)).isoformat()
        vals = {}
        last_date = None
        for c in ("united_states", "euro_area", "netherlands"):
            try:
                rows = _records(fn(country=c, transform="yoy", frequency="monthly", start_date=start, provider="imf"))
                rows = [r for r in rows if r.get("value") is not None]
                if rows:
                    rows.sort(key=lambda r: str(r["date"]))
                    vals[c] = rows[-1]["value"]
                    last_date = str(rows[-1]["date"])
            except Exception as e:
                log.error("IMF CPI %s failed: %s", c, e)
        out["imf"] = {"label": "IMF CPI inflation, % year on year", "date": last_date, "values": vals} if vals else None
    except Exception as e:
        log.error("IMF failed: %s", e)
        out["imf"] = None

    return out
