import './style.css';
import { getJson } from './api';
import { ChartView, IND_LABELS, type IndKey } from './chartView';
import { renderKillzoneSettings } from './indicators/sessions';
import { renderSmtSettings } from './indicators/smt';
import { esc, initTabs, initWatchlist, loadHealth, refreshTab, showTicker } from './panels';
import { isLight, loadTheme, renderThemeEditor, saveTheme, type Theme } from './theme';
import { TIMEFRAMES, isCrypto, isFuture, tfSeconds } from './types';

// ---------------------------------------------------------------- global state
const LS = (k: string) => `lwtv.${k}`;
let tz = localStorage.getItem(LS('tz')) ?? 'Europe/Amsterdam';
let theme: Theme = loadTheme();
let layout = Number(localStorage.getItem(LS('layout')) ?? '1') === 2 ? 2 : 1;
const views: ChartView[] = [];

// ---------------------------------------------------------------- timeframes the user wants in the toolbar
function loadTfs(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(LS('tfs')) ?? 'null');
    if (Array.isArray(v)) {
      const ok = v.filter((t): t is string => typeof t === 'string' && tfSeconds(t) !== null);
      if (ok.length) return sortTfs(ok);
    }
  } catch { /* fall back to defaults */ }
  return [...TIMEFRAMES];
}
function sortTfs(list: string[]): string[] {
  return [...new Set(list)].sort((a, b) => (tfSeconds(a) ?? 0) - (tfSeconds(b) ?? 0));
}
let tfs = loadTfs();
function saveTfs(list: string[]) {
  tfs = sortTfs(list);
  localStorage.setItem(LS('tfs'), JSON.stringify(tfs));
}
let active: ChartView;

const chartsEl = document.getElementById('charts')!;
const drawbarHost = document.getElementById('drawbar')!;

function toast(msg: string) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  document.body.append(t);
  setTimeout(() => t.classList.add('show'), 10);
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, 6000);
}

function applyThemeCss() {
  const light = isLight(theme);
  document.body.classList.toggle('light', light);
  document.documentElement.style.setProperty('--bg', theme.bg);
  // legend colours: keep them readable even when a candle colour equals the background
  document.documentElement.style.setProperty('--up', theme.up === theme.bg ? '#089981' : theme.up);
  document.documentElement.style.setProperty('--down', theme.down === '#000000' && !light ? '#f23645' : theme.down === '#000000' ? '#c62828' : theme.down);
}

// ---------------------------------------------------------------- views
const hooks = {
  toast,
  activate: (v: ChartView) => setActive(v),
  changed: (v: ChartView) => { if (v === active) { drawToolbar(); drawStatus(); } },
  ticker: (v: ChartView, t: Record<string, number | null>) => { if (v === active) showTicker(t, v.exchange); },
  tz: () => tz,
  theme: () => theme,
};

function setActive(v: ChartView) {
  if (active === v) return;
  active = v;
  for (const x of views) x.setActive(x === v);
  drawToolbar();
  drawStatus();
  drawWatchlist();
  refreshTab();
}

function buildLayout() {
  while (views.length > layout) views.pop()!.destroy();
  while (views.length < layout) {
    const v = new ChartView(views.length, chartsEl, drawbarHost, hooks);
    views.push(v);
    void v.load();
  }
  chartsEl.classList.toggle('split', layout === 2);
  setupSplit();
  const keep = active && views.includes(active) ? active : views[0];
  active = undefined as unknown as ChartView;
  setActive(keep);
  localStorage.setItem(LS('layout'), String(layout));
}

