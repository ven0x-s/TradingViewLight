/*
 * Tekenobjecten (TradingView stijl). Punten zijn verankerd op tijd (epoch seconden, UTC)
 * en prijs, zodat ze op elke timeframe op dezelfde plek blijven staan.
 */
export interface Pt { time: number; price: number }

export type ToolKind = 'trend' | 'ray' | 'hline' | 'rect' | 'long' | 'short' | 'measure';
export type DrawKind = Exclude<ToolKind, 'measure'>;

export type TextH = 'left' | 'center' | 'right';
export type TextV = 'top' | 'middle' | 'bottom';

interface Base {
  id: string;
  kind: DrawKind;
  color: string;
  width: 1 | 2 | 3;
  text?: string;
  /** horizontale plek van de tekst langs de lijn of in de box */
  textH?: TextH;
  /** boven, op of onder de lijn; bij een box boven, midden of onder in de box */
  textV?: TextV;
  textSize?: number;
  textColor?: string;
}

/** Stijl die als template opgeslagen kan worden (alles behalve de ankerpunten). */
export interface DrawStyle {
  color: string;
  width: 1 | 2 | 3;
  text?: string;
  textH?: TextH;
  textV?: TextV;
  textSize?: number;
  textColor?: string;
  extendRight?: boolean;
  fill?: string;
}
export interface Template { name: string; style: DrawStyle }

/** Trendlijn tussen twee punten, optioneel naar rechts doorgetrokken. */
export interface TrendLine extends Base { kind: 'trend'; a: Pt; b: Pt; extendRight?: boolean }
/** Horizontale ray: start op een punt en loopt naar rechts. */
export interface RayLine extends Base { kind: 'ray'; a: Pt }
/** Horizontale lijn over de hele chart. */
export interface HLine extends Base { kind: 'hline'; a: Pt }
/** Rechthoek (zone, FVG, iFVG, orderblock ...). */
export interface RectZone extends Base { kind: 'rect'; a: Pt; b: Pt; fill: string; extendRight?: boolean }
/** Long of short positie: entry, stop en target, van tijd a tot tijd b. */
export interface Position extends Base {
  kind: 'long' | 'short';
  a: Pt;      // a.price = entry, a.time = start
  endTime: number;
  stop: number;
  target: number;
}

export type Drawing = TrendLine | RayLine | HLine | RectZone | Position;

/** Tijdelijke meting (wordt niet opgeslagen). */
export interface Measure { a: Pt; b: Pt }

/** Handvat id per tekening, voor slepen. 'body' = hele object verplaatsen. */
export type Handle = 'body' | 'a' | 'b' | 'stop' | 'target' | 'end' | 'tl' | 'tr' | 'bl' | 'br';

export interface RiskSettings {
  account: number;   // accountgrootte in $
  riskPct: number;   // risico per trade in %
}

export interface ContractSpec {
  name: string;
  tick: number;       // minimale prijsstap
  tickValue: number;  // $ per tick per contract (0 = onbekend)
}
