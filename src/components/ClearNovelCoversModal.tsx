import { useCallback, useEffect, useState } from 'react';
import { doc, getDocFromServer } from 'firebase/firestore';
import { AlertTriangle, CheckCircle2, Loader2, Trash2 } from 'lucide-react';
import { Modal } from './Modal';
import { useToast } from '../context/ToastContext';
import { listAllRemainingTitles } from '../lib/data';
import {
  clearMismatchedNovelCovers,
  isNonMangaDexNovelCover,
  WATCHLIST_NOVEL_TITLES,
  type ClearNovelCoversResult,
} from '../lib/coverBackfill';
import { db, extractFriendlyError } from '../lib/firebase';
import type { TitleRecord } from '../types/readspace';

interface ClearNovelCoversModalProps {
  open: boolean;
  onClose: () => void;
  onCleared?: (clearedIds: string[]) => void;
}

interface WatchlistStatus {
  name: string;
  found: boolean;
  coverUrl: string | null;
  type: string | null;
}

function buildWatchlist(items: TitleRecord[]): WatchlistStatus[] {
  const byLower = new Map<string, TitleRecord>();
  for (const item of items) {
    const key = (item.title || '').trim().toLowerCase();
    if (key && !byLower.has(key)) byLower.set(key, item);
  }
  return WATCHLIST_NOVEL_TITLES.map((name) => {
    const match = byLower.get(name.toLowerCase());
    if (!match) {
      return { name, found: false, coverUrl: null, type: null };
    }
    return {
      name,
      found: true,
      coverUrl: match.cover_url ?? null,
      type: match.type ?? null,
    };
  });
}

