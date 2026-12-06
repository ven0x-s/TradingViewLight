// Side panels: info, macro (FRED), filings (SEC), central banks.
import { getJson } from './api';
import { isCrypto } from './types';

export const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export const fmt = (v: unknown, digits = 2) =>
  typeof v === 'number' && Number.isFinite(v) ? v.toLocaleString('nl-NL', { maximumFractionDigits: digits, minimumFractionDigits: Math.min(digits, 2) }) : 'no data';

interface Health { keys: Record<string, boolean>; crypto_exchange: string | null }
let health: Health | null = null;
export async function loadHealth() {
  const r = await getJson<Health>('/api/health');
  health = r.ok ? r.data : null;
  return health;
}

type Tab = 'info' | 'macro' | 'filings' | 'cb';
let current: Tab = 'info';
let getSymbol: () => string = () => '';
let tickerBox: HTMLElement | null = null;
let ready = false;

const body = () => document.getElementById('tab-body')!;

export function initTabs(symbolGetter: () => string) {
  getSymbol = symbolGetter;
  ready = true;
  document.querySelectorAll<HTMLButtonElement>('#tabs button[data-tab]').forEach(b => {
    b.onclick = () => {
      document.querySelectorAll('#tabs button[data-tab]').forEach(x => x.classList.remove('active'));
      b.classList.add('active');
      current = b.dataset.tab as Tab;
      render();
    };
  });
  render();
}

export function refreshTab() {
  if (!ready) return;
  if (current === 'info' || current === 'filings') render();
}

function render() {
  const el = body();
  if (current === 'info') return renderInfo(el);
  if (current === 'macro') return renderMacro(el);
  if (current === 'filings') return renderFilings(el);
  return renderCB(el);
}

function kv(rows: [string, string][]) {
  return `<table class="kv">${rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</table>`;
}

async function renderInfo(el: HTMLElement) {
  const sym = getSymbol();
  el.innerHTML = `<h3>${esc(sym)}</h3><div id="ticker-box" class="muted">laden...</div>`;
  tickerBox = el.querySelector('#ticker-box');
  if (isCrypto(sym)) {
    tickerBox!.textContent = 'wacht op live ticker...';
    return;
  }
  const r = await getJson<Record<string, unknown>>(`/api/quote?symbol=${encodeURIComponent(sym)}`);
  if (sym !== getSymbol() || current !== 'info') return;
  if (!r.ok) { tickerBox!.innerHTML = `<span class="nodata">no data</span> <span class="muted">${esc(r.detail)}</span>`; return; }
  const q = r.data;
  tickerBox!.innerHTML = kv([
    ['Naam', String(q.name ?? '')],
    ['Laatste', fmt(q.last_price)],
    ['Vorige slot', fmt(q.prev_close)],
    ['Open', fmt(q.open)],
    ['Hoog', fmt(q.high)],
    ['Laag', fmt(q.low)],
    ['Volume', fmt(q.volume, 0)],
    ['Valuta', String(q.currency ?? '')],
    ['Beurs', String(q.exchange ?? '')],
  ]) + '<p class="muted">yfinance, vertraagd</p>';
}

export function showTicker(t: Record<string, number | null>, exchange: string) {
  if (current !== 'info' || !tickerBox) return;
  tickerBox.innerHTML = kv([
    ['Laatste', fmt(t.last, 8)],
    ['Bid', fmt(t.bid, 8)],
    ['Ask', fmt(t.ask, 8)],
    ['24u %', fmt(t.change_pct)],
    ['24u hoog', fmt(t.high, 8)],
    ['24u laag', fmt(t.low, 8)],
    ['24u volume', fmt(t.volume, 2)],
  ]) + `<p class="muted">live via ${esc(exchange)} websocket</p>`;
}

const FRED_PRESETS: [string, string][] = [
  ['DGS10', '10 jaar US Treasury yield'],
  ['DGS2', '2 jaar US Treasury yield'],
  ['T10Y2Y', '10j min 2j spread'],
  ['FEDFUNDS', 'Fed funds rate'],
  ['CPIAUCSL', 'US CPI index'],
  ['UNRATE', 'US werkloosheid'],
  ['M2SL', 'M2 geldhoeveelheid'],
];

async function renderMacro(el: HTMLElement) {
  if (health && !health.keys.FRED_API_KEY) {
    el.innerHTML = `<p class="hint">Zet FRED_API_KEY in .env (gratis op fred.stlouisfed.org) en herstart make dev.</p>`;
    return;
  }
  el.innerHTML = `<select id="fred-sel">${FRED_PRESETS.map(([s, n]) => `<option value="${s}">${esc(s)} · ${esc(n)}</option>`).join('')}</select><div id="fred-out" class="muted">laden...</div>`;
  const sel = el.querySelector<HTMLSelectElement>('#fred-sel')!;
  const load = async () => {
    const out = el.querySelector('#fred-out')!;
    out.textContent = 'laden...';
    const start = new Date(Date.now() - 5 * 365 * 864e5).toISOString().slice(0, 10);
    const r = await getJson<{ points: { time: number; value: number }[] }>(`/api/macro/fred?series=${sel.value}&start=${start}`);
    if (!r.ok) { out.innerHTML = `<span class="nodata">no data</span> <span class="muted">${esc(r.detail)}</span>`; return; }
    const pts = r.data.points.slice(-12).reverse();
    out.innerHTML = kv(pts.map(p => [new Date(p.time * 1000).toISOString().slice(0, 10), fmt(p.value, 3)])) + '<p class="muted">bron: FRED via OpenBB</p>';
  };
  sel.onchange = load;
  load();
}

