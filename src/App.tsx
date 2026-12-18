import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, Globe, Menu, RotateCw, Shield, Undo2 } from 'lucide-react';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import { SiteDrawer } from './components/SiteDrawer';
import { SiteFavicon } from './components/SiteFavicon';
import { SiteViewport } from './components/SiteViewport';
import type { FrameMode, SiteItem } from './types';
import { DEFAULT_SITES, getDisplayHost, resolveSiteFrameTarget } from './utils/url';

const STORAGE_SITES_KEY = 'webdock_saved_sites_v1';
const STORAGE_ACTIVE_KEY = 'webdock_active_site_v1';
const MAX_MOUNTED_FRAMES = 8;

function loadInitialSites(): SiteItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_SITES_KEY);
    if (!raw) return DEFAULT_SITES;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (item): item is SiteItem =>
          Boolean(item && typeof item.id === 'string' && typeof item.url === 'string' && typeof item.name === 'string')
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
  const [isDrawerOpen, setIsDrawerOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : false
  );
  const [reloadTokens, setReloadTokens] = useState<Record<string, number>>({});
  const [focusInputSignal, setFocusInputSignal] = useState(0);
  const [lastDeleted, setLastDeleted] = useState<{ site: SiteItem; index: number } | null>(null);
  const [liveExternalUrl, setLiveExternalUrl] = useState<string | null>(null);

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
    setLiveExternalUrl(null);
  }, [activeSiteId]);

  // Listen for safe navigation & fallback mode updates from relayed pages
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!event.data || typeof event.data !== 'object') return;
      if (
        event.data.type === 'webdock:location' &&
        typeof event.data.url === 'string' &&
        /^https?:\/\//i.test(event.data.url)
      ) {
        setLiveExternalUrl(event.data.url);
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

  const activateSite = useCallback((id: string) => {
    setActiveSiteId(id);
    setMountedIds((prev) => {
      const without = prev.filter((item) => item !== id);
      const next = [...without, id];
      return next.slice(-MAX_MOUNTED_FRAMES);
    });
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
      activateSite(newSite.id);
      if (window.innerWidth < 1024) {
        setIsDrawerOpen(false);
      }
    },
    [activateSite]
  );

  const handleDeleteSite = useCallback(
    (id: string) => {
      const index = sites.findIndex((s) => s.id === id);
      if (index === -1) return;
      const removed = sites[index];

      const nextSites = sites.filter((s) => s.id !== id);
      setSites(nextSites);
      setMountedIds((prev) => prev.filter((m) => m !== id));
      setLastDeleted({ site: removed, index });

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

  const handleUndoDelete = useCallback(() => {
    if (!lastDeleted) return;
    setSites((prev) => {
      const copy = [...prev];
      const insertAt = Math.min(lastDeleted.index, copy.length);
      copy.splice(insertAt, 0, lastDeleted.site);
      return copy;
    });
    activateSite(lastDeleted.site.id);
    setLastDeleted(null);
  }, [lastDeleted, activateSite]);

  useEffect(() => {
    if (!lastDeleted) return;
    const timer = setTimeout(() => setLastDeleted(null), 5000);
    return () => clearTimeout(timer);
  }, [lastDeleted]);

  const handleSwitchMode = useCallback((siteId: string, nextMode: FrameMode) => {
    setSites((prev) =>
      prev.map((site) => (site.id === siteId ? { ...site, mode: nextMode } : site))
    );
  }, []);

  const handleReloadActive = () => {
    if (!activeSiteId) return;
    setReloadTokens((prev) => ({
      ...prev,
      [activeSiteId]: (prev[activeSiteId] || 0) + 1,
    }));
  };

  const handleOpenDrawerToAdd = () => {
    setIsDrawerOpen(true);
    setFocusInputSignal((n) => n + 1);
  };

  const activeSite = sites.find((s) => s.id === activeSiteId) ?? null;
  const activeMode = activeSite
    ? resolveSiteFrameTarget(activeSite.url, activeSite.mode).activeMode
    : 'relay';
  const externalHref = liveExternalUrl || activeSite?.url || '#';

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

        {/* Right: Active Site Controls & PWA Install */}
        <div className="flex items-center gap-1 shrink-0">
          <PWAInstallButton />
          {activeSite && (
            <>
              <button
                type="button"
                onClick={() =>
                  handleSwitchMode(
                    activeSite.id,
                    activeMode === 'relay' ? 'direct' : 'relay'
                  )
                }
                title={
                  activeMode === 'relay'
                    ? 'Relay Mode (bypasses frame blocks) — click for Direct'
                    : 'Direct Mode — click for Relay Mode'
                }
                aria-label={`Switch frame mode (currently ${activeMode})`}
                className={`min-h-[38px] px-2.5 inline-flex items-center gap-1.5 rounded-xl text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                  activeMode === 'relay'
                    ? 'bg-blue-50 text-blue-700 hover:bg-blue-100'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {activeMode === 'relay' ? (
                  <Shield className="w-3.5 h-3.5" />
                ) : (
                  <Globe className="w-3.5 h-3.5" />
                )}
                <span>{activeMode === 'relay' ? 'Relay' : 'Direct'}</span>
              </button>

              <button
                type="button"
                onClick={handleReloadActive}
                aria-label="Reload website"
                title="Reload website"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
              >
                <RotateCw className="w-4 h-4" />
              </button>

              <a
                href={externalHref}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Open ${activeSite.name} in new tab`}
                title="Open in new browser tab"
                className="min-h-[44px] min-w-[44px] sm:px-3 inline-flex items-center justify-center gap-1.5 rounded-xl text-slate-600 hover:text-slate-900 hover:bg-slate-100 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
              >
                <span className="hidden sm:inline">Open Tab</span>
                <ExternalLink className="w-4 h-4" />
              </a>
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
          onOpenDrawerToAdd={handleOpenDrawerToAdd}
          onSwitchMode={handleSwitchMode}
        />
      </div>

      {/* Offline Status Indicator */}
      <OfflineIndicator />

      {/* Undo delete toast */}
      {lastDeleted && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 bg-slate-900 text-white text-xs font-medium px-3.5 py-2 rounded-xl shadow-lg flex items-center gap-3">
          <span className="truncate max-w-[180px]">Removed {lastDeleted.site.name}</span>
          <button
            type="button"
            onClick={handleUndoDelete}
            className="text-blue-300 hover:text-blue-200 font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <Undo2 className="w-3.5 h-3.5" />
            <span>Undo</span>
          </button>
        </div>
      )}
    </div>
  );
}
