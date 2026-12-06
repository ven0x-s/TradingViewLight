/*
 * Tekentools in TradingView stijl: trendlijn, horizontale lijn, horizontale ray,
 * rechthoek (zones zoals FVG/iFVG), long/short positie met risk/reward en een meettool.
 * Tekeningen worden per symbool in localStorage bewaard.
 */
import type { IChartApi, ISeriesApi, SeriesType } from 'lightweight-charts';
import {
  contractSpec, distToSegment, fmtDuration, logicalToTime, measureStats, normalizePosition,
  positionStats, roundTick, timeToLogical,
} from './geometry';
import { DrawingsPrimitive, type AxisLabel, type PaintHost } from './primitive';
import { applyStyle, templates } from './templates';
import type { ContractSpec, Drawing, DrawKind, Handle, Measure, Position, Pt, RiskSettings, TextH, TextV, ToolKind } from './types';

const LS_PREFIX = 'lwtv.drawings.';
const LS_RISK = 'lwtv.risk';
const LS_MAGNET = 'lwtv.magnet';
const HIT = 6;
const HANDLE_R = 4.5;
const FONT = '12px -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif';

export const DEFAULT_COLORS: Record<DrawKind, string> = {
  trend: '#2962ff', ray: '#ff9800', hline: '#2962ff', rect: '#9c27b0', long: '#089981', short: '#f23645',
};
const PROFIT_FILL = 'rgba(8,153,129,0.22)';
const LOSS_FILL = 'rgba(242,54,69,0.22)';
const MEASURE_UP = '#2962ff';
const MEASURE_DOWN = '#f23645';

