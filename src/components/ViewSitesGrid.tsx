import { ExternalLink, Globe, Pencil, Shield } from 'lucide-react';
import type { SiteItem } from '../types';
import { getDisplayHost, resolveSiteFrameTarget } from '../utils/url';
import { SiteFavicon } from './SiteFavicon';

interface ViewSitesGridProps {
  sites: SiteItem[];
  onOpenSite: (siteId: string) => void;
  onGoToEdit: () => void;
}

export function ViewSitesGrid({
  sites,
  onOpenSite,
  onGoToEdit,
}: ViewSitesGridProps) {
  if (sites.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center p-6 bg-slate-50">
        <div className="max-w-xs w-full text-center space-y-4">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-white border border-slate-200 flex items-center justify-center text-slate-600">
            <Globe className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h1 className="text-base font-semibold text-slate-900">No websites yet</h1>
            <p className="text-sm text-slate-500">
              Tap Edit at the top to add your first website.
            </p>
          </div>
          <button
            type="button"
            onClick={onGoToEdit}
            className="min-h-[44px] px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
          >
            <Pencil className="w-4 h-4" />
            <span>Add Website</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto bg-slate-50 p-4 sm:p-6">
      <div className="max-w-4xl mx-auto">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {sites.map((site) => {
            const { activeMode } = resolveSiteFrameTarget(site.url, site.mode);
            const isTabMode = activeMode === 'tab';

            const cardInner = (
              <>
                <SiteFavicon url={site.url} name={site.name} size="md" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-slate-900 truncate">
                    {site.name}
                  </p>
                  <p className="text-xs font-mono text-slate-500 truncate mt-0.5">
                    {getDisplayHost(site.url)}
                  </p>
                </div>
                {isTabMode ? (
                  <ExternalLink
                    aria-hidden="true"
                    className="w-4 h-4 shrink-0 text-slate-400"
                  />
                ) : activeMode === 'relay' ? (
                  <Shield
                    aria-hidden="true"
                    className="w-4 h-4 shrink-0 text-blue-500"
                  />
                ) : (
                  <Globe
                    aria-hidden="true"
                    className="w-4 h-4 shrink-0 text-slate-400"
                  />
                )}
              </>
            );

            const className =
              'min-h-[68px] px-4 py-3 bg-white border border-slate-200 hover:border-blue-200 hover:bg-blue-50/40 active:scale-[0.99] rounded-2xl flex items-center gap-3 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600';

            return isTabMode ? (
              <a
                key={site.id}
                href={site.url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => onOpenSite(site.id)}
                className={className}
              >
                {cardInner}
              </a>
            ) : (
              <button
                key={site.id}
                type="button"
                onClick={() => onOpenSite(site.id)}
                className={className}
              >
                {cardInner}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
