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
* `IBKR_HOST`, `IBKR_PORT`, `IBKR_CLIENT_ID` (optioneel) voor de verbinding met TWS of IB Gateway, zie hieronder.

## Live CME futures via NinjaTrader 8 (aanbevolen, geen extra kosten)

Heb je NinjaTrader 8 met live CME data (bijvoorbeeld via Tradovate), zet dan de add-on uit
`ninjatrader/` erin. De terminal gebruikt NinjaTrader dan als eerste bron. Zie
[ninjatrader/README.md](ninjatrader/README.md).

## Live CME futures via Interactive Brokers (alternatief)

NQ1!, ES1!, MNQ1! en MES1! komen live uit je eigen IBKR account. Draait TWS of IB Gateway niet, dan valt de app terug op yfinance (ongeveer 10 minuten vertraagd, geen 30s).

1. IBKR account met rechten om US futures te handelen.
2. Client Portal, Settings, Market Data Subscriptions: neem **CME Real-Time (NP, L1)** (ongeveer $1,55 per maand, vervalt vanaf $20 commissie per maand). Zet je status op non professional.
3. Start TWS of IB Gateway en log in. In TWS: File (of Edit), Global Configuration, API, Settings: vink **Enable ActiveX and Socket Clients** aan. Laat **Read-Only API** aan staan: de app plaatst nooit orders.
4. Start de terminal met dev.bat. De backend probeert zelf poort 4001, 7496, 4002 en 7497. Een andere poort zet je in `.env` als `IBKR_PORT`.

Let op: IBKR staat maar één inlog met marktdata tegelijk toe. Ben je ook in de IBKR app op je telefoon ingelogd, dan kan de data in TWS wegvallen.

## Instellingen, twee charts en kleuren

* **Instellingen** (knop rechtsboven): IBKR host, poort en client id, een knop om de verbinding te testen, en je FRED key. Alles wordt in `.env` bewaard; keys worden nooit teruggestuurd naar de browser.
* **◫ 2 charts**: twee charts naast elkaar, elk met eigen symbool, timeframe, indicatoren en tekeningen. Klik in een chart om hem actief te maken: toolbar, watchlist en zijpaneel werken dan op die chart.
* **Kleuren**: candles, lonten, achtergrond, grid, tekst en crosshair, plus een paar presets. Wordt in je browser bewaard.

## Wat zit erin

* CME futures: `NQ1!`, `ES1!`, `MNQ1!`, `MES1!` (IBKR continuous contract voor historie, front month voor live). Bars volgen de CME sessie van 18:00 New York, dagbars krijgen de handelsdatum, zoals TradingView.
* Symbolen: aandelen, ETF's, indices, forex en futures zoals yfinance ze kent (`AAPL`, `SPY`, `^GSPC`, `EURUSD=X`, `GC=F`). Crypto als paar met slash: `BTC/USDT`.
* Timeframes 30s, 1m, 5m, 10m, 15m, 30m, 1h, 2h, 3h, 4h, 6h, 1D, 1W, 1M. Wat de bron niet levert wordt opgebouwd uit een kleinere timeframe (10m uit 5m, 2h/3h/4h/6h uit 1h, 30s uit Binance 1s candles). Aandelen hebben geen 30s: yfinance gaat niet onder 1 minuut.
* Crypto live via Binance. Is Binance geblokkeerd, dan schakelt de backend automatisch naar Kraken en daarna Coinbase.
* Aandelen zijn vertraagd (yfinance) en verversen elke minuut.
* Killzones (sessie highs en lows: Asia, London, NY AM, NY Lunch, NY PM) met instellingen achter het tandwiel.
* SMT divergence tussen gecorreleerde markten (NQ1! met ES1!, MNQ1! met MES1!, of zelf gekozen symbolen), zie hieronder.
* Volume, SMA 20/50, EMA 200, Bollinger, RSI en MACD (eigen panes), watchlist, tijdzone keuze.
* Teken en meettools in de linker balk (zie hieronder).
* Zijpanelen: Info (quote of live ticker), Macro (FRED), Filings (SEC), Centrale banken (Fed, ECB, IMF).
* Faalt een bron, dan staat er "no data" en gaat de fout naar `logs/backend.log`. Er worden nooit getallen verzonnen.

## Tekenen en meten

| Tool | Sneltoets | Gebruik |
|---|---|---|
| Trendlijn | Alt+T | twee klikken, of klikken en slepen |
| Horizontale ray | Alt+J | één klik, loopt naar rechts |
| Horizontale lijn | Alt+H | één klik |
| Rechthoek / zone | Alt+R | twee klikken of slepen. Knoppen FVG, iFVG en OB zetten kleur en label |
| Long positie | Alt+L | één klik op de entry. Sleep entry, stop, target en de rechterrand |
| Short positie | Alt+S | idem |
| Meten | Alt+M of Shift + klik | prijs, %, ticks, aantal bars, tijdsduur en $ per contract |

