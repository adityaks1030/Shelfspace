import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { doc, getDoc } from 'firebase/firestore';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  ImagePlus,
  Loader2,
  Play,
  RotateCcw,
  Square,
  Trash2,
} from 'lucide-react';
import { Modal } from './Modal';
import { db, extractFriendlyError } from '../lib/firebase';
import { listAllRemainingTitles } from '../lib/data';
import {
  fetchCoverForTitle,
  hasInvalidNonEmptyCover,
  hasNonEmptyCover,
  isValidCoverUrl,
  isValidMalCoverUrl,
  isValidNovelCoverUrl,
  sleepMs,
  updateTitleCoverUrl,
} from '../lib/coverBackfill';
import type { TitleRecord } from '../types/readspace';

const BATCH_SIZE = 5;
const BATCH_DELAY_MS = 2000;
const REQUEST_PACING_MS = 400;
const NON_NOVEL_TYPES = new Set(['manga', 'manhwa', 'manhua', 'comic']);
const TEST_FIVE_TITLES = [
  'berserk',
  'frieren',
  "frieren: beyond journey's end",
  'fullmetal alchemist',
  'attack on titan',
  'ctrl+alt+resign',
] as const;

type BackfillMode = 'non_novels_safe' | 'novels_strict';

function isNonNovelType(type: string | null | undefined): boolean {
  return NON_NOVEL_TYPES.has((type ?? '').trim().toLowerCase());
}

function isNovelType(type: string | null | undefined): boolean {
  return (type ?? '').trim().toLowerCase() === 'novel';
}

interface IssueRow {
  titleId: string;
  title: string;
  reason: string;
}

interface CoverBackfillModalProps {
  open: boolean;
  onClose: () => void;
  onUpdated?: (updates: Record<string, string | null>) => void;
}

