import { collection, doc, getDocs, updateDoc, writeBatch } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { sanitizeHttpUrl, type TitleRecord } from '../types/readspace';

const COVER_SEARCH_ENDPOINT = '/api/cover-search';
const REQUEST_TIMEOUT_MS = 18_000;
const RETRY_BACKOFFS_MS = [2000, 5000] as const;

export const MAL_COVER_PREFIX = 'https://cdn.myanimelist.net/';
export const MANGADEX_COVER_PREFIX = 'https://uploads.mangadex.org/covers/';
export const OPENLIBRARY_COVER_PREFIX = 'https://covers.openlibrary.org/';
export const VALID_COVER_PREFIXES = [
  MAL_COVER_PREFIX,
  MANGADEX_COVER_PREFIX,
  OPENLIBRARY_COVER_PREFIX,
] as const;

export function hasNonEmptyCover(url: string | null | undefined): boolean {
  return typeof url === 'string' && url.trim().length > 0;
}

export function isValidCoverUrl(url: string | null | undefined): boolean {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  return VALID_COVER_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
}

export function hasInvalidNonEmptyCover(url: string | null | undefined): boolean {
  return hasNonEmptyCover(url) && !isValidCoverUrl(url);
}

export function isValidMangaDexCoverUrl(url: string | null | undefined): boolean {
  return typeof url === 'string' && url.trim().startsWith(MANGADEX_COVER_PREFIX);
}

export function isValidOpenLibraryCoverUrl(url: string | null | undefined): boolean {
  return typeof url === 'string' && url.trim().startsWith(OPENLIBRARY_COVER_PREFIX);
}

export function isValidGoogleBooksCoverUrl(url: string | null | undefined): boolean {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'books.google.com' ||
      host.endsWith('.books.google.com') ||
      host === 'books.googleusercontent.com' ||
      host.endsWith('.books.googleusercontent.com') ||
      host.includes('books.google.')
    );
  } catch {
    return false;
  }
}

export function isValidMalCoverUrl(url: string | null | undefined): boolean {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname.toLowerCase() === 'cdn.myanimelist.net'
    );
  } catch {
    return false;
  }
}

export function isValidNovelCoverUrl(url: string | null | undefined): boolean {
  return isValidOpenLibraryCoverUrl(url) || isValidGoogleBooksCoverUrl(url);
}

export type CoverSource = 'jikan' | 'myanimelist' | 'mangadex' | 'openlibrary' | 'googlebooks';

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

  const currentUser = auth.currentUser;
  if (!currentUser) {
    return { status: 'error', reason: 'Sign in as the owner account to search covers.' };
  }

  let idToken: string;
  try {
    idToken = await currentUser.getIdToken();
  } catch {
    return { status: 'error', reason: 'Could not verify owner session token.' };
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
          Authorization: `Bearer ${idToken}`,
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

    const isNovel = titleType === 'novel';
    if (isNovel ? !isValidNovelCoverUrl(cleanUrl) : !isValidMalCoverUrl(cleanUrl)) {
      return {
        status: 'not_found',
        reason: isNovel
          ? 'Rejected invalid novel cover URL'
          : 'Rejected non-MyAnimeList cover URL',
      };
    }

    return {
      status: 'found',
      url: cleanUrl,
      matchedTitle: json.matchedTitle || search,
      source: json.source || (isNovel ? 'openlibrary' : 'jikan'),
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

export interface ClearInvalidCoversResult {
  keptCount: number;
  clearedCount: number;
  clearedIds: string[];
  failed: Array<{ id: string; title: string; reason: string }>;
}

export async function clearInvalidCovers(params: {
  catalog: TitleRecord[];
  signal?: AbortSignal;
  onProgress?: (done: number, total: number, currentTitle: string) => void;
}): Promise<ClearInvalidCoversResult> {
  const { catalog, signal, onProgress } = params;
  const targets = catalog.filter((item) => hasInvalidNonEmptyCover(item.cover_url));
  const keptCount = catalog.filter((item) => isValidCoverUrl(item.cover_url)).length;
  const clearedIds: string[] = [];
  const failed: Array<{ id: string; title: string; reason: string }> = [];

  for (let i = 0; i < targets.length; i++) {
    if (signal?.aborted) break;
    const item = targets[i];
    // Never wipe a valid cover
    if (isValidCoverUrl(item.cover_url)) continue;

    onProgress?.(i, targets.length, item.title);
    try {
      await updateTitleCoverUrl(item.id, null);
      clearedIds.push(item.id);
    } catch (err) {
      failed.push({
        id: item.id,
        title: item.title,
        reason: err instanceof Error ? err.message : 'Failed to clear invalid cover_url',
      });
    }
    onProgress?.(i + 1, targets.length, item.title);
  }

  return {
    keptCount,
    clearedCount: clearedIds.length,
    clearedIds,
    failed,
  };
}

export interface ClearAllCoversPreview {
  totalDocs: number;
  toUpdateCount: number;
  alreadyNullCount: number;
  targetIds: string[];
}

export async function previewClearAllCovers(): Promise<ClearAllCoversPreview> {
  const path = 'titles';
  try {
    const snap = await getDocs(collection(db, path));
    const targetIds: string[] = [];
    let alreadyNullCount = 0;
    for (const d of snap.docs) {
      const data = d.data() as Record<string, unknown>;
      if (data.cover_url === null) {
        alreadyNullCount += 1;
      } else {
        targetIds.push(d.id);
      }
    }
    return {
      totalDocs: snap.size,
      toUpdateCount: targetIds.length,
      alreadyNullCount,
      targetIds,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export interface ClearAllCoversResult {
  totalDocs: number;
  updatedCount: number;
  alreadyNullCount: number;
  clearedIds: string[];
  failed: Array<{ id: string; reason: string }>;
}

const FIRESTORE_BATCH_LIMIT = 400;

export async function clearAllCovers(params: {
  targetIds?: string[];
  onProgress?: (done: number, total: number) => void;
}): Promise<ClearAllCoversResult> {
  const preview = params.targetIds
    ? null
    : await previewClearAllCovers();

  const ids = params.targetIds ?? preview!.targetIds;
  const totalDocs = preview?.totalDocs ?? ids.length;
  const alreadyNullCount = preview?.alreadyNullCount ?? 0;

  const clearedIds: string[] = [];
  const failed: Array<{ id: string; reason: string }> = [];

  for (let i = 0; i < ids.length; i += FIRESTORE_BATCH_LIMIT) {
    const chunk = ids.slice(i, i + FIRESTORE_BATCH_LIMIT);
    const batch = writeBatch(db);
    for (const id of chunk) {
      batch.update(doc(db, 'titles', id), { cover_url: null });
    }

    try {
      await batch.commit();
      clearedIds.push(...chunk);
      params.onProgress?.(Math.min(ids.length, i + chunk.length), ids.length);
    } catch {
      // Fallback per doc so partial failures are isolated and counted accurately
      for (let j = 0; j < chunk.length; j++) {
        const id = chunk[j];
        try {
          await updateDoc(doc(db, 'titles', id), { cover_url: null });
          clearedIds.push(id);
        } catch (err) {
          failed.push({
            id,
            reason: err instanceof Error ? err.message : 'Failed to set cover_url to null',
          });
        }
        params.onProgress?.(i + j + 1, ids.length);
      }
    }
  }

  return {
    totalDocs,
    updatedCount: clearedIds.length,
    alreadyNullCount,
    clearedIds,
    failed,
  };
}
