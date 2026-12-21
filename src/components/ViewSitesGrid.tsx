import { memo, useDeferredValue, useMemo, useState } from 'react';
import { ExternalLink, Globe, Pencil, Search, Shield, X } from 'lucide-react';
import type { SiteItem } from '../types';
import { getDisplayHost, resolveSiteFrameTarget } from '../utils/url';
import { SiteFavicon } from './SiteFavicon';

interface ViewSitesGridProps {
  sites: SiteItem[];
  onOpenSite: (siteId: string) => void;
  onGoToEdit: () => void;
}

const INITIAL_RENDER_LIMIT = 90;

export const ViewSitesGrid = memo(function ViewSitesGrid({
  sites,
  onOpenSite,
  onGoToEdit,
}: ViewSitesGridProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [showAll, setShowAll] = useState(false);
  const deferredQuery = useDeferredValue(searchQuery);

  const indexedSites = useMemo(
    () =>
      sites.map((site) => ({
        site,
        host: getDisplayHost(site.url),
        activeMode: resolveSiteFrameTarget(site.url, site.mode).activeMode,
        searchBlob: `${site.name} ${site.url}`.toLowerCase(),
      })),
    [sites]
  );

  const filteredSites = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    if (!q) return indexedSites;
    return indexedSites.filter((item) => item.searchBlob.includes(q));
  }, [indexedSites, deferredQuery]);

  if (sites.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center p-6 bg-slate-50 dark:bg-slate-950">
        <div className="max-w-xs w-full text-center space-y-4">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300">
            <Globe className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h1 className="text-base font-semibold text-slate-900 dark:text-white">No websites yet</h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Tap Edit at the top to add a website or import deployed sites from GitHub.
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

  const visibleSites =
    showAll || deferredQuery.trim()
      ? filteredSites
      : filteredSites.slice(0, INITIAL_RENDER_LIMIT);
  const hiddenCount = filteredSites.length - visibleSites.length;

  return (
    <div className="flex-1 overflow-y-auto wd-scroll-gpu bg-slate-50 dark:bg-slate-950 p-4 sm:p-6">
      <div className="max-w-4xl mx-auto space-y-3">
        {sites.length > 8 && (
          <div className="flex items-center gap-2.5">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={`Search ${sites.length} sites…`}
                aria-label="Search websites"
                className="w-full h-10 pl-9 pr-9 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 transition-colors"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 w-7 h-7 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
              {filteredSites.length}
            </span>
          </div>
        )}

        {filteredSites.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-200">No matching websites</p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Try another name or domain keyword.
            </p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {visibleSites.map(({ site, host, activeMode }) => {
                const isTabMode = activeMode === 'tab';

                const cardInner = (
                  <>
                    <SiteFavicon url={site.url} name={site.name} size="md" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {site.name}
                      </p>
                      <p className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {host}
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
                        className="w-4 h-4 shrink-0 text-blue-500 dark:text-blue-400"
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
                  'wd-card-cv min-h-[68px] px-4 py-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-200 dark:hover:border-blue-700 hover:bg-blue-50/40 dark:hover:bg-slate-800/80 active:scale-[0.985] rounded-2xl flex items-center gap-3 text-left transition-colors transition-transform duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600';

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

            {hiddenCount > 0 && (
              <div className="pt-1 flex justify-center">
                <button
                  type="button"
                  onClick={() => setShowAll(true)}
                  className="min-h-[42px] px-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-200 dark:hover:border-blue-700 hover:bg-blue-50/40 dark:hover:bg-slate-800 text-sm font-medium text-slate-700 dark:text-slate-200 transition-colors"
                >
                  Show all {filteredSites.length} sites ({hiddenCount} more)
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
});
