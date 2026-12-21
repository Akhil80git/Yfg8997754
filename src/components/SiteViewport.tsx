import { memo, useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { ExternalLink, Globe, Monitor, Shield, X } from 'lucide-react';
import type { HistoryEntry, SiteItem } from '../types';
import { getDisplayHost, resolveSiteFrameTarget } from '../utils/url';
import { SiteFavicon } from './SiteFavicon';

interface SiteViewportProps {
  sites: SiteItem[];
  history: HistoryEntry[];
  mountedIds: string[];
  openSiteId: string | null;
  isRecentsOpen: boolean;
  reloadTokens: Record<string, number>;
  resumeUrls: Record<string, string>;
  resumeScrolls: Record<string, number>;
  onSelectHistoryEntry: (entry: HistoryEntry) => void;
  onRemoveHistoryEntry: (siteId: string) => void;
  onClearHistory: () => void;
  onOpenRecents: () => void;
  onCloseRecents: () => void;
}

const DESKTOP_VIEWPORT_WIDTH = 1280;

const ACCENT_TINTS = [
  { bg: 'from-blue-50 to-slate-50', bar: 'bg-blue-200/70', line: 'bg-blue-100/80' },
  { bg: 'from-emerald-50 to-slate-50', bar: 'bg-emerald-200/70', line: 'bg-emerald-100/80' },
  { bg: 'from-indigo-50 to-slate-50', bar: 'bg-indigo-200/70', line: 'bg-indigo-100/80' },
  { bg: 'from-amber-50 to-slate-50', bar: 'bg-amber-200/70', line: 'bg-amber-100/80' },
  { bg: 'from-rose-50 to-slate-50', bar: 'bg-rose-200/70', line: 'bg-rose-100/80' },
  { bg: 'from-cyan-50 to-slate-50', bar: 'bg-cyan-200/70', line: 'bg-cyan-100/80' },
];

function getAccent(label: string) {
  let hash = 0;
  for (let i = 0; i < label.length; i++) {
    hash = (hash * 31 + label.charCodeAt(i)) | 0;
  }
  return ACCENT_TINTS[Math.abs(hash) % ACCENT_TINTS.length];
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

function formatRelativeTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

export const SiteViewport = memo(function SiteViewport({
  sites,
  history,
  mountedIds,
  openSiteId,
  isRecentsOpen,
  reloadTokens,
  resumeUrls,
  resumeScrolls,
  onSelectHistoryEntry,
  onRemoveHistoryEntry,
  onClearHistory,
  onOpenRecents,
  onCloseRecents,
}: SiteViewportProps) {
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [containerSize, setContainerSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [dragState, setDragState] = useState<{
    siteId: string;
    dy: number;
    dragging: boolean;
    dismissing: boolean;
  } | null>(null);
  const [isHoldingHandle, setIsHoldingHandle] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const initialSrcMapRef = useRef<Record<string, string>>({});
  const iframeRefs = useRef<Record<string, HTMLIFrameElement | null>>({});
  const gestureRef = useRef<{
    siteId: string;
    pointerId: number;
    startX: number;
    startY: number;
    lockedAxis: 'none' | 'x' | 'y';
    moved: boolean;
    dy: number;
  } | null>(null);
  const handleSwipeRef = useRef<{
    startY: number;
    triggered: boolean;
    timer: ReturnType<typeof setTimeout> | null;
  } | null>(null);

  const clearHandleGesture = () => {
    if (handleSwipeRef.current?.timer) {
      clearTimeout(handleSwipeRef.current.timer);
    }
    handleSwipeRef.current = null;
    setIsHoldingHandle(false);
  };

  useEffect(() => {
    return () => {
      if (handleSwipeRef.current?.timer) {
        clearTimeout(handleSwipeRef.current.timer);
      }
    };
  }, []);

  useEffect(() => {
    if (!openSiteId) {
      setLoadingId(null);
      return;
    }
    setLoadingId(openSiteId);
    const timeout = setTimeout(() => {
      setLoadingId((curr) => (curr === openSiteId ? null : curr));
    }, 5000);
    return () => clearTimeout(timeout);
  }, [openSiteId, reloadTokens[openSiteId ?? '']]);

  useEffect(() => {
    if (!isRecentsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCloseRecents();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const track = trackRef.current;
      if (!track) return;
      if (e.key === '+' || e.key === '=' || e.key === 'ArrowRight') {
        e.preventDefault();
        track.scrollBy({ left: Math.round(Math.min(360, track.clientWidth * 0.65)), behavior: 'smooth' });
      } else if (e.key === '-' || e.key === '_' || e.key === 'ArrowLeft') {
        e.preventDefault();
        track.scrollBy({ left: -Math.round(Math.min(360, track.clientWidth * 0.65)), behavior: 'smooth' });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isRecentsOpen, onCloseRecents]);

  // Center the active tab card when Recents opens
  useEffect(() => {
    if (!isRecentsOpen || !openSiteId) return;
    const node = cardRefs.current[openSiteId];
    if (node) {
      node.scrollIntoView({ behavior: 'instant' as ScrollBehavior, inline: 'center', block: 'nearest' });
    }
  }, [isRecentsOpen, openSiteId]);

  useEffect(() => {
    const node = containerRef.current;
    if (!node) return;

    const updateSize = () => {
      setContainerSize({
        width: node.clientWidth,
        height: node.clientHeight,
      });
    };
    updateSize();

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateSize);
      return () => window.removeEventListener('resize', updateSize);
    }

    const observer = new ResizeObserver(updateSize);
    observer.observe(node);
    return () => observer.disconnect();
  }, [mountedIds.length, isRecentsOpen]);

  // Swipe-up-to-close gesture handlers for Recents cards
  const handleCardPointerDown = (siteId: string, e: PointerEvent<HTMLDivElement>) => {
    if (!isRecentsOpen) return;
    if ((e.target as HTMLElement).closest('button[data-close-card="true"]')) {
      return;
    }
    gestureRef.current = {
      siteId,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lockedAxis: 'none',
      moved: false,
      dy: 0,
    };
  };

  const handleCardPointerMove = (siteId: string, e: PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!isRecentsOpen || !g || g.siteId !== siteId || g.pointerId !== e.pointerId) return;

    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;

    if (g.lockedAxis === 'none') {
      if (Math.hypot(dx, dy) < 8) return;
      if (Math.abs(dy) > Math.abs(dx) * 1.15 && dy < 0) {
        g.lockedAxis = 'y';
        e.currentTarget.setPointerCapture(e.pointerId);
      } else {
        g.lockedAxis = 'x';
        return;
      }
    }

    if (g.lockedAxis === 'y') {
      g.moved = true;
      g.dy = Math.min(0, dy);
      setDragState({ siteId, dy: g.dy, dragging: true, dismissing: false });
    }
  };

  const handleCardPointerEnd = (siteId: string, e: PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g || g.siteId !== siteId || g.pointerId !== e.pointerId) return;
    const wasVertical = g.lockedAxis === 'y';
    const finalDy = g.dy;
    const moved = g.moved;
    gestureRef.current = null;

    if (wasVertical && finalDy < -115) {
      setDragState({ siteId, dy: -620, dragging: false, dismissing: true });
      setTimeout(() => {
        setDragState(null);
        onRemoveHistoryEntry(siteId);
      }, 170);
      return;
    }

    if (moved) {
      setDragState(null);
    }
  };

  const siteMap = useMemo(() => new Map(sites.map((s) => [s.id, s])), [sites]);
  const mountedSet = useMemo(() => new Set(mountedIds), [mountedIds]);

  // Compute ordered slots: all history entries, plus any mounted site missing from history
  const slotEntries = useMemo(() => {
    const entries: HistoryEntry[] = [...history];
    for (const mId of mountedIds) {
      if (!entries.some((h) => h.siteId === mId)) {
        const site = siteMap.get(mId);
        if (site) {
          entries.unshift({
            siteId: site.id,
            name: site.name,
            url: site.url,
            lastUrl: site.url,
            mode: resolveSiteFrameTarget(site.url, site.mode, site.previewMode).activeMode,
            visitedAt: Date.now(),
          });
        }
      }
    }
    return entries;
  }, [history, mountedIds, siteMap]);

  const hasMounted = mountedIds.length > 0;
  if (!hasMounted && !isRecentsOpen) {
    return null;
  }

  // Keep the exact same DOM hierarchy for iframes in BOTH normal and Recents modes
  // so opening Recents never reloads a running Relay or Direct site!

  // Estimate card dimensions for desktop-scaled live iframes inside Recents
  const estimatedCardWidth =
    typeof window !== 'undefined' ? Math.min(340, Math.round(window.innerWidth * 0.78)) : 320;
  const estimatedCardHeight =
    typeof window !== 'undefined' ? Math.min(720, Math.round(window.innerHeight * 0.74)) : 560;

  return (
    <div
      ref={containerRef}
      role={isRecentsOpen ? 'dialog' : undefined}
      aria-modal={isRecentsOpen ? true : undefined}
      aria-label={isRecentsOpen ? 'Open tabs switcher' : undefined}
      onClick={(e) => {
        if (isRecentsOpen && e.target === e.currentTarget) {
          onCloseRecents();
        }
      }}
      className={
        isRecentsOpen
          ? 'fixed inset-0 z-50 bg-slate-950/90 flex flex-col'
          : `absolute inset-0 bg-white dark:bg-slate-950 overflow-hidden transition-opacity duration-100 ${
              openSiteId
                ? 'opacity-100 visible pointer-events-auto z-20'
                : 'opacity-0 invisible pointer-events-none z-0'
            }`
      }
      aria-hidden={!isRecentsOpen && !openSiteId}
    >
      {/* Recents Top Bar */}
      {isRecentsOpen && (
        <div className="shrink-0 flex items-center justify-between gap-2 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-2">
          <span className="text-sm font-semibold text-white/95 tabular-nums">
            Open Tabs ({slotEntries.length})
          </span>
          <button
            type="button"
            onClick={onCloseRecents}
            className="min-h-[38px] px-4 rounded-full bg-white/15 hover:bg-white/25 text-white text-xs font-semibold transition-colors"
          >
            Done
          </button>
        </div>
      )}

      {/* Normal Mode Loading Bar */}
      {!isRecentsOpen && openSiteId && loadingId === openSiteId && (
        <div
          aria-hidden="true"
          className="absolute top-0 left-0 right-0 h-0.5 z-30 bg-blue-100 overflow-hidden"
        >
          <div className="h-full w-1/3 bg-blue-600 rounded-full" />
        </div>
      )}

      {/* Unified Cards / Live Iframe Track — NEVER reparents live iframes */}
      <div
        ref={trackRef}
        onClick={(e) => {
          if (isRecentsOpen && e.target === e.currentTarget) {
            onCloseRecents();
          }
        }}
        className={
          isRecentsOpen
            ? 'flex-1 min-h-0 flex items-center gap-5 overflow-x-auto snap-x snap-mandatory wd-scroll-gpu px-[11vw] sm:px-[calc(50vw-170px)] py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden'
            : 'relative w-full h-full'
        }
      >
        {isRecentsOpen && slotEntries.length === 0 && (
          <div className="w-full px-6 text-center space-y-2">
            <p className="text-base font-semibold text-white">No open tabs yet</p>
            <p className="text-xs text-white/70">
              Sites you open will appear here like recent mobile apps.
            </p>
          </div>
        )}

        {slotEntries.map((entry) => {
          const site = siteMap.get(entry.siteId);
          const effectiveUrl = site?.url || entry.url;
          const effectiveName = site?.name || entry.name;
          const effectiveMode = resolveSiteFrameTarget(
            effectiveUrl,
            site?.mode || entry.mode,
            site?.previewMode
          ).activeMode;
          const isTabMode = effectiveMode === 'tab';
          const isMounted = !isTabMode && mountedSet.has(entry.siteId);
          const isActive = entry.siteId === openSiteId;
          const previewMode = site?.previewMode === 'desktop' ? 'desktop' : 'mobile';
          const isDesktop = previewMode === 'desktop';
          const targetHref = entry.lastUrl || effectiveUrl;
          const reloadCount = reloadTokens[entry.siteId] || 0;

          if (isMounted) {
            const mountKey = `${entry.siteId}-${effectiveMode}-${previewMode}-${reloadCount}`;
            if (!initialSrcMapRef.current[mountKey]) {
              const savedUrl = resumeUrls[entry.siteId];
              const resumeTarget = savedUrl
                ? resolveSiteFrameTarget(savedUrl, effectiveMode, previewMode)
                : resolveSiteFrameTarget(effectiveUrl, effectiveMode, previewMode);
              initialSrcMapRef.current[mountKey] = resumeTarget.src;
            }
          }

          const mountKey = `${entry.siteId}-${effectiveMode}-${previewMode}-${reloadCount}`;
          const initialSrc = isMounted ? initialSrcMapRef.current[mountKey] : '';
          const savedScrollY = resumeScrolls[entry.siteId] || 0;

          const activeDrag = dragState && dragState.siteId === entry.siteId ? dragState : null;
          const translateY = activeDrag ? activeDrag.dy : 0;
          const opacity = activeDrag
            ? activeDrag.dismissing
              ? 0
              : Math.max(0.25, 1 + activeDrag.dy / 340)
            : 1;
          const scale = activeDrag
            ? activeDrag.dismissing
              ? 0.88
              : Math.max(0.88, 1 + activeDrag.dy / 1150)
            : 1;

          // Desktop iframe scaling adapts smoothly between full screen and tall Recents card
          const activeBoxW = isRecentsOpen ? estimatedCardWidth : containerSize.width;
          const activeBoxH = isRecentsOpen ? estimatedCardHeight : containerSize.height;
          const shouldScaleDesktop =
            isDesktop && activeBoxW > 0 && activeBoxW < DESKTOP_VIEWPORT_WIDTH;
          const desktopScale = shouldScaleDesktop
            ? activeBoxW / DESKTOP_VIEWPORT_WIDTH
            : 1;
          const desktopStyle = shouldScaleDesktop
            ? {
                width: `${DESKTOP_VIEWPORT_WIDTH}px`,
                height: `${Math.max(600, Math.ceil(activeBoxH / desktopScale))}px`,
                transform: `scale(${desktopScale})`,
                transformOrigin: 'top left',
              }
            : undefined;

          const wrapperClass = isRecentsOpen
            ? `snap-center shrink-0 w-[78vw] max-w-[340px] flex flex-col gap-2 touch-pan-x [contain:layout_style] ${
                activeDrag?.dragging ? 'will-change-transform' : ''
              }`
            : isMounted
              ? `absolute inset-0 w-full h-full ${
                  isActive
                    ? 'opacity-100 visible pointer-events-auto z-10'
                    : 'opacity-0 invisible pointer-events-none z-0'
                }`
              : 'hidden';

          const accent = getAccent(effectiveName || effectiveUrl);
          const hasSnapshot =
            !isTabMode &&
            Boolean(entry.pageTitle || entry.previewHeading || entry.previewSnippet);

          return (
            <div
              key={entry.siteId}
              ref={(el) => {
                cardRefs.current[entry.siteId] = el;
              }}
              onPointerDown={(e) => handleCardPointerDown(entry.siteId, e)}
              onPointerMove={(e) => handleCardPointerMove(entry.siteId, e)}
              onPointerUp={(e) => handleCardPointerEnd(entry.siteId, e)}
              onPointerCancel={(e) => handleCardPointerEnd(entry.siteId, e)}
              style={
                isRecentsOpen
                  ? {
                      transform: `translate3d(0, ${translateY}px, 0) scale(${scale})`,
                      opacity,
                      transition: activeDrag?.dragging
                        ? 'none'
                        : 'transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1), opacity 180ms ease',
                    }
                  : undefined
              }
              className={wrapperClass}
            >
              {/* Card Header (visible only in Recents overlay) */}
              {isRecentsOpen && (
                <div className="flex items-center justify-between gap-2 px-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <SiteFavicon url={effectiveUrl} name={effectiveName} size="sm" />
                    <span className="text-sm font-semibold text-white truncate drop-shadow-sm">
                      {effectiveName}
                    </span>
                  </div>
                  <button
                    type="button"
                    data-close-card="true"
                    onClick={() => onRemoveHistoryEntry(entry.siteId)}
                    aria-label={`Close ${effectiveName}`}
                    className="min-h-[32px] min-w-[32px] shrink-0 rounded-full bg-white/15 hover:bg-white/25 text-white inline-flex items-center justify-center transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {/* Card Body / Live Full-Screen Frame Container */}
              <div
                className={
                  isRecentsOpen
                    ? `relative h-[74dvh] max-h-[720px] rounded-3xl bg-white shadow-2xl overflow-hidden flex flex-col border ${
                        isActive ? 'border-blue-400 ring-2 ring-blue-400/50' : 'border-white/30'
                      }`
                    : 'relative w-full h-full overflow-hidden'
                }
              >
                {/* Live Iframe (keeps exact same DOM node between full-screen and Recents card!) */}
                {isMounted && (
                  <iframe
                    key={mountKey}
                    ref={(el) => {
                      iframeRefs.current[entry.siteId] = el;
                    }}
                    src={initialSrc}
                    title={effectiveName}
                    style={desktopStyle}
                    onLoad={() => {
                      setLoadingId((curr) => (curr === entry.siteId ? null : curr));
                      if (effectiveMode === 'relay' && savedScrollY > 0) {
                        try {
                          iframeRefs.current[entry.siteId]?.contentWindow?.postMessage(
                            { type: 'webdock:restore-scroll', scrollY: savedScrollY },
                            window.location.origin
                          );
                        } catch {
                          // Ignore cross-origin restrictions
                        }
                      }
                    }}
                    onError={() => {
                      setLoadingId((curr) => (curr === entry.siteId ? null : curr));
                    }}
                    sandbox={
                      effectiveMode === 'relay'
                        ? 'allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads allow-presentation'
                        : undefined
                    }
                    allow="camera; microphone; geolocation; display-capture; autoplay; clipboard-read; clipboard-write; encrypted-media; accelerometer; gyroscope; magnetometer; midi; picture-in-picture; screen-wake-lock; web-share; fullscreen"
                    allowFullScreen
                    referrerPolicy="no-referrer-when-downgrade"
                    className={`absolute top-0 left-0 border-0 bg-white ${
                      shouldScaleDesktop ? '' : 'w-full h-full'
                    } ${isRecentsOpen ? 'pointer-events-none' : ''}`}
                  />
                )}

                {/* Invisible Tap-to-Resume Overlay over Live Iframe when in Recents */}
                {isRecentsOpen && isMounted && (
                  <button
                    type="button"
                    onClick={() => {
                      if (gestureRef.current?.moved) return;
                      onSelectHistoryEntry(entry);
                    }}
                    aria-label={`Switch to ${effectiveName}`}
                    className="absolute inset-0 z-10 w-full h-full bg-transparent cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-600"
                  />
                )}

                {/* Non-mounted card previews (Tab mode or unmounted Relay snapshot) */}
                {isRecentsOpen && !isMounted && (
                  <>
                    <div className="shrink-0 h-9 px-3 bg-white border-b border-slate-100 flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-slate-200 shrink-0" />
                      <span className="text-[11px] font-mono text-slate-500 truncate flex-1">
                        {formatDisplayPath(targetHref)}
                      </span>
                    </div>

                    {isTabMode ? (
                      <a
                        href={targetHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => {
                          if (gestureRef.current?.moved) {
                            e.preventDefault();
                            return;
                          }
                          onSelectHistoryEntry(entry);
                        }}
                        className={`flex-1 flex flex-col bg-gradient-to-b ${accent.bg} p-5 text-left select-none min-h-0`}
                      >
                        <div className="flex-1 flex flex-col items-center justify-center text-center gap-4">
                          <div className="scale-[1.85] mb-1">
                            <SiteFavicon url={effectiveUrl} name={effectiveName} size="md" />
                          </div>
                          <div className="space-y-1.5 max-w-full px-2">
                            <p className="text-lg font-bold text-slate-900 truncate">
                              {effectiveName}
                            </p>
                            <p className="text-xs font-mono text-slate-500 truncate">
                              {formatDisplayPath(targetHref)}
                            </p>
                          </div>
                          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                            <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                            <span>Browser Tab</span>
                            {isDesktop && (
                              <span className="inline-flex items-center gap-0.5 text-slate-500">
                                · <Monitor className="w-3.5 h-3.5 shrink-0" /> Desktop
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-slate-400 pt-3 border-t border-slate-200/70">
                          <span>Tap to open</span>
                          <span className="tabular-nums">{formatRelativeTime(entry.visitedAt)}</span>
                        </div>
                      </a>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          if (gestureRef.current?.moved) return;
                          onSelectHistoryEntry(entry);
                        }}
                        style={
                          hasSnapshot && (entry.previewBg || entry.previewText)
                            ? {
                                backgroundColor: entry.previewBg || '#ffffff',
                                color: entry.previewText || '#0f172a',
                              }
                            : undefined
                        }
                        className="relative flex-1 flex flex-col bg-white text-slate-900 p-5 text-left select-none min-h-0 overflow-hidden"
                      >
                        {hasSnapshot ? (
                          <>
                            {typeof entry.scrollPct === 'number' && entry.scrollPct > 0 && (
                              <div
                                aria-hidden="true"
                                className="absolute right-1.5 top-3 bottom-3 w-1 rounded-full bg-slate-500/20 overflow-hidden"
                              >
                                <div
                                  style={{
                                    height: '26%',
                                    top: `${Math.min(74, Math.round(entry.scrollPct * 0.74))}%`,
                                  }}
                                  className="absolute left-0 right-0 rounded-full bg-blue-500/80"
                                />
                              </div>
                            )}
                            {entry.pageTitle && (
                              <p className="text-xs font-semibold opacity-75 truncate pb-3 mb-3 border-b border-current/10 pr-3">
                                {entry.pageTitle}
                              </p>
                            )}
                            <div className="flex-1 space-y-3 pr-3 overflow-hidden">
                              {entry.previewHeading && (
                                <p className="text-lg font-bold leading-snug line-clamp-4">
                                  {entry.previewHeading}
                                </p>
                              )}
                              {entry.previewSnippet && (
                                <p className="text-xs leading-relaxed opacity-80 line-clamp-[14]">
                                  {entry.previewSnippet}
                                </p>
                              )}
                            </div>
                          </>
                        ) : (
                          <div className="flex-1 flex flex-col items-center justify-center text-center gap-3">
                            <div className="scale-[1.7] mb-2">
                              <SiteFavicon url={effectiveUrl} name={effectiveName} size="md" />
                            </div>
                            <p className="text-base font-bold text-slate-900 truncate max-w-full">
                              {effectiveName}
                            </p>
                            <div className="inline-flex items-center gap-1.5 text-xs text-slate-500">
                              {effectiveMode === 'relay' ? (
                                <Shield className="w-3.5 h-3.5 text-blue-600" />
                              ) : (
                                <Globe className="w-3.5 h-3.5" />
                              )}
                              <span>{effectiveMode === 'relay' ? 'Relay Frame' : 'Direct Embed'}</span>
                            </div>
                          </div>
                        )}
                        <div className="pt-3 pr-3 mt-auto border-t border-current/10 flex items-center justify-between text-[11px] opacity-65">
                          <span>
                            {typeof entry.scrollPct === 'number' && entry.scrollPct > 0
                              ? `${entry.scrollPct}% down · Resume`
                              : 'Tap to resume'}
                          </span>
                          <span className="tabular-nums">{formatRelativeTime(entry.visitedAt)}</span>
                        </div>
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Bottom Center Circular Clear All Button (visible only in Recents overlay) */}
      {isRecentsOpen && (
        <div className="shrink-0 flex flex-col items-center gap-1.5 pt-2 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          {slotEntries.length > 0 ? (
            <button
              type="button"
              onClick={() => {
                onClearHistory();
                onCloseRecents();
              }}
              aria-label="Clear all open tabs"
              title="Clear all"
              className="w-14 h-14 rounded-full bg-white/25 hover:bg-white/35 active:scale-95 border border-white/25 text-white shadow-xl inline-flex items-center justify-center transition-transform duration-100"
            >
              <X className="w-6 h-6" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onCloseRecents}
              aria-label="Close tabs switcher"
              className="w-14 h-14 rounded-full bg-white/20 hover:bg-white/30 active:scale-95 border border-white/20 text-white shadow-xl inline-flex items-center justify-center transition-transform duration-100"
            >
              <X className="w-6 h-6" />
            </button>
          )}
        </div>
      )}

      {/* Invisible Bottom-Edge Hold/Swipe Zone (stays hidden while chatting; opens tabs on hold or swipe up) */}
      {!isRecentsOpen && openSiteId && (
        <div
          role="button"
          tabIndex={0}
          aria-label="Hold or swipe up to open tabs"
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onOpenRecents();
            }
          }}
          onPointerDown={(e) => {
            e.stopPropagation();
            clearHandleGesture();
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              // Ignore if capture is unsupported
            }
            setIsHoldingHandle(true);
            const timer = setTimeout(() => {
              if (!handleSwipeRef.current || handleSwipeRef.current.triggered) return;
              handleSwipeRef.current.triggered = true;
              setIsHoldingHandle(false);
              try {
                navigator.vibrate?.(20);
              } catch {
                // Ignore if vibrate is blocked
              }
              onOpenRecents();
            }, 320);
            handleSwipeRef.current = { startY: e.clientY, triggered: false, timer };
          }}
          onPointerMove={(e) => {
            const swipe = handleSwipeRef.current;
            if (!swipe || swipe.triggered) return;
            if (e.clientY - swipe.startY < -20) {
              if (swipe.timer) clearTimeout(swipe.timer);
              swipe.timer = null;
              swipe.triggered = true;
              setIsHoldingHandle(false);
              try {
                navigator.vibrate?.(20);
              } catch {
                // Ignore if vibrate is blocked
              }
              onOpenRecents();
            }
          }}
          onPointerUp={clearHandleGesture}
          onPointerCancel={clearHandleGesture}
          onContextMenu={(e) => e.preventDefault()}
          className={`absolute bottom-0 left-1/2 -translate-x-1/2 z-30 w-28 h-[18px] pb-[max(2px,env(safe-area-inset-bottom))] bg-transparent border-0 flex flex-col items-center justify-end gap-[3px] select-none touch-none transition-opacity duration-150 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300/80 rounded-t-lg ${
            isHoldingHandle ? 'opacity-90' : 'opacity-0'
          }`}
        >
          <span
            aria-hidden="true"
            className="block w-9 h-[3px] rounded-full bg-sky-200/85 shadow-[0_1px_4px_rgba(8,47,73,0.45)]"
          />
          <span
            aria-hidden="true"
            className="block w-5 h-[3px] rounded-full bg-cyan-200/80 shadow-[0_1px_4px_rgba(8,47,73,0.45)]"
          />
        </div>
      )}
    </div>
  );
});
