import { useRef, useState } from 'react';
import Papa from 'papaparse';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Upload,
} from 'lucide-react';
import { Modal } from './Modal';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { listAllRemainingTitles } from '../lib/data';
import {
  bulkImportApprovedAdaptations,
  listAllAdaptationsForAdmin,
  type AdaptationBulkImportResult,
  type AdaptationCsvRowInput,
} from '../lib/phase4a';
import { extractFriendlyError } from '../lib/firebase';
import type { AdaptationRecord } from '../types/readspace';

interface AdaptationBulkImportModalProps {
  open: boolean;
  onClose: () => void;
  existingAdaptations?: AdaptationRecord[];
  onImported?: () => Promise<void> | void;
}

const EXPECTED_HEADERS = [
  'sourceTitleName',
  'adaptedTitleName',
  'adaptationType',
  'status',
  'releaseDate',
  'studioOrProducer',
  'notes',
] as const;

const TEMPLATE_CSV =
  'sourceTitleName,adaptedTitleName,adaptationType,status,releaseDate,studioOrProducer,notes\n' +
  'Solo Leveling,Solo Leveling Season 2,anime,released,Jan 2025,A-1 Pictures,Second cour adaptation\n';

function readCell(row: Record<string, unknown>, key: string): string {
  const target = key.toLowerCase();
  for (const [k, v] of Object.entries(row)) {
    if (k.trim().replace(/^\uFEFF/, '').toLowerCase() === target) {
      return v === null || v === undefined ? '' : String(v).trim();
    }
  }
  return '';
}

function parseAdaptationCsv(csvText: string): {
  rows: AdaptationCsvRowInput[];
  missingHeaders: string[];
} {
  const parsed = Papa.parse<Record<string, unknown>>(csvText, {
    header: true,
    skipEmptyLines: true,
  });

  const normalizedHeaders = (parsed.meta.fields ?? []).map((h) =>
    h.trim().replace(/^\uFEFF/, '').toLowerCase(),
  );
  const required = ['sourcetitlename', 'adaptedtitlename', 'adaptationtype', 'status'];
  const missingHeaders = required
    .filter((req) => !normalizedHeaders.includes(req))
    .map(
      (req) =>
        EXPECTED_HEADERS.find((h) => h.toLowerCase() === req) ?? req,
    );

  const rows: AdaptationCsvRowInput[] = [];
  parsed.data.forEach((rawRow, idx) => {
    const sourceTitleName = readCell(rawRow, 'sourceTitleName');
    const adaptedTitleName = readCell(rawRow, 'adaptedTitleName');
    const adaptationType = readCell(rawRow, 'adaptationType');
    const status = readCell(rawRow, 'status');
    const releaseDate = readCell(rawRow, 'releaseDate');
    const studioOrProducer = readCell(rawRow, 'studioOrProducer');
    const notes = readCell(rawRow, 'notes');

    // Skip completely blank lines
    if (
      !sourceTitleName &&
      !adaptedTitleName &&
      !adaptationType &&
      !status &&
      !releaseDate &&
      !studioOrProducer &&
      !notes
    ) {
      return;
    }

    rows.push({
      rowNumber: idx + 2, // 1-based + header row
      sourceTitleName,
      adaptedTitleName,
      adaptationType,
      status,
      releaseDate: releaseDate || null,
      studioOrProducer: studioOrProducer || null,
      notes: notes || null,
    });
  });

  return { rows, missingHeaders };
}

