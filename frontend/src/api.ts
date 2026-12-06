import type { BarsResponse, NoDataResponse } from './types';

export type Result<T> = { ok: true; data: T } | { ok: false; detail: string };

export async function getJson<T>(url: string): Promise<Result<T>> {
  try {
    const r = await fetch(url);
    const j = (await r.json()) as T | NoDataResponse;
    if (j && typeof j === 'object' && 'error' in j) {
      console.error('[lwtv] no data', url, (j as NoDataResponse).detail);
      return { ok: false, detail: (j as NoDataResponse).detail };
    }
    if (!r.ok) return { ok: false, detail: `HTTP ${r.status}` };
    return { ok: true, data: j as T };
  } catch (e) {
    console.error('[lwtv] request failed', url, e);
    return { ok: false, detail: 'backend niet bereikbaar' };
  }
}

export const fetchBars = (symbol: string, tf: string) =>
  getJson<BarsResponse>(`/api/bars?symbol=${encodeURIComponent(symbol)}&tf=${encodeURIComponent(tf)}`);