async function renderFilings(el: HTMLElement) {
  const sym = getSymbol();
  if (isCrypto(sym)) { el.innerHTML = '<p class="muted">Geen SEC filings voor crypto.</p>'; return; }
  el.innerHTML = `<h3>${esc(sym)} SEC filings</h3><div class="muted">laden...</div>`;
  const r = await getJson<{ filings: { date: string; type: string; title: string; url: string }[] }>(`/api/filings?symbol=${encodeURIComponent(sym)}`);
  if (sym !== getSymbol() || current !== 'filings') return;
  if (!r.ok) { el.innerHTML = `<h3>${esc(sym)}</h3><span class="nodata">no data</span> <span class="muted">${esc(r.detail)}</span>`; return; }
  el.innerHTML = `<h3>${esc(sym)} SEC filings</h3><ul class="filings">${r.data.filings
    .map(f => {
      const safe = /^https:\/\//.test(f.url) ? f.url : '';
      return `<li><span class="ftype">${esc(f.type)}</span> <span class="muted">${esc(f.date)}</span><br>${safe ? `<a href="${esc(safe)}" target="_blank" rel="noopener">${esc(f.title || 'document')}</a>` : esc(f.title)}</li>`;
    })
    .join('')}</ul>`;
}

async function renderCB(el: HTMLElement) {
  el.innerHTML = '<div class="muted">laden... (eerste keer kan even duren)</div>';
  type Block = { label: string; date: string | null; values: Record<string, number> } | null;
  const r = await getJson<Record<'fed' | 'ecb' | 'imf', Block>>('/api/centralbanks');
  if (current !== 'cb') return;
  if (!r.ok) { el.innerHTML = `<span class="nodata">no data</span> <span class="muted">${esc(r.detail)}</span>`; return; }
  const names: Record<string, string> = {
    month_3: '3 maanden', year_2: '2 jaar', year_10: '10 jaar', year_30: '30 jaar',
    deposit_facility: 'Depositorente', main_refinancing: 'Herfinancieringsrente', marginal_lending: 'Marginale beleningsrente',
    united_states: 'VS', euro_area: 'Eurozone', netherlands: 'Nederland',
  };
  el.innerHTML = (['fed', 'ecb', 'imf'] as const)
    .map(k => {
      const b = r.data[k];
      const title = { fed: 'Federal Reserve', ecb: 'ECB', imf: 'IMF' }[k];
      if (!b) return `<h3>${title}</h3><span class="nodata">no data</span>`;
      return `<h3>${title}</h3><p class="muted">${esc(b.label)}, ${esc(b.date ?? '')}</p>` +
        kv(Object.entries(b.values).map(([n, v]) => [names[n] ?? n, `${fmt(v, 3)} %`]));
    })
    .join('');
}

// Watchlist ---------------------------------------------------------------

const WL_KEY = 'lwtv.watchlist';
const DEFAULT_WL = ['NQ1!', 'ES1!', 'MNQ1!', 'MES1!', 'BTC/USDT', 'ETH/USDT', 'SOL/USDT', 'AAPL', 'NVDA', 'TSLA', 'SPY', 'QQQ', '^GSPC', '^NDX', 'EURUSD=X', 'GC=F'];

export function initWatchlist(onPick: (s: string) => void, current: () => string) {
  const ul = document.getElementById('wl-items')!;
  const load = (): string[] => {
    try { return JSON.parse(localStorage.getItem(WL_KEY) ?? 'null') ?? DEFAULT_WL; } catch { return DEFAULT_WL; }
  };
  const save = (l: string[]) => localStorage.setItem(WL_KEY, JSON.stringify(l));
  // one time: put the CME futures on top of an existing watchlist
  if (!localStorage.getItem('lwtv.wl.futures')) {
    const fut = ['NQ1!', 'ES1!', 'MNQ1!', 'MES1!'];
    save([...fut, ...load().filter(s => !fut.includes(s))]);
    localStorage.setItem('lwtv.wl.futures', '1');
  }
  const draw = () => {
    const list = load();
    ul.innerHTML = '';
    for (const s of list) {
      const li = document.createElement('li');
      if (s === current()) li.classList.add('active');
      const name = document.createElement('span');
      name.textContent = s;
      const x = document.createElement('button');
      x.textContent = '×';
      x.title = 'Verwijderen';
      x.onclick = e => { e.stopPropagation(); save(load().filter(v => v !== s)); draw(); };
      li.append(name, x);
      li.onclick = () => onPick(s);
      ul.append(li);
    }
  };
  document.getElementById('wl-add')!.onclick = () => {
    const l = load();
    if (!l.includes(current())) { l.push(current()); save(l); }
    draw();
  };
  draw();
  return draw;
}
