/*
 * Session highs/lows voor de LW TV terminal: port van "ICT Killzones & Pivots [TFO]"
 * (Pine Script v6, tradeforopp, MPL 2.0, https://mozilla.org/MPL/2.0/). Deze port: MPL 2.0.
 */
import type { IChartApi, ISeriesApi } from 'lightweight-charts';
import { cloneConfig, loadConfig, saveConfig } from './config';
import { runKillzones } from './engine';
import { KillzonePrimitive } from './primitive';
import type { AlertEvent, Bar, Drawings, KillzoneConfig, KillzoneRange } from './types';

export type * from './types';
export { runKillzones, makeLocalTimeFn } from './engine';
export { DEFAULT_CONFIG, loadConfig, saveConfig, resetConfig, TIMEZONES } from './config';
export { renderKillzoneSettings } from './settingsPanel';

export interface SessionLevelsOptions {
  config?: KillzoneConfig;
  /** Wordt aangeroepen bij nieuwe alerts op live data (Broke London High, Hit PDH, ...). */
  onAlert?: (e: AlertEvent) => void;
  /** Ook een browser notificatie tonen bij een alert (vraagt eenmalig toestemming). Standaard false. */
  browserNotifications?: boolean;
}

export interface SessionLevelsHandle {
  update(bars: Bar[], intervalSeconds: number): void;
  setConfig(config: KillzoneConfig): void;
  getConfig(): KillzoneConfig;
  /** Laatst berekende killzone ranges (high/low per sessie). */
  getRanges(): KillzoneRange[];
  getDrawings(): Drawings | null;
  setVisible(visible: boolean): void;
  detach(): void;
}

export function attachSessionLevels(
  chart: IChartApi,
  candleSeries: ISeriesApi<'Candlestick'>,
  bars: Bar[],
  intervalSeconds: number,
  options: SessionLevelsOptions = {},
): SessionLevelsHandle {
  void chart;
  let cfg = cloneConfig(options.config ?? loadConfig());
  let lastBars = bars;
  let lastInterval = intervalSeconds;
  let visible = true;
  let drawings: Drawings | null = null;
  // Alerts alleen voor bars die na de eerste berekening binnenkomen (Pine vuurt ook niet op historie).
  let alertFrom: number | null = null;
  const fired = new Set<string>();
  const primitive = new KillzonePrimitive();
  candleSeries.attachPrimitive(primitive);

  const notify = (e: AlertEvent) => {
    try { options.onAlert?.(e); } catch (err) { console.error('[killzones] onAlert fout', err); }
    if (options.browserNotifications && typeof Notification !== 'undefined') {
      if (Notification.permission === 'granted') new Notification('Killzones', { body: e.message });
      else if (Notification.permission === 'default') void Notification.requestPermission();
    }
  };

  const recompute = () => {
    if (!visible || lastBars.length === 0) { drawings = null; primitive.setDrawings(null, cfg.textColor); return; }
    try {
      drawings = runKillzones(lastBars, lastInterval, cfg, { formatPrice: (p) => primitive.formatPrice(p) });
    } catch (err) {
      console.error('[killzones] berekening mislukt', err);
      drawings = null;
    }
    const lastTime = lastBars[lastBars.length - 1].time;
    if (drawings) {
      if (alertFrom === null) alertFrom = lastTime;
      for (const a of drawings.alerts) {
        const key = `${a.time}|${a.message}`;
        if (a.time > alertFrom && !fired.has(key)) { fired.add(key); notify(a); }
      }
    }
    primitive.setDrawings(drawings, cfg.textColor);
  };
  recompute();

  return {
    update(b, interval) {
      // Nieuw symbool of timeframe: geen oude alerts naspelen.
      const prevLast = lastBars.length ? lastBars[lastBars.length - 1].time : 0;
      const newLast = b.length ? b[b.length - 1].time : 0;
      if (interval !== lastInterval || newLast < prevLast) alertFrom = null;
      lastBars = b;
      lastInterval = interval;
      recompute();
    },
    setConfig(c) { cfg = cloneConfig(c); saveConfig(cfg); alertFrom = null; recompute(); },
    getConfig: () => cloneConfig(cfg),
    getRanges: () => drawings?.ranges ?? [],
    getDrawings: () => drawings,
    setVisible(v) { visible = v; recompute(); },
    detach() { candleSeries.detachPrimitive(primitive); },
  };
}
