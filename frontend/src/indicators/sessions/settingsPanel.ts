/*
 * Instellingenpaneel met dezelfde groepen en inputs als "ICT Killzones & Pivots [TFO]" (MPL 2.0).
 * Pure DOM, donker thema. onChange krijgt steeds een nieuwe config.
 */
import { cloneConfig, resetConfig, TIMEZONES } from './config';
import type { KillzoneConfig, LabelSize, LineStyle, TablePos } from './types';

const SIZES: LabelSize[] = ['Auto', 'Tiny', 'Small', 'Normal', 'Large', 'Huge'];
const STYLES: LineStyle[] = ['Solid', 'Dotted', 'Dashed'];
const POS: TablePos[] = ['Bottom Center', 'Bottom Left', 'Bottom Right', 'Middle Center', 'Middle Left', 'Middle Right', 'Top Center', 'Top Left', 'Top Right'];
const TF_LIMITS: [string, number][] = [
  ['30s', 30], ['1m', 60], ['5m', 300], ['10m', 600], ['15m', 900], ['30m', 1800],
  ['1h', 3600], ['2h', 7200], ['3h', 10800], ['4h', 14400], ['6h', 21600],
];

const INPUT_CSS = 'background:#131722;color:#d1d4dc;border:1px solid #2a2e39;border-radius:3px;font:inherit;padding:1px 3px';

