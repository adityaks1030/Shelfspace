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
} from 'lucide-react';
import { Modal } from './Modal';
import { db, extractFriendlyError } from '../lib/firebase';
import { listAllRemainingTitles } from '../lib/data';
import {
  fetchCoverForTitle,
  hasNonEmptyCover,
  sleepMs,
  updateTitleCoverUrl,
} from '../lib/coverBackfill';
import type { TitleRecord } from '../types/readspace';

const BATCH_SIZE = 5;
const BATCH_DELAY_MS = 2000;
const SKIPPED_STORAGE_KEY = 'readspace_cover_backfill_skipped_ids_v1';

const NON_NOVEL_TYPES = new Set(['manga', 'manhwa', 'manhua', 'comic']);

const TEST_SIX_TITLES = [
  'berserk',
  "jojo's bizarre adventure: steel ball run",
  "frieren: beyond journey's end",
  'fullmetal alchemist',
  'vagabond',
  'attack on titan',
] as const;

type BackfillMode = 'non_novels' | 'force_non_novels' | 'all_missing';

function isNonNovelType(type: string | null | undefined): boolean {
  return NON_NOVEL_TYPES.has((type ?? '').trim().toLowerCase());
}

function isMangaDexUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  return url.trim().toLowerCase().includes('mangadex.org');
}

interface SkippedRow {
  titleId: string;
  title: string;
  reason: string;
}

function readPersistedSkippedIds(): Set<string> {
  try {
    const raw = window.localStorage.getItem(SKIPPED_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((v): v is string => typeof v === 'string'));
  } catch {
    return new Set();
  }
}

function writePersistedSkippedIds(ids: Set<string>): void {
  try {
    window.localStorage.setItem(SKIPPED_STORAGE_KEY, JSON.stringify(Array.from(ids)));
  } catch {
    // ignore storage quota errors
  }
}

interface CoverBackfillModalProps {
  open: boolean;
  onClose: () => void;
  onUpdated?: (updates: Record<string, string>) => void;
}