export function CoverBackfillModal({
  open,
  onClose,
  onUpdated,
}: CoverBackfillModalProps) {
  const [loadingList, setLoadingList] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [allCatalogTitles, setAllCatalogTitles] = useState<TitleRecord[]>([]);
  const [backfillMode, setBackfillMode] = useState<BackfillMode>('non_novels_safe');

  const [running, setRunning] = useState(false);
  const [activePhase, setActivePhase] = useState<'clear' | 'non_novels' | 'novels' | null>(null);
  const [finished, setFinished] = useState(false);
  const [stoppedEarly, setStoppedEarly] = useState(false);
  const [activeQueueTotal, setActiveQueueTotal] = useState(0);
  const [processed, setProcessed] = useState(0);
  const [currentTitleName, setCurrentTitleName] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [retryNote, setRetryNote] = useState<string | null>(null);

  // Cumulative session report metrics (Requirement 5)
  const [clearedInvalidCount, setClearedInvalidCount] = useState(0);
  const [filledNonNovelsCount, setFilledNonNovelsCount] = useState(0);
  const [filledNovelsCount, setFilledNovelsCount] = useState(0);
  const [skipped, setSkipped] = useState<IssueRow[]>([]);
  const [failed, setFailed] = useState<IssueRow[]>([]);

  const [missingTypeFilter, setMissingTypeFilter] = useState<
    'all' | 'novel' | 'manga' | 'manhwa' | 'manhua' | 'comic'
  >('all');
  const [copiedKey, setCopiedKey] = useState<'skipped' | 'remaining' | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const updatedMapRef = useRef<Record<string, string | null>>({});

  const loadCatalog = useCallback(async () => {
    setLoadingList(true);
    setLoadError(null);
    setFinished(false);
    setStoppedEarly(false);
    setProcessed(0);
    setActiveQueueTotal(0);
    setClearedInvalidCount(0);
    setFilledNonNovelsCount(0);
    setFilledNovelsCount(0);
    setSkipped([]);
    setFailed([]);
    setStatusNote(null);
    setRetryNote(null);
    setCurrentTitleName(null);
    updatedMapRef.current = {};

    try {
      const { items } = await listAllRemainingTitles(null, 500);
      setAllCatalogTitles(items);
    } catch (err) {
      setLoadError(extractFriendlyError(err, 'Could not load catalog titles.'));
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      void loadCatalog();
    } else {
      abortRef.current?.abort();
      abortRef.current = null;
      setRunning(false);
      setActivePhase(null);
    }
  }, [open, loadCatalog]);

  const validTitles = useMemo(
    () => allCatalogTitles.filter((t) => isValidCoverUrl(t.cover_url)),
    [allCatalogTitles],
  );

  const invalidTitles = useMemo(
    () =>
      allCatalogTitles
        .filter((t) => hasInvalidNonEmptyCover(t.cover_url))
        .sort((a, b) => a.title.localeCompare(b.title)),
    [allCatalogTitles],
  );

  const emptyTitles = useMemo(
    () => allCatalogTitles.filter((t) => !hasNonEmptyCover(t.cover_url)),
    [allCatalogTitles],
  );

  const nonNovelQueue = useMemo(
    () =>
      emptyTitles
        .filter((t) => isNonNovelType(t.type))
        .sort((a, b) => a.title.localeCompare(b.title)),
    [emptyTitles],
  );

  const novelQueue = useMemo(
    () =>
      emptyTitles
        .filter((t) => isNovelType(t.type))
        .sort((a, b) => a.title.localeCompare(b.title)),
    [emptyTitles],
  );

  const activeQueue = backfillMode === 'non_novels_safe' ? nonNovelQueue : novelQueue;

  const testFiveCandidates = useMemo(() => {
    const testSet = new Set<string>(TEST_FIVE_TITLES);
    return nonNovelQueue.filter((t) =>
      testSet.has((t.title || '').trim().toLowerCase().replace(/’/g, "'")),
    );
  }, [nonNovelQueue]);

  const remainingMissing = useMemo(() => {
    const reasonById = new Map<string, string>();
    for (const row of failed) reasonById.set(row.titleId, `Failed: ${row.reason}`);
    for (const row of skipped) reasonById.set(row.titleId, `Skipped: ${row.reason}`);

    return emptyTitles
      .filter((t) =>
        missingTypeFilter === 'all'
          ? true
          : (t.type ?? '').toLowerCase() === missingTypeFilter,
      )
      .map((t) => ({
        titleId: t.id,
        title: t.title,
        type: t.type ?? 'unknown',
        reason: reasonById.get(t.id) ?? (t.type ?? 'Missing cover'),
      }))
      .sort((a, b) => a.title.localeCompare(b.title));
  }, [emptyTitles, missingTypeFilter, failed, skipped]);

  const handleStop = () => {
    abortRef.current?.abort();
    setStatusNote('Stopping after current request...');
  };

  const handleClearInvalidCovers = async () => {
    if (running || invalidTitles.length === 0) return;

    const controller = new AbortController();
    abortRef.current = controller;

    setRunning(true);
    setActivePhase('clear');
    setFinished(false);
    setStoppedEarly(false);
    setActiveQueueTotal(invalidTitles.length);
    setProcessed(0);
    setRetryNote(null);
    setStatusNote(`Clearing ${invalidTitles.length} invalid covers (valid covers protected)...`);

    let localProcessed = 0;
    let localCleared = 0;
    const localSkipped: IssueRow[] = [...skipped];
    const localFailed: IssueRow[] = [...failed];
    const clearedSet = new Set<string>();
    const flushMap: Record<string, string | null> = {};

    for (const item of invalidTitles) {
      if (controller.signal.aborted) break;
      setCurrentTitleName(item.title);

      try {
        // Re-verify live Firestore doc before clearing so valid covers can never be wiped
        const liveSnap = await getDoc(doc(db, 'titles', item.id));
        const liveCover = liveSnap.exists()
          ? (liveSnap.data().cover_url as string | null | undefined)
          : null;

        if (!hasNonEmptyCover(liveCover)) {
          clearedSet.add(item.id);
        } else if (isValidCoverUrl(liveCover)) {
          localSkipped.push({
            titleId: item.id,
            title: item.title,
            reason: 'Kept valid cover (changed live)',
          });
          setSkipped([...localSkipped]);
        } else {
          await updateTitleCoverUrl(item.id, null);
          localCleared += 1;
          clearedSet.add(item.id);
          flushMap[item.id] = null;
          updatedMapRef.current[item.id] = null;
          setClearedInvalidCount((prev) => prev + 1);
        }
      } catch (err) {
        localFailed.push({
          titleId: item.id,
          title: item.title,
          reason: `Clear failed: ${extractFriendlyError(err, 'Unknown error')}`,
        });
        setFailed([...localFailed]);
      }

      localProcessed += 1;
      setProcessed(localProcessed);
    }

    if (clearedSet.size > 0) {
      setAllCatalogTitles((prev) =>
        prev.map((t) => (clearedSet.has(t.id) ? { ...t, cover_url: null } : t)),
      );
    }

    const wasAborted = controller.signal.aborted;
    abortRef.current = null;
    setRunning(false);
    setActivePhase(null);
    setFinished(true);
    setStoppedEarly(wasAborted);
    setCurrentTitleName(null);
    setStatusNote(
      wasAborted
        ? `Stopped clearing after ${localProcessed} of ${invalidTitles.length} titles.`
        : `Cleared ${localCleared} invalid covers to null. Valid covers untouched.`,
    );

    if (Object.keys(flushMap).length > 0 && onUpdated) {
      onUpdated(flushMap);
    }
  };

  const handleRunBackfill = async (customQueue?: TitleRecord[]) => {
    const queue = customQueue ? [...customQueue] : [...activeQueue];
    if (running || queue.length === 0) return;

    const isNovelRun = !customQueue && backfillMode === 'novels_strict';
    const controller = new AbortController();
    abortRef.current = controller;

    setRunning(true);
    setActivePhase(isNovelRun ? 'novels' : 'non_novels');
    setFinished(false);
    setStoppedEarly(false);
    setActiveQueueTotal(queue.length);
    setProcessed(0);
    setRetryNote(null);
    setStatusNote(null);

    let localProcessed = 0;
    let localFilled = 0;
    const localSkipped: IssueRow[] = [];
    const localFailed: IssueRow[] = [];
    const updatedThisRun: Record<string, string | null> = {};
    const totalBatches = Math.ceil(queue.length / BATCH_SIZE);

    for (let b = 0; b < totalBatches; b++) {
      if (controller.signal.aborted) break;
      const start = b * BATCH_SIZE;
      const batch = queue.slice(start, start + BATCH_SIZE);
      setStatusNote(
        `Batch ${b + 1} of ${totalBatches} (${batch.length} titles · 2s pause between batches)...`,
      );
      setRetryNote(null);

      for (const title of batch) {
        if (controller.signal.aborted) break;
        setCurrentTitleName(title.title);
        setRetryNote(null);

        const outcome = await fetchCoverForTitle(
          title,
          controller.signal,
          (attempt, maxRetries, delayMs, reason) => {
            setRetryNote(
              `Retry ${attempt}/${maxRetries} for "${title.title}" in ${Math.round(delayMs / 1000)}s (${reason})`,
            );
          },
        );
        setRetryNote(null);

        if (controller.signal.aborted || (outcome.status === 'error' && outcome.aborted)) {
          break;
        }

        if (outcome.status === 'found') {
          const isAllowed = isNovelRun
            ? isValidNovelCoverUrl(outcome.url)
            : isValidMalCoverUrl(outcome.url);

          if (!isAllowed) {
            localSkipped.push({
              titleId: title.id,
              title: title.title,
              reason: isNovelRun
                ? 'Rejected invalid novel cover URL'
                : 'Rejected non-MyAnimeList cover URL',
            });
          } else {
            try {
              // Double-check live doc so we never overwrite an existing valid cover
              const liveSnap = await getDoc(doc(db, 'titles', title.id));
              const liveCover = liveSnap.exists()
                ? (liveSnap.data().cover_url as string | null | undefined)
                : null;

              if (hasNonEmptyCover(liveCover)) {
                localSkipped.push({
                  titleId: title.id,
                  title: title.title,
                  reason: isValidCoverUrl(liveCover)
                    ? 'Already has a valid cover'
                    : 'Already has a non-empty cover_url',
                });
              } else {
                await updateTitleCoverUrl(title.id, outcome.url);
                localFilled += 1;
                updatedThisRun[title.id] = outcome.url;
                updatedMapRef.current[title.id] = outcome.url;
                setAllCatalogTitles((prev) =>
                  prev.map((t) => (t.id === title.id ? { ...t, cover_url: outcome.url } : t)),
                );
                if (isNovelRun) {
                  setFilledNovelsCount((prev) => prev + 1);
                } else {
                  setFilledNonNovelsCount((prev) => prev + 1);
                }
              }
            } catch (err) {
              localFailed.push({
                titleId: title.id,
                title: title.title,
                reason: `Firestore write failed: ${extractFriendlyError(err, 'Unknown error')}`,
              });
            }
          }
        } else if (outcome.status === 'not_found') {
          localSkipped.push({
            titleId: title.id,
            title: title.title,
            reason: outcome.reason,
          });
        } else {
          localFailed.push({
            titleId: title.id,
            title: title.title,
            reason: outcome.reason,
          });
        }

        setSkipped([...localSkipped]);
        setFailed([...localFailed]);
        localProcessed += 1;
        setProcessed(localProcessed);

        // Stay comfortably under Jikan's ~3 requests/second rate limit inside each batch
        if (!isNovelRun && !controller.signal.aborted && localProcessed < queue.length) {
          await sleepMs(REQUEST_PACING_MS, controller.signal);
        }
      }

      if (controller.signal.aborted) break;
      if (b < totalBatches - 1) {
        setStatusNote(`Waiting 2s before batch ${b + 2} of ${totalBatches}...`);
        await sleepMs(BATCH_DELAY_MS, controller.signal);
      }
    }

    const wasAborted = controller.signal.aborted;
    abortRef.current = null;
    setRunning(false);
    setActivePhase(null);
    setFinished(true);
    setStoppedEarly(wasAborted);
    setCurrentTitleName(null);
    setRetryNote(null);
    setStatusNote(
      wasAborted
        ? `Stopped after ${localProcessed} of ${queue.length} titles.`
        : `Completed ${isNovelRun ? 'novel' : 'non-novel'} pass: filled ${localFilled}, skipped ${localSkipped.length}, failed ${localFailed.length}.`,
    );

    if (Object.keys(updatedThisRun).length > 0 && onUpdated) {
      onUpdated(updatedThisRun);
    }
  };

  const handleDownloadMissingCsv = () => {
    const escapeCell = (val: string) =>
      val.includes(',') || val.includes('"') || val.includes('\n')
        ? `"${val.replace(/"/g, '""')}"`
        : val;
    const lines = [
      'title,cover_url',
      ...remainingMissing.map((r) => `${escapeCell(r.title)},`),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `missing_covers_${missingTypeFilter}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleCopyList = async (
    rows: Array<{ title: string; reason: string }>,
    key: 'skipped' | 'remaining',
  ) => {
    const lines =
      key === 'remaining'
        ? rows.map((r) => r.title).join('\n')
        : rows.map((r) => `${r.title} — ${r.reason}`).join('\n');
    if (!lines) return;
    try {
      await navigator.clipboard.writeText(lines);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const pct =
    activeQueueTotal > 0 ? Math.min(100, Math.round((processed / activeQueueTotal) * 100)) : 0;

  return (
    <Modal
      open={open}
      onClose={() => {
        if (running) {
          handleStop();
        } else {
          onClose();
        }
      }}
      title="Safe Cover Backfill"
    >
      <div className="space-y-4">
        <p className="text-xs text-[#9CA3AF] leading-relaxed">
          Valid covers starting with{' '}
          <span className="font-mono text-[#D1D5DB]">cdn.myanimelist.net/</span>,{' '}
          <span className="font-mono text-[#D1D5DB]">uploads.mangadex.org/covers/</span>, or{' '}
          <span className="font-mono text-[#D1D5DB]">covers.openlibrary.org/</span> are kept.
          Existing non-empty covers are never overwritten. Runs in batches of{' '}
          <span className="font-mono text-[#E5E7EB]">{BATCH_SIZE}</span> with a{' '}
          <span className="font-mono text-[#E5E7EB]">2s</span> delay and up to 2 retries on
          429/5xx (<span className="font-mono text-[#E5E7EB]">2s, 5s</span>).
        </p>

        {/* Two clear modes */}
        {!running && (
          <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#0A0A0F]/80 border border-[#26263A] w-fit">
            <button
              type="button"
              onClick={() => setBackfillMode('non_novels_safe')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                backfillMode === 'non_novels_safe'
                  ? 'bg-[#7C3AED] text-white'
                  : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
              }`}
            >
              Backfill Non-Novel Covers (Jikan / MAL)
            </button>
            <button
              type="button"
              onClick={() => setBackfillMode('novels_strict')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                backfillMode === 'novels_strict'
                  ? 'bg-[#7C3AED] text-white'
                  : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
              }`}
            >
              Backfill Novel Covers (strict)
            </button>
          </div>
        )}

        <p className="text-[11px] text-[#9CA3AF] leading-relaxed">
          {backfillMode === 'non_novels_safe' ? (
            <>
              Queries the free <span className="font-medium text-[#F5F5F7]">Jikan API (MyAnimeList)</span>{' '}
              for <span className="font-mono text-[#E5E7EB]">manga/manhwa/manhua/comic</span> with
              empty <span className="font-mono text-[#E5E7EB]">cover_url</span>, picks the best
              normalized title match, and only writes valid{' '}
              <span className="font-mono text-[#C4B5FD]">https://cdn.myanimelist.net/</span> URLs.
              Never overwrites Berserk or any existing non-empty cover.
            </>
          ) : (
            <>
              Queries Open Library then Google Books for <span className="font-mono text-[#E5E7EB]">novel</span>{' '}
              with <span className="font-mono text-[#E5E7EB]">cover_url == null</span>. Only accepts
              a cover when the normalized result title <strong className="text-[#F5F5F7]">exactly equals or contains</strong>{' '}
              the catalog title; otherwise skips and leaves <span className="font-mono text-[#E5E7EB]">null</span>.
            </>
          )}
        </p>

        {loadingList ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-[#9CA3AF]">
            <Loader2 className="w-4 h-4 animate-spin text-[#A78BFA]" />
            Scanning all {allCatalogTitles.length || ''} catalog titles...
          </div>
        ) : loadError ? (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/35 p-3.5 text-xs text-rose-200">
            {loadError}
          </div>
        ) : (
          <>
            {/* Safe-pass report panel */}
            <div className="rounded-xl bg-[#0A0A0F]/80 border border-[#26263A] p-4 space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                <div className="rounded-lg bg-[#14141F] border border-emerald-500/25 px-3 py-2">
                  <p className="text-[10px] uppercase tracking-wider text-emerald-300/80">
                    Kept Covers
                  </p>
                  <p className="font-mono text-sm font-semibold text-emerald-300 tabular-nums">
                    {validTitles.length}
                  </p>
                </div>
                <div className="rounded-lg bg-[#14141F] border border-amber-500/25 px-3 py-2">
                  <p className="text-[10px] uppercase tracking-wider text-amber-300/80">
                    Cleared Invalid
                  </p>
                  <p className="font-mono text-sm font-semibold text-amber-300 tabular-nums">
                    {clearedInvalidCount}
                    {invalidTitles.length > 0 && (
                      <span className="text-[11px] font-normal text-amber-200/70">
                        {' '}
                        ({invalidTitles.length} left)
                      </span>
                    )}
                  </p>
                </div>
                <div className="rounded-lg bg-[#14141F] border border-[#7C3AED]/30 px-3 py-2">
                  <p className="text-[10px] uppercase tracking-wider text-[#C4B5FD]">
                    Filled Non-Novels
                  </p>
                  <p className="font-mono text-sm font-semibold text-[#C4B5FD] tabular-nums">
                    {filledNonNovelsCount}
                  </p>
                </div>
                <div className="rounded-lg bg-[#14141F] border border-[#7C3AED]/30 px-3 py-2">
                  <p className="text-[10px] uppercase tracking-wider text-[#C4B5FD]">
                    Filled Novels
                  </p>
                  <p className="font-mono text-sm font-semibold text-[#C4B5FD] tabular-nums">
                    {filledNovelsCount}
                  </p>
                </div>
                <div className="rounded-lg bg-[#14141F] border border-[#26263A] px-3 py-2">
                  <p className="text-[10px] uppercase tracking-wider text-[#9CA3AF]">
                    Skipped
                  </p>
                  <p className="font-mono text-sm font-semibold text-[#F5F5F7] tabular-nums">
                    {skipped.length}
                  </p>
                </div>
                <div className="rounded-lg bg-[#14141F] border border-rose-500/25 px-3 py-2">
                  <p className="text-[10px] uppercase tracking-wider text-rose-300/80">
                    Failed
                  </p>
                  <p className="font-mono text-sm font-semibold text-rose-300 tabular-nums">
                    {failed.length}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#9CA3AF] pt-1 border-t border-[#26263A]/70">
                <span>
                  Catalog: <strong className="text-[#F5F5F7] tabular-nums">{allCatalogTitles.length}</strong>{' '}
                  · Empty non-novels:{' '}
                  <strong className="text-[#F5F5F7] tabular-nums">{nonNovelQueue.length}</strong>{' '}
                  · Empty novels:{' '}
                  <strong className="text-[#F5F5F7] tabular-nums">{novelQueue.length}</strong>
                </span>
                <span>
                  Queued:{' '}
                  <strong className="text-[#C4B5FD] tabular-nums">{activeQueue.length}</strong>
                </span>
              </div>

              {(running || finished) && (
                <div className="space-y-2 pt-2 border-t border-[#26263A]">
                  <div className="h-2 rounded-full bg-[#181826] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#7C3AED] transition-all duration-200"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-[#9CA3AF] tabular-nums">
                    {activePhase === 'clear'
                      ? 'Clearing invalid covers: '
                      : activePhase === 'novels'
                        ? 'Strict novel backfill: '
                        : 'Jikan (MyAnimeList) backfill: '}
                    <span className="font-mono text-[#F5F5F7]">
                      {processed}/{activeQueueTotal}
                    </span>{' '}
                    ({pct}%)
                  </p>
                  {currentTitleName && running && (
                    <p className="text-[11px] text-[#C4B5FD] truncate">
                      Processing: <span className="font-medium">{currentTitleName}</span>
                    </p>
                  )}
                  {retryNote && running && (
                    <p className="text-[11px] text-amber-300 truncate">{retryNote}</p>
                  )}
                  {statusNote && (
                    <p
                      className={`text-[11px] ${
                        stoppedEarly ? 'text-amber-300' : 'text-[#9CA3AF]'
                      }`}
                    >
                      {statusNote}
                    </p>
                  )}
                </div>
              )}
            </div>

            {invalidTitles.length > 0 && !running && (
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-amber-100">
                <span>
                  <strong className="tabular-nums">{invalidTitles.length}</strong> title
                  {invalidTitles.length === 1 ? ' has' : 's have'} a non-MangaDex / non-OpenLibrary
                  cover URL. Clear them first so both safe modes can re-fetch cleanly.
                </span>
                <button
                  type="button"
                  onClick={() => void handleClearInvalidCovers()}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-100 bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 rounded-lg transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear Invalid ({invalidTitles.length})
                </button>
              </div>
            )}

            {/* Failures list */}
            {failed.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-rose-300">
                  Failures ({failed.length})
                </p>
                <ul className="max-h-36 overflow-y-auto rounded-xl bg-[#0A0A0F]/80 border border-rose-500/25 divide-y divide-[#26263A]/70 text-xs">
                  {failed.map((row) => (
                    <li
                      key={`${row.titleId}-${row.reason}`}
                      className="px-3 py-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1"
                    >
                      <span className="text-[#F5F5F7] font-medium truncate">{row.title}</span>
                      <span className="text-rose-300/90 text-[11px] sm:text-right shrink-0">
                        {row.reason}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Skipped list summary */}
            {skipped.length > 0 && (
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-amber-300 tabular-nums">
                  Skipped ({skipped.length})
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyList(skipped, 'skipped')}
                  className="inline-flex items-center gap-1 text-[11px] text-[#C4B5FD] hover:text-white cursor-pointer"
                >
                  {copiedKey === 'skipped' ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-400" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      Copy skipped reasons
                    </>
                  )}
                </button>
              </div>
            )}

            {/* Titles currently missing a cover */}
            {!running && emptyTitles.length > 0 && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-[#F5F5F7] tabular-nums">
                    Titles With No Cover ({remainingMissing.length})
                  </p>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={handleDownloadMissingCsv}
                      disabled={remainingMissing.length === 0}
                      className="inline-flex items-center gap-1 text-[11px] text-[#C4B5FD] hover:text-white disabled:opacity-40 cursor-pointer"
                    >
                      <Download className="w-3 h-3" />
                      Download CSV
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopyList(remainingMissing, 'remaining')}
                      disabled={remainingMissing.length === 0}
                      className="inline-flex items-center gap-1 text-[11px] text-[#C4B5FD] hover:text-white disabled:opacity-40 cursor-pointer"
                    >
                      {copiedKey === 'remaining' ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-400" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          Copy titles
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {(['all', 'novel', 'manga', 'manhwa', 'manhua', 'comic'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setMissingTypeFilter(t)}
                      className={`px-2 py-0.5 text-[11px] rounded-md border transition-colors cursor-pointer capitalize ${
                        missingTypeFilter === t
                          ? 'bg-[#7C3AED] border-[#7C3AED] text-white'
                          : 'bg-[#14141F] border-[#26263A] text-[#9CA3AF] hover:text-[#F5F5F7]'
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>

                {remainingMissing.length === 0 ? (
                  <p className="text-xs text-[#9CA3AF] rounded-xl bg-[#0A0A0F]/60 border border-[#26263A] px-3 py-2.5">
                    No {missingTypeFilter} titles are missing a cover.
                  </p>
                ) : (
                  <ul className="max-h-48 overflow-y-auto rounded-xl bg-[#0A0A0F]/80 border border-[#26263A] divide-y divide-[#26263A]/70 text-xs">
                    {remainingMissing.map((row) => (
                      <li
                        key={row.titleId}
                        className="px-3 py-2 flex items-center justify-between gap-2"
                      >
                        <Link
                          to={`/titles/${row.titleId}`}
                          onClick={onClose}
                          className="text-[#E5E2F8] hover:text-white font-medium truncate inline-flex items-center gap-1"
                        >
                          <span className="truncate">{row.title}</span>
                          <ExternalLink className="w-3 h-3 text-[#A78BFA] shrink-0" />
                        </Link>
                        <span className="text-[#9CA3AF] shrink-0 text-[11px] max-w-[45%] truncate">
                          {row.reason}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              {running ? (
                <button
                  type="button"
                  onClick={handleStop}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 rounded-xl transition-colors cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  Stop
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2 text-xs font-medium text-[#9CA3AF] hover:text-[#F5F5F7] cursor-pointer"
                  >
                    Close
                  </button>
                  {backfillMode === 'non_novels_safe' && testFiveCandidates.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleRunBackfill(testFiveCandidates)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#E5E2F8] bg-[#1C1A30] hover:bg-[#272342] border border-[#7C3AED]/40 rounded-xl transition-colors cursor-pointer"
                    >
                      <ImagePlus className="w-3.5 h-3.5 text-[#A78BFA]" />
                      Test 5 Titles ({testFiveCandidates.length})
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={activeQueue.length === 0}
                    onClick={() => void handleRunBackfill()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-50 rounded-xl transition-colors cursor-pointer"
                  >
                    {finished ? (
                      <RotateCcw className="w-3.5 h-3.5" />
                    ) : (
                      <Play className="w-3.5 h-3.5" />
                    )}
                    {backfillMode === 'non_novels_safe'
                      ? `Backfill Non-Novel Covers (${nonNovelQueue.length})`
                      : `Backfill Novel Covers (${novelQueue.length})`}
                  </button>
                </>
              )}
            </div>
          </>
        )}

        <p className="text-[11px] text-[#6B7280] text-center pt-2 border-t border-[#26263A]/70">
          Cover images via MyAnimeList (Jikan) and Open Library
        </p>
      </div>
    </Modal>
  );
}
