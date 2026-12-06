import './style.css';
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
  type IPriceLine,
  type ISeriesApi,
  type MouseEventParams,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { fetchBars } from './api';
import { attachSessionLevels, renderKillzoneSettings, type SessionLevelsHandle } from './indicators/sessions';
import { bollinger, ema, macd, rsi, sma } from './indicators/ta';
import { esc, initTabs, initWatchlist, loadHealth, refreshTab, showTicker } from './panels';
import { TF_SECONDS, TIMEFRAMES, isCrypto, isFuture, type Bar, type Timeframe } from './types';

// ---------------------------------------------------------------- state
const LS = (k: string) => `lwtv.${k}`;
const state = {
  symbol: localStorage.getItem(LS('symbol')) ?? 'NQ1!',
  tf: (localStorage.getItem(LS('tf')) as Timeframe) ?? '15m',
  tz: localStorage.getItem(LS('tz')) ?? 'Europe/Amsterdam',
  bars: [] as Bar[],
  source: '',
  delayed: false,
  exchange: '',
  wsState: '' as '' | 'verbinden' | 'live' | 'fout' | 'gesloten',
  loadId: 0,
};
if (!TIMEFRAMES.includes(state.tf)) state.tf = '15m';

type IndKey = 'vol' | 'sma20' | 'sma50' | 'ema200' | 'bb' | 'rsi' | 'macd' | 'kz';
const IND_LABELS: Record<IndKey, string> = {
  vol: 'Volume', sma20: 'SMA 20', sma50: 'SMA 50', ema200: 'EMA 200', bb: 'BB 20', rsi: 'RSI', macd: 'MACD', kz: 'Killzones',
};
const indOn: Record<IndKey, boolean> = {
  vol: true, sma20: false, sma50: false, ema200: false, bb: false, rsi: false, macd: false, kz: true,
  ...JSON.parse(localStorage.getItem(LS('ind')) ?? '{}'),
};

// ---------------------------------------------------------------- chart
const C = {
  bg: '#131722', grid: '#1e222d', text: '#b2b5be', border: '#2a2e39', up: '#089981', down: '#f23645',
};

const chartEl = document.getElementById('chart')!;
const chart: IChartApi = createChart(chartEl, {
  autoSize: true,
  layout: {
    background: { type: ColorType.Solid, color: C.bg },
    textColor: C.text,
    fontFamily: '-apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif',
    panes: { separatorColor: C.border, separatorHoverColor: '#2962ff55', enableResize: true },
  },
  grid: { vertLines: { color: C.grid }, horzLines: { color: C.grid } },
  crosshair: { mode: CrosshairMode.Normal },
  rightPriceScale: { borderColor: C.border },
  timeScale: { borderColor: C.border, rightOffset: 8, timeVisible: true, secondsVisible: false },
  localization: { locale: 'nl-NL', timeFormatter: (t: Time) => fmtTime(t as UTCTimestamp, 'full') },
});

const candles: ISeriesApi<'Candlestick'> = chart.addSeries(CandlestickSeries, {
  upColor: C.up, downColor: C.down, borderVisible: false, wickUpColor: C.up, wickDownColor: C.down,
});
const volume = chart.addSeries(HistogramSeries, {
  priceFormat: { type: 'volume' }, priceScaleId: 'vol', lastValueVisible: false, priceLineVisible: false,
});
chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });

const line = (color: string, pane = 0, width: 1 | 2 = 1) =>
  chart.addSeries(LineSeries, { color, lineWidth: width, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false }, pane);

const overlays = {
  sma20: line('#2962ff'),
  sma50: line('#ff9800'),
  ema200: line('#e040fb'),
  bbMid: line('#787b86'),
  bbUp: line('#2196f3'),
  bbLow: line('#2196f3'),
};

// indicator panes (pane index 1, 2 ...) are created on demand and removed when switched off
let rsiSeries: ISeriesApi<'Line'> | null = null;
let macdSeries: { line: ISeriesApi<'Line'>; signal: ISeriesApi<'Line'>; hist: ISeriesApi<'Histogram'> } | null = null;

