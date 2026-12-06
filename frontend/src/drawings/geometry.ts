/*
 * Pure rekenfuncties voor de tekentools: tijd <-> logische bar index, meten,
 * risk/reward en contract specificaties. Geen DOM, zodat ze te testen zijn.
 */
import type { ContractSpec, Position, Pt } from './types';

/** Tijd naar fractionele bar index. Buiten de data wordt geëxtrapoleerd met de timeframe. */
export function timeToLogical(times: readonly number[], tfSec: number, t: number): number | null {
  const n = times.length;
  if (!n) return null;
  if (t <= times[0]) return (t - times[0]) / tfSec;
  if (t >= times[n - 1]) return n - 1 + (t - times[n - 1]) / tfSec;
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid; else hi = mid;
  }
  const span = times[hi] - times[lo];
  return lo + (span > 0 ? (t - times[lo]) / span : 0);
}

/** Fractionele bar index naar tijd (inverse van timeToLogical). */
export function logicalToTime(times: readonly number[], tfSec: number, l: number): number | null {
  const n = times.length;
  if (!n) return null;
  if (l <= 0) return Math.round(times[0] + l * tfSec);
  if (l >= n - 1) return Math.round(times[n - 1] + (l - (n - 1)) * tfSec);
  const i = Math.floor(l);
  return Math.round(times[i] + (l - i) * (times[i + 1] - times[i]));
}

/** Aantal bars tussen twee tijden (afgerond, met teken). */
export function barsBetween(times: readonly number[], tfSec: number, t1: number, t2: number): number {
  const a = timeToLogical(times, tfSec, t1);
  const b = timeToLogical(times, tfSec, t2);
  if (a === null || b === null) return 0;
  return Math.round(b - a);
}

/** Duur als "2d 3u 15m" of "45s". */
export function fmtDuration(sec: number): string {
  const s = Math.abs(Math.round(sec));
  if (s < 60) return `${s}s`;
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  const out: string[] = [];
  if (d) out.push(`${d}d`);
  if (h) out.push(`${h}u`);
  if (m && d < 7) out.push(`${m}m`);
  return out.join(' ') || '0m';
}

/**
 * CME index futures. Symbolen zoals NQ1!, NQ=F, MNQZ6, /MES worden herkend.
 * Bron tick waarden: CME contract specs (NQ 0.25 = $5, MNQ 0.25 = $0.50, ES 0.25 = $12.50, MES 0.25 = $1.25).
 */
const FUTURES: Record<string, ContractSpec> = {
  MNQ: { name: 'MNQ', tick: 0.25, tickValue: 0.5 },
  MES: { name: 'MES', tick: 0.25, tickValue: 1.25 },
  NQ: { name: 'NQ', tick: 0.25, tickValue: 5 },
  ES: { name: 'ES', tick: 0.25, tickValue: 12.5 },
};
export function contractSpec(symbol: string, fallbackTick: number): ContractSpec {
  const s = symbol.toUpperCase().replace(/^\//, '').replace(/^CME(_MINI)?:/, '');
  const m = /^(MNQ|MES|NQ|ES)(?:\d*!|=F|[FGHJKMNQUVXZ]\d{1,2}|$)/.exec(s);
  if (m) return FUTURES[m[1]];
  return { name: symbol, tick: fallbackTick > 0 ? fallbackTick : 0.01, tickValue: 0 };
}

export interface MeasureStats {
  dPrice: number;
  pct: number;
  ticks: number;
  bars: number;
  seconds: number;
}
export function measureStats(a: Pt, b: Pt, times: readonly number[], tfSec: number, tick: number): MeasureStats {
  const dPrice = b.price - a.price;
  return {
    dPrice,
    pct: a.price !== 0 ? (dPrice / a.price) * 100 : 0,
    ticks: tick > 0 ? Math.round(dPrice / tick) : 0,
    bars: barsBetween(times, tfSec, a.time, b.time),
    seconds: b.time - a.time,
  };
}

export interface PositionStats {
  rr: number;            // reward / risk
  riskPts: number;
  rewardPts: number;
  riskTicks: number;
  rewardTicks: number;
  riskPct: number;
  rewardPct: number;
  qty: number | null;    // contracten, null als tick waarde onbekend is
  riskUsd: number | null;
  rewardUsd: number | null;
}
export function positionStats(p: Position, spec: ContractSpec, account: number, riskPct: number): PositionStats {
  const entry = p.a.price;
  const riskPts = Math.abs(entry - p.stop);
  const rewardPts = Math.abs(p.target - entry);
  const riskTicks = Math.round(riskPts / spec.tick);
  const rewardTicks = Math.round(rewardPts / spec.tick);
  let qty: number | null = null, riskUsd: number | null = null, rewardUsd: number | null = null;
  if (spec.tickValue > 0 && riskTicks > 0 && account > 0 && riskPct > 0) {
    const budget = account * (riskPct / 100);
    qty = Math.max(0, Math.floor(budget / (riskTicks * spec.tickValue)));
    riskUsd = qty * riskTicks * spec.tickValue;
    rewardUsd = qty * rewardTicks * spec.tickValue;
  }
  return {
    rr: riskPts > 0 ? rewardPts / riskPts : 0,
    riskPts, rewardPts, riskTicks, rewardTicks,
    riskPct: entry ? (riskPts / entry) * 100 : 0,
    rewardPct: entry ? (rewardPts / entry) * 100 : 0,
    qty, riskUsd, rewardUsd,
  };
}

/** Houdt stop en target aan de juiste kant van de entry. */
export function normalizePosition(p: Position): void {
  const e = p.a.price;
  if (p.kind === 'long') {
    if (p.stop > e) p.stop = e;
    if (p.target < e) p.target = e;
  } else {
    if (p.stop < e) p.stop = e;
    if (p.target > e) p.target = e;
  }
}

/** Afstand van punt (px,py) tot lijnstuk (x1,y1)-(x2,y2). */
export function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1, dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  let t = len2 ? ((px - x1) * dx + (py - y1) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

/** Rond af op de tick grootte. */
export function roundTick(p: number, tick: number): number {
  if (!(tick > 0)) return p;
  const dec = Math.min(10, Math.max(0, Math.ceil(-Math.log10(tick)) + 2));
  return Number((Math.round(p / tick) * tick).toFixed(dec));
}