// ---------------------------------------------------------------- draggable divider between two charts
let splitHandle: HTMLDivElement | undefined;
let splitPct = 50;
function applySplit(pct: number) {
  if (views.length < 2) return;
  splitPct = pct;
  views[0].root.style.flex = `0 0 ${pct}%`;
  views[1].root.style.flex = '1 1 0';
}
function setupSplit() {
  splitHandle?.remove();
  splitHandle = undefined;
  if (views.length < 2) { views[0]?.root.style.removeProperty('flex'); return; }
  const h = document.createElement('div');
  h.className = 'split-handle';
  h.title = 'Sleep om de charts groter of kleiner te maken (dubbelklik: 50/50)';
  views[0].root.after(h);
  splitHandle = h;
  const saved = Number(localStorage.getItem(LS('split')) ?? '50');
  applySplit(Number.isFinite(saved) ? Math.min(85, Math.max(15, saved)) : 50);
  h.addEventListener('pointerdown', e => {
    e.preventDefault();
    h.setPointerCapture(e.pointerId);
    h.classList.add('dragging');
    document.body.classList.add('resizing');
    const rect = chartsEl.getBoundingClientRect();
    let pct = splitPct;
    const move = (ev: PointerEvent) => {
      pct = Math.min(85, Math.max(15, ((ev.clientX - rect.left) / rect.width) * 100));
      applySplit(pct);
    };
    const up = () => {
      h.removeEventListener('pointermove', move);
      h.removeEventListener('pointerup', up);
      h.removeEventListener('pointercancel', up);
      h.classList.remove('dragging');
      document.body.classList.remove('resizing');
      localStorage.setItem(LS('split'), pct.toFixed(1));
    };
    h.addEventListener('pointermove', move);
    h.addEventListener('pointerup', up);
    h.addEventListener('pointercancel', up);
  });
  h.addEventListener('dblclick', () => { applySplit(50); localStorage.setItem(LS('split'), '50'); });
}

// ---------------------------------------------------------------- toolbar (acts on the active chart)
const symbolInput = document.getElementById('symbol') as HTMLInputElement;
symbolInput.addEventListener('keydown', e => {
  if (e.key === 'Enter') {
    const v = symbolInput.value.trim().toUpperCase();
    if (v) { active.setSymbol(v); drawWatchlist(); }
    symbolInput.blur();
  } else if (e.key === 'Escape') { symbolInput.value = active.symbol; symbolInput.blur(); }
});
symbolInput.addEventListener('focus', () => symbolInput.select());

const tfBox = document.getElementById('timeframes')!;
const indBox = document.getElementById('indicators')!;

function drawToolbar() {
  if (!active) return;
  if (document.activeElement !== symbolInput) symbolInput.value = active.symbol;
  tfBox.innerHTML = '';
  const shown = tfs.includes(active.tf) ? tfs : sortTfs([...tfs, active.tf]);
  for (const tf of shown) {
    const b = document.createElement('button');
    b.textContent = tf;
    if (tf === active.tf) b.classList.add('active');
    if ((tfSeconds(tf) ?? 60) < 60 && !isCrypto(active.symbol)) b.title = isFuture(active.symbol) ? `${tf} werkt als TWS of IB Gateway draait` : `${tf} bestaat niet voor aandelen (yfinance heeft geen data onder 1 minuut)`;
    b.onclick = () => active.setTf(tf);
    tfBox.append(b);
  }
  const cfg = document.createElement('button');
  cfg.textContent = '+';
  cfg.title = 'Timeframes toevoegen of verwijderen';
  cfg.onclick = openTfSettings;
  tfBox.append(cfg);
  indBox.innerHTML = '';
  for (const k of Object.keys(IND_LABELS) as IndKey[]) {
    const b = document.createElement('button');
    b.textContent = IND_LABELS[k];
    if (active.ind[k]) b.classList.add('active');
    b.onclick = () => { active.toggleInd(k); drawToolbar(); };
    indBox.append(b);
    if (k === 'kz') {
      const s = document.createElement('button');
      s.textContent = '⚙';
      s.title = 'Killzones instellingen';
      s.onclick = openKzSettings;
      indBox.append(s);
    }
    if (k === 'smt') {
      const s = document.createElement('button');
      s.textContent = '⚙';
      s.title = 'SMT instellingen';
      s.onclick = openSmtSettings;
      indBox.append(s);
    }
  }
  const lb = document.getElementById('tool-layout')!;
  lb.classList.toggle('active', layout === 2);
  lb.title = layout === 2 ? 'Terug naar één chart' : 'Twee charts naast elkaar';
}

