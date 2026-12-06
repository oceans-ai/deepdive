export interface IFolder {
  children: IFolder[];
  doc: any;
  docId?: string;
  id?: number;
  name: string;
  path: string;
  breadcrumb: {
    name: string;
  };
}
