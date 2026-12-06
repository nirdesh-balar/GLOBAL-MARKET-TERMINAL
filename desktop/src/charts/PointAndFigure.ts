import {customSeriesDefaultOptions, type CustomSeriesOptions, type CustomSeriesWhitespaceData,
  type ICustomSeriesPaneRenderer, type ICustomSeriesPaneView, type PaneRendererCustomData,
  type PriceToCoordinateConverter, type Time} from 'lightweight-charts';
import {getCandleColors} from './appearance';
import type {PointAndFigurePoint} from './pointAndFigureProjection';

type Options = CustomSeriesOptions & {palette: ReturnType<typeof getCandleColors>};

export class PointAndFigure implements ICustomSeriesPaneView<Time, PointAndFigurePoint, Options>, ICustomSeriesPaneRenderer {
  private data?: PaneRendererCustomData<Time, PointAndFigurePoint>;
  private palette = getCandleColors(undefined, 'dark');
  renderer() { return this; }
  defaultOptions() { return {...customSeriesDefaultOptions, palette: this.palette}; }
  isWhitespace(point: PointAndFigurePoint | CustomSeriesWhitespaceData<Time>): point is CustomSeriesWhitespaceData<Time> {
    return !('boxes' in point);
  }
  priceValueBuilder(point: PointAndFigurePoint) {
    const first = point.boxes[0] ?? point.close;
    const last = point.boxes.at(-1) ?? point.close;
    return [Math.max(point.high, first, last), Math.min(point.low, first, last), point.close];
  }
  update(data: PaneRendererCustomData<Time, PointAndFigurePoint>, options: Options) {
    this.data = data;
    this.palette = options.palette;
  }
  draw(target: Parameters<ICustomSeriesPaneRenderer['draw']>[0], price: PriceToCoordinateConverter) {
    if (!this.data?.visibleRange) return;
    const {bars, visibleRange, barSpacing} = this.data;
    target.useMediaCoordinateSpace(({context}) => {
      for (let i = visibleRange.from; i < visibleRange.to; i++) {
        const {x, originalData: point} = bars[i];
        if (point.previousLevel === undefined) continue;
        let previous = price(point.previousLevel);
        context.strokeStyle = point.mark === 'X' ? this.palette.upColor : this.palette.downColor;
        for (const level of point.boxes) {
          const y = price(level);
          if (y != null && previous != null) {
            const radius = Math.min(8, barSpacing * 0.4, Math.abs(y - previous) * 0.4);
            context.lineWidth = Math.min(1.5, Math.max(0.25, radius / 2));
            context.beginPath();
            if (point.mark === 'X') {
              context.moveTo(x-radius,y-radius);
              context.lineTo(x+radius,y+radius);
              context.moveTo(x+radius,y-radius);
              context.lineTo(x-radius,y+radius);
            } else {
              context.arc(x,y,radius,0,2*Math.PI);
            }
            context.stroke();
          }
          previous = y;
        }
      }
    });
  }
  destroy() { this.data = undefined; }
}
