import { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, Trash2 } from 'lucide-react';
import { Modal } from './Modal';
import {
  analyzeDuplicateTitles,
  deduplicateTitles,
  type DedupeResult,
  type DuplicateGroup,
} from '../lib/data';
import { extractFriendlyError } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

interface DedupeModalProps {
  open: boolean;
  onClose: () => void;
  onComplete: () => void;
}

export function DedupeModal({ open, onClose, onComplete }: DedupeModalProps) {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [scanning, setScanning] = useState(false);
  const [running, setRunning] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [stats, setStats] = useState<{
    totalTitles: number;
    uniqueCount: number;
    duplicateCount: number;
    groups: DuplicateGroup[];
  } | null>(null);
  const [result, setResult] = useState<DedupeResult | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setScanning(true);
    setRunning(false);
    setError(null);
    setResult(null);
    setStats(null);
    setStatusText('Scanning all titles...');

    analyzeDuplicateTitles()
      .then((res) => {
        if (active) setStats(res);
      })
      .catch((err) => {
        if (active) setError(extractFriendlyError(err, 'Failed to scan titles.'));
      })
      .finally(() => {
        if (active) setScanning(false);
      });

    return () => {
      active = false;
    };
  }, [open]);

  const handleRunCleanup = async () => {
    if (!user) return;
    setRunning(true);
    setError(null);
    try {
      const outcome = await deduplicateTitles(user.uid, (msg) => setStatusText(msg));
      setResult(outcome);
      showToast(outcome.summary);
      onComplete();
    } catch (err) {
      setError(extractFriendlyError(err, 'Cleanup failed.'));
    } finally {
      setRunning(false);
    }
  };

  return (
    <Modal open={open} onClose={running ? () => undefined : onClose} title="Clean Up Duplicate Titles">
      <div className="space-y-4">
        {error && (
          <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-sm text-rose-200">
            {error}
          </div>
        )}

        {scanning ? (
          <div className="flex items-center gap-2.5 py-8 justify-center text-sm text-[#9CA3AF]">
            <Loader2 className="w-4 h-4 animate-spin text-[#8B5CF6]" />
            Scanning catalog for duplicate titles...
          </div>
        ) : result ? (
          <div className="space-y-4 py-2">
            <div className="flex items-start gap-3 rounded-xl bg-[#12261E]/50 border border-[#22C55E]/30 p-4">
              <CheckCircle2 className="w-5 h-5 text-[#22C55E] shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-medium text-[#F5F5F7] tabular-nums">
                  {result.summary}
                </p>
                <p className="text-xs text-[#9CA3AF] mt-1">
                  The Browse total count has been updated to reflect unique titles.
                </p>
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] rounded-xl transition-colors cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        ) : stats ? (
          <>
            <div className="grid grid-cols-3 gap-3 text-center">
              <div className="rounded-xl bg-[#0A0A0F] border border-[#26263A] p-3">
                <p className="text-[11px] text-[#9CA3AF]">Total Docs</p>
                <p className="text-lg font-semibold font-mono tabular-nums text-[#F5F5F7] mt-0.5">
                  {stats.totalTitles}
                </p>
              </div>
              <div className="rounded-xl bg-[#0A0A0F] border border-[#26263A] p-3">
                <p className="text-[11px] text-[#9CA3AF]">Unique</p>
                <p className="text-lg font-semibold font-mono tabular-nums text-[#22C55E] mt-0.5">
                  {stats.uniqueCount}
                </p>
              </div>
              <div className="rounded-xl bg-[#0A0A0F] border border-[#26263A] p-3">
                <p className="text-[11px] text-[#9CA3AF]">Duplicates</p>
                <p className="text-lg font-semibold font-mono tabular-nums text-rose-300 mt-0.5">
                  {stats.duplicateCount}
                </p>
              </div>
            </div>

            {stats.duplicateCount === 0 ? (
              <p className="text-sm text-[#9CA3AF] py-2">
                No duplicate titles found. Your catalog already has {stats.uniqueCount} unique titles.
              </p>
            ) : (
              <>
                <p className="text-xs text-[#9CA3AF] leading-relaxed">
                  For each duplicate group, the most complete entry (or oldest if tied) is kept.
                  Any of your library entries pointing to a duplicate are reassigned to the kept
                  document before deletion.
                </p>

                <div className="max-h-48 overflow-y-auto rounded-xl border border-[#26263A] bg-[#0A0A0F] divide-y divide-[#26263A]/60">
                  {stats.groups.slice(0, 20).map((g) => (
                    <div
                      key={g.normalizedTitle}
                      className="flex items-center justify-between gap-3 px-3.5 py-2 text-xs"
                    >
                      <span className="text-[#F5F5F7] truncate">{g.kept.title}</span>
                      <span className="text-rose-300 font-mono tabular-nums shrink-0">
                        -{g.duplicates.length}
                      </span>
                    </div>
                  ))}
                  {stats.groups.length > 20 && (
                    <div className="px-3.5 py-2 text-[11px] text-[#6B7280] text-center">
                      + {stats.groups.length - 20} more duplicate groups
                    </div>
                  )}
                </div>
              </>
            )}

            {running && (
              <div className="flex items-center gap-2 text-xs text-[#C4B5FD]">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>{statusText}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={onClose}
                disabled={running}
                className="px-4 py-2 text-sm font-medium text-[#9CA3AF] hover:text-[#F5F5F7] rounded-xl transition-colors cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              {stats.duplicateCount > 0 && (
                <button
                  type="button"
                  onClick={() => void handleRunCleanup()}
                  disabled={running}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-60 rounded-xl transition-colors cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  {running ? 'Cleaning up...' : `Remove ${stats.duplicateCount} Duplicates`}
                </button>
              )}
            </div>
          </>
        ) : null}
      </div>
    </Modal>
  );
}
