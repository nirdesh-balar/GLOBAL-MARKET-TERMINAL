import type {Drawing, DrawingParameters, FibLevel} from '../types';
import {validateLevels} from './codec';
import {parametersFor} from './registry';

export const presetKinds = ['trend', 'ray', 'extended', 'horizontal', 'horizontal_ray', 'vertical',
  'rectangle', 'circle', 'ellipse', 'triangle', 'fib_retracement', 'fib_extension'] as const;
type PresetKind = typeof presetKinds[number];
export const supportsPresets = (kind: Drawing['kind']): kind is PresetKind => presetKinds.some(k => k === kind);
export const isLevelTool = (kind: Drawing['kind']) => kind === 'fib_retracement' || kind === 'fib_extension';
export const hasPresetFill = (kind: Drawing['kind']) => isLevelTool(kind) || ['rectangle','circle','ellipse','triangle'].includes(kind);
type FibSettings = {levels: FibLevel[]; reverse: boolean; labels: boolean; extend_left: boolean; extend_right: boolean};
type Appearance = {color: string; width: Drawing['width']; dash: NonNullable<Drawing['dash']>; opacity: number; fill_opacity?: number; fib?: FibSettings};
export type DrawingPreset = {version: 1; id: string; name: string; kind: PresetKind; appearance: Appearance};
export const presetLimit = 32;

export function appearanceOf(d: Drawing): Appearance {
  const style: Appearance = {color:d.color, width:d.width, dash:d.dash ?? 'solid', opacity:d.opacity ?? 1};
  if (hasPresetFill(d.kind)) style.fill_opacity = d.fill_opacity ?? .08;
  if (isLevelTool(d.kind)) {
    const params: DrawingParameters = {...parametersFor(d.kind), ...d.params};
    style.fib = {levels:structuredClone(params.levels!), reverse:!!params.reverse, labels:!!params.labels,
      extend_left:!!params.extend_left, extend_right:!!params.extend_right};
  }
  return style;
}

// Only allowlisted fields cross instance boundaries. Never merge a stored object into a drawing.
export function presetPatch(d: Drawing, preset: DrawingPreset): Partial<Drawing> {
  if (preset.version !== 1 || !supportsPresets(d.kind) || d.kind !== preset.kind) throw Error('Incompatible drawing preset.');
  const a = preset.appearance;
  if (!a || Object.keys(a).some(k=>!['color','width','dash','opacity','fill_opacity','fib'].includes(k)) ||
      !/^#[0-9a-f]{6}$/i.test(a.color) || ![1,2,3,4].includes(a.width) || !['solid','dash','dot'].includes(a.dash) ||
      !unitOpacity(a.opacity)) throw Error('Invalid drawing appearance.');
  const patch: Partial<Drawing> = {color:a.color, width:a.width, dash:a.dash, opacity:a.opacity};
  if (hasPresetFill(d.kind)) {
    if (!unitOpacity(a.fill_opacity)) throw Error('Invalid fill opacity.');
    patch.fill_opacity = a.fill_opacity;
  } else if (a.fill_opacity != null) throw Error('Incompatible fill setting.');
  if (isLevelTool(d.kind)) {
    const f = a.fib;
    if (!f || Object.keys(f).some(k=>!['levels','reverse','labels','extend_left','extend_right'].includes(k)) ||
        [f.reverse,f.labels,f.extend_left,f.extend_right].some(v=>typeof v !== 'boolean')) throw Error('Invalid Fibonacci settings.');
    validateLevels(f.levels);
    patch.params = {...d.params,...f,levels:structuredClone(f.levels)};
  } else if (a.fib != null) throw Error('Incompatible Fibonacci settings.');
  return patch;
}

function unitOpacity(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

export function factoryAppearance(d: Drawing) {
  const defaults = {...d,color:'#86aaf9',width:2 as const,dash:'solid' as const,opacity:1,fill_opacity:.08,params:{}};
  if (!supportsPresets(d.kind)) throw Error('Unsupported appearance.');
  return presetPatch(d,{id:'factory',name:'Factory',kind:d.kind,version:1,appearance:appearanceOf(defaults)});
}

export function presetName(input: string, kind: PresetKind, presets: DrawingPreset[], except?: string) {
  const name = input.trim();
  if (!name || name.length > 64) throw Error('Enter a name of 1–64 characters.');
  if (presets.some(p=>p.kind===kind && p.id!==except && p.name.toLowerCase()===name.toLowerCase())) throw Error('This tool already has a preset with that name.');
  return name;
}
