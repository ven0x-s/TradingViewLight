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

export const TIMEFRAMES = ['30s', '1m', '5m', '10m', '15m', '30m', '1h', '2h', '3h', '4h', '6h', '1D', '1W', '1M'] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];

export const TF_SECONDS: Record<Timeframe, number> = {
  '30s': 30, '1m': 60, '5m': 300, '10m': 600, '15m': 900, '30m': 1800,
  '1h': 3600, '2h': 7200, '3h': 10800, '4h': 14400, '6h': 21600,
  '1D': 86400, '1W': 604800, '1M': 2592000,
};

export const isCrypto = (s: string) => s.includes('/');

export const FUTURES = ['NQ1!', 'ES1!', 'MNQ1!', 'MES1!'];
export const isFuture = (s: string) => FUTURES.includes(s.toUpperCase());
