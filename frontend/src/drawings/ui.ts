/*
 * Linker tekenbalk (zoals TradingView) en een zwevende eigenschappenbalk voor de geselecteerde tekening.
 */
import { DEFAULT_COLORS, type DrawingManager } from './manager';
import type { ToolKind } from './types';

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
    for (const t of TOOLS) mk(t.icon, t.title, mgr.tool === t.k, () => mgr.setTool(mgr.tool === t.k ? null : t.k));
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
  };
  mgr.onChange(render);
  render();
}

export function mountPropsBar(host: HTMLElement, mgr: DrawingManager) {
  const el = document.createElement('div');
  el.id = 'draw-props';
  el.hidden = true;
  host.append(el);
  let shownId: string | null = null;

  const render = () => {
    const s = mgr.selected;
    if (!s) { el.hidden = true; shownId = null; return; }
    if (shownId === s.id && document.activeElement instanceof HTMLInputElement && el.contains(document.activeElement)) return; // niet hertekenen tijdens typen
    shownId = s.id;
    el.hidden = false;
    el.innerHTML = '';
    const add = (n: Node) => el.append(n);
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
