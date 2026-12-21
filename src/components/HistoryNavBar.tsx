import { memo, useEffect, useRef, type RefObject } from 'react';
import { ExternalLink, History, Trash2, X } from 'lucide-react';
import type { HistoryEntry } from '../types';
import { SiteFavicon } from './SiteFavicon';

interface HistoryNavBarProps {
  entries: HistoryEntry[];
  activeSiteId: string | null;
  scrollContainerRef?: RefObject<HTMLDivElement | null>;
  onSelectEntry: (entry: HistoryEntry) => void;
  onRemoveEntry: (siteId: string) => void;
  onClearHistory: () => void;
}

export const HistoryNavBar = memo(function HistoryNavBar({
  entries,
  activeSiteId,
  scrollContainerRef,
  onSelectEntry,
  onRemoveEntry,
  onClearHistory,
}: HistoryNavBarProps) {
  const itemRefs = useRef<Record<string, HTMLDivElement | null>>({});

  // Keep the active tab scrolled into view on rapid switching
  useEffect(() => {
    if (!activeSiteId) return;
    const node = itemRefs.current[activeSiteId];
    if (!node) return;
    const raf = requestAnimationFrame(() => {
      node.scrollIntoView({ behavior: 'auto', inline: 'nearest', block: 'nearest' });
    });
    return () => cancelAnimationFrame(raf);
  }, [activeSiteId]);

  return (
    <nav
      aria-label="Recent sites switcher"
      className="shrink-0 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 z-20"
    >
      <div
        ref={scrollContainerRef}
        className="h-11 px-2.5 sm:px-4 flex items-center gap-1.5 overflow-x-auto overflow-y-hidden wd-scroll-gpu [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {entries.length === 0 ? (
          <div className="flex items-center gap-1.5 text-xs text-slate-400 whitespace-nowrap select-none">
            <History className="w-3.5 h-3.5 shrink-0" />
            <span>Opened sites appear here for instant switching</span>
          </div>
        ) : (
          <>
            <History
              aria-hidden="true"
              className="w-3.5 h-3.5 text-slate-400 shrink-0 mr-0.5"
            />

            {entries.map((entry) => {
              const targetHref = entry.lastUrl || entry.url;
              const isCurrent = entry.siteId === activeSiteId;
              const isTabMode = entry.mode === 'tab';

              const chipContent = (
                <>
                  <SiteFavicon url={entry.url} name={entry.name} size="xs" />
                  <span className="max-w-[116px] truncate text-xs font-medium leading-none">
                    {entry.name}
                  </span>
                  {isTabMode && (
                    <ExternalLink
                      aria-hidden="true"
                      className="w-3 h-3 shrink-0 opacity-60"
                    />
                  )}
                </>
              );

              return (
                <div
                  key={entry.siteId}
                  ref={(el) => {
                    itemRefs.current[entry.siteId] = el;
                  }}
                  className={`shrink-0 h-8 inline-flex items-center rounded-lg border transition-colors ${
                    isCurrent
                      ? 'bg-blue-50 dark:bg-blue-950/70 border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300'
                      : 'bg-slate-50 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {isTabMode ? (
                    <a
                      href={targetHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => onSelectEntry(entry)}
                      title={`Open ${entry.name} in browser tab`}
                      className="h-full pl-2 pr-1 inline-flex items-center gap-1.5 whitespace-nowrap rounded-l-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                    >
                      {chipContent}
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onSelectEntry(entry)}
                      aria-current={isCurrent ? 'page' : undefined}
                      title={`Switch to ${entry.name}`}
                      className="h-full pl-2 pr-1 inline-flex items-center gap-1.5 whitespace-nowrap rounded-l-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                    >
                      {chipContent}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => onRemoveEntry(entry.siteId)}
                    aria-label={`Remove ${entry.name} from history`}
                    title={`Close ${entry.name}`}
                    className={`h-full w-6 shrink-0 inline-flex items-center justify-center rounded-r-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                      isCurrent
                        ? 'text-blue-500 dark:text-blue-300 hover:text-blue-800 dark:hover:text-blue-100 hover:bg-blue-100 dark:hover:bg-blue-900/60'
                        : 'text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50'
                    }`}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}

            {entries.length > 1 && (
              <button
                type="button"
                onClick={onClearHistory}
                aria-label="Clear history"
                title="Clear all history"
                className="shrink-0 h-8 px-2.5 ml-0.5 inline-flex items-center gap-1 rounded-lg text-xs font-medium text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                <span>Clear</span>
              </button>
            )}
          </>
        )}
      </div>
    </nav>
  );
});
