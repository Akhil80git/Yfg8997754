export type FrameMode = 'tab' | 'relay' | 'direct';
export type PreviewMode = 'mobile' | 'desktop';

export interface SiteItem {
  id: string;
  name: string;
  url: string;
  createdAt: number;
  mode?: FrameMode;
  previewMode?: PreviewMode;
}

export interface HistoryEntry {
  siteId: string;
  name: string;
  url: string;
  lastUrl: string;
  scrollY?: number;
  scrollPct?: number;
  pageTitle?: string;
  previewHeading?: string;
  previewSnippet?: string;
  previewBg?: string;
  previewText?: string;
  mode: FrameMode;
  visitedAt: number;
}