document.getElementById('tool-fit')!.onclick = () => active.fit();
document.getElementById('tool-layout')!.onclick = () => { layout = layout === 2 ? 1 : 2; buildLayout(); };
document.getElementById('tool-colors')!.onclick = openColors;
document.getElementById('tool-settings')!.onclick = openSettings;

// right panel (Info, Macro, Filings, Centrale banken): hidden by default, toggle persists
function setSide(show: boolean) {
  document.body.classList.toggle('side-hidden', !show);
  document.getElementById('tool-side')!.classList.toggle('active', show);
  localStorage.setItem(LS('side'), show ? '1' : '0');
  if (show) refreshTab();
}
setSide(localStorage.getItem(LS('side')) === '1');
document.getElementById('tool-side')!.onclick = () => setSide(document.body.classList.contains('side-hidden'));
document.getElementById('side-close')!.onclick = () => setSide(false);
document.getElementById('tool-copy')!.onclick = copyChart;
document.getElementById('tool-jpg')!.onclick = downloadJpg;

// ---------------------------------------------------------------- export: clipboard and JPG
/** All visible charts side by side in one image. */
function snapshot(): HTMLCanvasElement {
  const shots = views.map(v => v.snapshot());
  const gap = shots.length > 1 ? 4 : 0;
  const out = document.createElement('canvas');
  out.width = shots.reduce((w, c) => w + c.width, 0) + gap * (shots.length - 1);
  out.height = Math.max(...shots.map(c => c.height));
  const ctx = out.getContext('2d')!;
  ctx.fillStyle = theme.border;
  ctx.fillRect(0, 0, out.width, out.height);
  let x = 0;
  for (const c of shots) { ctx.drawImage(c, x, 0); x += c.width + gap; }
  return out;
}

const toBlob = (c: HTMLCanvasElement, type: string, q?: number) =>
  new Promise<Blob>((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('leeg'))), type, q));

async function copyChart() {
  try {
    // browsers only put PNG on the clipboard
    const blob = await toBlob(snapshot(), 'image/png');
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    toast('Chart staat op het klembord.');
  } catch (e) {
    console.error('[lwtv] clipboard', e);
    toast('Kopiëren lukte niet in deze browser. Gebruik Download JPG.');
  }
}

