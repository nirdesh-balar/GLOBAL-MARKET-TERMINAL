import type {Pane, Timeframe} from '../types';

export const intervalUnits = {m:'Minutes', h:'Hours', d:'Days', w:'Weeks', M:'Months'} as const;
export type IntervalUnit = keyof typeof intervalUnits;
export const limits = {m:59, h:23, d:6, w:4, M:6};
const nativeCrypto = ['3m','2h','8h','12h','3d'];

export function intervalCapability(frame:Timeframe, pane:Pane) {
  const count = Number.parseInt(frame, 10), unit = frame.slice(-1) as IntervalUnit;
  const crypto = pane.provider === 'hyperliquid';
  if (!/^[1-9][0-9]?[mhdwM]$/.test(frame) || count > limits[unit] || (unit === 'M' && 12 % count !== 0))
    return {error:'Choose a positive whole number within the unit limit. Month groups must divide a year.'};
  if (crypto ? nativeCrypto.includes(frame) : frame === '2m') return {source:frame};
  if (!crypto && unit === 'd') return {error:'Multi-day charts need a verified trading-day anchor for this market.'};
  if (!crypto && (unit === 'w' || unit === 'M') && !pane.calendar)
    return {error:'This instrument has no verified exchange calendar for multi-week or calendar-month bars.'};
  if (!crypto && (unit === 'm' || unit === 'h') && !pane.calendar &&
      !(['NSE','BSE','NASDAQ','NYSE'].includes(pane.exchange) && ['index','equity','etf'].includes(pane.kind)))
    return {error:'Verified exchange sessions and breaks are unavailable for this instrument.'};
  const source = unit === 'm' ? String([15,5,1].find(n => count % n === 0)) + 'm' : unit === 'h' ? '1h' : '1d';
  return {source};
}
