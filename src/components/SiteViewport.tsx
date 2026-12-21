import { useEffect, useRef, useState } from 'react';
import type { SiteItem } from '../types';
import { resolveSiteFrameTarget } from '../utils/url';

interface SiteViewportProps {
  sites: SiteItem[];
  mountedIds: string[];
  openSiteId: string | null;
  reloadTokens: Record<string, number>;
  resumeUrls: Record<string, string>;
  resumeScrolls: Record<string, number>;
}

export function SiteViewport({
  sites,
  mountedIds,
  openSiteId,
  reloadTokens,
  resumeUrls,
  resumeScrolls,
}: SiteViewportProps) {
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const initialSrcMapRef = useRef<Record<string, string>>({});
  const iframeRefs = useRef<Record<string, HTMLIFrameElement | null>>({});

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

  const mountedFrameSites = mountedIds
    .map((id) => sites.find((s) => s.id === id))
    .filter((s): s is SiteItem => {
      if (!s) return false;
      return resolveSiteFrameTarget(s.url, s.mode).activeMode !== 'tab';
    });

  if (mountedFrameSites.length === 0) {
    return null;
  }

  return (
    <div
      className={`absolute inset-0 bg-white overflow-hidden transition-opacity duration-150 ${
        openSiteId
          ? 'opacity-100 pointer-events-auto z-20'
          : 'opacity-0 pointer-events-none z-0'
      }`}
      aria-hidden={!openSiteId}
    >
      {openSiteId && loadingId === openSiteId && (
        <div
          aria-hidden="true"
          className="absolute top-0 left-0 right-0 h-0.5 z-30 bg-blue-100 overflow-hidden"
        >
          <div className="h-full w-1/3 bg-blue-600 rounded-full" />
        </div>
      )}

      {mountedFrameSites.map((site) => {
        const isActive = site.id === openSiteId;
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
                  // Ignore cross-origin restrictions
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
            className={`absolute inset-0 w-full h-full border-0 bg-white ${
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
