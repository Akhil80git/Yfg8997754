import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ExternalLink,
  Eye,
  Globe,
  Monitor,
  Moon,
  MoreVertical,
  Pencil,
  RotateCw,
  Shield,
  Smartphone,
  Sun,
} from 'lucide-react';
import { DesktopSiteSidebar } from './components/DesktopSiteSidebar';
import { EditSitesView } from './components/EditSitesView';
import { HistoryNavBar } from './components/HistoryNavBar';
import { PWAInstallButton } from './components/PWAInstallButton';
import { SiteFavicon } from './components/SiteFavicon';
import { SiteViewport } from './components/SiteViewport';
import { ViewSitesGrid } from './components/ViewSitesGrid';
import type { FrameMode, HistoryEntry, PreviewMode, SiteItem } from './types';
import { getComparableUrlKey } from './utils/githubImport';
import { DEFAULT_SITES, resolveSiteFrameTarget } from './utils/url';

const STORAGE_SITES_KEY = 'webdock_saved_sites_v1';
const STORAGE_HISTORY_KEY = 'webdock_history_v1';
const STORAGE_THEME_KEY = 'webdock_theme_v1';
const MAX_MOUNTED_FRAMES = 8;
const MAX_HISTORY_ITEMS = 30;

type AppScreen = 'view' | 'edit';
type ThemeMode = 'light' | 'dark';

