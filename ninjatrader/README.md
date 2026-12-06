# NinjaTrader 8 koppeling (live CME data zonder extra kosten)

De add-on `LWTVBridge.cs` draait in NinjaTrader 8 en geeft live NQ, ES, MNQ en MES bars
door aan de terminal. Hij gebruikt de data waar NinjaTrader al mee verbonden is (bijvoorbeeld
je Tradovate of NinjaTrader account). Alleen lezen: hij komt niet aan je account of orders.
Hij maakt alleen een verbinding met deze pc (127.0.0.1, poort 8000).

## Installeren (eenmalig)

1. Zet `LWTVBridge.cs` in `Documenten\NinjaTrader 8\bin\Custom\AddOns\`.
2. Open NinjaTrader, ga naar New, NinjaScript Editor en druk op F5 (compileren).
   Onderin mag geen rode fout staan.
3. Herstart NinjaTrader. In het Output venster (New, NinjaScript Output) zie je
   `LWTVBridge: verbonden met de terminal` zodra de terminal draait.

## Gebruik

1. Start NinjaTrader en verbind met je data (Connections, je Tradovate of NinjaTrader login).
2. Start de terminal met `dev.bat`.
3. Open NQ1!, ES1!, MNQ1! of MES1!. Links onderin staat dan `Bron: NinjaTrader CME NQ 12-26 ...`.

De terminal kiest zelf het front contract (rol op donderdag 8 dagen voor expiratie).
Draait NinjaTrader niet, dan valt de terminal terug op IBKR (als TWS of Gateway draait)
en anders op yfinance met ongeveer 10 minuten vertraging.
