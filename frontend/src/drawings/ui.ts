/*
 * Linker tekenbalk (zoals TradingView) en een zwevende eigenschappenbalk voor de geselecteerde tekening.
 */
import { DEFAULT_COLORS, type DrawingManager } from './manager';
import { styleOf, templates } from './templates';
import type { DrawKind, Drawing, TextH, TextV, ToolKind } from './types';

const escHtml = (t: string) => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

const svg = (d: string) => `<svg viewBox="0 0 28 28" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round">${d}</svg>`;

const ICONS = {
  cursor: svg('<path d="M9 6l11 9-5 .8 3 6-2 1-3-6-4 3.2z" fill="currentColor" stroke="none"/>'),
  trend: svg('<path d="M6 22L22 6"/><circle cx="6" cy="22" r="2"/><circle cx="22" cy="6" r="2"/>'),
  ray: svg('<path d="M8 14h16"/><circle cx="6" cy="14" r="2"/><path d="M21 11l3 3-3 3"/>'),
  hline: svg('<path d="M3 14h22"/><circle cx="14" cy="14" r="2"/>'),
  rect: svg('<rect x="5" y="8" width="18" height="12" rx="1"/><path d="M5 14h18" stroke-dasharray="2 2" opacity=".6"/>'),
  long: svg('<rect x="6" y="5" width="16" height="9" fill="#089981" fill-opacity=".35" stroke="#089981"/><rect x="6" y="14" width="16" height="7" fill="#f23645" fill-opacity=".35" stroke="#f23645"/><path d="M14 11V7m-2 2l2-2 2 2" stroke="#d1d4dc"/>'),
  short: svg('<rect x="6" y="7" width="16" height="7" fill="#f23645" fill-opacity=".35" stroke="#f23645"/><rect x="6" y="14" width="16" height="9" fill="#089981" fill-opacity=".35" stroke="#089981"/><path d="M14 17v4m-2-2l2 2 2-2" stroke="#d1d4dc"/>'),
  measure: svg('<path d="M5 19L19 5l4 4L9 23z"/><path d="M9 15l2 2M12 12l2 2M15 9l2 2"/>'),
  magnet: svg('<path d="M8 6v8a6 6 0 0012 0V6"/><path d="M8 6h4v8a2 2 0 004 0V6h4" /><path d="M8 9h4M16 9h4"/>'),
  eye: svg('<path d="M3 14s4-7 11-7 11 7 11 7-4 7-11 7S3 14 3 14z"/><circle cx="14" cy="14" r="3"/>'),
  eyeOff: svg('<path d="M3 14s4-7 11-7 11 7 11 7-4 7-11 7S3 14 3 14z"/><circle cx="14" cy="14" r="3"/><path d="M5 23L23 5"/>'),
  trash: svg('<path d="M7 9h14M11 9V6h6v3M9 9l1 13h8l1-13"/>'),
  undo: svg('<path d="M9 9H17a5 5 0 010 10h-6"/><path d="M12 5L8 9l4 4"/>'),
  clone: svg('<rect x="9" y="9" width="12" height="12" rx="1"/><path d="M7 17V7h10"/>'),
};

const TOOLS: { k: ToolKind | null; icon: string; title: string }[] = [
  { k: null, icon: ICONS.cursor, title: 'Cursor (Esc)' },
  { k: 'trend', icon: ICONS.trend, title: 'Trendlijn (Alt+T)' },
  { k: 'ray', icon: ICONS.ray, title: 'Horizontale ray (Alt+J)' },
  { k: 'hline', icon: ICONS.hline, title: 'Horizontale lijn (Alt+H)' },
  { k: 'rect', icon: ICONS.rect, title: 'Rechthoek / zone, bv. FVG of iFVG (Alt+R)' },
  { k: 'long', icon: ICONS.long, title: 'Long positie (Alt+L)' },
  { k: 'short', icon: ICONS.short, title: 'Short positie (Alt+S)' },
  { k: 'measure', icon: ICONS.measure, title: 'Meten (Alt+M, of Shift + klik op de chart)' },
];

