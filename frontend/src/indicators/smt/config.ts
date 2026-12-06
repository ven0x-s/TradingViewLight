// SMT divergence instellingen. Eigen implementatie, geïnspireerd op de beschrijving van
// "ICT SMT [fadi]" op TradingView (de broncode daarvan is afgeschermd en is dus niet gekopieerd).
import type { LabelSize } from '../sessions/types';

export interface SmtConfig {
  /** Vergelijkingssymbool 1. "auto" kiest de vaste partner (NQ1! <-> ES1!, MNQ1! <-> MES1!, ...). */
  symbol1: string;
  /** Optioneel tweede vergelijkingssymbool, leeg = uit. */
  symbol2: string;
  /** Pivot lengte links en rechts (bars). */
  pivotLeft: number;
  pivotRight: number;
  /** Met hoeveel eerdere pivots een nieuwe pivot wordt vergeleken. */
  pivotLookback: number;
  /** Ook SMT tussen twee opeenvolgende candles zoeken. */
  twoCandle: boolean;
  /** Tolerantie in bars bij het vergelijken van tijden tussen de symbolen. */
  toleranceBars: number;
  showConfirmation: boolean;
  showInvalidation: boolean;
  showLabels: boolean;
  bullColor: string;
  bearColor: string;
  lineWidth: number;
  labelSize: LabelSize;
  /** Maximaal aantal SMT's op de chart (nieuwste blijven staan). */
  maxDrawings: number;
  alerts: boolean;
}

export const DEFAULT_SMT_CONFIG: SmtConfig = {
  symbol1: 'auto',
  symbol2: '',
  pivotLeft: 3,
  pivotRight: 3,
  pivotLookback: 3,
  twoCandle: false,
  toleranceBars: 1,
  showConfirmation: true,
  showInvalidation: true,
  showLabels: true,
  bullColor: '#089981',
  bearColor: '#f23645',
  lineWidth: 2,
  labelSize: 'Small',
  maxDrawings: 10,
  alerts: true,
};

/** Vaste partners voor "auto". */
export const SMT_PAIRS: Record<string, string> = {
  'NQ1!': 'ES1!',
  'ES1!': 'NQ1!',
  'MNQ1!': 'MES1!',
  'MES1!': 'MNQ1!',
  'BTC/USDT': 'ETH/USDT',
  'ETH/USDT': 'BTC/USDT',
  SPY: 'QQQ',
  QQQ: 'SPY',
  'EURUSD=X': 'GBPUSD=X',
  'GBPUSD=X': 'EURUSD=X',
};

/** De vergelijkingssymbolen voor een chart symbool, zonder dubbele en zonder het symbool zelf. */
export function resolveComparisons(chartSymbol: string, cfg: SmtConfig): string[] {
  const me = chartSymbol.toUpperCase();
  const out: string[] = [];
  for (const raw of [cfg.symbol1, cfg.symbol2]) {
    const s = raw.trim();
    if (!s) continue;
    const sym = s.toLowerCase() === 'auto' ? SMT_PAIRS[me] ?? '' : s;
    if (sym && sym.toUpperCase() !== me && !out.some(o => o.toUpperCase() === sym.toUpperCase())) out.push(sym);
  }
  return out;
}

const KEY = 'lwtv.smt.config.v1';

export function loadSmtConfig(): SmtConfig {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...DEFAULT_SMT_CONFIG, ...(JSON.parse(raw) as Partial<SmtConfig>) } : { ...DEFAULT_SMT_CONFIG };
  } catch (err) {
    console.error('[smt] kon instellingen niet laden', err);
    return { ...DEFAULT_SMT_CONFIG };
  }
}

export function saveSmtConfig(c: SmtConfig): void {
  try { localStorage.setItem(KEY, JSON.stringify(c)); } catch (err) { console.error('[smt] kon instellingen niet opslaan', err); }
}

export function resetSmtConfig(): SmtConfig {
  try { localStorage.removeItem(KEY); } catch { /* negeren */ }
  return { ...DEFAULT_SMT_CONFIG };
}
