import { memo, useDeferredValue, useMemo, useState } from 'react';
import { ExternalLink, Search, X } from 'lucide-react';
import type { SiteItem } from '../types';
import { resolveSiteFrameTarget } from '../utils/url';
import { SiteFavicon } from './SiteFavicon';

interface DesktopSiteSidebarProps {
  sites: SiteItem[];
  activeSiteId: string | null;
  onOpenSite: (siteId: string) => void;
}

const INITIAL_SIDEBAR_LIMIT = 120;

export const DesktopSiteSidebar = memo(function DesktopSiteSidebar({
  sites,
  activeSiteId,
  onOpenSite,
}: DesktopSiteSidebarProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [showAll, setShowAll] = useState(false);
  const deferredQuery = useDeferredValue(searchQuery);

  const indexedSites = useMemo(
    () =>
      sites.map((site) => ({
        site,
        activeMode: resolveSiteFrameTarget(site.url, site.mode).activeMode,
        lowerName: site.name.toLowerCase(),
      })),
    [sites]
  );

  const filteredSites = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    if (!q) return indexedSites;
    return indexedSites.filter((item) => item.lowerName.includes(q));
  }, [indexedSites, deferredQuery]);

  const visibleSites =
    showAll || deferredQuery.trim()
      ? filteredSites
      : filteredSites.slice(0, INITIAL_SIDEBAR_LIMIT);
  const hiddenCount = filteredSites.length - visibleSites.length;

  return (
    <aside
      aria-label="All sites"
      className="hidden md:flex md:flex-col w-56 lg:w-64 shrink-0 bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 min-h-0 overflow-hidden z-20"
    >
      <div className="shrink-0 px-3 py-2.5 border-b border-slate-100 dark:border-slate-800 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Sites
          </span>
          <span className="text-[11px] font-medium text-slate-400 dark:text-slate-500 tabular-nums">
            {filteredSites.length}
          </span>
        </div>

        {sites.length > 8 && (
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Find site…"
              aria-label="Search sites in sidebar"
              className="w-full h-8 pl-8 pr-7 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:bg-white dark:focus:bg-slate-800 focus:border-blue-600 transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear sidebar search"
                className="absolute right-1 top-1/2 -translate-y-1/2 w-6 h-6 inline-flex items-center justify-center rounded-md text-slate-400 hover:text-slate-700"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        )}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto wd-scroll-gpu p-1.5 space-y-0.5">
        {sites.length === 0 ? (
          <p className="px-2.5 py-6 text-xs text-center text-slate-400">
            No sites yet
          </p>
        ) : filteredSites.length === 0 ? (
          <p className="px-2.5 py-6 text-xs text-center text-slate-400">
            No matching sites
          </p>
        ) : (
          <>
            {visibleSites.map(({ site, activeMode }) => {
              const isActive = site.id === activeSiteId;
              const isTabMode = activeMode === 'tab';

              const rowClass = `wd-card-cv w-full min-h-[38px] px-2.5 py-1.5 rounded-lg flex items-center gap-2.5 text-left transition-colors duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                isActive
                  ? 'bg-blue-50 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 font-semibold'
                  : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white font-medium'
              }`;

              const inner = (
                <>
                  <SiteFavicon url={site.url} name={site.name} size="xs" />
                  <span className="text-xs truncate flex-1">{site.name}</span>
                  {isTabMode && (
                    <ExternalLink
                      aria-hidden="true"
                      className="w-3 h-3 shrink-0 text-slate-400"
                    />
                  )}
                </>
              );

              return isTabMode ? (
                <a
                  key={site.id}
                  href={site.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => onOpenSite(site.id)}
                  title={site.name}
                  className={rowClass}
                >
                  {inner}
                </a>
              ) : (
                <button
                  key={site.id}
                  type="button"
                  onClick={() => onOpenSite(site.id)}
                  aria-current={isActive ? 'page' : undefined}
                  title={site.name}
                  className={rowClass}
                >
                  {inner}
                </button>
              );
            })}

            {hiddenCount > 0 && (
              <button
                type="button"
                onClick={() => setShowAll(true)}
                className="w-full min-h-[34px] mt-1 px-2.5 rounded-lg text-xs font-medium text-blue-600 hover:bg-blue-50 transition-colors"
              >
                Show all ({hiddenCount} more)
              </button>
            )}
          </>
        )}
      </div>
    </aside>
  );
});