export function CoverBackfillModal({
  open,
  onClose,
  onUpdated,
}: CoverBackfillModalProps) {
  const [loadingList, setLoadingList] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [totalTitles, setTotalTitles] = useState(0);
  const [alreadyFilledCount, setAlreadyFilledCount] = useState(0);
  const [allCatalogTitles, setAllCatalogTitles] = useState<TitleRecord[]>([]);
  const [missingTitles, setMissingTitles] = useState<TitleRecord[]>([]);
  const [singleFixingId, setSingleFixingId] = useState<string | null>(null);
  const [singleFixStatus, setSingleFixStatus] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [savedSkippedIds, setSavedSkippedIds] = useState<Set<string>>(() =>
    readPersistedSkippedIds(),
  );

  const [running, setRunning] = useState(false);
  const [finished, setFinished] = useState(false);
  const [stoppedEarly, setStoppedEarly] = useState(false);
  const [activeQueueTotal, setActiveQueueTotal] = useState(0);
  const [currentTitleName, setCurrentTitleName] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [retryNote, setRetryNote] = useState<string | null>(null);

  const [processed, setProcessed] = useState(0);
  const [filled, setFilled] = useState(0);
  const [skipped, setSkipped] = useState<SkippedRow[]>([]);
  const [failed, setFailed] = useState<SkippedRow[]>([]);
  const [filledIdsThisSession, setFilledIdsThisSession] = useState<Set<string>>(new Set());
  const [copiedKey, setCopiedKey] = useState<'skipped' | 'remaining' | null>(null);
  const [backfillMode, setBackfillMode] = useState<BackfillMode>('non_novels');
  const [missingTypeFilter, setMissingTypeFilter] = useState<'all' | 'novel' | 'manga' | 'manhwa' | 'manhua' | 'comic'>('all');

  const abortRef = useRef<AbortController | null>(null);
  const updatedMapRef = useRef<Record<string, string>>({});

  const loadMissingTitles = useCallback(async () => {
    setLoadingList(true);
    setLoadError(null);
    setFinished(false);
    setStoppedEarly(false);
    setProcessed(0);
    setFilled(0);
    setSkipped([]);
    setFailed([]);
    setFilledIdsThisSession(new Set());
    setStatusNote(null);
    setRetryNote(null);
    setCurrentTitleName(null);
    updatedMapRef.current = {};

    try {
      const { items } = await listAllRemainingTitles(null, 500);
      setAllCatalogTitles(items);
      setTotalTitles(items.length);
      const missing = items.filter((t) => !hasNonEmptyCover(t.cover_url));
      setAlreadyFilledCount(items.length - missing.length);
      setMissingTitles(missing);
      setSingleFixStatus({});
      setSavedSkippedIds(readPersistedSkippedIds());
    } catch (err) {
      setLoadError(extractFriendlyError(err, 'Could not load catalog titles.'));
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      void loadMissingTitles();
    } else {
      abortRef.current?.abort();
      abortRef.current = null;
      setRunning(false);
    }
  }, [open, loadMissingTitles]);

  const nonNovelMissing = useMemo(
    () =>
      missingTitles.filter(
        (t) => isNonNovelType(t.type) && !filledIdsThisSession.has(t.id),
      ),
    [missingTitles, filledIdsThisSession],
  );

  // ALL non-novels whose cover_url does NOT contain "mangadex.org" (includes broken AniList URLs & empty)
  const nonMangaDexNonNovels = useMemo(
    () =>
      allCatalogTitles
        .filter(
          (t) =>
            isNonNovelType(t.type) &&
            !filledIdsThisSession.has(t.id) &&
            !isMangaDexUrl(t.cover_url),
        )
        .sort((a, b) => a.title.localeCompare(b.title)),
    [allCatalogTitles, filledIdsThisSession],
  );

  const testSixCandidates = useMemo(() => {
    const testSet = new Set<string>(TEST_SIX_TITLES);
    const pool = backfillMode === 'force_non_novels' ? allCatalogTitles : nonNovelMissing;
    return pool.filter(
      (t) =>
        isNonNovelType(t.type) &&
        testSet.has((t.title || '').trim().toLowerCase().replace(/’/g, "'")),
    );
  }, [backfillMode, allCatalogTitles, nonNovelMissing]);

  const resumeCandidates = useMemo(() => {
    if (backfillMode === 'force_non_novels') {
      return nonMangaDexNonNovels;
    }
    if (backfillMode === 'non_novels') {
      // Ignore any prior skipped/failed cache for non-novels per spec
      return nonNovelMissing;
    }
    return missingTitles.filter(
      (t) => !filledIdsThisSession.has(t.id) && !savedSkippedIds.has(t.id),
    );
  }, [backfillMode, nonMangaDexNonNovels, nonNovelMissing, missingTitles, filledIdsThisSession, savedSkippedIds]);

  const skippedMissingCount = useMemo(
    () =>
      backfillMode !== 'all_missing'
        ? 0
        : missingTitles.filter((t) => savedSkippedIds.has(t.id)).length,
    [backfillMode, missingTitles, savedSkippedIds],
  );

  // All titles still missing a cover (visible immediately on open AND after a run)
  const remainingMissing = useMemo(() => {
    const reasonById = new Map<string, string>();
    for (const row of failed) reasonById.set(row.titleId, `Failed: ${row.reason}`);
    for (const row of skipped) reasonById.set(row.titleId, `Skipped: ${row.reason}`);

    return missingTitles
      .filter((t) => !filledIdsThisSession.has(t.id))
      .filter((t) =>
        missingTypeFilter === 'all'
          ? true
          : (t.type ?? '').toLowerCase() === missingTypeFilter,
      )
      .map((t) => ({
        titleId: t.id,
        title: t.title,
        type: t.type ?? 'unknown',
        reason:
          reasonById.get(t.id) ??
          (savedSkippedIds.has(t.id) ? 'Previously skipped' : t.type ?? 'Missing cover'),
      }))
      .sort((a, b) => a.title.localeCompare(b.title));
  }, [missingTitles, filledIdsThisSession, failed, skipped, savedSkippedIds, missingTypeFilter]);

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

  const handleStop = () => {
    abortRef.current?.abort();
    setStatusNote('Stopping after current request...');
  };

  const handleResetSkipped = () => {
    const empty = new Set<string>();
    setSavedSkippedIds(empty);
    writePersistedSkippedIds(empty);
    setSkipped([]);
  };

  const handleSingleFix = async (title: TitleRecord) => {
    if (running || singleFixingId) return;
    setSingleFixingId(title.id);
    try {
      const outcome = await fetchCoverForTitle(title);
      if (outcome.status === 'found') {
        await updateTitleCoverUrl(title.id, outcome.url);
        setAllCatalogTitles((prev) =>
          prev.map((t) => (t.id === title.id ? { ...t, cover_url: outcome.url } : t)),
        );
        setFilledIdsThisSession((prev) => {
          const next = new Set(prev);
          next.add(title.id);
          return next;
        });
        setSingleFixStatus((prev) => ({
          ...prev,
          [title.id]: { ok: true, text: `Updated → ${outcome.matchedTitle}` },
        }));
        onUpdated?.({ [title.id]: outcome.url });
      } else {
        setSingleFixStatus((prev) => ({
          ...prev,
          [title.id]: { ok: false, text: outcome.reason },
        }));
      }
    } catch (err) {
      setSingleFixStatus((prev) => ({
        ...prev,
        [title.id]: { ok: false, text: extractFriendlyError(err, 'Failed to update cover') },
      }));
    } finally {
      setSingleFixingId(null);
    }
  };

  const handleStart = async (runKind: 'primary' | 'include_skipped' | 'test_six' | 'force_six') => {
    if (running) return;
    const queue =
      runKind === 'test_six' || runKind === 'force_six'
        ? testSixCandidates
        : runKind === 'include_skipped'
          ? missingTitles.filter((t) => !filledIdsThisSession.has(t.id))
          : resumeCandidates;
    const allowOverwriteNonMangaDex =
      runKind === 'force_six' || backfillMode === 'force_non_novels';

    if (queue.length === 0) return;

    const controller = new AbortController();
    abortRef.current = controller;

    setRunning(true);
    setFinished(false);
    setStoppedEarly(false);
    setActiveQueueTotal(queue.length);
    setProcessed(0);
    setFilled(0);
    setSkipped([]);
    setFailed([]);
    setStatusNote(null);
    setRetryNote(null);
    updatedMapRef.current = {};

    let localProcessed = 0;
    let localFilled = 0;
    const localSkipped: SkippedRow[] = [];
    const localFailed: SkippedRow[] = [];
    const nextSkippedIds = new Set(savedSkippedIds);
    const newlyFilled = new Set(filledIdsThisSession);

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
          try {
            const liveSnap = await getDoc(doc(db, 'titles', title.id));
            const liveCover = liveSnap.exists()
              ? (liveSnap.data().cover_url as string | null | undefined)
              : null;

            const shouldSkip = allowOverwriteNonMangaDex
              ? isMangaDexUrl(liveCover)
              : hasNonEmptyCover(liveCover);

            if (shouldSkip) {
              newlyFilled.add(title.id);
              setFilledIdsThisSession(new Set(newlyFilled));
              localSkipped.push({
                titleId: title.id,
                title: title.title,
                reason: allowOverwriteNonMangaDex
                  ? 'Already uses a MangaDex cover'
                  : 'Already has a cover_url',
              });
              setSkipped([...localSkipped]);
            } else {
              await updateTitleCoverUrl(title.id, outcome.url);
              localFilled += 1;
              newlyFilled.add(title.id);
              nextSkippedIds.delete(title.id);
              updatedMapRef.current[title.id] = outcome.url;
              setAllCatalogTitles((prev) =>
                prev.map((t) => (t.id === title.id ? { ...t, cover_url: outcome.url } : t)),
              );
              setFilled(localFilled);
              setFilledIdsThisSession(new Set(newlyFilled));
            }
          } catch (err) {
            localFailed.push({
              titleId: title.id,
              title: title.title,
              reason: `Firestore write failed: ${extractFriendlyError(err, 'Unknown error')}`,
            });
            setFailed([...localFailed]);
          }
        } else if (outcome.status === 'not_found') {
          if (backfillMode === 'all_missing') {
            nextSkippedIds.add(title.id);
            writePersistedSkippedIds(nextSkippedIds);
            setSavedSkippedIds(new Set(nextSkippedIds));
          }
          localSkipped.push({
            titleId: title.id,
            title: title.title,
            reason: outcome.reason,
          });
          setSkipped([...localSkipped]);
        } else {
          localFailed.push({
            titleId: title.id,
            title: title.title,
            reason: outcome.reason,
          });
          setFailed([...localFailed]);
        }

        localProcessed += 1;
        setProcessed(localProcessed);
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
    setFinished(true);
    setStoppedEarly(wasAborted);
    setCurrentTitleName(null);
    setRetryNote(null);
    setStatusNote(
      wasAborted
        ? `Stopped after ${localProcessed} of ${queue.length} titles.`
        : `Completed: filled ${localFilled}, skipped ${localSkipped.length}, failed ${localFailed.length}.`,
    );

    if (Object.keys(updatedMapRef.current).length > 0 && onUpdated) {
      onUpdated({ ...updatedMapRef.current });
    }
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
      title="Backfill Missing Covers"
    >
      <div className="space-y-4">
        <p className="text-xs text-[#9CA3AF] leading-relaxed">
          {backfillMode === 'force_non_novels' ? (
            <>
              Re-queries <span className="font-medium text-[#F5F5F7]">MangaDex</span> for every{' '}
              <span className="font-mono text-[#E5E7EB]">manga/manhwa/manhua/comic</span> whose{' '}
              <span className="font-mono text-[#E5E7EB]">cover_url</span> does{' '}
              <strong className="text-[#F5F5F7]">not</strong> contain{' '}
              <span className="font-mono text-[#C4B5FD]">mangadex.org</span> — overwriting broken
              AniList or old URLs while leaving valid MangaDex covers and novels untouched.
            </>
          ) : backfillMode === 'non_novels' ? (
            <>
              Processes every empty <span className="font-mono text-[#E5E7EB]">manga</span>,{' '}
              <span className="font-mono text-[#E5E7EB]">manhwa</span>,{' '}
              <span className="font-mono text-[#E5E7EB]">manhua</span>, and{' '}
              <span className="font-mono text-[#E5E7EB]">comic</span> using{' '}
              <span className="font-medium text-[#F5F5F7]">MangaDex exclusively</span> (novels are
              untouched; prior skipped cache ignored).
            </>
          ) : (
            <>
              Looks up empty covers via <span className="font-mono text-[#E5E7EB]">/api/cover-search</span>{' '}
              (MangaDex for non-novels; Open Library &amp; Google Books for novels).
            </>
          )}{' '}
          Batches of <span className="font-mono text-[#E5E7EB]">{BATCH_SIZE}</span>,{' '}
          <span className="font-mono text-[#E5E7EB]">2s</span> delay, up to 2 retries on
          429/5xx/timeout (<span className="font-mono text-[#E5E7EB]">2s, 5s</span>).
        </p>

        {/* Mode Selector */}
        {!running && (
          <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#0A0A0F]/80 border border-[#26263A] w-fit">
            <button
              type="button"
              onClick={() => setBackfillMode('non_novels')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                backfillMode === 'non_novels'
                  ? 'bg-[#7C3AED] text-white'
                  : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
              }`}
            >
              Non-novels (empty only)
            </button>
            <button
              type="button"
              onClick={() => setBackfillMode('force_non_novels')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                backfillMode === 'force_non_novels'
                  ? 'bg-[#7C3AED] text-white'
                  : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
              }`}
            >
              Force Refresh Non-Novels (MangaDex)
            </button>
            <button
              type="button"
              onClick={() => setBackfillMode('all_missing')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                backfillMode === 'all_missing'
                  ? 'bg-[#7C3AED] text-white'
                  : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
              }`}
            >
              All missing (incl. novels)
            </button>
          </div>
        )}

        {loadingList ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-[#9CA3AF]">
            <Loader2 className="w-4 h-4 animate-spin text-[#A78BFA]" />
            Scanning catalog for missing covers...
          </div>
        ) : loadError ? (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/35 p-3.5 text-xs text-rose-200">
            {loadError}
          </div>
        ) : (
          <>
            <div className="rounded-xl bg-[#0A0A0F]/80 border border-[#26263A] p-4 space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-[#6B7280]">Catalog</p>
                  <p className="font-mono font-semibold text-[#F5F5F7] tabular-nums">{totalTitles}</p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-emerald-300/75">
                    Already Filled
                  </p>
                  <p className="font-mono font-semibold text-emerald-300 tabular-nums">
                    {alreadyFilledCount + filledIdsThisSession.size}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-amber-300/75">
                    {backfillMode === 'non_novels' ? 'Novels Skipped' : 'Prev. Skipped'}
                  </p>
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono font-semibold text-amber-300 tabular-nums">
                      {backfillMode === 'non_novels'
                        ? missingTitles.filter((t) => !isNonNovelType(t.type)).length
                        : skippedMissingCount}
                    </span>
                    {backfillMode !== 'non_novels' && skippedMissingCount > 0 && !running && (
                      <button
                        type="button"
                        onClick={handleResetSkipped}
                        className="text-[10px] text-[#A78BFA] hover:text-white underline cursor-pointer"
                      >
                        reset
                      </button>
                    )}
                  </div>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-[#C4B5FD]">
                    Queued
                  </p>
                  <p className="font-mono font-semibold text-[#C4B5FD] tabular-nums">
                    {resumeCandidates.length}
                  </p>
                </div>
              </div>

              {(running || finished) && (
                <div className="space-y-2 pt-3 border-t border-[#26263A]">
                  <div className="h-2 rounded-full bg-[#181826] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#7C3AED] transition-all duration-200"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <div className="grid grid-cols-4 gap-2 text-center">
                    <div className="rounded-lg bg-[#14141F] border border-[#26263A] py-2">
                      <p className="text-[10px] uppercase tracking-wider text-[#9CA3AF]">
                        Processed
                      </p>
                      <p className="font-mono text-sm font-semibold text-[#F5F5F7] tabular-nums">
                        {processed}/{activeQueueTotal}
                      </p>
                    </div>
                    <div className="rounded-lg bg-[#14141F] border border-emerald-500/25 py-2">
                      <p className="text-[10px] uppercase tracking-wider text-emerald-300/80">
                        Filled
                      </p>
                      <p className="font-mono text-sm font-semibold text-emerald-300 tabular-nums">
                        {filled}
                      </p>
                    </div>
                    <div className="rounded-lg bg-[#14141F] border border-amber-500/25 py-2">
                      <p className="text-[10px] uppercase tracking-wider text-amber-300/80">
                        Skipped
                      </p>
                      <p className="font-mono text-sm font-semibold text-amber-300 tabular-nums">
                        {skipped.length}
                      </p>
                    </div>
                    <div className="rounded-lg bg-[#14141F] border border-rose-500/25 py-2">
                      <p className="text-[10px] uppercase tracking-wider text-rose-300/80">
                        Failed
                      </p>
                      <p className="font-mono text-sm font-semibold text-rose-300 tabular-nums">
                        {failed.length}
                      </p>
                    </div>
                  </div>
                  {currentTitleName && running && (
                    <p className="text-[11px] text-[#C4B5FD] truncate">
                      Looking up: <span className="font-medium">{currentTitleName}</span>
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

            {missingTitles.length - filledIdsThisSession.size === 0 && !running && (
              <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3.5 text-xs text-emerald-200">
                All {totalTitles} titles now have a cover URL.
              </div>
            )}

            {/* Failures with exact error reasons */}
            {failed.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-rose-300">
                  Failures ({failed.length})
                </p>
                <ul className="max-h-36 overflow-y-auto rounded-xl bg-[#0A0A0F]/80 border border-rose-500/25 divide-y divide-[#26263A]/70 text-xs">
                  {failed.map((row) => (
                    <li
                      key={row.titleId}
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

            {/* Force Refresh mode: list ALL non-novel titles without mangadex.org cover + one-click overwrite */}
            {!running && backfillMode === 'force_non_novels' && (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-amber-300 tabular-nums">
                  Non-Novels Without a MangaDex Cover ({nonMangaDexNonNovels.length})
                </p>
                {nonMangaDexNonNovels.length === 0 ? (
                  <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3.5 text-xs text-emerald-200">
                    Every manga, manhwa, manhua, and comic now uses a MangaDex cover URL.
                  </div>
                ) : (
                  <ul className="max-h-56 overflow-y-auto rounded-xl bg-[#0A0A0F]/80 border border-[#26263A] divide-y divide-[#26263A]/70 text-xs">
                    {nonMangaDexNonNovels.map((item) => {
                      const rowStatus = singleFixStatus[item.id];
                      const isFixing = singleFixingId === item.id;
                      return (
                        <li
                          key={item.id}
                          className="px-3 py-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <Link
                              to={`/titles/${item.id}`}
                              onClick={onClose}
                              className="text-[#E5E2F8] hover:text-white font-medium truncate inline-flex items-center gap-1 max-w-full"
                            >
                              <span className="truncate">{item.title}</span>
                              <ExternalLink className="w-3 h-3 text-[#A78BFA] shrink-0" />
                            </Link>
                            <p className="text-[11px] font-mono text-[#6B7280] truncate">
                              {item.cover_url?.trim() ? item.cover_url : '(empty cover_url)'}
                            </p>
                            {rowStatus && (
                              <p
                                className={`text-[11px] ${
                                  rowStatus.ok ? 'text-emerald-300' : 'text-rose-300'
                                }`}
                              >
                                {rowStatus.text}
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            disabled={Boolean(singleFixingId)}
                            onClick={() => void handleSingleFix(item)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-50 rounded-lg transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                          >
                            {isFixing && <Loader2 className="w-3 h-3 animate-spin" />}
                            Fix via MangaDex
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}

            {/* Books currently missing a cover (shown immediately on open and after running) */}
            {!running && backfillMode !== 'force_non_novels' && missingTitles.length - filledIdsThisSession.size > 0 && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-amber-300 tabular-nums">
                    {finished ? 'Still Missing a Cover' : 'Books With No Cover'} (
                    {remainingMissing.length})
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

                <p className="text-[11px] text-[#9CA3AF]">
                  Click any title to open it and paste a cover via &ldquo;Edit Cover URL&rdquo;,
                  or download the CSV to fill in bulk.
                </p>
                {remainingMissing.length === 0 ? (
                  <p className="text-xs text-[#9CA3AF] rounded-xl bg-[#0A0A0F]/60 border border-[#26263A] px-3 py-2.5">
                    No {missingTypeFilter} titles are missing a cover.
                  </p>
                ) : (
                  <ul className="max-h-52 overflow-y-auto rounded-xl bg-[#0A0A0F]/80 border border-[#26263A] divide-y divide-[#26263A]/70 text-xs">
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
                        <span className="text-[#9CA3AF] shrink-0 text-[11px] max-w-[45%] truncate capitalize">
                          {row.reason}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {/* Skipped summary while running (before finished list renders) */}
            {!finished && skipped.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-amber-300">
                    Skipped ({skipped.length})
                  </p>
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
                        Copy list
                      </>
                    )}
                  </button>
                </div>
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
                  {(backfillMode === 'non_novels' || backfillMode === 'force_non_novels') && testSixCandidates.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        void handleStart(backfillMode === 'force_non_novels' ? 'force_six' : 'test_six')
                      }
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#E5E2F8] bg-[#1C1A30] hover:bg-[#272342] border border-[#7C3AED]/40 rounded-xl transition-colors cursor-pointer"
                    >
                      <ImagePlus className="w-3.5 h-3.5 text-[#A78BFA]" />
                      {backfillMode === 'force_non_novels'
                        ? `Force Refresh Top 6 (${testSixCandidates.length})`
                        : `Test 6 Titles (${testSixCandidates.length})`}
                    </button>
                  )}
                  {backfillMode === 'all_missing' && skippedMissingCount > 0 && (
                    <button
                      type="button"
                      disabled={missingTitles.length - filledIdsThisSession.size === 0}
                      onClick={() => void handleStart('include_skipped')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#E5E2F8] bg-[#1C1A30] hover:bg-[#272342] border border-[#7C3AED]/35 disabled:opacity-50 rounded-xl transition-colors cursor-pointer"
                    >
                      <ImagePlus className="w-3.5 h-3.5" />
                      Include Skipped ({missingTitles.length - filledIdsThisSession.size})
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={resumeCandidates.length === 0}
                    onClick={() => void handleStart('primary')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-50 rounded-xl transition-colors cursor-pointer"
                  >
                    {finished ? (
                      <RotateCcw className="w-3.5 h-3.5" />
                    ) : (
                      <Play className="w-3.5 h-3.5" />
                    )}
                    {backfillMode === 'force_non_novels'
                      ? `Force Refresh Non-Novels (${resumeCandidates.length})`
                      : backfillMode === 'non_novels'
                        ? `Run MangaDex Backfill (${resumeCandidates.length})`
                        : `Resume Missing Covers (${resumeCandidates.length})`}
                  </button>
                </>
              )}
            </div>
          </>
        )}

        <p className="text-[11px] text-[#6B7280] text-center pt-2 border-t border-[#26263A]/70">
          Cover images via MangaDex and Open Library
        </p>
      </div>
    </Modal>
  );
}
