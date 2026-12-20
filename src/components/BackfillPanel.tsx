import { useCallback, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardPaste,
  Download,
  Eraser,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { ProgressBar } from './ProgressBar';
import { SectionHeader } from './SectionHeader';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  applyBackfillUpdates,
  applyGenreNormalization,
  listAllRemainingTitles,
  type TitleBackfillPatch,
} from '../lib/data';
import {
  buildBackfillTemplateCsv,
  findActionOnlyCleanupCandidates,
  parseBackfillCsv,
  planFullGenreCleanup,
  planGenreCasingNormalization,
  type ActionCleanupCandidate,
  type BackfillRow,
  type FullGenreCleanupPlan,
} from '../lib/genreBackfill';
import { extractFriendlyError } from '../lib/firebase';
import { ADMIN_EMAIL, type TitleRecord } from '../types/readspace';

interface BackfillPanelProps {
  onUpdated?: () => void;
}

export function BackfillPanel({ onUpdated }: BackfillPanelProps) {
  const { user } = useAuth();
  const { showToast } = useToast();

  const isAdmin = Boolean(user?.emailVerified && user.email === ADMIN_EMAIL);

  const [catalog, setCatalog] = useState<TitleRecord[] | null>(null);
  const [loadingCatalog, setLoadingCatalog] = useState(false);

  // CSV Backfill state (OVERWRITE mode default)
  const [csvText, setCsvText] = useState('');
  const [overwriteGenres, setOverwriteGenres] = useState(true);
  const [clearEmptyGenres, setClearEmptyGenres] = useState(false);
  const [parsedRows, setParsedRows] = useState<BackfillRow[]>([]);
  const [applyingBackfill, setApplyingBackfill] = useState(false);
  const [backfillProgress, setBackfillProgress] = useState({ done: 0, total: 0 });
  const [backfillSummary, setBackfillSummary] = useState<string | null>(null);
  const [unmatchedNames, setUnmatchedNames] = useState<string[]>([]);

  // Full One-Time Genre Cleanup state
  const [fullPlan, setFullPlan] = useState<FullGenreCleanupPlan | null>(null);
  const [selectedFullIds, setSelectedFullIds] = useState<Set<string>>(new Set());
  const [applyingFullCleanup, setApplyingFullCleanup] = useState(false);
  const [fullCleanupReport, setFullCleanupReport] = useState<{
    cleanedCount: number;
    emptyAfterCount: number;
    examples: Array<{ title: string; before: string[]; after: string[] }>;
  } | null>(null);

  // Incorrect "Action"-only Cleanup state
  const [includeBroadFallbacks, setIncludeBroadFallbacks] = useState(false);
  const [cleanupCandidates, setCleanupCandidates] = useState<ActionCleanupCandidate[] | null>(
    null,
  );
  const [selectedCleanupIds, setSelectedCleanupIds] = useState<Set<string>>(new Set());
  const [applyingCleanup, setApplyingCleanup] = useState(false);
  const [cleanupSummary, setCleanupSummary] = useState<string | null>(null);

  // Casing-only normalization state
  const [casingPlan, setCasingPlan] = useState<Array<{
    title: TitleRecord;
    currentGenres: string[];
    nextGenres: string[];
  }> | null>(null);
  const [applyingCasing, setApplyingCasing] = useState(false);
  const [casingSummary, setCasingSummary] = useState<string | null>(null);

  const ensureCatalog = useCallback(async (forceRefresh = false): Promise<TitleRecord[]> => {
    if (catalog && !forceRefresh) return catalog;
    setLoadingCatalog(true);
    try {
      const res = await listAllRemainingTitles(null, 250);
      setCatalog(res.items);
      return res.items;
    } finally {
      setLoadingCatalog(false);
    }
  }, [catalog]);

  const handleParseCsv = async () => {
    if (!csvText.trim()) {
      showToast('Paste backfill CSV rows first.', 'error');
      return;
    }
    setBackfillSummary(null);
    try {
      const titles = await ensureCatalog();
      const rows = parseBackfillCsv(csvText, titles);
      if (rows.length === 0) {
        showToast('No valid rows found in CSV.', 'error');
        return;
      }
      setParsedRows(rows);
      const matched = rows.filter((r) => r.matchedTitle).length;
      showToast(`Matched ${matched} of ${rows.length} rows.`, 'info');
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not load catalog for matching.'), 'error');
    }
  };

  const handleFileUpload = async (file: File) => {
    const text = await file.text();
    setCsvText(text);
    setBackfillSummary(null);
    try {
      const titles = await ensureCatalog();
      const rows = parseBackfillCsv(text, titles);
      setParsedRows(rows);
      const matched = rows.filter((r) => r.matchedTitle).length;
      showToast(`Loaded ${file.name}: matched ${matched} of ${rows.length}.`, 'info');
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not parse uploaded CSV.'), 'error');
    }
  };

  const handleDownloadSample = async () => {
    try {
      const titles = await ensureCatalog();
      const sampleCsv = buildBackfillTemplateCsv(titles);
      const blob = new Blob([sampleCsv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'readspace-genre-backfill-sample.csv';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not generate sample CSV.'), 'error');
    }
  };

  const matchedRows = useMemo(
    () => parsedRows.filter((r) => Boolean(r.matchedTitle)),
    [parsedRows],
  );
  const unmatchedCount = parsedRows.length - matchedRows.length;

  const computeNextGenresForRow = (row: BackfillRow): string[] | undefined => {
    const target = row.matchedTitle;
    if (!target) return undefined;

    if (row.genres.length > 0) {
      if (overwriteGenres) {
        // Strictly replace existing genres with ONLY the genres from this CSV row
        return row.genres;
      }
      // Optional merge mode
      const merged = [...target.genres];
      const seen = new Set(merged.map((g) => g.toLowerCase()));
      for (const g of row.genres) {
        if (!seen.has(g.toLowerCase())) {
          merged.push(g);
          seen.add(g.toLowerCase());
        }
      }
      return merged;
    }

    if (clearEmptyGenres && row.hasGenresColumn) {
      return [];
    }

    return undefined;
  };

  const handleApplyBackfill = async () => {
    if (!isAdmin) {
      showToast('Moderator account required to run batch backfill updates.', 'error');
      return;
    }

    const patches: TitleBackfillPatch[] = [];
    for (const row of matchedRows) {
      const target = row.matchedTitle;
      if (!target) continue;

      const patch: TitleBackfillPatch = { titleId: target.id };
      let hasChange = false;

      const nextGenres = computeNextGenresForRow(row);
      if (nextGenres !== undefined) {
        patch.genres = nextGenres;
        hasChange = true;
      }

      if (row.cover_url) {
        patch.cover_url = row.cover_url;
        hasChange = true;
      }

      if (row.read_links.length > 0) {
        const mergedLinks = [...target.where_to_read];
        const seenUrls = new Set(mergedLinks.map((l) => l.url));
        for (const l of row.read_links) {
          if (!seenUrls.has(l.url)) {
            mergedLinks.push(l);
            seenUrls.add(l.url);
          }
        }
        patch.where_to_read = mergedLinks;
        hasChange = true;
      }

      if (hasChange) patches.push(patch);
    }

    if (patches.length === 0) {
      showToast('No matched rows contain fields to update.', 'info');
      return;
    }

    const unmatchedList = parsedRows
      .filter((r) => !r.matchedTitle)
      .map((r) => r.rawTitle);

    setApplyingBackfill(true);
    setBackfillProgress({ done: 0, total: patches.length });
    setBackfillSummary(null);
    setUnmatchedNames([]);

    try {
      const updated = await applyBackfillUpdates(patches, 50, (done, total) => {
        setBackfillProgress({ done, total });
      });
      const summary = `Updated ${updated} title${updated === 1 ? '' : 's'} (${overwriteGenres ? 'replaced' : 'merged'} genres), skipped ${unmatchedList.length} unmatched row${unmatchedList.length === 1 ? '' : 's'}.`;
      setBackfillSummary(summary);
      setUnmatchedNames(unmatchedList);
      setCatalog(null);
      setFullPlan(null);
      setCleanupCandidates(null);
      setCasingPlan(null);
      showToast(summary);
      onUpdated?.();
    } catch (err) {
      showToast(extractFriendlyError(err, 'Backfill failed.'), 'error');
    } finally {
      setApplyingBackfill(false);
    }
  };

  const handleScanFullCleanup = async () => {
    setFullCleanupReport(null);
    try {
      const titles = await ensureCatalog(true);
      const plan = planFullGenreCleanup(titles);
      setFullPlan(plan);
      setSelectedFullIds(new Set(plan.items.map((item) => item.title.id)));
      if (plan.items.length === 0) {
        showToast('All title genres are already normalized and clean.', 'info');
      } else {
        showToast(`Found ${plan.items.length} title(s) needing genre cleanup.`, 'info');
      }
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not scan catalog genres.'), 'error');
    }
  };

  const handleApplyFullCleanup = async () => {
    if (!isAdmin) {
      showToast('Moderator account required to run genre cleanup.', 'error');
      return;
    }
    if (!fullPlan || selectedFullIds.size === 0) return;

    const chosen = fullPlan.items.filter((item) => selectedFullIds.has(item.title.id));
    setApplyingFullCleanup(true);
    try {
      const updated = await applyGenreNormalization(
        chosen.map((item) => ({ titleId: item.title.id, genres: item.after })),
        50,
      );
      const newlyEmpty = chosen.filter((item) => item.after.length === 0).length;
      const examples = chosen.slice(0, 5).map((item) => ({
        title: item.title.title,
        before: item.before,
        after: item.after,
      }));
      setFullCleanupReport({
        cleanedCount: updated,
        emptyAfterCount: fullPlan.currentEmptyCount + newlyEmpty,
        examples,
      });
      setFullPlan(null);
      setSelectedFullIds(new Set());
      setCatalog(null);
      showToast(`Cleaned genres on ${updated} title${updated === 1 ? '' : 's'}.`);
      onUpdated?.();
    } catch (err) {
      showToast(extractFriendlyError(err, 'Genre cleanup failed.'), 'error');
    } finally {
      setApplyingFullCleanup(false);
    }
  };

  const handleScanActionCleanup = async (broad = includeBroadFallbacks) => {
    setCleanupSummary(null);
    try {
      const titles = await ensureCatalog(true);
      const candidates = findActionOnlyCleanupCandidates(titles, broad);
      setCleanupCandidates(candidates);
      setSelectedCleanupIds(new Set(candidates.map((c) => c.title.id)));
      const casing = planGenreCasingNormalization(titles);
      setCasingPlan(casing);
      if (candidates.length === 0) {
        showToast('No incorrect "Action"-only titles found.', 'info');
      } else {
        showToast(`Found ${candidates.length} title(s) to review.`, 'info');
      }
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not scan catalog genres.'), 'error');
    }
  };

  const toggleCleanupSelection = (id: string) => {
    setSelectedCleanupIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleApplyActionCleanup = async () => {
    if (!isAdmin) {
      showToast('Moderator account required to clean up genres.', 'error');
      return;
    }
    if (!cleanupCandidates || selectedCleanupIds.size === 0) return;

    const updates = cleanupCandidates
      .filter((c) => selectedCleanupIds.has(c.title.id))
      .map((c) => ({ titleId: c.title.id, genres: [] as string[] }));

    setApplyingCleanup(true);
    setCleanupSummary(null);
    try {
      const updated = await applyGenreNormalization(updates, 50);
      const msg = `Reset ${updated} title${updated === 1 ? '' : 's'} to Uncategorized ([]).`;
      setCleanupSummary(msg);
      setCleanupCandidates(null);
      setSelectedCleanupIds(new Set());
      setCatalog(null);
      showToast(msg);
      onUpdated?.();
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not clear selected genres.'), 'error');
    } finally {
      setApplyingCleanup(false);
    }
  };

  const handleApplyCasingOnly = async () => {
    if (!isAdmin || !casingPlan || casingPlan.length === 0) return;
    setApplyingCasing(true);
    setCasingSummary(null);
    try {
      const updated = await applyGenreNormalization(
        casingPlan.map((p) => ({ titleId: p.title.id, genres: p.nextGenres })),
        50,
      );
      const msg = `Normalized genre casing on ${updated} title${updated === 1 ? '' : 's'} without adding new genres.`;
      setCasingSummary(msg);
      setCasingPlan(null);
      setCatalog(null);
      showToast(msg);
      onUpdated?.();
    } catch (err) {
      showToast(extractFriendlyError(err, 'Casing normalization failed.'), 'error');
    } finally {
      setApplyingCasing(false);
    }
  };

  return (
    <div className="space-y-8">
      {!isAdmin && (
        <div className="rounded-2xl glass-surface p-4 flex items-start gap-3 border-amber-500/30">
          <ShieldCheck className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
          <div className="text-xs text-[#D1D5DB] leading-relaxed">
            You can preview backfill CSV matching and cleanup scans below, but applying
            updates requires the verified moderator account.
          </div>
        </div>
      )}

      {/* 0. One-Time Full Genre Cleanup */}
      <section className="rounded-2xl glass-surface p-5 sm:p-6 space-y-5">
        <SectionHeader
          title="One-Time Genre Cleanup"
          subtitle="Normalizes capitalization and aliases, removes duplicate genres, and strips injected &ldquo;Action&rdquo; tags from non-action manhwa/manhua titles."
          action={
            <button
              type="button"
              disabled={loadingCatalog || applyingFullCleanup}
              onClick={() => void handleScanFullCleanup()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-50 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
            >
              {loadingCatalog ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              Scan All Genres
            </button>
          }
        />

        {fullPlan && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="rounded-xl bg-[#0A0A0F]/80 border border-[#26263A] px-3.5 py-2.5">
                <p className="text-[#9CA3AF]">Scanned</p>
                <p className="text-base font-semibold text-[#F5F5F7] tabular-nums">
                  {fullPlan.totalScanned}
                </p>
              </div>
              <div className="rounded-xl bg-[#0A0A0F]/80 border border-[#26263A] px-3.5 py-2.5">
                <p className="text-[#9CA3AF]">Already Empty</p>
                <p className="text-base font-semibold text-[#F5F5F7] tabular-nums">
                  {fullPlan.currentEmptyCount}
                </p>
              </div>
              <div className="rounded-xl bg-[#0A0A0F]/80 border border-[#26263A] px-3.5 py-2.5">
                <p className="text-[#9CA3AF]">Action Removed</p>
                <p className="text-base font-semibold text-[#C4B5FD] tabular-nums">
                  {fullPlan.actionRemovedCount}
                </p>
              </div>
              <div className="rounded-xl bg-[#0A0A0F]/80 border border-[#26263A] px-3.5 py-2.5">
                <p className="text-[#9CA3AF]">Duplicates / Casing</p>
                <p className="text-base font-semibold text-[#C4B5FD] tabular-nums">
                  {fullPlan.dedupedCount} / {fullPlan.normalizedCount}
                </p>
              </div>
            </div>

            {fullPlan.items.length === 0 ? (
              <div className="flex items-center gap-2 text-xs text-[#4ADE80]">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Every title&apos;s genres are already normalized and clean.</span>
              </div>
            ) : (
              <div className="rounded-xl border border-[#26263A] bg-[#0A0A0F]/75 overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[#26263A] text-xs">
                  <div className="flex items-center gap-3">
                    <span className="text-[#F5F5F7] font-medium tabular-nums">
                      {selectedFullIds.size} of {fullPlan.items.length} selected
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedFullIds(
                          selectedFullIds.size === fullPlan.items.length
                            ? new Set()
                            : new Set(fullPlan.items.map((i) => i.title.id)),
                        )
                      }
                      className="text-[#A78BFA] hover:text-[#C4B5FD] cursor-pointer"
                    >
                      {selectedFullIds.size === fullPlan.items.length
                        ? 'Deselect all'
                        : 'Select all'}
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={applyingFullCleanup || selectedFullIds.size === 0 || !isAdmin}
                    onClick={() => void handleApplyFullCleanup()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-[#22C55E] hover:bg-[#16A34A] disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
                  >
                    {applyingFullCleanup
                      ? 'Cleaning...'
                      : `Apply Cleanup (${selectedFullIds.size})`}
                  </button>
                </div>

                <div className="overflow-x-auto max-h-72 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-[#12121D] border-b border-[#26263A] text-[#9CA3AF]">
                      <tr>
                        <th className="px-4 py-2.5 w-10"></th>
                        <th className="px-4 py-2.5">Title</th>
                        <th className="px-4 py-2.5">Before</th>
                        <th className="px-4 py-2.5">After</th>
                        <th className="px-4 py-2.5">Change</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#26263A]/60">
                      {fullPlan.items.map((entry) => (
                        <tr key={entry.title.id}>
                          <td className="px-4 py-2">
                            <input
                              type="checkbox"
                              checked={selectedFullIds.has(entry.title.id)}
                              onChange={() =>
                                setSelectedFullIds((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(entry.title.id)) next.delete(entry.title.id);
                                  else next.add(entry.title.id);
                                  return next;
                                })
                              }
                              aria-label={`Select ${entry.title.title}`}
                              className="rounded border-[#3B3B56] bg-[#0A0A0F] accent-[#7C3AED]"
                            />
                          </td>
                          <td className="px-4 py-2 font-medium text-[#F5F5F7] max-w-[170px] truncate">
                            {entry.title.title}
                          </td>
                          <td className="px-4 py-2 text-[#9CA3AF] max-w-[160px] truncate">
                            {entry.before.join(', ')}
                          </td>
                          <td className="px-4 py-2 text-[#E5E2F8] max-w-[160px] truncate">
                            {entry.after.length > 0
                              ? entry.after.join(', ')
                              : '[] (Uncategorized)'}
                          </td>
                          <td className="px-4 py-2 text-[#9CA3AF]">
                            {entry.reasons.join(' · ')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {fullCleanupReport && (
          <div className="rounded-xl bg-[#12261E]/60 border border-[#34D399]/25 p-4 space-y-2.5 text-xs">
            <div className="flex items-center gap-2 text-[#4ADE80] font-medium">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>
                Cleaned {fullCleanupReport.cleanedCount} title
                {fullCleanupReport.cleanedCount === 1 ? '' : 's'} ·{' '}
                {fullCleanupReport.emptyAfterCount} total now empty (Uncategorized)
              </span>
            </div>
            {fullCleanupReport.examples.length > 0 && (
              <ul className="space-y-1 text-[#D1D5DB] pt-1">
                {fullCleanupReport.examples.map((ex) => (
                  <li key={ex.title} className="truncate">
                    <span className="font-medium text-[#F5F5F7]">{ex.title}:</span>{' '}
                    <span className="text-[#9CA3AF]">[{ex.before.join(', ')}]</span>
                    {' → '}
                    <span className="text-[#C4B5FD]">
                      [{ex.after.length > 0 ? ex.after.join(', ') : 'Uncategorized'}]
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      {/* 1. Genre Backfill (Overwrite) CSV */}
      <section className="rounded-2xl glass-surface p-5 sm:p-6 space-y-5">
        <SectionHeader
          title="Genre Backfill (Overwrite)"
          subtitle="Matches each row by exact normalized title (trim + lowercase) and writes ONLY the genres provided in that row."
          action={
            <button
              type="button"
              onClick={() => void handleDownloadSample()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#E5E7EB] glass-surface hover:border-[#8B5CF6]/50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-[#A78BFA]" />
              Sample CSV
            </button>
          }
        />

        <p className="text-xs text-[#9CA3AF] leading-relaxed">
          Columns:{' '}
          <span className="font-mono text-[#C4B5FD]">
            title,genres,cover_url,read_links
          </span>
          . Missing genres are never defaulted to &ldquo;Action&rdquo; — empty titles stay{' '}
          <span className="text-[#D1D5DB] italic">Uncategorized</span>.
        </p>

        <textarea
          rows={7}
          value={csvText}
          onChange={(e) => setCsvText(e.target.value)}
          placeholder={
            'title,genres,cover_url,read_links\n"One Piece","Adventure,Fantasy,Shonen","","MANGA Plus|https://mangaplus.shueisha.co.jp/"\n"Nana","Romance,Drama,Slice of Life","",""'
          }
          aria-label="Paste genre backfill CSV"
          className="w-full rounded-xl bg-[#0A0A0F]/90 border border-[#26263A] p-3.5 text-xs font-mono text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none resize-y"
        />

        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-[#D1D5DB]">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={overwriteGenres}
              onChange={(e) => setOverwriteGenres(e.target.checked)}
              className="rounded border-[#3B3B56] bg-[#0A0A0F] accent-[#7C3AED]"
            />
            <span>Overwrite existing genres (replaces instead of appending)</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={clearEmptyGenres}
              onChange={(e) => setClearEmptyGenres(e.target.checked)}
              className="rounded border-[#3B3B56] bg-[#0A0A0F] accent-[#7C3AED]"
            />
            <span>Clear genres to [] when CSV genres cell is blank</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#E5E7EB] bg-[#1B1B29] hover:bg-[#232338] border border-[#26263A] rounded-xl transition-colors cursor-pointer">
            <Upload className="w-3.5 h-3.5 text-[#A78BFA]" />
            Load CSV File
            <input
              type="file"
              accept=".csv,text/csv"
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleFileUpload(file);
                e.currentTarget.value = '';
              }}
            />
          </label>

          <button
            type="button"
            disabled={!csvText.trim() || loadingCatalog || applyingBackfill}
            onClick={() => void handleParseCsv()}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-50 rounded-xl transition-colors cursor-pointer"
          >
            {loadingCatalog ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <ClipboardPaste className="w-3.5 h-3.5" />
            )}
            Preview Matches
          </button>
        </div>

        {parsedRows.length > 0 && (
          <div className="rounded-xl border border-[#26263A] bg-[#0A0A0F]/75 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[#26263A] text-xs">
              <span className="text-[#F5F5F7] font-medium tabular-nums">
                {matchedRows.length} matched · {unmatchedCount} unmatched ·{' '}
                {overwriteGenres ? 'Overwrite mode' : 'Append mode'}
              </span>
              <button
                type="button"
                disabled={applyingBackfill || matchedRows.length === 0 || !isAdmin}
                onClick={() => void handleApplyBackfill()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-[#22C55E] hover:bg-[#16A34A] disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
              >
                {applyingBackfill ? 'Applying...' : `Apply ${matchedRows.length} Updates`}
              </button>
            </div>

            <div className="overflow-x-auto max-h-72 overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-[#12121D] border-b border-[#26263A] text-[#9CA3AF]">
                  <tr>
                    <th className="px-4 py-2.5">Title</th>
                    <th className="px-4 py-2.5">Match</th>
                    <th className="px-4 py-2.5">Current Genres</th>
                    <th className="px-4 py-2.5">New Genres</th>
                    <th className="px-4 py-2.5">Cover / Links</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#26263A]/60">
                  {parsedRows.slice(0, 60).map((row) => {
                    const nextG = computeNextGenresForRow(row);
                    return (
                      <tr key={`${row.rowNumber}_${row.rawTitle}`}>
                        <td className="px-4 py-2.5 font-medium text-[#F5F5F7] max-w-[160px] truncate">
                          {row.rawTitle}
                        </td>
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          {row.matchedTitle ? (
                            <span className="text-[#4ADE80]">Matched</span>
                          ) : (
                            <span className="text-rose-300">Not found</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-[#9CA3AF] max-w-[150px] truncate">
                          {row.matchedTitle?.genres.join(', ') || 'Uncategorized'}
                        </td>
                        <td className="px-4 py-2.5 text-[#E5E2F8] max-w-[180px] truncate">
                          {nextG === undefined
                            ? 'Unchanged'
                            : nextG.length === 0
                              ? '[] (Uncategorized)'
                              : nextG.join(', ')}
                        </td>
                        <td className="px-4 py-2.5 text-[#9CA3AF] whitespace-nowrap">
                          {row.cover_url ? 'Cover' : ''}
                          {row.cover_url && row.read_links.length > 0 ? ' · ' : ''}
                          {row.read_links.length > 0 ? `+${row.read_links.length} link(s)` : ''}
                          {!row.cover_url && row.read_links.length === 0 ? '—' : ''}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {applyingBackfill && (
          <div className="space-y-2">
            <div className="flex justify-between text-xs text-[#9CA3AF] tabular-nums">
              <span>Applying backfill updates...</span>
              <span className="font-mono">
                {backfillProgress.done} / {backfillProgress.total}
              </span>
            </div>
            <ProgressBar
              current={backfillProgress.done}
              total={backfillProgress.total}
              heightClass="h-2"
            />
          </div>
        )}

        {backfillSummary && (
          <div className="rounded-xl bg-[#12261E]/60 border border-[#34D399]/25 px-4 py-3 space-y-2 text-xs">
            <div className="flex items-center gap-2.5 text-[#4ADE80]">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{backfillSummary}</span>
            </div>
            {unmatchedNames.length > 0 && (
              <div className="text-[#D1D5DB] pt-1 border-t border-[#34D399]/15">
                <p className="text-amber-300 font-medium mb-1">
                  Skipped unmatched titles ({unmatchedNames.length}):
                </p>
                <p className="text-[#9CA3AF] leading-relaxed">
                  {unmatchedNames.join(', ')}
                </p>
              </div>
            )}
          </div>
        )}
      </section>

      {/* 2. One-Time Cleanup: Remove Incorrect "Action"-Only Genres */}
      <section className="rounded-2xl glass-surface p-5 sm:p-6 space-y-5">
        <SectionHeader
          title='Clean Up Incorrect "Action" Genres'
          subtitle='Finds titles that received "Action" as their sole genre (or optional generic fallback pairs on manhwa/romance-related titles) so you can reset them to Uncategorized ([]).'
          action={
            <button
              type="button"
              disabled={loadingCatalog || applyingCleanup}
              onClick={() => void handleScanActionCleanup(includeBroadFallbacks)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-50 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
            >
              {loadingCatalog ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Eraser className="w-3.5 h-3.5" />
              )}
              Scan Incorrect Genres
            </button>
          }
        />

        <label className="inline-flex items-center gap-2 text-xs text-[#D1D5DB] cursor-pointer">
          <input
            type="checkbox"
            checked={includeBroadFallbacks}
            onChange={(e) => {
              const checked = e.target.checked;
              setIncludeBroadFallbacks(checked);
              if (catalog) {
                const candidates = findActionOnlyCleanupCandidates(catalog, checked);
                setCleanupCandidates(candidates);
                setSelectedCleanupIds(new Set(candidates.map((c) => c.title.id)));
              }
            }}
            className="rounded border-[#3B3B56] bg-[#0A0A0F] accent-[#7C3AED]"
          />
          <span>
            Also include manhwa &amp; romance-hinted titles with generic &ldquo;Action +
            Fantasy/Drama&rdquo; fallback pairs
          </span>
        </label>

        {cleanupCandidates && cleanupCandidates.length > 0 && (
          <div className="rounded-xl border border-[#26263A] bg-[#0A0A0F]/75 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[#26263A] text-xs">
              <div className="flex items-center gap-3">
                <span className="text-[#F5F5F7] font-medium tabular-nums">
                  {selectedCleanupIds.size} of {cleanupCandidates.length} selected
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedCleanupIds(
                      selectedCleanupIds.size === cleanupCandidates.length
                        ? new Set()
                        : new Set(cleanupCandidates.map((c) => c.title.id)),
                    )
                  }
                  className="text-[#A78BFA] hover:text-[#C4B5FD] cursor-pointer"
                >
                  {selectedCleanupIds.size === cleanupCandidates.length
                    ? 'Deselect all'
                    : 'Select all'}
                </button>
              </div>
              <button
                type="button"
                disabled={applyingCleanup || selectedCleanupIds.size === 0 || !isAdmin}
                onClick={() => void handleApplyActionCleanup()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-rose-600 hover:bg-rose-500 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
              >
                {applyingCleanup
                  ? 'Resetting...'
                  : `Reset ${selectedCleanupIds.size} to Uncategorized`}
              </button>
            </div>

            <div className="overflow-x-auto max-h-72 overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-[#12121D] border-b border-[#26263A] text-[#9CA3AF]">
                  <tr>
                    <th className="px-4 py-2.5 w-10"></th>
                    <th className="px-4 py-2.5">Title</th>
                    <th className="px-4 py-2.5">Current</th>
                    <th className="px-4 py-2.5">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#26263A]/60">
                  {cleanupCandidates.map((cand) => (
                    <tr key={cand.title.id}>
                      <td className="px-4 py-2">
                        <input
                          type="checkbox"
                          checked={selectedCleanupIds.has(cand.title.id)}
                          onChange={() => toggleCleanupSelection(cand.title.id)}
                          aria-label={`Select ${cand.title.title}`}
                          className="rounded border-[#3B3B56] bg-[#0A0A0F] accent-[#7C3AED]"
                        />
                      </td>
                      <td className="px-4 py-2 font-medium text-[#F5F5F7] max-w-[180px] truncate">
                        {cand.title.title}
                      </td>
                      <td className="px-4 py-2 text-[#D8D4F2] whitespace-nowrap">
                        {cand.currentGenres.join(', ')}
                      </td>
                      <td className="px-4 py-2 text-[#9CA3AF]">{cand.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {cleanupCandidates && cleanupCandidates.length === 0 && (
          <div className="flex items-center gap-2 text-xs text-[#4ADE80]">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>No matching titles found with incorrect Action-only genres.</span>
          </div>
        )}

        {cleanupSummary && (
          <div className="flex items-center gap-2.5 text-xs text-[#4ADE80] bg-[#12261E]/60 border border-[#34D399]/25 rounded-xl px-4 py-3">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{cleanupSummary}</span>
          </div>
        )}

        {/* Casing-only helper */}
        {casingPlan && casingPlan.length > 0 && (
          <div className="pt-3 border-t border-[#26263A] flex flex-wrap items-center justify-between gap-3 text-xs">
            <span className="text-[#9CA3AF]">
              Found <strong className="text-[#F5F5F7]">{casingPlan.length}</strong> title(s)
              with unnormalized genre casing/aliases (no new genres added).
            </span>
            <button
              type="button"
              disabled={applyingCasing || !isAdmin}
              onClick={() => void handleApplyCasingOnly()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#F5F5F7] glass-surface hover:border-[#8B5CF6]/55 rounded-lg cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5 text-[#A78BFA]" />
              {applyingCasing ? 'Normalizing...' : 'Fix Casing Only'}
            </button>
          </div>
        )}

        {casingSummary && (
          <p className="text-xs text-[#4ADE80]">{casingSummary}</p>
        )}
      </section>
    </div>
  );
}
