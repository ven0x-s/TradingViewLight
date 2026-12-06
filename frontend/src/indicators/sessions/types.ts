/*
 * Port van "ICT Killzones & Pivots [TFO]" (Pine Script v6) door tradeforopp.
 * Origineel: Mozilla Public License 2.0, https://mozilla.org/MPL/2.0/
 * Deze port valt onder dezelfde licentie (MPL 2.0).
 */
import type { UTCTimestamp } from 'lightweight-charts';

export interface Bar {
  time: UTCTimestamp;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export type LineStyle = 'Solid' | 'Dotted' | 'Dashed';
export type LabelSize = 'Auto' | 'Tiny' | 'Small' | 'Normal' | 'Large' | 'Huge';
export type TablePos =
  | 'Bottom Center' | 'Bottom Left' | 'Bottom Right'
  | 'Middle Center' | 'Middle Left' | 'Middle Right'
  | 'Top Center' | 'Top Left' | 'Top Right';

export type KillzoneId = 'asia' | 'london' | 'nyam' | 'nylu' | 'nypm';

export interface KillzoneDef {
  id: KillzoneId;
  enabled: boolean;
  text: string;
  /** "HH:MM" in de gekozen tijdzone */
  start: string;
  /** "HH:MM", exclusief; kleiner of gelijk aan start betekent over middernacht */
  end: string;
  color: string;
  hiLabel: string;
  loLabel: string;
}

export interface TimeLineDef {
  enabled: boolean;
  text: string;
  /** "HH:MM" */
  time: string;
  color: string;
}

export interface DwmDef {
  open: boolean;
  highLow: boolean;
  separators: boolean;
  color: string;
}

/** Alle inputs van het Pine script, met dezelfde namen en standaardwaarden. */
export interface KillzoneConfig {
  // Settings
  maxDays: number;
  /** Timeframe Limit in seconden. Tekeningen alleen als chart timeframe <= deze waarde. */
  tfLimitSeconds: number;
  timezone: string;
  labelSize: LabelSize;
  textColor: string;
  useCutoff: boolean;
  cutoff: string;

  // Killzones
  showKz: boolean;
  showKzText: boolean;
  killzones: KillzoneDef[];
  boxTransparency: number;
  textTransparency: number;

  // Killzone Pivots
  showPivots: boolean;
  useAlerts: boolean;
  showMidpoints: boolean;
  stopMidpoints: boolean;
  showLabels: boolean;
  labelPrice: boolean;
  labelRight: boolean;
  extPivots: 'Until Mitigated' | 'Past Mitigation';
  extWhich: 'Most Recent' | 'All';
  pivotStyle: LineStyle;
  pivotWidth: number;
  midStyle: LineStyle;
  midWidth: number;

  // Killzone Range
  showRange: boolean;
  showRangeAvg: boolean;
  rangeAvg: number;
  rangePos: TablePos;
  rangeSize: LabelSize;

  // Day - Week - Month
  sepUnlimited: boolean;
  alertHL: boolean;
  day: DwmDef;
  week: DwmDef;
  month: DwmDef;
  htfStyle: LineStyle;
  htfWidth: number;
  dowLabels: boolean;
  dowYloc: 'Top' | 'Bottom';
  dowXloc: 'Midnight' | 'Midday';
  dowHideWeekend: boolean;
  /** Tijdzone voor dag/week/maand grenzen (in Pine: tijdzone van de beurs). */
  dwmTimezone: string;

  // Opening Prices
  openUnlimited: boolean;
  opens: TimeLineDef[];
  hzStyle: LineStyle;
  hzWidth: number;

  // Timestamps
  vUnlimited: boolean;
  vlines: TimeLineDef[];
  vlStyle: LineStyle;
  vlWidth: number;
}

// ---------- Tekenobjecten (uitvoer van de engine) ----------

export interface LineObj {
  x1: UTCTimestamp;
  y1: number;
  x2: UTCTimestamp;
  y2: number;
  color: string;
  style: LineStyle;
  width: number;
}

export interface BoxObj {
  left: UTCTimestamp;
  right: UTCTimestamp;
  top: number;
  bottom: number;
  visible: boolean;
  bg: string;
  text: string | null;
  textColor: string;
}

export interface LabelObj {
  x: UTCTimestamp;
  y: number;
  text: string;
  /** down: tekst boven het punt, up: tekst onder het punt, left: tekst rechts van het punt */
  style: 'down' | 'up' | 'left';
  color: string;
  size: LabelSize;
}

export interface VLineObj {
  x: UTCTimestamp;
  color: string;
  style: LineStyle;
  width: number;
}

export interface DowObj {
  x: UTCTimestamp;
  text: string;
}

export interface RangeRow {
  name: string;
  color: string;
  current: number | null;
  active: boolean;
  avg: number | null;
}

export interface RangeTable {
  pos: TablePos;
  size: LabelSize;
  showAvg: boolean;
  avgCount: number | null;
  rows: RangeRow[];
}

export interface AlertEvent {
  time: UTCTimestamp;
  message: string;
}

/** Een afgeronde of lopende killzone met haar high en low (handig voor tabellen of eigen logica). */
export interface KillzoneRange {
  id: KillzoneId;
  text: string;
  start: UTCTimestamp;
  end: UTCTimestamp;
  high: number;
  highTime: UTCTimestamp;
  low: number;
  lowTime: UTCTimestamp;
}

export interface Drawings {
  boxes: BoxObj[];
  lines: LineObj[];
  labels: LabelObj[];
  vlines: VLineObj[];
  dow: DowObj[];
  dowTop: boolean;
  table: RangeTable | null;
  alerts: AlertEvent[];
  ranges: KillzoneRange[];
}
