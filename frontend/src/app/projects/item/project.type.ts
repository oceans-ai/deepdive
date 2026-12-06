export type Project = {
  id: string;
  name: string;
  industry: string;
  inspectionDate?: string;
  people: {
    [key: string]: {
      role: string;
      readonly?: boolean;
      dailyReport?:boolean
    };
  };
  changedAt?: string;
  /** Set (to the user's id) when the user sees this inspection through their organisation role; see BackendService.withEffectiveMember. */
  viaOrganisation?: string;
  domain?: string;
  companyId?: string;
  createdDate?: any;
  assetId?: string;
  asset?: any;
  owner?: string;
  imageCount?: number;
  projectScope?: string;
  projectSummary: any;
  tilesUrl?: string;
  tileStatus?: string;
  alignModel?: boolean;
  camPosition?: any;
  model_zipfileUrl?: string;
  size?: number;
  objUrl?: string;
  gltfUrl?: [];
  executionTime: any;
  approxModelExecutionTime: number;
  mtlUrl?: string;
  texturedImage?: string;
  modelOptions?: any;
  isBaseLineModel?: boolean;
  cameraLens?: string;
  isAligned?:boolean;
  modelUploadFailed?:boolean;
  modelGenerateFailed?:boolean;
  projectType?:string;
  ownModel?:boolean;
  colorPalette?:string;
  rcFile?:string;
  alignStatus?:string;
  thermalColorConversionStatus?:string;
  anomalyDetectionStatus?:string;
  std_dev?:number;
  minTemperature?:number;
  maxTemperature?:number;
  linkImage_status?:string;
  inspectionType?:string;
  logFiles?:[],
  inspectionFile?:string;
  reportNumber?: number;

};