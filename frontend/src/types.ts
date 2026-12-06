import type { UTCTimestamp } from 'lightweight-charts';

export interface Bar {
  time: UTCTimestamp; // epoch seconds, UTC
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export interface BarsResponse {
  bars: Bar[];
  source: string;
  delayed: boolean;
  exchange?: string;
  symbol?: string;
}

export interface NoDataResponse {
  error: 'no data';
  detail: string;
}

/** Default toolbar timeframes. Users can add their own (15s, 2m, 45m, 8h ...). */
export const TIMEFRAMES: string[] = ['30s', '1m', '5m', '10m', '15m', '30m', '1h', '2h', '3h', '4h', '6h', '1D', '1W', '1M'];
export type Timeframe = string;

const FIXED: Record<string, number> = { '1D': 86400, '1W': 604800, '1M': 2592000 };
const LIMITS: Record<string, [number, number, number]> = { s: [1, 3600, 1], m: [1, 1440, 60], h: [1, 24, 3600] };

/** Seconds of a timeframe label, or null when it is not valid. Same rules as the backend. */
export function tfSeconds(tf: string): number | null {
  if (tf in FIXED) return FIXED[tf];
  const m = /^(\d{1,4})([smh])$/.exec(tf);
  if (!m) return null;
  const n = Number(m[1]);
  const [lo, hi, mult] = LIMITS[m[2]];
  return n >= lo && n <= hi ? n * mult : null;
}

/** Seconds for a timeframe already known to be valid. */
export const tfSec = (tf: string) => tfSeconds(tf) ?? 60;

export const isCrypto = (s: string) => s.includes('/');

export const FUTURES = ['NQ1!', 'ES1!', 'MNQ1!', 'MES1!'];
export const isFuture = (s: string) => FUTURES.includes(s.toUpperCase());
