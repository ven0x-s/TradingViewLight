// SMT divergence indicator voor de LW TV terminal.
// Eigen implementatie op basis van de beschrijving van "ICT SMT [fadi]" (TradingView, broncode afgeschermd).
import type { IChartApi, ISeriesApi } from 'lightweight-charts';
import { KillzonePrimitive } from '../sessions/primitive';
import type { AlertEvent } from '../sessions/types';
import type { Bar } from '../../types';
import { loadSmtConfig, resolveComparisons, saveSmtConfig, type SmtConfig } from './config';
import { computeSmt, type SmtSignal } from './engine';
import { CompFeed } from './feed';

export { DEFAULT_SMT_CONFIG, loadSmtConfig, resolveComparisons, SMT_PAIRS, type SmtConfig } from './config';
export { computeSmt, pivots, type SmtSignal } from './engine';
export { renderSmtSettings } from './settingsPanel';

export interface SmtHandle {
  update(bars: Bar[], symbol: string, tf: string, intervalSeconds: number): void;
  setConfig(c: SmtConfig): void;
  getConfig(): SmtConfig;
  setVisible(v: boolean): void;
  /** Tekst voor de legenda, bijv. "SMT vs ES1!" of "SMT: geen data voor ES1!". */
  status(): string;
  signals(): SmtSignal[];
  detach(): void;
}

export function attachSmt(
  _chart: IChartApi,
  candles: ISeriesApi<'Candlestick'>,
  opts: { onAlert?: (e: AlertEvent) => void; onStatus?: () => void } = {},
): SmtHandle {
  let cfg = loadSmtConfig();
  let bars: Bar[] = [];
  let symbol = '';
  let tf = '';
  let sec = 60;
  let visible = true;
  let feeds: CompFeed[] = [];
  let feedKey = '';
  let signals: SmtSignal[] = [];
  let alertFrom: number | null = null;
  const fired = new Set<string>();
  let timer: number | null = null;
  const primitive = new KillzonePrimitive();
  candles.attachPrimitive(primitive);

  const recompute = () => {
    if (!visible || !bars.length || !feeds.length) {
      signals = [];
      primitive.setDrawings(null, '#d1d4dc');
      return;
    }
    const r = computeSmt(bars, feeds.map(f => ({ symbol: f.symbol, bars: f.bars })), sec, cfg);
    signals = r.signals;
    const ready = feeds.every(f => f.bars.length > 0 || f.error);
    if (ready) {
      const lastT = bars[bars.length - 1].time;
      if (alertFrom === null) alertFrom = lastT;
      if (cfg.alerts) {
        for (const a of r.drawings.alerts) {
          const key = `${a.time}|${a.message}`;
          if (a.time > alertFrom && !fired.has(key)) { fired.add(key); opts.onAlert?.(a); }
        }
      }
    }
    primitive.setDrawings(r.drawings, '#d1d4dc');
  };
  // vergelijkingsdata komt los binnen: niet vaker dan eens per seconde rekenen
  const schedule = () => {
    if (timer) return;
    timer = window.setTimeout(() => { timer = null; recompute(); opts.onStatus?.(); }, 300);
  };

  const syncFeeds = () => {
    const comps = visible ? resolveComparisons(symbol, cfg) : [];
    const key = `${tf}|${comps.join(',')}`;
    if (key === feedKey) return;
    feeds.forEach(f => f.close());
    feedKey = key;
    alertFrom = null;
    feeds = comps.map(s => new CompFeed(s, tf, schedule));
  };

  return {
    update(b, sym, t, interval) {
      if (sym !== symbol || t !== tf) alertFrom = null;
      bars = b; symbol = sym; tf = t; sec = interval;
      syncFeeds();
      recompute();
    },
    setConfig(c) { cfg = { ...c }; saveSmtConfig(cfg); syncFeeds(); alertFrom = null; recompute(); opts.onStatus?.(); },
    getConfig: () => ({ ...cfg }),
    setVisible(v) { visible = v; syncFeeds(); recompute(); },
    status() {
      if (!visible) return '';
      if (!feeds.length) return symbol ? 'SMT: kies een vergelijkingssymbool' : '';
      const bad = feeds.filter(f => f.error).map(f => f.symbol);
      if (bad.length) return `SMT: no data voor ${bad.join(', ')}`;
      return `SMT vs ${feeds.map(f => f.symbol).join(', ')}`;
    },
    signals: () => signals,
    detach() { feeds.forEach(f => f.close()); feeds = []; candles.detachPrimitive(primitive); },
  };
}
