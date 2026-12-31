import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Loader2,
  Play,
  RotateCcw,
  Sparkles,
  Square,
} from 'lucide-react';
import { Modal } from './Modal';
import { listAllRemainingTitles } from '../lib/data';
import { extractFriendlyError } from '../lib/firebase';
import { sleepMs } from '../lib/coverBackfill';
import {
  enrichSingleTitle,
  filterAutoEnrichQueue,
  getMissingFields,
  hasAnyMissingField,
  listMissingLabels,
  saveEnrichedFields,
  type AutoEnrichScope,
} from '../lib/autoEnrich';
import { MIN_DESCRIPTION_LENGTH } from '../lib/descriptionBackfill';
import type { TitleRecord } from '../types/readspace';

const BATCH_SIZE = 5;
const BATCH_DELAY_MS = 2000;
const REQUEST_PACING_MS = 350;

interface StillMissingRow {
  titleId: string;
  title: string;
  missingLabels: string[];
  note: string;
}

interface FailedRow {
  titleId: string;
  title: string;
  reason: string;
}

interface AutoEnrichModalProps {
  open: boolean;
  onClose: () => void;
  onUpdated?: (updates: Record<string, Partial<TitleRecord>>) => void;
}

export function AutoEnrichModal({ open, onClose, onUpdated }: AutoEnrichModalProps) {
  const [loadingList, setLoadingList] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<TitleRecord[]>([]);
  const [scope, setScope] = useState<AutoEnrichScope>('all_missing');

  const [running, setRunning] = useState(false);
  const [finished, setFinished] = useState(false);
  const [stoppedEarly, setStoppedEarly] = useState(false);
  const [queueTotal, setQueueTotal] = useState(0);
  const [processed, setProcessed] = useState(0);
  const [currentTitleName, setCurrentTitleName] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [retryNote, setRetryNote] = useState<string | null>(null);

  const [filledCovers, setFilledCovers] = useState(0);
  const [filledDescriptions, setFilledDescriptions] = useState(0);
  const [filledRatings, setFilledRatings] = useState(0);
  const [filledGenres, setFilledGenres] = useState(0);
  const [skippedCount, setSkippedCount] = useState(0);
  const [failed, setFailed] = useState<FailedRow[]>([]);
  const [stillMissing, setStillMissing] = useState<StillMissingRow[]>([]);
  const [copiedKey, setCopiedKey] = useState<'missing' | 'failed' | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  const loadCatalog = useCallback(async () => {
    setLoadingList(true);
    setLoadError(null);
    setFinished(false);
    setStoppedEarly(false);
    setQueueTotal(0);
    setProcessed(0);
    setFilledCovers(0);
    setFilledDescriptions(0);
    setFilledRatings(0);
    setFilledGenres(0);
    setSkippedCount(0);
    setFailed([]);
    setStillMissing([]);
    setStatusNote(null);
    setRetryNote(null);
    setCurrentTitleName(null);

    try {
      const { items } = await listAllRemainingTitles(null, 500);
      setCatalog(items);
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
    }
  }, [open, loadCatalog]);

  const breakdown = useMemo(() => {
    let missingCovers = 0;
    let missingDescriptions = 0;
    let missingRatings = 0;
    let missingGenres = 0;
    let completeCount = 0;
    for (const title of catalog) {
      const m = getMissingFields(title);
      if (m.cover) missingCovers += 1;
      if (m.description) missingDescriptions += 1;
      if (m.rating) missingRatings += 1;
      if (m.genres) missingGenres += 1;
      if (!hasAnyMissingField(m)) completeCount += 1;
    }
    return { missingCovers, missingDescriptions, missingRatings, missingGenres, completeCount };
  }, [catalog]);

  const allMissingQueue = useMemo(
    () => filterAutoEnrichQueue(catalog, 'all_missing'),
    [catalog],
  );
  const recentOrEmptyQueue = useMemo(
    () => filterAutoEnrichQueue(catalog, 'recent_or_empty'),
    [catalog],
  );
  const activeQueue = scope === 'recent_or_empty' ? recentOrEmptyQueue : allMissingQueue;

  const handleStop = () => {
    abortRef.current?.abort();
    setStatusNote('Stopping after current request...');
  };

  const handleStart = async (selectedScope: AutoEnrichScope) => {
    const targetQueue =
      selectedScope === 'recent_or_empty' ? recentOrEmptyQueue : allMissingQueue;
    if (running || targetQueue.length === 0) return;

    setScope(selectedScope);
    const controller = new AbortController();
    abortRef.current = controller;

    setRunning(true);
    setFinished(false);
    setStoppedEarly(false);
    setQueueTotal(targetQueue.length);
    setProcessed(0);
    setFilledCovers(0);
    setFilledDescriptions(0);
    setFilledRatings(0);
    setFilledGenres(0);
    setSkippedCount(0);
    setFailed([]);
    setStillMissing([]);
    setRetryNote(null);
    setStatusNote(
      `Enriching ${targetQueue.length} title(s) in batches of ${BATCH_SIZE} (${BATCH_DELAY_MS / 1000}s delay)...`,
    );

    let localProcessed = 0;
    let localCovers = 0;
    let localDescriptions = 0;
    let localRatings = 0;
    let localGenres = 0;
    let localSkipped = 0;
    const localFailed: FailedRow[] = [];
    const localStillMissing: StillMissingRow[] = [];
    const flushMap: Record<string, Partial<TitleRecord>> = {};

    const totalBatches = Math.ceil(targetQueue.length / BATCH_SIZE);

    for (let batchIdx = 0; batchIdx < totalBatches; batchIdx++) {
      if (controller.signal.aborted) break;

      const slice = targetQueue.slice(batchIdx * BATCH_SIZE, (batchIdx + 1) * BATCH_SIZE);
      setStatusNote(`Batch ${batchIdx + 1} / ${totalBatches} · enriching missing fields...`);

      for (let itemIdx = 0; itemIdx < slice.length; itemIdx++) {
        if (controller.signal.aborted) break;
        const item = slice[itemIdx];
        const needs = getMissingFields(item);
        setCurrentTitleName(item.title);
        setRetryNote(null);

        const outcome = await enrichSingleTitle(
          item,
          needs,
          controller.signal,
          (attempt, maxRetries, delayMs, reason) => {
            setRetryNote(
              `Retry ${attempt}/${maxRetries} for "${item.title}" in ${Math.round(delayMs / 1000)}s (${reason})`,
            );
          },
        );
        setRetryNote(null);

        if (outcome.status === 'error' && outcome.aborted) {
          break;
        }

        if (outcome.status === 'error') {
          localFailed.push({
            titleId: item.id,
            title: item.title,
            reason: outcome.reason,
          });
          setFailed([...localFailed]);
          localStillMissing.push({
            titleId: item.id,
            title: item.title,
            missingLabels: listMissingLabels(needs),
            note: outcome.reason,
          });
          setStillMissing([...localStillMissing]);
        } else {
          try {
            const saved = await saveEnrichedFields(item.id, outcome.data);
            const wroteAny =
              saved.filledCover ||
              saved.filledDescription ||
              saved.filledRating ||
              saved.filledGenres;

            if (saved.filledCover) {
              localCovers += 1;
              setFilledCovers(localCovers);
            }
            if (saved.filledDescription) {
              localDescriptions += 1;
              setFilledDescriptions(localDescriptions);
            }
            if (saved.filledRating) {
              localRatings += 1;
              setFilledRatings(localRatings);
            }
            if (saved.filledGenres) {
              localGenres += 1;
              setFilledGenres(localGenres);
            }

            if (wroteAny) {
              flushMap[item.id] = { ...(flushMap[item.id] ?? {}), ...saved.patch };
            } else {
              localSkipped += 1;
              setSkippedCount(localSkipped);
            }

            if (hasAnyMissingField(saved.stillMissing)) {
              localStillMissing.push({
                titleId: item.id,
                title: item.title,
                missingLabels: listMissingLabels(saved.stillMissing),
                note: outcome.data.notes.slice(0, 3).join(' · ') || 'No matching upstream data',
              });
              setStillMissing([...localStillMissing]);
            }
          } catch (err) {
            const msg = extractFriendlyError(err, 'Failed to save enriched fields');
            localFailed.push({
              titleId: item.id,
              title: item.title,
              reason: msg,
            });
            setFailed([...localFailed]);
            localStillMissing.push({
              titleId: item.id,
              title: item.title,
              missingLabels: listMissingLabels(needs),
              note: msg,
            });
            setStillMissing([...localStillMissing]);
          }
        }

        localProcessed += 1;
        setProcessed(localProcessed);

        if (itemIdx < slice.length - 1 && !controller.signal.aborted) {
          await sleepMs(REQUEST_PACING_MS, controller.signal);
        }
      }

      if (Object.keys(flushMap).length > 0) {
        const snapshot = { ...flushMap };
        setCatalog((prev) =>
          prev.map((t) => (snapshot[t.id] ? { ...t, ...snapshot[t.id] } : t)),
        );
        onUpdated?.(snapshot);
        for (const k of Object.keys(flushMap)) delete flushMap[k];
      }

      if (batchIdx < totalBatches - 1 && !controller.signal.aborted) {
        setStatusNote(
          `Waiting ${BATCH_DELAY_MS / 1000}s before batch ${batchIdx + 2} / ${totalBatches}...`,
        );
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
        ? `Stopped after ${localProcessed} / ${targetQueue.length} titles.`
        : `Completed ${localProcessed} title(s).`,
    );
  };

  const handleCopyList = async (kind: 'missing' | 'failed', text: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(kind);
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const progressPct =
    queueTotal > 0 ? Math.min(100, Math.round((processed / queueTotal) * 100)) : 0;

  return (
    <Modal
      open={open}
      onClose={() => {
        if (running) return;
        onClose();
      }}
      title="Auto-Enrich All Missing"
    >
      <div className="space-y-4">
        <p className="text-xs text-[#9CA3AF] leading-relaxed">
          Automatically fills missing <strong className="text-[#E5E7EB]">covers</strong>{' '}
          (MangaDex for manga/manhwa/manhua/comic; Open Library/Google Books/Kitsu for novels),{' '}
          <strong className="text-[#E5E7EB]">descriptions ≥ {MIN_DESCRIPTION_LENGTH} chars</strong>{' '}
          (MangaDex → Kitsu → AniList), <strong className="text-[#E5E7EB]">world ratings</strong>{' '}
          (MAL/Jikan → Kitsu → AniList), and <strong className="text-[#E5E7EB]">genres</strong>{' '}
          (normalized). Runs in batches of {BATCH_SIZE} with a {BATCH_DELAY_MS / 1000}s delay,
          retries on 429/5xx, and <strong className="text-[#E5E7EB]">never overwrites</strong>{' '}
          existing non-empty good data.
        </p>

        {loadingList ? (
          <div className="flex items-center gap-2 text-xs text-[#C4B5FD] py-6 justify-center">
            <Loader2 className="w-4 h-4 animate-spin" />
            Scanning catalog for missing fields...
          </div>
        ) : loadError ? (
          <div className="rounded-xl bg-rose-500/10 border border-rose-400/35 px-3.5 py-3 text-xs text-rose-200 flex items-center justify-between gap-3">
            <span>{loadError}</span>
            <button
              type="button"
              onClick={() => void loadCatalog()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-100 cursor-pointer shrink-0"
            >
              <RotateCcw className="w-3 h-3" />
              Retry
            </button>
          </div>
        ) : (
          <>
            {/* Missing Field Breakdown */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center">
              <div className="rounded-xl bg-[#0A0A0F]/80 border border-[#7C3AED]/35 px-2.5 py-2">
                <p className="text-base font-semibold text-[#C4B5FD] tabular-nums">
                  {breakdown.missingCovers}
                </p>
                <p className="text-[11px] text-[#9CA3AF]">Missing Cover</p>
              </div>
              <div className="rounded-xl bg-[#0A0A0F]/80 border border-[#7C3AED]/35 px-2.5 py-2">
                <p className="text-base font-semibold text-[#C4B5FD] tabular-nums">
                  {breakdown.missingDescriptions}
                </p>
                <p className="text-[11px] text-[#9CA3AF]">Short/No Desc</p>
              </div>
              <div className="rounded-xl bg-[#0A0A0F]/80 border border-[#7C3AED]/35 px-2.5 py-2">
                <p className="text-base font-semibold text-[#C4B5FD] tabular-nums">
                  {breakdown.missingRatings}
                </p>
                <p className="text-[11px] text-[#9CA3AF]">Missing Rating</p>
              </div>
              <div className="rounded-xl bg-[#0A0A0F]/80 border border-[#7C3AED]/35 px-2.5 py-2">
                <p className="text-base font-semibold text-[#C4B5FD] tabular-nums">
                  {breakdown.missingGenres}
                </p>
                <p className="text-[11px] text-[#9CA3AF]">Empty Genres</p>
              </div>
              <div className="rounded-xl bg-[#0A0A0F]/80 border border-emerald-500/25 px-2.5 py-2 col-span-2 sm:col-span-1">
                <p className="text-base font-semibold text-emerald-300 tabular-nums">
                  {breakdown.completeCount}
                </p>
                <p className="text-[11px] text-[#9CA3AF]">Complete</p>
              </div>
            </div>

            {/* Scope Selector */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={running}
                onClick={() => setScope('all_missing')}
                className={`text-left rounded-xl p-3 border transition-colors cursor-pointer disabled:opacity-60 ${
                  scope === 'all_missing'
                    ? 'bg-[#7C3AED]/18 border-[#8B5CF6]/70 text-[#F5F5F7]'
                    : 'bg-[#0A0A0F]/70 border-[#26263A] text-[#9CA3AF] hover:border-[#7C3AED]/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold inline-flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-[#A78BFA]" />
                    All Missing Titles
                  </span>
                  <span className="font-mono text-[11px] text-[#C4B5FD] tabular-nums">
                    {allMissingQueue.length}
                  </span>
                </div>
                <p className="text-[11px] text-[#9CA3AF] mt-1">
                  Enrich every title missing cover, description, world rating, or genres.
                </p>
              </button>

              <button
                type="button"
                disabled={running}
                onClick={() => setScope('recent_or_empty')}
                className={`text-left rounded-xl p-3 border transition-colors cursor-pointer disabled:opacity-60 ${
                  scope === 'recent_or_empty'
                    ? 'bg-[#7C3AED]/18 border-[#8B5CF6]/70 text-[#F5F5F7]'
                    : 'bg-[#0A0A0F]/70 border-[#26263A] text-[#9CA3AF] hover:border-[#7C3AED]/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold inline-flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-[#A78BFA]" />
                    Newly Added (7d) / Missing All
                  </span>
                  <span className="font-mono text-[11px] text-[#C4B5FD] tabular-nums">
                    {recentOrEmptyQueue.length}
                  </span>
                </div>
                <p className="text-[11px] text-[#9CA3AF] mt-1">
                  Target titles added in the last 7 days or missing all four fields.
                </p>
              </button>
            </div>

            {/* Active Progress */}
            {(running || finished) && (
              <div className="rounded-xl bg-[#0A0A0F]/85 border border-[#26263A] p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 text-[#E5E7EB] font-medium">
                    {running ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#A78BFA]" />
                    ) : stoppedEarly ? (
                      <Square className="w-3.5 h-3.5 text-amber-300" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                    )}
                    {statusNote || (running ? 'Running...' : 'Finished')}
                  </span>
                  <span className="font-mono text-[#9CA3AF] tabular-nums">
                    {processed} / {queueTotal} ({progressPct}%)
                  </span>
                </div>

                <div className="h-2 w-full rounded-full bg-[#1C1A30] overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-[#7C3AED] to-[#A78BFA] transition-all duration-300"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>

                {currentTitleName && (
                  <p className="text-[11px] text-[#9CA3AF] truncate">
                    Checking: <span className="text-[#F5F5F7]">{currentTitleName}</span>
                  </p>
                )}
                {retryNote && <p className="text-[11px] text-amber-300">{retryNote}</p>}

                {/* Live Counters */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] tabular-nums">
                  <div className="rounded-lg bg-[#14141F] border border-[#26263A] px-2.5 py-1.5 flex justify-between">
                    <span className="text-[#9CA3AF]">Covers</span>
                    <span className="text-emerald-300 font-semibold">{filledCovers}</span>
                  </div>
                  <div className="rounded-lg bg-[#14141F] border border-[#26263A] px-2.5 py-1.5 flex justify-between">
                    <span className="text-[#9CA3AF]">Descriptions</span>
                    <span className="text-emerald-300 font-semibold">{filledDescriptions}</span>
                  </div>
                  <div className="rounded-lg bg-[#14141F] border border-[#26263A] px-2.5 py-1.5 flex justify-between">
                    <span className="text-[#9CA3AF]">Ratings</span>
                    <span className="text-emerald-300 font-semibold">{filledRatings}</span>
                  </div>
                  <div className="rounded-lg bg-[#14141F] border border-[#26263A] px-2.5 py-1.5 flex justify-between">
                    <span className="text-[#9CA3AF]">Genres</span>
                    <span className="text-emerald-300 font-semibold">{filledGenres}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-4 text-xs font-medium tabular-nums">
                  <span className="inline-flex items-center gap-1 text-[#C4B5FD]">
                    Processed: {processed}
                  </span>
                  <span className="inline-flex items-center gap-1 text-amber-300">
                    <AlertCircle className="w-3.5 h-3.5" />
                    {skippedCount} skipped
                  </span>
                  <span className="inline-flex items-center gap-1 text-rose-300">
                    <AlertCircle className="w-3.5 h-3.5" />
                    {failed.length} failed
                  </span>
                </div>
              </div>
            )}

            {/* Still-Missing Summary */}
            {stillMissing.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-medium text-amber-200">
                    Still Missing Data ({stillMissing.length})
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopyList(
                        'missing',
                        stillMissing
                          .map((r) => `${r.title} [Missing: ${r.missingLabels.join(', ')}] — ${r.note}`)
                          .join('\n'),
                      )
                    }
                    className="inline-flex items-center gap-1 text-[11px] text-[#C4B5FD] hover:text-white cursor-pointer"
                  >
                    {copiedKey === 'missing' ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-400" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        Copy
                      </>
                    )}
                  </button>
                </div>
                <div className="max-h-36 overflow-y-auto rounded-lg border border-[#26263A] divide-y divide-[#26263A]/60 bg-[#14141F]/60">
                  {stillMissing.map((row, idx) => (
                    <div key={`${row.titleId}-${idx}`} className="px-3 py-1.5 text-[11px]">
                      <span className="text-[#F5F5F7] font-medium">{row.title}</span>{' '}
                      <span className="text-amber-300/90">
                        [{row.missingLabels.join(', ')}]
                      </span>
                      {row.note && <span className="text-[#9CA3AF]"> — {row.note}</span>}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Failed list */}
            {failed.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-medium text-rose-200">
                    Failed ({failed.length})
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopyList(
                        'failed',
                        failed.map((r) => `${r.title} — ${r.reason}`).join('\n'),
                      )
                    }
                    className="inline-flex items-center gap-1 text-[11px] text-[#C4B5FD] hover:text-white cursor-pointer"
                  >
                    {copiedKey === 'failed' ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-400" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        Copy
                      </>
                    )}
                  </button>
                </div>
                <div className="max-h-28 overflow-y-auto rounded-lg border border-[#26263A] divide-y divide-[#26263A]/60 bg-[#14141F]/60">
                  {failed.map((row, idx) => (
                    <div key={`${row.titleId}-${idx}`} className="px-3 py-1.5 text-[11px]">
                      <span className="text-[#F5F5F7] font-medium">{row.title}:</span>{' '}
                      <span className="text-rose-200/90">{row.reason}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Actions */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                disabled={running}
                onClick={() => void loadCatalog()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#9CA3AF] hover:text-[#F5F5F7] cursor-pointer disabled:opacity-40"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Refresh
              </button>

              <div className="flex flex-wrap items-center gap-2">
                {running ? (
                  <button
                    type="button"
                    onClick={handleStop}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-rose-100 bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 rounded-xl cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5" />
                    Stop
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={onClose}
                      className="px-4 py-2 text-sm text-[#9CA3AF] hover:text-[#F5F5F7] cursor-pointer"
                    >
                      Close
                    </button>
                    <button
                      type="button"
                      disabled={activeQueue.length === 0}
                      onClick={() => void handleStart(scope)}
                      className="inline-flex items-center gap-1.5 px-5 py-2 text-sm font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-50 rounded-xl transition-colors cursor-pointer"
                    >
                      {activeQueue.length === 0 ? (
                        <>
                          <CheckCircle2 className="w-4 h-4" />
                          All complete
                        </>
                      ) : (
                        <>
                          <Play className="w-4 h-4" />
                          {scope === 'recent_or_empty'
                            ? `Enrich Newly Added (${activeQueue.length})`
                            : `Enrich All Missing (${activeQueue.length})`}
                        </>
                      )}
                    </button>
                  </>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
