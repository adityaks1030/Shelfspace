import { useCallback, useRef, useState, type DragEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import Papa from 'papaparse';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Download,
  FileSpreadsheet,
  Globe2,
  ShieldCheck,
  Tags,
  Upload,
  X,
} from 'lucide-react';
import { MotionPage } from '../components/MotionPage';
import { EmptyState } from '../components/EmptyState';
import { ProgressBar } from '../components/ProgressBar';
import { TypeBadge, StatusBadge } from '../components/Badges';
import { BackfillPanel } from '../components/BackfillPanel';
import { FullBackfillPanel } from '../components/FullBackfillPanel';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { importTitlesInChunks } from '../lib/data';
import { extractFriendlyError } from '../lib/firebase';
import {
  isOwnerAccount,
  LIMITS,
  normalizePublicationStatus,
  normalizeTitleType,
  parseGenres,
  sanitizeHttpUrl,
  type NewTitleInput,
  type PublicationStatus,
  type TitleType,
} from '../types/readspace';

interface ParsedRow {
  rowNumber: number;
  title: string;
  author: string | null;
  type: TitleType | null;
  status: PublicationStatus | null;
  cover_url: string | null;
  description: string | null;
  genres: string[];
  tags: string | null;
  world_rating: number | null;
  world_rating_source: string | null;
  skipReason: string | null;
}

interface SkippedItem {
  rowNumber: number;
  label: string;
  reason: string;
}

interface ImportSummary {
  imported: number;
  skipped: SkippedItem[];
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

function parseRows(rawRows: Record<string, unknown>[]): ParsedRow[] {
  return rawRows.map((row, idx) => {
    const rowNumber = idx + 2; // Account for header row (row 1)
    const rawTitle = getField(row, 'title');
    const rawAuthor = getField(row, 'author');
    const rawType = getField(row, 'type');
    const rawStatus = getField(row, 'status');
    const rawCover = getField(row, 'cover_url', 'cover', 'image_url');
    const rawDescription = getField(row, 'description', 'synopsis');
    const rawGenres = getField(row, 'genres', 'genre');
    const rawTags = getField(row, 'tags', 'tag');
    const rawWorldRating = getField(row, 'world_rating', 'rating', 'score');
    const rawWorldSource = getField(row, 'world_rating_source', 'source');

    let skipReason: string | null = null;
    if (!rawTitle) {
      skipReason = 'Missing required title';
    } else if (rawTitle.length > LIMITS.TITLE_MAX) {
      skipReason = `Title exceeds ${LIMITS.TITLE_MAX} characters`;
    }

    let worldRating: number | null = null;
    if (!skipReason && rawWorldRating !== '') {
      const parsedScore = parseFloat(rawWorldRating);
      if (!Number.isFinite(parsedScore) || parsedScore < 0 || parsedScore > 10) {
        skipReason = `Invalid world_rating "${rawWorldRating}" (must be 0–10)`;
      } else {
        worldRating = Math.round(parsedScore * 10) / 10;
      }
    }

    const worldRatingSource = rawWorldSource
      ? rawWorldSource.slice(0, LIMITS.WORLD_SOURCE_MAX)
      : null;

    // Split quoted genres string on commas and trim each entry (never defaults to Action)
    const genres = parseGenres(rawGenres);

    return {
      rowNumber,
      title: rawTitle,
      author:
        rawAuthor && rawAuthor !== '_' ? rawAuthor.slice(0, LIMITS.AUTHOR_MAX) : null,
      type: normalizeTitleType(rawType),
      status: normalizePublicationStatus(rawStatus),
      cover_url: sanitizeHttpUrl(rawCover),
      description: rawDescription ? rawDescription.slice(0, LIMITS.DESCRIPTION_MAX) : null,
      genres,
      tags: rawTags || null,
      world_rating: worldRating,
      world_rating_source: worldRatingSource,
      skipReason,
    };
  });
}

export function ImportPage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const isAdmin = isOwnerAccount(user);
  const inputRef = useRef<HTMLInputElement>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab');
  const pageTab: 'import' | 'backfill' | 'full-world' =
    tabParam === 'backfill'
      ? 'backfill'
      : tabParam === 'full-world'
        ? 'full-world'
        : 'import';

