import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ExternalLink, Plus, Search, Trash2, X } from 'lucide-react';
import type { SiteItem } from '../types';
import { getDisplayHost, normalizeSiteUrl, resolveSiteFrameTarget } from '../utils/url';
import { SiteFavicon } from './SiteFavicon';

interface SiteDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  sites: SiteItem[];
  activeSiteId: string | null;
  onSelectSite: (id: string) => void;
  onAddSite: (name: string, url: string) => void;
  onDeleteSite: (id: string) => void;
  focusInputSignal: number;
}

export function SiteDrawer({
  isOpen,
  onClose,
  sites,
  activeSiteId,
  onSelectSite,
  onAddSite,
  onDeleteSite,
  focusInputSignal,
}: SiteDrawerProps) {
  const [nameInput, setNameInput] = useState('');
  const [urlInput, setUrlInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (focusInputSignal > 0 && isOpen) {
      const timer = setTimeout(() => {
        nameInputRef.current?.focus();
      }, 120);
      return () => clearTimeout(timer);
    }
  }, [focusInputSignal, isOpen]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen && window.innerWidth < 1024) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const filteredSites = sites.filter((site) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      site.name.toLowerCase().includes(q) ||
      site.url.toLowerCase().includes(q)
    );
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const check = normalizeSiteUrl(urlInput);
    if (!check.valid) {
      setFormError(check.error || 'Please enter a valid URL.');
      return;
    }

    const cleanName = nameInput.trim() || getDisplayHost(check.url);
    onAddSite(cleanName, check.url);
    setNameInput('');
    setUrlInput('');
    setFormError(null);
  };

  return (
    <>
      {/* Mobile backdrop overlay */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className={`fixed inset-0 z-40 bg-slate-950/40 backdrop-blur-[2px] transition-opacity duration-200 lg:hidden ${
          isOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
      />

      {/* Vertical Drawer (Mobile slide-over, Desktop collapsible sidebar) */}
      <aside
        aria-label="Website switcher menu"
        className={`fixed inset-y-0 left-0 z-50 flex flex-col w-[86vw] max-w-[330px] bg-white border-r border-slate-200 shadow-xl transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] lg:static lg:z-20 lg:shadow-none lg:transition-none ${
          isOpen
            ? 'translate-x-0 lg:flex lg:w-[310px] lg:shrink-0'
            : '-translate-x-full lg:hidden'
        }`}
      >
        {/* Drawer Header */}
        <div className="shrink-0 flex items-center justify-between gap-3 px-4 h-13 border-b border-slate-200">
          <div className="flex items-baseline gap-2 min-w-0">
            <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
              WebDock
            </span>
            <span className="text-xs text-slate-500 tabular-nums whitespace-nowrap">
              {sites.length} {sites.length === 1 ? 'site' : 'sites'}
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close site menu"
            className="min-h-[44px] min-w-[44px] -mr-2 inline-flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Filter input when user has multiple sites */}
        {sites.length > 3 && (
          <div className="shrink-0 px-3 pt-3 pb-1">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search saved sites..."
                aria-label="Search saved sites"
                className="w-full h-10 pl-9 pr-8 text-sm bg-slate-50 border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-blue-600 transition-colors"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 w-7 h-7 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Vertical Scrollable List of Saved Websites */}
        <div className="flex-1 overflow-y-auto px-3 py-2.5 space-y-1">
          {filteredSites.length === 0 ? (
            <div className="py-10 px-4 text-center">
              <p className="text-sm font-medium text-slate-700">
                {sites.length === 0 ? 'No websites saved yet' : 'No matching sites'}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                {sites.length === 0
                  ? 'Add a name and URL below to open any website here.'
                  : 'Try another keyword or clear your search.'}
              </p>
            </div>
          ) : (
            filteredSites.map((site) => {
              const isActive = site.id === activeSiteId;
              const host = getDisplayHost(site.url);
              const { activeMode } = resolveSiteFrameTarget(site.url, site.mode);
              const isTabMode = activeMode === 'tab';

              const rowContent = (
                <>
                  <SiteFavicon url={site.url} name={site.name} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`text-sm truncate ${
                          isActive ? 'font-semibold text-blue-700' : 'font-medium text-slate-900'
                        }`}
                      >
                        {site.name}
                      </span>
                      {isTabMode && (
                        <ExternalLink
                          aria-hidden="true"
                          className="w-3 h-3 shrink-0 text-slate-400"
                        />
                      )}
                    </div>
                    <p className="text-xs text-slate-500 font-mono truncate mt-0.5">
                      {host}
                    </p>
                  </div>
                </>
              );

              return (
                <div
                  key={site.id}
                  className={`group flex items-center gap-1.5 rounded-xl transition-colors ${
                    isActive
                      ? 'bg-blue-50/90 text-slate-900'
                      : 'hover:bg-slate-100/80 text-slate-800'
                  }`}
                >
                  {isTabMode ? (
                    <a
                      href={site.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => {
                        onSelectSite(site.id);
                        if (window.innerWidth < 1024) {
                          onClose();
                        }
                      }}
                      className="flex-1 min-w-0 min-h-[54px] flex items-center gap-3 pl-2.5 pr-1 py-2 text-left rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                    >
                      {rowContent}
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        onSelectSite(site.id);
                        if (window.innerWidth < 1024) {
                          onClose();
                        }
                      }}
                      className="flex-1 min-w-0 min-h-[54px] flex items-center gap-3 pl-2.5 pr-1 py-2 text-left rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                    >
                      {rowContent}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => onDeleteSite(site.id)}
                    aria-label={`Remove ${site.name}`}
                    title={`Remove ${site.name}`}
                    className="min-h-[44px] min-w-[44px] shrink-0 inline-flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 lg:opacity-0 lg:group-hover:opacity-100 focus-visible:opacity-100 transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Vertical Bottom: Add Name & URL Form */}
        <div className="shrink-0 border-t border-slate-200 bg-slate-50 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <form onSubmit={handleSubmit} className="space-y-2.5" noValidate>
            <div className="flex items-center justify-between">
              <label
                htmlFor="site-name-input"
                className="text-xs font-semibold text-slate-700"
              >
                Add Website
              </label>
            </div>

            <div>
              <input
                ref={nameInputRef}
                id="site-name-input"
                type="text"
                value={nameInput}
                onChange={(e) => {
                  setNameInput(e.target.value);
                  if (formError) setFormError(null);
                }}
                placeholder="Name (e.g. Wikipedia)"
                aria-label="Website name"
                className="w-full h-11 px-3 text-sm bg-white border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 transition-colors"
              />
            </div>

            <div>
              <input
                id="site-url-input"
                type="url"
                inputMode="url"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={urlInput}
                onChange={(e) => {
                  setUrlInput(e.target.value);
                  if (formError) setFormError(null);
                }}
                placeholder="URL (e.g. wikipedia.org)"
                aria-label="Website URL"
                className="w-full h-11 px-3 text-sm font-mono bg-white border border-slate-200 rounded-xl text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:border-blue-600 transition-colors"
              />
            </div>

            {formError && (
              <p role="alert" className="text-xs text-rose-600 font-medium px-0.5">
                {formError}
              </p>
            )}

            <button
              type="submit"
              className="w-full min-h-[44px] px-4 py-2.5 bg-blue-600 hover:bg-blue-700 active:scale-[0.99] text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-all whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
            >
              <Plus className="w-4 h-4" />
              <span>Add & Open</span>
            </button>
          </form>
        </div>
      </aside>
    </>
  );
}
