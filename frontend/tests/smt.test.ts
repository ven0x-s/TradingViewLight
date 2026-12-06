import { describe, expect, it } from 'vitest';
import type { UTCTimestamp } from 'lightweight-charts';
import { DEFAULT_SMT_CONFIG, resolveComparisons, type SmtConfig } from '../src/indicators/smt/config';
import { computeSmt, pivots } from '../src/indicators/smt/engine';
import type { Bar } from '../src/types';

/** Synthetische testbars, alleen voor de unit tests. */
const mk = (highs: number[], t0 = 1_700_000_000, step = 300): Bar[] =>
  highs.map((h, i) => ({ time: (t0 + i * step) as UTCTimestamp, open: h - 1, high: h, low: h - 2, close: h - 1 }));
const cfg = (p: Partial<SmtConfig> = {}): SmtConfig => ({ ...DEFAULT_SMT_CONFIG, pivotLeft: 2, pivotRight: 2, toleranceBars: 0, ...p });

describe('pivots', () => {
  it('vindt pivot highs', () => {
    expect(pivots(mk([1, 2, 5, 2, 1, 3, 7, 3, 1]), 2, 2, 'high')).toEqual([2, 6]);
  });
});

describe('SMT', () => {
  it('bearish SMT: chart maakt hogere high, vergelijking lagere high', () => {
    const a = mk([10, 11, 15, 11, 10, 12, 17, 12, 10, 9]);
    const b = mk([10, 11, 15, 11, 10, 12, 14, 12, 10, 9]);
    const r = computeSmt(a, [{ symbol: 'ES1!', bars: b }], 300, cfg());
    expect(r.signals).toHaveLength(1);
    const s = r.signals[0];
    expect(s.side).toBe('bear');
    expect(s.p1).toBe(15);
    expect(s.p2).toBe(17);
    expect(s.with).toEqual(['ES1!']);
    expect(s.invalidLevel).toBe(17);
    expect(s.confirmLevel).toBe(8); // laagste low tussen de pivots (10 - 2)
    expect(r.drawings.labels[0].text).toBe('SMT ES1!');
  });

  it('ook als de vergelijking de high pakt en de chart niet', () => {
    const a = mk([10, 11, 15, 11, 10, 12, 14, 12, 10, 9]);
    const b = mk([10, 11, 15, 11, 10, 12, 17, 12, 10, 9]);
    expect(computeSmt(a, [{ symbol: 'ES1!', bars: b }], 300, cfg()).signals[0].side).toBe('bear');
  });

  it('geen SMT als beide markten een hogere high maken', () => {
    const a = mk([10, 11, 15, 11, 10, 12, 17, 12, 10, 9]);
    expect(computeSmt(a, [{ symbol: 'ES1!', bars: a }], 300, cfg()).signals).toHaveLength(0);
  });

  it('bullish SMT en bevestiging door close boven het niveau', () => {
    const lows = [20, 19, 15, 19, 20, 18, 13, 18, 20, 30];
    const a = lows.map((l, i) => ({ time: (1e9 + i * 60) as UTCTimestamp, open: l + 1, high: l + 2, low: l, close: l + 1 }));
    const b = a.map((x, i) => (i === 6 ? { ...x, low: 16 } : x));
    const r = computeSmt(a, [{ symbol: 'NQ1!', bars: b }], 60, cfg());
    const s = r.signals[0];
    expect(s.side).toBe('bull');
    expect(s.confirmLevel).toBe(22); // hoogste high tussen de pivots
    expect(s.status).toBe('confirmed');
  });

  it('geen data voor het vergelijkingssymbool: geen signaal', () => {
    const a = mk([10, 11, 15, 11, 10, 12, 17, 12, 10, 9]);
    expect(computeSmt(a, [{ symbol: 'ES1!', bars: [] }], 300, cfg()).signals).toHaveLength(0);
  });

  it('twee vergelijkingssymbolen vallen samen in één label', () => {
    const a = mk([10, 11, 15, 11, 10, 12, 17, 12, 10, 9]);
    const b = mk([10, 11, 15, 11, 10, 12, 14, 12, 10, 9]);
    const r = computeSmt(a, [{ symbol: 'ES1!', bars: b }, { symbol: 'YM1!', bars: b }], 300, cfg());
    expect(r.signals).toHaveLength(1);
    expect(r.signals[0].with).toEqual(['ES1!', 'YM1!']);
  });

  it('auto partner', () => {
    expect(resolveComparisons('NQ1!', DEFAULT_SMT_CONFIG)).toEqual(['ES1!']);
    expect(resolveComparisons('MES1!', { ...DEFAULT_SMT_CONFIG, symbol2: 'NQ1!' })).toEqual(['MNQ1!', 'NQ1!']);
    expect(resolveComparisons('AAPL', DEFAULT_SMT_CONFIG)).toEqual([]);
  });
});
