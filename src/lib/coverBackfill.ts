import { doc, updateDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { sanitizeHttpUrl, type TitleRecord, type TitleType } from '../types/readspace';

const ANILIST_ENDPOINT = 'https://graphql.anilist.co';

const ANILIST_COVER_QUERY = `
query ($search: String!, $type: MediaType) {
  Page(perPage: 5) {
    media(search: $search, type: $type, sort: [SEARCH_MATCH, POPULARITY_DESC]) {
      id
      format
      countryOfOrigin
      title {
        romaji
        english
        native
      }
      coverImage {
        extraLarge
        large
      }
    }
  }
}
`;

interface AniListMediaItem {
  id: number;
  format?: string | null;
  countryOfOrigin?: string | null;
  title?: {
    romaji?: string | null;
    english?: string | null;
    native?: string | null;
  } | null;
  coverImage?: {
    extraLarge?: string | null;
    large?: string | null;
  } | null;
}

function normalizeTitleForMatch(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/['’"`]/g, '')
    .replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9faf\uac00-\ud7af]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function mapTitleTypeToAniList(type: TitleType | null): 'MANGA' | 'NOVEL' {
  if (type === 'novel') return 'NOVEL';
  return 'MANGA';
}

function expectedCountryForType(type: TitleType | null): string | null {
  if (type === 'manga') return 'JP';
  if (type === 'manhwa') return 'KR';
  if (type === 'manhua') return 'CN';
  return null;
}

export function hasNonEmptyCover(url: string | null | undefined): boolean {
  return typeof url === 'string' && url.trim().length > 0;
}

function scoreCandidate(seed: TitleRecord, candidate: AniListMediaItem): number {
  const target = normalizeTitleForMatch(seed.title);
  const titles = [
    candidate.title?.english,
    candidate.title?.romaji,
    candidate.title?.native,
  ]
    .filter((v): v is string => Boolean(v && v.trim()))
    .map(normalizeTitleForMatch);

  let score = 0;

  if (titles.includes(target)) {
    score += 10;
  } else if (titles.some((t) => t.startsWith(target) || target.startsWith(t))) {
    score += 4;
  } else if (titles.some((t) => t.includes(target) || target.includes(t))) {
    score += 2;
  }

  const desiredCountry = expectedCountryForType(seed.type);
  if (desiredCountry && candidate.countryOfOrigin === desiredCountry) {
    score += 4;
  }

  const fmt = (candidate.format ?? '').toUpperCase();
  if (seed.type === 'novel' && (fmt === 'NOVEL' || fmt === 'LIGHT_NOVEL')) {
    score += 4;
  } else if (seed.type !== 'novel' && (fmt === 'MANGA' || fmt === 'ONE_SHOT')) {
    score += 3;
  }

  if (candidate.coverImage?.extraLarge) score += 1;
  return score;
}

export type AniListFetchOutcome =
  | { status: 'found'; url: string; matchedTitle: string }
  | { status: 'not_found'; reason: string }
  | { status: 'rate_limited'; reason: string }
  | { status: 'error'; reason: string };

export async function fetchAniListCoverForTitle(
  title: TitleRecord,
  signal?: AbortSignal,
): Promise<AniListFetchOutcome> {
  const search = title.title.trim();
  if (!search) {
    return { status: 'not_found', reason: 'Empty title name' };
  }

  const aniType = mapTitleTypeToAniList(title.type);

  try {
    const res = await fetch(ANILIST_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        query: ANILIST_COVER_QUERY,
        variables: { search, type: aniType },
      }),
      signal,
    });

    if (res.status === 429) {
      return { status: 'rate_limited', reason: 'AniList rate limit reached (429)' };
    }
    if (!res.ok) {
      return { status: 'error', reason: `AniList HTTP ${res.status}` };
    }

    const json = (await res.json()) as {
      data?: { Page?: { media?: AniListMediaItem[] } };
      errors?: Array<{ message?: string }>;
    };

    if (json.errors && json.errors.length > 0 && !json.data?.Page?.media) {
      return { status: 'error', reason: json.errors[0]?.message || 'AniList GraphQL error' };
    }

    const media = (json.data?.Page?.media ?? []).filter((m) =>
      Boolean(m.coverImage?.extraLarge || m.coverImage?.large),
    );
    if (media.length === 0) {
      return { status: 'not_found', reason: 'No matching cover found on AniList' };
    }

    const ranked = [...media].sort((a, b) => scoreCandidate(title, b) - scoreCandidate(title, a));
    const best = ranked[0];
    const bestScore = scoreCandidate(title, best);
    const bestUrl = sanitizeHttpUrl(best.coverImage?.extraLarge || best.coverImage?.large || null);

    if (!bestUrl) {
      return { status: 'not_found', reason: 'No valid image URL returned' };
    }

    // Require reasonable title match confidence if AniList returned unrelated hits
    const targetNorm = normalizeTitleForMatch(search);
    const candidateNorms = [
      best.title?.english,
      best.title?.romaji,
      best.title?.native,
    ]
      .filter((v): v is string => Boolean(v))
      .map(normalizeTitleForMatch);
    const hasTitleOverlap =
      candidateNorms.some((c) => c === targetNorm || c.includes(targetNorm) || targetNorm.includes(c)) ||
      bestScore >= 6;

    if (!hasTitleOverlap) {
      return { status: 'not_found', reason: 'Top AniList match did not closely match title' };
    }

    return {
      status: 'found',
      url: bestUrl,
      matchedTitle:
        best.title?.english || best.title?.romaji || best.title?.native || search,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { status: 'error', reason: 'Stopped by user' };
    }
    return {
      status: 'error',
      reason: err instanceof Error ? err.message : 'Network error querying AniList',
    };
  }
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