export function ClearNovelCoversModal({
  open,
  onClose,
  onCleared,
}: ClearNovelCoversModalProps) {
  const { showToast } = useToast();
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [allNovelsCount, setAllNovelsCount] = useState(0);
  const [targets, setTargets] = useState<TitleRecord[]>([]);
  const [watchlist, setWatchlist] = useState<WatchlistStatus[]>([]);
  const [clearing, setClearing] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<ClearNovelCoversResult | null>(null);

  const scanCatalog = useCallback(async () => {
    setScanning(true);
    setScanError(null);
    setTargets([]);
    setWatchlist([]);
    setAllNovelsCount(0);
    setProgress(null);
    setResult(null);
    try {
      const { items } = await listAllRemainingTitles(null, 500);
      const novels = items.filter((t) => (t.type ?? '').toLowerCase() === 'novel');
      setAllNovelsCount(novels.length);
      setTargets(novels.filter(isNonMangaDexNovelCover));
      setWatchlist(buildWatchlist(items));
    } catch (err) {
      setScanError(extractFriendlyError(err, 'Could not scan catalog titles.'));
    } finally {
      setScanning(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      void scanCatalog();
    }
  }, [open, scanCatalog]);

  const handleClose = () => {
    if (clearing) return;
    onClose();
  };

  const handleClear = async () => {
    if (targets.length === 0 || clearing) return;
    setClearing(true);
    setResult(null);
    setProgress({ done: 0, total: targets.length });
    try {
      const summary = await clearMismatchedNovelCovers({
        targets,
        onProgress: (done, total) => setProgress({ done, total }),
      });

      // Re-fetch live server state for the 9 watched novels to confirm cover_url === null
      const { items: refreshedAll } = await listAllRemainingTitles(null, 500);
      const byLower = new Map<string, TitleRecord>();
      for (const item of refreshedAll) {
        const key = (item.title || '').trim().toLowerCase();
        if (key && !byLower.has(key)) byLower.set(key, item);
      }

      const verifiedList: WatchlistStatus[] = [];
      for (const name of WATCHLIST_NOVEL_TITLES) {
        const hit = byLower.get(name.toLowerCase());
        if (!hit) {
          verifiedList.push({ name, found: false, coverUrl: null, type: null });
          continue;
        }
        try {
          const snap = await getDocFromServer(doc(db, 'titles', hit.id));
          const serverCover = snap.exists()
            ? ((snap.data().cover_url as string | null | undefined) ?? null)
            : null;
          verifiedList.push({
            name,
            found: true,
            coverUrl: serverCover,
            type: hit.type ?? null,
          });
        } catch {
          verifiedList.push({
            name,
            found: true,
            coverUrl: hit.cover_url ?? null,
            type: hit.type ?? null,
          });
        }
      }
      setWatchlist(verifiedList);
      setResult(summary);

      if (summary.clearedCount > 0) {
        onCleared?.(summary.clearedIds);
        showToast(
          `Cleared ${summary.clearedCount} novel cover${summary.clearedCount === 1 ? '' : 's'}.`,
        );
      } else {
        showToast('No novel covers were cleared.', 'info');
      }
    } catch (err) {
      showToast(extractFriendlyError(err, 'Failed to clear novel covers.'), 'error');
    } finally {
      setClearing(false);
      setProgress(null);
    }
  };

  return (
    <Modal open={open} onClose={handleClose} title="Clear Bad Novel Covers">
      <div className="space-y-4">
        <p className="text-xs text-[#9CA3AF] leading-relaxed">
          Scans all <span className="font-mono text-[#E5E7EB]">type == &quot;novel&quot;</span>{' '}
          documents and sets <span className="font-mono text-[#E5E7EB]">cover_url</span> to{' '}
          <span className="font-mono text-[#E5E7EB]">null</span> for any novel whose cover URL does{' '}
          <strong className="text-[#F5F5F7]">not</strong> contain{' '}
          <span className="font-mono text-[#C4B5FD]">mangadex.org</span> or{' '}
          <span className="font-mono text-[#C4B5FD]">uploads.mangadex.org</span> (clears Open
          Library, Google Books, WebNovel, etc.). MangaDex covers are kept intact.
        </p>

        {scanning ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-[#9CA3AF]">
            <Loader2 className="w-4 h-4 animate-spin text-[#A78BFA]" />
            Scanning all novel documents in Firestore...
          </div>
        ) : scanError ? (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/35 p-3.5 text-xs text-rose-200">
            {scanError}
          </div>
        ) : (
          <>
            {result ? (
              <div className="rounded-xl bg-[#0A0A0F]/85 border border-emerald-500/30 p-4 space-y-2.5">
                <div className="flex items-center gap-2 text-sm font-semibold text-emerald-300 tabular-nums">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  Cleared {result.clearedCount} novel cover{result.clearedCount === 1 ? '' : 's'}{' '}
                  (out of {allNovelsCount} novels scanned)
                </div>
                {result.failed.length > 0 && (
                  <div className="space-y-1.5 pt-2 border-t border-[#26263A]">
                    <p className="text-xs font-medium text-rose-300">
                      Failed ({result.failed.length})
                    </p>
                    <ul className="max-h-32 overflow-y-auto text-[11px] text-rose-200/90 space-y-1">
                      {result.failed.map((f) => (
                        <li key={f.id}>
                          {f.title} — {f.reason}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ) : targets.length === 0 ? (
              <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3.5 text-xs text-emerald-200 tabular-nums">
                All {allNovelsCount} novels are clean — 0 non-MangaDex novel covers found.
              </div>
            ) : (
              <div className="space-y-3">
                <div className="rounded-xl bg-amber-500/10 border border-amber-400/35 p-3.5 flex items-start gap-2.5 text-xs text-amber-100 tabular-nums">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-300" />
                  <span>
                    Found <strong className="font-semibold text-white">{targets.length}</strong>{' '}
                    novel{targets.length === 1 ? '' : 's'} (out of {allNovelsCount}) with a
                    non-MangaDex <span className="font-mono">cover_url</span>. Confirm to clear them
                    to <span className="font-mono">null</span>.
                  </span>
                </div>

                <ul className="max-h-44 overflow-y-auto rounded-xl bg-[#0A0A0F]/80 border border-[#26263A] divide-y divide-[#26263A]/70 text-xs">
                  {targets.map((item) => (
                    <li
                      key={item.id}
                      className="px-3 py-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1"
                    >
                      <span className="text-[#F5F5F7] font-medium truncate">{item.title}</span>
                      <span className="text-[11px] text-[#9CA3AF] truncate max-w-[55%] font-mono">
                        {item.cover_url}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Watchlist verification for the 9 named novels */}
            {watchlist.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-[#E5E7EB]">
                  {result ? 'Live Firestore Verification (9 Named Novels)' : 'Status of 9 Named Novels'}
                </p>
                <ul className="rounded-xl bg-[#0A0A0F]/80 border border-[#26263A] divide-y divide-[#26263A]/70 text-xs">
                  {watchlist.map((w) => {
                    const isNull = w.found && (!w.coverUrl || !w.coverUrl.trim());
                    const isMangaDex =
                      w.found &&
                      Boolean(w.coverUrl) &&
                      w.coverUrl!.toLowerCase().includes('mangadex.org');
                    return (
                      <li
                        key={w.name}
                        className="px-3 py-1.5 flex items-center justify-between gap-2"
                      >
                        <span className="text-[#F5F5F7] truncate">{w.name}</span>
                        {!w.found ? (
                          <span className="text-[11px] text-[#6B7280] shrink-0">Not found</span>
                        ) : isNull ? (
                          <span className="text-[11px] text-emerald-300 font-mono shrink-0">
                            cover_url: null
                          </span>
                        ) : isMangaDex ? (
                          <span className="text-[11px] text-sky-300 shrink-0">
                            MangaDex kept
                          </span>
                        ) : (
                          <span className="text-[11px] text-amber-300 truncate max-w-[45%] font-mono">
                            will clear
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </>
        )}

        {progress && (
          <div className="flex items-center gap-2 text-xs text-[#C4B5FD] tabular-nums">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>
              Clearing {progress.done} / {progress.total} novel covers...
            </span>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={clearing}
            onClick={handleClose}
            className="px-4 py-2 text-xs font-medium text-[#9CA3AF] hover:text-[#F5F5F7] cursor-pointer disabled:opacity-50"
          >
            {result ? 'Close' : 'Cancel'}
          </button>
          {!result && !scanning && targets.length > 0 && (
            <button
              type="button"
              disabled={clearing}
              onClick={() => void handleClear()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 disabled:opacity-50 rounded-xl transition-colors cursor-pointer"
            >
              {clearing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Clearing...
                </>
              ) : (
                <>
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear {targets.length} Novel Cover{targets.length === 1 ? '' : 's'}
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
