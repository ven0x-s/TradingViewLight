import { describe, expect, it } from 'vitest';
import {
  barsBetween, contractSpec, fmtDuration, logicalToTime, measureStats, normalizePosition, positionStats, timeToLogical,
} from '../src/drawings/geometry';
import type { Position } from '../src/drawings/types';

// 1m bars met een gat (bv. weekend / sessiepauze) tussen index 2 en 3
const times = [0, 60, 120, 3720, 3780];

describe('tijd <-> bar index', () => {
  it('rekent binnen de data per bar, ook over gaten heen', () => {
    expect(timeToLogical(times, 60, 60)).toBe(1);
    expect(timeToLogical(times, 60, 3720)).toBe(3);
    expect(timeToLogical(times, 60, 1920)).toBeCloseTo(2.5);
  });
  it('extrapoleert voor en na de data met de timeframe', () => {
    expect(timeToLogical(times, 60, 3780 + 600)).toBe(14);
    expect(timeToLogical(times, 60, -120)).toBe(-2);
    expect(logicalToTime(times, 60, 14)).toBe(4380);
    expect(logicalToTime(times, 60, -2)).toBe(-120);
  });
  it('is de inverse van elkaar', () => {
    for (const t of [0, 60, 3720, 3780, 5000]) expect(logicalToTime(times, 60, timeToLogical(times, 60, t)!)).toBe(t);
  });
  it('telt bars', () => {
    expect(barsBetween(times, 60, 0, 3780)).toBe(4);
  });
});

describe('contract specs', () => {
  it('herkent CME index futures', () => {
    expect(contractSpec('NQ1!', 0.01)).toMatchObject({ name: 'NQ', tick: 0.25, tickValue: 5 });
    expect(contractSpec('MNQ1!', 0.01)).toMatchObject({ name: 'MNQ', tickValue: 0.5 });
    expect(contractSpec('ES=F', 0.01)).toMatchObject({ name: 'ES', tickValue: 12.5 });
    expect(contractSpec('MESZ6', 0.01)).toMatchObject({ name: 'MES', tickValue: 1.25 });
    expect(contractSpec('CME_MINI:NQ1!', 0.01).name).toBe('NQ');
  });
  it('valt terug op de minMove van de chart', () => {
    expect(contractSpec('AAPL', 0.01)).toMatchObject({ tick: 0.01, tickValue: 0 });
    expect(contractSpec('ESPR', 0.01).tickValue).toBe(0);
    expect(contractSpec('BTC/USDT', 0.1).tick).toBe(0.1);
  });
});

describe('meten', () => {
  it('geeft prijs, %, ticks, bars en tijd', () => {
    const s = measureStats({ time: 0, price: 20000 }, { time: 3780, price: 20050 }, times, 60, 0.25);
    expect(s.dPrice).toBe(50);
    expect(s.pct).toBeCloseTo(0.25);
    expect(s.ticks).toBe(200);
    expect(s.bars).toBe(4);
    expect(fmtDuration(s.seconds)).toBe('1u 3m');
  });
  it('formatteert duur', () => {
    expect(fmtDuration(30)).toBe('30s');
    expect(fmtDuration(86400 * 2 + 3600)).toBe('2d 1u');
  });
});

describe('long/short positie', () => {
  const long: Position = { id: 'x', kind: 'long', color: '', width: 1, a: { time: 0, price: 20000 }, endTime: 600, stop: 19990, target: 20020 };
  it('berekent R/R, ticks en contracten voor NQ', () => {
    const s = positionStats(long, contractSpec('NQ1!', 0.01), 50000, 1);
    expect(s.rr).toBe(2);
    expect(s.riskTicks).toBe(40);
    expect(s.rewardTicks).toBe(80);
    // $500 risico / (40 ticks * $5) = 2.5 -> 2 contracten
    expect(s.qty).toBe(2);
    expect(s.riskUsd).toBe(400);
    expect(s.rewardUsd).toBe(800);
  });
  it('MNQ geeft 10x zoveel contracten', () => {
    expect(positionStats(long, contractSpec('MNQ1!', 0.01), 50000, 1).qty).toBe(25);
  });
  it('geeft geen contracten als de tick waarde onbekend is', () => {
    expect(positionStats(long, contractSpec('AAPL', 0.01), 50000, 1).qty).toBeNull();
  });
  it('houdt stop en target aan de goede kant', () => {
    const p: Position = { ...long, kind: 'short', stop: 19990, target: 20020 };
    normalizePosition(p);
    expect(p.stop).toBe(20000);
    expect(p.target).toBe(20000);
  });
});

import { roundTick } from '../src/drawings/geometry';
describe('roundTick', () => {
  it('rondt af op de tick zonder float ruis', () => {
    expect(roundTick(21254.73, 0.25)).toBe(21254.75);
    expect(roundTick(21254.731, 0.01)).toBe(21254.73);
    expect(roundTick(0.123456789, 0.00000001)).toBe(0.12345679);
  });
});

import { applyStyle, styleOf } from '../src/drawings/templates';
import type { Drawing } from '../src/drawings/types';
describe('templates', () => {
  it('neemt stijl en tekst over, maar geen ankerpunten', () => {
    const src: Drawing = { id: '1', kind: 'hline', a: { time: 1, price: 2 }, color: '#f23645', width: 2, text: 'london high', textH: 'left', textV: 'bottom', textSize: 14 };
    const dst: Drawing = { id: '2', kind: 'hline', a: { time: 9, price: 9 }, color: '#2962ff', width: 1, textColor: '#fff' };
    applyStyle(dst, styleOf(src));
    expect(dst).toMatchObject({ a: { time: 9, price: 9 }, color: '#f23645', width: 2, text: 'london high', textH: 'left', textV: 'bottom', textSize: 14 });
    expect(dst.textColor).toBeUndefined();
  });
});
