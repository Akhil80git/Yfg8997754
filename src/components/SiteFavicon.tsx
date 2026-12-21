import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { getCachedFavicon, resolveFaviconUrl } from '../utils/faviconCache';
import { getDisplayHost } from '../utils/url';

interface SiteFaviconProps {
  url: string;
  name: string;
  size?: 'xs' | 'sm' | 'md';
}

const MONOGRAM_COLORS = [
  'bg-blue-50 text-blue-700 border-blue-200',
  'bg-emerald-50 text-emerald-700 border-emerald-200',
  'bg-amber-50 text-amber-700 border-amber-200',
  'bg-indigo-50 text-indigo-700 border-indigo-200',
  'bg-rose-50 text-rose-700 border-rose-200',
  'bg-cyan-50 text-cyan-700 border-cyan-200',
];

function getColorClass(label: string): string {
  let hash = 0;
  for (let i = 0; i < label.length; i++) {
    hash = (hash * 31 + label.charCodeAt(i)) | 0;
  }
  return MONOGRAM_COLORS[Math.abs(hash) % MONOGRAM_COLORS.length];
}

function getSafeTargetUrl(rawUrl: string): string | null {
  try {
    const normalized = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
    const parsed = new URL(normalized);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname || parsed.hostname === 'localhost') return null;

    if (/\.github\.io$/i.test(parsed.hostname)) {
      const firstSeg = parsed.pathname.split('/').filter(Boolean)[0];
      if (firstSeg) {
        return `${parsed.origin}/${firstSeg}/`;
      }
    }
    return parsed.origin + '/';
  } catch {
    return null;
  }
}

export const SiteFavicon = memo(function SiteFavicon({ url, name, size = 'md' }: SiteFaviconProps) {
  const host = useMemo(() => getDisplayHost(url), [url]);
  const targetOriginUrl = useMemo(() => getSafeTargetUrl(url), [url]);
  const initial = useMemo(() => (name.trim() || host || 'W').charAt(0).toUpperCase(), [name, host]);
  const colorClass = useMemo(() => getColorClass(name || host), [name, host]);
  const rootRef = useRef<HTMLSpanElement | null>(null);

  const [inView, setInView] = useState<boolean>(() => {
    if (!targetOriginUrl) return false;
    return getCachedFavicon(targetOriginUrl).hit;
  });
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(() => {
    if (!targetOriginUrl) return null;
    const cached = getCachedFavicon(targetOriginUrl);
    return cached.hit ? cached.url : null;
  });
  const [phase, setPhase] = useState<'direct' | 'proxy' | 'monogram'>(() => {
    if (!targetOriginUrl) return 'monogram';
    const cached = getCachedFavicon(targetOriginUrl);
    if (cached.hit) return cached.url ? 'direct' : 'monogram';
    return 'direct';
  });

  // Prioritize resolving logos for visible cards first when scrolling 100+ sites
  useEffect(() => {
    if (!targetOriginUrl || inView) return;
    const cached = getCachedFavicon(targetOriginUrl);
    if (cached.hit) {
      setInView(true);
      setResolvedUrl(cached.url);
      setPhase(cached.url ? 'direct' : 'monogram');
      return;
    }

    const node = rootRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: '260px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [targetOriginUrl, inView]);

  useEffect(() => {
    if (!targetOriginUrl) {
      setResolvedUrl(null);
      setPhase('monogram');
      return;
    }

    const cached = getCachedFavicon(targetOriginUrl);
    if (cached.hit) {
      setResolvedUrl(cached.url);
      setPhase(cached.url ? 'direct' : 'monogram');
      return;
    }

    if (!inView) return;

    let cancelled = false;
    setResolvedUrl(null);
    setPhase('direct');

    void resolveFaviconUrl(targetOriginUrl).then((foundUrl) => {
      if (cancelled) return;
      if (foundUrl) {
        setResolvedUrl(foundUrl);
        setPhase('direct');
      } else {
        setPhase('monogram');
      }
    });

    return () => {
      cancelled = true;
    };
  }, [targetOriginUrl, inView]);

  const boxSize =
    size === 'xs'
      ? 'w-5 h-5 rounded-md text-[10px]'
      : size === 'sm'
        ? 'w-7 h-7 rounded-lg text-xs'
        : 'w-9 h-9 rounded-xl text-sm';
  const imgSize =
    size === 'xs' ? 'w-3.5 h-3.5' : size === 'sm' ? 'w-4 h-4' : 'w-5 h-5';

  if (phase === 'monogram' || !targetOriginUrl || (!resolvedUrl && phase === 'direct')) {
    return (
      <span
        ref={rootRef}
        aria-hidden="true"
        className={`${boxSize} shrink-0 inline-flex items-center justify-center font-semibold border ${colorClass}`}
      >
        {initial}
      </span>
    );
  }

  const imgSrc =
    phase === 'direct' && resolvedUrl
      ? resolvedUrl
      : `/api/favicon?u=${encodeURIComponent(targetOriginUrl)}`;

  return (
    <span
      ref={rootRef}
      className={`${boxSize} shrink-0 inline-flex items-center justify-center bg-white border border-slate-200 overflow-hidden`}
    >
      <img
        src={imgSrc}
        alt=""
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => {
          setPhase((prev) => (prev === 'direct' ? 'proxy' : 'monogram'));
        }}
        className={`${imgSize} object-contain`}
      />
    </span>
  );
});
