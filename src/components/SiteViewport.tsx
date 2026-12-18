import { useEffect, useState } from 'react';
import { ExternalLink, Globe, Menu } from 'lucide-react';
import type { FrameMode, SiteItem } from '../types';
import { getDisplayHost, resolveSiteFrameTarget } from '../utils/url';
import { SiteFavicon } from './SiteFavicon';

interface SiteViewportProps {
  sites: SiteItem[];
  mountedIds: string[];
  activeSiteId: string | null;
  reloadTokens: Record<string, number>;
  onSelectSite: (siteId: string) => void;
  onOpenDrawerToAdd: () => void;
  onSwitchMode: (siteId: string, mode: FrameMode) => void;
}

export function SiteViewport({
  sites,
  mountedIds,
  activeSiteId,
  reloadTokens,
  onSelectSite,
  onOpenDrawerToAdd,
}: SiteViewportProps) {
  const [loadingId, setLoadingId] = useState<string | null>(null);

  const activeSite = sites.find((s) => s.id === activeSiteId) ?? null;
  const activeTarget = activeSite
    ? resolveSiteFrameTarget(activeSite.url, activeSite.mode)
    : null;

  useEffect(() => {
    if (!activeSiteId || activeTarget?.activeMode === 'tab') {
      setLoadingId(null);
      return;
    }
    setLoadingId(activeSiteId);
    const timeout = setTimeout(() => {
      setLoadingId((curr) => (curr === activeSiteId ? null : curr));
    }, 5000);
    return () => clearTimeout(timeout);
  }, [activeSiteId, reloadTokens[activeSiteId ?? ''], activeTarget?.activeMode]);

  if (!activeSite || !activeTarget) {
    return (
      <div className="flex-1 flex items-center justify-center p-6 bg-slate-50">
        <div className="max-w-sm w-full text-center space-y-4">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-white border border-slate-200 flex items-center justify-center text-slate-700">
            <Globe className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-semibold text-slate-900">No website saved</h1>
            <p className="text-sm text-slate-500">
              Open the menu to add a name and URL at the bottom.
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

  const mountedFrameSites = mountedIds
    .map((id) => sites.find((s) => s.id === id))
    .filter((s): s is SiteItem => {
      if (!s) return false;
      return resolveSiteFrameTarget(s.url, s.mode).activeMode !== 'tab';
    });

  return (
    <div className="flex-1 relative bg-slate-50 overflow-hidden">
      {/* Subtle top loading bar for framed modes */}
      {loadingId === activeSite.id && activeTarget.activeMode !== 'tab' && (
        <div
          aria-hidden="true"
          className="absolute top-0 left-0 right-0 h-0.5 z-30 bg-blue-100 overflow-hidden"
        >
          <div className="h-full w-1/3 bg-blue-600 rounded-full" />
        </div>
      )}

      {/* Keep-alive iframe stack for Relay/Direct sites */}
      {mountedFrameSites.map((site) => {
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

      {/* 1-tap full-tab launcher grid so closing a Custom Tab returns straight to all saved sites */}
      {activeTarget.activeMode === 'tab' && (
        <div className="absolute inset-0 z-20 overflow-y-auto bg-slate-50 p-4 sm:p-6">
          <div className="max-w-3xl mx-auto space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {sites.map((site) => {
                const isSelected = site.id === activeSite.id;
                const siteTarget = resolveSiteFrameTarget(site.url, site.mode);
                const isTab = siteTarget.activeMode === 'tab';

                const inner = (
                  <>
                    <SiteFavicon url={site.url} name={site.name} size="md" />
                    <div className="min-w-0 flex-1">
                      <p
                        className={`text-sm truncate ${
                          isSelected
                            ? 'font-semibold text-blue-700'
                            : 'font-medium text-slate-900'
                        }`}
                      >
                        {site.name}
                      </p>
                      <p className="text-xs font-mono text-slate-500 truncate mt-0.5">
                        {getDisplayHost(site.url)}
                      </p>
                    </div>
                    <ExternalLink
                      aria-hidden="true"
                      className={`w-4 h-4 shrink-0 ${
                        isSelected ? 'text-blue-600' : 'text-slate-400'
                      }`}
                    />
                  </>
                );

                const baseClasses = `min-h-[68px] px-3.5 py-3 rounded-2xl border flex items-center gap-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                  isSelected
                    ? 'bg-blue-50/70 border-blue-200'
                    : 'bg-white border-slate-200 hover:bg-slate-100/70'
                }`;

                return isTab ? (
                  <a
                    key={site.id}
                    href={site.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => onSelectSite(site.id)}
                    className={baseClasses}
                  >
                    {inner}
                  </a>
                ) : (
                  <button
                    key={site.id}
                    type="button"
                    onClick={() => onSelectSite(site.id)}
                    className={baseClasses}
                  >
                    {inner}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
