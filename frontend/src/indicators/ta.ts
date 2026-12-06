// Plain indicator math. Output points only exist where enough input exists:
// no padding with zeros or guesses.
import type { UTCTimestamp } from 'lightweight-charts';
import type { Bar } from '../types';

export interface Pt { time: UTCTimestamp; value: number }

export function sma(bars: Bar[], n: number): Pt[] {
  const out: Pt[] = [];
  let sum = 0;
  for (let i = 0; i < bars.length; i++) {
    sum += bars[i].close;
    if (i >= n) sum -= bars[i - n].close;
    if (i >= n - 1) out.push({ time: bars[i].time, value: sum / n });
  }
  return out;
}

export function emaValues(values: number[], n: number): (number | null)[] {
  const k = 2 / (n + 1);
  const out: (number | null)[] = [];
  let prev: number | null = null;
  let seed = 0;
  for (let i = 0; i < values.length; i++) {
    if (i < n - 1) { seed += values[i]; out.push(null); continue; }
    if (prev === null) { seed += values[i]; prev = seed / n; }
    else prev = values[i] * k + prev * (1 - k);
    out.push(prev);
  }
  return out;
}

export function ema(bars: Bar[], n: number): Pt[] {
  const v = emaValues(bars.map(b => b.close), n);
  return bars.flatMap((b, i) => (v[i] === null ? [] : [{ time: b.time, value: v[i] as number }]));
}

export function bollinger(bars: Bar[], n = 20, mult = 2): { mid: Pt[]; up: Pt[]; low: Pt[] } {
  const mid: Pt[] = [], up: Pt[] = [], low: Pt[] = [];
  for (let i = n - 1; i < bars.length; i++) {
    let s = 0;
    for (let j = i - n + 1; j <= i; j++) s += bars[j].close;
    const m = s / n;
    let v = 0;
    for (let j = i - n + 1; j <= i; j++) v += (bars[j].close - m) ** 2;
    const sd = Math.sqrt(v / n);
    mid.push({ time: bars[i].time, value: m });
    up.push({ time: bars[i].time, value: m + mult * sd });
    low.push({ time: bars[i].time, value: m - mult * sd });
  }
  return { mid, up, low };
}

export function rsi(bars: Bar[], n = 14): Pt[] {
  const out: Pt[] = [];
  if (bars.length <= n) return out;
  let g = 0, l = 0;
  for (let i = 1; i <= n; i++) {
    const d = bars[i].close - bars[i - 1].close;
    if (d >= 0) g += d; else l -= d;
  }
  g /= n; l /= n;
  out.push({ time: bars[n].time, value: l === 0 ? 100 : 100 - 100 / (1 + g / l) });
  for (let i = n + 1; i < bars.length; i++) {
    const d = bars[i].close - bars[i - 1].close;
    g = (g * (n - 1) + Math.max(d, 0)) / n;
    l = (l * (n - 1) + Math.max(-d, 0)) / n;
    out.push({ time: bars[i].time, value: l === 0 ? 100 : 100 - 100 / (1 + g / l) });
  }
  return out;
}

export function macd(bars: Bar[], fast = 12, slow = 26, sig = 9) {
  const closes = bars.map(b => b.close);
  const f = emaValues(closes, fast), s = emaValues(closes, slow);
  const line: (number | null)[] = closes.map((_, i) => (f[i] !== null && s[i] !== null ? (f[i] as number) - (s[i] as number) : null));
  const start = line.findIndex(v => v !== null);
  const macdPts: Pt[] = [], signalPts: Pt[] = [], hist: Pt[] = [];
  if (start < 0) return { macd: macdPts, signal: signalPts, hist };
  const sigVals = emaValues(line.slice(start) as number[], sig);
  for (let i = start; i < bars.length; i++) {
    const m = line[i] as number;
    macdPts.push({ time: bars[i].time, value: m });
    const sv = sigVals[i - start];
    if (sv !== null) {
      signalPts.push({ time: bars[i].time, value: sv });
      hist.push({ time: bars[i].time, value: m - sv });
    }
  }
  return { macd: macdPts, signal: signalPts, hist };
}