const SWATCHES = ['#2962ff', '#089981', '#f23645', '#ff9800', '#9c27b0', '#00bcd4', '#ffeb3b', '#ffffff', '#787b86'];
const ZONE_PRESETS: { text: string; color: string }[] = [
  { text: 'FVG', color: '#089981' },
  { text: 'FVG', color: '#f23645' },
  { text: 'iFVG', color: '#2962ff' },
  { text: 'iFVG', color: '#ff9800' },
  { text: 'OB', color: '#9c27b0' },
];

// ---------------------------------------------------------------- favorieten
const LS_FAVS = 'lwtv.favs';
const LS_FAVS_POS = 'lwtv.favs.pos';
const LS_FAVS_SHOW = 'lwtv.favs.show';
type FavKey = Exclude<ToolKind, never>;
const DEFAULT_FAVS: FavKey[] = ['trend', 'hline', 'rect', 'long', 'short', 'measure'];

/** Gedeelde favorieten lijst, zodat tekenbalk en zwevende balk gelijk lopen. */
export const favorites = {
  list: ((): FavKey[] => {
    try {
      const j = JSON.parse(localStorage.getItem(LS_FAVS) ?? 'null');
      return Array.isArray(j) ? j.filter((k: string) => TOOLS.some(t => t.k === k)) : [...DEFAULT_FAVS];
    } catch { return [...DEFAULT_FAVS]; }
  })(),
  show: localStorage.getItem(LS_FAVS_SHOW) !== '0',
  listeners: [] as (() => void)[],
  has(k: FavKey) { return this.list.includes(k); },
  toggle(k: FavKey) {
    if (this.has(k)) this.list = this.list.filter(x => x !== k);
    else this.list = TOOLS.filter(t => t.k && (t.k === k || this.list.includes(t.k))).map(t => t.k!) as FavKey[];
    localStorage.setItem(LS_FAVS, JSON.stringify(this.list));
    this.emit();
  },
  setShow(on: boolean) { this.show = on; localStorage.setItem(LS_FAVS_SHOW, on ? '1' : '0'); this.emit(); },
  emit() { for (const f of this.listeners) f(); },
};

const STAR = '<svg viewBox="0 0 24 24" width="11" height="11"><path d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5L2.5 9.4l6.6-.9z" fill="currentColor"/></svg>';

/**
 * Zwevende favorieten balk (zoals TradingView): de meest gebruikte tools, versleepbaar over de chart.
 * Pin tools met de ster in de linker tekenbalk (of rechtsklik op een tool).
 */
