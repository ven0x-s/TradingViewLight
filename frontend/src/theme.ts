// Chart colours, editable from the GUI and kept in localStorage.
export interface Theme {
  bg: string;
  grid: string;
  gridVisible: boolean;
  text: string;
  border: string;
  up: string;
  down: string;
  wickUp: string;
  wickDown: string;
  borders: boolean;
  borderUp: string;
  borderDown: string;
  crosshair: string;
  crosshairLabel: string;
}

export const PRESETS: Record<string, Theme> = {
  // colours sampled from Rick's own TradingView screenshot
  'Rick beige': {
    bg: '#e5d9c6', grid: '#d8cbb6', gridVisible: false, text: '#5c5c5c', border: '#cdbfa8',
    up: '#67ad5b', down: '#000000', wickUp: '#000000', wickDown: '#000000', borders: true,
    borderUp: '#000000', borderDown: '#000000',
    crosshair: '#5c5c5c', crosshairLabel: '#000000',
  },
  'TradingView donker': {
    bg: '#131722', grid: '#1e222d', gridVisible: true, text: '#b2b5be', border: '#2a2e39',
    up: '#089981', down: '#f23645', wickUp: '#089981', wickDown: '#f23645', borders: false, borderUp: '#089981', borderDown: '#f23645',
    crosshair: '#758696', crosshairLabel: '#4c525e',
  },
  'Zwart, wit en blauw': {
    bg: '#000000', grid: '#111111', gridVisible: false, text: '#c8c8c8', border: '#222222',
    up: '#ffffff', down: '#2962ff', wickUp: '#ffffff', wickDown: '#2962ff', borders: false, borderUp: '#ffffff', borderDown: '#2962ff',
    crosshair: '#555555', crosshairLabel: '#333333',
  },
  'Klassiek groen en rood': {
    bg: '#0b0e11', grid: '#161a1e', gridVisible: true, text: '#c0c4cc', border: '#23272e',
    up: '#26a69a', down: '#ef5350', wickUp: '#26a69a', wickDown: '#ef5350', borders: false, borderUp: '#26a69a', borderDown: '#ef5350',
    crosshair: '#758696', crosshairLabel: '#4c525e',
  },
  'Holle candles': {
    bg: '#131722', grid: '#1e222d', gridVisible: true, text: '#b2b5be', border: '#2a2e39',
    up: '#131722', down: '#f23645', wickUp: '#d1d4dc', wickDown: '#f23645', borders: true, borderUp: '#d1d4dc', borderDown: '#f23645',
    crosshair: '#758696', crosshairLabel: '#4c525e',
  },
};

const KEY = 'lwtv.theme';
const DEFAULT = PRESETS['Rick beige'];

export function loadTheme(): Theme {
  // the default changed to Rick's beige scheme (v2): start fresh once
  if (localStorage.getItem('lwtv.theme.v') !== '2') {
    localStorage.removeItem(KEY);
    localStorage.setItem('lwtv.theme.v', '2');
  }
  try { return { ...DEFAULT, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return { ...DEFAULT }; }
}

/** true when the background is light, so the rest of the UI switches to dark text */
export function isLight(t: Theme): boolean {
  const h = t.bg.replace('#', '');
  const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.55;
}

export function saveTheme(t: Theme) {
  localStorage.setItem(KEY, JSON.stringify(t));
}

const FIELDS: [keyof Theme, string][] = [
  ['up', 'Candle omhoog'],
  ['down', 'Candle omlaag'],
  ['wickUp', 'Lont omhoog'],
  ['wickDown', 'Lont omlaag'],
  ['borderUp', 'Rand omhoog'],
  ['borderDown', 'Rand omlaag'],
  ['bg', 'Achtergrond'],
  ['grid', 'Grid'],
  ['text', 'Tekst en schaal'],
  ['border', 'Randen en schaallijn'],
  ['crosshair', 'Crosshair'],
  ['crosshairLabel', 'Crosshair label'],
];

/** Colour editor. Every change is applied and saved right away. */
export function renderThemeEditor(el: HTMLElement, current: Theme, onChange: (t: Theme) => void) {
  let t = { ...current };
  const draw = () => {
    el.innerHTML = '';
    const presets = document.createElement('div');
    presets.className = 'theme-presets';
    for (const [name, p] of Object.entries(PRESETS)) {
      const b = document.createElement('button');
      b.textContent = name;
      b.onclick = () => { t = { ...p }; onChange(t); draw(); };
      presets.append(b);
    }
    el.append(presets);
    const grid = document.createElement('div');
    grid.className = 'theme-grid';
    for (const [k, label] of FIELDS) {
      const row = document.createElement('label');
      const inp = document.createElement('input');
      inp.type = 'color';
      inp.value = String(t[k]);
      inp.oninput = () => { t = { ...t, [k]: inp.value }; onChange(t); };
      row.append(inp, document.createTextNode(' ' + label));
      grid.append(row);
    }
    for (const [k, label] of [['gridVisible', 'Grid tonen'], ['borders', 'Candle randen']] as [keyof Theme, string][]) {
      const row = document.createElement('label');
      const inp = document.createElement('input');
      inp.type = 'checkbox';
      inp.checked = Boolean(t[k]);
      inp.onchange = () => { t = { ...t, [k]: inp.checked }; onChange(t); };
      row.append(inp, document.createTextNode(' ' + label));
      grid.append(row);
    }
    el.append(grid);
  };
  draw();
}
