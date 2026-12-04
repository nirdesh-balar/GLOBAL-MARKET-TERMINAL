import {customSeriesDefaultOptions, type CustomData, type CustomSeriesOptions,
  type CustomSeriesWhitespaceData, type ICustomSeriesPaneView, type ICustomSeriesPaneRenderer,
  type PaneRendererCustomData, type PriceToCoordinateConverter, type Time} from 'lightweight-charts';

interface HlcPoint extends CustomData { high:number; low:number; close:number }
type Vertex = {x:number; high:number; low:number; close:number};

function paintSegment(ctx:CanvasRenderingContext2D, points:Vertex[], color:string) {
  if (!points.length) return;
  const first=points[0];
  ctx.fillStyle=color;
  ctx.strokeStyle=color;
  ctx.globalAlpha=0.25;
  if (points.length===1) {
    ctx.fillRect(first.x-1,first.high,2,Math.max(1,first.low-first.high));
  } else {
    ctx.beginPath();
    ctx.moveTo(first.x,first.high);
    for (let i=1;i<points.length;i++) ctx.lineTo(points[i].x,points[i].high);
    for (let i=points.length-1;i>=0;i--) ctx.lineTo(points[i].x,points[i].low);
    ctx.closePath();
    ctx.fill();
  }
  ctx.globalAlpha=1;
  ctx.lineWidth=2;
  ctx.lineJoin='round';
  ctx.beginPath();
  ctx.moveTo(first.x,first.close);
  if (points.length===1) ctx.fillRect(first.x-1,first.close-1,2,2);
  for (let i=1;i<points.length;i++) ctx.lineTo(points[i].x,points[i].close);
  ctx.stroke();
}

/** A single price-scale owner. The chart supplies the active scale's price converter. */
export class HlcArea implements ICustomSeriesPaneView<Time,HlcPoint>, ICustomSeriesPaneRenderer {
  private data?:PaneRendererCustomData<Time,HlcPoint>;
  private color=customSeriesDefaultOptions.color;
  renderer() { return this; }
  defaultOptions() { return customSeriesDefaultOptions; }
  priceValueBuilder(point:HlcPoint) { return [point.high,point.low,point.close]; }
  isWhitespace(point:HlcPoint|CustomSeriesWhitespaceData<Time>):point is CustomSeriesWhitespaceData<Time> {
    return !('close' in point && Number.isFinite(point.close) && Number.isFinite(point.high) && Number.isFinite(point.low));
  }
  update(data:PaneRendererCustomData<Time,HlcPoint>, options:CustomSeriesOptions) {
    this.data=data;
    this.color=options.color;
  }
  draw(target:Parameters<ICustomSeriesPaneRenderer['draw']>[0], price:PriceToCoordinateConverter) {
    const data=this.data;
    if (!data?.visibleRange || data.visibleRange.from >= data.visibleRange.to) return;
    const {bars,visibleRange,barSpacing}=data;
    const firstVisible=bars[visibleRange.from];
    target.useMediaCoordinateSpace(({context})=>{
      let segment:Vertex[]=[];
      let lastIndex:number|undefined;
      // Include the neighbours for interpolation at the clipped viewport edges.
      context.save();
      for (let i=Math.max(0,visibleRange.from-1);i<Math.min(bars.length,visibleRange.to+1);i++) {
        const {time,originalData}=bars[i];
        // Offscreen bar coordinates may be unset or left over from an earlier pan.
        const x=i<visibleRange.from || i>=visibleRange.to
          ? firstVisible.x+(time-firstVisible.time)*barSpacing : bars[i].x;
        if (lastIndex!==undefined && time!==lastIndex+1) {
          paintSegment(context,segment,this.color);
          segment=[];
        }
        lastIndex=time;
        const high=price(originalData.high),low=price(originalData.low),close=price(originalData.close);
        if (high===null || low===null || close===null) {
          paintSegment(context,segment,this.color);
          segment=[];
        } else segment.push({x,high,low,close});
      }
      paintSegment(context,segment,this.color);
      context.restore();
    });
  }
  destroy() { this.data=undefined; }
}