export function renderKillzoneSettings(
  container: HTMLElement,
  initial: KillzoneConfig,
  onChange: (c: KillzoneConfig) => void,
): () => void {
  let cfg = cloneConfig(initial);
  const root = document.createElement('div');
  root.style.cssText = 'font:12px -apple-system,Segoe UI,Roboto,sans-serif;color:#d1d4dc;background:#1e222d;border:1px solid #2a2e39;border-radius:4px;padding:8px 10px;width:360px;max-height:90vh;overflow:auto';
  const emit = () => onChange(cloneConfig(cfg));

  // ---------- kleine bouwstenen ----------
  const row = (...els: (Node | string)[]) => {
    const d = document.createElement('div');
    d.style.cssText = 'display:flex;gap:6px;align-items:center;margin:3px 0;flex-wrap:wrap';
    for (const e of els) d.append(typeof e === 'string' ? document.createTextNode(e) : e);
    return d;
  };
  const check = (get: () => boolean, set: (v: boolean) => void, label = '') => {
    const l = document.createElement('label');
    const c = document.createElement('input');
    c.type = 'checkbox';
    c.checked = get();
    c.onchange = () => { set(c.checked); emit(); };
    l.append(c);
    if (label) l.append(document.createTextNode(' ' + label));
    return l;
  };
  const text = (get: () => string, set: (v: string) => void, w = 80) => {
    const i = document.createElement('input');
    i.value = get();
    i.style.cssText = `${INPUT_CSS};width:${w}px`;
    i.onchange = () => { set(i.value); emit(); };
    return i;
  };
  const time = (get: () => string, set: (v: string) => void) => {
    const i = document.createElement('input');
    i.type = 'time';
    i.value = get();
    i.style.cssText = INPUT_CSS;
    i.onchange = () => { if (/^\d{2}:\d{2}$/.test(i.value)) { set(i.value); emit(); } };
    return i;
  };
  const color = (get: () => string, set: (v: string) => void) => {
    const i = document.createElement('input');
    i.type = 'color';
    i.value = get();
    i.style.cssText = 'width:24px;height:18px;border:none;background:none;padding:0';
    i.onchange = () => { set(i.value); emit(); };
    return i;
  };
  const num = (get: () => number, set: (v: number) => void, min = 0, max = 1000) => {
    const i = document.createElement('input');
    i.type = 'number';
    i.min = String(min);
    i.max = String(max);
    i.value = String(get());
    i.style.cssText = `${INPUT_CSS};width:52px`;
    i.onchange = () => { const v = Math.min(max, Math.max(min, Math.floor(Number(i.value) || 0))); i.value = String(v); set(v); emit(); };
    return i;
  };
  const select = <T extends string | number>(opts: [string, T][], get: () => T, set: (v: T) => void) => {
    const s = document.createElement('select');
    s.style.cssText = INPUT_CSS;
    opts.forEach(([label, v], idx) => s.add(new Option(label, String(idx), false, v === get())));
    s.onchange = () => { set(opts[Number(s.value)][1]); emit(); };
    return s;
  };
  const strSel = <T extends string>(opts: readonly T[], get: () => T, set: (v: T) => void) => select(opts.map((o) => [o, o] as [string, T]), get, set);
  const group = (title: string, open = false) => {
    const d = document.createElement('details');
    d.open = open;
    d.style.cssText = 'border-top:1px solid #2a2e39;padding:4px 0';
    const s = document.createElement('summary');
    s.textContent = title;
    s.style.cssText = 'cursor:pointer;font-weight:600;padding:2px 0';
    d.append(s);
    root.append(d);
    return d;
  };

  const build = () => {
    root.innerHTML = '';
    const head = document.createElement('div');
    head.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin-bottom:4px';
    const title = document.createElement('b');
    title.textContent = 'ICT Killzones & Pivots';
    const reset = document.createElement('button');
    reset.textContent = 'Standaard';
    reset.style.cssText = 'background:#2a2e39;color:#d1d4dc;border:none;border-radius:3px;padding:3px 8px;cursor:pointer';
    reset.onclick = () => { cfg = resetConfig(); build(); emit(); };
    head.append(title, reset);
    root.append(head);

    // Settings
    let g = group('Settings', true);
    g.append(
      row('Session Drawing Limit', num(() => cfg.maxDays, (v) => (cfg.maxDays = v), 1, 50)),
      row('Timeframe Limit (t/m)', select(TF_LIMITS, () => cfg.tfLimitSeconds, (v) => (cfg.tfLimitSeconds = v))),
      row('Timezone', strSel(TIMEZONES, () => cfg.timezone, (v) => (cfg.timezone = v))),
      row('Label Size', strSel(SIZES, () => cfg.labelSize, (v) => (cfg.labelSize = v)), 'Text Color', color(() => cfg.textColor, (v) => (cfg.textColor = v))),
      row(check(() => cfg.useCutoff, (v) => (cfg.useCutoff = v), 'Drawing Cutoff Time'), time(() => cfg.cutoff, (v) => (cfg.cutoff = v))),
    );

    // Killzones
    g = group('Killzones', true);
    g.append(row(check(() => cfg.showKz, (v) => (cfg.showKz = v), 'Show Killzone Boxes'), check(() => cfg.showKzText, (v) => (cfg.showKzText = v), 'Display Text')));
    for (const k of cfg.killzones) {
      g.append(row(
        check(() => k.enabled, (v) => (k.enabled = v)),
        text(() => k.text, (v) => (k.text = v), 70),
        time(() => k.start, (v) => (k.start = v)), time(() => k.end, (v) => (k.end = v)),
        color(() => k.color, (v) => (k.color = v)),
      ));
    }
    g.append(row('Box Transparency', num(() => cfg.boxTransparency, (v) => (cfg.boxTransparency = v), 0, 100), 'Text Transparency', num(() => cfg.textTransparency, (v) => (cfg.textTransparency = v), 0, 100)));

    // Killzone Pivots
    g = group('Killzone Pivots');
    g.append(
      row(check(() => cfg.showPivots, (v) => (cfg.showPivots = v), 'Show Pivots'), check(() => cfg.useAlerts, (v) => (cfg.useAlerts = v), 'Alert Broken Pivots')),
      row(check(() => cfg.showMidpoints, (v) => (cfg.showMidpoints = v), 'Show Pivot Midpoints'), check(() => cfg.stopMidpoints, (v) => (cfg.stopMidpoints = v), 'Stop Once Mitigated')),
      row(check(() => cfg.showLabels, (v) => (cfg.showLabels = v), 'Show Pivot Labels'), check(() => cfg.labelPrice, (v) => (cfg.labelPrice = v), 'Display Price'), check(() => cfg.labelRight, (v) => (cfg.labelRight = v), 'Right Side')),
      row('Extend Pivots...', strSel(['Until Mitigated', 'Past Mitigation'] as const, () => cfg.extPivots, (v) => (cfg.extPivots = v))),
      row('...From Which Sessions', strSel(['Most Recent', 'All'] as const, () => cfg.extWhich, (v) => (cfg.extWhich = v))),
    );
    cfg.killzones.forEach((k, i) => g.append(row(`Killzone ${i + 1} Labels`, text(() => k.hiLabel, (v) => (k.hiLabel = v), 60), text(() => k.loLabel, (v) => (k.loLabel = v), 60))));
    g.append(
      row('Pivot Style', strSel(STYLES, () => cfg.pivotStyle, (v) => (cfg.pivotStyle = v)), num(() => cfg.pivotWidth, (v) => (cfg.pivotWidth = v), 1, 4)),
      row('Midpoint Style', strSel(STYLES, () => cfg.midStyle, (v) => (cfg.midStyle = v)), num(() => cfg.midWidth, (v) => (cfg.midWidth = v), 1, 4)),
    );

    // Killzone Range
    g = group('Killzone Range');
    g.append(
      row(check(() => cfg.showRange, (v) => (cfg.showRange = v), 'Show Killzone Range'), check(() => cfg.showRangeAvg, (v) => (cfg.showRangeAvg = v), 'Show Average')),
      row('Average Length', num(() => cfg.rangeAvg, (v) => (cfg.rangeAvg = v), 0, 100)),
      row('Table Position', strSel(POS, () => cfg.rangePos, (v) => (cfg.rangePos = v)), 'Size', strSel(SIZES, () => cfg.rangeSize, (v) => (cfg.rangeSize = v))),
    );

    // Day - Week - Month
    g = group('Day - Week - Month');
    g.append(row(check(() => cfg.sepUnlimited, (v) => (cfg.sepUnlimited = v), 'Unlimited'), check(() => cfg.alertHL, (v) => (cfg.alertHL = v), 'Alert High/Low Break')));
    for (const [name, d] of [['D', cfg.day], ['W', cfg.week], ['M', cfg.month]] as const) {
      g.append(row(
        check(() => d.open, (v) => (d.open = v), `${name} Open`),
        check(() => d.highLow, (v) => (d.highLow = v), 'High/Low'),
        check(() => d.separators, (v) => (d.separators = v), 'Separators'),
        color(() => d.color, (v) => (d.color = v)),
      ));
    }
    g.append(
      row('Style', strSel(STYLES, () => cfg.htfStyle, (v) => (cfg.htfStyle = v)), num(() => cfg.htfWidth, (v) => (cfg.htfWidth = v), 1, 4)),
      row('Dag/week grens tijdzone', strSel(['UTC', ...TIMEZONES], () => cfg.dwmTimezone, (v) => (cfg.dwmTimezone = v))),
      row(check(() => cfg.dowLabels, (v) => (cfg.dowLabels = v), 'Day of Week Labels'),
        strSel(['Top', 'Bottom'] as const, () => cfg.dowYloc, (v) => (cfg.dowYloc = v)),
        strSel(['Midnight', 'Midday'] as const, () => cfg.dowXloc, (v) => (cfg.dowXloc = v))),
      row(check(() => cfg.dowHideWeekend, (v) => (cfg.dowHideWeekend = v), 'Hide Weekend Labels')),
    );

    // Opening Prices
    g = group('Opening Prices');
    g.append(row(check(() => cfg.openUnlimited, (v) => (cfg.openUnlimited = v), 'Unlimited')));
    for (const h of cfg.opens) {
      g.append(row(check(() => h.enabled, (v) => (h.enabled = v)), text(() => h.text, (v) => (h.text = v), 100), time(() => h.time, (v) => (h.time = v)), color(() => h.color, (v) => (h.color = v))));
    }
    g.append(row('Style', strSel(STYLES, () => cfg.hzStyle, (v) => (cfg.hzStyle = v)), num(() => cfg.hzWidth, (v) => (cfg.hzWidth = v), 1, 4)));

    // Timestamps
    g = group('Timestamps');
    g.append(row(check(() => cfg.vUnlimited, (v) => (cfg.vUnlimited = v), 'Unlimited')));
    for (const v of cfg.vlines) {
      g.append(row(check(() => v.enabled, (x) => (v.enabled = x)), time(() => v.time, (x) => (v.time = x)), color(() => v.color, (x) => (v.color = x))));
    }
    g.append(row('Style', strSel(STYLES, () => cfg.vlStyle, (v) => (cfg.vlStyle = v)), num(() => cfg.vlWidth, (v) => (cfg.vlWidth = v), 1, 4)));

    const lic = document.createElement('div');
    lic.style.cssText = 'color:#787b86;margin-top:6px;font-size:11px';
    lic.textContent = 'Port van ICT Killzones & Pivots [TFO] door tradeforopp, MPL 2.0.';
    root.append(lic);
  };

  build();
  container.appendChild(root);
  return () => root.remove();
}
