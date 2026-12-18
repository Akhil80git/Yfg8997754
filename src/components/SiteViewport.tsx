import { useEffect, useState } from 'react';
import { ExternalLink, Globe, Menu, Shield, X } from 'lucide-react';
import type { FrameMode, SiteItem } from '../types';
import { resolveSiteFrameTarget } from '../utils/url';

interface SiteViewportProps {
  sites: SiteItem[];
  mountedIds: string[];
  activeSiteId: string | null;
  reloadTokens: Record<string, number>;
  onOpenDrawerToAdd: () => void;
  onSwitchMode: (siteId: string, mode: FrameMode) => void;
}

export function SiteViewport({
  sites,
  mountedIds,
  activeSiteId,
  reloadTokens,
  onOpenDrawerToAdd,
  onSwitchMode,
}: SiteViewportProps) {
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [dismissedDirectHintIds, setDismissedDirectHintIds] = useState<Record<string, boolean>>({});

  const activeSite = sites.find((s) => s.id === activeSiteId) ?? null;

  useEffect(() => {
    if (!activeSiteId) {
      setLoadingId(null);
      return;
    }
    setLoadingId(activeSiteId);
    const timeout = setTimeout(() => {
      setLoadingId((curr) => (curr === activeSiteId ? null : curr));
    }, 5000);
    return () => clearTimeout(timeout);
  }, [activeSiteId, reloadTokens[activeSiteId ?? ''], activeSite?.mode]);

  if (!activeSite) {
    return (
      <div className="flex-1 flex items-center justify-center p-6 bg-slate-50">
        <div className="max-w-sm w-full text-center space-y-4">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-white border border-slate-200 flex items-center justify-center text-slate-700">
            <Globe className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-semibold text-slate-900">No website open</h1>
            <p className="text-sm text-slate-500">
              Open the menu to pick a saved site or add a new name and URL at the bottom.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenDrawerToAdd}
            className="min-h-[44px] px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
          >
            <Menu className="w-4 h-4" />
            <span>Open Menu & Add Site</span>
          </button>
        </div>
      </div>
    );
  }

  const mountedSites = mountedIds
    .map((id) => sites.find((s) => s.id === id))
    .filter((s): s is SiteItem => Boolean(s));

  const { activeMode } = resolveSiteFrameTarget(activeSite.url, activeSite.mode);
  const showDirectHelper =
    activeMode === 'direct' &&
    activeSite.mode === 'direct' &&
    !dismissedDirectHintIds[activeSite.id];

  return (
    <div className="flex-1 relative bg-white overflow-hidden">
      {/* Subtle top loading bar */}
      {loadingId === activeSite.id && (
        <div
          aria-hidden="true"
          className="absolute top-0 left-0 right-0 h-0.5 z-30 bg-blue-100 overflow-hidden"
        >
          <div className="h-full w-1/3 bg-blue-600 animate-[pulse_1s_ease-in-out_infinite] rounded-full" />
        </div>
      )}

      {/* Keep-alive iframe stack for instant switching without reloading */}
      {mountedSites.map((site) => {
        const isActive = site.id === activeSite.id;
        const target = resolveSiteFrameTarget(site.url, site.mode);
        const reloadCount = reloadTokens[site.id] || 0;

        return (
          <iframe
            key={`${site.id}-${target.activeMode}-${reloadCount}`}
            src={target.src}
            title={site.name}
            onLoad={() => {
              setLoadingId((curr) => (curr === site.id ? null : curr));
            }}
            onError={() => {
              setLoadingId((curr) => (curr === site.id ? null : curr));
            }}
            sandbox={
              target.activeMode === 'relay'
                ? 'allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads allow-presentation'
                : undefined
            }
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
            allowFullScreen
            referrerPolicy="no-referrer-when-downgrade"
            className={`absolute inset-0 w-full h-full border-0 bg-white transition-opacity duration-150 ${
              isActive
                ? 'opacity-100 pointer-events-auto z-10'
                : 'opacity-0 pointer-events-none z-0'
            }`}
          />
        );
      })}

      {/* Helper banner only if user explicitly switched to Direct mode and wants to switch back or open externally */}
      {showDirectHelper && (
        <div className="absolute bottom-3 left-3 right-3 sm:left-auto sm:right-4 sm:bottom-4 sm:max-w-md z-30 bg-white/95 backdrop-blur-md border border-slate-200 rounded-2xl shadow-lg px-3.5 py-2.5 flex items-center justify-between gap-2.5">
          <p className="text-xs text-slate-600 leading-snug">
            Direct mode active. Switch to Relay if this site looks blank.
          </p>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => onSwitchMode(activeSite.id, 'relay')}
              className="min-h-[36px] px-2.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium rounded-lg inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
            >
              <Shield className="w-3.5 h-3.5" />
              <span>Use Relay</span>
            </button>
            <a
              href={activeSite.url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open in new tab"
              className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
            <button
              type="button"
              onClick={() =>
                setDismissedDirectHintIds((prev) => ({ ...prev, [activeSite.id]: true }))
              }
              aria-label="Dismiss notice"
              className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
