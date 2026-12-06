// SMT divergence detectie. Pure functie: krijgt de bars van de chart en van de
// vergelijkingssymbolen en levert tekenobjecten. Er wordt niets verzonnen: ontbreekt
// een vergelijkingsbar op het juiste tijdstip, dan wordt die pivot overgeslagen.
//
// Bearish SMT: de ene markt maakt een hogere high, de andere niet (lagere of gelijke high).
// Bullish SMT: de ene markt maakt een lagere low, de andere niet.
// Bevestiging: een close voorbij het tegenovergestelde extreem tussen de twee pivots.
// Invalidatie: prijs gaat voorbij het SMT extreem voordat er bevestiging is.
import type { UTCTimestamp } from 'lightweight-charts';
import type { AlertEvent, Bar, Drawings, LabelObj, LineObj } from '../sessions/types';
import type { SmtConfig } from './config';

export interface CompSeries { symbol: string; bars: readonly Bar[] }

export type SmtStatus = 'pending' | 'confirmed' | 'invalidated';

export interface SmtSignal {
  side: 'bull' | 'bear';
  kind: 'pivot' | '2candle';
  /** Symbolen waarmee de divergentie is gevonden. */
  with: string[];
  t1: UTCTimestamp;
  p1: number;
  t2: UTCTimestamp;
  p2: number;
  /** Bar waarop de SMT zichtbaar werd (pivot bevestigd). */
  detectedAt: UTCTimestamp;
  confirmLevel: number;
  invalidLevel: number;
  status: SmtStatus;
  /** Bar van bevestiging of invalidatie. */
  eventAt: UTCTimestamp | null;
}

export interface SmtResult { signals: SmtSignal[]; drawings: Drawings }

/** Index van pivot highs (side 'high') of lows. Rechts mag gelijk zijn, links strikt. */
export function pivots(bars: readonly Bar[], left: number, right: number, side: 'high' | 'low'): number[] {
  const out: number[] = [];
  const v = (i: number) => (side === 'high' ? bars[i].high : -bars[i].low);
  for (let i = left; i < bars.length - right; i++) {
    const x = v(i);
    let ok = true;
    for (let k = i - left; k < i && ok; k++) if (v(k) >= x) ok = false;
    for (let k = i + 1; k <= i + right && ok; k++) if (v(k) > x) ok = false;
    if (ok) out.push(i);
  }
  return out;
}

/** Zoekt in de vergelijkingsserie het extreem rond tijd t (binnen tolerantie). */
function makeLookup(comp: readonly Bar[], intervalSeconds: number, tolBars: number) {
  const idx = new Map<number, number>();
  comp.forEach((b, i) => idx.set(b.time, i));
  return (t: number, side: 'high' | 'low'): number | null => {
    let best: number | null = null;
    for (let k = -tolBars; k <= tolBars; k++) {
      const i = idx.get(t + k * intervalSeconds);
      if (i === undefined) continue;
      const v = side === 'high' ? comp[i].high : comp[i].low;
      if (best === null || (side === 'high' ? v > best : v < best)) best = v;
    }
    return best;
  };
}

