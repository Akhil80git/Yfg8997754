export type FrameMode = 'tab' | 'relay' | 'direct';

export interface SiteItem {
  id: string;
  name: string;
  url: string;
  createdAt: number;
  mode?: FrameMode;
}

export interface HistoryEntry {
  siteId: string;
  name: string;
  url: string;
  lastUrl: string;
  scrollY?: number;
  mode: FrameMode;
  visitedAt: number;
}