export function withAlpha(hex: string, alpha: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const clone = <T>(o: T): T => JSON.parse(JSON.stringify(o));

export interface DrawingsDeps {
  chart: IChartApi;
  series: ISeriesApi<SeriesType>;
  container: HTMLElement;
  /** minimale prijsstap van de huidige chart (fallback als het geen CME future is) */
  minMove: () => number;
  toast?: (msg: string) => void;
}

interface BarLite { time: number; open: number; high: number; low: number; close: number }

type Pending = { kind: 'trend' | 'rect' | 'measure'; a: Pt; downX: number; downY: number; dragCreate: boolean };
type Drag = { id: string; handle: Handle; start: Pt; startLogical: number; orig: Drawing; moved: boolean };

export type ChangeListener = () => void;

export class DrawingManager implements PaintHost {
  drawings: Drawing[] = [];
  selectedId: string | null = null;
  tool: ToolKind | null = null;
  magnet = localStorage.getItem(LS_MAGNET) === '1';
  hidden = false;
  /** Bij meerdere charts naast elkaar: alleen de actieve chart reageert op sneltoetsen en toont zijn balken. */
  active = true;
  risk: RiskSettings = { account: 50000, riskPct: 1, ...JSON.parse(localStorage.getItem(LS_RISK) ?? '{}') };

  private symbol = '';
  private bars: BarLite[] = [];
  private times: number[] = [];
  private tfSec = 60;
  private pending: Pending | null = null;
  private measure: (Measure & { done: boolean }) | null = null;
  private drag: Drag | null = null;
  private hover: Pt | null = null;
  private history: string[] = [];
  private listeners: ChangeListener[] = [];
  private readonly prim: DrawingsPrimitive;
  private readonly d: DrawingsDeps;

  constructor(deps: DrawingsDeps) {
    this.d = deps;
    this.prim = new DrawingsPrimitive(this);
    deps.series.attachPrimitive(this.prim);
    this.bindEvents();
  }

  // ------------------------------------------------------------------ public api
  onChange(f: ChangeListener) { this.listeners.push(f); }
  private emit() { for (const f of this.listeners) f(); }

  setSymbol(symbol: string) {
    if (symbol === this.symbol) return;
    this.symbol = symbol;
    this.cancel();
    this.selectedId = null;
    this.history = [];
    this.drawings = this.load(symbol);
    this.refresh();
  }

  setData(bars: readonly BarLite[], tfSec: number) {
    this.bars = bars as BarLite[];
    this.times = bars.map(b => b.time);
    this.tfSec = tfSec;
    this.prim.update();
  }

  setTool(t: ToolKind | null) {
    this.tool = t;
    this.pending = null;
    if (t) this.selectedId = null;
    this.refresh();
  }

  setActive(on: boolean) {
    if (on === this.active) return;
    this.active = on;
    if (!on) { this.cancel(); this.tool = null; }
    this.emit();
  }

  setMagnet(on: boolean) { this.magnet = on; localStorage.setItem(LS_MAGNET, on ? '1' : '0'); this.emit(); }
  setHidden(on: boolean) { this.hidden = on; this.cancel(); this.selectedId = null; this.refresh(); }

  setRisk(r: Partial<RiskSettings>) {
    this.risk = { ...this.risk, ...r };
    localStorage.setItem(LS_RISK, JSON.stringify(this.risk));
    this.prim.update();
  }

  get selected(): Drawing | null { return this.drawings.find(x => x.id === this.selectedId) ?? null; }

  /** Pas een eigenschap van de geselecteerde tekening aan (kleur, dikte, tekst ...). */
  patchSelected(p: Partial<Drawing>) {
    const s = this.selected;
    if (!s) return;
    this.snapshot();
    Object.assign(s, p);
    if (s.kind === 'rect' && 'color' in p && p.color) s.fill = withAlpha(p.color, 0.2);
    this.commit();
  }

  /** Template toepassen op de geselecteerde tekening. */
  applyStyleToSelected(st: import('./types').DrawStyle) {
    const s = this.selected;
    if (!s) return;
    this.snapshot();
    applyStyle(s, st);
    if (s.kind === 'rect' && !st.fill) s.fill = withAlpha(s.color, 0.2);
    this.commit();
  }

  removeSelected() {
    if (!this.selectedId) return;
    this.snapshot();
    this.drawings = this.drawings.filter(x => x.id !== this.selectedId);
    this.selectedId = null;
    this.commit();
  }

  cloneSelected() {
    const s = this.selected;
    if (!s) return;
    this.snapshot();
    const c = clone(s);
    c.id = uid();
    const sh = this.shiftTime(c, 5);
    this.drawings.push(sh);
    this.selectedId = sh.id;
    this.commit();
  }

  clearAll() {
    if (!this.drawings.length) return;
    this.snapshot();
    this.drawings = [];
    this.selectedId = null;
    this.commit();
  }

  undo() {
    const prev = this.history.pop();
    if (prev === undefined) return;
    this.drawings = JSON.parse(prev);
    if (!this.drawings.some(d => d.id === this.selectedId)) this.selectedId = null;
    this.save();
    this.refresh();
  }

  cancel() {
    this.pending = null;
    this.measure = null;
    if (this.drag) this.endDrag();
    this.freezeChart(false);
    this.prim.update();
  }

  // ------------------------------------------------------------------ persistence
  private load(symbol: string): Drawing[] {
    try {
      const raw = localStorage.getItem(LS_PREFIX + symbol);
      if (!raw) return [];
      const j = JSON.parse(raw);
      return Array.isArray(j?.items) ? j.items : [];
    } catch (e) {
      console.error('[lwtv] tekeningen laden mislukt', e);
      return [];
    }
  }
  private save() {
    if (!this.symbol) return;
    if (this.drawings.length) localStorage.setItem(LS_PREFIX + this.symbol, JSON.stringify({ v: 1, items: this.drawings }));
    else localStorage.removeItem(LS_PREFIX + this.symbol);
  }
  private snapshot() {
    this.history.push(JSON.stringify(this.drawings));
    if (this.history.length > 100) this.history.shift();
  }
  private commit() { this.save(); this.refresh(); }
  private refresh() { this.prim.update(); this.emit(); }

  // ------------------------------------------------------------------ coordinates
  private spacing(): { c0: number; sp: number } | null {
    const ts = this.d.chart.timeScale();
    const c0 = ts.logicalToCoordinate(0 as never);
    const c1 = ts.logicalToCoordinate(1 as never);
    if (c0 === null || c1 === null || c1 === c0) return null;
    return { c0, sp: c1 - c0 };
  }
  private x(t: number): number | null {
    const s = this.spacing();
    const l = timeToLogical(this.times, this.tfSec, t);
    if (!s || l === null) return null;
    return s.c0 + l * s.sp;
  }
  private y(p: number): number | null {
    const v = this.d.series.priceToCoordinate(p);
    return v === null ? null : v;
  }
  private logicalAt(x: number): number | null {
    const s = this.spacing();
    return s ? (x - s.c0) / s.sp : null;
  }
  private priceAt(y: number): number | null {
    const v = this.d.series.coordinateToPrice(y);
    return v === null ? null : (v as number);
  }
  private tick(): ContractSpec { return contractSpec(this.symbol, this.d.minMove()); }

  /** Muis positie naar ankerpunt (gesnapt op bar, optioneel magneet naar OHLC). */
  private ptAt(x: number, y: number, snapBar = true, useMagnet = this.magnet): Pt | null {
    const l0 = this.logicalAt(x);
    const price = this.priceAt(y);
    if (l0 === null || price === null) return null;
    const l = snapBar ? Math.round(l0) : l0;
    const time = logicalToTime(this.times, this.tfSec, l);
    if (time === null) return null;
    let p = price;
    if (useMagnet && Number.isInteger(l) && l >= 0 && l < this.bars.length) {
      const b = this.bars[l];
      let best = Infinity;
      for (const v of [b.open, b.high, b.low, b.close]) {
        const vy = this.y(v);
        if (vy !== null && Math.abs(vy - y) < best && Math.abs(vy - y) < 40) { best = Math.abs(vy - y); p = v; }
      }
    }
    return { time, price: roundTick(p, this.tick().tick) };
  }

  private shiftTime<T extends Drawing>(dr: T, dl: number): T {
    const mv = (t: number) => {
      const l = timeToLogical(this.times, this.tfSec, t);
      return l === null ? t : (logicalToTime(this.times, this.tfSec, Math.round(l + dl)) ?? t);
    };
    const o = clone(dr) as Drawing;
    o.a.time = mv(o.a.time);
    if (o.kind === 'trend' || o.kind === 'rect') o.b.time = mv(o.b.time);
    if (o.kind === 'long' || o.kind === 'short') o.endTime = mv(o.endTime);
    return o as T;
  }

  private paneRect(): { w: number; h: number } {
    const w = this.d.chart.timeScale().width();
    const h = this.d.chart.panes()[0]?.getHeight() ?? 0;
    return { w, h };
  }
  private local(e: MouseEvent | PointerEvent): { x: number; y: number; inPane: boolean } {
    const r = this.d.container.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const { w, h } = this.paneRect();
    return { x, y, inPane: x >= 0 && y >= 0 && x <= w && y <= h };
  }

  // ------------------------------------------------------------------ hit testing
  private handlesOf(dr: Drawing): { h: Handle; x: number; y: number }[] {
    const out: { h: Handle; x: number; y: number }[] = [];
    const push = (h: Handle, t: number, p: number) => {
      const x = this.x(t), y = this.y(p);
      if (x !== null && y !== null) out.push({ h, x, y });
    };
    switch (dr.kind) {
      case 'trend': push('a', dr.a.time, dr.a.price); push('b', dr.b.time, dr.b.price); break;
      case 'ray': push('a', dr.a.time, dr.a.price); break;
      case 'hline': {
        const y = this.y(dr.a.price);
        if (y !== null) out.push({ h: 'a', x: this.paneRect().w / 2, y });
        break;
      }
      case 'rect':
        push('a', dr.a.time, dr.a.price); push('b', dr.b.time, dr.b.price);
        push('tr', dr.b.time, dr.a.price); push('bl', dr.a.time, dr.b.price);
        break;
      case 'long': case 'short':
        push('a', dr.a.time, dr.a.price); push('stop', dr.a.time, dr.stop);
        push('target', dr.a.time, dr.target); push('end', dr.endTime, dr.a.price);
        break;
    }
    return out;
  }

  private hitBody(dr: Drawing, x: number, y: number): boolean {
    const W = this.paneRect().w;
    switch (dr.kind) {
      case 'hline': {
        const yy = this.y(dr.a.price);
        return yy !== null && Math.abs(yy - y) <= HIT;
      }
      case 'ray': {
        const xx = this.x(dr.a.time), yy = this.y(dr.a.price);
        return xx !== null && yy !== null && x >= xx - HIT && Math.abs(yy - y) <= HIT;
      }
      case 'trend': {
        const s = this.trendSegment(dr, W);
        return !!s && distToSegment(x, y, s[0], s[1], s[2], s[3]) <= HIT;
      }
      case 'rect': {
        const r = this.rectBox(dr, W);
        if (!r) return false;
        return x >= r.x1 - HIT && x <= r.x2 + HIT && y >= r.y1 - HIT && y <= r.y2 + HIT;
      }
      case 'long': case 'short': {
        const x1 = this.x(dr.a.time), x2 = this.x(dr.endTime);
        const ys = [dr.stop, dr.target].map(p => this.y(p));
        if (x1 === null || x2 === null || ys[0] === null || ys[1] === null) return false;
        const [lx, rx] = x1 < x2 ? [x1, x2] : [x2, x1];
        return x >= lx && x <= rx && y >= Math.min(ys[0], ys[1]) && y <= Math.max(ys[0], ys[1]);
      }
    }
  }

  private hitTest(x: number, y: number): { dr: Drawing; handle: Handle } | null {
    if (this.hidden) return null;
    const order = [...this.drawings].reverse();
    const sel = this.selected;
    if (sel) {
      for (const h of this.handlesOf(sel)) if (Math.hypot(h.x - x, h.y - y) <= HANDLE_R + 3) return { dr: sel, handle: h.h };
      order.splice(order.indexOf(sel), 1);
      order.unshift(sel);
    }
    for (const dr of order) if (this.hitBody(dr, x, y)) return { dr, handle: 'body' };
    return null;
  }

  hoverCursor(x: number, y: number): string | null {
    if (this.tool) return 'crosshair';
    if (this.drag) return this.drag.handle === 'body' ? 'grabbing' : 'pointer';
    const h = this.hitTest(x, y);
    if (!h) return null;
    return h.handle === 'body' ? 'move' : 'pointer';
  }

  // ------------------------------------------------------------------ events
  private bindEvents() {
    const el = this.d.container;
    // capture fase: vóór de chart, zodat de chart niet gaat pannen tijdens tekenen of slepen
    el.addEventListener('pointerdown', e => this.onDown(e), { capture: true });
    el.addEventListener('mousedown', e => { if (this.swallow) { e.stopPropagation(); e.preventDefault(); } }, { capture: true });
    el.addEventListener('touchstart', e => { if (this.swallow) e.stopPropagation(); }, { capture: true });
    window.addEventListener('pointermove', e => this.onMove(e));
    window.addEventListener('pointerup', e => this.onUp(e));
    el.addEventListener('dblclick', e => this.onDbl(e), { capture: true });
    window.addEventListener('keydown', e => this.onKey(e));
  }
  private swallow = false;
  private freezeChart(on: boolean) {
    this.d.chart.applyOptions({ handleScroll: !on, handleScale: !on });
  }

  private onDown(e: PointerEvent) {
    this.swallow = false;
    if (e.button !== 0) return;
    const m = this.local(e);
    if (!m.inPane || this.hidden && !this.tool) return;
    const take = () => {
      this.swallow = true;
      e.stopPropagation();
      e.preventDefault();
      this.freezeChart(true);
    };

    // tweede klik van een tool met twee punten
    if (this.pending) {
      take();
      const pt = this.ptAt(m.x, m.y, true, this.pending.kind !== 'measure' && this.magnet);
      if (pt) this.finishPending(this.lockShift(pt, e.shiftKey));
      return;
    }

    // klik op een afgeronde meting: weghalen
    if (this.measure?.done) { this.measure = null; this.prim.update(); }

    const tool = this.tool ?? (e.shiftKey ? 'measure' : null);
    if (tool) {
      take();
      const pt = this.ptAt(m.x, m.y, true, tool !== 'measure' && this.magnet);
      if (!pt) return;
      if (this.hidden) this.setHidden(false);
      this.startTool(tool, pt, m.x, m.y);
      return;
    }

    const hit = this.hitTest(m.x, m.y);
    if (hit) {
      take();
      this.selectedId = hit.dr.id;
      const start = this.ptAt(m.x, m.y, false, false)!;
      this.drag = { id: hit.dr.id, handle: hit.handle, start, startLogical: this.logicalAt(m.x) ?? 0, orig: clone(hit.dr), moved: false };
      this.refresh();
    } else if (this.selectedId) {
      this.selectedId = null;
      this.refresh();
    }
  }

  private startTool(tool: ToolKind, pt: Pt, x: number, y: number) {
    const tk = this.tick();
    switch (tool) {
      case 'hline': case 'ray': {
        this.snapshot();
        const dr: Drawing = { id: uid(), kind: tool, a: pt, color: DEFAULT_COLORS[tool], width: 1 };
        this.withDefault(dr);
        this.drawings.push(dr);
        this.selectedId = dr.id;
        this.tool = null;
        this.freezeChart(false);
        this.commit();
        return;
      }
      case 'long': case 'short': {
        this.snapshot();
        const entry = roundTick(pt.price, tk.tick);
        const off = this.priceAt(y + 50);
        let risk = off === null ? entry * 0.005 : Math.abs(entry - off);
        risk = Math.max(tk.tick, roundTick(risk, tk.tick));
        const sign = tool === 'long' ? 1 : -1;
        // standaard breedte: minstens 25 bars en minstens ~180 px
        const sp = this.spacing()?.sp ?? 6;
        const endL = (timeToLogical(this.times, this.tfSec, pt.time) ?? 0) + Math.max(25, Math.ceil(180 / sp));
        const dr: Position = {
          id: uid(), kind: tool, color: DEFAULT_COLORS[tool], width: 1,
          a: { time: pt.time, price: entry },
          endTime: logicalToTime(this.times, this.tfSec, endL) ?? pt.time + 25 * this.tfSec,
          stop: roundTick(entry - sign * risk, tk.tick),
          target: roundTick(entry + sign * 2 * risk, tk.tick),
        };
        this.withDefault(dr);
        this.drawings.push(dr);
        this.selectedId = dr.id;
        this.tool = null;
        this.freezeChart(false);
        this.commit();
        return;
      }
      case 'trend': case 'rect': case 'measure':
        this.pending = { kind: tool, a: pt, downX: x, downY: y, dragCreate: false };
        this.hover = pt;
        this.prim.update();
        return;
    }
  }

  /** Standaard stijl (template "standaard") op een nieuwe tekening zetten. */
  private withDefault(dr: Drawing) {
    const st = templates.getDefault(dr.kind);
    if (st) applyStyle(dr, st);
    if (dr.kind === 'rect' && st && !st.fill) dr.fill = withAlpha(dr.color, 0.2);
  }

  /** Shift ingedrukt bij een trendlijn: horizontaal vastzetten op de prijs van het eerste punt. */
  private lockShift(p: Pt, shift: boolean): Pt {
    if (shift && this.pending?.kind === 'trend') return { time: p.time, price: this.pending.a.price };
    return p;
  }

  private finishPending(b: Pt) {
    const p = this.pending!;
    this.pending = null;
    this.freezeChart(false);
    if (p.kind === 'measure') {
      this.measure = { a: p.a, b, done: true };
      if (this.tool === 'measure') this.tool = null;
      this.refresh();
      return;
    }
    if (p.a.time === b.time && p.a.price === b.price) { this.refresh(); return; }
    this.snapshot();
    const dr: Drawing = p.kind === 'trend'
      ? { id: uid(), kind: 'trend', a: p.a, b, color: DEFAULT_COLORS.trend, width: 2 }
      : { id: uid(), kind: 'rect', a: p.a, b, color: DEFAULT_COLORS.rect, fill: withAlpha(DEFAULT_COLORS.rect, 0.2), width: 1 };
    this.withDefault(dr);
    this.drawings.push(dr);
    this.selectedId = dr.id;
    this.tool = null;
    this.commit();
  }

  private onMove(e: PointerEvent) {
    const m = this.local(e);
    if (this.pending) {
      const pt = this.ptAt(m.x, m.y, true, this.pending.kind !== 'measure' && this.magnet);
      if (pt) this.hover = this.lockShift(pt, e.shiftKey);
      if ((e.buttons & 1) && Math.hypot(m.x - this.pending.downX, m.y - this.pending.downY) > 6) this.pending.dragCreate = true;
      this.prim.update();
      return;
    }
    if (!this.drag) return;
    const dg = this.drag;
    const dr = this.drawings.find(x => x.id === dg.id);
    if (!dr) return;
    const pt = this.ptAt(m.x, m.y, dg.handle !== 'body', dg.handle !== 'body' && this.magnet);
    if (!pt) return;
    if (!dg.moved) { this.snapshot(); dg.moved = true; }
    this.applyDrag(dr, dg, pt, m.x, e.shiftKey);
    this.prim.update();
  }

  private applyDrag(dr: Drawing, dg: Drag, pt: Pt, mx: number, shift = false) {
    const o = dg.orig;
    const tk = this.tick();
    if (dg.handle === 'body') {
      const dl = Math.round((this.logicalAt(mx) ?? dg.startLogical) - dg.startLogical);
      const dp = pt.price - dg.start.price;
      const moved = this.shiftTime(o, dl);
      moved.a.price = o.a.price + dp;
      if (moved.kind === 'trend' || moved.kind === 'rect') moved.b.price = (o as typeof moved).b.price + dp;
      if (moved.kind === 'long' || moved.kind === 'short') {
        const op = o as Position;
        moved.a.price = roundTick(op.a.price + dp, tk.tick);
        moved.stop = roundTick(op.stop + dp, tk.tick);
        moved.target = roundTick(op.target + dp, tk.tick);
      }
      Object.assign(dr, moved);
      return;
    }
    switch (dr.kind) {
      case 'trend':
        // Shift: horizontaal houden op de prijs van het andere punt
        if (dg.handle === 'a') dr.a = shift ? { time: pt.time, price: dr.b.price } : pt;
        else if (dg.handle === 'b') dr.b = shift ? { time: pt.time, price: dr.a.price } : pt;
        break;
      case 'ray': case 'hline':
        dr.a = dr.kind === 'hline' ? { time: dr.a.time, price: pt.price } : pt;
        break;
      case 'rect':
        if (dg.handle === 'a') dr.a = pt;
        else if (dg.handle === 'b') dr.b = pt;
        else if (dg.handle === 'tr') { dr.b = { time: pt.time, price: dr.b.price }; dr.a = { time: dr.a.time, price: pt.price }; }
        else if (dg.handle === 'bl') { dr.a = { time: pt.time, price: dr.a.price }; dr.b = { time: dr.b.time, price: pt.price }; }
        break;
      case 'long': case 'short': {
        const p = roundTick(pt.price, tk.tick);
        if (dg.handle === 'a') {
          // entry verslepen: stop en target blijven staan, starttijd schuift mee
          dr.a = { time: Math.min(pt.time, dr.endTime - this.tfSec), price: p };
        } else if (dg.handle === 'stop') dr.stop = p;
        else if (dg.handle === 'target') dr.target = p;
        else if (dg.handle === 'end') dr.endTime = Math.max(pt.time, dr.a.time + this.tfSec);
        normalizePosition(dr);
        break;
      }
    }
  }

  private onUp(e: PointerEvent) {
    if (this.pending?.dragCreate) {
      const m = this.local(e);
      const pt = this.ptAt(m.x, m.y, true, this.pending.kind !== 'measure' && this.magnet);
      if (pt) this.finishPending(this.lockShift(pt, e.shiftKey));
      return;
    }
    if (this.drag) this.endDrag();
    else if (!this.pending) this.freezeChart(false);
  }

  private endDrag() {
    const moved = this.drag?.moved;
    this.drag = null;
    this.freezeChart(false);
    if (moved) this.commit();
  }

  private onDbl(e: MouseEvent) {
    const m = this.local(e);
    if (!m.inPane || this.tool) return;
    const hit = this.hitTest(m.x, m.y);
    if (hit) {
      e.stopPropagation();
      e.preventDefault();
      this.selectedId = hit.dr.id;
      this.refresh();
      this.d.container.dispatchEvent(new CustomEvent('lwtv-edit-drawing', { bubbles: true }));
    }
  }

  private onKey(e: KeyboardEvent) {
    if (!this.active) return;
    const tgt = e.target as HTMLElement;
    if (tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'SELECT' || tgt.tagName === 'TEXTAREA')) return;
    const k = e.key.toLowerCase();
    if (e.altKey && !e.ctrlKey && !e.metaKey) {
      const map: Record<string, ToolKind> = { t: 'trend', h: 'hline', j: 'ray', r: 'rect', l: 'long', s: 'short', m: 'measure' };
      const t = map[k] ?? map[e.code?.replace('Key', '').toLowerCase()];
      if (t) { this.setTool(this.tool === t ? null : t); e.preventDefault(); e.stopImmediatePropagation(); }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && k === 'z') { this.undo(); e.preventDefault(); return; }
    if (k === 'escape') {
      if (this.pending || this.measure || this.tool) { this.cancel(); this.setTool(null); }
      else if (this.selectedId) { this.selectedId = null; this.refresh(); }
      return;
    }
    if ((k === 'delete' || k === 'backspace') && this.selectedId) { this.removeSelected(); e.preventDefault(); }
  }

  // ------------------------------------------------------------------ painting
  private fmt(p: number): string {
    try { return this.d.series.priceFormatter().format(p); } catch { return p.toFixed(2); }
  }

  private trendSegment(dr: { a: Pt; b: Pt; extendRight?: boolean }, W: number): [number, number, number, number] | null {
    const x1 = this.x(dr.a.time), y1 = this.y(dr.a.price), x2 = this.x(dr.b.time), y2 = this.y(dr.b.price);
    if (x1 === null || y1 === null || x2 === null || y2 === null) return null;
    if (dr.extendRight && x2 !== x1) {
      const dir = x2 > x1 ? W : 0;
      const k = (y2 - y1) / (x2 - x1);
      return [x1, y1, dir, y1 + k * (dir - x1)];
    }
    return [x1, y1, x2, y2];
  }

  private rectBox(dr: { a: Pt; b: Pt; extendRight?: boolean }, W: number) {
    const xa = this.x(dr.a.time), xb = this.x(dr.b.time), ya = this.y(dr.a.price), yb = this.y(dr.b.price);
    if (xa === null || xb === null || ya === null || yb === null) return null;
    const x1 = Math.min(xa, xb);
    const x2 = dr.extendRight ? W : Math.max(xa, xb);
    return { x1, x2, y1: Math.min(ya, yb), y2: Math.max(ya, yb) };
  }

  private W = 0;
  paint(ctx: CanvasRenderingContext2D, W: number, H: number): void {
    this.W = W;
    if (!this.times.length) return;
    ctx.font = FONT;
    if (!this.hidden) {
      for (const dr of this.drawings) this.paintDrawing(ctx, dr, W, dr.id === this.selectedId);
    }
    const p = this.pending;
    if (p && this.hover) {
      if (p.kind === 'trend') this.paintDrawing(ctx, { id: '_', kind: 'trend', a: p.a, b: this.hover, color: DEFAULT_COLORS.trend, width: 2 }, W, true);
      else if (p.kind === 'rect') this.paintDrawing(ctx, { id: '_', kind: 'rect', a: p.a, b: this.hover, color: DEFAULT_COLORS.rect, fill: withAlpha(DEFAULT_COLORS.rect, 0.2), width: 1 }, W, true);
      else this.paintMeasure(ctx, p.a, this.hover);
    }
    if (this.measure) this.paintMeasure(ctx, this.measure.a, this.measure.b);
    void H;
  }

  private line(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number, color: string, w: number, dash: number[] = []) {
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  private handle(ctx: CanvasRenderingContext2D, x: number, y: number, color: string) {
    ctx.beginPath();
    ctx.arc(x, y, HANDLE_R, 0, Math.PI * 2);
    ctx.fillStyle = '#131722';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = color;
    ctx.stroke();
  }

  /** Label met achtergrond. align bepaalt waar (x,y) zit. */
  private label(ctx: CanvasRenderingContext2D, lines: string[], x: number, y: number, bg: string, fg = '#ffffff', align: 'center' | 'left' | 'right' = 'center', vAlign: 'middle' | 'top' | 'bottom' = 'middle') {
    ctx.font = FONT;
    const lh = 15, pad = 6;
    const w = Math.max(...lines.map(l => ctx.measureText(l).width)) + pad * 2;
    const h = lines.length * lh + pad;
    let bx = align === 'center' ? x - w / 2 : align === 'left' ? x : x - w;
    let by = vAlign === 'middle' ? y - h / 2 : vAlign === 'top' ? y : y - h;
    // binnen het chartvlak houden
    bx = Math.round(Math.max(2, Math.min(bx, this.W - w - 2)));
    by = Math.round(by);
    ctx.fillStyle = bg;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(bx, by, w, h, 3); else ctx.rect(bx, by, w, h);
    ctx.fill();
    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    lines.forEach((l, i) => ctx.fillText(l, bx + w / 2, by + pad / 2 + lh * i + lh / 2));
  }

  private paintDrawing(ctx: CanvasRenderingContext2D, dr: Drawing, W: number, sel: boolean) {
    const c = dr.color;
    switch (dr.kind) {
      case 'hline': {
        const y = this.y(dr.a.price);
        if (y === null) return;
        this.line(ctx, 0, y, W, y, c, dr.width);
        this.lineText(ctx, dr, 0, y, W, y);
        break;
      }
      case 'ray': {
        const x = this.x(dr.a.time), y = this.y(dr.a.price);
        if (x === null || y === null) return;
        this.line(ctx, x, y, W, y, c, dr.width);
        this.lineText(ctx, dr, x, y, W, y);
        break;
      }
      case 'trend': {
        const s = this.trendSegment(dr, W);
        if (!s) return;
        this.line(ctx, s[0], s[1], s[2], s[3], c, dr.width);
        this.lineText(ctx, dr, s[0], s[1], s[2], s[3]);
        break;
      }
      case 'rect': {
        const r = this.rectBox(dr, W);
        if (!r) return;
        ctx.fillStyle = dr.fill;
        ctx.fillRect(r.x1, r.y1, r.x2 - r.x1, r.y2 - r.y1);
        ctx.strokeStyle = c;
        ctx.lineWidth = dr.width;
        ctx.strokeRect(r.x1 + 0.5, r.y1 + 0.5, r.x2 - r.x1 - 1, r.y2 - r.y1 - 1);
        this.boxText(ctx, dr, r);
        break;
      }
      case 'long': case 'short':
        this.paintPosition(ctx, dr, sel);
        break;
    }
    if (sel) for (const h of this.handlesOf(dr)) this.handle(ctx, h.x, h.y, dr.kind === 'long' || dr.kind === 'short' ? '#2962ff' : c);
  }

  /** Standaard tekstplek per soort, als de gebruiker niets gekozen heeft. */
  private textPos(dr: Drawing): { h: TextH; v: TextV } {
    const def: Record<DrawKind, { h: TextH; v: TextV }> = {
      hline: { h: 'right', v: 'top' }, ray: { h: 'left', v: 'top' }, trend: { h: 'center', v: 'top' },
      rect: { h: 'right', v: 'middle' }, long: { h: 'center', v: 'middle' }, short: { h: 'center', v: 'middle' },
    };
    return { h: dr.textH ?? def[dr.kind].h, v: dr.textV ?? def[dr.kind].v };
  }
  private textFont(dr: Drawing) {
    return FONT.replace('12px', `${dr.textSize ?? 12}px`);
  }
  private chartBg(): string {
    const bg = this.d.chart.options().layout.background as { color?: string; topColor?: string };
    return bg.color ?? bg.topColor ?? '#131722';
  }

  /** Tekst langs een lijn: links, midden of rechts, en boven, op of onder de lijn. Volgt de hoek van een trendlijn. */
  private lineText(ctx: CanvasRenderingContext2D, dr: Drawing, x1: number, y1: number, x2: number, y2: number) {
    if (!dr.text) return;
    if (x2 < x1) [x1, y1, x2, y2] = [x2, y2, x1, y1];
    const { h, v } = this.textPos(dr);
    const len = Math.hypot(x2 - x1, y2 - y1);
    const ang = Math.atan2(y2 - y1, x2 - x1);
    const pad = 6;
    const along = h === 'left' ? pad : h === 'right' ? len - pad : len / 2;
    ctx.save();
    ctx.translate(x1 + Math.cos(ang) * along, y1 + Math.sin(ang) * along);
    ctx.rotate(ang);
    ctx.font = this.textFont(dr);
    ctx.textAlign = h;
    const off = 3 + dr.width;
    if (v === 'middle') {
      // tekst op de lijn: lijn onderbreken met de achtergrondkleur
      const w = ctx.measureText(dr.text).width;
      const hh = (dr.textSize ?? 12) + 4;
      const bx = h === 'left' ? -2 : h === 'right' ? -w - 2 : -w / 2 - 2;
      ctx.fillStyle = this.chartBg();
      ctx.fillRect(bx, -hh / 2, w + 4, hh);
      ctx.textBaseline = 'middle';
    } else ctx.textBaseline = v === 'top' ? 'bottom' : 'top';
    ctx.fillStyle = dr.textColor ?? dr.color;
    ctx.fillText(dr.text, 0, v === 'top' ? -off : v === 'bottom' ? off : 0);
    ctx.restore();
  }

  /** Tekst in een box: links, midden of rechts, en boven, midden of onder. */
  private boxText(ctx: CanvasRenderingContext2D, dr: Drawing, r: { x1: number; x2: number; y1: number; y2: number }) {
    if (!dr.text) return;
    const { h, v } = this.textPos(dr);
    const pad = 6;
    ctx.font = this.textFont(dr);
    ctx.fillStyle = dr.textColor ?? dr.color;
    ctx.textAlign = h;
    ctx.textBaseline = v;
    const x = h === 'left' ? r.x1 + pad : h === 'right' ? r.x2 - pad : (r.x1 + r.x2) / 2;
    const y = v === 'top' ? r.y1 + 4 : v === 'bottom' ? r.y2 - 4 : (r.y1 + r.y2) / 2;
    ctx.fillText(dr.text, x, y);
  }

  private paintPosition(ctx: CanvasRenderingContext2D, p: Position, sel: boolean) {
    const x1 = this.x(p.a.time), x2 = this.x(p.endTime);
    const ye = this.y(p.a.price), ys = this.y(p.stop), yt = this.y(p.target);
    if (x1 === null || x2 === null || ye === null || ys === null || yt === null) return;
    const lx = Math.min(x1, x2), rx = Math.max(x1, x2), w = rx - lx;
    ctx.fillStyle = PROFIT_FILL;
    ctx.fillRect(lx, Math.min(ye, yt), w, Math.abs(yt - ye));
    ctx.fillStyle = LOSS_FILL;
    ctx.fillRect(lx, Math.min(ye, ys), w, Math.abs(ys - ye));
    this.line(ctx, lx, ye, rx, ye, '#787b86', 1);

    const spec = this.tick();
    const st = positionStats(p, spec, this.risk.account, this.risk.riskPct);
    const cx = lx + w / 2;
    const usd = (v: number | null) => (v === null ? '' : `, $${v.toLocaleString('en-US', { maximumFractionDigits: 2 })}`);
    const tLines = [`Target: ${this.fmt(p.target)} (${st.rewardPct.toFixed(2)}%) ${st.rewardTicks} ticks${usd(st.rewardUsd)}`];
    const sLines = [`Stop: ${this.fmt(p.stop)} (${st.riskPct.toFixed(2)}%) ${st.riskTicks} ticks${usd(st.riskUsd)}`];
    const up = p.kind === 'long';
    // target label buiten de groene zone, stop label buiten de rode zone (zoals TradingView)
    this.label(ctx, tLines, cx, yt + (up ? -4 : 4), '#089981', '#fff', 'center', up ? 'bottom' : 'top');
    this.label(ctx, sLines, cx, ys + (up ? 4 : -4), '#f23645', '#fff', 'center', up ? 'top' : 'bottom');
    if (sel || w > 140) {
      const mid = [`${up ? 'Long' : 'Short'}  R/R ${st.rr.toFixed(2)}`];
      if (st.qty !== null) mid.push(`${st.qty} ${spec.name} contract${st.qty === 1 ? '' : 'en'}`);
      else if (spec.tickValue === 0) mid.push(`entry ${this.fmt(p.a.price)}`);
      this.label(ctx, mid, cx, ye, up ? '#089981' : '#f23645', '#fff');
    }
  }

  private paintMeasure(ctx: CanvasRenderingContext2D, a: Pt, b: Pt) {
    const x1 = this.x(a.time), y1 = this.y(a.price), x2 = this.x(b.time), y2 = this.y(b.price);
    if (x1 === null || y1 === null || x2 === null || y2 === null) return;
    const up = b.price >= a.price;
    const col = up ? MEASURE_UP : MEASURE_DOWN;
    ctx.fillStyle = withAlpha(col, 0.18);
    ctx.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
    // pijlen
    this.line(ctx, mx, y1, mx, y2, col, 1);
    this.line(ctx, x1, my, x2, my, col, 1);
    this.arrow(ctx, mx, y2, up ? -1 : 1, 'v', col);
    this.arrow(ctx, x2, my, x2 >= x1 ? 1 : -1, 'h', col);
    const spec = this.tick();
    const s = measureStats(a, b, this.times, this.tfSec, spec.tick);
    const sign = s.dPrice >= 0 ? '' : '-';
    const lines = [
      `${sign}${this.fmt(Math.abs(s.dPrice))} (${s.pct >= 0 ? '' : '-'}${Math.abs(s.pct).toFixed(2)}%) ${s.ticks} ticks`,
      `${s.bars} bars, ${s.seconds < 0 ? '-' : ''}${fmtDuration(s.seconds)}`,
    ];
    if (spec.tickValue > 0) lines.push(`$${(Math.abs(s.ticks) * spec.tickValue).toLocaleString('en-US', { maximumFractionDigits: 2 })} per ${spec.name}`);
    const by = up ? Math.min(y1, y2) - 6 : Math.max(y1, y2) + 6;
    this.label(ctx, lines, mx, by, col, '#fff', 'center', up ? 'bottom' : 'top');
  }

  private arrow(ctx: CanvasRenderingContext2D, x: number, y: number, dir: number, o: 'h' | 'v', color: string) {
    ctx.fillStyle = color;
    ctx.beginPath();
    if (o === 'v') { ctx.moveTo(x, y); ctx.lineTo(x - 4, y - dir * 7); ctx.lineTo(x + 4, y - dir * 7); }
    else { ctx.moveTo(x, y); ctx.lineTo(x - dir * 7, y - 4); ctx.lineTo(x - dir * 7, y + 4); }
    ctx.closePath();
    ctx.fill();
  }

  axisLabels(): AxisLabel[] {
    if (!this.times.length) return [];
    const out: AxisLabel[] = [];
    const add = (p: number, color: string) => { const y = this.y(p); if (y !== null) out.push({ y, text: this.fmt(p), color }); };
    if (!this.hidden) {
      for (const dr of this.drawings) {
        const sel = dr.id === this.selectedId;
        if (dr.kind === 'hline' || dr.kind === 'ray') add(dr.a.price, dr.color);
        else if (sel && (dr.kind === 'trend' || dr.kind === 'rect')) { add(dr.a.price, dr.color); add(dr.b.price, dr.color); }
        else if (sel && (dr.kind === 'long' || dr.kind === 'short')) { add(dr.target, '#089981'); add(dr.a.price, '#787b86'); add(dr.stop, '#f23645'); }
      }
    }
    const m = this.measure ?? (this.pending?.kind === 'measure' && this.hover ? { a: this.pending.a, b: this.hover } : null);
    if (m) { const c = m.b.price >= m.a.price ? MEASURE_UP : MEASURE_DOWN; add(m.a.price, c); add(m.b.price, c); }
    return out;
  }
}