export function mountFavoritesBar(host: HTMLElement, mgr: DrawingManager) {
  const el = document.createElement('div');
  el.className = 'draw-favs';
  host.append(el);
  let pos: { x: number; y: number } = { x: 60, y: 60, ...JSON.parse(localStorage.getItem(LS_FAVS_POS) ?? '{}') };

  const place = () => {
    const hw = host.clientWidth, hh = host.clientHeight;
    const w = el.offsetWidth, h = el.offsetHeight;
    pos.x = Math.max(0, Math.min(pos.x, Math.max(0, hw - w)));
    pos.y = Math.max(0, Math.min(pos.y, Math.max(0, hh - h)));
    el.style.left = `${pos.x}px`;
    el.style.top = `${pos.y}px`;
  };

  const render = () => {
    el.hidden = !mgr.active || !favorites.show || favorites.list.length === 0;
    el.innerHTML = '';
    const grip = document.createElement('div');
    grip.className = 'fav-grip';
    grip.title = 'Sleep om de balk te verplaatsen';
    grip.innerHTML = '<span></span><span></span><span></span>';
    el.append(grip);
    for (const k of favorites.list) {
      const t = TOOLS.find(x => x.k === k);
      if (!t) continue;
      const b = document.createElement('button');
      b.innerHTML = t.icon;
      b.title = t.title;
      if (mgr.tool === k) b.classList.add('active');
      b.onclick = () => mgr.setTool(mgr.tool === k ? null : k);
      b.oncontextmenu = e => { e.preventDefault(); favorites.toggle(k); };
      el.append(b);
    }
    const x = document.createElement('button');
    x.className = 'fav-close';
    x.innerHTML = '×';
    x.title = 'Favorieten balk verbergen (terughalen met de ster onderaan de tekenbalk)';
    x.onclick = () => favorites.setShow(false);
    el.append(x);
    grip.addEventListener('pointerdown', startDrag);
    if (!el.hidden) requestAnimationFrame(place);
  };

  function startDrag(e: PointerEvent) {
    e.preventDefault();
    e.stopPropagation();
    const sx = e.clientX, sy = e.clientY, ox = pos.x, oy = pos.y;
    el.classList.add('dragging');
    const move = (ev: PointerEvent) => { pos = { x: ox + ev.clientX - sx, y: oy + ev.clientY - sy }; place(); };
    const up = () => {
      el.classList.remove('dragging');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      localStorage.setItem(LS_FAVS_POS, JSON.stringify(pos));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }
  // de balk zelf mag geen tekenactie of pan op de chart starten
  el.addEventListener('pointerdown', e => e.stopPropagation());
  el.addEventListener('mousedown', e => e.stopPropagation());
  new ResizeObserver(() => { if (!el.hidden) place(); }).observe(host);

  mgr.onChange(render);
  favorites.listeners.push(render);
  render();
}

export function mountDrawingToolbar(bar: HTMLElement, mgr: DrawingManager, toast: (m: string) => void) {
  let clearArmed = 0;
  const render = () => {
    bar.innerHTML = '';
    const mk = (html: string, title: string, active: boolean, onclick: () => void) => {
      const b = document.createElement('button');
      b.innerHTML = html;
      b.title = title;
      if (active) b.classList.add('active');
      b.onclick = onclick;
      bar.append(b);
      return b;
    };
    for (const t of TOOLS) {
      const b = mk(t.icon, t.title, mgr.tool === t.k, () => mgr.setTool(mgr.tool === t.k ? null : t.k));
      const k = t.k;
      if (!k) continue;
      b.classList.add('has-star');
      const star = document.createElement('span');
      star.className = 'fav-star' + (favorites.has(k) ? ' on' : '');
      star.innerHTML = STAR;
      star.title = favorites.has(k) ? 'Uit favorieten halen' : 'Aan favorieten toevoegen (zwevende balk)';
      star.onclick = e => { e.stopPropagation(); favorites.toggle(k); if (favorites.has(k)) favorites.setShow(true); };
      b.append(star);
      b.oncontextmenu = e => { e.preventDefault(); favorites.toggle(k); if (favorites.has(k)) favorites.setShow(true); };
    }
    bar.append(Object.assign(document.createElement('div'), { className: 'db-sep' }));
    mk(ICONS.magnet, 'Magneet: snap naar open/high/low/close van de bar', mgr.magnet, () => mgr.setMagnet(!mgr.magnet));
    mk(mgr.hidden ? ICONS.eyeOff : ICONS.eye, mgr.hidden ? 'Tekeningen tonen' : 'Tekeningen verbergen', mgr.hidden, () => mgr.setHidden(!mgr.hidden));
    mk(ICONS.undo, 'Ongedaan maken (Ctrl+Z)', false, () => mgr.undo());
    const del = mk(ICONS.trash, 'Alle tekeningen van dit symbool wissen', false, () => {
      if (!mgr.drawings.length) return;
      if (Date.now() - clearArmed < 3000) { mgr.clearAll(); clearArmed = 0; toast('Alle tekeningen gewist. Ctrl+Z zet ze terug.'); }
      else { clearArmed = Date.now(); toast('Klik nogmaals op de prullenbak om alle tekeningen van dit symbool te wissen.'); }
    });
    del.classList.add('danger');
    mk(STAR.replace(/11/g, '16'), favorites.show ? 'Favorieten balk verbergen' : 'Favorieten balk tonen', favorites.show && favorites.list.length > 0, () => favorites.setShow(!favorites.show));
  };
  mgr.onChange(render);
  favorites.listeners.push(render);
  render();
}

const ALIGN = {
  left: svg('<path d="M5 8h18M5 13h12M5 18h16M5 23h10"/>'),
  center: svg('<path d="M5 8h18M8 13h12M6 18h16M9 23h10"/>'),
  right: svg('<path d="M5 8h18M11 13h12M7 18h16M13 23h10"/>'),
  top: svg('<path d="M5 6h18" stroke-width="2"/><path d="M14 22V10m-4 4l4-4 4 4"/>'),
  middle: svg('<path d="M5 14h18" stroke-width="2"/><path d="M14 4v6m-3-3l3 3 3-3M14 24v-6m-3 3l3-3 3 3"/>'),
  bottom: svg('<path d="M5 22h18" stroke-width="2"/><path d="M14 6v12m-4-4l4 4 4-4"/>'),
};

const KIND_NL: Record<DrawKind, string> = { trend: 'trendlijnen', ray: 'rays', hline: 'horizontale lijnen', rect: 'boxen', long: 'longs', short: 'shorts' };

export function mountPropsBar(host: HTMLElement, mgr: DrawingManager) {
  let menu: HTMLDivElement | null = null;
  const closeMenu = () => { menu?.remove(); menu = null; document.removeEventListener('pointerdown', outside, true); };
  const outside = (e: Event) => { if (menu && !menu.contains(e.target as Node)) closeMenu(); };

  /** Template menu: toepassen, opslaan, verwijderen, standaard maken. */
  function openTemplates(anchor: HTMLElement, s: Drawing) {
    if (menu) { closeMenu(); return; }
    const m = document.createElement('div');
    m.className = 'dp-menu';
    menu = m;
    const kind = s.kind;
    const list = templates.list(kind);
    const head = document.createElement('div');
    head.className = 'dp-menu-head';
    head.textContent = `Templates voor ${KIND_NL[kind]}`;
    m.append(head);
    if (!list.length) m.append(Object.assign(document.createElement('div'), { className: 'dp-menu-empty', textContent: 'Nog geen templates' }));
    for (const t of list) {
      const row = document.createElement('div');
      row.className = 'dp-menu-row';
      const name = document.createElement('button');
      name.className = 'dp-menu-item';
      name.innerHTML = `<span class="dp-dot" style="background:${t.style.color}"></span>${escHtml(t.name)}${t.style.text ? ` <span class="muted">"${escHtml(t.style.text)}"</span>` : ''}`;
      name.title = 'Toepassen op deze tekening';
      name.onclick = () => { mgr.applyStyleToSelected(t.style); closeMenu(); };
      const del = document.createElement('button');
      del.className = 'dp-menu-del';
      del.textContent = '×';
      del.title = 'Template verwijderen';
      del.onclick = () => { templates.remove(kind, t.name); closeMenu(); openTemplates(anchor, s); };
      row.append(name, del);
      m.append(row);
    }
    const save = document.createElement('div');
    save.className = 'dp-menu-save';
    const inp = document.createElement('input');
    inp.placeholder = 'Naam, bv. london high';
    inp.value = s.text ?? '';
    const ok = document.createElement('button');
    ok.textContent = 'Opslaan';
    const doSave = () => {
      const n = inp.value.trim();
      if (!n) { inp.focus(); return; }
      const cur = mgr.selected;
      if (cur) templates.save(kind, n, styleOf(cur));
      closeMenu();
    };
    ok.onclick = doSave;
    inp.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') doSave(); if (e.key === 'Escape') closeMenu(); };
    save.append(inp, ok);
    m.append(save);
    const def = document.createElement('button');
    def.className = 'dp-menu-item';
    def.textContent = `Als standaard voor nieuwe ${KIND_NL[kind]}`;
    def.onclick = () => { const cur = mgr.selected; if (cur) { const st = styleOf(cur); delete st.text; templates.setDefault(kind, st); } closeMenu(); };
    m.append(def);
    if (templates.getDefault(kind)) {
      const reset = document.createElement('button');
      reset.className = 'dp-menu-item muted';
      reset.textContent = 'Standaard terugzetten';
      reset.onclick = () => { templates.setDefault(kind, null); closeMenu(); };
      m.append(reset);
    }
    m.addEventListener('pointerdown', e => e.stopPropagation());
    host.append(m);
    const hr = host.getBoundingClientRect(), ar = anchor.getBoundingClientRect();
    m.style.left = `${Math.max(4, Math.min(ar.left - hr.left, hr.width - m.offsetWidth - 4))}px`;
    m.style.top = `${ar.bottom - hr.top + 4}px`;
    setTimeout(() => document.addEventListener('pointerdown', outside, true));
  }

  const el = document.createElement('div');
  el.className = 'draw-props';
  el.hidden = true;
  host.append(el);
  let shownId: string | null = null;

  const render = () => {
    const s = mgr.selected;
    if (!s || !mgr.active) { el.hidden = true; shownId = null; closeMenu(); return; }
    if (shownId === s.id && document.activeElement instanceof HTMLInputElement && el.contains(document.activeElement)) return; // niet hertekenen tijdens typen
    if (shownId !== s.id) closeMenu();
    shownId = s.id;
    el.hidden = false;
    el.innerHTML = '';
    const newRow = () => { const r = document.createElement('div'); r.className = 'dp-row'; el.append(r); return r; };
    let row = newRow();
    const add = (n: Node) => row.append(n);
    const btn = (html: string, title: string, on: () => void, active = false) => {
      const b = document.createElement('button');
      b.innerHTML = html;
      b.title = title;
      if (active) b.classList.add('active');
      b.onclick = on;
      return b;
    };
    const sep = () => add(Object.assign(document.createElement('span'), { className: 'dp-sep' }));

    if (s.kind !== 'long' && s.kind !== 'short') {
      for (const c of SWATCHES) {
        const b = btn('', c, () => mgr.patchSelected({ color: c }), s.color === c);
        b.className = 'swatch' + (s.color === c ? ' active' : '');
        b.style.background = c;
        add(b);
      }
      const custom = document.createElement('input');
      custom.type = 'color';
      custom.value = /^#[0-9a-f]{6}$/i.test(s.color) ? s.color : DEFAULT_COLORS[s.kind];
      custom.title = 'Eigen kleur';
      custom.oninput = () => mgr.patchSelected({ color: custom.value });
      add(custom);
      sep();
      for (const w of [1, 2, 3] as const) add(btn(`<span class="lw" style="height:${w}px"></span>`, `Lijndikte ${w}`, () => mgr.patchSelected({ width: w }), s.width === w));
      sep();
      const txt = document.createElement('input');
      txt.placeholder = s.kind === 'rect' ? 'Label (bv. iFVG)' : 'Label';
      txt.value = s.text ?? '';
      txt.className = 'dp-text';
      txt.oninput = () => mgr.patchSelected({ text: txt.value || undefined });
      txt.onkeydown = e => { if (e.key === 'Enter' || e.key === 'Escape') txt.blur(); e.stopPropagation(); };
      add(txt);
      if (s.kind === 'rect') {
        for (const p of ZONE_PRESETS) {
          const b = btn(p.text, `${p.text} zone`, () => mgr.patchSelected({ color: p.color, text: p.text }));
          b.className = 'preset';
          b.style.borderColor = p.color;
          b.style.color = p.color;
          add(b);
        }
      }
      if (s.kind === 'rect' || s.kind === 'trend') {
        sep();
        add(btn('→', 'Naar rechts doortrekken', () => mgr.patchSelected({ extendRight: !s.extendRight }), !!s.extendRight));
      }
      // tekst opmaak: grootte, kleur, plek
      row = newRow();
      const size = document.createElement('select');
      size.title = 'Tekstgrootte';
      for (const n of [10, 11, 12, 14, 16, 20, 24]) size.append(new Option(`${n}px`, String(n), false, (s.textSize ?? 12) === n));
      size.onchange = () => mgr.patchSelected({ textSize: Number(size.value) });
      add(size);
      const tcol = document.createElement('input');
      tcol.type = 'color';
      tcol.title = 'Tekstkleur';
      tcol.value = /^#[0-9a-f]{6}$/i.test(s.textColor ?? '') ? s.textColor! : (/^#[0-9a-f]{6}$/i.test(s.color) ? s.color : '#ffffff');
      tcol.oninput = () => mgr.patchSelected({ textColor: tcol.value });
      add(tcol);
      add(btn('A<span class="dp-sub">=lijn</span>', 'Tekstkleur gelijk aan lijnkleur', () => mgr.patchSelected({ textColor: undefined }), !s.textColor));
      sep();
      const isBox = s.kind === 'rect';
      const defH: TextH = s.kind === 'ray' ? 'left' : s.kind === 'trend' ? 'center' : 'right';
      const defV: TextV = isBox ? 'middle' : 'top';
      const curH = s.textH ?? defH, curV = s.textV ?? defV;
      const H_OPTS: [TextH, string, string][] = [['left', ALIGN.left, 'Tekst links'], ['center', ALIGN.center, 'Tekst midden'], ['right', ALIGN.right, 'Tekst rechts']];
      for (const [h, ic, t] of H_OPTS) add(btn(ic, t, () => mgr.patchSelected({ textH: h }), curH === h));
      sep();
      const V_OPTS: [TextV, string, string][] = isBox
        ? [['top', ALIGN.top, 'Tekst boven in de box'], ['middle', ALIGN.middle, 'Tekst midden in de box'], ['bottom', ALIGN.bottom, 'Tekst onder in de box']]
        : [['top', ALIGN.top, 'Tekst boven de lijn'], ['middle', ALIGN.middle, 'Tekst op de lijn'], ['bottom', ALIGN.bottom, 'Tekst onder de lijn']];
      for (const [v, ic, t] of V_OPTS) add(btn(ic, t, () => mgr.patchSelected({ textV: v }), curV === v));
      sep();
      const tb = btn('Template ▾', 'Stijl opslaan als template of een template toepassen', () => openTemplates(tb, s));
      tb.classList.add('dp-tpl');
      add(tb);
    } else {
      const num = (label: string, val: number, step: string, on: (v: number) => void, title: string) => {
        const wrap = document.createElement('label');
        wrap.className = 'dp-num';
        wrap.title = title;
        wrap.textContent = label;
        const i = document.createElement('input');
        i.type = 'number';
        i.step = step;
        i.value = String(val);
        i.onchange = () => { const v = parseFloat(i.value); if (Number.isFinite(v) && v >= 0) on(v); };
        i.onkeydown = e => { if (e.key === 'Enter') i.blur(); e.stopPropagation(); };
        wrap.append(i);
        add(wrap);
      };
      num('Account $', mgr.risk.account, '1000', v => mgr.setRisk({ account: v }), 'Accountgrootte, voor het aantal contracten');
      num('Risico %', mgr.risk.riskPct, '0.1', v => mgr.setRisk({ riskPct: v }), 'Risico per trade in procent van je account');
      sep();
      const pos = s;
      num('Entry', pos.a.price, 'any', v => mgr.patchSelected({ a: { ...pos.a, price: v } }), 'Entry prijs');
      num('Stop', pos.stop, 'any', v => mgr.patchSelected({ stop: v }), 'Stop prijs');
      num('Target', pos.target, 'any', v => mgr.patchSelected({ target: v }), 'Target prijs');
    }
    sep();
    add(btn(ICONS.clone, 'Dupliceren', () => mgr.cloneSelected()));
    const del = btn(ICONS.trash, 'Verwijderen (Delete)', () => mgr.removeSelected());
    del.classList.add('danger');
    add(del);
  };
  mgr.onChange(render);
  host.addEventListener('lwtv-edit-drawing', () => {
    const t = el.querySelector<HTMLInputElement>('input.dp-text, .dp-num input');
    t?.focus();
  });
  render();
}
