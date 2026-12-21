import { useState } from 'react';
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

export function SiteFavicon({ url, name, size = 'md' }: SiteFaviconProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const host = getDisplayHost(url);
  const initial = (name.trim() || host || 'W').charAt(0).toUpperCase();
  const faviconSrc = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`;

  const boxSize =
    size === 'xs'
      ? 'w-5 h-5 rounded-md text-[10px]'
      : size === 'sm'
        ? 'w-7 h-7 rounded-lg text-xs'
        : 'w-9 h-9 rounded-xl text-sm';
  const imgSize =
    size === 'xs' ? 'w-3.5 h-3.5' : size === 'sm' ? 'w-4 h-4' : 'w-5 h-5';

  if (imgFailed || !host || host === 'localhost') {
    return (
      <span
        aria-hidden="true"
        className={`${boxSize} shrink-0 inline-flex items-center justify-center font-semibold border ${getColorClass(name || host)}`}
      >
        {initial}
      </span>
    );
  }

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
        onError={() => setImgFailed(true)}
        className={`${imgSize} object-contain`}
      />
    </span>
  );
}
