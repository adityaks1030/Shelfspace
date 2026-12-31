import { useRef, useState } from 'react';
import Papa from 'papaparse';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileSpreadsheet,
  Loader2,
  Upload,
} from 'lucide-react';
import { Modal } from './Modal';
import { useToast } from '../context/ToastContext';
import { listAllRemainingTitles } from '../lib/data';
import {
  bulkBackfillRelatedTitlesFromCsv,
  type RelatedTitlesCsvImportResult,
  type RelatedTitlesCsvRowInput,
} from '../lib/relatedTitlesBackfill';
import { extractFriendlyError } from '../lib/firebase';
import {
  RELATED_TITLE_RELATIONS,
  type RelatedTitleEntry,
} from '../types/readspace';

interface RelatedTitlesCsvModalProps {
  open: boolean;
  onClose: () => void;
  onUpdated?: (
    updates: Record<string, { related_titles: RelatedTitleEntry[]; related_title_ids: string[] }>,
  ) => void;
}

const EXPECTED_HEADERS = ['source_title', 'related_title', 'relation'] as const;
const REQUIRED_HEADERS = ['source_title', 'related_title'] as const;

const TEMPLATE_CSV =
  'source_title,related_title,relation\n' +
  'Berserk,Berserk (Anime),adaptation\n' +
  'Solo Leveling,Solo Leveling: Ragnarok,sequel\n';

function readCell(row: Record<string, unknown>, key: string): string {
  const target = key.toLowerCase();
  for (const [k, v] of Object.entries(row)) {
    if (k.trim().replace(/^\uFEFF/, '').toLowerCase() === target) {
      return v === null || v === undefined ? '' : String(v).trim();
    }
  }
  return '';
}

function parseRelatedTitlesCsv(csvText: string): {
  rows: RelatedTitlesCsvRowInput[];
  missingHeaders: string[];
} {
  const parsed = Papa.parse<Record<string, unknown>>(csvText, {
    header: true,
    skipEmptyLines: true,
  });

  const normalizedHeaders = (parsed.meta.fields ?? []).map((h) =>
    h.trim().replace(/^\uFEFF/, '').toLowerCase(),
  );
  const missingHeaders = REQUIRED_HEADERS.filter(
    (req) => !normalizedHeaders.includes(req.toLowerCase()),
  );

  const rows: RelatedTitlesCsvRowInput[] = [];
  parsed.data.forEach((rawRow, idx) => {
    const sourceTitle = readCell(rawRow, 'source_title');
    const relatedTitle = readCell(rawRow, 'related_title');
    const relation = readCell(rawRow, 'relation') || 'other';
    if (!sourceTitle && !relatedTitle) return;
    rows.push({
      rowNumber: idx + 2,
      sourceTitle,
      relatedTitle,
      relation,
    });
  });

  return { rows, missingHeaders };
}

