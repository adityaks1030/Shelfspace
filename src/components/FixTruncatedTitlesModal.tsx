import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { doc, updateDoc } from 'firebase/firestore';
import { Check, ExternalLink, Loader2, Play, Wrench } from 'lucide-react';
import { Modal } from './Modal';
import { db, extractFriendlyError } from '../lib/firebase';
import { listAllRemainingTitles } from '../lib/data';
import {
  fetchCoverForTitle,
  isValidMalCoverUrl,
  sleepMs,
} from '../lib/coverBackfill';
import type { TitleRecord } from '../types/readspace';

export interface TruncatedTitleFixSpec {
  id: string;
  fromTitle: string;
  toTitle: string;
  toAuthor?: string;
}

export const TRUNCATED_TITLE_FIXES: readonly TruncatedTitleFixSpec[] = [
  {
    id: 'player_who_returned',
    fromTitle: 'Player Who Returned 10',
    toTitle: 'Player Who Returned 10,000 Years Later',
  },
  {
    id: 'so_im_a_spider',
    fromTitle: "So I'm a Spider",
    toTitle: "So I'm a Spider, So What?",
  },
  {
    id: 'cry',
    fromTitle: 'Cry',
    toTitle: 'Cry, or Better Yet, Beg',
  },
  {
    id: 'farewell',
    fromTitle: 'Farewell',
    toTitle: 'Farewell, My Dear Cramer',
  },
  {
    id: 'myst',
    fromTitle: 'Myst',
    toTitle: 'Myst, Might, Mayhem',
  },
  {
    id: 'oversummoned',
    fromTitle: 'Oversummoned',
    toTitle: 'Oversummoned, Overpowered, and Over It!',
  },
  {
    id: 'sweet_romance',
    fromTitle: 'Sweet Romance',
    toTitle: 'Sweet Romance, Spicy Roommates',
  },
  {
    id: 'mikadono',
    fromTitle: 'Mikadono Sanshimai wa Angai',
    toTitle: 'Mikadono Sanshimai wa Angai, Choroi',
  },
  {
    id: 'fire_force',
    fromTitle: 'Fire Force:Atsushi Ohkubo',
    toTitle: 'Fire Force',
    toAuthor: 'Atsushi Ohkubo',
  },
] as const;

function normKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/’/g, "'").replace(/\s+/g, ' ');
}

interface MatchedRow {
  spec: TruncatedTitleFixSpec;
  record: TitleRecord | null;
  alreadyFixed: boolean;
}

interface RowResult {
  status: 'pending' | 'running' | 'updated' | 'skipped' | 'error';
  message: string;
  coverUrl?: string | null;
}

interface FixTruncatedTitlesModalProps {
  open: boolean;
  onClose: () => void;
  onUpdated?: (updates: Record<string, Partial<Pick<TitleRecord, 'title' | 'title_lower' | 'author' | 'author_lower' | 'cover_url'>>>) => void;
}

