from __future__ import annotations

import asyncio
import logging
import os
import re
from contextlib import asynccontextmanager
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

ROOT = Path(__file__).resolve().parents[2]
load_dotenv(ROOT / ".env")

from . import crypto, futures, ibkr, ninjatrader, openbb_data, settings  # noqa: E402
from .openbb_data import NoData  # noqa: E402
from .timeframes import TIMEFRAMES, is_valid  # noqa: E402

LOG_DIR = ROOT / "logs"
LOG_DIR.mkdir(exist_ok=True)
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    handlers=[logging.StreamHandler(), logging.FileHandler(LOG_DIR / "backend.log", encoding="utf-8")],
)
log = logging.getLogger("lwtv")


@asynccontextmanager
async def lifespan(app: FastAPI):
    # warm OpenBB in the background, its first import is slow
    asyncio.get_running_loop().run_in_executor(None, _warm)
    yield
    await crypto.close_all()
    await ibkr.close()


def _warm():
    try:
        openbb_data._obb()
        log.info("OpenBB ready")
    except Exception as e:
        log.error("OpenBB failed to load: %s", e)


app = FastAPI(title="LW TV terminal", lifespan=lifespan)


def no_data(msg: str, status: int = 200):
    # status 200 on purpose: the frontend shows "no data" plus the reason
    return JSONResponse({"error": "no data", "detail": msg}, status_code=status)


def is_crypto(symbol: str) -> bool:
    return "/" in symbol


@app.get("/api/health")
def health():
    # never return key values, only whether they are set
    return {
        "ok": True,
        "keys": {"FRED_API_KEY": bool(os.getenv("FRED_API_KEY")), "GEMINI_API_KEY": bool(os.getenv("GEMINI_API_KEY"))},
        "ibkr": ibkr.status(),
        "ninjatrader": ninjatrader.status(),
        "crypto_exchange": crypto._chosen,
        "timeframes": list(TIMEFRAMES),
    }


def _local_json(req: Request) -> str | None:
    """Writes are only accepted as JSON from a page on this PC, so a random website
    cannot change your settings through the browser."""
    if not req.headers.get("content-type", "").startswith("application/json"):
        return "JSON verwacht"
    origin = req.headers.get("origin")
    if origin and not re.match(r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$", origin):
        return "alleen vanaf deze pc"
    return None


@app.get("/api/settings")
def get_settings():
    return {**settings.current(), "ibkr_status": ibkr.status(), "nt_status": ninjatrader.status()}


@app.post("/api/settings")
async def post_settings(req: Request):
    if err := _local_json(req):
        return JSONResponse({"error": err}, status_code=403)
    try:
        body = await req.json()
        if not isinstance(body, dict):
            raise ValueError("ongeldige invoer")
        cur = settings.update(body)
    except ValueError as e:
        return JSONResponse({"error": str(e)}, status_code=400)
    if any(k.startswith("ibkr_") for k in body):
        await ibkr.reset()
        futures._front.clear()
    if body.get("fred_api_key") or body.get("clear_fred_api_key"):
        openbb_data.set_fred_key(os.getenv("FRED_API_KEY") or "")
    return {**cur, "ibkr_status": ibkr.status(), "nt_status": ninjatrader.status()}


@app.post("/api/ibkr/test")
async def ibkr_test(req: Request):
    if err := _local_json(req):
        return JSONResponse({"error": err}, status_code=403)
    await ibkr.reset()
    try:
        ib = await ibkr.get_ib()
        return {"ok": ib.isConnected(), "status": ibkr.status()}
    except ConnectionError as e:
        return {"ok": False, "status": ibkr.status(), "detail": str(e)}


@app.get("/api/bars")
async def bars(symbol: str = Query(..., min_length=1, max_length=40), tf: str = "1h"):
    if not is_valid(tf):
        return no_data(f"unknown timeframe {tf}", 400)
    try:
        if is_crypto(symbol):
            return await crypto.history(symbol, tf)
        if futures.is_future(symbol):
            return await futures.history(symbol, tf)
        return await run_in_threadpool(openbb_data.stock_bars, symbol.upper(), tf)
    except NoData as e:
        return no_data(str(e))
    except Exception as e:
        log.exception("bars %s %s failed", symbol, tf)
        return no_data(f"{type(e).__name__}: {str(e)[:200]}")


@app.get("/api/quote")
async def quote(symbol: str):
    if futures.is_future(symbol):
        symbol = futures.FUTURES[symbol.upper()][1]
    if is_crypto(symbol):
        return no_data("crypto quotes come over the live websocket")
    try:
        return await run_in_threadpool(openbb_data.quote, symbol.upper())
    except NoData as e:
        return no_data(str(e))
    except Exception as e:
        log.exception("quote %s failed", symbol)
        return no_data(type(e).__name__)


@app.get("/api/macro/fred")
async def fred(series: str = "DGS10", start: str | None = None):
    if not os.getenv("FRED_API_KEY"):
        return no_data("setup: add FRED_API_KEY to .env (free at fred.stlouisfed.org)")
    try:
        return await run_in_threadpool(openbb_data.fred_series, series.upper(), start)
    except NoData as e:
        return no_data(str(e))
    except Exception as e:
        log.exception("fred %s failed", series)
        return no_data(type(e).__name__)


@app.get("/api/filings")
async def filings(symbol: str):
    if is_crypto(symbol) or futures.is_future(symbol):
        return no_data("no SEC filings for crypto or futures")
    try:
        return {"filings": await run_in_threadpool(openbb_data.sec_filings, symbol.upper())}
    except NoData as e:
        return no_data(str(e))
    except Exception as e:
        log.exception("filings %s failed", symbol)
        return no_data(type(e).__name__)


@app.get("/api/centralbanks")
async def centralbanks():
    try:
        return await run_in_threadpool(openbb_data.central_banks)
    except Exception as e:
        log.exception("central banks failed")
        return no_data(type(e).__name__)


@app.websocket("/ws/ninjatrader")
async def ws_ninjatrader(ws: WebSocket):
    """The NinjaTrader add-on connects here. Only from this PC and never from a web
    page: browsers always send an Origin header, the add-on does not."""
    host = ws.client.host if ws.client else ""
    if host not in ("127.0.0.1", "::1", "localhost") or ws.headers.get("origin"):
        log.warning("NinjaTrader bridge refused a connection from %s (origin %s)", host, ws.headers.get("origin"))
        await ws.close(code=1008)
        return
    await ws.accept()
    try:
        await ninjatrader.serve(ws)
    except WebSocketDisconnect:
        pass
    except Exception:
        log.exception("NinjaTrader bridge failed")


@app.websocket("/ws/live")
async def ws_live(ws: WebSocket, symbol: str, tf: str = "1m"):
    await ws.accept()
    if not is_valid(tf) or not (is_crypto(symbol) or futures.is_future(symbol)):
        await ws.send_json({"type": "error", "message": "live stream is for crypto pairs (BTC/USDT) and NQ1!, ES1!, MNQ1!, MES1!"})
        await ws.close()
        return
    gen = futures.live(symbol, tf) if futures.is_future(symbol) else crypto.live(symbol, tf)
    try:
        async for msg in gen:
            await ws.send_json(msg)
    except WebSocketDisconnect:
        pass
    except Exception as e:
        log.exception("live %s %s failed", symbol, tf)
        try:
            await ws.send_json({"type": "error", "message": f"live failed: {type(e).__name__}"})
        except Exception:
            pass
    finally:
        await gen.aclose()
