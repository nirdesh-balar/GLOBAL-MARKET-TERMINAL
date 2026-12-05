import {customSeriesDefaultOptions, type CustomSeriesOptions, type CustomSeriesWhitespaceData,
  type ICustomSeriesPaneRenderer, type ICustomSeriesPaneView, type PaneRendererCustomData,
  type PriceToCoordinateConverter, type Time} from 'lightweight-charts';
import {getCandleColors} from './appearance';
import type {RenkoPoint} from './renkoProjection';

type Options = CustomSeriesOptions & {palette: ReturnType<typeof getCandleColors>};
type PaneData = PaneRendererCustomData<Time, RenkoPoint>;

export class Renko implements ICustomSeriesPaneView<Time, RenkoPoint, Options>, ICustomSeriesPaneRenderer {
  private data?: PaneData;
  private palette = getCandleColors(undefined, 'dark');
  renderer() { return this; }
  defaultOptions() { return {...customSeriesDefaultOptions, palette: this.palette}; }
  isWhitespace(point: RenkoPoint | CustomSeriesWhitespaceData<Time>): point is CustomSeriesWhitespaceData<Time> {
    return !('bricks' in point);
  }
  priceValueBuilder(point: RenkoPoint) {
    const first = point.bricks[0]?.open ?? point.open;
    const last = point.bricks.at(-1)?.close ?? point.close;
    return [Math.max(point.high, first, last), Math.min(point.low, first, last), point.close];
  }
  update(data: PaneData, options: Options) {
    this.data = data;
    this.palette = options.palette;
  }
  draw(target: Parameters<ICustomSeriesPaneRenderer['draw']>[0], price: PriceToCoordinateConverter) {
    if (!this.data?.visibleRange) return;
    const {bars, visibleRange, barSpacing} = this.data;
    target.useBitmapCoordinateSpace(({context, horizontalPixelRatio, verticalPixelRatio}) => {
      const width = Math.max(1, Math.round(barSpacing * horizontalPixelRatio * 0.82));
      for (let i = visibleRange.from; i < visibleRange.to; i++) {
        const {x, originalData} = bars[i];
        const left = Math.round(x * horizontalPixelRatio - width / 2);
        for (const brick of originalData.bricks) {
          const open = price(brick.open), close = price(brick.close);
          if (open == null || close == null) continue;
          const top = Math.round(Math.min(open, close) * verticalPixelRatio);
          const bottom = Math.round(Math.max(open, close) * verticalPixelRatio);
          context.fillStyle = brick.close > brick.open ? this.palette.upColor : this.palette.downColor;
          context.fillRect(left, top, width, Math.max(1, bottom - top - 1));
        }
      }
    });
  }
  destroy() { this.data = undefined; }
}