  const [isDragging, setIsDragging] = useState(false);
  const [inputMode, setInputMode] = useState<'file' | 'paste'>('file');
  const [pastedCsv, setPastedCsv] = useState('');
  const [loadingProvided, setLoadingProvided] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);
  const [rows, setRows] = useState<ParsedRow[]>([]);
  const [importing, setImporting] = useState(false);
  const [progressDone, setProgressDone] = useState(0);
  const [progressTotal, setProgressTotal] = useState(0);
  const [summary, setSummary] = useState<ImportSummary | null>(null);
  const [showSkipped, setShowSkipped] = useState(false);

  const validRows = rows.filter((r) => !r.skipReason);
  const preSkippedRows = rows.filter((r) => Boolean(r.skipReason));
  const previewRows = rows.slice(0, 5);

  const resetState = useCallback(() => {
    setFileName(null);
    setRows([]);
    setPastedCsv('');
    setSummary(null);
    setProgressDone(0);
    setProgressTotal(0);
    setShowSkipped(false);
    if (inputRef.current) inputRef.current.value = '';
  }, []);

  const parseCsvText = useCallback(
    (csvText: string, sourceLabel: string) => {
      setSummary(null);
      setFileName(sourceLabel);
      Papa.parse<Record<string, unknown>>(csvText, {
        header: true,
        skipEmptyLines: 'greedy',
        complete: (results) => {
          const parsed = parseRows(results.data || []);
          if (parsed.length === 0) {
            showToast('The CSV data has no rows.', 'error');
            setRows([]);
            return;
          }
          setRows(parsed);
          showToast(`Parsed ${parsed.length} rows from ${sourceLabel}.`, 'info');
        },
        error: () => {
          showToast('Could not parse CSV data. Check its formatting.', 'error');
        },
      });
    },
    [showToast],
  );

  const handleLoadProvidedCsv = useCallback(async () => {
    setLoadingProvided(true);
    try {
      const response = await fetch('/readspace-catalog.csv');
      if (!response.ok) {
        throw new Error('Could not load bundled CSV.');
      }
      const text = await response.text();
      parseCsvText(text, 'readspace-catalog.csv');
    } catch {
      showToast('Could not load your saved CSV file.', 'error');
    } finally {
      setLoadingProvided(false);
    }
  }, [parseCsvText, showToast]);

  const handleFile = useCallback(
    (file: File) => {
      if (!file.name.toLowerCase().endsWith('.csv') && file.type !== 'text/csv') {
        showToast('Please select a valid .csv file.', 'error');
        return;
      }
      setSummary(null);
      setFileName(file.name);

      Papa.parse<Record<string, unknown>>(file, {
        header: true,
        skipEmptyLines: 'greedy',
        complete: (results) => {
          const parsed = parseRows(results.data || []);
          if (parsed.length === 0) {
            showToast('The CSV file has no data rows.', 'error');
            setRows([]);
            return;
          }
          setRows(parsed);
          showToast(`Parsed ${parsed.length} rows from ${file.name}.`, 'info');
        },
        error: () => {
          showToast('Could not parse CSV file. Check its formatting.', 'error');
        },
      });
    },
    [showToast],
  );

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleFile(file);
  };

  const handleDownloadTemplate = () => {
    const header =
      'title,author,type,status,cover_url,description,genres,world_rating,world_rating_source\n';
    const blob = new Blob([header], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'readspace-import-template.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleImport = async () => {
    if (!isAdmin || !user) {
      showToast('Restricted to owner/mod only.', 'error');
      return;
    }
    if (validRows.length === 0) {
      showToast('No valid rows to import.', 'error');
      return;
    }

    setImporting(true);
    setProgressDone(0);
    setProgressTotal(validRows.length);
    setSummary(null);

    const payload: NewTitleInput[] = validRows.map((r) => ({
      title: r.title,
      author: r.author,
      type: r.type,
      status: r.status,
      cover_url: r.cover_url,
      description: r.description,
      genres: r.genres,
      tags: r.tags,
      world_rating: r.world_rating,
      world_rating_source: r.world_rating_source,
    }));

    try {
      const result = await importTitlesInChunks(
        payload,
        user.uid,
        50,
        (completed, total) => {
          setProgressDone(completed);
          setProgressTotal(total);
        },
      );

      const skippedList: SkippedItem[] = [
        ...preSkippedRows.map((r) => ({
          rowNumber: r.rowNumber,
          label: r.title || '(Empty title)',
          reason: r.skipReason || 'Validation failed',
        })),
        ...result.failed.map((f, i) => ({
          rowNumber: i + 1,
          label: f.title,
          reason: f.reason,
        })),
      ];

      setSummary({
        imported: result.imported,
        skipped: skippedList,
      });
      if (skippedList.length > 0) setShowSkipped(false);
      showToast(`Imported ${result.imported} titles.`);
    } catch (err) {
      showToast(extractFriendlyError(err, 'Import failed. Please try again.'), 'error');
    } finally {
      setImporting(false);
    }
  };

  if (!isAdmin) {
    return (
      <MotionPage className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
        <EmptyState
          icon={ShieldCheck}
          title="Restricted to owner/mod only"
          description="Only the verified catalog owner account can upload CSV files, import titles, or run bulk catalog backfill tools."
          actions={
            <Link
              to="/browse"
              className="px-5 py-2.5 text-sm font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] rounded-xl transition-colors"
            >
              Back to Browse
            </Link>
          }
        />
      </MotionPage>
    );
  }

  return (
    <MotionPage className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 mb-8">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#F5F5F7]">
            Import Titles
          </h1>
          <p className="text-sm text-[#9CA3AF] mt-1.5 max-w-2xl leading-relaxed">
            Upload a CSV file to populate your catalog. Expected headers:{' '}
            <span className="font-mono text-xs text-[#C4B5FD]">
              title,author,type,status,cover_url,description,genres,world_rating,world_rating_source
            </span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0 self-start sm:self-auto">
          {pageTab === 'import' && (
            <>
              <button
                type="button"
                onClick={() => void handleLoadProvidedCsv()}
                disabled={loadingProvided || importing}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-60 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                {loadingProvided ? 'Loading...' : 'Load Saved CSV (71)'}
              </button>
              <button
                type="button"
                onClick={handleDownloadTemplate}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#F5F5F7] glass-surface hover:border-[#8B5CF6]/55 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#A78BFA]" />
                Download Template
              </button>
            </>
          )}
        </div>
      </div>

      {/* Primary Page Tabs: Import New vs Backfill Existing vs Full + World Rating */}
      <div className="flex items-center gap-1 p-1 rounded-xl glass-surface w-fit max-w-full overflow-x-auto no-scrollbar mb-6">
        <button
          type="button"
          onClick={() => setSearchParams({}, { replace: true })}
          className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
            pageTab === 'import'
              ? 'bg-[#7C3AED] text-white'
              : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
          }`}
        >
          <Upload className="w-3.5 h-3.5" />
          Import New Titles
        </button>
        <button
          type="button"
          onClick={() => setSearchParams({ tab: 'full-world' }, { replace: true })}
          className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
            pageTab === 'full-world'
              ? 'bg-[#7C3AED] text-white'
              : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
          }`}
        >
          <Globe2 className="w-3.5 h-3.5" />
          Full Title + World Rating
        </button>
        <button
          type="button"
          onClick={() => setSearchParams({ tab: 'backfill' }, { replace: true })}
          className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
            pageTab === 'backfill'
              ? 'bg-[#7C3AED] text-white'
              : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
          }`}
        >
          <Tags className="w-3.5 h-3.5" />
          Genre Backfill
        </button>
      </div>

      {pageTab === 'backfill' ? (
        <BackfillPanel />
      ) : pageTab === 'full-world' ? (
        <FullBackfillPanel />
      ) : (
        <>
          {/* Mode Switch */}
          <div className="inline-flex items-center gap-1 p-1 rounded-xl glass-surface mb-5">
            <button
              type="button"
              onClick={() => setInputMode('file')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                inputMode === 'file'
                  ? 'bg-[#7C3AED] text-white'
                  : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
              }`}
            >
          <Upload className="w-3.5 h-3.5" />
          Upload File
        </button>
        <button
          type="button"
          onClick={() => setInputMode('paste')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
            inputMode === 'paste'
              ? 'bg-[#7C3AED] text-white'
              : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
          }`}
        >
          <ClipboardPaste className="w-3.5 h-3.5" />
          Paste CSV
        </button>
      </div>

      {inputMode === 'file' ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          onClick={() => inputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              inputRef.current?.click();
            }
          }}
          className={`relative flex flex-col items-center justify-center rounded-2xl border border-dashed px-6 py-14 text-center transition-colors cursor-pointer ${
            isDragging
              ? 'border-[#8B5CF6] bg-[#7C3AED]/10'
              : 'border-[#26263A] bg-[#14141F]/70 hover:border-[#7C3AED]/60 hover:bg-[#14141F]'
          }`}
        >
          <input
            ref={inputRef}
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handleFile(file);
            }}
          />
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#1F1B33] text-[#8B5CF6] mb-4">
            {fileName ? (
              <FileSpreadsheet className="w-6 h-6" />
            ) : (
              <Upload className="w-6 h-6" />
            )}
          </div>
          {fileName ? (
            <>
              <p className="text-sm font-medium text-[#F5F5F7]">{fileName}</p>
              <p className="text-xs text-[#9CA3AF] mt-1 tabular-nums">
                {validRows.length} valid · {preSkippedRows.length} flagged · Click or drop to replace
              </p>
            </>
          ) : (
            <>
              <p className="text-sm font-medium text-[#F5F5F7]">
                Drop your CSV file here, or click to browse
              </p>
              <p className="text-xs text-[#9CA3AF] mt-1">
                Parsed locally in your browser · No external data fetched
              </p>
            </>
          )}
        </div>
      ) : (
        <div className="rounded-2xl bg-[#14141F] border border-[#26263A] p-5 space-y-4">
          <textarea
            rows={8}
            value={pastedCsv}
            onChange={(e) => setPastedCsv(e.target.value)}
            placeholder={'title,author,type,status,cover_url,description,genres,world_rating,world_rating_source\n"One Piece","Eiichiro Oda",manga,Ongoing,,"Straw Hat Luffy\'s pirate adventure","Action, Adventure, Fantasy",8.7,MAL'}
            aria-label="Paste CSV text"
            className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] p-3.5 text-xs font-mono text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#7C3AED] focus:outline-none resize-y"
          />
          <div className="flex items-center justify-end gap-3">
            <button
              type="button"
              disabled={!pastedCsv.trim()}
              onClick={() => parseCsvText(pastedCsv, 'pasted-csv')}
              className="px-4 py-2 text-xs font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-50 rounded-xl transition-colors cursor-pointer"
            >
              Parse CSV
            </button>
          </div>
        </div>
      )}

      {/* Preview Table */}
      {rows.length > 0 && (
        <div className="mt-8 rounded-2xl bg-[#14141F] border border-[#26263A] overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-[#26263A]">
            <div>
              <h2 className="text-sm font-semibold text-[#F5F5F7]">
                Preview ({Math.min(5, rows.length)} of {rows.length} rows)
              </h2>
              <p className="text-xs text-[#9CA3AF] mt-0.5">
                Unknown type or status values are stored as empty. Missing titles will be skipped.
              </p>
            </div>
            <button
              type="button"
              onClick={resetState}
              disabled={importing}
              className="inline-flex items-center gap-1.5 text-xs text-[#9CA3AF] hover:text-[#F5F5F7] transition-colors cursor-pointer disabled:opacity-50"
            >
              <X className="w-3.5 h-3.5" />
              Clear file
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#26263A] text-xs font-medium text-[#9CA3AF]">
                  <th className="px-5 py-3 tabular-nums">Row</th>
                  <th className="px-5 py-3">Title</th>
                  <th className="px-5 py-3">Author</th>
                  <th className="px-5 py-3">Type</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3">Genres</th>
                  <th className="px-5 py-3">World Rating</th>
                  <th className="px-5 py-3">Validation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#26263A]/60">
                {previewRows.map((row) => (
                  <tr
                    key={row.rowNumber}
                    className={row.skipReason ? 'bg-rose-500/5' : ''}
                  >
                    <td className="px-5 py-3 text-xs font-mono text-[#9CA3AF] tabular-nums">
                      {row.rowNumber}
                    </td>
                    <td className="px-5 py-3 font-medium text-[#F5F5F7] max-w-[220px] truncate">
                      {row.title || <span className="text-rose-300 italic">Missing title</span>}
                    </td>
                    <td className="px-5 py-3 text-[#9CA3AF] max-w-[160px] truncate">
                      {row.author || '—'}
                    </td>
                    <td className="px-5 py-3">
                      {row.type ? (
                        <TypeBadge type={row.type} />
                      ) : (
                        <span className="text-xs text-[#6B7280]">null</span>
                      )}
                    </td>
                    <td className="px-5 py-3">
                      {row.status ? (
                        <StatusBadge status={row.status} />
                      ) : (
                        <span className="text-xs text-[#6B7280]">null</span>
                      )}
                    </td>
                    <td className="px-5 py-3 text-xs text-[#C4B5FD] max-w-[180px] truncate">
                      {row.genres.length > 0 ? (
                        row.genres.join(', ')
                      ) : (
                        <span className="text-[#6B7280]">[]</span>
                      )}
                    </td>
                    <td className="px-5 py-3 text-xs font-mono tabular-nums text-[#F5F5F7] whitespace-nowrap">
                      {row.world_rating !== null ? (
                        <span>
                          {row.world_rating.toFixed(1)}
                          {row.world_rating_source ? (
                            <span className="ml-1 font-sans text-[#9CA3AF]">
                              ({row.world_rating_source})
                            </span>
                          ) : null}
                        </span>
                      ) : (
                        <span className="text-[#6B7280]">null</span>
                      )}
                    </td>
                    <td className="px-5 py-3 text-xs">
                      {row.skipReason ? (
                        <span className="inline-flex items-center gap-1.5 text-rose-300">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          {row.skipReason}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-[#4ADE80]">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          Ready
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="px-5 py-4 border-t border-[#26263A] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="text-xs text-[#9CA3AF] tabular-nums">
              Inserted in chunks of 50 ·{' '}
              <span className="text-[#F5F5F7] font-medium">{validRows.length}</span> ready to import
              {preSkippedRows.length > 0 && (
                <span>
                  {' '}
                  · <span className="text-rose-300">{preSkippedRows.length}</span> skipped
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={handleImport}
              disabled={importing || validRows.length === 0}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-50 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
            >
              {importing
                ? `Importing ${progressDone}/${progressTotal}...`
                : `Import ${validRows.length} ${validRows.length === 1 ? 'title' : 'titles'}`}
            </button>
          </div>
        </div>
      )}

      {/* Live import progress */}
      {importing && (
        <div className="mt-6 rounded-2xl bg-[#14141F] border border-[#26263A] p-5 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-[#F5F5F7] font-medium">Importing batch...</span>
            <span className="text-[#9CA3AF] font-mono tabular-nums">
              {progressDone} / {progressTotal}
            </span>
          </div>
          <ProgressBar current={progressDone} total={progressTotal} heightClass="h-2" />
        </div>
      )}

      {/* Result summary */}
      {summary && (
        <div className="mt-6 rounded-2xl bg-[#14141F] border border-[#26263A] p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-[#22C55E] shrink-0 mt-0.5" />
              <div>
                <h2 className="text-base font-semibold text-[#F5F5F7] tabular-nums">
                  {summary.imported} imported, {summary.skipped.length} skipped
                </h2>
                <p className="text-xs text-[#9CA3AF] mt-0.5">
                  Your new titles are now live in Browse and ready to add to your library.
                </p>
              </div>
            </div>
            <Link
              to="/browse"
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] rounded-xl transition-colors whitespace-nowrap shrink-0"
            >
              View Browse
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>

          {summary.skipped.length > 0 && (
            <div className="border-t border-[#26263A] pt-4">
              <button
                type="button"
                onClick={() => setShowSkipped((prev) => !prev)}
                className="inline-flex items-center gap-2 text-xs font-medium text-[#9CA3AF] hover:text-[#F5F5F7] transition-colors cursor-pointer"
              >
                {showSkipped ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
                {showSkipped ? 'Hide' : 'Show'} skipped rows ({summary.skipped.length})
              </button>

              {showSkipped && (
                <ul className="mt-3 divide-y divide-[#26263A]/60 rounded-xl border border-[#26263A] bg-[#0A0A0F]/60">
                  {summary.skipped.map((item, idx) => (
                    <li
                      key={`${item.rowNumber}_${idx}`}
                      className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
                    >
                      <span className="text-[#F5F5F7]">
                        <span className="font-mono text-[#6B7280] mr-2 tabular-nums">
                          Row {item.rowNumber}
                        </span>
                        {item.label}
                      </span>
                      <span className="text-rose-300">{item.reason}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
        </>
      )}
    </MotionPage>
  );
}