export function RelatedTitlesCsvModal({
  open,
  onClose,
  onUpdated,
}: RelatedTitlesCsvModalProps) {
  const { showToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [fileName, setFileName] = useState<string | null>(null);
  const [pastedCsv, setPastedCsv] = useState('');
  const [parsedRows, setParsedRows] = useState<RelatedTitlesCsvRowInput[]>([]);
  const [missingHeaders, setMissingHeaders] = useState<string[]>([]);
  const [addReciprocal, setAddReciprocal] = useState(true);
  const [importing, setImporting] = useState(false);
  const [progressText, setProgressText] = useState<string | null>(null);
  const [result, setResult] = useState<RelatedTitlesCsvImportResult | null>(null);
  const [copiedKey, setCopiedKey] = useState<'skipped' | 'failed' | null>(null);

  const resetState = () => {
    setFileName(null);
    setPastedCsv('');
    setParsedRows([]);
    setMissingHeaders([]);
    setProgressText(null);
    setResult(null);
    setCopiedKey(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleClose = () => {
    if (importing) return;
    resetState();
    onClose();
  };

  const handleDownloadTemplate = () => {
    const blob = new Blob([TEMPLATE_CSV], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'related_titles_template.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const applyParsedCsv = (text: string, label: string) => {
    const { rows, missingHeaders: missing } = parseRelatedTitlesCsv(text);
    setFileName(label);
    setParsedRows(rows);
    setMissingHeaders(missing);
    setResult(null);
    if (missing.length > 0) {
      showToast(`Missing required columns: ${missing.join(', ')}`, 'error');
    } else if (rows.length === 0) {
      showToast('No data rows found in CSV.', 'info');
    }
  };

  const handleFileChange = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      setPastedCsv(text);
      applyParsedCsv(text, file.name);
    } catch {
      showToast('Could not read the selected CSV file.', 'error');
    }
  };

  const handleImport = async () => {
    let rowsToImport = parsedRows;
    let missing = missingHeaders;

    if (rowsToImport.length === 0 && pastedCsv.trim()) {
      const parsed = parseRelatedTitlesCsv(pastedCsv);
      rowsToImport = parsed.rows;
      missing = parsed.missingHeaders;
      setParsedRows(parsed.rows);
      setMissingHeaders(parsed.missingHeaders);
      setFileName(fileName ?? 'pasted.csv');
    }

    if (missing.length > 0) {
      showToast(`Missing required columns: ${missing.join(', ')}`, 'error');
      return;
    }
    if (rowsToImport.length === 0) {
      showToast('Paste CSV rows or choose a CSV file first.', 'info');
      return;
    }

    setImporting(true);
    setResult(null);
    setProgressText('Loading catalog titles...');

    try {
      const { items: catalog } = await listAllRemainingTitles(null, 500);
      setProgressText(`Matching ${rowsToImport.length} related link row(s)...`);

      const summary = await bulkBackfillRelatedTitlesFromCsv({
        rows: rowsToImport,
        catalog,
        addReciprocal,
        onProgress: (done, total) => {
          setProgressText(`Saved ${done} / ${total} title(s)...`);
        },
      });

      setResult(summary);
      if (Object.keys(summary.updatedByTitle).length > 0) {
        onUpdated?.(summary.updatedByTitle);
      }
      const changed = summary.addedCount + summary.updatedCount + summary.reciprocalCount;
      showToast(
        `Added ${summary.addedCount}, Updated ${summary.updatedCount}${addReciprocal ? `, Reciprocal ${summary.reciprocalCount}` : ''}, Skipped ${summary.skippedCount}`,
        changed > 0 ? 'success' : 'info',
      );
    } catch (err) {
      showToast(extractFriendlyError(err, 'Related Titles CSV import failed.'), 'error');
    } finally {
      setImporting(false);
      setProgressText(null);
    }
  };

  const handleCopyIssues = async (
    kind: 'skipped' | 'failed',
    rows: Array<{ rowNumber: number; label: string; reason: string }>,
  ) => {
    if (rows.length === 0) return;
    const text = rows
      .map((s) => `${s.rowNumber > 0 ? `Row ${s.rowNumber}: ` : ''}${s.label} — ${s.reason}`)
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(kind);
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <Modal open={open} onClose={handleClose} title="Related Titles CSV">
      <div className="space-y-4">
        <div className="space-y-2">
          <p className="text-xs text-[#9CA3AF] leading-relaxed">
            Upload or paste a CSV linking catalog titles with typed relations:{' '}
            <span className="text-[#C4B5FD] font-mono">
              {RELATED_TITLE_RELATIONS.join(', ')}
            </span>
            . Both titles are matched case-insensitively and unmatched rows are skipped.
          </p>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#0A0A0F]/80 border border-[#26263A] px-3 py-2">
            <p className="text-[11px] font-mono text-[#D1D5DB] break-all">
              {EXPECTED_HEADERS.join(',')}
            </p>
            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#A78BFA] hover:text-[#C4B5FD] shrink-0 cursor-pointer"
            >
              <Download className="w-3 h-3" />
              Template
            </button>
          </div>
        </div>

        {/* File Picker */}
        <div className="flex flex-wrap items-center gap-3">
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => void handleFileChange(e.target.files?.[0])}
            className="hidden"
          />
          <button
            type="button"
            disabled={importing}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#F5F5F7] bg-[#1C1A30] hover:bg-[#272342] border border-[#7C3AED]/35 rounded-xl transition-colors cursor-pointer disabled:opacity-50"
          >
            <Upload className="w-3.5 h-3.5 text-[#A78BFA]" />
            Choose CSV File
          </button>
          {fileName && (
            <span className="inline-flex items-center gap-1.5 text-xs text-[#C4B5FD] truncate max-w-[260px]">
              <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{fileName}</span>
            </span>
          )}
        </div>

        {/* Reciprocal Toggle */}
        <label className="flex items-center gap-2.5 text-xs text-[#D1D5DB] cursor-pointer select-none">
          <input
            type="checkbox"
            checked={addReciprocal}
            disabled={importing}
            onChange={(e) => setAddReciprocal(e.target.checked)}
            className="rounded border-[#3B3B56] bg-[#0A0A0F] accent-[#7C3AED]"
          />
          <span>
            Also write reciprocal link on the related title (reverses{' '}
            <span className="font-mono text-[#C4B5FD]">sequel ↔ prequel</span>)
          </span>
        </label>

        {/* Paste CSV */}
        <div className="space-y-2">
          <textarea
            rows={5}
            value={pastedCsv}
            disabled={importing}
            onChange={(e) => {
              setPastedCsv(e.target.value);
              setParsedRows([]);
              setMissingHeaders([]);
              setResult(null);
            }}
            placeholder={
              'source_title,related_title,relation\nBerserk,Berserk (Anime),adaptation'
            }
            className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-xs font-mono text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none resize-y"
          />
          <div className="flex justify-end">
            <button
              type="button"
              disabled={importing || !pastedCsv.trim()}
              onClick={() => applyParsedCsv(pastedCsv, 'pasted.csv')}
              className="px-3 py-1.5 text-xs font-medium text-[#E5E2F8] bg-[#14141F] hover:bg-[#1C1A30] border border-[#26263A] rounded-lg transition-colors cursor-pointer disabled:opacity-50"
            >
              Parse CSV
            </button>
          </div>
        </div>

        {missingHeaders.length > 0 && (
          <div className="rounded-xl bg-rose-500/10 border border-rose-400/35 px-3.5 py-2.5 text-xs text-rose-200 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>Missing required header(s): {missingHeaders.join(', ')}</span>
          </div>
        )}

        {parsedRows.length > 0 && missingHeaders.length === 0 && !result && (
          <div className="rounded-xl bg-[#7C3AED]/12 border border-[#7C3AED]/35 px-3.5 py-2.5 text-xs text-[#DDD6FE] tabular-nums">
            Ready to link <span className="font-semibold text-white">{parsedRows.length}</span>{' '}
            related title row{parsedRows.length === 1 ? '' : 's'}.
          </div>
        )}

        {progressText && (
          <div className="flex items-center gap-2 text-xs text-[#C4B5FD] tabular-nums">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>{progressText}</span>
          </div>
        )}

        {result && (
          <div className="rounded-xl bg-[#0A0A0F]/85 border border-[#26263A] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold text-[#F5F5F7] tabular-nums">
                Added {result.addedCount}, Updated {result.updatedCount}
                {result.reciprocalCount > 0 ? `, Reciprocal ${result.reciprocalCount}` : ''},
                Skipped {result.skippedCount}
                {result.failedCount > 0 ? `, Failed ${result.failedCount}` : ''}
              </p>
              <div className="flex flex-wrap items-center gap-3 text-xs font-medium tabular-nums">
                <span className="inline-flex items-center gap-1 text-emerald-300">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {result.addedCount} added
                </span>
                <span className="inline-flex items-center gap-1 text-[#C4B5FD]">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {result.updatedCount} updated
                </span>
                {result.reciprocalCount > 0 && (
                  <span className="inline-flex items-center gap-1 text-sky-300">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {result.reciprocalCount} reciprocal
                  </span>
                )}
                <span className="inline-flex items-center gap-1 text-amber-300">
                  <AlertCircle className="w-3.5 h-3.5" />
                  {result.skippedCount} skipped
                </span>
                {result.failedCount > 0 && (
                  <span className="inline-flex items-center gap-1 text-rose-300">
                    <AlertCircle className="w-3.5 h-3.5" />
                    {result.failedCount} failed
                  </span>
                )}
              </div>
            </div>

            {result.skipped.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-medium text-[#9CA3AF]">Skipped rows:</p>
                  <button
                    type="button"
                    onClick={() => void handleCopyIssues('skipped', result.skipped)}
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
                        Copy list
                      </>
                    )}
                  </button>
                </div>
                <div className="max-h-36 overflow-y-auto rounded-lg border border-[#26263A] divide-y divide-[#26263A]/60 bg-[#14141F]/60">
                  {result.skipped.map((s, idx) => (
                    <div
                      key={`${s.rowNumber}-${s.label}-${idx}`}
                      className="px-3 py-1.5 text-[11px]"
                    >
                      <span className="text-[#F5F5F7] font-medium">
                        Row {s.rowNumber}: {s.label}
                      </span>{' '}
                      <span className="text-amber-200/85">— {s.reason}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {result.failed.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-medium text-rose-200">Failed titles:</p>
                  <button
                    type="button"
                    onClick={() => void handleCopyIssues('failed', result.failed)}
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
                        Copy list
                      </>
                    )}
                  </button>
                </div>
                <div className="max-h-36 overflow-y-auto rounded-lg border border-[#26263A] divide-y divide-[#26263A]/60 bg-[#14141F]/60">
                  {result.failed.map((s, idx) => (
                    <div key={`${s.label}-${idx}`} className="px-3 py-1.5 text-[11px]">
                      <span className="text-[#F5F5F7] font-medium">{s.label}</span>{' '}
                      <span className="text-rose-200/90">— {s.reason}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={importing}
            onClick={handleClose}
            className="px-4 py-2 text-sm text-[#9CA3AF] hover:text-[#F5F5F7] cursor-pointer disabled:opacity-50"
          >
            {result ? 'Close' : 'Cancel'}
          </button>
          <button
            type="button"
            disabled={
              importing ||
              (!pastedCsv.trim() && parsedRows.length === 0) ||
              missingHeaders.length > 0
            }
            onClick={() => void handleImport()}
            className="inline-flex items-center gap-2 px-5 py-2 text-sm font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-50 rounded-xl transition-colors cursor-pointer"
          >
            {importing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Importing...
              </>
            ) : (
              'Import Related Titles CSV'
            )}
          </button>
        </div>
      </div>
    </Modal>
  );
}
