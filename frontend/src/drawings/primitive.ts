/*
 * Lightweight Charts v5 series primitive: tekent de tekenobjecten bovenop de candles
 * en zet prijslabels op de prijsas. De manager levert de paint functie.
 */
import type {
  IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesPrimitive, ISeriesPrimitiveAxisView,
  PrimitiveHoveredItem, PrimitivePaneViewZOrder, SeriesAttachedParameter, Time,
} from 'lightweight-charts';

interface MediaScope { context: CanvasRenderingContext2D; mediaSize: { width: number; height: number } }
interface Target { useMediaCoordinateSpace<T>(f: (s: MediaScope) => T): T }

export interface AxisLabel { y: number; text: string; color: string }

export interface PaintHost {
  paint(ctx: CanvasRenderingContext2D, width: number, height: number): void;
  axisLabels(): AxisLabel[];
  hoverCursor(x: number, y: number): string | null;
}

class Renderer implements IPrimitivePaneRenderer {
  constructor(private readonly host: PaintHost) {}
  draw(target: Target): void {
    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      context.save();
      this.host.paint(context, mediaSize.width, mediaSize.height);
      context.restore();
    });
  }
}

class PaneView implements IPrimitivePaneView {
  private readonly r: Renderer;
  constructor(host: PaintHost) { this.r = new Renderer(host); }
  zOrder(): PrimitivePaneViewZOrder { return 'top'; }
  renderer(): IPrimitivePaneRenderer { return this.r; }
}

class AxisView implements ISeriesPrimitiveAxisView {
  constructor(private readonly l: AxisLabel) {}
  coordinate(): number { return this.l.y; }
  text(): string { return this.l.text; }
  textColor(): string { return '#ffffff'; }
  backColor(): string { return this.l.color; }
  visible(): boolean { return true; }
  tickVisible(): boolean { return true; }
}

export class DrawingsPrimitive implements ISeriesPrimitive<Time> {
  private readonly views: PaneView[];
  private axis: AxisView[] = [];
  private requestUpdate: (() => void) | null = null;

  constructor(private readonly host: PaintHost) { this.views = [new PaneView(host)]; }

  attached(p: SeriesAttachedParameter<Time>): void { this.requestUpdate = p.requestUpdate; }
  detached(): void { this.requestUpdate = null; }
  update(): void { this.requestUpdate?.(); }

  updateAllViews(): void { this.axis = this.host.axisLabels().map(l => new AxisView(l)); }
  paneViews(): readonly IPrimitivePaneView[] { return this.views; }
  priceAxisViews(): readonly ISeriesPrimitiveAxisView[] { return this.axis; }
  hitTest(x: number, y: number): PrimitiveHoveredItem | null {
    const c = this.host.hoverCursor(x, y);
    return c ? { externalId: 'lwtv-drawing', zOrder: 'top', cursorStyle: c } : null;
  }
}
