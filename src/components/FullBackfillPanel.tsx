import { useCallback, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardPaste,
  Loader2,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import Papa from 'papaparse';
import { ProgressBar } from './ProgressBar';
import { SectionHeader } from './SectionHeader';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  applyFullTitleWorldBackfill,
  listAllRemainingTitles,
  type FullBackfillOperation,
} from '../lib/data';
import { extractFriendlyError } from '../lib/firebase';
import {
  ADMIN_EMAIL,
  LIMITS,
  normalizePublicationStatus,
  normalizeTitleType,
  parseGenres,
  sanitizeHttpUrl,
  type PublicationStatus,
  type TitleRecord,
  type TitleType,
} from '../types/readspace';

interface FullBackfillPanelProps {
  externalCatalog?: TitleRecord[];
  loadingExternalCatalog?: boolean;
  onComplete?: () => void;
}

export interface ParsedFullBackfillRow {
  rowNumber: number;
  rawTitle: string;
  normalizedTitle: string;
  author: string | null;
  type: TitleType | null;
  status: PublicationStatus | null;
  cover_url: string | null;
  description: string | null;
  genres: string[];
  world_rating: number | null;
  world_rating_source: string | null;
  action: 'create' | 'update' | 'skip';
  matchedTitle: TitleRecord | null;
  skipReason: string | null;
}

function getField(row: Record<string, unknown>, ...keys: string[]): string {
  const lowerMap = new Map<string, unknown>();
  for (const [k, v] of Object.entries(row)) {
    lowerMap.set(k.trim().toLowerCase(), v);
  }
  for (const key of keys) {
    const val = lowerMap.get(key);
    if (val !== undefined && val !== null) return String(val).trim();
  }
  return '';
}

export function parseFullBackfillCsv(
  rawCsv: string,
  catalog: TitleRecord[],
): ParsedFullBackfillRow[] {
  const byTitle = new Map<string, TitleRecord>();
  for (const item of catalog) {
    const key = item.title.trim().toLowerCase();
    if (key && !byTitle.has(key)) {
      byTitle.set(key, item);
    }
  }

  const parsed = Papa.parse<Record<string, unknown>>(rawCsv, {
    header: true,
    skipEmptyLines: 'greedy',
  });

  const seenInCsv = new Set<string>();
  const rows: ParsedFullBackfillRow[] = [];

  for (let i = 0; i < parsed.data.length; i++) {
    const raw = parsed.data[i];
    const rowNumber = i + 2;
    const rawTitle = getField(raw, 'title');
    const normalizedTitle = rawTitle.trim().toLowerCase();
    const rawAuthor = getField(raw, 'author');
    const rawType = getField(raw, 'type');
    const rawStatus = getField(raw, 'status');
    const rawCover = getField(raw, 'cover_url', 'cover', 'image_url');
    const rawDescription = getField(raw, 'description', 'synopsis');
    const rawGenres = getField(raw, 'genres', 'genre');
    const rawWorldRating = getField(raw, 'world_rating', 'rating', 'score');
    const rawWorldSource = getField(raw, 'world_rating_source', 'source');

    let skipReason: string | null = null;
    if (!rawTitle) {
      skipReason = 'Missing required title';
    } else if (rawTitle.length > LIMITS.TITLE_MAX) {
      skipReason = `Title exceeds ${LIMITS.TITLE_MAX} characters`;
    } else if (seenInCsv.has(normalizedTitle)) {
      skipReason = 'Duplicate title in CSV';
    }

    let worldRating: number | null = null;
    if (!skipReason && rawWorldRating !== '') {
      const num = parseFloat(rawWorldRating);
      if (!Number.isFinite(num) || num < 0 || num > 10) {
        skipReason = `Invalid world_rating "${rawWorldRating}" (must be 0–10)`;
      } else {
        worldRating = Math.round(num * 10) / 10;
      }
    }

    const worldRatingSource =
      worldRating === null
        ? null
        : (rawWorldSource || 'External').slice(0, LIMITS.WORLD_SOURCE_MAX);

    const genres = parseGenres(rawGenres);
    const matchedTitle = !skipReason ? (byTitle.get(normalizedTitle) ?? null) : null;

    if (!skipReason) {
      seenInCsv.add(normalizedTitle);
    }

    rows.push({
      rowNumber,
      rawTitle: rawTitle || '(Empty row)',
      normalizedTitle,
      author:
        rawAuthor && rawAuthor !== '_' ? rawAuthor.slice(0, LIMITS.AUTHOR_MAX) : null,
      type: normalizeTitleType(rawType),
      status: normalizePublicationStatus(rawStatus),
      cover_url: sanitizeHttpUrl(rawCover),
      description: rawDescription ? rawDescription.slice(0, LIMITS.DESCRIPTION_MAX) : null,
      genres,
      world_rating: worldRating,
      world_rating_source: worldRatingSource,
      action: skipReason ? 'skip' : matchedTitle ? 'update' : 'create',
      matchedTitle,
      skipReason,
    });
  }

  return rows;
}