export function AdaptationBulkImportModal({
  open,
  onClose,
  existingAdaptations,
  onImported,
}: AdaptationBulkImportModalProps) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [fileName, setFileName] = useState<string | null>(null);
  const [pastedCsv, setPastedCsv] = useState('');
  const [parsedRows, setParsedRows] = useState<AdaptationCsvRowInput[]>([]);
  const [missingHeaders, setMissingHeaders] = useState<string[]>([]);
  const [importing, setImporting] = useState(false);
  const [progressText, setProgressText] = useState<string | null>(null);
  const [result, setResult] = useState<AdaptationBulkImportResult | null>(null);

  const resetState = () => {
    setFileName(null);
    setPastedCsv('');
    setParsedRows([]);
    setMissingHeaders([]);
    setProgressText(null);
    setResult(null);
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
    link.download = 'adaptations_template.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const applyParsedCsv = (text: string, label: string) => {
    const { rows, missingHeaders: missing } = parseAdaptationCsv(text);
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
    if (!user) return;

    let rowsToImport = parsedRows;
    let missing = missingHeaders;
    if (rowsToImport.length === 0 && pastedCsv.trim()) {
      const parsed = parseAdaptationCsv(pastedCsv);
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
    setProgressText('Loading catalog titles & existing adaptations...');
    try {
      const [{ items: catalog }, existingList] = await Promise.all([
        listAllRemainingTitles(null, 250),
        listAllAdaptationsForAdmin().catch(() => existingAdaptations ?? []),
      ]);
      setProgressText(`Importing ${rowsToImport.length} row(s)...`);

      const summary = await bulkImportApprovedAdaptations({
        rows: rowsToImport,
        catalog,
        existingAdaptations: existingList,
        adminUid: user.uid,
        onProgress: (done, total) => {
          setProgressText(`Saved ${done} / ${total} adaptations...`);
        },
      });

      setResult(summary);
      if (summary.createdCount > 0 || summary.updatedCount > 0) {
        if (onImported) await onImported();
        showToast(
          `Created ${summary.createdCount}, Updated ${summary.updatedCount}, Skipped ${summary.skippedCount}`,
        );
      } else {
        showToast(
          `Created 0, Updated 0, Skipped ${summary.skippedCount}`,
          'info',
        );
      }
    } catch (err) {
      showToast(extractFriendlyError(err, 'Bulk import failed.'), 'error');
    } finally {
      setImporting(false);
      setProgressText(null);
    }
  };

  return (
    <Modal open={open} onClose={handleClose} title="Bulk Import Adaptations (CSV)">
      <div className="space-y-4">
        <div className="space-y-2">
          <p className="text-xs text-[#9CA3AF] leading-relaxed">
            Upload or paste a CSV to create pre-approved (<span className="text-[#E5E7EB]">approved=true</span>)
            adaptation records matched case-insensitively by{' '}
            <span className="text-[#C4B5FD] font-mono">sourceTitleName</span>.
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
            placeholder="Or paste CSV rows here..."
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

        {/* Parse Preview / Errors */}
        {missingHeaders.length > 0 && (
          <div className="rounded-xl bg-rose-500/10 border border-rose-400/35 px-3.5 py-2.5 text-xs text-rose-200 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>Missing required header(s): {missingHeaders.join(', ')}</span>
          </div>
        )}

        {parsedRows.length > 0 && missingHeaders.length === 0 && !result && (
          <div className="rounded-xl bg-[#7C3AED]/12 border border-[#7C3AED]/35 px-3.5 py-2.5 text-xs text-[#DDD6FE] tabular-nums">
            Ready to import <span className="font-semibold text-white">{parsedRows.length}</span>{' '}
            row{parsedRows.length === 1 ? '' : 's'}. Matches are checked case-insensitively
            against all catalog titles.
          </div>
        )}

        {progressText && (
          <div className="flex items-center gap-2 text-xs text-[#C4B5FD] tabular-nums">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>{progressText}</span>
          </div>
        )}

        {/* Import Report */}
        {result && (
          <div className="rounded-xl bg-[#0A0A0F]/85 border border-[#26263A] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold text-[#F5F5F7] tabular-nums">
                Created {result.createdCount}, Updated {result.updatedCount}, Skipped{' '}
                {result.skippedCount}
              </p>
              <div className="flex items-center gap-3 text-xs font-medium tabular-nums">
                <span className="inline-flex items-center gap-1 text-emerald-300">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {result.createdCount}
                </span>
                <span className="inline-flex items-center gap-1 text-sky-300">
                  {result.updatedCount} updated
                </span>
                <span className="inline-flex items-center gap-1 text-amber-300">
                  <AlertCircle className="w-3.5 h-3.5" />
                  {result.skippedCount}
                </span>
              </div>
            </div>

            {result.skipped.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-medium text-[#9CA3AF]">Skipped rows:</p>
                <div className="max-h-40 overflow-y-auto rounded-lg border border-[#26263A] divide-y divide-[#26263A]/60 bg-[#14141F]/60">
                  {result.skipped.map((s) => (
                    <div
                      key={`${s.rowNumber}-${s.sourceTitleName}-${s.adaptedTitleName}`}
                      className="px-3 py-2 text-[11px] space-y-0.5"
                    >
                      <p className="text-[#F5F5F7] font-medium">
                        Row {s.rowNumber}: {s.sourceTitleName || '(no source title)'}
                        {s.adaptedTitleName ? ` → ${s.adaptedTitleName}` : ''}
                      </p>
                      <p className="text-amber-200/85">{s.reason}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Footer Actions */}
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
            disabled={importing || (!pastedCsv.trim() && parsedRows.length === 0) || missingHeaders.length > 0}
            onClick={() => void handleImport()}
            className="inline-flex items-center gap-2 px-5 py-2 text-sm font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-50 rounded-xl transition-colors cursor-pointer"
          >
            {importing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Importing...
              </>
            ) : (
              'Import Adaptations'
            )}
          </button>
        </div>
      </div>
    </Modal>
  );
}
