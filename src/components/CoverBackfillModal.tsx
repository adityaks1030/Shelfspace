import { useCallback, useEffect, useRef, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import {
  Check,
  Copy,
  ImagePlus,
  Loader2,
  Play,
  Square,
} from 'lucide-react';
import { Modal } from './Modal';
import { db } from '../lib/firebase';
import { listAllRemainingTitles } from '../lib/data';
import {
  fetchAniListCoverForTitle,
  hasNonEmptyCover,
  sleepMs,
  updateTitleCoverUrl,
} from '../lib/coverBackfill';
import { extractFriendlyError } from '../lib/firebase';
import type { TitleRecord } from '../types/readspace';

const BATCH_SIZE = 10;
const BATCH_DELAY_MS = 1000;

interface SkippedRow {
  titleId: string;
  title: string;
  reason: string;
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
  const [missingTitles, setMissingTitles] = useState<TitleRecord[]>([]);

  const [running, setRunning] = useState(false);
  const [finished, setFinished] = useState(false);
  const [stoppedEarly, setStoppedEarly] = useState(false);
  const [currentTitleName, setCurrentTitleName] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const [processed, setProcessed] = useState(0);
  const [filled, setFilled] = useState(0);
  const [skipped, setSkipped] = useState<SkippedRow[]>([]);
  const [failed, setFailed] = useState<SkippedRow[]>([]);
  const [copiedSkipped, setCopiedSkipped] = useState(false);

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
    setStatusNote(null);
    setCurrentTitleName(null);
    updatedMapRef.current = {};

    try {
      const { items } = await listAllRemainingTitles(null, 500);
      setTotalTitles(items.length);
      const missing = items.filter((t) => !hasNonEmptyCover(t.cover_url));
      setMissingTitles(missing);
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

  const handleStop = () => {
    abortRef.current?.abort();
    setStatusNote('Stopping after current request...');
  };

  const handleStart = async () => {
    if (running || missingTitles.length === 0) return;

    const controller = new AbortController();
    abortRef.current = controller;

    setRunning(true);
    setFinished(false);
    setStoppedEarly(false);
    setProcessed(0);
    setFilled(0);
    setSkipped([]);
    setFailed([]);
    setStatusNote(null);
    updatedMapRef.current = {};

    let localProcessed = 0;
    let localFilled = 0;
    const localSkipped: SkippedRow[] = [];
    const localFailed: SkippedRow[] = [];

    const totalBatches = Math.ceil(missingTitles.length / BATCH_SIZE);

    for (let b = 0; b < totalBatches; b++) {
      if (controller.signal.aborted) break;
      const start = b * BATCH_SIZE;
      const batch = missingTitles.slice(start, start + BATCH_SIZE);
      setStatusNote(`Batch ${b + 1} of ${totalBatches} (${batch.length} titles)...`);

      for (const title of batch) {
        if (controller.signal.aborted) break;
        setCurrentTitleName(title.title);

        const outcome = await fetchAniListCoverForTitle(title, controller.signal);
        if (controller.signal.aborted) break;

        if (outcome.status === 'found') {
          try {
            // Double-check live doc so we NEVER overwrite an existing non-empty cover_url
            const liveSnap = await getDoc(doc(db, 'titles', title.id));
            const liveCover = liveSnap.exists()
              ? (liveSnap.data().cover_url as string | null | undefined)
              : null;

            if (hasNonEmptyCover(liveCover)) {
              localSkipped.push({
                titleId: title.id,
                title: title.title,
                reason: 'Already has a cover_url',
              });
              setSkipped([...localSkipped]);
            } else {
              await updateTitleCoverUrl(title.id, outcome.url);
              localFilled += 1;
              updatedMapRef.current[title.id] = outcome.url;
              setFilled(localFilled);
            }
          } catch (err) {
            localFailed.push({
              titleId: title.id,
              title: title.title,
              reason: extractFriendlyError(err, 'Firestore write failed'),
            });
            setFailed([...localFailed]);
          }
        } else if (outcome.status === 'not_found') {
          localSkipped.push({
            titleId: title.id,
            title: title.title,
            reason: outcome.reason,
          });
          setSkipped([...localSkipped]);
        } else if (outcome.status === 'rate_limited') {
          localFailed.push({
            titleId: title.id,
            title: title.title,
            reason: outcome.reason,
          });
          setFailed([...localFailed]);
          setStatusNote('Hit AniList rate limit — pausing 5 seconds...');
          await sleepMs(5000, controller.signal);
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
        setStatusNote(`Waiting 1s before batch ${b + 2} of ${totalBatches}...`);
        await sleepMs(BATCH_DELAY_MS, controller.signal);
      }
    }

    const wasAborted = controller.signal.aborted;
    abortRef.current = null;
    setRunning(false);
    setFinished(true);
    setStoppedEarly(wasAborted);
    setCurrentTitleName(null);
    setStatusNote(
      wasAborted
        ? `Stopped after ${localProcessed} of ${missingTitles.length} titles.`
        : `Completed: filled ${localFilled}, skipped ${localSkipped.length}, failed ${localFailed.length}.`,
    );

    if (Object.keys(updatedMapRef.current).length > 0 && onUpdated) {
      onUpdated({ ...updatedMapRef.current });
    }
  };

  const handleCopySkipped = async () => {
    const lines = skipped.map((r) => `${r.title} — ${r.reason}`).join('\n');
    if (!lines) return;
    try {
      await navigator.clipboard.writeText(lines);
      setCopiedSkipped(true);
      window.setTimeout(() => setCopiedSkipped(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const pct =
    missingTitles.length > 0
      ? Math.min(100, Math.round((processed / missingTitles.length) * 100))
      : 0;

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
      <div className="space-y-5">
        <p className="text-xs text-[#9CA3AF] leading-relaxed">
          Queries the public AniList GraphQL API for titles whose{' '}
          <span className="font-mono text-[#E5E7EB]">cover_url</span> is empty or null, in batches of{' '}
          <span className="font-mono text-[#E5E7EB]">{BATCH_SIZE}</span> with a 1-second delay
          between batches. Existing non-empty covers are never overwritten.
        </p>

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
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-[#9CA3AF]">
                  Catalog titles:{' '}
                  <span className="font-mono font-semibold text-[#F5F5F7]">{totalTitles}</span>
                </span>
                <span className="text-[#9CA3AF]">
                  Missing cover:{' '}
                  <span className="font-mono font-semibold text-amber-300">
                    {missingTitles.length}
                  </span>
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
                  <div className="grid grid-cols-4 gap-2 text-center">
                    <div className="rounded-lg bg-[#14141F] border border-[#26263A] py-2">
                      <p className="text-[10px] uppercase tracking-wider text-[#9CA3AF]">
                        Processed
                      </p>
                      <p className="font-mono text-sm font-semibold text-[#F5F5F7] tabular-nums">
                        {processed}/{missingTitles.length}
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

            {missingTitles.length === 0 && !running && (
              <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3.5 text-xs text-emerald-200">
                All {totalTitles} loaded titles already have a cover URL.
              </div>
            )}

            {/* Skipped titles report */}
            {skipped.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-amber-300">
                    Skipped Titles ({skipped.length})
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleCopySkipped()}
                    className="inline-flex items-center gap-1 text-[11px] text-[#C4B5FD] hover:text-white cursor-pointer"
                  >
                    {copiedSkipped ? (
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
                <ul className="max-h-40 overflow-y-auto rounded-xl bg-[#0A0A0F]/80 border border-[#26263A] divide-y divide-[#26263A]/70 text-xs">
                  {skipped.map((row) => (
                    <li key={row.titleId} className="px-3 py-2 flex items-start justify-between gap-2">
                      <span className="text-[#F5F5F7] font-medium truncate">{row.title}</span>
                      <span className="text-[#9CA3AF] shrink-0 text-[11px]">{row.reason}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Failed titles report */}
            {failed.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-rose-300">
                  Failed Titles ({failed.length})
                </p>
                <ul className="max-h-32 overflow-y-auto rounded-xl bg-[#0A0A0F]/80 border border-rose-500/25 divide-y divide-[#26263A]/70 text-xs">
                  {failed.map((row) => (
                    <li key={row.titleId} className="px-3 py-2 flex items-start justify-between gap-2">
                      <span className="text-[#F5F5F7] font-medium truncate">{row.title}</span>
                      <span className="text-rose-300/90 shrink-0 text-[11px]">{row.reason}</span>
                    </li>
                  ))}
                </ul>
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
                  <button
                    type="button"
                    disabled={missingTitles.length === 0}
                    onClick={() => void handleStart()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-50 rounded-xl transition-colors cursor-pointer"
                  >
                    {finished ? (
                      <>
                        <ImagePlus className="w-3.5 h-3.5" />
                        Run Again
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5" />
                        Start Backfill ({missingTitles.length})
                      </>
                    )}
                  </button>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