async function downloadJpg() {
  const blob = await toBlob(snapshot(), 'image/jpeg', 0.92);
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
  const name = views.map(v => `${v.symbol.replace(/[^A-Z0-9]/gi, '')}_${v.tf}`).join('_');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `LWTV_${name}_${stamp}.jpg`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ---------------------------------------------------------------- status bar
const statusEl = document.getElementById('status')!;
function drawStatus() {
  const v = active;
  if (!v) return;
  const parts = [
    layout === 2 ? `<span>Chart ${v.index + 1}</span>` : '',
    `<span>Bron: ${esc(v.source || 'no data')}</span>`,
    v.delayed ? '<span class="warn">vertraagd</span>' : '',
    isCrypto(v.symbol) || isFuture(v.symbol) ? `<span>Live: <b class="ws-${esc(v.wsState)}">${esc(v.wsState || 'uit')}</b></span>` : '',
    `<span>${v.bars.length} bars</span>`,
    `<span class="muted">Tijdas: ${esc(v.dailyOrMore ? 'UTC (dagbars)' : tz)}</span>`,
  ];
  statusEl.innerHTML = parts.filter(Boolean).join('<span class="dot">·</span>');
}

// ---------------------------------------------------------------- modals
function modal(title: string, width = 560) {
  const back = document.createElement('div');
  back.className = 'modal-back';
  const box = document.createElement('div');
  box.className = 'modal';
  box.style.width = `min(${width}px, 94vw)`;
  const head = document.createElement('div');
  head.className = 'modal-head';
  const h = document.createElement('span');
  h.textContent = title;
  const close = document.createElement('button');
  close.textContent = '×';
  head.append(h, close);
  const body = document.createElement('div');
  body.className = 'modal-body';
  box.append(head, body);
  back.append(box);
  document.body.append(back);
  let onClose: (() => void) | undefined;
  const shut = () => { onClose?.(); back.remove(); };
  close.onclick = shut;
  back.onclick = e => { if (e.target === back) shut(); };
  return { body, setOnClose: (f: () => void) => { onClose = f; } };
}

function openKzSettings() {
  const kz = active.killzones;
  if (!kz) { toast('Laad eerst data, dan kun je de killzones instellen.'); return; }
  const m = modal('Killzones & Pivots');
  // settings are shared: apply to every chart
  const cleanup = renderKillzoneSettings(m.body, kz.getConfig(), c => views.forEach(v => v.setKillzoneConfig(c)));
  m.setOnClose(() => cleanup?.());
}

function openSmtSettings() {
  const smt = active.smt;
  if (!smt) { toast('Laad eerst data, dan kun je SMT instellen.'); return; }
  const m = modal('SMT divergence');
  // settings are shared: apply to every chart ("auto" picks the partner per chart)
  const cleanup = renderSmtSettings(m.body, smt.getConfig(), c => views.forEach(v => v.setSmtConfig(c)));
  m.setOnClose(() => cleanup?.());
}

function openTfSettings() {
  const m = modal('Timeframes', 420);
  const draw = () => {
    m.body.innerHTML = '';
    const hint = document.createElement('p');
    hint.className = 'muted';
    hint.textContent = 'Voeg je eigen timeframe toe, bijvoorbeeld 15s, 3m, 45m, 90m of 8h. Eenheden: s, m, h, en 1D, 1W, 1M.';
    m.body.append(hint);
    const row = document.createElement('div');
    row.className = 'tf-add';
    const inp = document.createElement('input');
    inp.placeholder = 'bijv. 45m';
    inp.maxLength = 6;
    const add = document.createElement('button');
    add.textContent = 'Toevoegen';
    const doAdd = () => {
      let v = inp.value.trim().replace(/\s+/g, '');
      v = v.replace(/^(\d+)([dwDW])$/, (_, n, u) => n + u.toUpperCase()).replace(/^(\d+)(M|mo)$/i, (x, n, u) => (u === 'm' ? x : n + 'M'));
      if (tfSeconds(v) === null) { toast(`"${inp.value}" is geen geldige timeframe. Gebruik bijv. 15s, 3m, 90m, 8h, 1D, 1W of 1M.`); return; }
      if (tfs.includes(v)) { toast(`${v} staat er al in.`); return; }
      saveTfs([...tfs, v]);
      drawToolbar();
      draw();
    };
    add.onclick = doAdd;
    inp.onkeydown = e => { if (e.key === 'Enter') doAdd(); };
    row.append(inp, add);
    m.body.append(row);
    const list = document.createElement('div');
    list.className = 'tf-list';
    for (const tf of tfs) {
      const chip = document.createElement('span');
      chip.className = 'tf-chip';
      chip.textContent = tf;
      const x = document.createElement('button');
      x.textContent = '×';
      x.title = `${tf} verwijderen`;
      x.onclick = () => {
        if (tfs.length <= 1) { toast('Er moet minstens één timeframe overblijven.'); return; }
        saveTfs(tfs.filter(t => t !== tf));
        drawToolbar();
        draw();
      };
      chip.append(x);
      list.append(chip);
    }
    m.body.append(list);
    const reset = document.createElement('button');
    reset.textContent = 'Standaard terugzetten';
    reset.onclick = () => { saveTfs([...TIMEFRAMES]); drawToolbar(); draw(); };
    m.body.append(reset);
    setTimeout(() => inp.focus(), 0);
  };
  draw();
}

function openColors() {
  const m = modal('Kleuren', 460);
  renderThemeEditor(m.body, theme, t => {
    theme = t;
    saveTheme(t);
    applyThemeCss();
    views.forEach(v => v.applyTheme(t));
  });
}

interface SettingsResp {
  ibkr: { host: string; port: string; client_id: string };
  keys: { FRED_API_KEY: boolean };
  ibkr_status: { connected: boolean; port: number | null; last_error: string };
  nt_status?: { connected: boolean; last_error: string };
  error?: string;
}

async function postJson<T>(url: string, body: unknown): Promise<T | { error: string }> {
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return (await r.json()) as T;
  } catch {
    return { error: 'backend niet bereikbaar' };
  }
}

