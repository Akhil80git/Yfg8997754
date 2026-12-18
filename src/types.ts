export type FrameMode = 'tab' | 'relay' | 'direct';

export interface SiteItem {
  id: string;
  name: string;
  url: string;
  createdAt: number;
  mode?: FrameMode;
}
