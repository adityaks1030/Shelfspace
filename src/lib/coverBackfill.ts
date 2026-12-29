import { doc, updateDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { sanitizeHttpUrl, type TitleRecord } from '../types/readspace';

const COVER_SEARCH_ENDPOINT = '/api/cover-search';
const REQUEST_TIMEOUT_MS = 18_000;
const RETRY_BACKOFFS_MS = [2000, 5000] as const;

export function hasNonEmptyCover(url: string | null | undefined): boolean {
  return typeof url === 'string' && url.trim().length > 0;
}

export type CoverSource = 'mangadex' | 'openlibrary' | 'googlebooks';

export type CoverFetchOutcome =
  | { status: 'found'; url: string; matchedTitle: string; source: CoverSource }
  | { status: 'not_found'; reason: string }
  | { status: 'error'; reason: string; aborted?: boolean };

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  parentSignal?: AbortSignal,
): Promise<{ res: Response | null; timedOut: boolean; aborted: boolean; errorMessage: string | null }> {
  const reqController = new AbortController();
  let timedOut = false;

  const onParentAbort = () => {
    reqController.abort();
  };
  if (parentSignal) {
    if (parentSignal.aborted) {
      return { res: null, timedOut: false, aborted: true, errorMessage: 'Stopped by user' };
    }
    parentSignal.addEventListener('abort', onParentAbort, { once: true });
  }

  const timer = window.setTimeout(() => {
    timedOut = true;
    reqController.abort();
  }, timeoutMs);

  try {
    const res = await fetch(url, { ...init, signal: reqController.signal });
    return { res, timedOut: false, aborted: false, errorMessage: null };
  } catch (err) {
    if (parentSignal?.aborted) {
      return { res: null, timedOut: false, aborted: true, errorMessage: 'Stopped by user' };
    }
    if (timedOut) {
      return {
        res: null,
        timedOut: true,
        aborted: false,
        errorMessage: `Timeout after ${timeoutMs / 1000}s`,
      };
    }
    const rawMsg = err instanceof Error ? err.message : 'Network error';
    return {
      res: null,
      timedOut: false,
      aborted: false,
      errorMessage: `Network error: ${rawMsg}`,
    };
  } finally {
    window.clearTimeout(timer);
    parentSignal?.removeEventListener('abort', onParentAbort);
  }
}

export async function fetchCoverForTitle(
  title: TitleRecord,
  signal?: AbortSignal,
  onRetry?: (attempt: number, maxRetries: number, delayMs: number, reason: string) => void,
): Promise<CoverFetchOutcome> {
  const search = title.title.trim();
  if (!search) {
    return { status: 'not_found', reason: 'Empty title name' };
  }

  const titleType = title.type ?? 'manga';
  const maxRetries = RETRY_BACKOFFS_MS.length;
  let lastError = 'Unknown error querying /api/cover-search';

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (signal?.aborted) {
      return { status: 'error', reason: 'Stopped by user', aborted: true };
    }

    const { res, timedOut, aborted, errorMessage } = await fetchWithTimeout(
      COVER_SEARCH_ENDPOINT,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ search, type: titleType }),
      },
      REQUEST_TIMEOUT_MS,
      signal,
    );

    if (aborted) {
      return { status: 'error', reason: 'Stopped by user', aborted: true };
    }

    if (!res) {
      lastError =
        errorMessage || (timedOut ? `Timeout after ${REQUEST_TIMEOUT_MS / 1000}s` : 'Network error');
      if (attempt < maxRetries) {
        const delayMs = RETRY_BACKOFFS_MS[attempt];
        onRetry?.(attempt + 1, maxRetries, delayMs, lastError);
        await sleepMs(delayMs, signal);
        continue;
      }
      return { status: 'error', reason: `${lastError} (after ${maxRetries} retries)` };
    }

    let json: {
      ok?: boolean;
      found?: boolean;
      url?: string | null;
      source?: CoverSource | null;
      matchedTitle?: string | null;
      reason?: string | null;
      error?: string;
      retryAfter?: number | null;
    } | null = null;
    try {
      json = (await res.json()) as {
        ok?: boolean;
        found?: boolean;
        url?: string | null;
        source?: CoverSource | null;
        matchedTitle?: string | null;
        reason?: string | null;
        error?: string;
        retryAfter?: number | null;
      };
    } catch {
      json = null;
    }

    // Retry on HTTP 429, 504 timeout, or 5xx server error
    if (res.status === 429 || res.status >= 500) {
      const retryAfterHeader = Number(res.headers.get('Retry-After') || '');
      const retryAfterBody = typeof json?.retryAfter === 'number' ? json.retryAfter : NaN;
      const retryAfterSec =
        Number.isFinite(retryAfterHeader) && retryAfterHeader > 0
          ? retryAfterHeader
          : retryAfterBody;

      const reason =
        json?.error ||
        (res.status === 429
          ? 'HTTP 429: Rate limit exceeded'
          : res.status === 504
            ? 'Timeout contacting cover provider'
            : `HTTP ${res.status}: Server error`);
      lastError = reason;

      if (attempt < maxRetries) {
        const baseBackoff = RETRY_BACKOFFS_MS[attempt];
        const headerMs =
          Number.isFinite(retryAfterSec) && retryAfterSec > 0 ? retryAfterSec * 1000 : 0;
        const delayMs = Math.min(30_000, Math.max(baseBackoff, headerMs));
        onRetry?.(attempt + 1, maxRetries, delayMs, reason);
        await sleepMs(delayMs, signal);
        continue;
      }
      return { status: 'error', reason: `${reason} (after ${maxRetries} retries)` };
    }

    if (!res.ok) {
      return {
        status: 'error',
        reason: json?.error || `HTTP ${res.status}: ${res.statusText || 'Request failed'}`,
      };
    }

    if (!json || json.ok !== true) {
      return { status: 'error', reason: json?.error || 'Invalid response from /api/cover-search' };
    }

    if (!json.found || !json.url) {
      return { status: 'not_found', reason: json.reason || 'No match' };
    }

    const cleanUrl = sanitizeHttpUrl(json.url);
    if (!cleanUrl) {
      return { status: 'not_found', reason: 'No valid image URL returned' };
    }

    return {
      status: 'found',
      url: cleanUrl,
      matchedTitle: json.matchedTitle || search,
      source: json.source || (titleType === 'novel' ? 'openlibrary' : 'mangadex'),
    };
  }

  return { status: 'error', reason: lastError };
}