async function openSettings() {
  const m = modal('Instellingen databronnen', 520);
  m.body.innerHTML = '<div class="muted">laden...</div>';
  const r = await getJson<SettingsResp>('/api/settings');
  if (!r.ok) { m.body.innerHTML = `<span class="nodata">no data</span> <span class="muted">${esc(r.detail)}</span>`; return; }
  const s = r.data;
  const statusLine = (st: SettingsResp['ibkr_status']) =>
    st.connected
      ? `<b class="up">Verbonden</b> op poort ${esc(st.port ?? '')}`
      : `<b class="down">Niet verbonden</b>${st.last_error ? ` <span class="muted">${esc(st.last_error)}</span>` : ''}`;
  const nt = s.nt_status;
  m.body.innerHTML = `
    <h3>NinjaTrader 8 (live NQ, ES, MNQ, MES, geen extra kosten)</h3>
    <p class="muted">Start NinjaTrader, verbind met je data (Tradovate of NinjaTrader) en zet de LWTVBridge add-on erin (zie ninjatrader\\README.md). Hij verbindt vanzelf met deze terminal; NinjaTrader gaat altijd voor IBKR.</p>
    <p>${nt?.connected ? '<b class="up">Verbonden</b>' : `<b class="down">Niet verbonden</b>${nt?.last_error ? ` <span class="muted">${esc(nt.last_error)}</span>` : ''}`}</p>
    <h3>Interactive Brokers (alternatief)</h3>
    <p class="muted">Start TWS of IB Gateway en zet daar API, Enable ActiveX and Socket Clients aan. Poort leeg laten = automatisch zoeken (4001, 7496, 4002, 7497).</p>
    <div class="form">
      <label>Host <input id="s-host" value="${esc(s.ibkr.host)}"></label>
      <label>Poort <input id="s-port" value="${esc(s.ibkr.port)}" placeholder="automatisch" inputmode="numeric"></label>
      <label>Client id <input id="s-cid" value="${esc(s.ibkr.client_id)}" inputmode="numeric"></label>
    </div>
    <p id="s-ib-status">${statusLine(s.ibkr_status)}</p>
    <div class="form-actions"><button id="s-save" class="primary">Opslaan</button><button id="s-test">Verbinding testen</button></div>
    <h3>FRED (Macro paneel)</h3>
    <p class="muted">${s.keys.FRED_API_KEY ? 'Er staat een key in .env.' : 'Nog geen key. Gratis aan te vragen op fred.stlouisfed.org.'} De key wordt alleen in .env bewaard en nooit getoond.</p>
    <div class="form"><label>Nieuwe key <input id="s-fred" type="password" autocomplete="off" placeholder="${s.keys.FRED_API_KEY ? 'laten staan' : 'plak hier'}"></label></div>
    <div class="form-actions"><button id="s-fred-save" class="primary">Key opslaan</button>${s.keys.FRED_API_KEY ? '<button id="s-fred-clear">Key wissen</button>' : ''}</div>
    <p id="s-msg" class="muted"></p>`;
  const $ = <T extends HTMLElement>(id: string) => m.body.querySelector<T>('#' + id)!;
  const msg = (t: string, bad = false) => { const e = $('s-msg'); e.textContent = t; e.className = bad ? 'nodata' : 'muted'; };
  const reloadFutures = () => views.forEach(v => { if (isFuture(v.symbol)) void v.load(); });

  $('s-save').onclick = async () => {
    const res = await postJson<SettingsResp>('/api/settings', {
      ibkr_host: $<HTMLInputElement>('s-host').value,
      ibkr_port: $<HTMLInputElement>('s-port').value,
      ibkr_client_id: $<HTMLInputElement>('s-cid').value,
    });
    if ('error' in res && res.error) return msg(res.error, true);
    msg('Opgeslagen in .env. Futures charts laden opnieuw.');
    reloadFutures();
  };
  $('s-test').onclick = async () => {
    $('s-ib-status').innerHTML = '<span class="muted">verbinden...</span>';
    const res = await postJson<{ ok: boolean; status: SettingsResp['ibkr_status'] }>('/api/ibkr/test', {});
    if ('error' in res && res.error) { $('s-ib-status').innerHTML = `<span class="nodata">${esc(res.error)}</span>`; return; }
    const ok = res as { ok: boolean; status: SettingsResp['ibkr_status'] };
    $('s-ib-status').innerHTML = statusLine(ok.status);
    if (ok.ok) reloadFutures();
  };
  $('s-fred-save').onclick = async () => {
    const key = $<HTMLInputElement>('s-fred').value.trim();
    if (!key) return msg('Plak eerst een key.', true);
    const res = await postJson<SettingsResp>('/api/settings', { fred_api_key: key });
    if ('error' in res && res.error) return msg(res.error, true);
    $<HTMLInputElement>('s-fred').value = '';
    msg('FRED key opgeslagen in .env.');
    await loadHealth();
  };
  const clear = m.body.querySelector<HTMLButtonElement>('#s-fred-clear');
  if (clear) clear.onclick = async () => {
    const res = await postJson<SettingsResp>('/api/settings', { clear_fred_api_key: true });
    if ('error' in res && res.error) return msg(res.error, true);
    msg('FRED key gewist.');
    await loadHealth();
  };
}

