# Sessie highs en lows (ICT Killzones & Pivots)

Port van het Pine Script **"ICT Killzones & Pivots [TFO]"** van tradeforopp naar Lightweight Charts v5.
Origineel en deze port vallen onder de Mozilla Public License 2.0 (https://mozilla.org/MPL/2.0/).
Houd de licentiekoppen in de bestanden staan.

## Wat het tekent (zelfde standaardwaarden als het Pine script)

| Onderdeel | Standaard |
|---|---|
| Killzone boxen met tekst: Asia 20:00 tot 00:00, London 02:00 tot 05:00, NY AM 09:30 tot 11:00, NY Lunch 12:00 tot 13:00, NY PM 13:30 tot 16:00 (New York tijd, zomertijd automatisch) | aan |
| Pivot lijnen op high en low van elke killzone, doorgetrokken tot ze geraakt worden | aan |
| Labels AS.H, AS.L, LO.H, NYAM.H enz. | aan |
| Session Drawing Limit | 3 per killzone |
| Timeframe Limit | alleen tekenen op 30m en lager |
| Dagnamen onderaan (weekend verborgen) | aan |
| Alerts bij doorbraak van de meest recente pivot | aan (via `onAlert`) |
| Midpoints, prijs in labels, labels rechts, Past Mitigation, All sessions | uit, instelbaar |
| Killzone range tabel met gemiddelde | uit, instelbaar |
| Dag, week, maand open, vorige high/low en scheidingslijnen | uit, instelbaar |
| Opening prices (True Day Open, 06:00, 10:00, 14:00 ...) | uit, instelbaar |
| Verticale tijdlijnen | uit, instelbaar |
| Drawing Cutoff Time 18:00 | uit, instelbaar |

Afwijkingen ten opzichte van Pine:
* Text Color staat op lichtgrijs in plaats van zwart, anders is de tekst onzichtbaar op het donkere thema.
* Dag, week en maand grenzen gebruiken standaard UTC (Pine gebruikt de tijdzone van de beurs). Instelbaar in het paneel.
* Een killzone wordt ook als nieuw gezien als de dag wisselt terwijl er een gat in de data zit (Pine zou die twee dagen samenvoegen).
* Alerts gaan naar een callback (en optioneel een browser notificatie) in plaats van TradingView alerts. Ze vuren alleen op nieuwe live bars, niet op historie.

Er worden geen getallen verzonnen: alles komt uit de bars die je doorgeeft. Zonder bars wordt niets getekend, de range tabel toont dan "no data".

## Integratie in main.ts

```ts
import { attachSessionLevels, renderKillzoneSettings } from './indicators/sessions';

// na de eerste candleSeries.setData(bars)
const sessions = attachSessionLevels(chart, candleSeries, bars, intervalSeconds, {
  onAlert: (e) => console.info('[alert]', e.message), // bijv. toast tonen
});

// nieuw symbool, nieuwe timeframe of live bar (throttled)
sessions.update(bars, intervalSeconds);

// instellingen (wordt in localStorage bewaard)
renderKillzoneSettings(document.getElementById('indicator-settings')!, sessions.getConfig(), (c) => sessions.setConfig(c));
```

* `detach()` op 1D en hoger is **niet nodig**: boven de Timeframe Limit tekent de module zelf niets.
* `intervalSeconds`: 30s = 30, 1m = 60, 5m = 300, 10m = 600, 15m = 900, 30m = 1800, 1h = 3600, 2h = 7200, 3h = 10800, 4h = 14400, 6h = 21600, 1D = 86400.
* `Bar = { time: UTCTimestamp (seconden), open, high, low, close, volume? }`, oplopend in tijd.
* Extra: `getRanges()` geeft high, low, start en eind per killzone terug, `getDrawings()` alle tekenobjecten, `setVisible(false)` verbergt alles.

## Bestanden

* `types.ts` config en tekenobjecten
* `config.ts` standaardwaarden uit het Pine script, opslaan en laden
* `engine.ts` bar voor bar port van de Pine logica (pure functie `runKillzones`)
* `primitive.ts` tekent alles via een Lightweight Charts series primitive (canvas)
* `settingsPanel.ts` instellingenpaneel met dezelfde groepen als in TradingView
* `index.ts` `attachSessionLevels` en exports

Tests: `frontend/tests/killzones.test.ts` (vitest): `npm i -D vitest && npx vitest run tests`.
