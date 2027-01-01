import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardPaste,
  Loader2,
  Upload,
} from 'lucide-react';
import Papa from 'papaparse';
import { ProgressBar } from './ProgressBar';
import { SectionHeader } from './SectionHeader';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { applyWorldRatingBatch } from '../lib/data';
import { extractFriendlyError } from '../lib/firebase';
import { ADMIN_EMAIL, LIMITS, type TitleRecord } from '../types/readspace';

interface WorldRatingCsvPanelProps {
  titles: TitleRecord[];
  loadingTitles: boolean;
  onApplied: (
    updates: Array<{ titleId: string; world_rating: number; world_rating_source: string }>,
  ) => void;
}

export interface ParsedWorldRatingRow {
  rowNumber: number;
  rawTitle: string;
  normalizedTitle: string;
  score: number | null;
  source: string;
  matchedTitle: TitleRecord | null;
  error: string | null;
}

function normalizeKey(value: string): string {
  return value.trim().toLowerCase();
}

function parseScore(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0 || num > 10) return null;
  return Math.round(num * 10) / 10;
}

/**
 * Parses `title,world_rating,world_rating_source` CSV rows.
 * Handles both standard quoted CSV and unquoted commas inside titles
 * (e.g. `Player Who Returned 10,000 Years Later,8.0,MAL` or `Farewell, My Dear Cramer,8.1,MAL`).
 */
export function parseWorldRatingCsv(
  rawCsv: string,
  catalog: TitleRecord[],
): { rows: ParsedWorldRatingRow[]; duplicatesCollapsed: number } {
  const byTitle = new Map<string, TitleRecord>();
  for (const item of catalog) {
    const key = normalizeKey(item.title);
    if (key && !byTitle.has(key)) {
      byTitle.set(key, item);
    }
  }

  const lines = rawCsv
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return { rows: [], duplicatesCollapsed: 0 };
  }

  const firstLower = lines[0].toLowerCase().replace(/\s+/g, '');
  const hasHeader =
    firstLower.startsWith('title,world_rating') ||
    firstLower.startsWith('title,rating') ||
    firstLower.startsWith('title,score');
  const dataLines = hasHeader ? lines.slice(1) : lines;

  const deduped = new Map<string, ParsedWorldRatingRow>();
  let duplicatesCollapsed = 0;

  for (let i = 0; i < dataLines.length; i++) {
    const line = dataLines[i];
    const rowNumber = i + (hasHeader ? 2 : 1);

    // Parse single line with PapaParse first to respect quotes if present
    const parsed = Papa.parse<string[]>(line, {
      header: false,
      skipEmptyLines: true,
    });
    const cells = (parsed.data[0] ?? []).map((c) => String(c ?? ''));

    let rawTitle = '';
    let rawScore = '';
    let rawSource = '';

    if (cells.length === 3) {
      rawTitle = cells[0].trim();
      rawScore = cells[1].trim();
      rawSource = cells[2].trim();
    } else if (cells.length === 2) {
      rawTitle = cells[0].trim();
      rawScore = cells[1].trim();
      rawSource = 'External';
    } else if (cells.length > 3) {
      // Right-anchor score & source so unquoted commas inside titles stay intact
      rawSource = cells[cells.length - 1].trim();
      rawScore = cells[cells.length - 2].trim();
      rawTitle = cells.slice(0, -2).join(',').trim();
    } else {
      continue;
    }

    if (!rawTitle) continue;
    const normalizedTitle = normalizeKey(rawTitle);
    const score = parseScore(rawScore);
    const source = (rawSource || 'External').slice(0, LIMITS.WORLD_SOURCE_MAX);
    const matchedTitle = byTitle.get(normalizedTitle) ?? null;

    const row: ParsedWorldRatingRow = {
      rowNumber,
      rawTitle,
      normalizedTitle,
      score,
      source,
      matchedTitle,
      error: score === null ? `Invalid score "${rawScore}" (must be 0–10)` : null,
    };

    if (deduped.has(normalizedTitle)) {
      duplicatesCollapsed += 1;
    }
    deduped.set(normalizedTitle, row);
  }

  return {
    rows: Array.from(deduped.values()),
    duplicatesCollapsed,
  };
}

