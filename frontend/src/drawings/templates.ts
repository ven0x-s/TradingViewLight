/*
 * Stijl templates per soort tekening, plus een standaard stijl per soort voor nieuwe tekeningen.
 * Bewaard in localStorage.
 */
import type { DrawKind, DrawStyle, Drawing, Template } from './types';

const LS_TPL = 'lwtv.templates';
const LS_DEF = 'lwtv.drawdefaults';

type TplMap = Partial<Record<DrawKind, Template[]>>;
type DefMap = Partial<Record<DrawKind, DrawStyle>>;

const read = <T>(k: string, d: T): T => {
  try { return { ...d, ...JSON.parse(localStorage.getItem(k) ?? '{}') }; } catch { return d; }
};

export const STYLE_KEYS = ['color', 'width', 'text', 'textH', 'textV', 'textSize', 'textColor', 'extendRight', 'fill'] as const;

export function styleOf(dr: Drawing): DrawStyle {
  const o: Record<string, unknown> = {};
  for (const k of STYLE_KEYS) {
    const v = (dr as unknown as Record<string, unknown>)[k];
    if (v !== undefined) o[k] = v;
  }
  return o as unknown as DrawStyle;
}

/** Zet een stijl op een tekening. Velden die de stijl niet heeft worden leeggemaakt (behalve kleur en dikte). */
export function applyStyle(dr: Drawing, st: DrawStyle): void {
  const t = dr as unknown as Record<string, unknown>;
  for (const k of STYLE_KEYS) {
    if (k === 'fill' && dr.kind !== 'rect') continue;
    if (k === 'extendRight' && dr.kind !== 'rect' && dr.kind !== 'trend') continue;
    const v = (st as unknown as Record<string, unknown>)[k];
    if (v !== undefined) t[k] = v;
    else if (k !== 'color' && k !== 'width' && k !== 'fill') delete t[k];
  }
}

export const templates = {
  list(kind: DrawKind): Template[] { return read<TplMap>(LS_TPL, {})[kind] ?? []; },
  save(kind: DrawKind, name: string, style: DrawStyle) {
    const all = read<TplMap>(LS_TPL, {});
    const l = (all[kind] ?? []).filter(t => t.name !== name);
    l.push({ name, style });
    l.sort((a, b) => a.name.localeCompare(b.name));
    all[kind] = l;
    localStorage.setItem(LS_TPL, JSON.stringify(all));
  },
  remove(kind: DrawKind, name: string) {
    const all = read<TplMap>(LS_TPL, {});
    all[kind] = (all[kind] ?? []).filter(t => t.name !== name);
    localStorage.setItem(LS_TPL, JSON.stringify(all));
  },
  getDefault(kind: DrawKind): DrawStyle | null { return read<DefMap>(LS_DEF, {})[kind] ?? null; },
  setDefault(kind: DrawKind, style: DrawStyle | null) {
    const all = read<DefMap>(LS_DEF, {});
    if (style) all[kind] = style; else delete all[kind];
    localStorage.setItem(LS_DEF, JSON.stringify(all));
  },
};
