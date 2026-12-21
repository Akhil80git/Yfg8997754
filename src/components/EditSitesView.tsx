import { memo, useDeferredValue, useMemo, useState, type FormEvent } from 'react';
import {
  Check,
  ExternalLink,
  Globe,
  Monitor,
  Pencil,
  Plus,
  Search,
  Shield,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import type { FrameMode, PreviewMode, SiteItem } from '../types';
import { getDisplayHost, normalizeSiteUrl, resolveSiteFrameTarget } from '../utils/url';
import { SiteFavicon } from './SiteFavicon';
import { GitHubImportCard } from './GitHubImportCard';

interface EditSitesViewProps {
  sites: SiteItem[];
  onAddSite: (name: string, url: string, mode: FrameMode) => void;
  onImportSites: (
    items: Array<{ name: string; url: string; mode: FrameMode }>
  ) => { added: number; skipped: number };
  onUpdateSite: (
    id: string,
    name: string,
    url: string,
    mode: FrameMode,
    previewMode: PreviewMode
  ) => void;
  onDeleteSite: (id: string) => void;
  onClearAllSites: () => void;
}

const MODE_OPTIONS: Array<{ mode: FrameMode; label: string; icon: typeof ExternalLink }> = [
  { mode: 'tab', label: 'Tab', icon: ExternalLink },
  { mode: 'relay', label: 'Relay', icon: Shield },
  { mode: 'direct', label: 'Direct', icon: Globe },
];

const INITIAL_EDIT_LIST_LIMIT = 60;

export const EditSitesView = memo(function EditSitesView({
  sites,
  onAddSite,
  onImportSites,
  onUpdateSite,
  onDeleteSite,
  onClearAllSites,
}: EditSitesViewProps) {
  const [nameInput, setNameInput] = useState('');
  const [urlInput, setUrlInput] = useState('');
  const [modeInput, setModeInput] = useState<FrameMode>('tab');
  const [addError, setAddError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearch = useDeferredValue(searchQuery);
  const [showAllSites, setShowAllSites] = useState(false);
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editUrl, setEditUrl] = useState('');
  const [editMode, setEditMode] = useState<FrameMode>('tab');
  const [editPreviewMode, setEditPreviewMode] = useState<PreviewMode>('mobile');
  const [editError, setEditError] = useState<string | null>(null);

  const handleAddSubmit = (e: FormEvent) => {
    e.preventDefault();
    const check = normalizeSiteUrl(urlInput);
    if (!check.valid) {
      setAddError(check.error || 'Please enter a valid URL.');
      return;
    }
    const cleanName = nameInput.trim() || getDisplayHost(check.url);
    onAddSite(cleanName, check.url, modeInput);
    setNameInput('');
    setUrlInput('');
    setModeInput('tab');
    setAddError(null);
  };

  const startEditing = (site: SiteItem) => {
    setEditingId(site.id);
    setEditName(site.name);
    setEditUrl(site.url);
    setEditMode(resolveSiteFrameTarget(site.url, site.mode).activeMode);
    setEditPreviewMode(site.previewMode === 'desktop' ? 'desktop' : 'mobile');
    setEditError(null);
  };

  const cancelEditing = () => {
    setEditingId(null);
    setEditError(null);
  };

  const handleSaveEdit = (e: FormEvent, siteId: string) => {
    e.preventDefault();
    const check = normalizeSiteUrl(editUrl);
    if (!check.valid) {
      setEditError(check.error || 'Please enter a valid URL.');
      return;
    }
    const cleanName = editName.trim() || getDisplayHost(check.url);
    onUpdateSite(siteId, cleanName, check.url, editMode, editPreviewMode);
    setEditingId(null);
    setEditError(null);
  };

  const filteredSites = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    if (!q) return sites;
    return sites.filter(
      (site) => site.name.toLowerCase().includes(q) || site.url.toLowerCase().includes(q)
    );
  }, [sites, deferredSearch]);

  const visibleSites =
    showAllSites || deferredSearch.trim()
      ? filteredSites
      : filteredSites.slice(0, INITIAL_EDIT_LIST_LIMIT);
  const hiddenCount = filteredSites.length - visibleSites.length;

  return (
    <div className="flex-1 overflow-y-auto wd-scroll-gpu bg-slate-50">
      <div className="max-w-2xl mx-auto p-4 sm:p-6 space-y-6">
        {/* Add New Website Card */}
        <section
          aria-label="Add website"
          className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-sm"
        >
          <h2 className="text-sm font-semibold text-slate-900 mb-3">Add Website</h2>
          <form onSubmit={handleAddSubmit} className="space-y-3" noValidate>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                value={nameInput}
                onChange={(e) => {
                  setNameInput(e.target.value);
                  if (addError) setAddError(null);
                }}
                placeholder="Name (e.g. GitHub)"
                aria-label="Website name"
                className="w-full h-11 px-3 text-sm bg-slate-50 border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-blue-600 transition-colors"
              />
              <input
                type="url"
                inputMode="url"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={urlInput}
                onChange={(e) => {
                  setUrlInput(e.target.value);
                  if (addError) setAddError(null);
                }}
                placeholder="URL (e.g. github.com)"
                aria-label="Website URL"
                className="w-full h-11 px-3 text-sm font-mono bg-slate-50 border border-slate-200 rounded-xl text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-blue-600 transition-colors"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
                {MODE_OPTIONS.map(({ mode, label, icon: Icon }) => {
                  const selected = modeInput === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setModeInput(mode)}
                      className={`min-h-[36px] px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                        selected
                          ? 'bg-white text-blue-700 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>

              <button
                type="submit"
                className="min-h-[44px] px-5 bg-blue-600 hover:bg-blue-700 active:scale-[0.99] text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-all whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>Add Site</span>
              </button>
            </div>

            {addError && (
              <p role="alert" className="text-xs text-rose-600 font-medium">
                {addError}
              </p>
            )}
          </form>
        </section>

        {/* Bulk Import Deployed Sites from GitHub */}
        <GitHubImportCard onImportSites={onImportSites} />

        {/* Saved Websites List for Editing / Deleting */}
        <section aria-label="Manage saved websites" className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Saved Sites{' '}
              <span className="text-slate-400 font-normal tabular-nums">
                ({sites.length})
              </span>
            </h2>

            {sites.length > 1 && (
              <div className="flex items-center gap-1.5">
                {confirmClearAll ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setConfirmClearAll(false)}
                      className="min-h-[34px] px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-medium text-slate-700"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmClearAll(false);
                        setShowAllSites(false);
                        onClearAllSites();
                      }}
                      className="min-h-[34px] px-2.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-xs font-semibold text-white"
                    >
                      Confirm clear
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClearAll(true)}
                    className="min-h-[34px] px-2.5 rounded-lg text-xs font-medium text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                  >
                    Clear all
                  </button>
                )}
              </div>
            )}
          </div>

          {sites.length > 4 && (
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search saved sites..."
                aria-label="Search saved sites"
                className="w-full h-10 pl-9 pr-9 text-sm bg-white border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 transition-colors"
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
          )}

          {filteredSites.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center">
              <p className="text-sm font-medium text-slate-700">
                {sites.length === 0 ? 'No websites saved yet' : 'No matching sites'}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                {sites.length === 0
                  ? 'Add a name and URL above to get started.'
                  : 'Try another search keyword.'}
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {visibleSites.map((site) => {
                const isEditing = editingId === site.id;
                const resolvedMode = resolveSiteFrameTarget(site.url, site.mode).activeMode;

                if (isEditing) {
                  return (
                    <form
                      key={site.id}
                      onSubmit={(e) => handleSaveEdit(e, site.id)}
                      className="bg-white border-2 border-blue-200 rounded-2xl p-3.5 space-y-2.5 shadow-sm"
                      noValidate
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={editName}
                          onChange={(e) => {
                            setEditName(e.target.value);
                            if (editError) setEditError(null);
                          }}
                          placeholder="Website name"
                          aria-label="Edit website name"
                          className="w-full h-10 px-3 text-sm bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:bg-white focus:border-blue-600"
                        />
                        <input
                          type="url"
                          inputMode="url"
                          autoCapitalize="none"
                          autoCorrect="off"
                          spellCheck={false}
                          value={editUrl}
                          onChange={(e) => {
                            setEditUrl(e.target.value);
                            if (editError) setEditError(null);
                          }}
                          placeholder="Website URL"
                          aria-label="Edit website URL"
                          className="w-full h-10 px-3 text-sm font-mono bg-slate-50 border border-slate-200 rounded-xl text-slate-900 focus:outline-none focus:bg-white focus:border-blue-600"
                        />
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
                            {MODE_OPTIONS.map(({ mode, label, icon: Icon }) => {
                              const selected = editMode === mode;
                              return (
                                <button
                                  key={mode}
                                  type="button"
                                  onClick={() => setEditMode(mode)}
                                  className={`min-h-[34px] px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1 transition-colors ${
                                    selected
                                      ? 'bg-white text-blue-700 shadow-xs'
                                      : 'text-slate-600 hover:text-slate-900'
                                  }`}
                                >
                                  <Icon className="w-3 h-3" />
                                  <span>{label}</span>
                                </button>
                              );
                            })}
                          </div>

                          <div
                            className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl"
                            aria-label="Preview size for this site"
                          >
                            <button
                              type="button"
                              onClick={() => setEditPreviewMode('mobile')}
                              className={`min-h-[34px] px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1 transition-colors ${
                                editPreviewMode === 'mobile'
                                  ? 'bg-white text-blue-700 shadow-xs'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              <Smartphone className="w-3 h-3" />
                              <span>Mobile</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditPreviewMode('desktop')}
                              className={`min-h-[34px] px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1 transition-colors ${
                                editPreviewMode === 'desktop'
                                  ? 'bg-white text-blue-700 shadow-xs'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              <Monitor className="w-3 h-3" />
                              <span>Desktop</span>
                            </button>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={cancelEditing}
                            className="min-h-[38px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium inline-flex items-center gap-1"
                          >
                            <X className="w-3.5 h-3.5" />
                            <span>Cancel</span>
                          </button>
                          <button
                            type="submit"
                            className="min-h-[38px] px-3.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Save</span>
                          </button>
                        </div>
                      </div>

                      {editError && (
                        <p role="alert" className="text-xs text-rose-600 font-medium">
                          {editError}
                        </p>
                      )}
                    </form>
                  );
                }

                return (
                  <div
                    key={site.id}
                    className="wd-card-cv bg-white border border-slate-200 rounded-2xl px-3.5 py-2.5 flex items-center gap-3"
                  >
                    <SiteFavicon url={site.url} name={site.name} size="md" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-slate-900 truncate">
                        {site.name}
                      </p>
                      <p className="text-xs font-mono text-slate-500 truncate mt-0.5">
                        {getDisplayHost(site.url)}{' '}
                        <span className="font-sans text-slate-400">
                          · {resolvedMode === 'tab' ? 'Tab' : resolvedMode === 'relay' ? 'Relay' : 'Direct'}
                          {site.previewMode === 'desktop' ? ' · Desktop' : ''}
                        </span>
                      </p>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => startEditing(site)}
                        aria-label={`Edit ${site.name}`}
                        title={`Edit ${site.name}`}
                        className="min-h-[42px] min-w-[42px] inline-flex items-center justify-center rounded-xl text-slate-500 hover:text-blue-700 hover:bg-blue-50 transition-colors"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteSite(site.id)}
                        aria-label={`Delete ${site.name}`}
                        title={`Delete ${site.name}`}
                        className="min-h-[42px] min-w-[42px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}

              {hiddenCount > 0 && (
                <div className="pt-1 flex justify-center">
                  <button
                    type="button"
                    onClick={() => setShowAllSites(true)}
                    className="min-h-[42px] px-5 rounded-xl bg-white border border-slate-200 hover:border-blue-200 hover:bg-blue-50/40 text-sm font-medium text-slate-700 transition-colors"
                  >
                    Show all {filteredSites.length} sites ({hiddenCount} more)
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
});
