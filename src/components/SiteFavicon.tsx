import { useEffect, useState } from 'react';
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

export function SiteFavicon({ url, name, size = 'md' }: SiteFaviconProps) {
  const [stage, setStage] = useState<'api' | 'direct' | 'fallback'>('api');
  const host = getDisplayHost(url);
  const targetOriginUrl = getSafeTargetUrl(url);
  const initial = (name.trim() || host || 'W').charAt(0).toUpperCase();

  useEffect(() => {
    setStage('api');
  }, [targetOriginUrl]);

  const boxSize =
    size === 'xs'
      ? 'w-5 h-5 rounded-md text-[10px]'
      : size === 'sm'
        ? 'w-7 h-7 rounded-lg text-xs'
        : 'w-9 h-9 rounded-xl text-sm';
  const imgSize =
    size === 'xs' ? 'w-3.5 h-3.5' : size === 'sm' ? 'w-4 h-4' : 'w-5 h-5';

  if (stage === 'fallback' || !targetOriginUrl) {
    return (
      <span
        aria-hidden="true"
        className={`${boxSize} shrink-0 inline-flex items-center justify-center font-semibold border ${getColorClass(name || host)}`}
      >
        {initial}
      </span>
    );
  }

  // Primary: /api/favicon parses real <link rel="icon">, data: SVGs, manifest icons, and common paths.
  // Secondary: direct origin /favicon.ico fallback if the API endpoint is unreachable.
  const faviconSrc =
    stage === 'api'
      ? `/api/favicon?u=${encodeURIComponent(targetOriginUrl)}`
      : `${targetOriginUrl}favicon.ico`;

  return (
    <span
      className={`${boxSize} shrink-0 inline-flex items-center justify-center bg-white border border-slate-200 overflow-hidden`}
    >
      <img
        src={faviconSrc}
        alt=""
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setStage((prev) => (prev === 'api' ? 'direct' : 'fallback'))}
        className={`${imgSize} object-contain`}
      />
    </span>
  );
}