export async function updateTitleCoverUrl(
  titleId: string,
  coverUrl: string | null,
): Promise<string | null> {
  const path = `titles/${titleId}`;
  const trimmed = coverUrl?.trim() ?? '';
  let clean: string | null = null;

  if (trimmed) {
    clean = sanitizeHttpUrl(trimmed);
    if (!clean) {
      throw new Error('Cover URL must start with http:// or https://');
    }
  }

  try {
    await updateDoc(doc(db, 'titles', titleId), { cover_url: clean });
    return clean;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function sleepMs(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return;
  await new Promise<void>((resolve) => {
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export interface CoverCsvRowInput {
  rowNumber: number;
  title: string;
  coverUrl: string;
}

export interface CoverCsvSkippedRow {
  rowNumber: number;
  title: string;
  reason: string;
}

export interface CoverCsvImportResult {
  updatedCount: number;
  skippedCount: number;
  skipped: CoverCsvSkippedRow[];
  updates: Record<string, string>;
}

export async function bulkOverwriteCoverUrlsFromCsv(params: {
  rows: CoverCsvRowInput[];
  catalog: TitleRecord[];
  onProgress?: (done: number, total: number) => void;
}): Promise<CoverCsvImportResult> {
  const { rows, catalog, onProgress } = params;

  const byLowerTitle = new Map<string, TitleRecord>();
  for (const item of catalog) {
    const key = (item.title || '').trim().toLowerCase();
    if (key && !byLowerTitle.has(key)) {
      byLowerTitle.set(key, item);
    }
  }

  let updatedCount = 0;
  const skipped: CoverCsvSkippedRow[] = [];
  const updates: Record<string, string> = {};

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const trimmedTitle = row.title.trim();
    const trimmedUrl = row.coverUrl.trim();

    if (!trimmedTitle) {
      skipped.push({
        rowNumber: row.rowNumber,
        title: '(empty title)',
        reason: 'Missing title name',
      });
      onProgress?.(i + 1, rows.length);
      continue;
    }

    const match = byLowerTitle.get(trimmedTitle.toLowerCase());
    if (!match) {
      skipped.push({
        rowNumber: row.rowNumber,
        title: trimmedTitle,
        reason: 'No matching title found in catalog',
      });
      onProgress?.(i + 1, rows.length);
      continue;
    }

    const cleanUrl = sanitizeHttpUrl(trimmedUrl);
    if (!cleanUrl) {
      skipped.push({
        rowNumber: row.rowNumber,
        title: trimmedTitle,
        reason: trimmedUrl
          ? 'Invalid cover_url (must start with http:// or https://)'
          : 'Missing cover_url',
      });
      onProgress?.(i + 1, rows.length);
      continue;
    }

    try {
      await updateTitleCoverUrl(match.id, cleanUrl);
      updatedCount += 1;
      updates[match.id] = cleanUrl;
    } catch (err) {
      skipped.push({
        rowNumber: row.rowNumber,
        title: trimmedTitle,
        reason: err instanceof Error ? err.message : 'Failed to update cover_url in Firestore',
      });
    }

    onProgress?.(i + 1, rows.length);
  }

  return {
    updatedCount,
    skippedCount: skipped.length,
    skipped,
    updates,
  };
}

export const WATCHLIST_NOVEL_TITLES = [
  'Shadow Slave',
  'Sacred Ruins',
  'Shrouding the Heavens',
  'Stellar Transformations',
  'Swallowed Star',
  'Tales of Herding Gods',
  'Dao of the Bizarre Immortal',
  'Throne of Magical Arcana',
  'Douluo Dalu',
] as const;

export function isNonMangaDexNovelCover(title: TitleRecord): boolean {
  if ((title.type ?? '').toLowerCase() !== 'novel') return false;
  const url = (title.cover_url ?? '').trim().toLowerCase();
  if (!url) return false;
  return !url.includes('mangadex.org') && !url.includes('uploads.mangadex.org');
}

// Keep alias for compatibility
export const isMismatchedNovelCover = isNonMangaDexNovelCover;

export interface ClearNovelCoversResult {
  clearedCount: number;
  clearedIds: string[];
  failed: Array<{ id: string; title: string; reason: string }>;
}

export async function clearMismatchedNovelCovers(params: {
  targets: TitleRecord[];
  onProgress?: (done: number, total: number) => void;
}): Promise<ClearNovelCoversResult> {
  const { targets, onProgress } = params;
  const clearedIds: string[] = [];
  const failed: Array<{ id: string; title: string; reason: string }> = [];

  for (let i = 0; i < targets.length; i++) {
    const item = targets[i];
    try {
      await updateTitleCoverUrl(item.id, null);
      clearedIds.push(item.id);
    } catch (err) {
      failed.push({
        id: item.id,
        title: item.title,
        reason: err instanceof Error ? err.message : 'Failed to clear cover_url',
      });
    }
    onProgress?.(i + 1, targets.length);
  }

  return {
    clearedCount: clearedIds.length,
    clearedIds,
    failed,
  };
}