export function computeSmt(
  bars: readonly Bar[],
  comps: readonly CompSeries[],
  intervalSeconds: number,
  cfg: SmtConfig,
): SmtResult {
  const empty: Drawings = { boxes: [], lines: [], labels: [], vlines: [], dow: [], dowTop: false, table: null, alerts: [], ranges: [] };
  if (bars.length < 3 || comps.length === 0 || intervalSeconds <= 0) return { signals: [], drawings: empty };

  const left = Math.max(1, Math.floor(cfg.pivotLeft));
  const right = Math.max(1, Math.floor(cfg.pivotRight));
  const look = Math.max(1, Math.floor(cfg.pivotLookback));
  const tol = Math.max(0, Math.floor(cfg.toleranceBars));
  const lookups = comps.filter(c => c.bars.length > 0).map(c => ({ symbol: c.symbol, at: makeLookup(c.bars, intervalSeconds, tol) }));
  if (lookups.length === 0) return { signals: [], drawings: empty };

  // key = side|t2 zodat meerdere vergelijkingssymbolen tot één SMT samenvallen
  const found = new Map<string, SmtSignal>();
  const add = (side: 'bull' | 'bear', kind: SmtSignal['kind'], q: number, p: number, sym: string, detectIdx: number) => {
    const key = `${side}|${bars[p].time}`;
    const ex = found.get(key);
    if (ex) { if (!ex.with.includes(sym)) ex.with.push(sym); return; }
    const hi = side === 'bear';
    let confirm = hi ? Infinity : -Infinity;
    for (let k = q; k <= p; k++) confirm = hi ? Math.min(confirm, bars[k].low) : Math.max(confirm, bars[k].high);
    const p1 = hi ? bars[q].high : bars[q].low;
    const p2 = hi ? bars[p].high : bars[p].low;
    found.set(key, {
      side, kind, with: [sym],
      t1: bars[q].time, p1, t2: bars[p].time, p2,
      detectedAt: bars[Math.min(detectIdx, bars.length - 1)].time,
      confirmLevel: confirm,
      invalidLevel: hi ? Math.max(p1, p2) : Math.min(p1, p2),
      status: 'pending', eventAt: null,
    });
  };

  for (const side of ['high', 'low'] as const) {
    const smtSide = side === 'high' ? 'bear' : 'bull';
    const val = (i: number) => (side === 'high' ? bars[i].high : bars[i].low);
    const beyond = (a: number, b: number) => (side === 'high' ? a > b : a < b);

    // ---------- pivot SMT ----------
    const piv = pivots(bars, left, right, side);
    for (let a = 1; a < piv.length; a++) {
      const p = piv[a];
      for (const lk of lookups) {
        const cp = lk.at(bars[p].time, side);
        if (cp === null) continue;
        for (let b = a - 1; b >= Math.max(0, a - look); b--) {
          const q = piv[b];
          const cq = lk.at(bars[q].time, side);
          if (cq === null) continue;
          const mainSweep = beyond(val(p), val(q));
          const compSweep = beyond(cp, cq);
          if (mainSweep !== compSweep) { add(smtSide, 'pivot', q, p, lk.symbol, p + right); break; }
        }
      }
    }

    // ---------- 2 candle SMT ----------
    if (cfg.twoCandle) {
      // alleen gesloten candles; candle 1 moet een lokaal extreem zijn (het niveau dat geveegd wordt)
      for (let i = Math.max(1, left); i < bars.length - 1; i++) {
        const q = i - 1;
        let isExtreme = true;
        for (let k = Math.max(0, q - left); k < q && isExtreme; k++) if (!beyond(val(q), val(k)) && val(q) !== val(k)) isExtreme = false;
        if (!isExtreme) continue;
        for (const lk of lookups) {
          const cp = lk.at(bars[i].time, side);
          const cq = lk.at(bars[q].time, side);
          if (cp === null || cq === null) continue;
          if (beyond(val(i), val(q)) !== beyond(cp, cq)) add(smtSide, '2candle', q, i, lk.symbol, i);
        }
      }
    }
  }

  // ---------- bevestiging / invalidatie ----------
  const timeIdx = new Map<number, number>();
  bars.forEach((b, i) => timeIdx.set(b.time, i));
  const signals = [...found.values()].sort((a, b) => a.t2 - b.t2);
  for (const s of signals) {
    const start = (timeIdx.get(s.t2) ?? 0) + 1;
    for (let k = start; k < bars.length; k++) {
      const b = bars[k];
      if (s.side === 'bear') {
        if (b.high > s.invalidLevel) { s.status = 'invalidated'; s.eventAt = b.time; break; }
        if (b.close < s.confirmLevel) { s.status = 'confirmed'; s.eventAt = b.time; break; }
      } else {
        if (b.low < s.invalidLevel) { s.status = 'invalidated'; s.eventAt = b.time; break; }
        if (b.close > s.confirmLevel) { s.status = 'confirmed'; s.eventAt = b.time; break; }
      }
    }
  }

  const keep = signals.slice(-Math.max(1, Math.floor(cfg.maxDrawings)));
  const lastT = bars[bars.length - 1].time;
  const lines: LineObj[] = [];
  const labels: LabelObj[] = [];
  const alerts: AlertEvent[] = [];
  for (const s of keep) {
    const c = s.side === 'bear' ? cfg.bearColor : cfg.bullColor;
    lines.push({ x1: s.t1, y1: s.p1, x2: s.t2, y2: s.p2, color: c, style: s.kind === '2candle' ? 'Dashed' : 'Solid', width: cfg.lineWidth });
    const end = (s.eventAt ?? lastT) as UTCTimestamp;
    if (cfg.showConfirmation) lines.push({ x1: s.t2, y1: s.confirmLevel, x2: end, y2: s.confirmLevel, color: c, style: 'Dashed', width: 1 });
    if (cfg.showInvalidation) lines.push({ x1: s.t2, y1: s.invalidLevel, x2: end, y2: s.invalidLevel, color: '#787b86', style: 'Dotted', width: 1 });
    if (cfg.showLabels) {
      const mark = s.status === 'confirmed' ? ' ✓' : s.status === 'invalidated' ? ' ✗' : '';
      labels.push({
        x: s.t2, y: s.p2, text: `${s.kind === '2candle' ? '2C ' : ''}SMT ${s.with.join(' ')}${mark}`,
        style: s.side === 'bear' ? 'down' : 'up', color: c, size: cfg.labelSize,
      });
    }
    const name = s.side === 'bear' ? 'Bearish' : 'Bullish';
    alerts.push({ time: s.detectedAt, message: `${name} SMT met ${s.with.join(', ')}` });
    if (s.eventAt !== null) alerts.push({ time: s.eventAt, message: `${name} SMT ${s.status === 'confirmed' ? 'bevestigd' : 'ongeldig'}` });
  }
  return { signals: keep, drawings: { ...empty, lines, labels, alerts } };
}
