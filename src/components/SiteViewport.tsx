import { useEffect, useRef, useState } from 'react';
import { ExternalLink, Globe, Menu } from 'lucide-react';
import type { SiteItem } from '../types';
import { getDisplayHost, resolveSiteFrameTarget } from '../utils/url';
import { SiteFavicon } from './SiteFavicon';

interface SiteViewportProps {
  sites: SiteItem[];
  mountedIds: string[];
  activeSiteId: string | null;
  reloadTokens: Record<string, number>;
  resumeUrls: Record<string, string>;
  resumeScrolls: Record<string, number>;
  onOpenDrawer: () => void;
}

export function SiteViewport({
  sites,
  mountedIds,
  activeSiteId,
  reloadTokens,
  resumeUrls,
  resumeScrolls,
  onOpenDrawer,
}: SiteViewportProps) {
  const [loadingId, setLoadingId] = useState<string | null>(null);
  // Lock initial src per mount key so updating live history URL never reloads an active iframe
  const initialSrcMapRef = useRef<Record<string, string>>({});
  const iframeRefs = useRef<Record<string, HTMLIFrameElement | null>>({});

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
        <div className="max-w-xs w-full text-center space-y-4">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-white border border-slate-200 flex items-center justify-center text-slate-700">
            <Globe className="w-6 h-6" />
          </div>
          <p className="text-sm text-slate-500">
            Open the menu to pick or add a website.
          </p>
          <button
            type="button"
            onClick={onOpenDrawer}
            className="min-h-[44px] px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
          >
            <Menu className="w-4 h-4" />
            <span>Open Menu</span>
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

      {/* Keep-alive iframe stack so Relay/Direct sites stay exactly where you left off */}
      {mountedFrameSites.map((site) => {
        const isActive = site.id === activeSite.id;
        const reloadCount = reloadTokens[site.id] || 0;
        const baseTarget = resolveSiteFrameTarget(site.url, site.mode);
        const mountKey = `${site.id}-${baseTarget.activeMode}-${reloadCount}`;

        if (!initialSrcMapRef.current[mountKey]) {
          const savedUrl = resumeUrls[site.id];
          const resumeTarget = savedUrl
            ? resolveSiteFrameTarget(savedUrl, baseTarget.activeMode)
            : baseTarget;
          initialSrcMapRef.current[mountKey] = resumeTarget.src;
        }

        const initialSrc = initialSrcMapRef.current[mountKey];
        const savedScrollY = resumeScrolls[site.id] || 0;

        return (
          <iframe
            key={mountKey}
            ref={(el) => {
              iframeRefs.current[site.id] = el;
            }}
            src={initialSrc}
            title={site.name}
            onLoad={() => {
              setLoadingId((curr) => (curr === site.id ? null : curr));
              if (baseTarget.activeMode === 'relay' && savedScrollY > 0) {
                try {
                  iframeRefs.current[site.id]?.contentWindow?.postMessage(
                    { type: 'webdock:restore-scroll', scrollY: savedScrollY },
                    window.location.origin
                  );
                } catch {
                  // Ignore cross-origin postMessage restrictions
                }
              }
            }}
            onError={() => {
              setLoadingId((curr) => (curr === site.id ? null : curr));
            }}
            sandbox={
              baseTarget.activeMode === 'relay'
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

      {/* Minimal active-site view when in Browser Tab mode (no duplicated site list on main screen) */}
      {activeTarget.activeMode === 'tab' && (
        <div className="absolute inset-0 z-20 flex items-center justify-center p-6 bg-slate-50">
          <div className="max-w-xs w-full text-center space-y-4">
            <div className="flex flex-col items-center gap-2.5">
              <SiteFavicon url={activeSite.url} name={activeSite.name} size="md" />
              <div className="space-y-0.5 min-w-0 max-w-full">
                <h1 className="text-base font-semibold text-slate-900 truncate">
                  {activeSite.name}
                </h1>
                <p className="text-xs font-mono text-slate-500 truncate">
                  {getDisplayHost(activeSite.url)}
                </p>
              </div>
            </div>

            <a
              href={activeSite.url}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full min-h-[44px] px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
            >
              <ExternalLink className="w-4 h-4" />
              <span>Open {activeSite.name}</span>
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