export function WorldRatingCsvPanel({
  titles,
  loadingTitles,
  onApplied,
}: WorldRatingCsvPanelProps) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const isAdmin = Boolean(user?.emailVerified && user.email === ADMIN_EMAIL);

  const [csvText, setCsvText] = useState('');
  const [parsedRows, setParsedRows] = useState<ParsedWorldRatingRow[]>([]);
  const [duplicatesCollapsed, setDuplicatesCollapsed] = useState(0);
  const [applying, setApplying] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [summary, setSummary] = useState<string | null>(null);
  const [unmatchedNames, setUnmatchedNames] = useState<string[]>([]);

  const handlePreview = (inputText = csvText) => {
    if (!inputText.trim()) {
      showToast('Paste World rating CSV rows first.', 'error');
      return;
    }
    setSummary(null);
    setUnmatchedNames([]);
    const result = parseWorldRatingCsv(inputText, titles);
    if (result.rows.length === 0) {
      showToast('No valid rows found. Use: title,world_rating,world_rating_source', 'error');
      return;
    }
    setParsedRows(result.rows);
    setDuplicatesCollapsed(result.duplicatesCollapsed);
    const matchedCount = result.rows.filter((r) => r.matchedTitle && r.score !== null).length;
    showToast(`Matched ${matchedCount} of ${result.rows.length} unique rows.`, 'info');
  };

  const handleFileUpload = async (file: File) => {
    const text = await file.text();
    setCsvText(text);
    handlePreview(text);
  };

  const validMatchedRows = useMemo(
    () => parsedRows.filter((r) => r.matchedTitle !== null && r.score !== null),
    [parsedRows],
  );
  const invalidScoreCount = useMemo(
    () => parsedRows.filter((r) => r.score === null).length,
    [parsedRows],
  );
  const unmatchedRows = useMemo(
    () => parsedRows.filter((r) => r.matchedTitle === null),
    [parsedRows],
  );

  const handleApply = async () => {
    if (!isAdmin) {
      showToast('Verified moderator account required to import World ratings.', 'error');
      return;
    }
    if (validMatchedRows.length === 0) {
      showToast('No matched rows with valid scores to apply.', 'info');
      return;
    }

    const updates = validMatchedRows.map((row) => ({
      titleId: row.matchedTitle!.id,
      world_rating: row.score!,
      world_rating_source: row.source,
    }));

    setApplying(true);
    setProgress({ done: 0, total: updates.length });
    setSummary(null);
    setUnmatchedNames([]);

    try {
      const updated = await applyWorldRatingBatch(updates, 50, (done, total) => {
        setProgress({ done, total });
      });
      const skipped = unmatchedRows.map((r) => r.rawTitle);
      const msg = `Imported World ratings for ${updated} title${updated === 1 ? '' : 's'}, skipped ${skipped.length} unmatched row${skipped.length === 1 ? '' : 's'}${duplicatesCollapsed > 0 ? ` (${duplicatesCollapsed} duplicate CSV row${duplicatesCollapsed === 1 ? '' : 's'} collapsed)` : ''}.`;
      setSummary(msg);
      setUnmatchedNames(skipped);
      onApplied(updates);
      showToast(`Updated ${updated} World rating${updated === 1 ? '' : 's'}.`);
    } catch (err) {
      showToast(extractFriendlyError(err, 'World rating import failed.'), 'error');
    } finally {
      setApplying(false);
    }
  };

  return (
    <section className="rounded-2xl glass-surface p-5 sm:p-6 space-y-4">
      <SectionHeader
        title="Bulk Import World Ratings (CSV)"
        subtitle="Paste or upload title,world_rating,world_rating_source. Updates only World ratings — never touches Shelfspace community scores."
      />

      <textarea
        rows={6}
        value={csvText}
        onChange={(e) => setCsvText(e.target.value)}
        placeholder={'title,world_rating,world_rating_source\nOne Piece,8.7,MAL\nBerserk,9.4,MAL\nVagabond,9.1,MAL'}
        aria-label="Paste World rating CSV"
        className="w-full rounded-xl bg-[#0A0A0F]/90 border border-[#26263A] p-3.5 text-xs font-mono text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none resize-y"
      />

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
          disabled={!csvText.trim() || loadingTitles || applying}
          onClick={() => handlePreview()}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-50 rounded-xl transition-colors cursor-pointer"
        >
          {loadingTitles ? (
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
              {validMatchedRows.length} matched · {unmatchedRows.length} unmatched
              {invalidScoreCount > 0 ? ` · ${invalidScoreCount} invalid` : ''}
              {duplicatesCollapsed > 0 ? ` · ${duplicatesCollapsed} duplicate collapsed` : ''}
            </span>
            <button
              type="button"
              disabled={applying || validMatchedRows.length === 0 || !isAdmin}
              onClick={() => void handleApply()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-[#22C55E] hover:bg-[#16A34A] disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
            >
              {applying ? 'Importing...' : `Apply ${validMatchedRows.length} World Ratings`}
            </button>
          </div>

          <div className="overflow-x-auto max-h-72 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-[#12121D] border-b border-[#26263A] text-[#9CA3AF]">
                <tr>
                  <th className="px-4 py-2.5">Title</th>
                  <th className="px-4 py-2.5">Match</th>
                  <th className="px-4 py-2.5">Current World</th>
                  <th className="px-4 py-2.5">New World</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#26263A]/60">
                {parsedRows.slice(0, 80).map((row) => (
                  <tr key={`${row.rowNumber}_${row.normalizedTitle}`}>
                    <td className="px-4 py-2 font-medium text-[#F5F5F7] max-w-[220px] truncate">
                      {row.rawTitle}
                    </td>
                    <td className="px-4 py-2 whitespace-nowrap">
                      {row.error ? (
                        <span className="text-amber-300">{row.error}</span>
                      ) : row.matchedTitle ? (
                        <span className="text-[#4ADE80]">Matched</span>
                      ) : (
                        <span className="text-rose-300">Not found</span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-[#9CA3AF] tabular-nums whitespace-nowrap">
                      {row.matchedTitle && row.matchedTitle.world_rating !== null
                        ? `${row.matchedTitle.world_rating.toFixed(1)} (${row.matchedTitle.world_rating_source || 'External'})`
                        : '—'}
                    </td>
                    <td className="px-4 py-2 text-[#E5E2F8] tabular-nums whitespace-nowrap">
                      {row.score !== null ? `${row.score.toFixed(1)} (${row.source})` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {parsedRows.length > 80 && (
            <p className="px-4 py-2 text-[11px] text-[#9CA3AF] border-t border-[#26263A]">
              Previewing first 80 of {parsedRows.length} rows — all matched rows will be applied.
            </p>
          )}
        </div>
      )}

      {applying && (
        <div className="space-y-2">
          <div className="flex justify-between text-xs text-[#9CA3AF] tabular-nums">
            <span>Applying World rating updates...</span>
            <span className="font-mono">
              {progress.done} / {progress.total}
            </span>
          </div>
          <ProgressBar current={progress.done} total={progress.total} heightClass="h-2" />
        </div>
      )}

      {summary && (
        <div className="rounded-xl bg-[#12261E]/60 border border-[#34D399]/25 px-4 py-3 space-y-2 text-xs">
          <div className="flex items-center gap-2.5 text-[#4ADE80]">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{summary}</span>
          </div>
          {unmatchedNames.length > 0 && (
            <div className="text-[#D1D5DB] pt-1 border-t border-[#34D399]/15 max-h-32 overflow-y-auto">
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
  );
}
