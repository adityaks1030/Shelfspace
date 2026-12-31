import { doc, getDoc, updateDoc } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { sleepMs } from './coverBackfill';
import { LIMITS, type TitleRecord } from '../types/readspace';

export const MIN_DESCRIPTION_LENGTH = 200;
const DESCRIPTION_SEARCH_ENDPOINT = '/api/description-search';
const REQUEST_TIMEOUT_MS = 28_000;
const RETRY_BACKOFFS_MS = [2000, 5000] as const;

export function getDescriptionLength(description: string | null | undefined): number {
  return typeof description === 'string' ? description.trim().length : 0;
}

export function needsDescriptionBackfill(description: string | null | undefined): boolean {
  return getDescriptionLength(description) < MIN_DESCRIPTION_LENGTH;
}

export function cleanSynopsisText(raw: string): string {
  const withoutTags = raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li)>/gi, '\n\n')
    .replace(/<[^>]*>/g, '');
  const decoded = withoutTags
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;|&rsquo;|&lsquo;/gi, "'")
    .replace(/&ldquo;|&rdquo;/gi, '"')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&hellip;/gi, '...');
  return decoded
    .replace(/<[^>]*>/g, '')
    .replace(/\[\s*written by mal rewrite\s*\]/gi, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, LIMITS.DESCRIPTION_MAX)
    .trim();
}

export type DescriptionSource = 'mangadex' | 'kitsu' | 'anilist';

export type DescriptionFetchOutcome =
  | { status: 'found'; description: string; matchedTitle: string; source: DescriptionSource }
  | { status: 'not_found'; reason: string }
  | { status: 'error'; reason: string; aborted?: boolean };

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  parentSignal?: AbortSignal,
): Promise<{
  res: Response | null;
  timedOut: boolean;
  aborted: boolean;
  errorMessage: string | null;
}> {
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

export async function fetchDescriptionForTitle(
  title: TitleRecord,
  signal?: AbortSignal,
  onRetry?: (attempt: number, maxRetries: number, delayMs: number, reason: string) => void,
): Promise<DescriptionFetchOutcome> {
  const search = title.title.trim();
  if (!search) {
    return { status: 'not_found', reason: 'Empty title name' };
  }

  const currentUser = auth.currentUser;
  if (!currentUser) {
    return { status: 'error', reason: 'Sign in as the owner account to search descriptions.' };
  }

  let idToken: string;
  try {
    idToken = await currentUser.getIdToken();
  } catch {
    return { status: 'error', reason: 'Could not verify owner session token.' };
  }

  const titleType = title.type ?? 'manga';
  const maxRetries = RETRY_BACKOFFS_MS.length;
  let lastError = 'Unknown error querying /api/description-search';

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (signal?.aborted) {
      return { status: 'error', reason: 'Stopped by user', aborted: true };
    }

    const { res, timedOut, aborted, errorMessage } = await fetchWithTimeout(
      DESCRIPTION_SEARCH_ENDPOINT,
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
      description?: string | null;
      matchedTitle?: string | null;
      source?: DescriptionSource | null;
      reason?: string | null;
      error?: string;
      retryAfter?: number | null;
    } | null = null;
    try {
      json = (await res.json()) as {
        ok?: boolean;
        found?: boolean;
        description?: string | null;
        matchedTitle?: string | null;
        source?: DescriptionSource | null;
        reason?: string | null;
        error?: string;
        retryAfter?: number | null;
      };
    } catch {
      json = null;
    }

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
            ? 'Timeout contacting MangaDex/Kitsu/AniList'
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
      return {
        status: 'error',
        reason: json?.error || 'Invalid response from /api/description-search',
      };
    }

    if (!json.found || !json.description) {
      return { status: 'not_found', reason: json.reason || 'No suitable synopsis found' };
    }

    const cleaned = cleanSynopsisText(json.description);
    if (cleaned.length < MIN_DESCRIPTION_LENGTH) {
      return {
        status: 'not_found',
        reason: `Synopsis too short after cleanup (${cleaned.length} chars < ${MIN_DESCRIPTION_LENGTH})`,
      };
    }

    return {
      status: 'found',
      description: cleaned,
      matchedTitle: json.matchedTitle || search,
      source:
        json.source === 'anilist'
          ? 'anilist'
          : json.source === 'kitsu'
            ? 'kitsu'
            : 'mangadex',
    };
  }

  return { status: 'error', reason: lastError };
}

export async function saveTitleDescriptionIfShort(
  titleId: string,
  newDescription: string,
): Promise<{ saved: boolean; description?: string; reason?: string }> {
  const path = `titles/${titleId}`;
  const cleaned = cleanSynopsisText(newDescription);
  if (cleaned.length < MIN_DESCRIPTION_LENGTH) {
    return {
      saved: false,
      reason: `Cleaned synopsis shorter than ${MIN_DESCRIPTION_LENGTH} chars (${cleaned.length})`,
    };
  }

  try {
    // Re-read live Firestore document so descriptions >= 200 chars are never overwritten
    const liveSnap = await getDoc(doc(db, 'titles', titleId));
    if (!liveSnap.exists()) {
      return { saved: false, reason: 'Title document no longer exists' };
    }
    const liveDesc = liveSnap.data().description as string | null | undefined;
    if (!needsDescriptionBackfill(liveDesc)) {
      return {
        saved: false,
        reason: `Already has description (${getDescriptionLength(liveDesc)} chars >= ${MIN_DESCRIPTION_LENGTH})`,
      };
    }

    await updateDoc(doc(db, 'titles', titleId), { description: cleaned });
    return { saved: true, description: cleaned };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