function loadInitialTheme(): ThemeMode {
  try {
    return localStorage.getItem(STORAGE_THEME_KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

interface NavHistoryState {
  wdNav: true;
  screen: AppScreen;
  openSiteId: string | null;
  recentsOpen?: boolean;
}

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

function isNavState(value: unknown): value is NavHistoryState {
  return Boolean(
    value &&
      typeof value === 'object' &&
      (value as NavHistoryState).wdNav === true
  );
}

export default function App() {
  const [sites, setSites] = useState<SiteItem[]>(loadInitialSites);
  const [screen, setScreen] = useState<AppScreen>('view');
  const [openSiteId, setOpenSiteId] = useState<string | null>(null);
  const [mountedIds, setMountedIds] = useState<string[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>(loadInitialHistory);
  const [isRecentsOpen, setIsRecentsOpen] = useState(false);
  const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);
  const [reloadTokens, setReloadTokens] = useState<Record<string, number>>({});
  const [liveExternalUrl, setLiveExternalUrl] = useState<string | null>(null);
  const [theme, setTheme] = useState<ThemeMode>(loadInitialTheme);

  const moreMenuRef = useRef<HTMLDivElement>(null);
  const historyScrollRef = useRef<HTMLDivElement | null>(null);

  // Sync light/dark theme class and persist preference
  useEffect(() => {
    const isDark = theme === 'dark';
    document.documentElement.classList.toggle('dark', isDark);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', isDark ? '#020617' : '#ffffff');
    try {
      localStorage.setItem(STORAGE_THEME_KEY, theme);
    } catch {
      // Ignore storage errors
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  // Debounce localStorage writes so rapid scrolling & switching never stall the main thread
  const sitesRef = useRef(sites);
  const historyRef = useRef(history);
  sitesRef.current = sites;
  historyRef.current = history;

  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_SITES_KEY, JSON.stringify(sites));
      } catch {
        // Ignore storage quota errors
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [sites]);

  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_HISTORY_KEY, JSON.stringify(history));
      } catch {
        // Ignore storage quota errors
      }
    }, 600);
    return () => clearTimeout(timer);
  }, [history]);

  useEffect(() => {
    const flush = () => {
      try {
        localStorage.setItem(STORAGE_SITES_KEY, JSON.stringify(sitesRef.current));
        localStorage.setItem(STORAGE_HISTORY_KEY, JSON.stringify(historyRef.current));
      } catch {
        // Ignore storage quota errors
      }
    };
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, []);

  // Seed initial History API entry so mobile Back button / edge swipe works inside WebDock
  useEffect(() => {
    const initial: NavHistoryState = {
      wdNav: true,
      screen: 'view',
      openSiteId: null,
      recentsOpen: false,
    };
    window.history.replaceState(initial, '');

    const onPopState = (event: PopStateEvent) => {
      setIsMoreMenuOpen(false);
      if (isNavState(event.state)) {
        setScreen(event.state.screen);
        setOpenSiteId(event.state.openSiteId);
        setIsRecentsOpen(Boolean(event.state.recentsOpen));
      } else {
        setScreen('view');
        setOpenSiteId(null);
        setIsRecentsOpen(false);
      }
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const pushNavState = useCallback(
    (nextScreen: AppScreen, nextOpenSiteId: string | null, nextRecentsOpen = false) => {
      const next: NavHistoryState = {
        wdNav: true,
        screen: nextScreen,
        openSiteId: nextOpenSiteId,
        recentsOpen: nextRecentsOpen,
      };
      const curr = window.history.state;
      if (
        isNavState(curr) &&
        curr.screen === next.screen &&
        curr.openSiteId === next.openSiteId &&
        Boolean(curr.recentsOpen) === nextRecentsOpen
      ) {
        return;
      }
      window.history.pushState(next, '');
    },
    []
  );

  const navigateToView = useCallback(() => {
    setScreen('view');
    setOpenSiteId(null);
    setIsRecentsOpen(false);
    setIsMoreMenuOpen(false);
    setLiveExternalUrl(null);
    pushNavState('view', null, false);
  }, [pushNavState]);

  const navigateToEdit = useCallback(() => {
    setScreen('edit');
    setOpenSiteId(null);
    setIsRecentsOpen(false);
    setIsMoreMenuOpen(false);
    setLiveExternalUrl(null);
    pushNavState('edit', null, false);
  }, [pushNavState]);

  const openRecentsCarousel = useCallback(() => {
    setIsMoreMenuOpen(false);
    setIsRecentsOpen(true);
    pushNavState(screen, openSiteId, true);
  }, [pushNavState, screen, openSiteId]);

  const closeRecentsCarousel = useCallback(() => {
    setIsRecentsOpen(false);
    const curr = window.history.state;
    if (isNavState(curr) && curr.recentsOpen) {
      window.history.back();
    }
  }, []);

  const toggleRecentsCarousel = useCallback(() => {
    if (isRecentsOpen) {
      closeRecentsCarousel();
    } else {
      openRecentsCarousel();
    }
  }, [isRecentsOpen, closeRecentsCarousel, openRecentsCarousel]);

  // Direct same-origin hooks so Relay iframes can open/toggle Recents instantly
  useEffect(() => {
    const win = window as unknown as {
      __webdockOpenRecents?: () => void;
      __webdockToggleRecents?: () => void;
    };
    win.__webdockOpenRecents = () => {
      try {
        navigator.vibrate?.(22);
      } catch {
        // Ignore if vibrate is blocked
      }
      openRecentsCarousel();
    };
    win.__webdockToggleRecents = () => {
      toggleRecentsCarousel();
    };
    return () => {
      delete win.__webdockOpenRecents;
      delete win.__webdockToggleRecents;
    };
  }, [openRecentsCarousel, toggleRecentsCarousel]);

  // Desktop keyboard shortcuts: Shift+X toggles Open Tabs; +/- scrolls tabs left/right
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as Element | null;
      if (
        target &&
        typeof target.closest === 'function' &&
        target.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]')
      ) {
        return;
      }

      if (e.shiftKey && e.key.toLowerCase() === 'x' && !e.repeat) {
        e.preventDefault();
        toggleRecentsCarousel();
        return;
      }

      // When Recents overlay is open, SiteViewport handles +/- scrolling on the carousel
      if (isRecentsOpen) return;

      const strip = historyScrollRef.current;
      if (!strip) return;
      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        strip.scrollBy({ left: 260, behavior: 'smooth' });
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        strip.scrollBy({ left: -260, behavior: 'smooth' });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isRecentsOpen, toggleRecentsCarousel]);

  const handleBackButton = useCallback(() => {
    const curr = window.history.state;
    if (isNavState(curr) && (curr.openSiteId || curr.screen !== 'view' || curr.recentsOpen)) {
      window.history.back();
    } else {
      navigateToView();
    }
  }, [navigateToView]);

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

  // Press-and-hold (touch/pen ~380ms) anywhere in WebDock opens the Open Tabs switcher
  useEffect(() => {
    if (isRecentsOpen) return;

    const HOLD_MS = 380;
    const MOVE_LIMIT_PX = 14;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let unlockTimer: ReturnType<typeof setTimeout> | null = null;
    let startAt = 0;
    let startX = 0;
    let startY = 0;
    let fired = false;
    let suppressUntil = 0;

    const clearSelectionNow = () => {
      try {
        window.getSelection?.()?.removeAllRanges?.();
      } catch {
        // Ignore selection errors
      }
    };

    const setLock = (on: boolean) => {
      if (on) {
        if (unlockTimer) {
          clearTimeout(unlockTimer);
          unlockTimer = null;
        }
        document.documentElement.classList.add('wd-lp-lock');
      } else {
        document.documentElement.classList.remove('wd-lp-lock');
      }
    };

    const clearTimer = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (!fired) {
        setLock(false);
      } else {
        if (unlockTimer) clearTimeout(unlockTimer);
        unlockTimer = setTimeout(() => {
          unlockTimer = null;
          fired = false;
          setLock(false);
        }, 450);
      }
    };

    const isEditableTarget = (target: EventTarget | null) => {
      if (!(target instanceof Element)) return false;
      return Boolean(
        target.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]')
      );
    };

    const startHold = (x: number, y: number, target: EventTarget | null) => {
      if (isEditableTarget(target)) return;
      const now = Date.now();
      if (timer && now - startAt < 80) return;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      startAt = now;
      startX = x;
      startY = y;
      fired = false;
      setLock(true);
      timer = setTimeout(() => {
        timer = null;
        fired = true;
        suppressUntil = Date.now() + 1200;
        clearSelectionNow();
        try {
          navigator.vibrate?.(20);
        } catch {
          // Ignore if vibrate is blocked
        }
        openRecentsCarousel();
      }, HOLD_MS);
    };

    const moveHold = (x: number, y: number) => {
      if (!timer) return;
      if (Math.hypot(x - startX, y - startY) > MOVE_LIMIT_PX) {
        clearTimer();
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
      startHold(e.clientX, e.clientY, e.target);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
      moveHold(e.clientX, e.clientY);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        clearTimer();
        return;
      }
      startHold(e.touches[0].clientX, e.touches[0].clientY, e.target);
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!e.touches[0]) return;
      moveHold(e.touches[0].clientX, e.touches[0].clientY);
    };

    const onSelectStartCapture = (e: Event) => {
      if (isEditableTarget(e.target)) return;
      if (timer || fired || Date.now() < suppressUntil) {
        e.preventDefault();
        e.stopPropagation();
        clearSelectionNow();
      }
    };

    const onSelectionChange = () => {
      if (timer || fired || Date.now() < suppressUntil) {
        clearSelectionNow();
      }
    };

    const onContextMenuCapture = (e: MouseEvent) => {
      if (isEditableTarget(e.target)) return;
      if (timer || fired || Date.now() < suppressUntil) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    const onClickCapture = (e: MouseEvent) => {
      if (Date.now() < suppressUntil) {
        e.preventDefault();
        e.stopPropagation();
        suppressUntil = 0;
      }
    };

    window.addEventListener('pointerdown', onPointerDown, { passive: true, capture: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true, capture: true });
    window.addEventListener('pointerup', clearTimer, { passive: true, capture: true });
    window.addEventListener('pointercancel', clearTimer, { passive: true, capture: true });
    window.addEventListener('touchstart', onTouchStart, { passive: true, capture: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true, capture: true });
    window.addEventListener('touchend', clearTimer, { passive: true, capture: true });
    window.addEventListener('touchcancel', clearTimer, { passive: true, capture: true });
    window.addEventListener('scroll', clearTimer, { passive: true, capture: true });
    window.addEventListener('selectstart', onSelectStartCapture, true);
    document.addEventListener('selectionchange', onSelectionChange, true);
    window.addEventListener('contextmenu', onContextMenuCapture, true);
    window.addEventListener('click', onClickCapture, true);

    return () => {
      if (timer) clearTimeout(timer);
      if (unlockTimer) clearTimeout(unlockTimer);
      setLock(false);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('pointerup', clearTimer, true);
      window.removeEventListener('pointercancel', clearTimer, true);
      window.removeEventListener('touchstart', onTouchStart, true);
      window.removeEventListener('touchmove', onTouchMove, true);
      window.removeEventListener('touchend', clearTimer, true);
      window.removeEventListener('touchcancel', clearTimer, true);
      window.removeEventListener('scroll', clearTimer, true);
      window.removeEventListener('selectstart', onSelectStartCapture, true);
      document.removeEventListener('selectionchange', onSelectionChange, true);
      window.removeEventListener('contextmenu', onContextMenuCapture, true);
      window.removeEventListener('click', onClickCapture, true);
    };
  }, [isRecentsOpen, openRecentsCarousel]);

  // Listen for live navigation, scroll position & fallback mode messages from relayed pages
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

        if (openSiteId) {
          const nextPct =
            typeof event.data.scrollPct === 'number' && Number.isFinite(event.data.scrollPct)
              ? Math.min(100, Math.max(0, Math.round(event.data.scrollPct)))
              : undefined;
          const nextTitle =
            typeof event.data.pageTitle === 'string' && event.data.pageTitle.trim()
              ? event.data.pageTitle.trim().slice(0, 120)
              : undefined;
          const nextHeading =
            typeof event.data.previewHeading === 'string' && event.data.previewHeading.trim()
              ? event.data.previewHeading.trim().slice(0, 120)
              : undefined;
          const nextSnippet =
            typeof event.data.previewSnippet === 'string' && event.data.previewSnippet.trim()
              ? event.data.previewSnippet.trim().slice(0, 260)
              : undefined;
          const nextBg =
            typeof event.data.previewBg === 'string' && event.data.previewBg.trim()
              ? event.data.previewBg.trim().slice(0, 60)
              : undefined;
          const nextText =
            typeof event.data.previewText === 'string' && event.data.previewText.trim()
              ? event.data.previewText.trim().slice(0, 60)
              : undefined;

          setHistory((prev) => {
            const idx = prev.findIndex((item) => item.siteId === openSiteId);
            if (idx === -1) return prev;
            const curr = prev[idx];
            const isScrollEvent = event.data.type === 'webdock:scroll';
            const sameUrl = curr.lastUrl === nextUrl;
            const resolvedScrollY = isScrollEvent ? nextScroll : sameUrl ? curr.scrollY : 0;
            const resolvedScrollPct =
              nextPct !== undefined ? nextPct : sameUrl ? curr.scrollPct : 0;
            const resolvedTitle = nextTitle || (sameUrl ? curr.pageTitle : undefined);
            const resolvedHeading = nextHeading || (sameUrl ? curr.previewHeading : undefined);
            const resolvedSnippet = nextSnippet || (sameUrl ? curr.previewSnippet : undefined);
            const resolvedBg = nextBg || (sameUrl ? curr.previewBg : undefined);
            const resolvedText = nextText || (sameUrl ? curr.previewText : undefined);

            if (
              sameUrl &&
              curr.scrollY === resolvedScrollY &&
              curr.scrollPct === resolvedScrollPct &&
              curr.pageTitle === resolvedTitle &&
              curr.previewHeading === resolvedHeading &&
              curr.previewSnippet === resolvedSnippet &&
              curr.previewBg === resolvedBg &&
              curr.previewText === resolvedText
            ) {
              return prev;
            }

            const updated = [...prev];
            updated[idx] = {
              ...curr,
              lastUrl: nextUrl,
              scrollY: resolvedScrollY,
              scrollPct: resolvedScrollPct,
              pageTitle: resolvedTitle,
              previewHeading: resolvedHeading,
              previewSnippet: resolvedSnippet,
              previewBg: resolvedBg,
              previewText: resolvedText,
              visitedAt: isScrollEvent ? curr.visitedAt : Date.now(),
            };
            return updated;
          });
        }
      } else if (event.data.type === 'webdock:try-direct' && openSiteId) {
        setSites((prev) =>
          prev.map((site) =>
            site.id === openSiteId ? { ...site, mode: 'direct' } : site
          )
        );
      } else if (event.data.type === 'webdock:open-recents') {
        try {
          navigator.vibrate?.(20);
        } catch {
          // Ignore if vibrate is blocked
        }
        openRecentsCarousel();
      } else if (event.data.type === 'webdock:toggle-recents') {
        toggleRecentsCarousel();
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [openSiteId, openRecentsCarousel, toggleRecentsCarousel]);

  const recordHistoryVisit = useCallback(
    (site: SiteItem, lastUrlOverride?: string) => {
      const mode = resolveSiteFrameTarget(site.url, site.mode).activeMode;
      setHistory((prev) => {
        const existing = prev.find((entry) => entry.siteId === site.id);
        const nextEntry: HistoryEntry = {
          siteId: site.id,
          name: site.name,
          url: site.url,
          lastUrl: lastUrlOverride || existing?.lastUrl || site.url,
          scrollY: existing?.scrollY,
          mode,
          visitedAt: Date.now(),
        };
        return [nextEntry, ...prev.filter((entry) => entry.siteId !== site.id)].slice(
          0,
          MAX_HISTORY_ITEMS
        );
      });
    },
    []
  );

  const handleOpenSite = useCallback(
    (id: string) => {
      const site = sites.find((s) => s.id === id);
      if (!site) return;

      const { activeMode } = resolveSiteFrameTarget(site.url, site.mode);
      recordHistoryVisit(site);

      if (activeMode === 'tab') {
        // Native anchor opens the external tab; keep WebDock cleanly on View
        return;
      }

      setScreen('view');
      setOpenSiteId(id);
      setIsMoreMenuOpen(false);
      setLiveExternalUrl(null);
      setMountedIds((prev) => {
        const without = prev.filter((item) => item !== id);
        return [...without, id].slice(-MAX_MOUNTED_FRAMES);
      });
      pushNavState('view', id);
    },
    [sites, recordHistoryVisit, pushNavState]
  );

  const handleResumeHistory = useCallback(
    (entry: HistoryEntry) => {
      const existingSite = sites.find((s) => s.id === entry.siteId);
      const targetSite =
        existingSite ||
        ({
          id: entry.siteId,
          name: entry.name,
          url: entry.url,
          mode: entry.mode,
          createdAt: Date.now(),
        } satisfies SiteItem);

      if (!existingSite) {
        setSites((prev) => [...prev, targetSite]);
      }

      // Keep horizontal tab strip order stable for effortless rapid switching
      setHistory((prev) =>
        prev.map((item) =>
          item.siteId === targetSite.id
            ? { ...item, visitedAt: Date.now() }
            : item
        )
      );

      if (entry.mode === 'tab') {
        if (isRecentsOpen) {
          closeRecentsCarousel();
        }
        return;
      }

      setScreen('view');
      setOpenSiteId(targetSite.id);
      setIsRecentsOpen(false);
      setIsMoreMenuOpen(false);
      setLiveExternalUrl(entry.lastUrl || null);
      setMountedIds((prev) =>
        prev.includes(targetSite.id)
          ? prev
          : [...prev, targetSite.id].slice(-MAX_MOUNTED_FRAMES)
      );

      const curr = window.history.state;
      if (isNavState(curr) && curr.recentsOpen) {
        window.history.replaceState(
          {
            wdNav: true,
            screen: 'view',
            openSiteId: targetSite.id,
            recentsOpen: false,
          } satisfies NavHistoryState,
          ''
        );
      } else {
        pushNavState('view', targetSite.id, false);
      }
    },
    [sites, isRecentsOpen, closeRecentsCarousel, pushNavState]
  );

  const handleRemoveHistoryEntry = useCallback(
    (siteId: string) => {
      setHistory((prev) => prev.filter((item) => item.siteId !== siteId));
      setMountedIds((prev) => prev.filter((m) => m !== siteId));
      if (openSiteId === siteId) {
        setOpenSiteId(null);
        setLiveExternalUrl(null);
        pushNavState(screen, null);
      }
    },
    [openSiteId, screen, pushNavState]
  );

  const handleClearHistory = useCallback(() => {
    setHistory([]);
    setMountedIds([]);
    if (openSiteId) {
      setOpenSiteId(null);
      setLiveExternalUrl(null);
      pushNavState(screen, null);
    }
  }, [openSiteId, screen, pushNavState]);

  const handleAddSite = useCallback(
    (name: string, url: string, mode: FrameMode) => {
      const newSite: SiteItem = {
        id: `site-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name,
        url,
        mode,
        createdAt: Date.now(),
      };
      setSites((prev) => [...prev, newSite]);
    },
    []
  );

  const handleImportSites = useCallback(
    (items: Array<{ name: string; url: string; mode: FrameMode }>) => {
      const seenKeys = new Set(sites.map((s) => getComparableUrlKey(s.url)));
      const now = Date.now();
      const additions: SiteItem[] = [];
      let skipped = 0;

      items.forEach((item, idx) => {
        const key = getComparableUrlKey(item.url);
        if (!key || seenKeys.has(key)) {
          skipped++;
          return;
        }
        seenKeys.add(key);
        additions.push({
          id: `site-gh-${now}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
          name: item.name,
          url: item.url,
          mode: item.mode,
          createdAt: now + idx,
        });
      });

      if (additions.length > 0) {
        setSites((prev) => {
          const existingKeys = new Set(prev.map((s) => getComparableUrlKey(s.url)));
          const unique = additions.filter((item) => {
            const key = getComparableUrlKey(item.url);
            if (existingKeys.has(key)) return false;
            existingKeys.add(key);
            return true;
          });
          return unique.length > 0 ? [...prev, ...unique] : prev;
        });
      }

      return { added: additions.length, skipped };
    },
    [sites]
  );

  const handleClearAllSites = useCallback(() => {
    setSites([]);
    setMountedIds([]);
    setHistory([]);
    if (openSiteId) {
      setOpenSiteId(null);
      setLiveExternalUrl(null);
      pushNavState(screen, null);
    }
  }, [openSiteId, screen, pushNavState]);

  const handleUpdateSite = useCallback(
    (
      id: string,
      name: string,
      url: string,
      mode: FrameMode,
      previewMode: PreviewMode
    ) => {
      setSites((prev) =>
        prev.map((site) =>
          site.id === id ? { ...site, name, url, mode, previewMode } : site
        )
      );
      setHistory((prev) =>
        prev.map((entry) =>
          entry.siteId === id
            ? {
                ...entry,
                name,
                url,
                lastUrl: entry.url === url ? entry.lastUrl : url,
                mode,
              }
            : entry
        )
      );
    },
    []
  );

  const handleDeleteSite = useCallback(
    (id: string) => {
      setSites((prev) => prev.filter((s) => s.id !== id));
      setMountedIds((prev) => prev.filter((m) => m !== id));
      if (openSiteId === id) {
        setOpenSiteId(null);
      }
    },
    [openSiteId]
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
    if (nextMode === 'tab') {
      setOpenSiteId(null);
      pushNavState('view', null);
    }
  }, [pushNavState]);

  const handleSwitchPreviewMode = useCallback(
    (siteId: string, nextPreviewMode: PreviewMode) => {
      setSites((prev) =>
        prev.map((site) =>
          site.id === siteId ? { ...site, previewMode: nextPreviewMode } : site
        )
      );
      setIsMoreMenuOpen(false);
    },
    []
  );

  const handleReloadActive = () => {
    if (!openSiteId) return;
    setReloadTokens((prev) => ({
      ...prev,
      [openSiteId]: (prev[openSiteId] || 0) + 1,
    }));
    setIsMoreMenuOpen(false);
  };

  const { resumeUrls, resumeScrolls } = useMemo(() => {
    const urls: Record<string, string> = {};
    const scrolls: Record<string, number> = {};
    for (const entry of history) {
      if (entry.lastUrl) urls[entry.siteId] = entry.lastUrl;
      if (typeof entry.scrollY === 'number' && entry.scrollY > 0) {
        scrolls[entry.siteId] = entry.scrollY;
      }
    }
    return { resumeUrls: urls, resumeScrolls: scrolls };
  }, [history]);

  const openSite = openSiteId ? sites.find((s) => s.id === openSiteId) ?? null : null;
  const openMode = openSite
    ? resolveSiteFrameTarget(openSite.url, openSite.mode).activeMode
    : 'relay';
  const externalHref = liveExternalUrl || openSite?.url || '#';

  const modeOptions: Array<{ mode: FrameMode; label: string; icon: typeof ExternalLink }> = [
    { mode: 'tab', label: 'Browser Tab', icon: ExternalLink },
    { mode: 'relay', label: 'Relay Frame', icon: Shield },
    { mode: 'direct', label: 'Direct Embed', icon: Globe },
  ];

  const isViewActive = screen === 'view' && !openSite;
  const isEditActive = screen === 'edit';

  return (
    <div className="h-[100dvh] w-full flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 overflow-hidden">
      {/* Clean Top Nav with View & Edit icons */}
      <header className="shrink-0 h-13 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-2.5 sm:px-4 flex items-center justify-between gap-2 z-30">
        {/* Left: Back arrow (when inside a site) or Brand */}
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {openSite ? (
            <>
              <button
                type="button"
                onClick={handleBackButton}
                aria-label="Back to sites"
                title="Back"
                className="min-h-[44px] min-w-[44px] -ml-1 shrink-0 inline-flex items-center justify-center rounded-xl text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <SiteFavicon url={openSite.url} name={openSite.name} size="sm" />
              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                {openSite.name}
              </span>
            </>
          ) : (
            <span className="text-base font-bold tracking-tight text-slate-900 dark:text-white px-1 whitespace-nowrap">
              WebDock
            </span>
          )}
        </div>

        {/* Right: View + Edit + Theme + Open Tabs icons (plus site options when a framed site is open) */}
        <div className="flex items-center gap-1 shrink-0">
          <PWAInstallButton />

          <button
            type="button"
            onClick={navigateToView}
            aria-label="View saved sites"
            aria-current={isViewActive ? 'page' : undefined}
            title="View"
            className={`min-h-[40px] px-2.5 sm:px-3 inline-flex items-center justify-center gap-1.5 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
              isViewActive
                ? 'bg-blue-50 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Eye className="w-4 h-4 shrink-0" />
            <span className="hidden sm:inline">View</span>
          </button>

          <button
            type="button"
            onClick={navigateToEdit}
            aria-label="Edit and add websites"
            aria-current={isEditActive ? 'page' : undefined}
            title="Edit"
            className={`min-h-[40px] px-2.5 sm:px-3 inline-flex items-center justify-center gap-1.5 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
              isEditActive
                ? 'bg-blue-50 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Pencil className="w-4 h-4 shrink-0" />
            <span className="hidden sm:inline">Edit</span>
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={theme === 'dark' ? 'Light mode' : 'Dark mode'}
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            {theme === 'dark' ? (
              <Sun className="w-[18px] h-[18px]" />
            ) : (
              <Moon className="w-[18px] h-[18px]" />
            )}
          </button>

          <button
            type="button"
            onClick={openRecentsCarousel}
            aria-label={`Open tabs switcher (${history.length})`}
            title="Open Tabs (Shift+X)"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-700 dark:text-slate-200 hover:text-blue-700 dark:hover:text-blue-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            <span className="w-[22px] h-[22px] rounded-md border-[1.75px] border-current inline-flex items-center justify-center text-[11px] font-bold leading-none tabular-nums">
              {history.length > 99 ? '99' : history.length}
            </span>
          </button>

          {openSite && (
            <div className="relative" ref={moreMenuRef}>
              <button
                type="button"
                onClick={() => setIsMoreMenuOpen((open) => !open)}
                aria-label="Site options"
                aria-expanded={isMoreMenuOpen}
                aria-haspopup="menu"
                title="Site options"
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
              >
                <MoreVertical className="w-5 h-5" />
              </button>

              {isMoreMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-1.5 w-52 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-lg py-1.5 z-50"
                >
                  <div className="px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                    Open Mode
                  </div>
                  {modeOptions.map(({ mode, label, icon: Icon }) => {
                    const selected = openMode === mode;
                    return (
                      <button
                        key={mode}
                        type="button"
                        role="menuitemradio"
                        aria-checked={selected}
                        onClick={() => handleSwitchMode(openSite.id, mode)}
                        className={`w-full px-3 py-2.5 text-sm flex items-center justify-between gap-2 transition-colors ${
                          selected
                            ? 'bg-blue-50 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 font-medium'
                            : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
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

                  <div className="my-1.5 border-t border-slate-100 dark:border-slate-800" />

                  <div className="px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                    This Site Preview
                  </div>
                  {(
                    [
                      { value: 'mobile', label: 'Mobile', icon: Smartphone },
                      { value: 'desktop', label: 'Desktop', icon: Monitor },
                    ] as const
                  ).map(({ value, label, icon: Icon }) => {
                    const activePreview: PreviewMode =
                      openSite.previewMode === 'desktop' ? 'desktop' : 'mobile';
                    const selected = activePreview === value;
                    return (
                      <button
                        key={value}
                        type="button"
                        role="menuitemradio"
                        aria-checked={selected}
                        onClick={() => handleSwitchPreviewMode(openSite.id, value)}
                        className={`w-full px-3 py-2.5 text-sm flex items-center justify-between gap-2 transition-colors ${
                          selected
                            ? 'bg-blue-50 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 font-medium'
                            : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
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

                  <div className="my-1.5 border-t border-slate-100 dark:border-slate-800" />

                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleReloadActive}
                    className="w-full px-3 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2.5 transition-colors"
                  >
                    <RotateCw className="w-4 h-4 shrink-0" />
                    <span>Reload Page</span>
                  </button>

                  <a
                    href={externalHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    role="menuitem"
                    onClick={() => setIsMoreMenuOpen(false)}
                    className="w-full px-3 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2.5 transition-colors"
                  >
                    <ExternalLink className="w-4 h-4 shrink-0" />
                    <span>Open in New Tab</span>
                  </a>
                </div>
              )}
            </div>
          )}
        </div>
      </header>

      {/* Top Horizontal Scrollable History Switcher Strip */}
      <HistoryNavBar
        entries={history}
        activeSiteId={openSiteId}
        scrollContainerRef={historyScrollRef}
        onSelectEntry={handleResumeHistory}
        onRemoveEntry={handleRemoveHistoryEntry}
        onClearHistory={handleClearHistory}
      />

      {/* Main Content Area: Left Workspace + Always-Visible Right Vertical Sidebar on Desktop */}
      <main className="flex-1 flex min-h-0 relative overflow-hidden">
        <div className="flex-1 min-w-0 flex relative overflow-hidden">
          {screen === 'edit' ? (
            <EditSitesView
              sites={sites}
              onAddSite={handleAddSite}
              onImportSites={handleImportSites}
              onUpdateSite={handleUpdateSite}
              onDeleteSite={handleDeleteSite}
              onClearAllSites={handleClearAllSites}
            />
          ) : (
            <ViewSitesGrid
              sites={sites}
              onOpenSite={handleOpenSite}
              onGoToEdit={navigateToEdit}
            />
          )}

          <SiteViewport
            sites={sites}
            history={history}
            mountedIds={mountedIds}
            openSiteId={openSiteId}
            isRecentsOpen={isRecentsOpen}
            reloadTokens={reloadTokens}
            resumeUrls={resumeUrls}
            resumeScrolls={resumeScrolls}
            onSelectHistoryEntry={handleResumeHistory}
            onRemoveHistoryEntry={handleRemoveHistoryEntry}
            onClearHistory={handleClearHistory}
            onOpenRecents={openRecentsCarousel}
            onCloseRecents={closeRecentsCarousel}
          />
        </div>

        <DesktopSiteSidebar
          sites={sites}
          activeSiteId={openSiteId}
          onOpenSite={handleOpenSite}
        />
      </main>
    </div>
  );
}
