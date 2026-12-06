"""Timeframe definitions and a pure python OHLCV resampler.

Every bar is a dict: {"time": epoch seconds (UTC), "open", "high", "low", "close", "volume"}.
"""
from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

NY = ZoneInfo("America/New_York")

# label -> seconds (1W and 1M are calendar based, the seconds are only used for sorting/limits)
TIMEFRAMES: dict[str, int] = {
    "30s": 30,
    "1m": 60,
    "5m": 300,
    "10m": 600,
    "15m": 900,
    "30m": 1800,
    "1h": 3600,
    "2h": 7200,
    "3h": 10800,
    "4h": 14400,
    "6h": 21600,
    "1D": 86400,
    "1W": 604800,
    "1M": 2592000,
}

INTRADAY = {k for k, v in TIMEFRAMES.items() if v < 86400}  # defaults only, use is_intraday()

# Custom timeframes from the GUI: a number plus s, m or h (for example 15s, 2m, 45m,
# 8h). Daily and up stay 1D, 1W and 1M.
_TF_RE = re.compile(r"^(\d{1,4})(s|m|h|D|W|M)$")
_LIMITS = {"s": (1, 3600, 1), "m": (1, 1440, 60), "h": (1, 24, 3600)}


def tf_seconds(tf: str) -> int | None:
    """Seconds of a timeframe label, or None when it is not a valid timeframe."""
    if tf in TIMEFRAMES:
        return TIMEFRAMES[tf]
    m = _TF_RE.match(tf or "")
    if not m:
        return None
    n, u = int(m.group(1)), m.group(2)
    if u in _LIMITS:
        lo, hi, mult = _LIMITS[u]
        return n * mult if lo <= n <= hi else None
    return None  # 2D, 2W ... not supported


def is_valid(tf: str) -> bool:
    return tf_seconds(tf) is not None


def is_intraday(tf: str) -> bool:
    s = tf_seconds(tf)
    return s is not None and s < 86400


def _week_start(ts: int) -> int:
    d = datetime.fromtimestamp(ts, timezone.utc)
    d = datetime(d.year, d.month, d.day, tzinfo=timezone.utc) - timedelta(days=d.weekday())
    return int(d.timestamp())


def _month_start(ts: int) -> int:
    d = datetime.fromtimestamp(ts, timezone.utc)
    return int(datetime(d.year, d.month, 1, tzinfo=timezone.utc).timestamp())


def _day_start(ts: int) -> int:
    return ts - ts % 86400


def bucket_start(ts: int, tf: str, anchor: str = "epoch", day_origin: int | None = None) -> int:
    """Start time of the bucket that holds ts.

    anchor="epoch": intraday buckets aligned to 00:00 UTC (crypto, like TradingView).
    anchor="session": intraday buckets aligned to the first bar of that trading day
    (stocks, so a 2h bar starts at 09:30 New York). day_origin must then be given.
    """
    if tf == "1W":
        return _week_start(ts)
    if tf == "1M":
        return _month_start(ts)
    if tf == "1D":
        return _day_start(ts)
    sec = tf_seconds(tf)
    if anchor == "session" and day_origin is not None:
        return day_origin + ((ts - day_origin) // sec) * sec
    return ts - ts % sec


def resample(bars: list[dict], tf: str, anchor: str = "epoch") -> list[dict]:
    """Aggregate sorted bars into timeframe tf. Never invents values: a bucket only
    exists when at least one source bar fell into it."""
    out: list[dict] = []
    cur: dict | None = None
    day_key = None
    day_origin = None
    for b in bars:
        t = int(b["time"])
        if anchor == "session" and is_intraday(tf):
            k = datetime.fromtimestamp(t, NY).date()
            if k != day_key:
                day_key, day_origin = k, t
        start = bucket_start(t, tf, anchor, day_origin)
        if cur is None or cur["time"] != start:
            if cur is not None:
                out.append(cur)
            cur = {
                "time": start,
                "open": b["open"],
                "high": b["high"],
                "low": b["low"],
                "close": b["close"],
                "volume": b.get("volume") or 0.0,
            }
        else:
            cur["high"] = max(cur["high"], b["high"])
            cur["low"] = min(cur["low"], b["low"])
            cur["close"] = b["close"]
            cur["volume"] = (cur["volume"] or 0.0) + (b.get("volume") or 0.0)
    if cur is not None:
        out.append(cur)
    return out


def pick_base(target: str, available: list[str], aliases: dict[str, str] | None = None) -> str | None:
    """Pick the source timeframe to build target from: the native one when available,
    otherwise the largest available timeframe that divides it evenly."""
    aliases = aliases or {}
    native = aliases.get(target, target)
    if native in available:
        return native
    tsec = tf_seconds(target)
    best = None
    best_sec = 0
    for label, sec in ((a, _sec_of(a)) for a in available):
        if sec is None:
            continue
        if target == "1M":
            ok = sec <= 86400 and 86400 % sec == 0
        elif target == "1W":
            ok = sec <= 86400 and 86400 % sec == 0
        else:
            ok = sec <= tsec and tsec % sec == 0
        if ok and sec > best_sec:
            best, best_sec = label, sec
    return best


_UNIT = {"s": 1, "m": 60, "h": 3600, "d": 86400, "w": 604800}


def _sec_of(label: str) -> int | None:
    """Seconds of an exchange style timeframe like '1s', '5m', '4h', '1d', '1w'. 'M' (month) -> None."""
    try:
        n, u = int(label[:-1]), label[-1]
    except ValueError:
        return None
    if u == "M":
        return None
    if u not in _UNIT:
        return None
    return n * _UNIT[u]


# ---------------------------------------------------------------- CME futures sessions
# CME Globex equity futures trade 18:00 to 17:00 New York time. TradingView anchors
# NQ1!/ES1! bars to the 18:00 session open, and labels a daily bar with the trading
# date (the day the session ends). We do the same.

def cme_session_start(ts: int) -> int:
    d = datetime.fromtimestamp(ts, NY)
    s = d.replace(hour=18, minute=0, second=0, microsecond=0)
    if d < s:
        s = s - timedelta(days=1)
    # rebuild from wall clock so DST changes resolve to the right UTC offset
    s = datetime(s.year, s.month, s.day, 18, 0, tzinfo=NY)
    return int(s.timestamp())


def cme_trade_date(ts: int) -> int:
    """Midnight UTC of the trading date that ts belongs to."""
    s = datetime.fromtimestamp(cme_session_start(ts), NY) + timedelta(days=1)
    return int(datetime(s.year, s.month, s.day, tzinfo=timezone.utc).timestamp())


def cme_bucket(ts: int, tf: str) -> int:
    if is_intraday(tf):
        sec = tf_seconds(tf)
        start = cme_session_start(ts)
        return start + ((ts - start) // sec) * sec
    td = cme_trade_date(ts)
    if tf == "1D":
        return td
    if tf == "1W":
        return _week_start(td)
    return _month_start(td)


def resample_cme(bars: list[dict], tf: str) -> list[dict]:
    out: list[dict] = []
    cur: dict | None = None
    for b in bars:
        start = cme_bucket(int(b["time"]), tf)
        if cur is None or cur["time"] != start:
            if cur is not None:
                out.append(cur)
            cur = {k: b[k] for k in ("open", "high", "low", "close")}
            cur["time"] = start
            cur["volume"] = b.get("volume") or 0.0
        else:
            cur["high"] = max(cur["high"], b["high"])
            cur["low"] = min(cur["low"], b["low"])
            cur["close"] = b["close"]
            cur["volume"] += b.get("volume") or 0.0
    if cur is not None:
        out.append(cur)
    return out
