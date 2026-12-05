import {customSeriesDefaultOptions, type CustomSeriesOptions, type CustomSeriesWhitespaceData,
  type ICustomSeriesPaneRenderer, type ICustomSeriesPaneView, type PaneRendererCustomData,
  type PriceToCoordinateConverter, type Time} from 'lightweight-charts';
import {getCandleColors} from './appearance';
import type {KagiPoint} from './kagiProjection';

type Options = CustomSeriesOptions & {palette: ReturnType<typeof getCandleColors>};

export class Kagi implements ICustomSeriesPaneView<Time, KagiPoint, Options>, ICustomSeriesPaneRenderer {
  private data?: PaneRendererCustomData<Time, KagiPoint>;
  private palette = getCandleColors(undefined, 'dark');
  renderer() { return this; }
  defaultOptions() { return {...customSeriesDefaultOptions, palette: this.palette}; }
  isWhitespace(point: KagiPoint | CustomSeriesWhitespaceData<Time>): point is CustomSeriesWhitespaceData<Time> {
    return !('strokes' in point);
  }
  priceValueBuilder(point: KagiPoint) {
    const start = point.link?.level ?? point.close;
    return [Math.max(start, point.high), Math.min(start, point.low), point.close];
  }
  update(data: PaneRendererCustomData<Time, KagiPoint>, options: Options) {
    this.data = data;
    this.palette = options.palette;
  }
  draw(target: Parameters<ICustomSeriesPaneRenderer['draw']>[0], price: PriceToCoordinateConverter) {
    if (!this.data?.visibleRange) return;
    const {bars, visibleRange} = this.data;
    target.useMediaCoordinateSpace(({context}) => {
      const line = (x1: number, y1: number, x2: number, y2: number, yang: boolean) => {
        context.lineWidth = yang ? 3 : 1;
        context.strokeStyle = yang ? this.palette.upColor : this.palette.downColor;
        context.beginPath();
        context.moveTo(x1, y1);
        context.lineTo(x2, y2);
        context.stroke();
      };
      // Include the entering link of the first bar just beyond the viewport.
      for (let i = Math.max(1, visibleRange.from); i < Math.min(bars.length, visibleRange.to + 1); i++) {
        const {x, originalData: {link, strokes}} = bars[i];
        if (!link) continue;
        const y = price(link.level);
        if (y != null) line(bars[i-1].x, y, x, y, link.yang);
        for (const stroke of strokes) {
          const from = price(stroke.from), to = price(stroke.to);
          if (from != null && to != null) line(x, from, x, to, stroke.yang);
        }
      }
    });
  }
  destroy() { this.data = undefined; }
}
