# SMT divergence

Eigen implementatie, gebaseerd op de beschrijving van "ICT SMT [fadi]" op TradingView (broncode afgeschermd, niet gekopieerd).

* `config.ts` instellingen, vaste partners voor `auto`, opslaan in localStorage (`lwtv.smt.config.v1`)
* `engine.ts` pure functie `computeSmt(bars, comps, intervalSeconds, cfg)`: pivots, 2 candle SMT, bevestiging en invalidatie
* `feed.ts` haalt de vergelijkingssymbolen op en houdt ze live bij (zelfde endpoints als de chart)
* `index.ts` `attachSmt(chart, candles, { onAlert, onStatus })`, tekent via de primitive uit `../sessions/primitive.ts`
* `settingsPanel.ts` instellingen modal

Regels:
* Pivot high op bar i: hoger dan de `pivotLeft` bars ervoor en niet lager dan de `pivotRight` bars erna (pivot low gespiegeld).
* Een nieuwe pivot wordt vergeleken met maximaal `pivotLookback` eerdere pivots. Neemt de ene markt het vorige niveau wel en de andere niet, dan is het een SMT.
* De vergelijkingsbar wordt op hetzelfde tijdstip gezocht, met `toleranceBars` bars speling. Ontbreekt hij, dan geen signaal.
* Bevestigingsniveau: laagste low (bearish) of hoogste high (bullish) tussen de twee pivots, bevestigd bij een close voorbij dat niveau.
* Invalidatieniveau: het SMT extreem; ongeldig als de prijs daar eerst voorbij gaat.

Tests: `frontend/tests/smt.test.ts`.
