import { doc, getDoc, updateDoc } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { sleepMs } from './coverBackfill';
import { cleanSynopsisText, MIN_DESCRIPTION_LENGTH, needsDescriptionBackfill } from './descriptionBackfill';
import {
  LIMITS,
  normalizeGenreList,
  sanitizeHttpUrl,
  type TitleRecord,
} from '../types/readspace';

export type AutoEnrichScope = 'all_missing' | 'recent_or_empty';

export interface MissingFields {
  cover: boolean;
  description: boolean;
  rating: boolean;
  ratingSourceOnly: boolean;
  genres: boolean;
}

export interface AutoEnrichPatch {
  cover_url?: string;
  description?: string;
  world_rating?: number;
  world_rating_source?: string;
  genres?: string[];
}

export interface AutoEnrichApiResult {
  cover_url: string | null;
  cover_source: string | null;
  description: string | null;
  description_source: string | null;
  world_rating: number | null;
  world_rating_source: string | null;
  genres: string[];
  genres_source: string | null;
  notes: string[];
}

export type AutoEnrichFetchOutcome =
  | { status: 'ok'; data: AutoEnrichApiResult }
  | { status: 'error'; reason: string; aborted?: boolean };

const AUTO_ENRICH_ENDPOINT = '/api/auto-enrich';
const REQUEST_TIMEOUT_MS = 38_000;
const RETRY_BACKOFFS_MS = [2000, 5000] as const;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function hasValidCoverUrl(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  return sanitizeHttpUrl(raw) !== null;
}

function hasValidWorldRating(raw: unknown): boolean {
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 && raw <= 10;
}

function hasValidWorldRatingSource(raw: unknown): boolean {
  return typeof raw === 'string' && raw.trim().length > 0;
}

function hasGenres(raw: unknown): boolean {
  return Array.isArray(raw) && raw.some((g) => typeof g === 'string' && g.trim().length > 0);
}

export function getMissingFields(title: Pick<
  TitleRecord,
  'cover_url' | 'description' | 'world_rating' | 'world_rating_source' | 'genres'
>): MissingFields {
  const missingCover = !hasValidCoverUrl(title.cover_url);
  const missingDescription = needsDescriptionBackfill(title.description);
  const hasScore = hasValidWorldRating(title.world_rating);
  const hasSource = hasValidWorldRatingSource(title.world_rating_source);
  const missingRating = !hasScore || !hasSource;
  const ratingSourceOnly = hasScore && !hasSource;
  const missingGenres = !hasGenres(title.genres);
  return {
    cover: missingCover,
    description: missingDescription,
    rating: missingRating,
    ratingSourceOnly,
    genres: missingGenres,
  };
}

export function hasAnyMissingField(fields: MissingFields): boolean {
  return fields.cover || fields.description || fields.rating || fields.genres;
}

export function isMissingEverything(title: TitleRecord): boolean {
  const missing = getMissingFields(title);
  return missing.cover && missing.description && !hasValidWorldRating(title.world_rating) && missing.genres;
}

export function isRecentlyAdded(title: TitleRecord, nowMs = Date.now()): boolean {
  if (!title.created_at) return false;
  const ms = title.created_at.getTime();
  return Number.isFinite(ms) && nowMs - ms <= SEVEN_DAYS_MS;
}

export function listMissingLabels(fields: MissingFields): string[] {
  const labels: string[] = [];
  if (fields.cover) labels.push('Cover');
  if (fields.description) labels.push('Description');
  if (fields.rating) labels.push(fields.ratingSourceOnly ? 'Rating Source' : 'World Rating');
  if (fields.genres) labels.push('Genres');
  return labels;
}

export function filterAutoEnrichQueue(
  catalog: TitleRecord[],
  scope: AutoEnrichScope,
): TitleRecord[] {
  const nowMs = Date.now();
  return catalog
    .filter((title) => {
      const missing = getMissingFields(title);
      if (!hasAnyMissingField(missing)) return false;
      if (scope === 'recent_or_empty') {
        return isRecentlyAdded(title, nowMs) || isMissingEverything(title);
      }
      return true;
    })
    .sort((a, b) => a.title.localeCompare(b.title));
}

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

