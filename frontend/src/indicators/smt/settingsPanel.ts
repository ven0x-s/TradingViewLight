// Instellingen voor de SMT indicator (pure DOM, donker thema).
import { DEFAULT_SMT_CONFIG, resetSmtConfig, SMT_PAIRS, type SmtConfig } from './config';
import type { LabelSize } from '../sessions/types';

const INPUT = 'background:#131722;color:#d1d4dc;border:1px solid #2a2e39;border-radius:3px;font:inherit;padding:1px 4px';
const SIZES: LabelSize[] = ['Tiny', 'Small', 'Normal', 'Large', 'Huge'];

export function renderSmtSettings(container: HTMLElement, initial: SmtConfig, onChange: (c: SmtConfig) => void): () => void {
  let cfg = { ...initial };
  const root = document.createElement('div');
  root.style.cssText = 'font:12px -apple-system,Segoe UI,Roboto,sans-serif;color:#d1d4dc;width:360px';
  const emit = () => onChange({ ...cfg });

  const row = (label: string, ...els: Node[]) => {
    const d = document.createElement('div');
    d.style.cssText = 'display:flex;gap:8px;align-items:center;margin:5px 0';
    const l = document.createElement('span');
    l.textContent = label;
    l.style.cssText = 'min-width:170px';
    d.append(l, ...els);
    return d;
  };
  const text = (k: 'symbol1' | 'symbol2', ph: string) => {
    const i = document.createElement('input');
    i.value = cfg[k];
    i.placeholder = ph;
    i.style.cssText = `${INPUT};width:110px`;
    i.onchange = () => { cfg[k] = i.value.trim(); emit(); };
    return i;
  };
  const num = (k: 'pivotLeft' | 'pivotRight' | 'pivotLookback' | 'toleranceBars' | 'maxDrawings' | 'lineWidth', min: number, max: number) => {
    const i = document.createElement('input');
    i.type = 'number'; i.min = String(min); i.max = String(max); i.value = String(cfg[k]);
    i.style.cssText = `${INPUT};width:56px`;
    i.onchange = () => { const v = Math.min(max, Math.max(min, Math.floor(Number(i.value) || min))); i.value = String(v); cfg[k] = v; emit(); };
    return i;
  };
  const check = (k: 'twoCandle' | 'showConfirmation' | 'showInvalidation' | 'showLabels' | 'alerts') => {
    const c = document.createElement('input');
    c.type = 'checkbox'; c.checked = cfg[k];
    c.onchange = () => { cfg[k] = c.checked; emit(); };
    return c;
  };
  const color = (k: 'bullColor' | 'bearColor') => {
    const c = document.createElement('input');
    c.type = 'color'; c.value = cfg[k];
    c.style.cssText = 'width:28px;height:20px;border:none;background:none;padding:0';
    c.onchange = () => { cfg[k] = c.value; emit(); };
    return c;
  };
  const size = () => {
    const s = document.createElement('select');
    s.style.cssText = INPUT;
    for (const z of SIZES) s.add(new Option(z, z, false, z === cfg.labelSize));
    s.onchange = () => { cfg.labelSize = s.value as LabelSize; emit(); };
    return s;
  };

  const build = () => {
    root.innerHTML = '';
    const hint = document.createElement('p');
    hint.style.cssText = 'color:#787b86;margin:0 0 6px';
    hint.textContent = `"auto" vergelijkt met de vaste partner: ${Object.entries(SMT_PAIRS).slice(0, 4).map(([a, b]) => `${a} met ${b}`).join(', ')}. Je kunt ook elk ander symbool invullen.`;
    root.append(
      hint,
      row('Vergelijk met symbool 1', text('symbol1', 'auto')),
      row('Vergelijk met symbool 2', text('symbol2', 'leeg = uit')),
      row('Pivot lengte links / rechts', num('pivotLeft', 1, 50), num('pivotRight', 1, 50)),
      row('Aantal pivots om mee te vergelijken', num('pivotLookback', 1, 20)),
      row('2 candle SMT', check('twoCandle')),
      row('Tijdtolerantie (bars)', num('toleranceBars', 0, 5)),
      row('Bevestigingsniveau tonen', check('showConfirmation')),
      row('Invalidatieniveau tonen', check('showInvalidation')),
      row('Labels', check('showLabels'), size()),
      row('Kleur bullish / bearish', color('bullColor'), color('bearColor')),
      row('Lijndikte', num('lineWidth', 1, 4)),
      row('Max aantal SMT op chart', num('maxDrawings', 1, 100)),
      row('Alerts', check('alerts')),
    );
    const reset = document.createElement('button');
    reset.textContent = 'Standaard';
    reset.style.cssText = 'margin-top:8px;background:#2a2e39;color:#d1d4dc;border:none;border-radius:3px;padding:4px 10px;cursor:pointer';
    reset.onclick = () => { cfg = resetSmtConfig(); build(); emit(); };
    root.append(reset);
  };
  build();
  container.append(root);
  void DEFAULT_SMT_CONFIG;
  return () => root.remove();
}