* Klik een tekening om te selecteren: dan verschijnt een balk met kleur, dikte, label, doortrekken naar rechts, dupliceren en verwijderen. Delete verwijdert, Esc annuleert, Ctrl+Z maakt ongedaan.
* Shift ingedrukt bij een trendlijn (tekenen of een punt slepen) zet de lijn horizontaal vast op het prijsniveau.
* Tekst bij lijnen en boxen: grootte, kleur, links/midden/rechts en boven/op/onder de lijn (bij een box boven/midden/onder in de box).
* Templates: knop Template in de eigenschappenbalk. Sla de stijl (kleur, dikte, tekst en tekstplek) op onder een naam, pas hem met één klik toe, of maak hem de standaard voor nieuwe tekeningen van die soort.
* Zwevende favorieten balk: de meest gebruikte tools staan in een balk die je aan het puntje links over de chart sleept. Pin of unpin een tool met de ster in de tekenbalk (of rechtsklik op een tool). De ster onderaan de tekenbalk toont of verbergt de balk. Positie en keuze worden onthouden.
* Magneet (U vormig icoon) snapt punten naar open, high, low of close van de bar. Handig voor FVG's.
* Long/short rekent risk/reward, ticks en dollars. Voor NQ, ES, MNQ en MES (`NQ1!`, `ES=F`, `MNQZ6` enz.) gebruikt hij de CME tick waarden (NQ $5, ES $12.50, MNQ $0.50, MES $1.25 per 0.25 punt) en rekent het aantal contracten uit op basis van account en risico % (instelbaar in de balk). Voor andere symbolen toont hij alleen punten, % en ticks.
* Tekeningen worden per symbool bewaard in de browser (localStorage) en hangen aan tijd en prijs, dus ze staan op elke timeframe op dezelfde plek.

Tests: `cd frontend && npx vitest run`.

## Mappen

```
backend/app/main.py         FastAPI routes en websocket
backend/app/openbb_data.py  alle OpenBB calls (werkt met OpenBB 4 en 5)
backend/app/crypto.py       ccxt REST en websocket, exchange fallback
backend/app/timeframes.py   timeframes en resampler
frontend/src/main.ts        chart, toolbar, live updates
frontend/src/panels.ts      zijpanelen en watchlist
frontend/src/indicators/    ta.ts en sessions/ (killzones)
frontend/src/drawings/      teken en meettools (manager, renderer, toolbar)
scripts/dev.py              start alles (make dev / dev.bat)
```

## SMT divergence

Knop **SMT** in de toolbar zet de indicator aan of uit, het tandwiel ernaast opent de instellingen.

* Vergelijkt de chart met een gecorreleerd symbool. Standaard staat symbool 1 op `auto`: NQ1! met ES1!, ES1! met NQ1!, MNQ1! met MES1!, MES1! met MNQ1!, BTC/USDT met ETH/USDT, SPY met QQQ. Je kunt elk ander symbool invullen en een tweede symbool toevoegen.
* **Bearish SMT** (rood): de ene markt maakt een hogere swing high, de andere niet. **Bullish SMT** (groen): de ene markt maakt een lagere swing low, de andere niet. Een lijn verbindt de twee pivots op de chart, met het label `SMT ES1!`.
* **Bevestiging** (gestreepte lijn): het tegenovergestelde extreem tussen de twee pivots. Sluit een candle daar voorbij, dan krijgt het label een ✓.
* **Invalidatie** (grijze stippellijn): het SMT extreem zelf. Gaat de prijs daar eerst voorbij, dan krijgt het label een ✗.
* Instellingen: pivot lengte links en rechts (standaard 3 en 3), met hoeveel eerdere pivots vergeleken wordt (3), optioneel **2 candle SMT**, tijdtolerantie, kleuren, lijndikte, maximaal aantal SMT's op de chart en alerts.
* Alerts (melding rechtsonder) bij een nieuwe SMT en bij bevestiging of invalidatie, alleen op live data.
* De vergelijkingsdata komt uit dezelfde bron als de chart (NinjaTrader, IBKR of yfinance) en loopt live mee. Is er geen data voor het vergelijkingssymbool, dan staat in de legenda "SMT: no data voor ..." en wordt er niets getekend.

Dit is een eigen implementatie op basis van de beschrijving van "ICT SMT [fadi]" op TradingView. De broncode daarvan is afgeschermd, dus de exacte regels kunnen op details verschillen.

