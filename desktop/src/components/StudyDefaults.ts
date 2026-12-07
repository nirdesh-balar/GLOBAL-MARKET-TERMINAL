import {createContext} from 'react';
import type {Workspace,IndicatorConfig,VolumeSettings} from '../types';
export const StudyDefaults=createContext<{
  indicators:NonNullable<Workspace['indicator_defaults']>;
  volume?:VolumeSettings|null;
  saveIndicator:(value:IndicatorConfig)=>void;
  saveVolume:(value:VolumeSettings)=>void;
}>({indicators:{},saveIndicator:()=>{},saveVolume:()=>{}});