function syncPanes() {
  // remove all indicator panes, then add the active ones in a fixed order
  if (rsiSeries) { chart.removeSeries(rsiSeries); rsiSeries = null; }
  if (macdSeries) { chart.removeSeries(macdSeries.line); chart.removeSeries(macdSeries.signal); chart.removeSeries(macdSeries.hist); macdSeries = null; }
  while (chart.panes().length > 1) chart.removePane(chart.panes().length - 1);
  let pane = 1;
  if (indOn.rsi) {
    rsiSeries = chart.addSeries(LineSeries, { color: '#7e57c2', lineWidth: 1, priceLineVisible: false }, pane);
    rsiSeries.createPriceLine({ price: 70, color: '#787b86', lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: false, title: '' });
    rsiSeries.createPriceLine({ price: 30, color: '#787b86', lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: false, title: '' });
    pane++;
  }
  if (indOn.macd) {
    macdSeries = {
      hist: chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false }, pane),
      line: chart.addSeries(LineSeries, { color: '#2962ff', lineWidth: 1, priceLineVisible: false }, pane),
      signal: chart.addSeries(LineSeries, { color: '#ff6d00', lineWidth: 1, priceLineVisible: false }, pane),
    };
    pane++;
  }
  const panes = chart.panes();
  panes[0].setStretchFactor(3);
  for (let i = 1; i < panes.length; i++) panes[i].setStretchFactor(1);
}

function computeIndicators() {
  const b = state.bars;
  volume.setData(indOn.vol ? b.map(x => ({ time: x.time, value: x.volume ?? 0, color: x.close >= x.open ? C.up + '80' : C.down + '80' })) : []);
  overlays.sma20.setData(indOn.sma20 ? sma(b, 20) : []);
  overlays.sma50.setData(indOn.sma50 ? sma(b, 50) : []);
  overlays.ema200.setData(indOn.ema200 ? ema(b, 200) : []);
  const bb = indOn.bb ? bollinger(b) : { mid: [], up: [], low: [] };
  overlays.bbMid.setData(bb.mid);
  overlays.bbUp.setData(bb.up);
  overlays.bbLow.setData(bb.low);
  rsiSeries?.setData(rsi(b));
  if (macdSeries) {
    const m = macd(b);
    macdSeries.line.setData(m.macd);
    macdSeries.signal.setData(m.signal);
    macdSeries.hist.setData(m.hist.map(p => ({ ...p, color: p.value >= 0 ? C.up + 'aa' : C.down + 'aa' })));
  }
}

// ---------------------------------------------------------------- session levels (killzones)
let sessions: SessionLevelsHandle | null = null;
function syncSessions() {
  const sec = TF_SECONDS[state.tf];
  if (!state.bars.length) { sessions?.update([], sec); return; }
  if (!sessions) {
    sessions = attachSessionLevels(chart, candles, state.bars, sec, { onAlert: e => toast(e.message) });
  } else {
    sessions.update(state.bars, sec);
  }
  sessions.setVisible(indOn.kz);
}

// ---------------------------------------------------------------- time formatting
const fmtCache = new Map<string, Intl.DateTimeFormat>();
function dtf(opts: Intl.DateTimeFormatOptions) {
  const k = state.tz + JSON.stringify(opts);
  let f = fmtCache.get(k);
  if (!f) { f = new Intl.DateTimeFormat('nl-NL', { ...opts, timeZone: dailyOrMore() ? 'UTC' : state.tz }); fmtCache.set(k, f); }
  return f;
}
const dailyOrMore = () => TF_SECONDS[state.tf] >= 86400;

