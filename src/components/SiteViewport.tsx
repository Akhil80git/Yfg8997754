import { useEffect, useState } from 'react';
import { Globe, Menu } from 'lucide-react';
import type { SiteItem } from '../types';
import { resolveSiteFrameTarget } from '../utils/url';

interface SiteViewportProps {
  sites: SiteItem[];
  mountedIds: string[];
  activeSiteId: string | null;
  reloadTokens: Record<string, number>;
  onOpenDrawerToAdd: () => void;
}

export function SiteViewport({
  sites,
  mountedIds,
  activeSiteId,
  reloadTokens,
  onOpenDrawerToAdd,
}: SiteViewportProps) {
  const [loadingId, setLoadingId] = useState<string | null>(null);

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
    </div>
  );
}
