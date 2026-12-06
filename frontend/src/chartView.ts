// One chart with its own symbol, timeframe, indicators, killzones, drawings and live feed.
// main.ts creates one or two of these side by side.
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  TickMarkType,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type MouseEventParams,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { fetchBars } from './api';
import { attachDrawings } from './drawings';
import { attachSessionLevels, type KillzoneConfig, type SessionLevelsHandle } from './indicators/sessions';
import { attachSmt, type SmtConfig, type SmtHandle } from './indicators/smt';
import { bollinger, ema, macd, rsi, sma } from './indicators/ta';
import { esc } from './panels';
import { isLight, type Theme } from './theme';
import { isCrypto, isFuture, tfSec, tfSeconds, type Bar, type Timeframe } from './types';

export type IndKey = 'vol' | 'sma20' | 'sma50' | 'ema200' | 'bb' | 'rsi' | 'macd' | 'kz' | 'smt';
export const IND_LABELS: Record<IndKey, string> = {
  vol: 'Volume', sma20: 'SMA 20', sma50: 'SMA 50', ema200: 'EMA 200', bb: 'BB 20', rsi: 'RSI', macd: 'MACD', kz: 'Killzones', smt: 'SMT',
};
const IND_DEFAULT: Record<IndKey, boolean> = { vol: true, sma20: false, sma50: false, ema200: false, bb: false, rsi: false, macd: false, kz: true, smt: true };

export type WsState = '' | 'verbinden' | 'live' | 'fout' | 'gesloten';

export interface ViewHooks {
  toast: (m: string) => void;
  /** user clicked into this chart */
  activate: (v: ChartView) => void;
  /** symbol, data, status or legend changed: main.ts redraws toolbar and status bar */
  changed: (v: ChartView) => void;
  ticker: (v: ChartView, t: Record<string, number | null>) => void;
  tz: () => string;
  theme: () => Theme;
}

const priceDigits = (p: number) => (p >= 10 ? 2 : p >= 1 ? 4 : p >= 0.01 ? 6 : 8);

export class ChartView {
  readonly index: number;
  readonly root: HTMLElement;
  readonly chart: IChartApi;
  readonly candles: ISeriesApi<'Candlestick'>;
  symbol: string;
  tf: Timeframe;
  ind: Record<IndKey, boolean>;
  bars: Bar[] = [];
  source = '';
  delayed = false;
  exchange = '';
  wsState: WsState = '';

  private hooks: ViewHooks;
  private chartEl: HTMLElement;
  private legendEl: HTMLElement;
  private nodataEl: HTMLElement;
  private volume: ISeriesApi<'Histogram'>;
  private overlays: Record<'sma20' | 'sma50' | 'ema200' | 'bbMid' | 'bbUp' | 'bbLow', ISeriesApi<'Line'>>;
  private rsiSeries: ISeriesApi<'Line'> | null = null;
  private macdSeries: { line: ISeriesApi<'Line'>; signal: ISeriesApi<'Line'>; hist: ISeriesApi<'Histogram'> } | null = null;
  private sessions: SessionLevelsHandle | null = null;
  private smtH: SmtHandle | null = null;
  private drawings: ReturnType<typeof attachDrawings>;
  readonly drawbar: HTMLElement;
  private loadId = 0;
  private ws: WebSocket | null = null;
  private pollTimer: number | null = null;
  private throttle: number | null = null;
  private fmtCache = new Map<string, Intl.DateTimeFormat>();

