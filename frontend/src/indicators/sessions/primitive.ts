/*
 * Lightweight Charts v5 renderer voor de tekenobjecten van de killzones engine.
 * Onderdeel van de port van "ICT Killzones & Pivots [TFO]" (MPL 2.0).
 */
import type {
  IChartApi, IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesApi, ISeriesPrimitive,
  PrimitivePaneViewZOrder, SeriesAttachedParameter, SeriesType, Time,
} from 'lightweight-charts';
import type { Drawings, LabelSize, LineStyle, TablePos } from './types';

interface BitmapScope {
  context: CanvasRenderingContext2D;
  bitmapSize: { width: number; height: number };
  horizontalPixelRatio: number;
  verticalPixelRatio: number;
}
interface RenderTarget { useBitmapCoordinateSpace<T>(f: (scope: BitmapScope) => T): T }

const FONT_PX: Record<LabelSize, number> = { Auto: 11, Tiny: 8, Small: 10, Normal: 12, Large: 14, Huge: 18 };
const FONT = 'Trebuchet MS, -apple-system, Segoe UI, Roboto, sans-serif';

function dash(style: LineStyle, w: number, r: number): number[] {
  if (style === 'Dotted') return [w * r, 2 * w * r];
  if (style === 'Dashed') return [6 * r, 4 * r];
  return [];
}

/** Schermcoördinaten (media pixels) van alle objecten, berekend in updateAllViews. */
interface View {
  boxes: { x1: number; x2: number; y1: number; y2: number; bg: string; text: string | null; textColor: string }[];
  lines: { x1: number; x2: number; y: number; y2: number; color: string; style: LineStyle; width: number }[];
  labels: { x: number; y: number; text: string; style: 'down' | 'up' | 'left'; color: string; size: LabelSize }[];
  vlines: { x: number; color: string; style: LineStyle; width: number }[];
  dow: { x: number; text: string }[];
  dowTop: boolean;
  textColor: string;
  table: Drawings['table'];
  formatPrice: (p: number) => string;
}

class KzRenderer implements IPrimitivePaneRenderer {
  constructor(private readonly v: View, private readonly layer: 'bg' | 'fg') {}

  drawBackground(target: RenderTarget): void {
    if (this.layer !== 'bg') return;
    target.useBitmapCoordinateSpace(({ context: ctx, horizontalPixelRatio: hr, verticalPixelRatio: vr, bitmapSize }) => {
      for (const b of this.v.boxes) {
        const x = Math.round(b.x1 * hr);
        const y = Math.round(b.y1 * vr);
        const w = Math.max(1, Math.round(b.x2 * hr) - x);
        const h = Math.max(1, Math.round(b.y2 * vr) - y);
        ctx.fillStyle = b.bg;
        ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = b.bg;
        ctx.lineWidth = Math.max(1, Math.floor(hr));
        ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
      }
      for (const l of this.v.vlines) {
        const x = Math.round(l.x * hr) + 0.5;
        ctx.strokeStyle = l.color;
        ctx.lineWidth = Math.max(1, l.width * hr);
        ctx.setLineDash(dash(l.style, l.width, hr));
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, bitmapSize.height);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    });
  }

  draw(target: RenderTarget): void {
    if (this.layer !== 'fg') return;
    target.useBitmapCoordinateSpace(({ context: ctx, horizontalPixelRatio: hr, verticalPixelRatio: vr, bitmapSize }) => {
      // box teksten (Pine: gecentreerd)
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const b of this.v.boxes) {
        if (!b.text) continue;
        ctx.font = `${Math.round(11 * vr)}px ${FONT}`;
        ctx.fillStyle = b.textColor;
        ctx.fillText(b.text, ((b.x1 + b.x2) / 2) * hr, ((b.y1 + b.y2) / 2) * vr);
      }
      // lijnen
      for (const l of this.v.lines) {
        const lw = Math.max(1, Math.round(l.width * hr));
        const half = lw % 2 ? 0.5 : 0;
        const y = Math.round(l.y * vr) + half;
        const y2 = Math.round(l.y2 * vr) + half;
        ctx.strokeStyle = l.color;
        ctx.lineWidth = lw;
        ctx.setLineDash(dash(l.style, l.width, hr));
        ctx.beginPath();
        ctx.moveTo(Math.round(l.x1 * hr), y);
        ctx.lineTo(Math.max(Math.round(l.x2 * hr), Math.round(l.x1 * hr) + 1), y2);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      // labels
      for (const lb of this.v.labels) {
        ctx.font = `${Math.round(FONT_PX[lb.size] * vr)}px ${FONT}`;
        ctx.fillStyle = lb.color;
        const x = lb.x * hr;
        const y = lb.y * vr;
        if (lb.style === 'down') { ctx.textAlign = 'center'; ctx.textBaseline = 'bottom'; ctx.fillText(lb.text, x, y - 3 * vr); }
        else if (lb.style === 'up') { ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.fillText(lb.text, x, y + 3 * vr); }
        else { ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(lb.text, x + 6 * hr, y); }
      }
      // dagnamen
      ctx.font = `${Math.round(10 * vr)}px ${FONT}`;
      ctx.fillStyle = this.v.textColor;
      ctx.textAlign = 'center';
      ctx.textBaseline = this.v.dowTop ? 'top' : 'bottom';
      for (const d of this.v.dow) ctx.fillText(d.text, d.x * hr, this.v.dowTop ? 4 * vr : bitmapSize.height - 4 * vr);
      // range tabel
      if (this.v.table) this.drawTable(ctx, hr, vr, bitmapSize);
    });
  }

