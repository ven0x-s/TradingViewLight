/*
 * Standaardwaarden overgenomen uit "ICT Killzones & Pivots [TFO]" (MPL 2.0, tradeforopp).
 * Enige afwijking: Text Color staat op lichtgrijs i.p.v. zwart, omdat zwart onleesbaar is op het donkere thema.
 */
import type { KillzoneConfig } from './types';

// Pine v6 kleurconstanten
const PINE = { blue: '#2196f3', red: '#f23645', yellow: '#ffeb3b', purple: '#9c27b0', black: '#000000' };

const off = (text: string, time: string, color = '#d1d4dc') => ({ enabled: false, text, time, color });

export const DEFAULT_CONFIG: KillzoneConfig = {
  maxDays: 3,
  tfLimitSeconds: 30 * 60,
  timezone: 'America/New_York',
  labelSize: 'Normal',
  textColor: '#d1d4dc',
  useCutoff: false,
  cutoff: '18:00',

  showKz: true,
  showKzText: true,
  killzones: [
    { id: 'asia', enabled: true, text: 'Asia', start: '20:00', end: '00:00', color: PINE.blue, hiLabel: 'AS.H', loLabel: 'AS.L' },
    { id: 'london', enabled: true, text: 'London', start: '02:00', end: '05:00', color: PINE.red, hiLabel: 'LO.H', loLabel: 'LO.L' },
    { id: 'nyam', enabled: true, text: 'NY AM', start: '09:30', end: '11:00', color: '#089981', hiLabel: 'NYAM.H', loLabel: 'NYAM.L' },
    { id: 'nylu', enabled: true, text: 'NY Lunch', start: '12:00', end: '13:00', color: PINE.yellow, hiLabel: 'NYL.H', loLabel: 'NYL.L' },
    { id: 'nypm', enabled: true, text: 'NY PM', start: '13:30', end: '16:00', color: PINE.purple, hiLabel: 'NYPM.H', loLabel: 'NYPM.L' },
  ],
  boxTransparency: 70,
  textTransparency: 50,

  showPivots: true,
  useAlerts: true,
  showMidpoints: false,
  stopMidpoints: true,
  showLabels: true,
  labelPrice: false,
  labelRight: false,
  extPivots: 'Until Mitigated',
  extWhich: 'Most Recent',
  pivotStyle: 'Solid',
  pivotWidth: 1,
  midStyle: 'Dotted',
  midWidth: 1,

  showRange: false,
  showRangeAvg: true,
  rangeAvg: 5,
  rangePos: 'Top Right',
  rangeSize: 'Normal',

  sepUnlimited: false,
  alertHL: false,
  day: { open: false, highLow: false, separators: false, color: PINE.blue },
  week: { open: false, highLow: false, separators: false, color: '#089981' },
  month: { open: false, highLow: false, separators: false, color: PINE.red },
  htfStyle: 'Solid',
  htfWidth: 1,
  dowLabels: true,
  dowYloc: 'Bottom',
  dowXloc: 'Midnight',
  dowHideWeekend: true,
  dwmTimezone: 'UTC',

  openUnlimited: false,
  opens: [
    off('True Day Open', '00:00'),
    off('06:00', '06:00'),
    off('10:00', '10:00'),
    off('14:00', '14:00'),
    off('00:00', '00:00'),
    off('00:00', '00:00'),
    off('00:00', '00:00'),
    off('00:00', '00:00'),
  ],
  hzStyle: 'Dotted',
  hzWidth: 1,

  vUnlimited: false,
  vlines: [
    { enabled: false, text: '', time: '00:00', color: '#d1d4dc' },
    { enabled: false, text: '', time: '08:00', color: '#d1d4dc' },
    { enabled: false, text: '', time: '10:00', color: '#d1d4dc' },
    { enabled: false, text: '', time: '12:00', color: '#d1d4dc' },
  ],
  vlStyle: 'Dotted',
  vlWidth: 1,
};

export const TIMEZONES = [
  'America/New_York',
  ...Array.from({ length: 27 }, (_, i) => {
    const n = i - 12;
    return `GMT${n < 0 ? '-' : '+'}${Math.abs(n)}`;
  }),
];

/** "GMT-5" -> "Etc/GMT+5" (IANA heeft het teken omgedraaid). Geen zomertijd, net als in Pine. */
export function toIanaZone(tz: string): string {
  const m = /^GMT([+-])(\d{1,2})$/.exec(tz);
  if (!m) return tz;
  if (m[2] === '0') return 'Etc/GMT';
  return `Etc/GMT${m[1] === '+' ? '-' : '+'}${m[2]}`;
}

export function cloneConfig(c: KillzoneConfig): KillzoneConfig {
  return JSON.parse(JSON.stringify(c)) as KillzoneConfig;
}

const STORAGE_KEY = 'lwtv.killzones.config.v2';

function merge<T>(base: T, saved: unknown): T {
  if (saved === null || typeof saved !== typeof base) return base;
  if (Array.isArray(base)) {
    if (!Array.isArray(saved)) return base;
    return base.map((b, i) => (i < saved.length ? merge(b, saved[i]) : b)) as T;
  }
  if (typeof base === 'object' && base !== null) {
    const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
    for (const k of Object.keys(out)) out[k] = merge(out[k], (saved as Record<string, unknown>)[k]);
    return out as T;
  }
  return saved as T;
}

export function loadConfig(): KillzoneConfig {
  const base = cloneConfig(DEFAULT_CONFIG);
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    return raw ? merge(base, JSON.parse(raw)) : base;
  } catch (err) {
    console.error('[killzones] kon instellingen niet laden', err);
    return base;
  }
}

export function saveConfig(c: KillzoneConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(c));
  } catch (err) {
    console.error('[killzones] kon instellingen niet opslaan', err);
  }
}

export function resetConfig(): KillzoneConfig {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* negeren */
  }
  return cloneConfig(DEFAULT_CONFIG);
}
