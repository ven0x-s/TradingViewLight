/*
 * Port van de Core Logic van "ICT Killzones & Pivots [TFO]" (Pine Script v6) door tradeforopp.
 * Origineel: Mozilla Public License 2.0, https://mozilla.org/MPL/2.0/  Deze port: MPL 2.0.
 *
 * De engine loopt bar voor bar door de data, precies zoals Pine dat doet, en levert
 * tekenobjecten op. Er wordt nooit een prijs verzonnen: alles komt uit de bars.
 */
import type { UTCTimestamp } from 'lightweight-charts';
import { toIanaZone } from './config';
import type {
  AlertEvent, Bar, BoxObj, DowObj, Drawings, DwmDef, KillzoneConfig, KillzoneDef, KillzoneRange,
  LabelObj, LineObj, RangeTable, TimeLineDef, VLineObj,
} from './types';

// ---------------------------------------- Tijd helpers ----------------------------------------

export function parseHHMM(s: string): number {
  const m = /^(\d{1,2}):?(\d{2})$/.exec(s.trim());
  if (!m) throw new Error(`Ongeldige tijd "${s}", verwacht HH:MM`);
  return ((+m[1] * 60 + +m[2]) % 1440 + 1440) % 1440;
}

export interface LocalTime {
  minutes: number; // minuten sinds lokale middernacht
  dayNum: number; // lokale dag als dagnummer sinds epoch
  dow: number; // Pine dayofweek: 1 = zondag ... 7 = zaterdag
  year: number;
  month: number; // 0..11
}

/** UTC seconden naar lokale tijd in een tijdzone, inclusief zomertijd. Offset gecachet per kwartier. */
export function makeLocalTimeFn(timezone: string): (t: number) => LocalTime {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: toIanaZone(timezone), hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  });
  const cache = new Map<number, number>();
  return (t: number) => {
    const key = Math.floor(t / 900);
    let off = cache.get(key);
    if (off === undefined) {
      const p: Record<string, string> = {};
      for (const part of fmt.formatToParts(new Date(key * 900_000))) p[part.type] = part.value;
      off = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) / 1000 - key * 900;
      cache.set(key, off);
    }
    const local = t + off;
    const dayNum = Math.floor(local / 86400);
    const d = new Date(dayNum * 86400_000);
    return {
      minutes: Math.floor((local - dayNum * 86400) / 60),
      dayNum,
      dow: d.getUTCDay() + 1,
      year: d.getUTCFullYear(),
      month: d.getUTCMonth(),
    };
  };
}

interface Sess { start: number; end: number; wraps: boolean }
function sess(start: string, end: string): Sess {
  const s = parseHHMM(start);
  const e = parseHHMM(end);
  return { start: s, end: e, wraps: e <= s };
}
function oneMinute(time: string): Sess {
  const s = parseHHMM(time);
  return { start: s, end: (s + 1) % 1440, wraps: (s + 1) % 1440 <= s };
}
/** Pine: not na(time("", session, tz)). Geeft de startdag van de sessie terug, of null. */
function inSession(s: Sess, lt: LocalTime): number | null {
  const m = lt.minutes;
  if (!s.wraps) return m >= s.start && m < s.end ? lt.dayNum : null;
  if (m >= s.start) return lt.dayNum;
  if (m < s.end) return lt.dayNum - 1;
  return null;
}

function withAlpha(hex: string, transparency: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const a = Math.max(0, Math.min(100, 100 - transparency)) / 100;
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}
export { withAlpha };

// ---------------------------------------- State types ----------------------------------------

interface KzState {
  def: KillzoneDef;
  s: Sess;
  box: BoxObj[];
  hiLine: LineObj[];
  mdLine: LineObj[];
  loLine: LineObj[];
  hiLabel: LabelObj[];
  loLabel: LabelObj[];
  hiValid: boolean[];
  mdValid: boolean[];
  loValid: boolean[];
  rangeStore: number[];
  rangeCurrent: number | null;
  prevDay: number | null; // sessie startdag van vorige bar (t_prev)
  ranges: KillzoneRange[];
}

interface HzState { def: TimeLineDef; s: Sess; LN: LineObj[]; LB: LabelObj[]; CO: boolean[]; prev: boolean }
interface TsState { def: TimeLineDef; s: Sess; lines: VLineObj[]; prev: boolean }
interface DwmInfo { tf: 'D' | 'W' | 'M'; o: number | null; h: number | null; l: number | null; ph: number | null; pl: number | null }
interface DwmHl { hi: LineObj[]; lo: LineObj[]; hiLbl: LabelObj[]; loLbl: LabelObj[]; hitHigh: boolean; hitLow: boolean }

const avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);

export interface EngineOptions {
  /** Prijsformatter voor "Display Price" labels. */
  formatPrice?: (p: number) => string;
}

/**
 * Draait het hele script over de bars.
 * @param intervalSeconds candle duur van de chart (30s = 30, 1h = 3600, 1D = 86400 ...)
 */
export function runKillzones(
  bars: readonly Bar[],
  intervalSeconds: number,
  cfg: KillzoneConfig,
  opts: EngineOptions = {},
): Drawings {
  const fmtP = opts.formatPrice ?? ((p: number) => String(+p.toFixed(8)));
  const out: Drawings = { boxes: [], lines: [], labels: [], vlines: [], dow: [], dowTop: cfg.dowYloc === 'Top', table: null, alerts: [], ranges: [] };
  if (bars.length === 0) return out;

  const toLocal = makeLocalTimeFn(cfg.timezone);
  const toExch = makeLocalTimeFn(cfg.dwmTimezone);
  const tfOk = intervalSeconds > 0 && intervalSeconds <= cfg.tfLimitSeconds; // tf_limit_is_equal_or_more_chart_tf
  const intraday = intervalSeconds > 0 && intervalSeconds < 86400;
  const maxDays = Math.max(1, Math.floor(cfg.maxDays));
  const extCurrent = cfg.extWhich === 'Most Recent';
  const extPast = cfg.extPivots === 'Past Mitigation';
  const cutoffS = oneMinute(cfg.cutoff);
  const transparent = 'transparent';
  const boxColor = (c: string) => withAlpha(c, cfg.boxTransparency);
  const textColor = (c: string) => withAlpha(c, cfg.textTransparency);
  const alerts: AlertEvent[] = [];

  const kzs: KzState[] = cfg.killzones.filter((k) => k.enabled).map((def) => ({
    def, s: sess(def.start, def.end), box: [], hiLine: [], mdLine: [], loLine: [], hiLabel: [], loLabel: [],
    hiValid: [], mdValid: [], loValid: [], rangeStore: [], rangeCurrent: null, prevDay: null, ranges: [],
  }));
  const hzs: HzState[] = cfg.opens.filter((h) => h.enabled).map((def) => ({ def, s: oneMinute(def.time), LN: [], LB: [], CO: [], prev: false }));
  const tss: TsState[] = cfg.vlines.filter((v) => v.enabled).map((def) => ({ def, s: oneMinute(def.time), lines: [], prev: false }));

  const dwmDefs: Record<'D' | 'W' | 'M', DwmDef> = { D: cfg.day, W: cfg.week, M: cfg.month };
  const info: Record<'D' | 'W' | 'M', DwmInfo> = {
    D: { tf: 'D', o: null, h: null, l: null, ph: null, pl: null },
    W: { tf: 'W', o: null, h: null, l: null, ph: null, pl: null },
    M: { tf: 'M', o: null, h: null, l: null, ph: null, pl: null },
  };
  const sepLines: Record<string, VLineObj[]> = { D: [], W: [], M: [] };
  const openLines: Record<string, LineObj[]> = { D: [], W: [], M: [] };
  const openLabels: Record<string, LabelObj[]> = { D: [], W: [], M: [] };
  const hl: Record<string, DwmHl> = {
    D: { hi: [], lo: [], hiLbl: [], loLbl: [], hitHigh: false, hitLow: false },
    W: { hi: [], lo: [], hiLbl: [], loLbl: [], hitHigh: false, hitLow: false },
    M: { hi: [], lo: [], hiLbl: [], loLbl: [], hitHigh: false, hitLow: false },
  };

  let prevExch: LocalTime | null = null;
  let prevDow: number | null = null;
  const dowNames = ['', 'SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];

  for (let bi = 0; bi < bars.length; bi++) {
    const bar = bars[bi];
    const { time, open, high, low } = bar;
    if (![open, high, low].every(Number.isFinite)) continue;
    const lt = toLocal(time);
    const tCo = cfg.useCutoff && inSession(cutoffS, lt) !== null;

    // ---------- DWM info (timeframe.change) ----------
    const ex = toExch(time);
    const change = {
      D: prevExch === null || ex.dayNum !== prevExch.dayNum,
      // week begint op maandag
      W: prevExch === null || Math.floor((ex.dayNum + 3) / 7) !== Math.floor((prevExch.dayNum + 3) / 7),
      M: prevExch === null || ex.month !== prevExch.month || ex.year !== prevExch.year,
    };
    prevExch = ex;
    for (const tf of ['D', 'W', 'M'] as const) {
      const d = dwmDefs[tf];
      if (!(d.highLow || d.open)) continue;
      const n = info[tf];
      if (change[tf]) {
        n.ph = n.h; n.pl = n.l; n.o = open; n.h = high; n.l = low;
      } else {
        n.h = Math.max(high, n.h ?? high);
        n.l = Math.min(low, n.l ?? low);
      }
    }

    if (tfOk) {
      // ---------- Killzones ----------
      for (const kz of kzs) {
        const day = inSession(kz.s, lt);
        const t = day !== null;
        const tPrev = kz.prevDay !== null;
        const isNew = t && (!tPrev || day !== kz.prevDay);
        const c = kz.def.color;

        if (isNew) {
          const bc = boxColor(c);
          kz.box.unshift({ left: time, right: time, top: high, bottom: low, visible: cfg.showKz, bg: bc, text: cfg.showKz && cfg.showKzText ? kz.def.text : null, textColor: textColor(c) });
          kz.ranges.unshift({ id: kz.def.id, text: kz.def.text, start: time, end: time, high, highTime: time, low, lowTime: time });
          if (cfg.showPivots) {
            const st = { color: c, style: cfg.pivotStyle, width: cfg.pivotWidth };
            kz.hiLine.unshift({ x1: time, y1: high, x2: time, y2: high, ...st });
            kz.loLine.unshift({ x1: time, y1: low, x2: time, y2: low, ...st });
            if (cfg.showMidpoints) {
              const mid = (high + low) / 2;
              kz.mdLine.unshift({ x1: time, y1: mid, x2: time, y2: mid, color: c, style: cfg.midStyle, width: cfg.midWidth });
              kz.mdValid.unshift(true);
            }
            kz.hiValid.unshift(true);
            kz.loValid.unshift(true);
            if (cfg.showLabels) {
              const ht = cfg.labelPrice ? `${kz.def.hiLabel} (${fmtP(high)})` : kz.def.hiLabel;
              const lot = cfg.labelPrice ? `${kz.def.loLabel} (${fmtP(low)})` : kz.def.loLabel;
              kz.hiLabel.unshift({ x: time, y: high, text: ht, style: cfg.labelRight ? 'left' : 'down', color: cfg.textColor, size: cfg.labelSize });
              kz.loLabel.unshift({ x: time, y: low, text: lot, style: cfg.labelRight ? 'left' : 'up', color: cfg.textColor, size: cfg.labelSize });
            }
          }
          // del_kz
          if (kz.box.length > maxDays) kz.box.pop();
          if (kz.ranges.length > Math.max(maxDays, cfg.rangeAvg + 1)) kz.ranges.pop();
          if (kz.hiLine.length > maxDays) {
            kz.hiLine.pop(); kz.loLine.pop(); kz.hiValid.pop(); kz.loValid.pop();
            if (cfg.showMidpoints) { kz.mdLine.pop(); kz.mdValid.pop(); }
          }
          if (kz.hiLabel.length > maxDays) { kz.hiLabel.pop(); kz.loLabel.pop(); }
        }

        // adjust_in_kz
        if (t && kz.box.length > 0) {
          const b0 = kz.box[0];
          b0.right = time;
          b0.top = Math.max(b0.top, high);
          b0.bottom = Math.min(b0.bottom, low);
          kz.rangeCurrent = b0.top - b0.bottom;
          const r0 = kz.ranges[0];
          r0.end = time;
          if (high > r0.high) { r0.high = high; r0.highTime = time; }
          if (low < r0.low) { r0.low = low; r0.lowTime = time; }

          if (cfg.showPivots && kz.hiLine.length > 0) {
            const h0 = kz.hiLine[0];
            h0.x2 = time;
            if (high > h0.y1) { h0.x1 = time; h0.y1 = high; h0.x2 = time; h0.y2 = high; }
            const l0 = kz.loLine[0];
            l0.x2 = time;
            if (low < l0.y1) { l0.x1 = time; l0.y1 = low; l0.x2 = time; l0.y2 = low; }
            if (cfg.showMidpoints && kz.mdLine.length > 0) {
              const m0 = kz.mdLine[0];
              const mid = (h0.y2 + l0.y2) / 2;
              m0.x1 = time; m0.x2 = time; m0.y1 = mid; m0.y2 = mid;
            }
          }
          if (cfg.showLabels && kz.hiLabel.length > 0) {
            const hl0 = kz.hiLabel[0];
            const ll0 = kz.loLabel[0];
            if (cfg.labelRight) { hl0.x = time; ll0.x = time; }
            if (high > hl0.y) {
              hl0.x = time; hl0.y = high;
              if (cfg.labelPrice) hl0.text = `${kz.def.hiLabel} (${fmtP(high)})`;
            }
            if (low < ll0.y) {
              ll0.x = time; ll0.y = low;
              if (cfg.labelPrice) ll0.text = `${kz.def.loLabel} (${fmtP(low)})`;
            }
          }
        }

        // adjust_out_kz
        const boxCount = kz.box.length;
        if (!t && boxCount > 0 && tPrev && kz.rangeCurrent !== null) {
          kz.rangeStore.unshift(kz.rangeCurrent);
          if (kz.rangeStore.length > cfg.rangeAvg) kz.rangeStore.pop();
        }
        if (cfg.showPivots && boxCount > 0) {
          const n = Math.min(boxCount, kz.hiLine.length);
          for (let i = 0; i < n; i++) {
            if (extCurrent && i !== 0) break;
            const hv = kz.hiValid[i];
            if (extPast || hv) {
              kz.hiLine[i].x2 = time;
              if (cfg.showLabels && cfg.labelRight && kz.hiLabel[i]) kz.hiLabel[i].x = time;
            }
            if (hv && high > kz.hiLine[i].y1) {
              if (cfg.useAlerts && i === 0) alerts.push({ time, message: `Broke ${kz.def.text} High` });
              kz.hiValid[i] = false;
              if (cfg.showLabels && cfg.labelRight && kz.hiLabel[i]) kz.hiLabel[i].style = 'down';
            } else if (tCo) kz.hiValid[i] = false;

            const lv = kz.loValid[i];
            if (extPast || lv) {
              kz.loLine[i].x2 = time;
              if (cfg.showLabels && cfg.labelRight && kz.loLabel[i]) kz.loLabel[i].x = time;
            }
            if (lv && low < kz.loLine[i].y1) {
              if (cfg.useAlerts && i === 0) alerts.push({ time, message: `Broke ${kz.def.text} Low` });
              kz.loValid[i] = false;
              if (cfg.showLabels && cfg.labelRight && kz.loLabel[i]) kz.loLabel[i].style = 'up';
            } else if (tCo) kz.loValid[i] = false;

            if (cfg.showMidpoints && !t && kz.mdLine[i]) {
              if (cfg.stopMidpoints ? kz.mdValid[i] : true) {
                const m = kz.mdLine[i];
                m.x2 = time;
                if (kz.mdValid[i] && low <= m.y1 && high >= m.y1) kz.mdValid[i] = false;
              }
            }
          }
        }
        kz.prevDay = day;
      }

      // ---------- dwm() ----------
      for (const tf of ['D', 'W', 'M'] as const) {
        const d = dwmDefs[tf];
        const n = info[tf];
        const st = { color: d.color, style: cfg.htfStyle, width: cfg.htfWidth };
        // separators
        if (d.separators && change[tf]) {
          sepLines[tf].unshift({ x: time, ...st });
          if (!cfg.sepUnlimited && sepLines[tf].length > maxDays) sepLines[tf].pop();
        }
        // open lines
        if (d.open) {
          const lns = openLines[tf];
          const lbs = openLabels[tf];
          if (lns.length > 0) { lns[0].x2 = time; lbs[0].x = time; }
          if (change[tf] && n.o !== null) {
            lns.unshift({ x1: time, y1: n.o, x2: time, y2: n.o, ...st });
            lbs.unshift({ x: time, y: n.o, text: `${tf} OPEN`, style: 'left', color: cfg.textColor, size: cfg.labelSize });
            if (!cfg.sepUnlimited && lns.length > maxDays) { lns.pop(); lbs.pop(); }
          }
        }
        // highs and lows
        if (d.highLow) {
          const h = hl[tf];
          if (h.hi.length > 0) { h.hi[0].x2 = time; h.lo[0].x2 = time; h.hiLbl[0].x = time; h.loLbl[0].x = time; }
          if (change[tf] && n.ph !== null && n.pl !== null) {
            h.hi.unshift({ x1: time, y1: n.ph, x2: time, y2: n.ph, ...st });
            h.lo.unshift({ x1: time, y1: n.pl, x2: time, y2: n.pl, ...st });
            h.hiLbl.unshift({ x: time, y: n.ph, text: `P${tf}H`, style: 'left', color: cfg.textColor, size: cfg.labelSize });
            h.loLbl.unshift({ x: time, y: n.pl, text: `P${tf}L`, style: 'left', color: cfg.textColor, size: cfg.labelSize });
            h.hitHigh = false; h.hitLow = false;
            if (!cfg.sepUnlimited && h.hi.length > maxDays) { h.hi.pop(); h.lo.pop(); h.hiLbl.pop(); h.loLbl.pop(); }
          }
          if (h.hi.length > 0 && cfg.alertHL) {
            if (!h.hitHigh && high > h.hi[0].y1) { h.hitHigh = true; alerts.push({ time, message: `Hit P${tf}H` }); }
            if (!h.hitLow && low < h.lo[0].y1) { h.hitLow = true; alerts.push({ time, message: `Hit P${tf}L` }); }
          }
        }
      }

      // ---------- vlines() ----------
      for (const v of tss) {
        const t = inSession(v.s, lt) !== null;
        if (t && !v.prev) v.lines.unshift({ x: time, color: v.def.color, style: cfg.vlStyle, width: cfg.vlWidth });
        if (!cfg.vUnlimited && v.lines.length > maxDays) v.lines.pop();
        v.prev = t;
      }

      // ---------- hz_lines() ----------
      for (const h of hzs) {
        const t = inSession(h.s, lt) !== null;
        if (t && !h.prev) {
          h.LN.unshift({ x1: time, y1: open, x2: time, y2: open, color: h.def.color, style: cfg.hzStyle, width: cfg.hzWidth });
          h.LB.unshift({ x: time, y: open, text: h.def.text, style: 'left', color: cfg.textColor, size: cfg.labelSize });
          h.CO.unshift(false);
          if (!cfg.openUnlimited && h.LN.length > maxDays) { h.LN.pop(); h.LB.pop(); h.CO.pop(); }
        }
        if (!t && h.CO.length > 0 && !h.CO[0]) {
          h.LN[0].x2 = time;
          h.LB[0].x = time;
          if (tCo) h.CO[0] = true;
        }
        h.prev = t;
      }
    }

    // ---------- Day of week labels ----------
    if (cfg.dowLabels && intraday) {
      const dt = cfg.dowXloc === 'Midday' ? time - 43200 : time;
      const dow = toLocal(dt).dow;
      if (prevDow !== null && dow !== prevDow) {
        const weekend = dow === 1 || dow === 7;
        if (!(weekend && cfg.dowHideWeekend)) out.dow.push({ x: time, text: dowNames[dow] });
      }
      prevDow = dow;
    }
  }

  // ---------- Uitvoer verzamelen ----------
  for (const kz of kzs) {
    out.boxes.push(...kz.box);
    out.lines.push(...kz.hiLine, ...kz.loLine);
    if (cfg.showMidpoints) out.lines.push(...kz.mdLine);
    out.labels.push(...kz.hiLabel, ...kz.loLabel);
    out.ranges.push(...kz.ranges);
  }
  for (const tf of ['D', 'W', 'M'] as const) {
    out.vlines.push(...sepLines[tf]);
    out.lines.push(...openLines[tf], ...hl[tf].hi, ...hl[tf].lo);
    out.labels.push(...openLabels[tf], ...hl[tf].hiLbl, ...hl[tf].loLbl);
  }
  for (const v of tss) out.vlines.push(...v.lines);
  for (const h of hzs) { out.lines.push(...h.LN); out.labels.push(...h.LB); }
  out.ranges.sort((a, b) => a.start - b.start);

  // ---------- Range tabel ----------
  if (cfg.showRange && tfOk && kzs.length > 0) {
    const lastLt = toLocal(bars[bars.length - 1].time);
    const sizes = kzs.map((k) => k.rangeStore.length).filter((n) => n > 0);
    const table: RangeTable = {
      pos: cfg.rangePos, size: cfg.rangeSize, showAvg: cfg.showRangeAvg,
      avgCount: sizes.length ? Math.min(...sizes) : null,
      rows: kzs.map((k) => ({
        name: k.def.text, color: boxColor(k.def.color), current: k.rangeCurrent,
        active: inSession(k.s, lastLt) !== null, avg: avg(k.rangeStore),
      })),
    };
    out.table = table;
  }
  out.alerts = alerts;
  return out;
}

export type { UTCTimestamp };
