import { useRef, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  GitBranch,
  Globe,
  Loader2,
  Shield,
  Square,
} from 'lucide-react';
import type { FrameMode } from '../types';
import {
  fetchGitHubDeployedSites,
  formatResetTime,
  parseGitHubUsername,
  scanGitHubDeployments,
  type DiscoveredDeploySite,
  type GitHubRateLimit,
  type GitHubRepoSummary,
  type GitHubScanProgress,
} from '../utils/githubImport';

interface GitHubImportCardProps {
  onImportSites: (
    items: Array<{ name: string; url: string; mode: FrameMode }>
  ) => { added: number; skipped: number };
}

interface SummaryState {
  username: string;
  totalRepos: number;
  foundCount: number;
  addedCount: number;
  skippedCount: number;
  readmesScanned: number;
  deploymentsScanned: number;
  platformCounts: Array<[string, number]>;
  aborted: boolean;
  rateLimited: boolean;
}

const MODE_OPTIONS: Array<{ mode: FrameMode; label: string; icon: typeof ExternalLink }> = [
  { mode: 'tab', label: 'Tab', icon: ExternalLink },
  { mode: 'relay', label: 'Relay', icon: Shield },
  { mode: 'direct', label: 'Direct', icon: Globe },
];

function computePlatformCounts(items: DiscoveredDeploySite[]): Array<[string, number]> {
  const map = new Map<string, number>();
  for (const item of items) {
    map.set(item.platform, (map.get(item.platform) || 0) + 1);
  }
  return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
}

