import { useEffect } from 'react';
import { Clock, ExternalLink, Globe, Shield, Trash2, X } from 'lucide-react';
import type { HistoryEntry } from '../types';
import { getDisplayHost } from '../utils/url';
import { SiteFavicon } from './SiteFavicon';

interface HistorySheetProps {
  isOpen: boolean;
  onClose: () => void;
  entries: HistoryEntry[];
  activeSiteId: string | null;
  mountedIds: string[];
  onResumeEntry: (entry: HistoryEntry) => void;
  onRemoveEntry: (siteId: string) => void;
  onClearHistory: () => void;
}

function formatRelativeTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

function formatDisplayPath(urlStr: string): string {
  try {
    const parsed = new URL(urlStr);
    const host = parsed.hostname.replace(/^www\./i, '');
    const path = parsed.pathname === '/' ? '' : parsed.pathname;
    return `${host}${path}`;
  } catch {
    return getDisplayHost(urlStr);
  }
}

export function HistorySheet({
  isOpen,
  onClose,
  entries,
  activeSiteId,
  mountedIds,
  onResumeEntry,
  onRemoveEntry,
  onClearHistory,
}: HistorySheetProps) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  if (!isOpen) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Recent sites history"
    >
      {/* Backdrop */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className="absolute inset-0 bg-slate-950/40 backdrop-blur-[2px]"
      />

      {/* Sheet Panel */}
      <div className="relative z-10 w-full max-w-md max-h-[78dvh] flex flex-col bg-white rounded-t-3xl sm:rounded-3xl border border-slate-200 shadow-2xl overflow-hidden pb-[env(safe-area-inset-bottom)]">
        {/* Handle bar on mobile */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-1">
          <div className="w-10 h-1 rounded-full bg-slate-200" />
        </div>

        {/* Header */}
        <div className="shrink-0 flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-100">
          <div className="flex items-center gap-2 min-w-0">
            <Clock className="w-4 h-4 text-blue-600 shrink-0" />
            <h2 className="text-sm font-semibold text-slate-900 truncate">
              Recent Sites
            </h2>
            {entries.length > 0 && (
              <span className="text-xs text-slate-400 tabular-nums">
                ({entries.length})
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {entries.length > 0 && (
              <button
                type="button"
                onClick={onClearHistory}
                className="min-h-[36px] px-2.5 rounded-lg text-xs font-medium text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition-colors"
              >
                Clear
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close history"
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Recent Cards List */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {entries.length === 0 ? (
            <div className="py-10 px-4 text-center space-y-1.5">
              <p className="text-sm font-medium text-slate-700">No recent sites yet</p>
              <p className="text-xs text-slate-500">
                Sites you open will appear here so you can jump right back in.
              </p>
            </div>
          ) : (
            entries.map((entry) => {
              const targetHref = entry.lastUrl || entry.url;
              const isCurrent = entry.siteId === activeSiteId;
              const isLiveMounted =
                entry.mode !== 'tab' && mountedIds.includes(entry.siteId);
              const isTabMode = entry.mode === 'tab';

              const cardBody = (
                <>
                  <SiteFavicon url={entry.url} name={entry.name} size="md" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-sm truncate ${
                          isCurrent
                            ? 'font-semibold text-blue-700'
                            : 'font-medium text-slate-900'
                        }`}
                      >
                        {entry.name}
                      </span>
                      <span className="text-[11px] text-slate-400 shrink-0 tabular-nums">
                        {formatRelativeTime(entry.visitedAt)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 mt-0.5 text-xs text-slate-500 font-mono truncate">
                      {entry.mode === 'relay' ? (
                        <Shield className="w-3 h-3 shrink-0 text-blue-500" />
                      ) : entry.mode === 'direct' ? (
                        <Globe className="w-3 h-3 shrink-0 text-slate-400" />
                      ) : (
                        <ExternalLink className="w-3 h-3 shrink-0 text-slate-400" />
                      )}
                      <span className="truncate">{formatDisplayPath(targetHref)}</span>
                      {isLiveMounted && (
                        <span className="font-sans text-[11px] text-emerald-600 shrink-0">
                          · Live
                        </span>
                      )}
                    </div>
                  </div>
                </>
              );

              return (
                <div
                  key={entry.siteId}
                  className={`flex items-center gap-1.5 rounded-2xl border transition-colors ${
                    isCurrent
                      ? 'bg-blue-50/70 border-blue-200'
                      : 'bg-white border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {isTabMode ? (
                    <a
                      href={targetHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => {
                        onResumeEntry(entry);
                        onClose();
                      }}
                      className="flex-1 min-w-0 min-h-[64px] flex items-center gap-3 pl-3 pr-1 py-2.5 text-left rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                    >
                      {cardBody}
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        onResumeEntry(entry);
                        onClose();
                      }}
                      className="flex-1 min-w-0 min-h-[64px] flex items-center gap-3 pl-3 pr-1 py-2.5 text-left rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                    >
                      {cardBody}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => onRemoveEntry(entry.siteId)}
                    aria-label={`Remove ${entry.name} from history`}
                    className="min-h-[44px] min-w-[44px] mr-1 shrink-0 inline-flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