function fmtTime(t: UTCTimestamp, kind: 'full' | TickMarkType): string {
  const d = new Date(t * 1000);
  if (kind === 'full') {
    return dailyOrMore()
      ? dtf({ weekday: 'short', day: '2-digit', month: 'short', year: '2-digit' }).format(d)
      : dtf({ weekday: 'short', day: '2-digit', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit', second: state.tf === '30s' ? '2-digit' : undefined }).format(d);
  }
  switch (kind) {
    case TickMarkType.Year: return dtf({ year: 'numeric' }).format(d);
    case TickMarkType.Month: return dtf({ month: 'short' }).format(d);
    case TickMarkType.DayOfMonth: return dtf({ day: 'numeric' }).format(d);
    case TickMarkType.Time: return dtf({ hour: '2-digit', minute: '2-digit' }).format(d);
    case TickMarkType.TimeWithSeconds: return dtf({ hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(d);
  }
  return '';
}
chart.applyOptions({ timeScale: { tickMarkFormatter: (t: Time, type: TickMarkType) => fmtTime(t as UTCTimestamp, type) } });

// ---------------------------------------------------------------- legend
const legend = document.getElementById('legend')!;
function priceDigits(p: number) { return p >= 1000 ? 2 : p >= 10 ? 2 : p >= 1 ? 4 : p >= 0.01 ? 6 : 8; }
function drawLegend(bar?: Bar) {
  const b = bar ?? state.bars[state.bars.length - 1];
  const head = `<span class="lg-sym">${esc(state.symbol)}</span> <span class="lg-tf">${esc(state.tf)}</span> <span class="muted">${esc(state.exchange || (isCrypto(state.symbol) ? '' : 'yfinance'))}</span>`;
  if (!b) { legend.innerHTML = head; return; }
  const dg = priceDigits(b.close);
  const f = (v: number) => v.toFixed(dg);
  const ch = b.close - b.open;
  const cls = ch >= 0 ? 'up' : 'down';
  legend.innerHTML = `${head}
    <span>O<b class="${cls}">${f(b.open)}</b></span><span>H<b class="${cls}">${f(b.high)}</b></span>
    <span>L<b class="${cls}">${f(b.low)}</b></span><span>C<b class="${cls}">${f(b.close)}</b></span>
    <b class="${cls}">${ch >= 0 ? '+' : ''}${f(ch)} (${((ch / b.open) * 100).toFixed(2)}%)</b>`;
}
chart.subscribeCrosshairMove((p: MouseEventParams) => {
  const d = p.seriesData.get(candles) as Bar | undefined;
  if (d && 'open' in d) {
    const full = state.bars.find(x => x.time === d.time);
    drawLegend(full ?? d);
  } else drawLegend();
});

// ---------------------------------------------------------------- status / overlays
const statusEl = document.getElementById('status')!;
function drawStatus() {
  const parts = [
    `<span>Bron: ${esc(state.source || 'no data')}</span>`,
    state.delayed ? '<span class="warn">vertraagd</span>' : '',
    isCrypto(state.symbol) || isFuture(state.symbol) ? `<span>Live: <b class="ws-${esc(state.wsState)}">${esc(state.wsState || 'uit')}</b></span>` : '',
    `<span>${state.bars.length} bars</span>`,
    `<span class="muted">Tijdas: ${esc(dailyOrMore() ? 'UTC (dagbars)' : state.tz)}</span>`,
  ];
  statusEl.innerHTML = parts.filter(Boolean).join('<span class="dot">·</span>');
}
const nodataEl = document.getElementById('nodata')!;
function showNoData(detail: string | null) {
  nodataEl.hidden = detail === null;
  if (detail !== null) nodataEl.innerHTML = `<div class="nd-title">no data</div><div class="muted">${esc(detail)}</div>`;
}

function toast(msg: string) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  document.body.append(t);
  setTimeout(() => t.classList.add('show'), 10);
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, 6000);
}

// ---------------------------------------------------------------- data loading
let ws: WebSocket | null = null;
let pollTimer: number | null = null;
let throttle: number | null = null;

function stopLive() {
  if (ws) { ws.onclose = null; ws.close(); ws = null; }
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  state.wsState = '';
}

function applyPriceFormat() {
  const last = state.bars[state.bars.length - 1];
  if (!last) return;
  if (isFuture(state.symbol)) {
    // NQ, ES, MNQ, MES tick size is 0.25
    candles.applyOptions({ priceFormat: { type: 'price', precision: 2, minMove: 0.25 } });
    return;
  }
  const dg = priceDigits(last.close);
  candles.applyOptions({ priceFormat: { type: 'price', precision: dg, minMove: 1 / 10 ** dg } });
}

async function load() {
  const id = ++state.loadId;
  stopLive();
  localStorage.setItem(LS('symbol'), state.symbol);
  localStorage.setItem(LS('tf'), state.tf);
  symbolInput.value = state.symbol;
  drawTfButtons();
  drawWatchlist();
  fmtCache.clear();
  state.source = 'laden...';
  state.exchange = '';
  drawStatus();
  refreshTab();

  const r = await fetchBars(state.symbol, state.tf);
  if (id !== state.loadId) return;
  if (!r.ok) {
    state.bars = [];
    state.source = '';
    candles.setData([]);
    computeIndicators();
    syncSessions();
    showNoData(r.detail);
    drawLegend();
    drawStatus();
    return;
  }
  showNoData(null);
  state.bars = r.data.bars;
  state.source = r.data.source;
  state.delayed = r.data.delayed;
  state.exchange = r.data.exchange ?? '';
  applyPriceFormat();
  candles.setData(state.bars);
  computeIndicators();
  syncSessions();
  chart.timeScale().fitContent();
  const n = state.bars.length;
  if (n > 300) chart.timeScale().setVisibleLogicalRange({ from: n - 300, to: n + 8 });
  drawLegend();
  drawStatus();
  startLive(id);
}

function scheduleRecompute() {
  if (throttle) return;
  throttle = window.setTimeout(() => {
    throttle = null;
    computeIndicators();
    syncSessions();
  }, 1000);
}

function mergeBar(b: Bar, merge = false) {
  const last = state.bars[state.bars.length - 1];
  if (last && b.time < last.time) return;
  if (merge && last && b.time === last.time) {
    // 1W/1M futures: the live bar only covers today, so extend the bar we already have
    b = { ...last, high: Math.max(last.high, b.high), low: Math.min(last.low, b.low), close: b.close };
  }
  if (last && b.time === last.time) state.bars[state.bars.length - 1] = b;
  else state.bars.push(b);
  candles.update(b);
  if (indOn.vol) volume.update({ time: b.time, value: b.volume ?? 0, color: b.close >= b.open ? C.up + '80' : C.down + '80' });
  drawLegend();
  scheduleRecompute();
}

function startPolling(id: number) {
  if (TF_SECONDS[state.tf] >= 86400) return;
  // yfinance is delayed and has no stream: refresh once a minute
  pollTimer = window.setInterval(async () => {
    const r = await fetchBars(state.symbol, state.tf);
    if (id !== state.loadId || !r.ok) return;
    const last = state.bars[state.bars.length - 1];
    for (const b of r.data.bars) if (!last || b.time >= last.time) mergeBar(b);
  }, 60_000);
}

function startLive(id: number) {
  if (isFuture(state.symbol) && state.delayed) { startPolling(id); return; }
  if (isCrypto(state.symbol) || isFuture(state.symbol)) {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    state.wsState = 'verbinden';
    drawStatus();
    const sock = new WebSocket(`${proto}://${location.host}/ws/live?symbol=${encodeURIComponent(state.symbol)}&tf=${encodeURIComponent(state.tf)}`);
    ws = sock;
    sock.onmessage = ev => {
      if (id !== state.loadId) return;
      const m = JSON.parse(ev.data);
      if (m.type === 'bar') { if (state.wsState !== 'live') { state.wsState = 'live'; drawStatus(); } mergeBar(m.bar, !!m.merge); }
      else if (m.type === 'ticker') showTicker(m, state.exchange);
      else if (m.type === 'info') { state.exchange = m.exchange; drawStatus(); }
      else if (m.type === 'error') { console.error('[lwtv] live', m.message); state.wsState = 'fout'; drawStatus(); }
    };
    sock.onclose = () => {
      if (id !== state.loadId) return;
      state.wsState = 'gesloten';
      drawStatus();
      setTimeout(() => { if (id === state.loadId) startLive(id); }, 5000);
    };
  } else {
    startPolling(id);
  }
}

// ---------------------------------------------------------------- toolbar
const symbolInput = document.getElementById('symbol') as HTMLInputElement;
symbolInput.addEventListener('keydown', e => {
  if (e.key === 'Enter') {
    const v = symbolInput.value.trim().toUpperCase();
    if (v) { state.symbol = v; load(); }
    symbolInput.blur();
  } else if (e.key === 'Escape') { symbolInput.value = state.symbol; symbolInput.blur(); }
});
symbolInput.addEventListener('focus', () => symbolInput.select());

const tfBox = document.getElementById('timeframes')!;
function drawTfButtons() {
  tfBox.innerHTML = '';
  for (const tf of TIMEFRAMES) {
    const b = document.createElement('button');
    b.textContent = tf;
    if (tf === state.tf) b.classList.add('active');
    if (tf === '30s' && !isCrypto(state.symbol)) b.title = isFuture(state.symbol) ? '30s werkt als TWS of IB Gateway draait' : '30s bestaat niet voor aandelen (yfinance heeft geen data onder 1 minuut)';
    b.onclick = () => { state.tf = tf; load(); };
    tfBox.append(b);
  }
}

const indBox = document.getElementById('indicators')!;
function drawIndButtons() {
  indBox.innerHTML = '';
  for (const k of Object.keys(IND_LABELS) as IndKey[]) {
    const b = document.createElement('button');
    b.textContent = IND_LABELS[k];
    if (indOn[k]) b.classList.add('active');
    b.onclick = () => {
      indOn[k] = !indOn[k];
      localStorage.setItem(LS('ind'), JSON.stringify(indOn));
      if (k === 'rsi' || k === 'macd') syncPanes();
      computeIndicators();
      sessions?.setVisible(indOn.kz);
      drawIndButtons();
    };
    indBox.append(b);
    if (k === 'kz') {
      const s = document.createElement('button');
      s.textContent = '⚙';
      s.title = 'Killzones instellingen';
      s.onclick = openKzSettings;
      indBox.append(s);
    }
  }
}

function openKzSettings() {
  if (!sessions) { toast('Laad eerst data, dan kun je de killzones instellen.'); return; }
  const handle = sessions;
  const back = document.createElement('div');
  back.className = 'modal-back';
  const box = document.createElement('div');
  box.className = 'modal';
  const head = document.createElement('div');
  head.className = 'modal-head';
  head.innerHTML = '<span>Killzones &amp; Pivots</span>';
  const close = document.createElement('button');
  close.textContent = '×';
  head.append(close);
  const content = document.createElement('div');
  content.className = 'modal-body';
  box.append(head, content);
  back.append(box);
  document.body.append(back);
  const cleanup = renderKillzoneSettings(content, handle.getConfig(), c => handle.setConfig(c));
  const shut = () => { cleanup?.(); back.remove(); };
  close.onclick = shut;
  back.onclick = e => { if (e.target === back) shut(); };
}

// horizontal line tool
const priceLines: IPriceLine[] = [];
let hlineArmed = false;
const hlineBtn = document.getElementById('tool-hline')!;
function armHline(on: boolean) { hlineArmed = on; hlineBtn.classList.toggle('active', on); chartEl.style.cursor = on ? 'crosshair' : ''; }
hlineBtn.onclick = () => armHline(!hlineArmed);
chart.subscribeClick(p => {
  if (!hlineArmed || !p.point) return;
  const price = candles.coordinateToPrice(p.point.y);
  if (price === null) return;
  priceLines.push(candles.createPriceLine({ price, color: '#2962ff', lineWidth: 1, lineStyle: LineStyle.Solid, axisLabelVisible: true, title: '' }));
  armHline(false);
});
document.getElementById('tool-clear')!.onclick = () => { while (priceLines.length) candles.removePriceLine(priceLines.pop()!); };
document.getElementById('tool-fit')!.onclick = () => chart.timeScale().fitContent();

// timezone
const tzSel = document.getElementById('tz') as HTMLSelectElement;
for (const z of ['Europe/Amsterdam', 'America/New_York', 'Europe/London', 'Asia/Tokyo', 'UTC']) {
  const o = document.createElement('option');
  o.value = z; o.textContent = z;
  tzSel.append(o);
}
tzSel.value = state.tz;
tzSel.onchange = () => {
  state.tz = tzSel.value;
  localStorage.setItem(LS('tz'), state.tz);
  fmtCache.clear();
  chart.applyOptions({ timeScale: { tickMarkFormatter: (t: Time, type: TickMarkType) => fmtTime(t as UTCTimestamp, type) } });
  drawStatus();
};

// keyboard: start typing a symbol anywhere, Alt+H for a line, Escape cancels
window.addEventListener('keydown', e => {
  const tgt = e.target as HTMLElement;
  if (tgt.tagName === 'INPUT' || tgt.tagName === 'SELECT' || tgt.tagName === 'TEXTAREA') return;
  if (e.altKey && e.key.toLowerCase() === 'h') { armHline(!hlineArmed); e.preventDefault(); return; }
  if (e.key === 'Escape') { armHline(false); return; }
  if (!e.ctrlKey && !e.metaKey && !e.altKey && /^[a-zA-Z^]$/.test(e.key)) {
    symbolInput.focus();
    symbolInput.value = e.key.toUpperCase();
    e.preventDefault();
  }
});

// ---------------------------------------------------------------- boot
const drawWatchlist = initWatchlist(s => { state.symbol = s; load(); }, () => state.symbol);
drawIndButtons();
syncPanes();
loadHealth().then(() => initTabs(() => state.symbol));
load();
