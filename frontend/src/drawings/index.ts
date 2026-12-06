import type { IChartApi, ISeriesApi, SeriesType } from 'lightweight-charts';
import { DrawingManager } from './manager';
import { mountDrawingToolbar, mountFavoritesBar, mountPropsBar } from './ui';

export { DrawingManager } from './manager';
export type { Drawing, ToolKind } from './types';

/** Koppelt de tekentools aan de chart. `bar` is de linker tekenbalk, `host` het element rond de chart. */
export function attachDrawings(opts: {
  chart: IChartApi;
  series: ISeriesApi<SeriesType>;
  chartEl: HTMLElement;
  host: HTMLElement;
  bar: HTMLElement;
  toast: (m: string) => void;
}): DrawingManager {
  const mgr = new DrawingManager({
    chart: opts.chart,
    series: opts.series,
    container: opts.chartEl,
    minMove: () => {
      const pf = opts.series.options().priceFormat as { minMove?: number };
      return pf?.minMove ?? 0.01;
    },
    toast: opts.toast,
  });
  mountDrawingToolbar(opts.bar, mgr, opts.toast);
  mountPropsBar(opts.host, mgr);
  mountFavoritesBar(opts.host, mgr);
  return mgr;
}
