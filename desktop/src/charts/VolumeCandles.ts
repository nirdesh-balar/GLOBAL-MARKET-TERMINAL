import {customSeriesDefaultOptions, type CustomData, type CustomSeriesOptions,
  type CustomSeriesWhitespaceData, type ICustomSeriesPaneRenderer, type ICustomSeriesPaneView,
  type PaneRendererCustomData, type PriceToCoordinateConverter, type Time} from 'lightweight-charts';
import {getCandleColors} from './appearance';

interface VolumePoint extends CustomData {
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number | null;
}

type Options = CustomSeriesOptions & {palette: ReturnType<typeof getCandleColors>};
type PaneData = PaneRendererCustomData<Time, VolumePoint>;

function widthFraction(bars: PaneData['bars'], index: number): number | null {
  const volume = bars[index].originalData.volume;
  if (volume == null || !Number.isFinite(volume) || volume < 0) return null;
  let maximum = 0;
  for (let i = Math.max(0, index - 19); i <= index; i++) {
    const value = bars[i].originalData.volume;
    if (value != null && Number.isFinite(value) && value > maximum) maximum = value;
  }
  return 0.18 + 0.67 * (maximum > 0 ? volume / maximum : 0);
}

export class VolumeCandles implements ICustomSeriesPaneView<Time, VolumePoint, Options>, ICustomSeriesPaneRenderer {
  private data?: PaneData;
  private palette = getCandleColors(undefined, 'dark');

  defaultOptions() { return {...customSeriesDefaultOptions, palette: this.palette}; }
  renderer() { return this; }
  priceValueBuilder(point: VolumePoint) { return [point.high, point.low, point.close]; }
  isWhitespace(point: VolumePoint | CustomSeriesWhitespaceData<Time>): point is CustomSeriesWhitespaceData<Time> {
    return !('open' in point && [point.open, point.high, point.low, point.close].every(Number.isFinite));
  }
  update(data: PaneData, options: Options) {
    this.data = data;
    this.palette = options.palette;
  }
  draw(target: Parameters<ICustomSeriesPaneRenderer['draw']>[0], price: PriceToCoordinateConverter) {
    const data = this.data;
    if (!data || !data.visibleRange) return;
    const {bars, barSpacing, visibleRange} = data;
    target.useBitmapCoordinateSpace(({context, horizontalPixelRatio, verticalPixelRatio}) => {
      const slot = barSpacing * horizontalPixelRatio;
      const limit = 0.85 * slot;
      const stem = Math.min(limit, Math.max(1, Math.floor(horizontalPixelRatio)));
      for (let i = visibleRange.from; i < visibleRange.to; i++) {
        const {x, originalData: candle} = bars[i];
        const center = x * horizontalPixelRatio;
        const high = price(candle.high), low = price(candle.low);
        const open = price(candle.open), close = price(candle.close);
        if (high === null || low === null || open === null || close === null) continue;
        const y = (coordinate: number) => Math.round(coordinate * verticalPixelRatio);
        const up = candle.close >= candle.open;
        const colors = this.palette;
        context.fillStyle = up ? colors.wickUpColor : colors.wickDownColor;
        context.fillRect(center - stem / 2, Math.min(y(high), y(low)), stem, Math.abs(y(high) - y(low)) + 1);
        const fraction = widthFraction(bars, i);
        const fill = up ? colors.upColor : colors.downColor;
        context.fillStyle = fill;
        if (fraction === null) {
          const tick = Math.min(limit / 2, Math.max(stem, slot * 0.25));
          context.fillRect(center - tick, y(open), tick, 1);
          context.fillRect(center, y(close), tick, 1);
          continue;
        }
        const width = Math.min(limit, Math.max(1, slot * fraction));
        const left = center - width / 2;
        const top = Math.min(y(open), y(close));
        const height = Math.abs(y(close) - y(open)) + 1;
        if (colors.borders && width > 2 * stem && height > 2 * stem) {
          context.fillStyle = up ? colors.borderUpColor : colors.borderDownColor;
          context.fillRect(left, top, width, height);
          context.fillStyle = fill;
          context.fillRect(left + stem, top + stem, width - 2 * stem, height - 2 * stem);
        } else {
          context.fillRect(left, top, width, height);
        }
      }
    });
  }
  destroy() { this.data = undefined; }
}