export async function enrichSingleTitle(
  title: TitleRecord,
  needs: MissingFields,
  signal?: AbortSignal,
  onRetry?: (attempt: number, maxRetries: number, delayMs: number, reason: string) => void,
): Promise<AutoEnrichFetchOutcome> {
  const search = title.title.trim();
  if (!search) {
    return { status: 'error', reason: 'Empty title name' };
  }

  const currentUser = auth.currentUser;
  if (!currentUser) {
    return { status: 'error', reason: 'Sign in as the owner account to run auto-enrich.' };
  }

  let idToken: string;
  try {
    idToken = await currentUser.getIdToken();
  } catch {
    return { status: 'error', reason: 'Could not verify owner session token.' };
  }

  const maxRetries = RETRY_BACKOFFS_MS.length;
  let lastError = 'Unknown error querying /api/auto-enrich';

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (signal?.aborted) {
      return { status: 'error', reason: 'Stopped by user', aborted: true };
    }

    const { res, timedOut, aborted, errorMessage } = await fetchWithTimeout(
      AUTO_ENRICH_ENDPOINT,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          title: search,
          type: title.type ?? 'manga',
          needs: {
            cover: needs.cover,
            description: needs.description,
            rating: needs.rating,
            genres: needs.genres,
          },
        }),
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

    let json: (Partial<AutoEnrichApiResult> & {
      ok?: boolean;
      error?: string;
      retryAfter?: number | null;
    }) | null = null;
    try {
      json = (await res.json()) as Partial<AutoEnrichApiResult> & {
        ok?: boolean;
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
            ? 'Timeout contacting metadata providers'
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

    if (!res.ok || !json || json.ok !== true) {
      return {
        status: 'error',
        reason: json?.error || `HTTP ${res.status}: ${res.statusText || 'Request failed'}`,
      };
    }

    return {
      status: 'ok',
      data: {
        cover_url: typeof json.cover_url === 'string' ? json.cover_url : null,
        cover_source: typeof json.cover_source === 'string' ? json.cover_source : null,
        description: typeof json.description === 'string' ? json.description : null,
        description_source:
          typeof json.description_source === 'string' ? json.description_source : null,
        world_rating:
          typeof json.world_rating === 'number' && Number.isFinite(json.world_rating)
            ? json.world_rating
            : null,
        world_rating_source:
          typeof json.world_rating_source === 'string' ? json.world_rating_source : null,
        genres: Array.isArray(json.genres)
          ? json.genres.filter((g): g is string => typeof g === 'string')
          : [],
        genres_source: typeof json.genres_source === 'string' ? json.genres_source : null,
        notes: Array.isArray(json.notes)
          ? json.notes.filter((n): n is string => typeof n === 'string')
          : [],
      },
    };
  }

  return { status: 'error', reason: lastError };
}

export async function saveEnrichedFields(
  titleId: string,
  found: AutoEnrichApiResult,
): Promise<{
  patch: AutoEnrichPatch;
  filledCover: boolean;
  filledDescription: boolean;
  filledRating: boolean;
  filledGenres: boolean;
  stillMissing: MissingFields;
}> {
  const path = `titles/${titleId}`;
  try {
    // Re-read live Firestore doc so existing non-empty good data is never overwritten
    const liveSnap = await getDoc(doc(db, 'titles', titleId));
    if (!liveSnap.exists()) {
      return {
        patch: {},
        filledCover: false,
        filledDescription: false,
        filledRating: false,
        filledGenres: false,
        stillMissing: { cover: false, description: false, rating: false, ratingSourceOnly: false, genres: false },
      };
    }

    const live = liveSnap.data();
    const liveMissing = getMissingFields({
      cover_url: (live.cover_url as string | null | undefined) ?? null,
      description: (live.description as string | null | undefined) ?? null,
      world_rating:
        typeof live.world_rating === 'number' ? live.world_rating : null,
      world_rating_source: (live.world_rating_source as string | null | undefined) ?? null,
      genres: Array.isArray(live.genres)
        ? live.genres.filter((g): g is string => typeof g === 'string')
        : [],
    });

    const patch: AutoEnrichPatch = {};
    let filledCover = false;
    let filledDescription = false;
    let filledRating = false;
    let filledGenres = false;

    if (liveMissing.cover && found.cover_url) {
      const cleanCover = sanitizeHttpUrl(found.cover_url);
      if (cleanCover) {
        patch.cover_url = cleanCover;
        filledCover = true;
      }
    }

    if (liveMissing.description && found.description) {
      const cleanedDesc = cleanSynopsisText(found.description);
      if (cleanedDesc.length >= MIN_DESCRIPTION_LENGTH) {
        patch.description = cleanedDesc;
        filledDescription = true;
      }
    }

    if (liveMissing.rating) {
      if (liveMissing.ratingSourceOnly) {
        // Preserve existing valid world_rating and only fill its missing source label
        if (found.world_rating_source) {
          const cleanSrc = found.world_rating_source.trim().slice(0, LIMITS.WORLD_SOURCE_MAX);
          if (cleanSrc) {
            patch.world_rating_source = cleanSrc;
            filledRating = true;
          }
        }
      } else if (
        typeof found.world_rating === 'number' &&
        Number.isFinite(found.world_rating) &&
        found.world_rating > 0 &&
        found.world_rating <= 10
      ) {
        const clampedScore = Math.round(found.world_rating * 10) / 10;
        const cleanSrc = (found.world_rating_source || 'External')
          .trim()
          .slice(0, LIMITS.WORLD_SOURCE_MAX);
        patch.world_rating = clampedScore;
        patch.world_rating_source = cleanSrc || 'External';
        filledRating = true;
      }
    }

    if (liveMissing.genres && found.genres.length > 0) {
      const normalized = normalizeGenreList(found.genres);
      if (normalized.length > 0) {
        patch.genres = normalized;
        filledGenres = true;
      }
    }

    if (Object.keys(patch).length > 0) {
      await updateDoc(doc(db, 'titles', titleId), { ...patch });
    }

    const stillMissing: MissingFields = {
      cover: liveMissing.cover && !filledCover,
      description: liveMissing.description && !filledDescription,
      rating: liveMissing.rating && !filledRating,
      ratingSourceOnly: liveMissing.ratingSourceOnly && !filledRating,
      genres: liveMissing.genres && !filledGenres,
    };

    return {
      patch,
      filledCover,
      filledDescription,
      filledRating,
      filledGenres,
      stillMissing,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