  constructor(index: number, host: HTMLElement, drawbarHost: HTMLElement, hooks: ViewHooks) {
    this.index = index;
    this.hooks = hooks;
    const key = (k: string) => localStorage.getItem(this.lsKey(k)) ?? (index === 0 ? localStorage.getItem(`lwtv.${k}`) : null);
    this.symbol = key('symbol') ?? (index === 0 ? 'NQ1!' : 'ES1!');
    const tf = key('tf') as Timeframe | null;
    this.tf = tf && tfSeconds(tf) !== null ? tf : '15m';
    let savedInd: Partial<Record<IndKey, boolean>> = {};
    try { savedInd = JSON.parse(key('ind') ?? '{}'); } catch { /* ignore */ }
    this.ind = { ...IND_DEFAULT, ...savedInd };

    this.root = document.createElement('section');
    this.root.className = 'chart-wrap';
    this.root.innerHTML = '<div class="legend"></div><div class="chart"></div><div class="chart-nodata" hidden></div>';
    host.append(this.root);
    this.legendEl = this.root.querySelector('.legend')!;
    this.chartEl = this.root.querySelector('.chart')!;
    this.nodataEl = this.root.querySelector('.chart-nodata')!;
    this.root.addEventListener('pointerdown', () => hooks.activate(this), { capture: true });

    const T = hooks.theme();
    this.chart = createChart(this.chartEl, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: T.bg },
        textColor: T.text,
        fontFamily: '-apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif',
        panes: { separatorColor: T.border, separatorHoverColor: '#2962ff55', enableResize: true },
      },
      grid: { vertLines: { color: T.grid, visible: T.gridVisible }, horzLines: { color: T.grid, visible: T.gridVisible } },
      crosshair: { mode: CrosshairMode.Normal, vertLine: { color: T.crosshair, labelBackgroundColor: T.crosshairLabel }, horzLine: { color: T.crosshair, labelBackgroundColor: T.crosshairLabel } },
      rightPriceScale: { borderColor: T.border },
      timeScale: { borderColor: T.border, rightOffset: 8, timeVisible: true, secondsVisible: false },
      localization: { locale: 'nl-NL', timeFormatter: (t: Time) => this.fmtTime(t as UTCTimestamp, 'full') },
    });
    this.chart.applyOptions({ timeScale: { tickMarkFormatter: (t: Time, type: TickMarkType) => this.fmtTime(t as UTCTimestamp, type) } });

    this.candles = this.chart.addSeries(CandlestickSeries, {
      upColor: T.up, downColor: T.down, borderVisible: T.borders, borderUpColor: T.borderUp, borderDownColor: T.borderDown, wickUpColor: T.wickUp, wickDownColor: T.wickDown,
    });
    this.volume = this.chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' }, priceScaleId: 'vol', lastValueVisible: false, priceLineVisible: false,
    });
    this.chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    const line = (color: string) =>
      this.chart.addSeries(LineSeries, { color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
    this.overlays = {
      sma20: line('#2962ff'), sma50: line('#ff9800'), ema200: line('#e040fb'),
      bbMid: line('#787b86'), bbUp: line('#2196f3'), bbLow: line('#2196f3'),
    };

    this.chart.subscribeCrosshairMove((p: MouseEventParams) => {
      const d = p.seriesData.get(this.candles) as Bar | undefined;
      if (d && 'open' in d) this.drawLegend(this.bars.find(x => x.time === d.time) ?? d);
      else this.drawLegend();
    });

    // drawing tools: every chart has its own toolbar, main.ts only shows the active one
    this.drawbar = document.createElement('div');
    this.drawbar.className = 'drawbar-view';
    drawbarHost.append(this.drawbar);
    this.drawings = attachDrawings({ chart: this.chart, series: this.candles, chartEl: this.chartEl, host: this.root, bar: this.drawbar, toast: hooks.toast });

    this.syncPanes();
  }

  private lsKey(k: string) { return `lwtv.v${this.index}.${k}`; }

  // ------------------------------------------------------------------ public api
  setActive(on: boolean) {
    this.root.classList.toggle('active', on);
    this.drawbar.hidden = !on;
    // keyboard shortcuts of the drawing tools only in the active chart (method added in drawings/)
    (this.drawings as unknown as { setActive?: (b: boolean) => void }).setActive?.(on);
  }

  setSymbol(s: string) { this.symbol = s.trim().toUpperCase(); void this.load(); }
  setTf(tf: Timeframe) { this.tf = tf; void this.load(); }
  fit() { this.chart.timeScale().fitContent(); }

  toggleInd(k: IndKey) {
    this.ind[k] = !this.ind[k];
    localStorage.setItem(this.lsKey('ind'), JSON.stringify(this.ind));
    if (k === 'rsi' || k === 'macd') this.syncPanes();
    this.computeIndicators();
    this.sessions?.setVisible(this.ind.kz);
    this.smtH?.setVisible(this.ind.smt);
    this.drawLegend();
  }

  get killzones() { return this.sessions; }
  setKillzoneConfig(c: KillzoneConfig) { this.sessions?.setConfig(c); }
  get smt() { return this.smtH; }
  setSmtConfig(c: SmtConfig) { this.smtH?.setConfig(c); this.drawLegend(); }

  refreshTime() {
    this.fmtCache.clear();
    this.chart.applyOptions({ timeScale: { tickMarkFormatter: (t: Time, type: TickMarkType) => this.fmtTime(t as UTCTimestamp, type) } });
  }

  applyTheme(T: Theme) {
    this.chart.applyOptions({
      layout: { background: { type: ColorType.Solid, color: T.bg }, textColor: T.text, panes: { separatorColor: T.border } },
      grid: { vertLines: { color: T.grid, visible: T.gridVisible }, horzLines: { color: T.grid, visible: T.gridVisible } },
      rightPriceScale: { borderColor: T.border },
      timeScale: { borderColor: T.border },
      crosshair: { vertLine: { color: T.crosshair, labelBackgroundColor: T.crosshairLabel }, horzLine: { color: T.crosshair, labelBackgroundColor: T.crosshairLabel } },
    });
    this.candles.applyOptions({
      upColor: T.up, downColor: T.down, wickUpColor: T.wickUp, wickDownColor: T.wickDown,
      borderVisible: T.borders, borderUpColor: T.borderUp, borderDownColor: T.borderDown,
    });
    this.computeIndicators();
    this.adaptKillzoneText();
  }

  /** Killzone labels default to light grey (dark theme). Swap that default for black
   *  on a light background and back, without touching colours the user picked. */
  private adaptKillzoneText() {
    const kz = this.sessions;
    if (!kz) return;
    const c = kz.getConfig();
    const light = isLight(this.hooks.theme());
    if (light && c.textColor === '#d1d4dc') kz.setConfig({ ...c, textColor: '#000000' });
    else if (!light && c.textColor === '#000000') kz.setConfig({ ...c, textColor: '#d1d4dc' });
  }

  /** Chart image with drawings and killzones, plus the legend line drawn on top. */
  snapshot(): HTMLCanvasElement {
    const shot = this.chart.takeScreenshot(true, false);
    const T = this.hooks.theme();
    const out = document.createElement('canvas');
    out.width = shot.width;
    out.height = shot.height;
    const ctx = out.getContext('2d')!;
    ctx.fillStyle = T.bg;
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(shot, 0, 0);
    const k = shot.width / Math.max(1, this.chartEl.clientWidth);
    const b = this.bars[this.bars.length - 1];
    const dg = b ? (isFuture(this.symbol) ? 2 : priceDigits(b.close)) : 2;
    const parts = [`${this.symbol} · ${this.tf}`];
    if (b) parts.push(`O ${b.open.toFixed(dg)}  H ${b.high.toFixed(dg)}  L ${b.low.toFixed(dg)}  C ${b.close.toFixed(dg)}`);
    ctx.font = `600 ${Math.round(14 * k)}px -apple-system, "Segoe UI", Roboto, sans-serif`;
    ctx.fillStyle = T.text;
    ctx.textBaseline = 'top';
    ctx.fillText(parts.join('    '), Math.round(10 * k), Math.round(8 * k));
    return out;
  }

  destroy() {
    this.stopLive();
    this.loadId++;
    this.sessions?.detach();
    this.smtH?.detach();
    this.chart.remove();
    this.root.remove();
    this.drawbar.remove();
  }

  // ------------------------------------------------------------------ indicators
  private syncPanes() {
    const c = this.chart;
    if (this.rsiSeries) { c.removeSeries(this.rsiSeries); this.rsiSeries = null; }
    if (this.macdSeries) { c.removeSeries(this.macdSeries.line); c.removeSeries(this.macdSeries.signal); c.removeSeries(this.macdSeries.hist); this.macdSeries = null; }
    while (c.panes().length > 1) c.removePane(c.panes().length - 1);
    let pane = 1;
    if (this.ind.rsi) {
      this.rsiSeries = c.addSeries(LineSeries, { color: '#7e57c2', lineWidth: 1, priceLineVisible: false }, pane);
      this.rsiSeries.createPriceLine({ price: 70, color: '#787b86', lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: false, title: '' });
      this.rsiSeries.createPriceLine({ price: 30, color: '#787b86', lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: false, title: '' });
      pane++;
    }
    if (this.ind.macd) {
      this.macdSeries = {
        hist: c.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false }, pane),
        line: c.addSeries(LineSeries, { color: '#2962ff', lineWidth: 1, priceLineVisible: false }, pane),
        signal: c.addSeries(LineSeries, { color: '#ff6d00', lineWidth: 1, priceLineVisible: false }, pane),
      };
      pane++;
    }
    const panes = c.panes();
    panes[0].setStretchFactor(3);
    for (let i = 1; i < panes.length; i++) panes[i].setStretchFactor(1);
    this.computeIndicators();
  }

  private volColor(b: Bar) {
    const T = this.hooks.theme();
    return (b.close >= b.open ? T.up : T.down) + (isLight(T) ? '40' : '80');
  }

  private computeIndicators() {
    const b = this.bars, on = this.ind, T = this.hooks.theme();
    this.volume.setData(on.vol ? b.map(x => ({ time: x.time, value: x.volume ?? 0, color: this.volColor(x) })) : []);
    this.overlays.sma20.setData(on.sma20 ? sma(b, 20) : []);
    this.overlays.sma50.setData(on.sma50 ? sma(b, 50) : []);
    this.overlays.ema200.setData(on.ema200 ? ema(b, 200) : []);
    const bb = on.bb ? bollinger(b) : { mid: [], up: [], low: [] };
    this.overlays.bbMid.setData(bb.mid);
    this.overlays.bbUp.setData(bb.up);
    this.overlays.bbLow.setData(bb.low);
    this.rsiSeries?.setData(rsi(b));
    if (this.macdSeries) {
      const m = macd(b);
      this.macdSeries.line.setData(m.macd);
      this.macdSeries.signal.setData(m.signal);
      this.macdSeries.hist.setData(m.hist.map(p => ({ ...p, color: (p.value >= 0 ? T.up : T.down) + 'aa' })));
    }
  }

  private syncSessions() {
    const sec = tfSec(this.tf);
    if (!this.bars.length) { this.sessions?.update([], sec); this.smtH?.update([], this.symbol, this.tf, sec); return; }
    if (!this.sessions) {
      this.sessions = attachSessionLevels(this.chart, this.candles, this.bars, sec, { onAlert: e => this.hooks.toast(`${this.symbol}: ${e.message}`) });
      this.adaptKillzoneText();
    } else this.sessions.update(this.bars, sec);
    this.sessions.setVisible(this.ind.kz);
    if (!this.smtH) {
      this.smtH = attachSmt(this.chart, this.candles, {
        onAlert: e => this.hooks.toast(`${this.symbol}: ${e.message}`),
        onStatus: () => this.drawLegend(),
      });
    }
    this.smtH.setVisible(this.ind.smt);
    this.smtH.update(this.bars, this.symbol, this.tf, sec);
  }

  // ------------------------------------------------------------------ time and legend
  get dailyOrMore() { return tfSec(this.tf) >= 86400; }

  private dtf(opts: Intl.DateTimeFormatOptions) {
    const tz = this.dailyOrMore ? 'UTC' : this.hooks.tz();
    const k = tz + JSON.stringify(opts);
    let f = this.fmtCache.get(k);
    if (!f) { f = new Intl.DateTimeFormat('nl-NL', { ...opts, timeZone: tz }); this.fmtCache.set(k, f); }
    return f;
  }

  private fmtTime(t: UTCTimestamp, kind: 'full' | TickMarkType): string {
    const d = new Date(t * 1000);
    if (kind === 'full') {
      return this.dailyOrMore
        ? this.dtf({ weekday: 'short', day: '2-digit', month: 'short', year: '2-digit' }).format(d)
        : this.dtf({ weekday: 'short', day: '2-digit', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit', second: tfSec(this.tf) < 60 ? '2-digit' : undefined }).format(d);
    }
    switch (kind) {
      case TickMarkType.Year: return this.dtf({ year: 'numeric' }).format(d);
      case TickMarkType.Month: return this.dtf({ month: 'short' }).format(d);
      case TickMarkType.DayOfMonth: return this.dtf({ day: 'numeric' }).format(d);
      case TickMarkType.Time: return this.dtf({ hour: '2-digit', minute: '2-digit' }).format(d);
      case TickMarkType.TimeWithSeconds: return this.dtf({ hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(d);
    }
    return '';
  }

  private drawLegend(bar?: Bar) {
    const b = bar ?? this.bars[this.bars.length - 1];
    const smtStatus = this.ind.smt ? this.smtH?.status() ?? '' : '';
    const head = `<span class="lg-sym">${esc(this.symbol)}</span> <span class="lg-tf">${esc(this.tf)}</span> <span class="muted">${esc(this.exchange || (isCrypto(this.symbol) ? '' : 'yfinance'))}</span>${smtStatus ? ` <span class="muted">${esc(smtStatus)}</span>` : ''}`;
    if (!b) { this.legendEl.innerHTML = head; return; }
    const dg = priceDigits(b.close);
    const f = (v: number) => v.toFixed(dg);
    const ch = b.close - b.open;
    const cls = ch >= 0 ? 'up' : 'down';
    this.legendEl.innerHTML = `${head}
      <span>O<b class="${cls}">${f(b.open)}</b></span><span>H<b class="${cls}">${f(b.high)}</b></span>
      <span>L<b class="${cls}">${f(b.low)}</b></span><span>C<b class="${cls}">${f(b.close)}</b></span>
      <b class="${cls}">${ch >= 0 ? '+' : ''}${f(ch)} (${((ch / b.open) * 100).toFixed(2)}%)</b>`;
  }

  private showNoData(detail: string | null) {
    this.nodataEl.hidden = detail === null;
    if (detail !== null) this.nodataEl.innerHTML = `<div class="nd-title">no data</div><div class="muted">${esc(detail)}</div>`;
  }

  private applyPriceFormat() {
    const last = this.bars[this.bars.length - 1];
    if (!last) return;
    if (isFuture(this.symbol)) {
      this.candles.applyOptions({ priceFormat: { type: 'price', precision: 2, minMove: 0.25 } }); // NQ, ES, MNQ, MES tick
      return;
    }
    const dg = priceDigits(last.close);
    this.candles.applyOptions({ priceFormat: { type: 'price', precision: dg, minMove: 1 / 10 ** dg } });
  }

  // ------------------------------------------------------------------ data
  private stopLive() {
    if (this.ws) { this.ws.onclose = null; this.ws.close(); this.ws = null; }
    if (this.pollTimer) { clearInterval(this.pollTimer); this.pollTimer = null; }
    this.wsState = '';
  }

  async load() {
    const id = ++this.loadId;
    this.stopLive();
    localStorage.setItem(this.lsKey('symbol'), this.symbol);
    localStorage.setItem(this.lsKey('tf'), this.tf);
    this.drawings.setSymbol(this.symbol);
    this.fmtCache.clear();
    this.source = 'laden...';
    this.exchange = '';
    this.hooks.changed(this);

    const r = await fetchBars(this.symbol, this.tf);
    if (id !== this.loadId) return;
    if (!r.ok) {
      this.bars = [];
      this.source = '';
      this.candles.setData([]);
      this.drawings.setData([], tfSec(this.tf));
      this.computeIndicators();
      this.syncSessions();
      this.showNoData(r.detail);
      this.drawLegend();
      this.hooks.changed(this);
      return;
    }
    this.showNoData(null);
    this.bars = r.data.bars;
    this.source = r.data.source;
    this.delayed = r.data.delayed;
    this.exchange = r.data.exchange ?? '';
    this.applyPriceFormat();
    this.candles.setData(this.bars);
    this.drawings.setData(this.bars, tfSec(this.tf));
    this.computeIndicators();
    this.syncSessions();
    this.chart.timeScale().fitContent();
    const n = this.bars.length;
    if (n > 300) this.chart.timeScale().setVisibleLogicalRange({ from: n - 300, to: n + 8 });
    this.drawLegend();
    this.hooks.changed(this);
    this.startLive(id);
  }

  private scheduleRecompute() {
    if (this.throttle) return;
    this.throttle = window.setTimeout(() => {
      this.throttle = null;
      this.computeIndicators();
      this.syncSessions();
    }, 1000);
  }

  private mergeBar(b: Bar, merge = false) {
    const last = this.bars[this.bars.length - 1];
    if (last && b.time < last.time) return;
    if (merge && last && b.time === last.time) {
      b = { ...last, high: Math.max(last.high, b.high), low: Math.min(last.low, b.low), close: b.close };
    }
    if (last && b.time === last.time) this.bars[this.bars.length - 1] = b;
    else this.bars.push(b);
    this.candles.update(b);
    if (!last || b.time !== last.time) this.drawings.setData(this.bars, tfSec(this.tf));
    if (this.ind.vol) this.volume.update({ time: b.time, value: b.volume ?? 0, color: this.volColor(b) });
    this.drawLegend();
    this.scheduleRecompute();
  }

  private startPolling(id: number) {
    if (tfSec(this.tf) >= 86400) return;
    // yfinance is delayed and has no stream: refresh once a minute
    this.pollTimer = window.setInterval(async () => {
      const r = await fetchBars(this.symbol, this.tf);
      if (id !== this.loadId || !r.ok) return;
      const last = this.bars[this.bars.length - 1];
      for (const b of r.data.bars) if (!last || b.time >= last.time) this.mergeBar(b);
    }, 60_000);
  }

  private startLive(id: number) {
    if (isFuture(this.symbol) && this.delayed) { this.startPolling(id); return; }
    if (!isCrypto(this.symbol) && !isFuture(this.symbol)) { this.startPolling(id); return; }
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    this.wsState = 'verbinden';
    this.hooks.changed(this);
    const sock = new WebSocket(`${proto}://${location.host}/ws/live?symbol=${encodeURIComponent(this.symbol)}&tf=${encodeURIComponent(this.tf)}`);
    this.ws = sock;
    sock.onmessage = ev => {
      if (id !== this.loadId) return;
      const m = JSON.parse(ev.data);
      if (m.type === 'bar') {
        if (this.wsState !== 'live') { this.wsState = 'live'; this.hooks.changed(this); }
        this.mergeBar(m.bar, !!m.merge);
      } else if (m.type === 'ticker') this.hooks.ticker(this, m);
      else if (m.type === 'info') { this.exchange = m.exchange; this.hooks.changed(this); }
      else if (m.type === 'error') { console.error('[lwtv] live', m.message); this.wsState = 'fout'; this.hooks.changed(this); }
    };
    sock.onclose = () => {
      if (id !== this.loadId) return;
      this.wsState = 'gesloten';
      this.hooks.changed(this);
      setTimeout(() => { if (id === this.loadId) this.startLive(id); }, 5000);
    };
  }
}
