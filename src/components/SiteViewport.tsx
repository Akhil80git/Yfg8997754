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

const DESKTOP_VIEWPORT_WIDTH = 1280;

export function SiteViewport({
  sites,
  mountedIds,
  openSiteId,
  reloadTokens,
  resumeUrls,
  resumeScrolls,
}: SiteViewportProps) {
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [containerSize, setContainerSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const containerRef = useRef<HTMLDivElement | null>(null);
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
      return resolveSiteFrameTarget(s.url, s.mode, s.previewMode).activeMode !== 'tab';
    });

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
  }, [mountedFrameSites.length]);

  if (mountedFrameSites.length === 0) {
    return null;
  }

  return (
    <div
      ref={containerRef}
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
        const previewMode = site.previewMode === 'desktop' ? 'desktop' : 'mobile';
        const baseTarget = resolveSiteFrameTarget(site.url, site.mode, previewMode);
        const mountKey = `${site.id}-${baseTarget.activeMode}-${previewMode}-${reloadCount}`;

        if (!initialSrcMapRef.current[mountKey]) {
          const savedUrl = resumeUrls[site.id];
          const resumeTarget = savedUrl
            ? resolveSiteFrameTarget(savedUrl, baseTarget.activeMode, previewMode)
            : baseTarget;
          initialSrcMapRef.current[mountKey] = resumeTarget.src;
        }

        const initialSrc = initialSrcMapRef.current[mountKey];
        const savedScrollY = resumeScrolls[site.id] || 0;

        // Per-site Desktop preview: render at 1280px width and scale cleanly into phone viewport
        const shouldScaleDesktop =
          previewMode === 'desktop' &&
          containerSize.width > 0 &&
          containerSize.width < DESKTOP_VIEWPORT_WIDTH;
        const desktopScale = shouldScaleDesktop
          ? containerSize.width / DESKTOP_VIEWPORT_WIDTH
          : 1;
        const desktopStyle = shouldScaleDesktop
          ? {
              width: `${DESKTOP_VIEWPORT_WIDTH}px`,
              height: `${Math.max(600, Math.ceil(containerSize.height / desktopScale))}px`,
              transform: `scale(${desktopScale})`,
              transformOrigin: 'top left',
            }
          : undefined;

        return (
          <iframe
            key={mountKey}
            ref={(el) => {
              iframeRefs.current[site.id] = el;
            }}
            src={initialSrc}
            title={site.name}
            style={desktopStyle}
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
            className={`absolute top-0 left-0 border-0 bg-white ${
              shouldScaleDesktop ? '' : 'w-full h-full'
            } ${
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
