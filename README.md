# LW TV terminal

Gratis lokale trading terminal in een donkere TradingView stijl.
Data via **OpenBB** (yfinance, FRED, SEC, Federal Reserve, ECB, IMF) en live crypto via **ccxt** websockets.
Elke chart is **Lightweight Charts v5**.

## Starten

Nodig: Python 3.11 (3.10+ werkt) en Node.js 20+.

```
make dev
```

Geen `make` op Windows? Dubbelklik `dev.bat` (of typ `dev` in een terminal in deze map).

De eerste keer maakt het script `.venv` aan, installeert de Python en npm pakketten en bouwt OpenBB. Dat duurt een paar minuten.
Daarna start de backend op http://127.0.0.1:8000 en opent de browser op http://localhost:5173.

## Sleutels

Alleen in `.env` (staat in `.gitignore`, wordt nooit gelogd of teruggestuurd):

* `FRED_API_KEY` voor het Macro paneel (gratis op fred.stlouisfed.org). Zonder sleutel toont het paneel een setup regel.
* `GEMINI_API_KEY` wordt in deze versie nog niet gebruikt.
* `DATABENTO_API_KEY` voor live CME futures (NQ1!, ES1!, MNQ1!, MES1!) via Databento, dataset GLBX.MDP3. Zonder key komen die symbolen van yfinance (NQ=F enz.), ongeveer 10 minuten vertraagd, en is er geen 30s.

## Wat zit erin

* CME futures: `NQ1!`, `ES1!`, `MNQ1!`, `MES1!` (continuous, volume rol). Bars volgen de CME sessie van 18:00 New York, dagbars krijgen de handelsdatum, zoals TradingView.
* Symbolen: aandelen, ETF's, indices, forex en futures zoals yfinance ze kent (`AAPL`, `SPY`, `^GSPC`, `EURUSD=X`, `GC=F`). Crypto als paar met slash: `BTC/USDT`.
* Timeframes 30s, 1m, 5m, 10m, 15m, 30m, 1h, 2h, 3h, 4h, 6h, 1D, 1W, 1M. Wat de bron niet levert wordt opgebouwd uit een kleinere timeframe (10m uit 5m, 2h/3h/4h/6h uit 1h, 30s uit Binance 1s candles). Aandelen hebben geen 30s: yfinance gaat niet onder 1 minuut.
* Crypto live via Binance. Is Binance geblokkeerd, dan schakelt de backend automatisch naar Kraken en daarna Coinbase.
* Aandelen zijn vertraagd (yfinance) en verversen elke minuut.
* Killzones (sessie highs en lows: Asia, London, NY AM, NY Lunch, NY PM) met instellingen achter het tandwiel.
* Volume, SMA 20/50, EMA 200, Bollinger, RSI en MACD (eigen panes), horizontale lijnen (Alt+H), watchlist, tijdzone keuze.
* Zijpanelen: Info (quote of live ticker), Macro (FRED), Filings (SEC), Centrale banken (Fed, ECB, IMF).
* Faalt een bron, dan staat er "no data" en gaat de fout naar `logs/backend.log`. Er worden nooit getallen verzonnen.

## Mappen

```
backend/app/main.py         FastAPI routes en websocket
backend/app/openbb_data.py  alle OpenBB calls (werkt met OpenBB 4 en 5)
backend/app/crypto.py       ccxt REST en websocket, exchange fallback
backend/app/timeframes.py   timeframes en resampler
frontend/src/main.ts        chart, toolbar, live updates
frontend/src/panels.ts      zijpanelen en watchlist
frontend/src/indicators/    ta.ts en sessions/ (killzones)
scripts/dev.py              start alles (make dev / dev.bat)
```
