import { BehaviorSubject } from 'rxjs';

export interface Images {
  loading: boolean;
  value?: [
    {
      image?: HTMLImageElement;
      originalImage?: HTMLImageElement;
      doc: any;
    }
  ];
  error?: string;
}

export interface KonvaConfig {
  width?: number;
  height?: number;
  image?: HTMLImageElement;
  mediumImage?: HTMLImageElement;
  originalImage?:HTMLImageElement;
  x?: number;
  y?: number;
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  strokeScaleEnabled?: boolean;
  hitStrokeWidth?: number;
  offsetX?: number;
  offsetY?: number;
  text?: string;
  fontSize?: number;
  fontFamily?: string;
  fontStyle?: string;
  padding?: number;
  wrap?: string;
  lineHeight?: number;
  ellipsis?: boolean;
  points?: number[];
  closed?: boolean;
  dash?: number[];
  lineJoin?: string;
  listening?: boolean;
  opacity?:number;
  closedType?:string;
  radius?:number;
}

export interface TaggedArea {
  tag?: string;
  hasContext?: boolean;
  annotation?: any;
  config$: BehaviorSubject<KonvaConfig>;
  textConfig$: BehaviorSubject<KonvaConfig>;
  tag$?: BehaviorSubject<KonvaConfig>;
  label$?: BehaviorSubject<KonvaConfig>;
  tagsGroupConfig$?: BehaviorSubject<KonvaConfig>;
  removeConfig$?: BehaviorSubject<KonvaConfig>;
  removeConfigText$?: BehaviorSubject<KonvaConfig>;
  removeConfigRect$?: BehaviorSubject<KonvaConfig>;
  pointConfig$?: BehaviorSubject<KonvaConfig>;
  temperatureGroup?: any;
  closedType?:string
  isShow?:boolean;
}
