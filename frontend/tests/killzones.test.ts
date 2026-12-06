import { describe, expect, it } from 'vitest';
import type { UTCTimestamp } from 'lightweight-charts';
import { cloneConfig, DEFAULT_CONFIG } from '../src/indicators/sessions/config';
import { makeLocalTimeFn, runKillzones } from '../src/indicators/sessions/engine';
import type { Bar, KillzoneConfig } from '../src/indicators/sessions/types';

const T = (iso: string) => (Date.parse(iso) / 1000) as UTCTimestamp;
const ny = makeLocalTimeFn('America/New_York');

/** Synthetische testbars, alleen voor de unit tests. */
function bars(fromIso: string, toIso: string, step: number, price: (t: number, i: number) => number): Bar[] {
  const out: Bar[] = [];
  let i = 0;
  for (let t: number = T(fromIso); t < T(toIso); t += step, i++) {
    const p = price(t, i);
    out.push({ time: t as UTCTimestamp, open: p, high: p + 1, low: p - 1, close: p });
  }
  return out;
}
const only = (ids: string[], patch: Partial<KillzoneConfig> = {}): KillzoneConfig => {
  const c = cloneConfig(DEFAULT_CONFIG);
  c.killzones.forEach((k) => (k.enabled = ids.includes(k.id)));
  c.dowLabels = false;
  return Object.assign(c, patch);
};

describe('tijdzone', () => {
  it('handelt DST af', () => {
    expect(ny(T('2026-01-15T14:30:00Z')).minutes).toBe(570);
    expect(ny(T('2026-07-15T13:30:00Z')).minutes).toBe(570);
  });
});

describe('killzones', () => {
  it('NY AM box en pivots op winter en zomerdag', () => {
    for (const [day, off] of [['2026-01-15', 5], ['2026-07-15', 4]] as const) {
      const b = bars(`${day}T00:00:00Z`, `${day}T23:59:00Z`, 60, (t) => {
        const m = ny(t).minutes;
        return m === 600 ? 200 : m === 615 ? 50 : 100;
      });
      const d = runKillzones(b, 60, only(['nyam']));
      expect(d.boxes).toHaveLength(1);
      const box = d.boxes[0];
      expect(box.top).toBe(201);
      expect(box.bottom).toBe(49);
      expect(box.left).toBe(T(`${day}T${9 + off}:30:00Z`));
      expect(box.right).toBe(T(`${day}T${10 + off}:59:00Z`));
      const [hi, lo] = d.lines;
      // pivot lijn begint op de bar van de high, zoals in Pine
      expect(hi.x1).toBe(T(`${day}T${10 + off}:00:00Z`));
      expect(hi.y1).toBe(201);
      expect(lo.y1).toBe(49);
      expect(d.labels.map((l) => l.text)).toEqual(['NYAM.H', 'NYAM.L']);
    }
  });

  it('Until Mitigated: lijn stopt op de bar die erdoor gaat, met alert', () => {
    // London 02:00-05:00 NY (07:00-10:00Z in januari). Daarna stijgt de prijs boven de high.
    const b = bars('2026-01-15T06:00:00Z', '2026-01-15T14:00:00Z', 300, (t) => {
      const m = ny(t).minutes;
      if (m < 300) return 100;
      return m >= 420 ? 105 : 100; // 07:00 NY breekt de high (101)
    });
    const d = runKillzones(b, 300, only(['london']));
    const hi = d.lines[0];
    expect(hi.x2).toBe(T('2026-01-15T12:00:00Z'));
    const lo = d.lines[1];
    expect(lo.x2).toBe(b[b.length - 1].time); // nog niet geraakt, loopt door
    expect(d.alerts.map((a) => a.message)).toEqual(['Broke London High']);
  });

  it('Session Drawing Limit houdt max 3 sessies per killzone', () => {
    const b = bars('2026-01-10T00:00:00Z', '2026-01-16T00:00:00Z', 900, (_t, i) => 100 + Math.sin(i / 5) * 10);
    const d = runKillzones(b, 900, only(['nyam']));
    expect(d.boxes).toHaveLength(3);
    expect(d.lines).toHaveLength(6);
  });

  it('Timeframe Limit: niets boven 30m, dagnamen wel op intraday', () => {
    const b = bars('2026-01-12T00:00:00Z', '2026-01-16T00:00:00Z', 3600, () => 100);
    const c = cloneConfig(DEFAULT_CONFIG);
    const d = runKillzones(b, 3600, c);
    expect(d.boxes).toHaveLength(0);
    expect(d.lines).toHaveLength(0);
    expect(d.dow.map((x) => x.text)).toEqual(['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY']);
  });

  it('Asia over middernacht is een sessie', () => {
    const b = bars('2026-01-15T23:00:00Z', '2026-01-16T09:00:00Z', 300, (_t, i) => 100 + i);
    const d = runKillzones(b, 300, only(['asia']));
    expect(d.boxes).toHaveLength(1);
    expect(d.boxes[0].left).toBe(T('2026-01-16T01:00:00Z'));
    expect(d.boxes[0].right).toBe(T('2026-01-16T04:55:00Z'));
  });

  it('range tabel met gemiddelde', () => {
    const b = bars('2026-01-12T00:00:00Z', '2026-01-16T00:00:00Z', 900, () => 100);
    const d = runKillzones(b, 900, only(['london'], { showRange: true }));
    expect(d.table?.rows[0].current).toBe(2);
    expect(d.table?.rows[0].avg).toBe(2);
  });

  it('D/W/M previous high/low en open', () => {
    const b = bars('2026-01-14T00:00:00Z', '2026-01-16T00:00:00Z', 1800, (t) => (ny(t).dayNum % 2 ? 100 : 120));
    const c = only([], { day: { open: true, highLow: true, separators: true, color: '#fff' } });
    const d = runKillzones(b, 1800, c);
    expect(d.labels.map((l) => l.text).sort()).toEqual(['D OPEN', 'D OPEN', 'PDH', 'PDL']);
    expect(d.vlines).toHaveLength(2); // eerste bar en de dagwissel
    const pdh = d.lines.find((l) => l.y1 === 121)!;
    expect(pdh.x1).toBe(T('2026-01-15T00:00:00Z'));
  });

  it('geen bars, geen tekeningen', () => {
    const d = runKillzones([], 60, DEFAULT_CONFIG);
    expect(d.boxes).toEqual([]);
  });
});