export function FixTruncatedTitlesModal({
  open,
  onClose,
  onUpdated,
}: FixTruncatedTitlesModalProps) {
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<TitleRecord[]>([]);
  const [running, setRunning] = useState(false);
  const [finished, setFinished] = useState(false);
  const [results, setResults] = useState<Record<string, RowResult>>({});
  const abortRef = useRef<AbortController | null>(null);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setFinished(false);
    setResults({});
    try {
      const { items } = await listAllRemainingTitles(null, 500);
      setCatalog(items);
    } catch (err) {
      setLoadError(extractFriendlyError(err, 'Could not load catalog titles.'));
    } finally {
      setLoading(false);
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

  const rows = useMemo<MatchedRow[]>(() => {
    const byNormTitle = new Map<string, TitleRecord>();
    for (const item of catalog) {
      const key = normKey(item.title || '');
      if (key && !byNormTitle.has(key)) {
        byNormTitle.set(key, item);
      }
    }

    return TRUNCATED_TITLE_FIXES.map((spec) => {
      const truncatedMatch = byNormTitle.get(normKey(spec.fromTitle)) ?? null;
      if (truncatedMatch) {
        return { spec, record: truncatedMatch, alreadyFixed: false };
      }
      // Also allow re-running cover lookup if title was already corrected
      const fixedMatch = byNormTitle.get(normKey(spec.toTitle)) ?? null;
      return {
        spec,
        record: fixedMatch,
        alreadyFixed: Boolean(fixedMatch),
      };
    });
  }, [catalog]);

  const matchedCount = useMemo(() => rows.filter((r) => Boolean(r.record)).length, [rows]);

  const handleRunFixes = async () => {
    if (running || matchedCount === 0) return;

    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setFinished(false);

    const updatedMap: Record<
      string,
      Partial<Pick<TitleRecord, 'title' | 'title_lower' | 'author' | 'author_lower' | 'cover_url'>>
    > = {};

    for (const row of rows) {
      if (controller.signal.aborted) break;
      const { spec, record } = row;
      if (!record) {
        setResults((prev) => ({
          ...prev,
          [spec.id]: { status: 'skipped', message: 'Not found in catalog' },
        }));
        continue;
      }

      setResults((prev) => ({
        ...prev,
        [spec.id]: { status: 'running', message: 'Updating title & fetching cover...' },
      }));

      try {
        const patch: Partial<
          Pick<TitleRecord, 'title' | 'title_lower' | 'author' | 'author_lower' | 'cover_url'>
        > = {};
        const needsTitleFix = normKey(record.title) !== normKey(spec.toTitle);
        if (needsTitleFix) {
          patch.title = spec.toTitle;
          patch.title_lower = spec.toTitle.toLowerCase();
        }
        if (spec.toAuthor && (record.author ?? '').trim() !== spec.toAuthor) {
          patch.author = spec.toAuthor;
          patch.author_lower = spec.toAuthor.toLowerCase();
        }

        // Fetch cover using the corrected full title via /api/cover-search (Jikan / MAL)
        const syntheticTarget: TitleRecord = {
          ...record,
          title: spec.toTitle,
          title_lower: spec.toTitle.toLowerCase(),
        };
        const coverOutcome = await fetchCoverForTitle(syntheticTarget, controller.signal);

        if (controller.signal.aborted || (coverOutcome.status === 'error' && coverOutcome.aborted)) {
          break;
        }

        let coverNote = 'no cover found';
        let newCoverUrl: string | null = record.cover_url ?? null;

        if (coverOutcome.status === 'found' && isValidMalCoverUrl(coverOutcome.url)) {
          patch.cover_url = coverOutcome.url;
          newCoverUrl = coverOutcome.url;
          coverNote = `cover matched → ${coverOutcome.matchedTitle}`;
        } else if (coverOutcome.status === 'not_found') {
          coverNote = coverOutcome.reason;
        } else if (coverOutcome.status === 'error') {
          coverNote = `cover error: ${coverOutcome.reason}`;
        }

        if (Object.keys(patch).length > 0) {
          await updateDoc(doc(db, 'titles', record.id), patch);
          updatedMap[record.id] = patch;
          setCatalog((prev) =>
            prev.map((item) => (item.id === record.id ? { ...item, ...patch } : item)),
          );
          setResults((prev) => ({
            ...prev,
            [spec.id]: {
              status: 'updated',
              message: needsTitleFix
                ? `Fixed title${spec.toAuthor ? ' + author' : ''} · ${coverNote}`
                : `Already renamed · ${coverNote}`,
              coverUrl: newCoverUrl,
            },
          }));
        } else {
          setResults((prev) => ({
            ...prev,
            [spec.id]: {
              status: 'skipped',
              message: `Title already fixed · ${coverNote}`,
              coverUrl: newCoverUrl,
            },
          }));
        }
      } catch (err) {
        setResults((prev) => ({
          ...prev,
          [spec.id]: {
            status: 'error',
            message: extractFriendlyError(err, 'Update failed'),
          },
        }));
      }

      // Gentle pacing for Jikan/MAL rate limit
      await sleepMs(400, controller.signal);
    }

    abortRef.current = null;
    setRunning(false);
    setFinished(true);

    if (Object.keys(updatedMap).length > 0 && onUpdated) {
      onUpdated(updatedMap);
    }
  };

  const updatedCount = Object.values(results).filter((r) => r.status === 'updated').length;
  const errorCount = Object.values(results).filter((r) => r.status === 'error').length;

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!running) onClose();
      }}
      title="Fix 9 Truncated Titles & Re-fetch Covers"
    >
      <div className="space-y-4">
        <p className="text-xs text-[#9CA3AF] leading-relaxed">
          Restores the 9 titles truncated during import (including setting author{' '}
          <span className="font-medium text-[#F5F5F7]">Atsushi Ohkubo</span> on{' '}
          <span className="font-medium text-[#F5F5F7]">Fire Force</span>), then re-runs cover
          lookup through <span className="font-mono text-[#D1D5DB]">/api/cover-search</span>{' '}
          (Jikan / MyAnimeList CDN).
        </p>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-[#9CA3AF]">
            <Loader2 className="w-4 h-4 animate-spin text-[#A78BFA]" />
            Matching titles in catalog...
          </div>
        ) : loadError ? (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/35 p-3.5 text-xs text-rose-200">
            {loadError}
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#9CA3AF]">
              <span className="tabular-nums">
                Matched <strong className="text-[#F5F5F7]">{matchedCount}</strong> of{' '}
                {TRUNCATED_TITLE_FIXES.length} titles in catalog
              </span>
              {finished && (
                <span className="tabular-nums text-emerald-300">
                  Updated: {updatedCount}
                  {errorCount > 0 ? ` · Errors: ${errorCount}` : ''}
                </span>
              )}
            </div>

            <ul className="max-h-72 overflow-y-auto rounded-xl bg-[#0A0A0F]/80 border border-[#26263A] divide-y divide-[#26263A]/70 text-xs">
              {rows.map(({ spec, record, alreadyFixed }) => {
                const res = results[spec.id];
                return (
                  <li key={spec.id} className="px-3 py-2.5 space-y-1">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p className="text-[#9CA3AF] truncate line-through decoration-[#6B7280]/70">
                          {spec.fromTitle}
                        </p>
                        <div className="flex items-center gap-1.5 min-w-0">
                          {record ? (
                            <Link
                              to={`/titles/${record.id}`}
                              onClick={onClose}
                              className="text-[#F5F5F7] hover:text-[#C4B5FD] font-medium truncate inline-flex items-center gap-1"
                            >
                              <span className="truncate">{spec.toTitle}</span>
                              <ExternalLink className="w-3 h-3 text-[#A78BFA] shrink-0" />
                            </Link>
                          ) : (
                            <span className="text-[#E5E7EB] font-medium truncate">
                              {spec.toTitle}
                            </span>
                          )}
                          {spec.toAuthor && (
                            <span className="text-[11px] text-[#A78BFA] shrink-0">
                              · {spec.toAuthor}
                            </span>
                          )}
                        </div>
                      </div>
                      <span
                        className={`text-[10px] font-medium px-2 py-0.5 rounded-md border shrink-0 ${
                          res?.status === 'updated'
                            ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                            : res?.status === 'running'
                              ? 'bg-[#7C3AED]/20 border-[#7C3AED]/40 text-[#C4B5FD]'
                              : res?.status === 'error'
                                ? 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                                : record
                                  ? alreadyFixed
                                    ? 'bg-sky-500/15 border-sky-500/35 text-sky-300'
                                    : 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                                  : 'bg-[#14141F] border-[#26263A] text-[#6B7280]'
                        }`}
                      >
                        {res?.status === 'updated'
                          ? 'Done'
                          : res?.status === 'running'
                            ? 'Running'
                            : res?.status === 'error'
                              ? 'Error'
                              : res?.status === 'skipped'
                                ? 'Skipped'
                                : record
                                  ? alreadyFixed
                                    ? 'Re-fetch cover'
                                    : 'Ready'
                                  : 'Not found'}
                      </span>
                    </div>
                    {res && (
                      <p
                        className={`text-[11px] ${
                          res.status === 'updated'
                            ? 'text-emerald-300/90'
                            : res.status === 'error'
                              ? 'text-rose-300'
                              : 'text-[#9CA3AF]'
                        }`}
                      >
                        {res.message}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>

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
                disabled={running || matchedCount === 0}
                onClick={() => void handleRunFixes()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-50 rounded-xl transition-colors cursor-pointer"
              >
                {running ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : finished ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <Play className="w-3.5 h-3.5" />
                )}
                {running ? 'Fixing & Fetching...' : `Fix Titles & Fetch Covers (${matchedCount})`}
              </button>
            </div>
          </>
        )}

        <p className="text-[11px] text-[#6B7280] flex items-center justify-center gap-1.5 pt-2 border-t border-[#26263A]/70">
          <Wrench className="w-3 h-3" />
          Updates only title, title_lower, author (Fire Force), author_lower, and cover_url
        </p>
      </div>
    </Modal>
  );
}
