export interface IProject {
    changedAt?: string;
    deletedBy?: string;
    deletedDate?: string;
    id?: string;
    owner?: string;
    imageCount?: number;
    name: string;
    industry: string;
    people: {
        [key: string]: {
          role: string;
          readonly?: boolean;
        };
      };
      createdDate?:string
}
