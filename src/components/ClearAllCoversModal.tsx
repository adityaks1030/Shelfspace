import { useCallback, useEffect, useState } from 'react';
import { Loader2, Trash2 } from 'lucide-react';
import { Modal } from './Modal';
import { extractFriendlyError } from '../lib/firebase';
import {
  clearAllCovers,
  previewClearAllCovers,
  type ClearAllCoversPreview,
} from '../lib/coverBackfill';

interface ClearAllCoversModalProps {
  open: boolean;
  onClose: () => void;
  onCleared?: (clearedIds: string[]) => void;
}

export function ClearAllCoversModal({
  open,
  onClose,
  onCleared,
}: ClearAllCoversModalProps) {
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [preview, setPreview] = useState<ClearAllCoversPreview | null>(null);
  const [confirmed, setConfirmed] = useState(false);

  const [running, setRunning] = useState(false);
  const [doneCount, setDoneCount] = useState(0);
  const [totalToRun, setTotalToRun] = useState(0);
  const [result, setResult] = useState<{
    totalDocs: number;
    updatedCount: number;
    alreadyNullCount: number;
    failed: Array<{ id: string; reason: string }>;
  } | null>(null);

  const loadPreview = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setConfirmed(false);
    setResult(null);
    setDoneCount(0);
    setTotalToRun(0);
    try {
      const data = await previewClearAllCovers();
      setPreview(data);
    } catch (err) {
      setLoadError(extractFriendlyError(err, 'Could not scan titles collection.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      void loadPreview();
    }
  }, [open, loadPreview]);

  const handleRunReset = async () => {
    if (!preview || running || !confirmed || preview.toUpdateCount === 0) return;

    setRunning(true);
    setDoneCount(0);
    setTotalToRun(preview.toUpdateCount);
    setResult(null);

    try {
      const res = await clearAllCovers({
        targetIds: preview.targetIds,
        onProgress: (done, total) => {
          setDoneCount(done);
          setTotalToRun(total);
        },
      });
      setResult({
        totalDocs: preview.totalDocs,
        updatedCount: res.updatedCount,
        alreadyNullCount: preview.alreadyNullCount,
        failed: res.failed,
      });
      setPreview((prev) =>
        prev
          ? {
              totalDocs: prev.totalDocs,
              toUpdateCount: res.failed.length,
              alreadyNullCount: prev.alreadyNullCount + res.updatedCount,
              targetIds: res.failed.map((f) => f.id),
            }
          : prev,
      );
      setConfirmed(false);
      if (res.clearedIds.length > 0 && onCleared) {
        onCleared(res.clearedIds);
      }
    } catch (err) {
      setLoadError(extractFriendlyError(err, 'Failed to reset covers.'));
    } finally {
      setRunning(false);
    }
  };

  const pct = totalToRun > 0 ? Math.min(100, Math.round((doneCount / totalToRun) * 100)) : 0;

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!running) onClose();
      }}
      title="Clear All Covers (Reset to null)"
    >
      <div className="space-y-4">
        <p className="text-xs text-[#9CA3AF] leading-relaxed">
          Sets <span className="font-mono text-[#E5E7EB]">cover_url</span> to{' '}
          <span className="font-mono text-[#E5E7EB]">null</span> on every document in{' '}
          <span className="font-mono text-[#E5E7EB]">titles</span> (manga, manhwa, manhua, comic,
          and novel). No documents are deleted and no other fields are touched.
        </p>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-[#9CA3AF]">
            <Loader2 className="w-4 h-4 animate-spin text-[#A78BFA]" />
            Scanning all title documents...
          </div>
        ) : loadError ? (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/35 p-3.5 text-xs text-rose-200">
            {loadError}
          </div>
        ) : preview ? (
          <>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-[#0A0A0F]/80 border border-[#26263A] p-3">
                <p className="text-[10px] uppercase tracking-wider text-[#9CA3AF]">Total Titles</p>
                <p className="font-mono text-base font-semibold text-[#F5F5F7] tabular-nums mt-0.5">
                  {preview.totalDocs.toLocaleString()}
                </p>
              </div>
              <div className="rounded-xl bg-[#0A0A0F]/80 border border-rose-500/30 p-3">
                <p className="text-[10px] uppercase tracking-wider text-rose-300/80">To Reset</p>
                <p className="font-mono text-base font-semibold text-rose-300 tabular-nums mt-0.5">
                  {preview.toUpdateCount.toLocaleString()}
                </p>
              </div>
              <div className="rounded-xl bg-[#0A0A0F]/80 border border-[#26263A] p-3">
                <p className="text-[10px] uppercase tracking-wider text-[#9CA3AF]">Already Null</p>
                <p className="font-mono text-base font-semibold text-[#E5E7EB] tabular-nums mt-0.5">
                  {preview.alreadyNullCount.toLocaleString()}
                </p>
              </div>
            </div>

            {running && (
              <div className="space-y-1.5 rounded-xl bg-[#0A0A0F]/80 border border-[#26263A] p-3">
                <div className="h-2 rounded-full bg-[#181826] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-rose-500 transition-all duration-200"
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <p className="text-[11px] text-[#9CA3AF] tabular-nums">
                  Resetting cover_url to null: {doneCount.toLocaleString()} /{' '}
                  {totalToRun.toLocaleString()} ({pct}%)
                </p>
              </div>
            )}

            {result && (
              <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3.5 space-y-1.5 text-xs text-emerald-100">
                <p className="font-semibold">
                  Updated {result.updatedCount.toLocaleString()} title
                  {result.updatedCount === 1 ? '' : 's'} to{' '}
                  <span className="font-mono">cover_url: null</span>.
                </p>
                <p className="text-[11px] text-emerald-200/80 tabular-nums">
                  Total scanned: {result.totalDocs.toLocaleString()} · Already null:{' '}
                  {result.alreadyNullCount.toLocaleString()} · Failed: {result.failed.length}
                </p>
                {result.failed.length > 0 && (
                  <ul className="max-h-28 overflow-y-auto pt-1.5 space-y-1 text-[11px] text-rose-200">
                    {result.failed.map((f) => (
                      <li key={f.id}>
                        <span className="font-mono">{f.id}</span>: {f.reason}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {!running && preview.toUpdateCount > 0 && (
              <label className="flex items-start gap-2.5 rounded-xl bg-[#0A0A0F]/80 border border-rose-500/25 p-3 text-xs text-[#E5E7EB] cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                  className="mt-0.5 rounded border-[#26263A] accent-rose-500"
                />
                <span>
                  I confirm I want to set <span className="font-mono">cover_url</span> to{' '}
                  <span className="font-mono">null</span> on{' '}
                  <strong className="tabular-nums">{preview.toUpdateCount.toLocaleString()}</strong>{' '}
                  title document{preview.toUpdateCount === 1 ? '' : 's'}. No documents will be
                  deleted and no other fields will be modified.
                </span>
              </label>
            )}

            {!running && preview.toUpdateCount === 0 && !result && (
              <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3.5 text-xs text-emerald-200">
                All {preview.totalDocs.toLocaleString()} title documents already have{' '}
                <span className="font-mono">cover_url: null</span>.
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={running}
                onClick={onClose}
                className="px-4 py-2 text-xs font-medium text-[#9CA3AF] hover:text-[#F5F5F7] disabled:opacity-50 cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                disabled={running || !confirmed || preview.toUpdateCount === 0}
                onClick={() => void handleRunReset()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 disabled:opacity-45 rounded-xl transition-colors cursor-pointer"
              >
                {running ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                {running
                  ? 'Resetting Covers...'
                  : `Clear All Covers (${preview.toUpdateCount.toLocaleString()})`}
              </button>
            </div>
          </>
        ) : null}
      </div>
    </Modal>
  );
}