// ---------------------------------------------------------------- timezone
const tzSel = document.getElementById('tz') as HTMLSelectElement;
for (const z of ['Europe/Amsterdam', 'America/New_York', 'Europe/London', 'Asia/Tokyo', 'UTC']) {
  const o = document.createElement('option');
  o.value = z; o.textContent = z;
  tzSel.append(o);
}
tzSel.value = tz;
tzSel.onchange = () => {
  tz = tzSel.value;
  localStorage.setItem(LS('tz'), tz);
  views.forEach(v => v.refreshTime());
  drawStatus();
};

// keyboard: start typing a symbol anywhere (drawing shortcuts live in drawings/manager.ts)
window.addEventListener('keydown', e => {
  const tgt = e.target as HTMLElement;
  if (tgt.tagName === 'INPUT' || tgt.tagName === 'SELECT' || tgt.tagName === 'TEXTAREA') return;
  if (document.querySelector('.modal-back')) return;
  if (!e.ctrlKey && !e.metaKey && !e.altKey && /^[a-zA-Z^]$/.test(e.key)) {
    symbolInput.focus();
    symbolInput.value = e.key.toUpperCase();
    e.preventDefault();
  }
});

// ---------------------------------------------------------------- boot
applyThemeCss();
const drawWatchlist = initWatchlist(s => { active.setSymbol(s); drawWatchlist(); }, () => active?.symbol ?? '');
buildLayout();
loadHealth().then(() => initTabs(() => active.symbol));
