import {customSeriesDefaultOptions, type CustomSeriesOptions, type CustomSeriesWhitespaceData,
  type ICustomSeriesPaneRenderer, type ICustomSeriesPaneView, type PaneRendererCustomData,
  type PriceToCoordinateConverter, type Time} from 'lightweight-charts';
import {getCandleColors} from './appearance';
import type {RangeBar, RangePoint} from './rangeBarsProjection';

type Options = CustomSeriesOptions & {palette: ReturnType<typeof getCandleColors>};

export class RangeBars implements ICustomSeriesPaneView<Time, RangePoint, Options>, ICustomSeriesPaneRenderer {
  private data?: PaneRendererCustomData<Time, RangePoint>;
  private palette = getCandleColors(undefined,'dark');
  renderer() { return this; }
  defaultOptions() { return {...customSeriesDefaultOptions,palette:this.palette}; }
  isWhitespace(point:RangePoint|CustomSeriesWhitespaceData<Time>):point is CustomSeriesWhitespaceData<Time> {
    return !('completedBars' in point);
  }
  priceValueBuilder(point:RangePoint) {
    let high=Math.max(point.high,point.workingBar?.high??point.high);
    let low=Math.min(point.low,point.workingBar?.low??point.low);
    for (const bar of point.completedBars) {
      high=Math.max(high,bar.high);
      low=Math.min(low,bar.low);
    }
    return [high,low,point.close];
  }
  update(data:PaneRendererCustomData<Time,RangePoint>, options:Options) {
    this.data=data;
    this.palette=options.palette;
  }
  draw(target:Parameters<ICustomSeriesPaneRenderer['draw']>[0], price:PriceToCoordinateConverter) {
    if (!this.data?.visibleRange) return;
    const {bars,barSpacing,visibleRange}=this.data;
    target.useMediaCoordinateSpace(({context})=>{
      const drawBar=(bar:RangeBar,x:number,width:number,working:boolean)=>{
        const [o,h,l,c]=[bar.open,bar.high,bar.low,bar.close].map(price);
        if (o==null||h==null||l==null||c==null) return;
        const color=bar.close>=bar.open?this.palette.upColor:this.palette.downColor;
        context.strokeStyle=context.fillStyle=color;
        context.lineWidth=Math.min(1,width);
        context.globalAlpha=working?0.65:1;
        context.setLineDash(working?[2,2]:[]);
        context.beginPath();
        context.moveTo(x,h);
        context.lineTo(x,l);
        context.stroke();
        const top=Math.min(o,c), height=Math.max(1,Math.abs(o-c));
        if (working) context.strokeRect(x-width/2,top,width,height);
        else context.fillRect(x-width/2,top,width,height);
      };
      context.save();
      for (let i=visibleRange.from;i<visibleRange.to;i++) {
        const {x,originalData:{completedBars,workingBar}}=bars[i];
        // A flat successor at an exact threshold occupies no extra slot.
        const showWorking=workingBar && (workingBar.high!==workingBar.low || !completedBars.length);
        const slots=completedBars.length+Number(Boolean(showWorking));
        if (!slots) continue;
        const groupWidth=barSpacing*0.84, slot=groupWidth/slots;
        const center=(j:number)=>x-groupWidth/2+(j+0.5)*slot;
        for (const [j,bar] of completedBars.entries()) drawBar(bar,center(j),slot*0.8,false);
        if (showWorking) drawBar(workingBar,center(completedBars.length),slot*0.8,true);
      }
      context.restore();
    });
  }
  destroy() { this.data=undefined; }
}