export function GitHubImportCard({ onImportSites }: GitHubImportCardProps) {
  const [usernameInput, setUsernameInput] = useState('');
  const [modeInput, setModeInput] = useState<FrameMode>('tab');
  const [scanReadmes, setScanReadmes] = useState(true);
  const [isScanning, setIsScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<GitHubScanProgress | null>(null);
  const [rateLimit, setRateLimit] = useState<GitHubRateLimit | null>(null);
  const [summary, setSummary] = useState<SummaryState | null>(null);
  const [unresolvedRepos, setUnresolvedRepos] = useState<GitHubRepoSummary[]>([]);
  const [allDiscovered, setAllDiscovered] = useState<DiscoveredDeploySite[]>([]);

  const abortRef = useRef<AbortController | null>(null);

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const handleImportSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = parseGitHubUsername(usernameInput);
    if (!parsed) {
      setError('Enter a valid GitHub username or profile URL.');
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setError(null);
    setSummary(null);
    setUnresolvedRepos([]);
    setAllDiscovered([]);
    setIsScanning(true);

    try {
      const result = await fetchGitHubDeployedSites({
        username: parsed,
        scanReadmes,
        signal: controller.signal,
        onProgress: (p) => {
          setProgress(p);
          if (p.rateLimit) setRateLimit(p.rateLimit);
        },
      });

      if (result.rateLimit) setRateLimit(result.rateLimit);

      const { added, skipped } = onImportSites(
        result.discovered.map((item) => ({
          name: item.name,
          url: item.url,
          mode: modeInput,
        }))
      );

      setAllDiscovered(result.discovered);
      setUnresolvedRepos(result.unresolvedRepos);
      setSummary({
        username: result.username,
        totalRepos: result.totalRepos,
        foundCount: result.discovered.length,
        addedCount: added,
        skippedCount: skipped,
        readmesScanned: result.readmesScanned,
        deploymentsScanned: 0,
        platformCounts: computePlatformCounts(result.discovered),
        aborted: result.aborted,
        rateLimited: result.rateLimited,
      });
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(
          err instanceof Error
            ? err.message
            : 'Could not fetch GitHub repositories. Please try again.'
        );
      }
    } finally {
      setIsScanning(false);
      setProgress(null);
    }
  };

  const handleDeepDeploymentsScan = async () => {
    if (unresolvedRepos.length === 0 || isScanning) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setError(null);
    setIsScanning(true);

    try {
      const result = await scanGitHubDeployments({
        repos: unresolvedRepos,
        initialRateLimit: rateLimit,
        signal: controller.signal,
        onProgress: (p) => {
          setProgress(p);
          if (p.rateLimit) setRateLimit(p.rateLimit);
        },
      });

      if (result.rateLimit) setRateLimit(result.rateLimit);

      const { added, skipped } = onImportSites(
        result.discovered.map((item) => ({
          name: item.name,
          url: item.url,
          mode: modeInput,
        }))
      );

      const merged = [...allDiscovered, ...result.discovered];
      setAllDiscovered(merged);
      setUnresolvedRepos((prev) => prev.slice(result.scannedCount));
      setSummary((prev) =>
        prev
          ? {
              ...prev,
              foundCount: merged.length,
              addedCount: prev.addedCount + added,
              skippedCount: prev.skippedCount + skipped,
              deploymentsScanned: prev.deploymentsScanned + result.scannedCount,
              platformCounts: computePlatformCounts(merged),
              rateLimited: prev.rateLimited || result.rateLimited,
              aborted: controller.signal.aborted,
            }
          : null
      );
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(
          err instanceof Error
            ? err.message
            : 'Deployments scan stopped early. Please try again later.'
        );
      }
    } finally {
      setIsScanning(false);
      setProgress(null);
    }
  };

  const canScanDeployments =
    !isScanning &&
    summary !== null &&
    unresolvedRepos.length > 0 &&
    (!rateLimit || rateLimit.remaining >= 2);

  return (
    <section
      aria-label="Import deployed sites from GitHub"
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 shadow-sm"
    >
      <div className="flex items-start justify-between gap-2 mb-3">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 inline-flex items-center justify-center shrink-0">
            <GitBranch className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Import from GitHub
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Extracts deployed Vercel, Netlify, Render, Pages &amp; custom URLs
            </p>
          </div>
        </div>

        {rateLimit && (
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap shrink-0 pt-0.5">
            {rateLimit.remaining}/{rateLimit.limit} left
          </span>
        )}
      </div>

      <form onSubmit={handleImportSubmit} className="space-y-3" noValidate>
        <input
          type="text"
          inputMode="text"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          value={usernameInput}
          onChange={(e) => {
            setUsernameInput(e.target.value);
            if (error) setError(null);
          }}
          placeholder="GitHub username or URL (e.g. octocat)"
          aria-label="GitHub username or profile URL"
          disabled={isScanning}
          className="w-full h-11 px-3 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:bg-white dark:focus:bg-slate-800 focus:border-blue-600 disabled:opacity-60 transition-colors"
        />

        <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 select-none cursor-pointer">
          <input
            type="checkbox"
            checked={scanReadmes}
            onChange={(e) => setScanReadmes(e.target.checked)}
            disabled={isScanning}
            className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
          />
          <span>
            Also scan READMEs for live links (does not use GitHub API limit)
          </span>
        </label>

        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
            {MODE_OPTIONS.map(({ mode, label, icon: Icon }) => {
              const selected = modeInput === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  disabled={isScanning}
                  onClick={() => setModeInput(mode)}
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-60 ${
                    selected
                      ? 'bg-white dark:bg-slate-700 text-blue-700 dark:text-blue-300 shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>

          {isScanning ? (
            <button
              type="button"
              onClick={handleStop}
              className="min-h-[44px] px-5 bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>Stop</span>
            </button>
          ) : (
            <button
              type="submit"
              className="min-h-[44px] px-5 bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white active:scale-[0.99] text-white dark:text-slate-900 text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 transition-all whitespace-nowrap shrink-0"
            >
              <GitBranch className="w-4 h-4" />
              <span>Fetch Live Sites</span>
            </button>
          )}
        </div>
      </form>

      {/* Live Scan Progress */}
      {isScanning && progress && (
        <div className="mt-3 p-3 rounded-xl bg-blue-50/70 dark:bg-blue-950/40 border border-blue-100 dark:border-blue-900 space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-medium text-blue-800 dark:text-blue-200">
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            <span className="truncate">{progress.message}</span>
            {progress.foundCount > 0 && (
              <span className="ml-auto text-blue-700 dark:text-blue-300 tabular-nums shrink-0">
                {progress.foundCount} found
              </span>
            )}
          </div>
          {progress.phase === 'readme' && progress.readmesTotal > 0 && (
            <div className="h-1.5 w-full rounded-full bg-blue-100 dark:bg-blue-900 overflow-hidden">
              <div
                className="h-full bg-blue-600 transition-all duration-150"
                style={{
                  width: `${Math.min(
                    100,
                    Math.round((progress.readmesScanned / progress.readmesTotal) * 100)
                  )}%`,
                }}
              />
            </div>
          )}
          {progress.phase === 'deployments' && progress.deploymentsTotal > 0 && (
            <div className="h-1.5 w-full rounded-full bg-blue-100 dark:bg-blue-900 overflow-hidden">
              <div
                className="h-full bg-blue-600 transition-all duration-150"
                style={{
                  width: `${Math.min(
                    100,
                    Math.round(
                      (progress.deploymentsScanned / progress.deploymentsTotal) * 100
                    )
                  )}%`,
                }}
              />
            </div>
          )}
        </div>
      )}

      {/* Error */}
      {error && (
        <p role="alert" className="mt-3 text-xs text-rose-600 font-medium">
          {error}
        </p>
      )}

      {/* Import Summary */}
      {summary && !isScanning && (
        <div className="mt-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 space-y-2">
          <div className="flex items-start gap-2 text-xs text-slate-800 dark:text-slate-100">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <div className="min-w-0 space-y-0.5">
              <p className="font-medium">
                {summary.addedCount > 0
                  ? `Added ${summary.addedCount} live site${summary.addedCount === 1 ? '' : 's'} from @${summary.username}`
                  : `No new live sites found for @${summary.username}`}
              </p>
              <p className="text-slate-500 dark:text-slate-400 tabular-nums">
                {summary.totalRepos} repos checked
                {summary.readmesScanned > 0 ? ` · ${summary.readmesScanned} READMEs scanned` : ''}
                {summary.deploymentsScanned > 0
                  ? ` · ${summary.deploymentsScanned} deployments checked`
                  : ''}
                {summary.skippedCount > 0 ? ` · ${summary.skippedCount} already saved` : ''}
                {summary.aborted ? ' · Stopped early' : ''}
              </p>
            </div>
          </div>

          {summary.platformCounts.length > 0 && (
            <p className="text-[11px] text-slate-600 dark:text-slate-300 pl-6 leading-relaxed">
              {summary.platformCounts
                .map(([platform, count]) => `${platform}: ${count}`)
                .join(' · ')}
            </p>
          )}

          {summary.rateLimited && rateLimit && (
            <p className="text-[11px] text-amber-700 dark:text-amber-300 pl-6">
              GitHub API limit reached. Resets in {formatResetTime(rateLimit.resetAt)}.
            </p>
          )}

          {canScanDeployments && (
            <div className="pl-6 pt-0.5">
              <button
                type="button"
                onClick={handleDeepDeploymentsScan}
                className="min-h-[34px] px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-blue-200 dark:hover:border-blue-700 hover:bg-blue-50/50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:text-blue-700 dark:hover:text-blue-300 transition-colors"
              >
                Check {Math.min(unresolvedRepos.length, rateLimit ? Math.floor(rateLimit.remaining / 2) : 20)} more via Deployments API
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
