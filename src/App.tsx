import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  ExternalLink,
  Globe,
  History,
  Menu,
  MoreVertical,
  RotateCw,
  Shield,
} from 'lucide-react';
import { HistorySheet } from './components/HistorySheet';
import { PWAInstallButton } from './components/PWAInstallButton';
import { SiteDrawer } from './components/SiteDrawer';
import { SiteFavicon } from './components/SiteFavicon';
import { SiteViewport } from './components/SiteViewport';
import type { FrameMode, HistoryEntry, SiteItem } from './types';
import { DEFAULT_SITES, getDisplayHost, resolveSiteFrameTarget } from './utils/url';

const STORAGE_SITES_KEY = 'webdock_saved_sites_v1';
const STORAGE_ACTIVE_KEY = 'webdock_active_site_v1';
const STORAGE_HISTORY_KEY = 'webdock_history_v1';
const MAX_MOUNTED_FRAMES = 8;
const MAX_HISTORY_ITEMS = 30;

function loadInitialSites(): SiteItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_SITES_KEY);
    if (!raw) return DEFAULT_SITES;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (item): item is SiteItem =>
          Boolean(
            item &&
              typeof item.id === 'string' &&
              typeof item.url === 'string' &&
              typeof item.name === 'string'
          )
      );
    }
  } catch {
    // Ignore storage read errors
  }
  return DEFAULT_SITES;
}

function loadInitialActiveId(sites: SiteItem[]): string | null {
  try {
    const savedId = localStorage.getItem(STORAGE_ACTIVE_KEY);
    if (savedId && sites.some((s) => s.id === savedId)) {
      return savedId;
    }
  } catch {
    // Ignore storage read errors
  }
  return sites[0]?.id ?? null;
}

function loadInitialHistory(): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (item): item is HistoryEntry =>
          Boolean(
            item &&
              typeof item.siteId === 'string' &&
              typeof item.name === 'string' &&
              typeof item.url === 'string' &&
              typeof item.visitedAt === 'number'
          )
      );
    }
  } catch {
    // Ignore storage read errors
  }
  return [];
}