export function FullBackfillPanel({
  externalCatalog,
  loadingExternalCatalog = false,
  onComplete,
}: FullBackfillPanelProps) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const isAdmin = Boolean(user?.emailVerified && user.email === ADMIN_EMAIL);

  const [internalCatalog, setInternalCatalog] = useState<TitleRecord[] | null>(null);
  const [loadingInternal, setLoadingInternal] = useState(false);

  const [csvText, setCsvText] = useState('');
  const [fillEmptyGenres, setFillEmptyGenres] = useState(true);
  const [parsedRows, setParsedRows] = useState<ParsedFullBackfillRow[]>([]);
  const [applying, setApplying] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [report, setReport] = useState<{
    created: number;
    updated: number;
    skipped: Array<{ title: string; reason: string }>;
  } | null>(null);

  const loadingCatalog = loadingExternalCatalog || loadingInternal;

  const ensureCatalog = useCallback(async (force = false): Promise<TitleRecord[]> => {
    if (externalCatalog && !force) return externalCatalog;
    if (internalCatalog && !force) return internalCatalog;
    setLoadingInternal(true);
    try {
      const res = await listAllRemainingTitles(null, 250);
      setInternalCatalog(res.items);
      return res.items;
    } finally {
      setLoadingInternal(false);
    }
  }, [externalCatalog, internalCatalog]);

  const handlePreview = async (inputText = csvText) => {
    if (!inputText.trim()) {
      showToast('Paste CSV rows or upload a file first.', 'error');
      return;
    }
    setReport(null);
    try {
      const catalog = await ensureCatalog(false);
      const rows = parseFullBackfillCsv(inputText, catalog);
      if (rows.length === 0) {
        showToast(
          'No valid rows found. Check headers: title,author,type,status,cover_url,description,genres,world_rating,world_rating_source',
          'error',
        );
        return;
      }
      setParsedRows(rows);
      const c = rows.filter((r) => r.action === 'create').length;
      const u = rows.filter((r) => r.action === 'update').length;
      const s = rows.filter((r) => r.action === 'skip').length;
      showToast(`Preview ready: ${c} new, ${u} existing, ${s} skipped.`, 'info');
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not load catalog for matching.'), 'error');
    }
  };

  const handleFileUpload = async (file: File) => {
    const text = await file.text();
    setCsvText(text);
    await handlePreview(text);
  };

  const createCount = useMemo(
    () => parsedRows.filter((r) => r.action === 'create').length,
    [parsedRows],
  );
  const updateCount = useMemo(
    () => parsedRows.filter((r) => r.action === 'update').length,
    [parsedRows],
  );
  const skipRows = useMemo(
    () => parsedRows.filter((r) => r.action === 'skip'),
    [parsedRows],
  );

  const handleApply = async () => {
    if (!user) {
      showToast('Sign in to run Full Title + World Rating Backfill.', 'error');
      return;
    }
    if (!isAdmin) {
      showToast(
        'Verified moderator account required to update existing World ratings.',
        'error',
      );
      return;
    }

    const ops: FullBackfillOperation[] = [];
    for (const row of parsedRows) {
      if (row.action === 'skip') continue;
      if (row.action === 'create') {
        ops.push({
          kind: 'create',
          input: {
            title: row.rawTitle,
            author: row.author,
            type: row.type,
            status: row.status,
            cover_url: row.cover_url,
            description: row.description,
            genres: row.genres,
          },
          world_rating: row.world_rating,
          world_rating_source: row.world_rating_source,
        });
      } else if (row.matchedTitle) {
        const shouldFillGenres =
          fillEmptyGenres &&
          row.matchedTitle.genres.length === 0 &&
          row.genres.length > 0;
        ops.push({
          kind: 'update',
          titleId: row.matchedTitle.id,
          titleLabel: row.matchedTitle.title,
          world_rating: row.world_rating,
          world_rating_source: row.world_rating_source,
          fillGenres: shouldFillGenres ? row.genres : undefined,
        });
      }
    }

    if (ops.length === 0) {
      showToast('No valid rows to create or update.', 'info');
      return;
    }

    setApplying(true);
    setProgress({ done: 0, total: ops.length });
    setReport(null);

    try {
      const result = await applyFullTitleWorldBackfill(ops, user.uid, 50, (done, total) => {
        setProgress({ done, total });
      });

      const skippedList = [
        ...skipRows.map((r) => ({
          title: r.rawTitle,
          reason: r.skipReason || 'Skipped',
        })),
        ...result.failed,
      ];

      setReport({
        created: result.created,
        updated: result.updated,
        skipped: skippedList,
      });
      setInternalCatalog(null);
      showToast(
        `Created ${result.created}, Updated ${result.updated}, Skipped ${skippedList.length}.`,
      );
      onComplete?.();
    } catch (err) {
      showToast(extractFriendlyError(err, 'Full backfill failed.'), 'error');
    } finally {
      setApplying(false);
    }
  };

  return (
    <section className="rounded-2xl glass-surface p-5 sm:p-6 space-y-5">
      <SectionHeader
        title="Full Title + World Rating Backfill"
        subtitle="Creates missing titles with full metadata and updates only world_rating & world_rating_source on existing titles (never touches Shelfspace ratings)."
      />

      {!isAdmin && (
        <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-4 py-3 flex items-start gap-2.5 text-xs text-amber-200">
          <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            You can preview CSV matching below, but applying World rating updates requires
            the verified moderator account.
          </span>
        </div>
      )}

      <p className="text-xs text-[#9CA3AF] leading-relaxed">
        Expected headers:{' '}
        <span className="font-mono text-[#C4B5FD]">
          title,author,type,status,cover_url,description,genres,world_rating,world_rating_source
        </span>
      </p>

      <textarea
        rows={7}
        value={csvText}
        onChange={(e) => setCsvText(e.target.value)}
        placeholder={
          'title,author,type,status,cover_url,description,genres,world_rating,world_rating_source\n"One Piece","Eiichiro Oda",manga,Ongoing,"","Pirate adventure","Action, Adventure, Fantasy",8.7,MAL\n"Example New Title","Author Name",manhwa,Ongoing,"","Synopsis here","Romance, Drama",8.2,MAL'
        }
        aria-label="Paste Full Title and World Rating CSV"
        className="w-full rounded-xl bg-[#0A0A0F]/90 border border-[#26263A] p-3.5 text-xs font-mono text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none resize-y"
      />

      <label className="inline-flex items-center gap-2 text-xs text-[#D1D5DB] cursor-pointer">
        <input
          type="checkbox"
          checked={fillEmptyGenres}
          onChange={(e) => setFillEmptyGenres(e.target.checked)}
          className="rounded border-[#3B3B56] bg-[#0A0A0F] accent-[#7C3AED]"
        />
        <span>On existing titles, also fill genres if currently empty (Uncategorized)</span>
      </label>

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
          disabled={!csvText.trim() || loadingCatalog || applying}
          onClick={() => void handlePreview()}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-50 rounded-xl transition-colors cursor-pointer"
        >
          {loadingCatalog ? (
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
              {createCount} create · {updateCount} update · {skipRows.length} skip
            </span>
            <button
              type="button"
              disabled={applying || createCount + updateCount === 0 || !isAdmin}
              onClick={() => void handleApply()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-[#22C55E] hover:bg-[#16A34A] disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
            >
              {applying ? 'Applying...' : `Apply ${createCount + updateCount} Changes`}
            </button>
          </div>

          <div className="overflow-x-auto max-h-80 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-[#12121D] border-b border-[#26263A] text-[#9CA3AF]">
                <tr>
                  <th className="px-4 py-2.5">Action</th>
                  <th className="px-4 py-2.5">Title</th>
                  <th className="px-4 py-2.5">Type / Status</th>
                  <th className="px-4 py-2.5">Genres</th>
                  <th className="px-4 py-2.5">World Rating</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#26263A]/60">
                {parsedRows.slice(0, 80).map((row) => (
                  <tr key={`${row.rowNumber}_${row.normalizedTitle}`}>
                    <td className="px-4 py-2 whitespace-nowrap">
                      {row.action === 'create' ? (
                        <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 font-medium">
                          Create
                        </span>
                      ) : row.action === 'update' ? (
                        <span className="px-2 py-0.5 rounded-md bg-[#7C3AED]/20 border border-[#8B5CF6]/40 text-[#C4B5FD] font-medium">
                          Update
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-500/35 text-rose-300 font-medium">
                          Skip
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2 font-medium text-[#F5F5F7] max-w-[200px] truncate">
                      {row.rawTitle}
                      {row.skipReason && (
                        <span className="block text-[11px] font-normal text-rose-300">
                          {row.skipReason}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-[#9CA3AF] whitespace-nowrap">
                      {row.action === 'create'
                        ? [row.type, row.status].filter(Boolean).join(' · ') || '—'
                        : 'Preserved'}
                    </td>
                    <td className="px-4 py-2 text-[#D8D4F2] max-w-[160px] truncate">
                      {row.action === 'update'
                        ? fillEmptyGenres &&
                          row.matchedTitle &&
                          row.matchedTitle.genres.length === 0 &&
                          row.genres.length > 0
                          ? `Fill: ${row.genres.join(', ')}`
                          : 'Unchanged'
                        : row.genres.length > 0
                          ? row.genres.join(', ')
                          : 'Uncategorized'}
                    </td>
                    <td className="px-4 py-2 text-[#E5E2F8] tabular-nums whitespace-nowrap">
                      {row.world_rating !== null
                        ? `${row.world_rating.toFixed(1)} (${row.world_rating_source || 'External'})`
                        : 'null'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {parsedRows.length > 80 && (
            <p className="px-4 py-2 text-[11px] text-[#9CA3AF] border-t border-[#26263A]">
              Previewing first 80 of {parsedRows.length} rows — all valid rows will be applied.
            </p>
          )}
        </div>
      )}

      {applying && (
        <div className="space-y-2">
          <div className="flex justify-between text-xs text-[#9CA3AF] tabular-nums">
            <span>Creating and updating titles...</span>
            <span className="font-mono">
              {progress.done} / {progress.total}
            </span>
          </div>
          <ProgressBar current={progress.done} total={progress.total} heightClass="h-2" />
        </div>
      )}

      {report && (
        <div className="rounded-xl bg-[#12261E]/60 border border-[#34D399]/25 px-4 py-3.5 space-y-2.5 text-xs">
          <div className="flex items-center gap-2.5 text-[#4ADE80] font-medium">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>
              Created {report.created} new title{report.created === 1 ? '' : 's'}, Updated{' '}
              {report.updated} existing title{report.updated === 1 ? '' : 's'}, Skipped{' '}
              {report.skipped.length}
            </span>
          </div>
          {report.skipped.length > 0 && (
            <div className="pt-2 border-t border-[#34D399]/15 space-y-1 max-h-40 overflow-y-auto">
              <p className="inline-flex items-center gap-1.5 text-amber-300 font-medium">
                <AlertTriangle className="w-3.5 h-3.5" />
                Skipped titles ({report.skipped.length}):
              </p>
              <ul className="space-y-1 text-[#9CA3AF]">
                {report.skipped.map((item, idx) => (
                  <li key={`${item.title}_${idx}`}>
                    <span className="text-[#E5E7EB] font-medium">{item.title}</span> —{' '}
                    {item.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
