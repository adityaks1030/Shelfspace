import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Link2,
  Loader2,
  Play,
  RotateCcw,
  Square,
} from 'lucide-react';
import { Modal } from './Modal';
import { listAllRemainingTitles, updateTitleMetadata } from '../lib/data';
import { extractFriendlyError } from '../lib/firebase';
import { sleepMs } from '../lib/coverBackfill';
import {
  fetchOfficialWhereToReadLinks,
  mergeWhereToReadLinks,
} from '../lib/whereToReadBackfill';
import type { TitleRecord, WhereToReadLink } from '../types/readspace';

const BATCH_SIZE = 5;
const BATCH_DELAY_MS = 1000;

interface IssueRow {
  titleId: string;
  title: string;
  reason: string;
}

interface BulkOfficialLinksModalProps {
  open: boolean;
  onClose: () => void;
  onUpdated?: (updates: Record<string, WhereToReadLink[]>) => void;
}

export function BulkOfficialLinksModal({
  open,
  onClose,
  onUpdated,
}: BulkOfficialLinksModalProps) {
  const [loadingList, setLoadingList] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<TitleRecord[]>([]);

  const [running, setRunning] = useState(false);
  const [finished, setFinished] = useState(false);
  const [stoppedEarly, setStoppedEarly] = useState(false);
  const [queueTotal, setQueueTotal] = useState(0);
  const [processed, setProcessed] = useState(0);
  const [currentTitleName, setCurrentTitleName] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const [filledCount, setFilledCount] = useState(0);
  const [totalLinksAdded, setTotalLinksAdded] = useState(0);
  const [skipped, setSkipped] = useState<IssueRow[]>([]);
  const [failed, setFailed] = useState<IssueRow[]>([]);
  const [copiedKey, setCopiedKey] = useState<'skipped' | 'failed' | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  const loadCatalog = useCallback(async () => {
    setLoadingList(true);
    setLoadError(null);
    setFinished(false);
    setStoppedEarly(false);
    setQueueTotal(0);
    setProcessed(0);
    setFilledCount(0);
    setTotalLinksAdded(0);
    setSkipped([]);
    setFailed([]);
    setStatusNote(null);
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

  const withLinksTitles = useMemo(
    () => catalog.filter((t) => t.where_to_read.length > 0),
    [catalog],
  );

  const targetQueue = useMemo(
    () =>
      catalog
        .filter((t) => t.where_to_read.length === 0)
        .sort((a, b) => a.title.localeCompare(b.title)),
    [catalog],
  );

  const handleStop = () => {
    abortRef.current?.abort();
    setStatusNote('Stopping after current batch...');
  };

  const handleStart = async () => {
    if (running || targetQueue.length === 0) return;

    const controller = new AbortController();
    abortRef.current = controller;

    setRunning(true);
    setFinished(false);
    setStoppedEarly(false);
    setQueueTotal(targetQueue.length);
    setProcessed(0);
    setFilledCount(0);
    setTotalLinksAdded(0);
    setSkipped([]);
    setFailed([]);
    setStatusNote(
      `Fetching official links for ${targetQueue.length} title(s) in batches of ${BATCH_SIZE}...`,
    );

    let localProcessed = 0;
    let localFilled = 0;
    let localLinksAdded = 0;
    const localSkipped: IssueRow[] = [];
    const localFailed: IssueRow[] = [];
    const flushMap: Record<string, WhereToReadLink[]> = {};

    const totalBatches = Math.ceil(targetQueue.length / BATCH_SIZE);

    for (let batchIdx = 0; batchIdx < totalBatches; batchIdx++) {
      if (controller.signal.aborted) break;

      const slice = targetQueue.slice(batchIdx * BATCH_SIZE, (batchIdx + 1) * BATCH_SIZE);
      setStatusNote(`Batch ${batchIdx + 1} / ${totalBatches} · looking up official links...`);

      for (let itemIdx = 0; itemIdx < slice.length; itemIdx++) {
        if (controller.signal.aborted) break;
        const item = slice[itemIdx];
        setCurrentTitleName(item.title);

        try {
          const found = await fetchOfficialWhereToReadLinks(
            item.title,
            item.type,
            controller.signal,
          );
          if (found.length === 0) {
            localSkipped.push({
              titleId: item.id,
              title: item.title,
              reason: 'No official links returned',
            });
            setSkipped([...localSkipped]);
          } else {
            const { merged, added } = mergeWhereToReadLinks(item.where_to_read, found);
            if (added === 0) {
              localSkipped.push({
                titleId: item.id,
                title: item.title,
                reason: 'All suggested links already exist on this title',
              });
              setSkipped([...localSkipped]);
            } else {
              await updateTitleMetadata(item.id, { where_to_read: merged });
              flushMap[item.id] = merged;
              localFilled += 1;
              localLinksAdded += added;
              setFilledCount(localFilled);
              setTotalLinksAdded(localLinksAdded);
            }
          }
        } catch (err) {
          if (controller.signal.aborted) break;
          localFailed.push({
            titleId: item.id,
            title: item.title,
            reason: extractFriendlyError(err, 'Failed to fetch or save official links'),
          });
          setFailed([...localFailed]);
        }

        localProcessed += 1;
        setProcessed(localProcessed);
      }

      if (Object.keys(flushMap).length > 0) {
        const snapshot = { ...flushMap };
        setCatalog((prev) =>
          prev.map((t) => (snapshot[t.id] ? { ...t, where_to_read: snapshot[t.id] } : t)),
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
    setStatusNote(
      wasAborted
        ? `Stopped after ${localProcessed} / ${targetQueue.length} titles.`
        : `Completed ${localProcessed} title(s).`,
    );
  };

  const handleCopyList = async (kind: 'skipped' | 'failed', rows: IssueRow[]) => {
    if (rows.length === 0) return;
    const text = rows.map((r) => `${r.title} — ${r.reason}`).join('\n');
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
      title="Bulk Fetch Official Links"
    >
      <div className="space-y-4">
        <p className="text-xs text-[#9CA3AF] leading-relaxed">
          Finds titles with no <span className="font-mono text-[#D1D5DB]">where_to_read</span>{' '}
          links and fetches strictly official/legal platforms (Webtoon, MangaPlus, Viz, Kodansha,
          Yen Press, Seven Seas, BookWalker, Tapas, Bilibili Comics) via{' '}
          <span className="font-mono text-[#D1D5DB]">/api/where-to-read</span> in batches of{' '}
          {BATCH_SIZE}. Existing links are never overwritten.
        </p>

        {loadingList ? (
          <div className="flex items-center gap-2 text-xs text-[#C4B5FD] py-6 justify-center">
            <Loader2 className="w-4 h-4 animate-spin" />
            Loading catalog titles...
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
            <div className="grid grid-cols-3 gap-2.5 text-center">
              <div className="rounded-xl bg-[#0A0A0F]/80 border border-[#26263A] px-3 py-2.5">
                <p className="text-lg font-semibold text-[#F5F5F7] tabular-nums">
                  {catalog.length}
                </p>
                <p className="text-[11px] text-[#9CA3AF]">Total titles</p>
              </div>
              <div className="rounded-xl bg-[#0A0A0F]/80 border border-emerald-500/25 px-3 py-2.5">
                <p className="text-lg font-semibold text-emerald-300 tabular-nums">
                  {withLinksTitles.length}
                </p>
                <p className="text-[11px] text-[#9CA3AF]">Already have links</p>
              </div>
              <div className="rounded-xl bg-[#0A0A0F]/80 border border-[#7C3AED]/35 px-3 py-2.5">
                <p className="text-lg font-semibold text-[#C4B5FD] tabular-nums">
                  {targetQueue.length}
                </p>
                <p className="text-[11px] text-[#9CA3AF]">Missing links</p>
              </div>
            </div>

            {(running || finished) && (
              <div className="rounded-xl bg-[#0A0A0F]/85 border border-[#26263A] p-3.5 space-y-2.5">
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

                <div className="flex flex-wrap items-center gap-4 pt-1 text-xs font-medium tabular-nums">
                  <span className="inline-flex items-center gap-1 text-emerald-300">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {filledCount} titles filled ({totalLinksAdded} links)
                  </span>
                  <span className="inline-flex items-center gap-1 text-amber-300">
                    <AlertCircle className="w-3.5 h-3.5" />
                    {skipped.length} skipped
                  </span>
                  <span className="inline-flex items-center gap-1 text-rose-300">
                    <AlertCircle className="w-3.5 h-3.5" />
                    {failed.length} failed
                  </span>
                </div>
              </div>
            )}

            {skipped.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-medium text-amber-200">
                    Skipped ({skipped.length})
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleCopyList('skipped', skipped)}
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
                        Copy
                      </>
                    )}
                  </button>
                </div>
                <div className="max-h-32 overflow-y-auto rounded-lg border border-[#26263A] divide-y divide-[#26263A]/60 bg-[#14141F]/60">
                  {skipped.map((row, idx) => (
                    <div key={`${row.titleId}-${idx}`} className="px-3 py-1.5 text-[11px]">
                      <span className="text-[#F5F5F7] font-medium">{row.title}:</span>{' '}
                      <span className="text-amber-200/85">{row.reason}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {failed.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-medium text-rose-200">
                    Failed ({failed.length})
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleCopyList('failed', failed)}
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
                <div className="max-h-32 overflow-y-auto rounded-lg border border-[#26263A] divide-y divide-[#26263A]/60 bg-[#14141F]/60">
                  {failed.map((row, idx) => (
                    <div key={`${row.titleId}-${idx}`} className="px-3 py-1.5 text-[11px]">
                      <span className="text-[#F5F5F7] font-medium">{row.title}:</span>{' '}
                      <span className="text-rose-200/90">{row.reason}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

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

              <div className="flex items-center gap-2">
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
                      disabled={targetQueue.length === 0}
                      onClick={() => void handleStart()}
                      className="inline-flex items-center gap-1.5 px-5 py-2 text-sm font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-50 rounded-xl transition-colors cursor-pointer"
                    >
                      {targetQueue.length === 0 ? (
                        <>
                          <Link2 className="w-4 h-4" />
                          All complete
                        </>
                      ) : (
                        <>
                          <Play className="w-4 h-4" />
                          Start Fetch ({targetQueue.length})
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
