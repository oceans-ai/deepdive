export interface IImage {
  fileUrl: string;
  folderPath: string;
  groupIds: string[];
  id: string;
  mediumFileUrl: string;
  projectId: string;
  thumbFileUrl: string;
  isShowed?: boolean;
  isClicked?: boolean;
  deletedDate: string;
  deletedBy: string;
  deleted?: boolean
  checked?:boolean;
  fileName?:string;
  type?:string;
}
