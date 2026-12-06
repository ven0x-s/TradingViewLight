// Haalt de bars van een vergelijkingssymbool op en houdt ze live bij,
// op dezelfde manier als de chart zelf (websocket voor futures en crypto, anders elke minuut verversen).
import { fetchBars } from '../../api';
import { isCrypto, isFuture, tfSec, type Bar } from '../../types';

export class CompFeed {
  bars: Bar[] = [];
  error: string | null = null;
  private ws: WebSocket | null = null;
  private timer: number | null = null;
  private closed = false;

  constructor(readonly symbol: string, readonly tf: string, private onChange: () => void) {
    void this.load();
  }

  private async load() {
    const r = await fetchBars(this.symbol, this.tf);
    if (this.closed) return;
    if (!r.ok) {
      this.error = r.detail;
      console.error('[smt] geen data voor', this.symbol, r.detail);
      this.onChange();
      return;
    }
    this.error = null;
    this.bars = r.data.bars;
    this.onChange();
    if ((isFuture(this.symbol) && !r.data.delayed) || isCrypto(this.symbol)) this.live();
    else if (tfSec(this.tf) < 86400) this.timer = window.setInterval(() => void this.poll(), 60_000);
  }

  private async poll() {
    const r = await fetchBars(this.symbol, this.tf);
    if (this.closed || !r.ok) return;
    for (const b of r.data.bars) this.merge(b);
    this.onChange();
  }

  private merge(b: Bar, mergeHL = false) {
    const last = this.bars[this.bars.length - 1];
    if (last && b.time < last.time) return;
    if (last && b.time === last.time) {
      this.bars[this.bars.length - 1] = mergeHL
        ? { ...last, high: Math.max(last.high, b.high), low: Math.min(last.low, b.low), close: b.close }
        : b;
    } else this.bars.push(b);
  }

  private live() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const sock = new WebSocket(`${proto}://${location.host}/ws/live?symbol=${encodeURIComponent(this.symbol)}&tf=${encodeURIComponent(this.tf)}`);
    this.ws = sock;
    sock.onmessage = ev => {
      if (this.closed) return;
      const m = JSON.parse(ev.data);
      if (m.type === 'bar') { this.merge(m.bar, !!m.merge); this.onChange(); }
      else if (m.type === 'error') console.error('[smt] live', this.symbol, m.message);
    };
    sock.onclose = () => {
      if (this.closed) return;
      setTimeout(() => { if (!this.closed) this.live(); }, 5000);
    };
  }

  close() {
    this.closed = true;
    this.ws?.close();
    if (this.timer) clearInterval(this.timer);
  }
}