  private drawTable(ctx: CanvasRenderingContext2D, hr: number, vr: number, size: { width: number; height: number }): void {
    const t = this.v.table!;
    const fmt = this.v.formatPrice;
    const px = FONT_PX[t.size];
    ctx.font = `${Math.round(px * vr)}px ${FONT}`;
    const header = ['Killzone', 'Range', ...(t.showAvg ? [`Avg (${t.avgCount ?? 'n/a'})`] : [])];
    const rows = t.rows.map((r) => [r.name, r.current === null ? 'no data' : fmt(r.current), ...(t.showAvg ? [r.avg === null ? 'no data' : fmt(r.avg)] : [])]);
    const all = [header, ...rows];
    const padX = 6 * hr;
    const rowH = Math.round((px + 8) * vr);
    const colW = header.map((_, c) => Math.max(...all.map((r) => ctx.measureText(r[c]).width)) + 2 * padX);
    const W = colW.reduce((a, b) => a + b, 0);
    const H = rowH * all.length;
    const m = 8 * hr;
    const [vpos, hpos] = (t.pos as TablePos).split(' ');
    const x0 = hpos === 'Left' ? m : hpos === 'Center' ? (size.width - W) / 2 : size.width - W - m;
    const y0 = vpos === 'Top' ? m : vpos === 'Middle' ? (size.height - H) / 2 : size.height - H - m - 16 * vr;
    ctx.fillStyle = '#131722';
    ctx.fillRect(x0, y0, W, H);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    all.forEach((row, ri) => {
      let x = x0;
      row.forEach((cell, ci) => {
        const r = ri > 0 ? t.rows[ri - 1] : null;
        if (r && (ci === 0 || (ci === 1 && r.active))) { ctx.fillStyle = r.color; ctx.fillRect(x, y0 + ri * rowH, colW[ci], rowH); }
        ctx.strokeStyle = '#2a2e39';
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 0.5, y0 + ri * rowH + 0.5, colW[ci] - 1, rowH - 1);
        ctx.fillStyle = this.v.textColor;
        ctx.fillText(cell, x + padX, y0 + ri * rowH + rowH / 2);
        x += colW[ci];
      });
    });
  }
}

class KzPaneView implements IPrimitivePaneView {
  constructor(private readonly src: KillzonePrimitive, private readonly layer: 'bg' | 'fg') {}
  zOrder(): PrimitivePaneViewZOrder { return this.layer === 'bg' ? 'bottom' : 'top'; }
  renderer(): IPrimitivePaneRenderer | null { return this.src.view ? new KzRenderer(this.src.view, this.layer) : null; }
}

export class KillzonePrimitive implements ISeriesPrimitive<Time> {
  view: View | null = null;
  private chart: IChartApi | null = null;
  private series: ISeriesApi<SeriesType> | null = null;
  private requestUpdate: (() => void) | null = null;
  private drawings: Drawings | null = null;
  private textColor = '#d1d4dc';
  private readonly views = [new KzPaneView(this, 'bg'), new KzPaneView(this, 'fg')];

  attached(p: SeriesAttachedParameter<Time>): void {
    this.chart = p.chart as IChartApi;
    this.series = p.series as ISeriesApi<SeriesType>;
    this.requestUpdate = p.requestUpdate;
  }
  detached(): void { this.chart = null; this.series = null; this.requestUpdate = null; }

  setDrawings(d: Drawings | null, textColor: string): void {
    this.drawings = d;
    this.textColor = textColor;
    this.requestUpdate?.();
  }

  formatPrice(p: number): string {
    try { return this.series ? this.series.priceFormatter().format(p) : String(p); } catch { return String(p); }
  }

  paneViews(): readonly IPrimitivePaneView[] { return this.views; }

  updateAllViews(): void {
    const d = this.drawings;
    const chart = this.chart;
    const series = this.series;
    if (!d || !chart || !series) { this.view = null; return; }
    const ts = chart.timeScale();
    const X = (t: number) => ts.timeToCoordinate(t as Time);
    const Y = (p: number) => series.priceToCoordinate(p);
    const v: View = { boxes: [], lines: [], labels: [], vlines: [], dow: [], dowTop: d.dowTop, textColor: this.textColor, table: d.table, formatPrice: (p) => this.formatPrice(p) };
    for (const b of d.boxes) {
      if (!b.visible) continue;
      const x1 = X(b.left), x2 = X(b.right), y1 = Y(b.top), y2 = Y(b.bottom);
      if (x1 === null || x2 === null || y1 === null || y2 === null) continue;
      v.boxes.push({ x1, x2, y1, y2, bg: b.bg, text: b.text, textColor: b.textColor });
    }
    for (const l of d.lines) {
      const x1 = X(l.x1), x2 = X(l.x2), y = Y(l.y1), y2 = Y(l.y2);
      if (x1 === null || x2 === null || y === null || y2 === null) continue;
      v.lines.push({ x1, x2, y, y2, color: l.color, style: l.style, width: l.width });
    }
    for (const lb of d.labels) {
      const x = X(lb.x), y = Y(lb.y);
      if (x === null || y === null) continue;
      v.labels.push({ x, y, text: lb.text, style: lb.style, color: lb.color, size: lb.size });
    }
    for (const l of d.vlines) { const x = X(l.x); if (x !== null) v.vlines.push({ x, color: l.color, style: l.style, width: l.width }); }
    for (const w of d.dow) { const x = X(w.x); if (x !== null) v.dow.push({ x, text: w.text }); }
    this.view = v;
  }
}