export default function App() {
  const [sites, setSites] = useState<SiteItem[]>(loadInitialSites);
  const [activeSiteId, setActiveSiteId] = useState<string | null>(() =>
    loadInitialActiveId(loadInitialSites())
  );
  const [mountedIds, setMountedIds] = useState<string[]>(() => {
    const initialSites = loadInitialSites();
    const initialActive = loadInitialActiveId(initialSites);
    return initialActive ? [initialActive] : [];
  });
  const [history, setHistory] = useState<HistoryEntry[]>(loadInitialHistory);
  const [isDrawerOpen, setIsDrawerOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : false
  );
  const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [reloadTokens, setReloadTokens] = useState<Record<string, number>>({});
  const [focusInputSignal, setFocusInputSignal] = useState(0);
  const [liveExternalUrl, setLiveExternalUrl] = useState<string | null>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_SITES_KEY, JSON.stringify(sites));
    } catch {
      // Ignore storage quota errors
    }
  }, [sites]);

  useEffect(() => {
    try {
      if (activeSiteId) {
        localStorage.setItem(STORAGE_ACTIVE_KEY, activeSiteId);
      } else {
        localStorage.removeItem(STORAGE_ACTIVE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }, [activeSiteId]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_HISTORY_KEY, JSON.stringify(history));
    } catch {
      // Ignore storage quota errors
    }
  }, [history]);

  useEffect(() => {
    setLiveExternalUrl(null);
    setIsMoreMenuOpen(false);
  }, [activeSiteId]);

  // Close the three-dot menu on outside click or Escape
  useEffect(() => {
    if (!isMoreMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setIsMoreMenuOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsMoreMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [isMoreMenuOpen]);

  // Listen for safe navigation, scroll snapshot & fallback mode updates from relayed pages
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!event.data || typeof event.data !== 'object') return;
      if (
        (event.data.type === 'webdock:location' || event.data.type === 'webdock:scroll') &&
        typeof event.data.url === 'string' &&
        /^https?:\/\//i.test(event.data.url)
      ) {
        const nextUrl = event.data.url;
        const nextScroll =
          typeof event.data.scrollY === 'number' && Number.isFinite(event.data.scrollY)
            ? Math.max(0, Math.round(event.data.scrollY))
            : undefined;

        if (event.data.type === 'webdock:location') {
          setLiveExternalUrl(nextUrl);
        }

        if (activeSiteId) {
          setHistory((prev) =>
            prev.map((item) =>
              item.siteId === activeSiteId
                ? {
                    ...item,
                    lastUrl: nextUrl,
                    scrollY:
                      event.data.type === 'webdock:scroll'
                        ? nextScroll
                        : item.lastUrl === nextUrl
                          ? item.scrollY
                          : 0,
                    visitedAt: Date.now(),
                  }
                : item
            )
          );
        }
      } else if (event.data.type === 'webdock:try-direct' && activeSiteId) {
        setSites((prev) =>
          prev.map((site) =>
            site.id === activeSiteId ? { ...site, mode: 'direct' } : site
          )
        );
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [activeSiteId]);

  const recordHistoryVisit = useCallback((site: SiteItem, lastUrlOverride?: string) => {
    const mode = resolveSiteFrameTarget(site.url, site.mode).activeMode;
    setHistory((prev) => {
      const existing = prev.find((entry) => entry.siteId === site.id);
      const nextEntry: HistoryEntry = {
        siteId: site.id,
        name: site.name,
        url: site.url,
        lastUrl: lastUrlOverride || existing?.lastUrl || site.url,
        mode,
        visitedAt: Date.now(),
      };
      return [nextEntry, ...prev.filter((entry) => entry.siteId !== site.id)].slice(
        0,
        MAX_HISTORY_ITEMS
      );
    });
  }, []);

  const activateSite = useCallback(
    (id: string) => {
      setActiveSiteId(id);
      setMountedIds((prev) => {
        const without = prev.filter((item) => item !== id);
        const next = [...without, id];
        return next.slice(-MAX_MOUNTED_FRAMES);
      });
      const site = sites.find((s) => s.id === id);
      if (site) {
        recordHistoryVisit(site);
      }
    },
    [sites, recordHistoryVisit]
  );

  const handleResumeHistory = useCallback(
    (entry: HistoryEntry) => {
      const existingSite = sites.find((s) => s.id === entry.siteId);
      if (existingSite) {
        activateSite(existingSite.id);
      } else {
        // Re-add removed site cleanly if resumed from history
        const restored: SiteItem = {
          id: entry.siteId,
          name: entry.name,
          url: entry.url,
          mode: entry.mode,
          createdAt: Date.now(),
        };
        setSites((prev) => [...prev, restored]);
        setActiveSiteId(restored.id);
        setMountedIds((prev) => [...prev.filter((m) => m !== restored.id), restored.id].slice(-MAX_MOUNTED_FRAMES));
        recordHistoryVisit(restored, entry.lastUrl);
      }
    },
    [sites, activateSite, recordHistoryVisit]
  );

  const handleRemoveHistoryEntry = useCallback((siteId: string) => {
    setHistory((prev) => prev.filter((item) => item.siteId !== siteId));
  }, []);

  const handleClearHistory = useCallback(() => {
    setHistory([]);
  }, []);

  const handleAddSite = useCallback(
    (name: string, url: string) => {
      const newSite: SiteItem = {
        id: `site-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name,
        url,
        createdAt: Date.now(),
      };
      setSites((prev) => [...prev, newSite]);
      setActiveSiteId(newSite.id);
      setMountedIds((prev) => [...prev.filter((m) => m !== newSite.id), newSite.id].slice(-MAX_MOUNTED_FRAMES));
      recordHistoryVisit(newSite);
      if (window.innerWidth < 1024) {
        setIsDrawerOpen(false);
      }
    },
    [recordHistoryVisit]
  );

  const handleDeleteSite = useCallback(
    (id: string) => {
      const index = sites.findIndex((s) => s.id === id);
      if (index === -1) return;

      const nextSites = sites.filter((s) => s.id !== id);
      setSites(nextSites);
      setMountedIds((prev) => prev.filter((m) => m !== id));

      if (activeSiteId === id) {
        const fallback = nextSites[index] || nextSites[index - 1] || nextSites[0] || null;
        if (fallback) {
          activateSite(fallback.id);
        } else {
          setActiveSiteId(null);
        }
      }
    },
    [sites, activeSiteId, activateSite]
  );

  const handleSwitchMode = useCallback((siteId: string, nextMode: FrameMode) => {
    setSites((prev) =>
      prev.map((site) => (site.id === siteId ? { ...site, mode: nextMode } : site))
    );
    setHistory((prev) =>
      prev.map((entry) =>
        entry.siteId === siteId ? { ...entry, mode: nextMode } : entry
      )
    );
    setIsMoreMenuOpen(false);
  }, []);

  const handleReloadActive = () => {
    if (!activeSiteId) return;
    setReloadTokens((prev) => ({
      ...prev,
      [activeSiteId]: (prev[activeSiteId] || 0) + 1,
    }));
    setIsMoreMenuOpen(false);
  };

  const handleOpenDrawerToAdd = () => {
    setIsDrawerOpen(true);
    setFocusInputSignal((n) => n + 1);
  };

  const resumeUrls: Record<string, string> = {};
  const resumeScrolls: Record<string, number> = {};
  for (const entry of history) {
    if (entry.lastUrl) resumeUrls[entry.siteId] = entry.lastUrl;
    if (typeof entry.scrollY === 'number' && entry.scrollY > 0) {
      resumeScrolls[entry.siteId] = entry.scrollY;
    }
  }

  const activeSite = sites.find((s) => s.id === activeSiteId) ?? null;
  const activeMode = activeSite
    ? resolveSiteFrameTarget(activeSite.url, activeSite.mode).activeMode
    : 'relay';
  const externalHref = liveExternalUrl || activeSite?.url || '#';

  const modeOptions: Array<{ mode: FrameMode; label: string; icon: typeof ExternalLink }> = [
    { mode: 'tab', label: 'Browser Tab', icon: ExternalLink },
    { mode: 'relay', label: 'Relay Frame', icon: Shield },
    { mode: 'direct', label: 'Direct Embed', icon: Globe },
  ];

  return (
    <div className="h-[100dvh] w-full flex flex-col bg-slate-50 text-slate-900 overflow-hidden">
      {/* Compact Top App Bar (52px height) */}
      <header className="shrink-0 h-13 bg-white border-b border-slate-200 px-2 sm:px-3 flex items-center justify-between gap-2 z-30">
        {/* Left: Three-Line Menu Button + Active Site Identity */}
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <button
            type="button"
            onClick={() => setIsDrawerOpen((open) => !open)}
            aria-label={isDrawerOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={isDrawerOpen}
            className="min-h-[44px] min-w-[44px] shrink-0 inline-flex items-center justify-center rounded-xl text-slate-700 hover:text-slate-900 hover:bg-slate-100 active:bg-slate-200 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            <Menu className="w-5 h-5" />
          </button>

          {activeSite ? (
            <div className="flex items-center gap-2.5 min-w-0">
              <SiteFavicon url={activeSite.url} name={activeSite.name} size="sm" />
              <div className="flex items-baseline gap-2 min-w-0">
                <span className="text-sm font-semibold text-slate-900 truncate">
                  {activeSite.name}
                </span>
                <span className="hidden sm:inline text-xs text-slate-500 font-mono truncate">
                  {getDisplayHost(externalHref)}
                </span>
              </div>
            </div>
          ) : (
            <span className="text-sm font-semibold text-slate-900 whitespace-nowrap">
              WebDock
            </span>
          )}
        </div>

        {/* Right: Quick Open Tab + Three-Dot Menu */}
        <div className="flex items-center gap-1 shrink-0">
          <PWAInstallButton />
          {activeSite && (
            <>
              <a
                href={externalHref}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Open ${activeSite.name} in browser tab`}
                title="Open in browser tab"
                className="min-h-[38px] px-2.5 sm:px-3 inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-50 text-blue-700 hover:bg-blue-100 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open Tab</span>
              </a>

              <div className="relative" ref={moreMenuRef}>
                <button
                  type="button"
                  onClick={() => setIsMoreMenuOpen((open) => !open)}
                  aria-label="Site options"
                  aria-expanded={isMoreMenuOpen}
                  aria-haspopup="menu"
                  title="Site options"
                  className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                >
                  <MoreVertical className="w-5 h-5" />
                </button>

                {isMoreMenuOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 mt-1.5 w-52 bg-white border border-slate-200 rounded-2xl shadow-lg py-1.5 z-50"
                  >
                    <div className="px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                      Open Mode
                    </div>
                    {modeOptions.map(({ mode, label, icon: Icon }) => {
                      const selected = activeMode === mode;
                      return (
                        <button
                          key={mode}
                          type="button"
                          role="menuitemradio"
                          aria-checked={selected}
                          onClick={() => handleSwitchMode(activeSite.id, mode)}
                          className={`w-full px-3 py-2.5 text-sm flex items-center justify-between gap-2 transition-colors ${
                            selected
                              ? 'bg-blue-50 text-blue-700 font-medium'
                              : 'text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <span className="inline-flex items-center gap-2.5">
                            <Icon className="w-4 h-4 shrink-0" />
                            <span>{label}</span>
                          </span>
                          {selected && <Check className="w-4 h-4 shrink-0" />}
                        </button>
                      );
                    })}

                    <div className="my-1.5 border-t border-slate-100" />

                    {activeMode !== 'tab' && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={handleReloadActive}
                        className="w-full px-3 py-2.5 text-sm text-slate-700 hover:bg-slate-50 flex items-center gap-2.5 transition-colors"
                      >
                        <RotateCw className="w-4 h-4 shrink-0" />
                        <span>Reload Page</span>
                      </button>
                    )}

                    <a
                      href={externalHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      role="menuitem"
                      onClick={() => setIsMoreMenuOpen(false)}
                      className="w-full px-3 py-2.5 text-sm text-slate-700 hover:bg-slate-50 flex items-center gap-2.5 transition-colors"
                    >
                      <ExternalLink className="w-4 h-4 shrink-0" />
                      <span>Open in New Tab</span>
                    </a>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </header>

      {/* Main Body: Vertical Drawer + Embedded Site Viewport */}
      <div className="flex-1 flex min-h-0 relative overflow-hidden">
        <SiteDrawer
          isOpen={isDrawerOpen}
          onClose={() => setIsDrawerOpen(false)}
          sites={sites}
          activeSiteId={activeSiteId}
          onSelectSite={activateSite}
          onAddSite={handleAddSite}
          onDeleteSite={handleDeleteSite}
          focusInputSignal={focusInputSignal}
        />

        <SiteViewport
          sites={sites}
          mountedIds={mountedIds}
          activeSiteId={activeSiteId}
          reloadTokens={reloadTokens}
          resumeUrls={resumeUrls}
          resumeScrolls={resumeScrolls}
          onOpenDrawer={handleOpenDrawerToAdd}
        />
      </div>

      {/* Bottom History / Recent Switcher Bar */}
      <nav
        aria-label="Recent history navigation"
        className="shrink-0 bg-white border-t border-slate-200 pb-[env(safe-area-inset-bottom)] z-30"
      >
        <div className="h-12 px-4 flex items-center justify-center">
          <button
            type="button"
            onClick={() => setIsHistoryOpen(true)}
            aria-label={`Open recent sites history (${history.length})`}
            className="min-h-[44px] px-5 inline-flex items-center justify-center gap-2 rounded-xl text-sm font-medium text-slate-700 hover:text-blue-700 hover:bg-blue-50/70 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            <History className="w-4 h-4 shrink-0" />
            <span>History</span>
            {history.length > 0 && (
              <span className="text-xs text-slate-500 tabular-nums">
                ({history.length})
              </span>
            )}
          </button>
        </div>
      </nav>

      <HistorySheet
        isOpen={isHistoryOpen}
        onClose={() => setIsHistoryOpen(false)}
        entries={history}
        activeSiteId={activeSiteId}
        mountedIds={mountedIds}
        onResumeEntry={handleResumeHistory}
        onRemoveEntry={handleRemoveHistoryEntry}
        onClearHistory={handleClearHistory}
      />
    </div>
  );
}
