import 'dotenv/config';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_OWNER_UID = 'RjSVQRx1QLNERuEzf2AhsSkL4Ri2';
const DEFAULT_OWNER_EMAIL = 'lesgo101010@gmail.com';
const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
const firebaseProjectId = (() => {
  try {
    const raw = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf8')) as {
      projectId?: string;
    };
    return typeof raw.projectId === 'string' ? raw.projectId.trim() : '';
  } catch {
    return '';
  }
})();

const adminApp = getApps().length
  ? getApp()
  : initializeApp(firebaseProjectId ? { projectId: firebaseProjectId } : undefined);
const adminAuth = getAuth(adminApp);

function getConfiguredOwnerUid(): string {
  return (process.env.OWNER_UID || DEFAULT_OWNER_UID).trim();
}

function getConfiguredOwnerEmail(): string {
  return (process.env.OWNER_EMAIL || DEFAULT_OWNER_EMAIL).trim().toLowerCase();
}

async function requireOwnerAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      ok: false,
      error: 'Authentication required.',
      status: 401,
    });
    return;
  }

  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken) {
    res.status(401).json({
      ok: false,
      error: 'Authentication required.',
      status: 401,
    });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    const ownerUid = getConfiguredOwnerUid();
    const ownerEmail = getConfiguredOwnerEmail();

    const isAuthorized =
      decoded.uid === ownerUid ||
      (decoded.email_verified === true &&
        typeof decoded.email === 'string' &&
        decoded.email.trim().toLowerCase() === ownerEmail);

    if (!isAuthorized) {
      res.status(403).json({
        ok: false,
        error: 'Forbidden: owner account required.',
        status: 403,
      });
      return;
    }

    next();
  } catch {
    res.status(401).json({
      ok: false,
      error: 'Invalid or expired authentication token.',
      status: 401,
    });
  }
}

const USER_AGENT = 'ReadSpace/1.0 (cover-backfill; contact@readspace.app)';
const OPENLIBRARY_COVER_PREFIX = 'https://covers.openlibrary.org/';
const MANGADEX_HEADERS: Record<string, string> = {
  Accept: 'application/json',
  'User-Agent': USER_AGENT,
};
const UPSTREAM_TIMEOUT_MS = 10_000;
const JIKAN_TIMEOUT_MS = 4_000;
const JIKAN_CIRCUIT_BREAKER_MS = 5 * 60 * 1000;
const MAX_SEARCH_LENGTH = 200;

let jikanUnreachableUntil = 0;

type NormalizedMediaType = 'manga' | 'manhwa' | 'manhua' | 'comic' | 'novel';
type CoverSource = 'jikan' | 'myanimelist' | 'mangadex' | 'openlibrary' | 'googlebooks';

interface CoverSearchHit {
  url: string;
  source: CoverSource;
  matchedTitle: string;
}

interface UpstreamError {
  status: number;
  error: string;
  retryAfter: number | null;
}

interface FetchResult<T> {
  data: T | null;
  error: UpstreamError | null;
}

function sanitizeImageUrl(raw: unknown, upgradeHttp = false): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (upgradeHttp && parsed.protocol === 'http:') {
      parsed.protocol = 'https:';
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function isValidMalCoverUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname.toLowerCase() === 'cdn.myanimelist.net'
    );
  } catch {
    return false;
  }
}

function isValidOpenLibraryCoverUrl(url: string): boolean {
  return url.startsWith(OPENLIBRARY_COVER_PREFIX);
}

function isValidGoogleBooksCoverUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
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

function normalizeMediaType(raw: unknown): NormalizedMediaType {
  if (typeof raw !== 'string') return 'manga';
  const lower = raw.trim().toLowerCase();
  if (lower === 'novel' || lower === 'light_novel' || lower === 'light novel') return 'novel';
  if (lower === 'manhwa') return 'manhwa';
  if (lower === 'manhua') return 'manhua';
  if (lower === 'comic') return 'comic';
  return 'manga';
}

function extractSearchParams(req: Request): { search: string; type: NormalizedMediaType } | null {
  const body = req.body as Record<string, unknown> | undefined;
  const rawSearch = req.method === 'GET' ? req.query.search : body?.search;
  const rawType = req.method === 'GET' ? req.query.type : body?.type;

  if (typeof rawSearch !== 'string') return null;
  const trimmed = rawSearch.trim();
  if (!trimmed || trimmed.length > MAX_SEARCH_LENGTH) return null;

  return {
    search: trimmed,
    type: normalizeMediaType(rawType),
  };
}

async function fetchJsonWithTimeout<T>(
  url: string,
  provider: string,
  extraHeaders: Record<string, string> = {},
  timeoutMs = UPSTREAM_TIMEOUT_MS,
): Promise<FetchResult<T>> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
        ...extraHeaders,
      },
      signal: controller.signal,
    });

    if (res.status === 429) {
      const raHeader = res.headers.get('retry-after');
      const raNum = raHeader ? Number(raHeader) : NaN;
      return {
        data: null,
        error: {
          status: 429,
          error: `HTTP 429: ${provider} rate limit exceeded`,
          retryAfter: Number.isFinite(raNum) && raNum > 0 ? Math.min(30, Math.ceil(raNum)) : null,
        },
      };
    }

    if (!res.ok) {
      const mappedStatus = res.status >= 500 ? res.status : 502;
      return {
        data: null,
        error: {
          status: mappedStatus,
          error: `HTTP ${res.status}: ${provider} error`,
          retryAfter: null,
        },
      };
    }

    const data = (await res.json()) as T;
    return { data, error: null };
  } catch (err) {
    if (timedOut) {
      return {
        data: null,
        error: {
          status: 504,
          error: `Timeout contacting ${provider} after ${Math.round(timeoutMs / 1000)}s`,
          retryAfter: null,
        },
      };
    }
    const detail = err instanceof Error ? err.message : 'Network error';
    return {
      data: null,
      error: {
        status: 502,
        error: `${provider} request failed: ${detail}`,
        retryAfter: null,
      },
    };
  } finally {
    clearTimeout(timer);
  }
}

interface JikanMangaItem {
  mal_id?: number;
  type?: string | null;
  title?: string | null;
  title_english?: string | null;
  title_japanese?: string | null;
  title_synonyms?: string[] | null;
  titles?: Array<{ type?: string; title?: string }> | null;
  synopsis?: string | null;
  images?: {
    jpg?: {
      image_url?: string | null;
      large_image_url?: string | null;
    };
  };
}

interface JikanSearchResponse {
  data?: JikanMangaItem[];
}

function stripAfterColon(raw: string): string {
  const idx = raw.search(/[:：]/);
  if (idx <= 0) return '';
  const prefix = raw.slice(0, idx).trim();
  return prefix.length >= 3 && prefix.toLowerCase() !== raw.trim().toLowerCase() ? prefix : '';
}

function collectJikanTitles(item: JikanMangaItem): { primary: string[]; all: string[] } {
  const primary: string[] = [];
  const all: string[] = [];
  for (const t of [item.title, item.title_english]) {
    if (typeof t === 'string' && t.trim()) {
      primary.push(t.trim());
      all.push(t.trim());
    }
  }
  if (typeof item.title_japanese === 'string' && item.title_japanese.trim()) {
    all.push(item.title_japanese.trim());
  }
  if (Array.isArray(item.title_synonyms)) {
    for (const s of item.title_synonyms) {
      if (typeof s === 'string' && s.trim()) all.push(s.trim());
    }
  }
  if (Array.isArray(item.titles)) {
    for (const entry of item.titles) {
      if (typeof entry?.title === 'string' && entry.title.trim()) {
        all.push(entry.title.trim());
      }
    }
  }
  return { primary, all };
}

function matchesExpectedJikanType(
  requested: NormalizedMediaType,
  jikanType: string | null | undefined,
): boolean {
  if (!jikanType) return false;
  const jt = jikanType.trim().toLowerCase();
  if (requested === 'manga') return jt === 'manga';
  if (requested === 'manhwa') return jt === 'manhwa';
  if (requested === 'manhua') return jt === 'manhua';
  if (requested === 'comic') return jt === 'manga' || jt === 'one-shot';
  return false;
}

function scoreJikanCandidate(
  search: string,
  requestedType: NormalizedMediaType,
  item: JikanMangaItem,
): { total: number; titleScore: number } {
  const normSearch = normalizeTitleForStrictMatch(search);
  const shortRaw = stripAfterColon(search);
  const normShort = shortRaw ? normalizeTitleForStrictMatch(shortRaw) : '';
  const { primary, all } = collectJikanTitles(item);

  let bestTitleScore = 0;
  for (const raw of all) {
    const normCand = normalizeTitleForStrictMatch(raw);
    if (!normCand) continue;
    const isPrimary = primary.includes(raw);
    if (normCand === normSearch) {
      bestTitleScore = Math.max(bestTitleScore, isPrimary ? 120 : 105);
    } else if (normShort && normCand === normShort) {
      bestTitleScore = Math.max(bestTitleScore, isPrimary ? 80 : 70);
    } else if (normCand.startsWith(normSearch) || normSearch.startsWith(normCand)) {
      bestTitleScore = Math.max(bestTitleScore, isPrimary ? 48 : 40);
    } else if (` ${normCand} `.includes(` ${normSearch} `)) {
      bestTitleScore = Math.max(bestTitleScore, isPrimary ? 32 : 25);
    } else if (normCand.includes(normSearch)) {
      bestTitleScore = Math.max(bestTitleScore, isPrimary ? 22 : 18);
    }
  }

  if (bestTitleScore === 0) {
    return { total: 0, titleScore: 0 };
  }

  let bonus = 0;
  const jt = (item.type ?? '').trim().toLowerCase();
  if (matchesExpectedJikanType(requestedType, jt)) {
    bonus += 15;
  } else if (jt === 'light novel' || jt === 'novel') {
    bonus -= 20;
  }

  const jpg = item.images?.jpg;
  if (jpg?.large_image_url || jpg?.image_url) {
    bonus += 5;
  }

  return { total: bestTitleScore + bonus, titleScore: bestTitleScore };
}

interface MalPrefixItem {
  id?: number;
  type?: string;
  name?: string;
  image_url?: string;
  payload?: {
    media_type?: string;
  };
  es_score?: number;
}

interface MalPrefixResponse {
  categories?: Array<{
    type?: string;
    items?: MalPrefixItem[];
  }>;
}

function upgradeMalPrefixImageUrl(raw: string | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw
    .trim()
    .replace(/^https?:\/\/cdn\.myanimelist\.net\/r\/\d+x\d+\/images\//i, 'https://cdn.myanimelist.net/images/')
    .replace(/\?.*$/, '');
  const sanitized = sanitizeImageUrl(cleaned, true);
  if (!sanitized || !isValidMalCoverUrl(sanitized)) return null;
  // Prefer high-res "l.jpg" variant matching Jikan's large_image_url
  const large = sanitized.replace(/(\.[a-z]+)$/i, 'l$1');
  return isValidMalCoverUrl(large) ? large : sanitized;
}

async function searchMalPrefixFallback(
  search: string,
  type: NormalizedMediaType,
): Promise<{ hit: CoverSearchHit | null; error: UpstreamError | null; reason?: string }> {
  const url = `https://myanimelist.net/search/prefix.json?type=manga&keyword=${encodeURIComponent(search)}&v=1`;
  const result = await fetchJsonWithTimeout<MalPrefixResponse>(
    url,
    'MyAnimeList',
    MANGADEX_HEADERS,
  );
  if (result.error) {
    return { hit: null, error: result.error };
  }

  const rawItems = result.data?.categories?.[0]?.items;
  const items = Array.isArray(rawItems) ? rawItems : [];
  if (items.length === 0) {
    return { hit: null, error: null, reason: 'No matching manga found on MyAnimeList' };
  }

  const normSearch = normalizeTitleForStrictMatch(search);
  const shortRaw = stripAfterColon(search);
  const normShort = shortRaw ? normalizeTitleForStrictMatch(shortRaw) : '';

  const candidates = items.filter((item) => {
    const media = (item.payload?.media_type ?? '').trim().toLowerCase();
    if (media === 'doujinshi' || media === 'light novel' || media === 'novel') return false;
    return Boolean(upgradeMalPrefixImageUrl(item.image_url));
  });

  if (candidates.length === 0) {
    return { hit: null, error: null, reason: 'No non-novel MyAnimeList match found' };
  }

  const ranked = candidates
    .map((item) => {
      const name = (item.name ?? '').trim();
      const normName = normalizeTitleForStrictMatch(name);
      const es = typeof item.es_score === 'number' && Number.isFinite(item.es_score) ? item.es_score : 0;
      let score = 0;
      if (normName && normName === normSearch) score += 120;
      else if (normShort && normName === normShort) score += 80;
      else if (normName && (normName.startsWith(normSearch) || normSearch.startsWith(normName))) score += 45;
      else if (normName && ` ${normName} `.includes(` ${normSearch} `)) score += 30;
      else if (es >= 70) {
        // High-confidence MAL search alias match (e.g. English title -> romaji name like Sousou no Frieren)
        score += 25;
      }

      if (score === 0) return { item, total: 0, matched: false };

      if (matchesExpectedJikanType(type, item.payload?.media_type)) score += 15;
      score += Math.min(20, es / 10);
      return { item, total: score, matched: true };
    })
    .filter((entry) => entry.matched)
    .sort((a, b) => b.total - a.total);

  const best = ranked[0]?.item;
  if (!best) {
    return { hit: null, error: null, reason: 'No strong title match on MyAnimeList' };
  }

  const coverUrl = upgradeMalPrefixImageUrl(best.image_url);
  if (!coverUrl || !isValidMalCoverUrl(coverUrl)) {
    return { hit: null, error: null, reason: 'Invalid non-MyAnimeList cover URL' };
  }

  return {
    hit: {
      url: coverUrl,
      source: 'myanimelist',
      matchedTitle: (best.name ?? search).trim() || search,
    },
    error: null,
  };
}

async function searchJikanCover(
  search: string,
  type: NormalizedMediaType,
): Promise<{ hit: CoverSearchHit | null; error: UpstreamError | null; reason?: string }> {
  // Use circuit breaker if Jikan recently timed out / was unreachable from this server
  if (Date.now() < jikanUnreachableUntil) {
    return searchMalPrefixFallback(search, type);
  }

  const encoded = encodeURIComponent(search);
  const url = `https://api.jikan.moe/v4/manga?q=${encoded}&limit=5`;

  const result = await fetchJsonWithTimeout<JikanSearchResponse>(
    url,
    'Jikan (MyAnimeList)',
    MANGADEX_HEADERS,
    JIKAN_TIMEOUT_MS,
  );
  if (result.error) {
    if (result.error.status === 504 || result.error.status === 502) {
      jikanUnreachableUntil = Date.now() + JIKAN_CIRCUIT_BREAKER_MS;
      return searchMalPrefixFallback(search, type);
    }
    return { hit: null, error: result.error };
  }

  const rawList = Array.isArray(result.data?.data) ? result.data.data : [];
  if (rawList.length === 0) {
    return { hit: null, error: null, reason: 'No matching manga found on Jikan (MyAnimeList)' };
  }

  // Exclude doujinshi and entries without a valid cdn.myanimelist.net image URL
  const candidates = rawList.filter((item) => {
    const jt = (item?.type ?? '').trim().toLowerCase();
    if (jt === 'doujinshi') return false;
    const rawUrl = item?.images?.jpg?.large_image_url || item?.images?.jpg?.image_url || '';
    const clean = sanitizeImageUrl(rawUrl, true);
    return Boolean(clean && isValidMalCoverUrl(clean));
  });

  if (candidates.length === 0) {
    return { hit: null, error: null, reason: 'No valid cdn.myanimelist.net cover found on Jikan' };
  }

  const scored = candidates
    .map((item) => ({ item, ...scoreJikanCandidate(search, type, item) }))
    .filter((entry) => entry.titleScore >= 18)
    .sort((a, b) => b.total - a.total);

  const best = scored[0]?.item;
  if (!best) {
    return {
      hit: null,
      error: null,
      reason: 'No strong title match on Jikan (MyAnimeList)',
    };
  }

  const rawUrl = best.images?.jpg?.large_image_url || best.images?.jpg?.image_url || '';
  const coverUrl = sanitizeImageUrl(rawUrl, true);
  if (!coverUrl || !isValidMalCoverUrl(coverUrl)) {
    return { hit: null, error: null, reason: 'Invalid non-MyAnimeList cover URL' };
  }

  const matchedTitle =
    (typeof best.title_english === 'string' && best.title_english.trim()) ||
    (typeof best.title === 'string' && best.title.trim()) ||
    search;

  return {
    hit: {
      url: coverUrl,
      source: 'jikan',
      matchedTitle,
    },
    error: null,
  };
}

interface OpenLibraryResponse {
  docs?: Array<{
    title?: string;
    cover_i?: number | string;
  }>;
}

interface GoogleBooksResponse {
  items?: Array<{
    volumeInfo?: {
      title?: string;
      subtitle?: string;
      imageLinks?: {
        thumbnail?: string;
        smallThumbnail?: string;
      };
    };
  }>;
}

function normalizeTitleForStrictMatch(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/['’"`]/g, '')
    .replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9faf\uac00-\ud7af]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isStrongNovelTitleMatch(catalogTitle: string, candidateTitle: string): boolean {
  const normCatalog = normalizeTitleForStrictMatch(catalogTitle);
  const normCandidate = normalizeTitleForStrictMatch(candidateTitle);
  if (!normCatalog || !normCandidate) return false;
  if (normCandidate === normCatalog) return true;
  return ` ${normCandidate} `.includes(` ${normCatalog} `);
}

function extractOpenLibraryCoverUrl(rawCoverI: number | string | undefined): string | null {
  const coverId =
    typeof rawCoverI === 'number' && Number.isFinite(rawCoverI) && rawCoverI > 0
      ? String(Math.floor(rawCoverI))
      : typeof rawCoverI === 'string' && /^\d+$/.test(rawCoverI.trim())
        ? rawCoverI.trim()
        : '';
  if (!coverId) return null;
  return sanitizeImageUrl(`https://covers.openlibrary.org/b/id/${coverId}-L.jpg`, true);
}

async function searchNovelCover(
  search: string,
): Promise<{ hit: CoverSearchHit | null; error: UpstreamError | null; reason?: string }> {
  const encoded = encodeURIComponent(search);
  const normSearch = normalizeTitleForStrictMatch(search);
  let lastError: UpstreamError | null = null;

  // 1) Open Library (inspect top 5, strictly validate title)
  const olUrl = `https://openlibrary.org/search.json?title=${encoded}&limit=5`;
  const olRes = await fetchJsonWithTimeout<OpenLibraryResponse>(olUrl, 'Open Library');
  if (olRes.error) {
    lastError = olRes.error;
  } else {
    const docs = Array.isArray(olRes.data?.docs) ? olRes.data.docs : [];
    const matchingHits: Array<{ hit: CoverSearchHit; exact: boolean }> = [];
    for (const doc of docs) {
      const candidateTitle = typeof doc?.title === 'string' ? doc.title.trim() : '';
      if (!candidateTitle || !isStrongNovelTitleMatch(search, candidateTitle)) continue;
      const coverUrl = extractOpenLibraryCoverUrl(doc?.cover_i);
      if (!coverUrl || !isValidOpenLibraryCoverUrl(coverUrl)) continue;
      matchingHits.push({
        hit: { url: coverUrl, source: 'openlibrary', matchedTitle: candidateTitle },
        exact: normalizeTitleForStrictMatch(candidateTitle) === normSearch,
      });
    }
    const bestOl = matchingHits.find((m) => m.exact) ?? matchingHits[0];
    if (bestOl) {
      return { hit: bestOl.hit, error: null };
    }
  }

  // 2) Fallback: Google Books (inspect top 5, strictly validate title)
  const gbUrl = `https://www.googleapis.com/books/v1/volumes?q=intitle:${encoded}&maxResults=5`;
  const gbRes = await fetchJsonWithTimeout<GoogleBooksResponse>(gbUrl, 'Google Books');
  if (gbRes.error) {
    return { hit: null, error: gbRes.error };
  }

  const items = Array.isArray(gbRes.data?.items) ? gbRes.data.items : [];
  const gbMatches: Array<{ hit: CoverSearchHit; exact: boolean }> = [];
  for (const item of items) {
    const volume = item?.volumeInfo;
    const baseTitle = typeof volume?.title === 'string' ? volume.title.trim() : '';
    const fullTitle =
      baseTitle && typeof volume?.subtitle === 'string' && volume.subtitle.trim()
        ? `${baseTitle}: ${volume.subtitle.trim()}`
        : baseTitle;
    if (!baseTitle) continue;
    const matchesBase = isStrongNovelTitleMatch(search, baseTitle);
    const matchesFull = fullTitle !== baseTitle && isStrongNovelTitleMatch(search, fullTitle);
    if (!matchesBase && !matchesFull) continue;

    const rawThumb = volume?.imageLinks?.thumbnail || volume?.imageLinks?.smallThumbnail || null;
    const cleanThumb = sanitizeImageUrl(rawThumb, true);
    if (!cleanThumb || !isValidGoogleBooksCoverUrl(cleanThumb)) continue;

    gbMatches.push({
      hit: {
        url: cleanThumb,
        source: 'googlebooks',
        matchedTitle: baseTitle,
      },
      exact: normalizeTitleForStrictMatch(baseTitle) === normSearch,
    });
  }
  const bestGb = gbMatches.find((m) => m.exact) ?? gbMatches[0];
  if (bestGb) {
    return { hit: bestGb.hit, error: null };
  }

  if (lastError) {
    return { hit: null, error: lastError };
  }

  return {
    hit: null,
    error: null,
    reason: 'No match (result title did not strongly match)',
  };
}

const MIN_DESCRIPTION_LENGTH = 200;
const MAX_DESCRIPTION_LENGTH = 3000;
const DESCRIPTION_USER_AGENT = 'ReadSpace/1.0 (description-backfill)';
const DESCRIPTION_TIMEOUT_MS = 10_000;
const DESCRIPTION_HEADERS: Record<string, string> = {
  Accept: 'application/json',
  'User-Agent': DESCRIPTION_USER_AGENT,
};
const KITSU_HEADERS: Record<string, string> = {
  Accept: 'application/vnd.api+json',
  'User-Agent': DESCRIPTION_USER_AGENT,
};

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;|&rsquo;|&lsquo;/gi, "'")
    .replace(/&ldquo;|&rdquo;/gi, '"')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&hellip;/gi, '...')
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&#(\d+);/g, (_match, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    });
}

function cleanDescriptionText(raw: string): string {
  let text = raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li)>/gi, '\n\n')
    .replace(/<[^>]*>/g, '');
  text = decodeHtmlEntities(text);
  // Strip any remaining angle-bracketed tags introduced after entity decoding
  text = text.replace(/<[^>]*>/g, '');
  // Strip "[Written by MAL Rewrite]" attribution if present in Kitsu synopses
  text = text.replace(/\[\s*written by mal rewrite\s*\]/gi, '');
  // Normalize whitespace & collapse extra breaks cleanly
  text = text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (text.length > MAX_DESCRIPTION_LENGTH) {
    text = text.slice(0, MAX_DESCRIPTION_LENGTH).trim();
  }
  return text;
}

function scoreTitleCandidates(
  search: string,
  primaryTitles: string[],
  allTitles: string[],
): number {
  const normSearch = normalizeTitleForStrictMatch(search);
  const shortRaw = stripAfterColon(search);
  const normShort = shortRaw ? normalizeTitleForStrictMatch(shortRaw) : '';
  const primarySet = new Set(primaryTitles);

  let bestScore = 0;
  for (const raw of allTitles) {
    const normCand = normalizeTitleForStrictMatch(raw);
    if (!normCand) continue;
    const isPrimary = primarySet.has(raw);
    if (normCand === normSearch) {
      bestScore = Math.max(bestScore, isPrimary ? 120 : 105);
    } else if (normShort && normCand === normShort) {
      bestScore = Math.max(bestScore, isPrimary ? 80 : 70);
    } else if (normCand.startsWith(normSearch) || normSearch.startsWith(normCand)) {
      bestScore = Math.max(bestScore, isPrimary ? 48 : 40);
    } else if (` ${normCand} `.includes(` ${normSearch} `)) {
      bestScore = Math.max(bestScore, isPrimary ? 32 : 25);
    } else if (normCand.includes(normSearch)) {
      bestScore = Math.max(bestScore, isPrimary ? 22 : 18);
    }
  }
  return bestScore;
}

interface MangaDexMangaItem {
  id?: string;
  attributes?: {
    title?: Record<string, string | undefined>;
    altTitles?: Array<Record<string, string | undefined>>;
    description?: Record<string, string | undefined>;
  };
}

interface MangaDexSearchResponse {
  data?: MangaDexMangaItem[];
}

interface KitsuMangaItem {
  id?: string;
  attributes?: {
    canonicalTitle?: string | null;
    titles?: Record<string, string | null | undefined>;
    abbreviatedTitles?: string[] | null;
    synopsis?: string | null;
    description?: string | null;
  };
}

interface KitsuSearchResponse {
  data?: KitsuMangaItem[];
}

interface DescriptionSearchResult {
  description: string | null;
  matchedTitle: string | null;
  source: 'mangadex' | 'kitsu' | 'anilist' | null;
  error: UpstreamError | null;
  reason?: string;
}

async function searchMangaDexDescription(search: string): Promise<DescriptionSearchResult> {
  const encoded = encodeURIComponent(search);
  const url = `https://api.mangadex.org/manga?title=${encoded}&limit=3&includes[]=cover_art`;

  const result = await fetchJsonWithTimeout<MangaDexSearchResponse>(
    url,
    'MangaDex',
    DESCRIPTION_HEADERS,
    DESCRIPTION_TIMEOUT_MS,
  );
  if (result.error) {
    return { description: null, matchedTitle: null, source: 'mangadex', error: result.error };
  }

  const rawList = Array.isArray(result.data?.data) ? result.data.data : [];
  if (rawList.length === 0) {
    return {
      description: null,
      matchedTitle: null,
      source: 'mangadex',
      error: null,
      reason: 'No matching title found on MangaDex',
    };
  }

  const scored = rawList
    .map((item) => {
      const primary: string[] = [];
      const all: string[] = [];
      const titleMap = item.attributes?.title ?? {};
      for (const val of Object.values(titleMap)) {
        if (typeof val === 'string' && val.trim()) {
          primary.push(val.trim());
          all.push(val.trim());
        }
      }
      if (Array.isArray(item.attributes?.altTitles)) {
        for (const altObj of item.attributes.altTitles) {
          if (!altObj || typeof altObj !== 'object') continue;
          for (const val of Object.values(altObj)) {
            if (typeof val === 'string' && val.trim()) {
              all.push(val.trim());
            }
          }
        }
      }
      const titleScore = scoreTitleCandidates(search, primary, all);
      const descMap = item.attributes?.description ?? {};
      const enRaw = typeof descMap.en === 'string' ? descMap.en.trim() : '';
      const hasAnyDesc = Boolean(
        enRaw || Object.values(descMap).some((v) => typeof v === 'string' && v.trim()),
      );
      return {
        item,
        primary,
        titleScore,
        total: titleScore + (enRaw ? 10 : hasAnyDesc ? 5 : 0),
      };
    })
    .filter((entry) => entry.titleScore >= 18)
    .sort((a, b) => b.total - a.total);

  const best = scored[0];
  if (!best) {
    return {
      description: null,
      matchedTitle: null,
      source: 'mangadex',
      error: null,
      reason: 'No strong normalized title match on MangaDex',
    };
  }

  const matchedTitle = best.item.attributes?.title?.en?.trim() || best.primary[0] || search;
  const descMap = best.item.attributes?.description ?? {};
  let rawDesc = typeof descMap.en === 'string' && descMap.en.trim() ? descMap.en.trim() : '';
  if (!rawDesc) {
    const fallback = Object.values(descMap).find((v) => typeof v === 'string' && v.trim());
    if (typeof fallback === 'string') rawDesc = fallback.trim();
  }

  if (!rawDesc) {
    return {
      description: null,
      matchedTitle,
      source: 'mangadex',
      error: null,
      reason: `Matched "${matchedTitle}" on MangaDex, but description is empty`,
    };
  }

  const cleaned = cleanDescriptionText(rawDesc);
  if (cleaned.length < MIN_DESCRIPTION_LENGTH) {
    return {
      description: null,
      matchedTitle,
      source: 'mangadex',
      error: null,
      reason: `MangaDex description too short (${cleaned.length} chars < ${MIN_DESCRIPTION_LENGTH})`,
    };
  }

  return {
    description: cleaned,
    matchedTitle,
    source: 'mangadex',
    error: null,
  };
}

async function searchKitsuDescription(search: string): Promise<DescriptionSearchResult> {
  const encoded = encodeURIComponent(search);
  const url = `https://kitsu.io/api/edge/manga?filter[text]=${encoded}&page[limit]=3`;

  const result = await fetchJsonWithTimeout<KitsuSearchResponse>(
    url,
    'Kitsu',
    KITSU_HEADERS,
    DESCRIPTION_TIMEOUT_MS,
  );
  if (result.error) {
    return { description: null, matchedTitle: null, source: 'kitsu', error: result.error };
  }

  const rawList = Array.isArray(result.data?.data) ? result.data.data : [];
  if (rawList.length === 0) {
    return {
      description: null,
      matchedTitle: null,
      source: 'kitsu',
      error: null,
      reason: 'No matching title found on Kitsu',
    };
  }

  const scored = rawList
    .map((item) => {
      const attrs = item.attributes ?? {};
      const primary: string[] = [];
      const all: string[] = [];
      if (typeof attrs.canonicalTitle === 'string' && attrs.canonicalTitle.trim()) {
        primary.push(attrs.canonicalTitle.trim());
        all.push(attrs.canonicalTitle.trim());
      }
      if (attrs.titles && typeof attrs.titles === 'object') {
        for (const val of Object.values(attrs.titles)) {
          if (typeof val === 'string' && val.trim()) {
            primary.push(val.trim());
            all.push(val.trim());
          }
        }
      }
      if (Array.isArray(attrs.abbreviatedTitles)) {
        for (const abbr of attrs.abbreviatedTitles) {
          if (typeof abbr === 'string' && abbr.trim()) {
            all.push(abbr.trim());
          }
        }
      }
      const titleScore = scoreTitleCandidates(search, primary, all);
      const rawSyn =
        (typeof attrs.synopsis === 'string' && attrs.synopsis.trim()) ||
        (typeof attrs.description === 'string' && attrs.description.trim()) ||
        '';
      return {
        item,
        primary,
        titleScore,
        total: titleScore + (rawSyn ? 8 : 0),
      };
    })
    .filter((entry) => entry.titleScore >= 18)
    .sort((a, b) => b.total - a.total);

  const best = scored[0];
  if (!best) {
    return {
      description: null,
      matchedTitle: null,
      source: 'kitsu',
      error: null,
      reason: 'No strong normalized title match on Kitsu',
    };
  }

  const attrs = best.item.attributes ?? {};
  const matchedTitle =
    (typeof attrs.canonicalTitle === 'string' && attrs.canonicalTitle.trim()) ||
    best.primary[0] ||
    search;

  const rawSynopsis =
    (typeof attrs.synopsis === 'string' && attrs.synopsis.trim()) ||
    (typeof attrs.description === 'string' && attrs.description.trim()) ||
    '';

  if (!rawSynopsis) {
    return {
      description: null,
      matchedTitle,
      source: 'kitsu',
      error: null,
      reason: `Matched "${matchedTitle}" on Kitsu, but synopsis is empty`,
    };
  }

  const cleaned = cleanDescriptionText(rawSynopsis);
  if (cleaned.length < MIN_DESCRIPTION_LENGTH) {
    return {
      description: null,
      matchedTitle,
      source: 'kitsu',
      error: null,
      reason: `Kitsu synopsis too short (${cleaned.length} chars < ${MIN_DESCRIPTION_LENGTH})`,
    };
  }

  return {
    description: cleaned,
    matchedTitle,
    source: 'kitsu',
    error: null,
  };
}

interface AniListMediaItem {
  title?: {
    romaji?: string | null;
    english?: string | null;
    native?: string | null;
  } | null;
  synonyms?: string[] | null;
  description?: string | null;
}

interface AniListGraphQLResponse {
  data?: {
    Page?: {
      media?: AniListMediaItem[] | null;
    } | null;
  } | null;
  errors?: Array<{ message?: string }> | null;
}

const ANILIST_DESCRIPTION_QUERY = `
  query ($search: String) {
    Page(page: 1, perPage: 3) {
      media(search: $search, type: MANGA) {
        title {
          romaji
          english
          native
        }
        synonyms
        description(asHtml: false)
      }
    }
  }
`;

async function searchAniListDescription(search: string): Promise<DescriptionSearchResult> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, DESCRIPTION_TIMEOUT_MS);

  try {
    const res = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': DESCRIPTION_USER_AGENT,
      },
      body: JSON.stringify({
        query: ANILIST_DESCRIPTION_QUERY,
        variables: { search },
      }),
      signal: controller.signal,
    });

    if (res.status === 429) {
      const raHeader = res.headers.get('retry-after');
      const raNum = raHeader ? Number(raHeader) : NaN;
      return {
        description: null,
        matchedTitle: null,
        source: 'anilist',
        error: {
          status: 429,
          error: 'HTTP 429: AniList rate limit exceeded',
          retryAfter: Number.isFinite(raNum) && raNum > 0 ? Math.min(30, Math.ceil(raNum)) : null,
        },
      };
    }

    if (!res.ok) {
      return {
        description: null,
        matchedTitle: null,
        source: 'anilist',
        error: {
          status: res.status >= 500 ? res.status : 502,
          error: `HTTP ${res.status}: AniList error`,
          retryAfter: null,
        },
      };
    }

    const payload = (await res.json()) as AniListGraphQLResponse;
    const rawList = Array.isArray(payload?.data?.Page?.media) ? payload.data.Page.media : [];
    if (rawList.length === 0) {
      return {
        description: null,
        matchedTitle: null,
        source: 'anilist',
        error: null,
        reason: 'No matching title found on AniList',
      };
    }

    const scored = rawList
      .map((item) => {
        const primary: string[] = [];
        const all: string[] = [];
        for (const val of [item.title?.english, item.title?.romaji, item.title?.native]) {
          if (typeof val === 'string' && val.trim()) {
            primary.push(val.trim());
            all.push(val.trim());
          }
        }
        if (Array.isArray(item.synonyms)) {
          for (const syn of item.synonyms) {
            if (typeof syn === 'string' && syn.trim()) all.push(syn.trim());
          }
        }
        const titleScore = scoreTitleCandidates(search, primary, all);
        const hasDesc = typeof item.description === 'string' && item.description.trim().length > 0;
        return {
          item,
          primary,
          titleScore,
          total: titleScore + (hasDesc ? 8 : 0),
        };
      })
      .filter((entry) => entry.titleScore >= 18)
      .sort((a, b) => b.total - a.total);

    const best = scored[0];
    if (!best) {
      return {
        description: null,
        matchedTitle: null,
        source: 'anilist',
        error: null,
        reason: 'No strong normalized title match on AniList',
      };
    }

    const matchedTitle =
      best.item.title?.english?.trim() ||
      best.item.title?.romaji?.trim() ||
      best.primary[0] ||
      search;
    const rawDesc = typeof best.item.description === 'string' ? best.item.description.trim() : '';
    if (!rawDesc) {
      return {
        description: null,
        matchedTitle,
        source: 'anilist',
        error: null,
        reason: `Matched "${matchedTitle}" on AniList, but description is empty`,
      };
    }

    const cleaned = cleanDescriptionText(rawDesc);
    if (cleaned.length < MIN_DESCRIPTION_LENGTH) {
      return {
        description: null,
        matchedTitle,
        source: 'anilist',
        error: null,
        reason: `AniList description too short (${cleaned.length} chars < ${MIN_DESCRIPTION_LENGTH})`,
      };
    }

    return {
      description: cleaned,
      matchedTitle,
      source: 'anilist',
      error: null,
    };
  } catch (err) {
    if (timedOut) {
      return {
        description: null,
        matchedTitle: null,
        source: 'anilist',
        error: {
          status: 504,
          error: `AniList request timed out after ${DESCRIPTION_TIMEOUT_MS / 1000}s`,
          retryAfter: null,
        },
      };
    }
    const msg = err instanceof Error ? err.message : 'Network error';
    return {
      description: null,
      matchedTitle: null,
      source: 'anilist',
      error: {
        status: 502,
        error: `AniList fetch failed: ${msg}`,
        retryAfter: null,
      },
    };
  } finally {
    clearTimeout(timer);
  }
}

async function handleDescriptionSearch(req: Request, res: Response): Promise<void> {
  const params = extractSearchParams(req);
  if (!params) {
    res.status(400).json({
      ok: false,
      error: `Invalid search query (must be a non-empty string up to ${MAX_SEARCH_LENGTH} characters).`,
      status: 400,
    });
    return;
  }

  let result: DescriptionSearchResult;
  if (params.type === 'novel') {
    result = await searchKitsuDescription(params.search);
  } else {
    const mdRes = await searchMangaDexDescription(params.search);
    if (mdRes.description) {
      result = mdRes;
    } else {
      const kitsuRes = await searchKitsuDescription(params.search);
      if (kitsuRes.description) {
        result = kitsuRes;
      } else {
        const alRes = await searchAniListDescription(params.search);
        if (alRes.description) {
          result = alRes;
        } else if (alRes.error) {
          result = alRes;
        } else if (kitsuRes.error) {
          result = kitsuRes;
        } else if (mdRes.error) {
          result = mdRes;
        } else {
          const mdReason = mdRes.reason || 'MangaDex miss';
          const kitsuReason = kitsuRes.reason || 'Kitsu miss';
          const alReason = alRes.reason || 'AniList miss';
          result = {
            description: null,
            matchedTitle: alRes.matchedTitle || kitsuRes.matchedTitle || mdRes.matchedTitle,
            source: null,
            error: null,
            reason: `${mdReason}; ${kitsuReason}; ${alReason}`,
          };
        }
      }
    }
  }

  if (result.error) {
    if (result.error.retryAfter) {
      res.setHeader('Retry-After', String(result.error.retryAfter));
    }
    res.status(result.error.status).json({
      ok: false,
      error: result.error.error,
      status: result.error.status,
      retryAfter: result.error.retryAfter,
    });
    return;
  }

  if (!result.description) {
    res.status(200).json({
      ok: true,
      found: false,
      description: null,
      matchedTitle: result.matchedTitle,
      source: result.source,
      reason: result.reason || 'No suitable synopsis found',
    });
    return;
  }

  res.status(200).json({
    ok: true,
    found: true,
    description: result.description,
    matchedTitle: result.matchedTitle,
    source: result.source,
  });
}

// --- Auto-Enrich All Missing Endpoint (Owner/Mod Only) ---

interface AutoEnrichNeeds {
  cover: boolean;
  description: boolean;
  rating: boolean;
  genres: boolean;
}

interface MangaDexRichItem {
  id?: string;
  attributes?: {
    title?: Record<string, string | undefined>;
    altTitles?: Array<Record<string, string | undefined>>;
    description?: Record<string, string | undefined>;
    tags?: Array<{
      type?: string;
      attributes?: {
        name?: Record<string, string | undefined>;
        group?: string | null;
      };
    }>;
  };
  relationships?: Array<{
    id?: string;
    type?: string;
    attributes?: {
      fileName?: string | null;
    };
  }>;
}

interface MangaDexRichResponse {
  data?: MangaDexRichItem[];
}

interface KitsuIncludedItem {
  id?: string;
  type?: string;
  attributes?: {
    title?: string | null;
  };
}

interface KitsuRichItem {
  id?: string;
  attributes?: {
    canonicalTitle?: string | null;
    titles?: Record<string, string | null | undefined>;
    abbreviatedTitles?: string[] | null;
    synopsis?: string | null;
    description?: string | null;
    averageRating?: string | number | null;
    posterImage?: {
      original?: string | null;
      large?: string | null;
      medium?: string | null;
    } | null;
  };
  relationships?: {
    categories?: {
      data?: Array<{ id?: string; type?: string }>;
    };
  };
}

interface KitsuRichResponse {
  data?: KitsuRichItem[];
  included?: KitsuIncludedItem[];
}

interface AniListRichMediaItem {
  title?: {
    romaji?: string | null;
    english?: string | null;
    native?: string | null;
  } | null;
  synonyms?: string[] | null;
  description?: string | null;
  averageScore?: number | null;
  genres?: string[] | null;
}

interface AniListRichGraphQLResponse {
  data?: {
    Page?: {
      media?: AniListRichMediaItem[] | null;
    } | null;
  } | null;
}

interface JikanRichItem extends JikanMangaItem {
  score?: number | null;
  genres?: Array<{ name?: string | null }> | null;
  themes?: Array<{ name?: string | null }> | null;
}

interface JikanRichSearchResponse {
  data?: JikanRichItem[];
}

const ANILIST_RICH_QUERY = `
  query ($search: String) {
    Page(page: 1, perPage: 3) {
      media(search: $search, type: MANGA) {
        title {
          romaji
          english
          native
        }
        synonyms
        description(asHtml: false)
        averageScore
        genres
      }
    }
  }
`;

const SERVER_GENRE_ALIASES: Record<string, string> = {
  'sci fi': 'Sci-Fi',
  scifi: 'Sci-Fi',
  'sci-fi': 'Sci-Fi',
  'science fiction': 'Sci-Fi',
  'slice of life': 'Slice of Life',
  'slice-of-life': 'Slice of Life',
  'martial arts': 'Martial Arts',
  'martial-arts': 'Martial Arts',
  'school life': 'School',
  'boys love': 'BL',
  "boys' love": 'BL',
  'boy love': 'BL',
  bl: 'BL',
  'girls love': 'GL',
  "girls' love": 'GL',
  'girl love': 'GL',
  gl: 'GL',
  'post apocalyptic': 'Post-Apocalyptic',
  'post-apocalyptic': 'Post-Apocalyptic',
  'super natural': 'Supernatural',
  shonen: 'Shonen',
  shounen: 'Shonen',
  seinen: 'Seinen',
  shoujo: 'Shoujo',
  shojo: 'Shoujo',
  josei: 'Josei',
  'dark fantasy': 'Dark Fantasy',
  'award winning': '',
  'long strip': '',
  'web comic': '',
  'full color': '',
  'official colored': '',
  'user created': '',
  'adaptation': '',
  'oneshot': '',
  'anthology': '',
  'doujinshi': '',
};

const SKIPPED_NON_GENRE_TAGS = new Set([
  'award winning',
  'long strip',
  'web comic',
  'full color',
  'official colored',
  'fan colored',
  'user created',
  'adaptation',
  'oneshot',
  'anthology',
  'doujinshi',
  '4-koma',
  'suggestive',
  'erotica',
  'pornographic',
  'gore',
  'sexual violence',
  'safe',
]);

function normalizeServerGenres(rawList: string[], maxCount = 8): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of rawList) {
    if (typeof raw !== 'string') continue;
    const cleaned = raw.trim().replace(/\s+/g, ' ').slice(0, 50);
    if (!cleaned) continue;
    const lower = cleaned.toLowerCase();
    if (SKIPPED_NON_GENRE_TAGS.has(lower)) continue;
    const alias = Object.prototype.hasOwnProperty.call(SERVER_GENRE_ALIASES, lower)
      ? SERVER_GENRE_ALIASES[lower]
      : undefined;
    if (alias === '') continue;
    const formatted =
      alias ??
      cleaned
        .split(/\s+/)
        .map((word) => {
          if (word.includes('-')) {
            return word
              .split('-')
              .map((part) =>
                part ? part.charAt(0).toUpperCase() + part.slice(1).toLowerCase() : part,
              )
              .join('-');
          }
          if (word.toUpperCase() === word && word.length <= 2) return word;
          return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
        })
        .join(' ');
    const key = formatted.toLowerCase();
    if (!formatted || seen.has(key)) continue;
    seen.add(key);
    out.push(formatted);
    if (out.length >= maxCount) break;
  }
  return out;
}

function normalizeTenPointScore(rawScore100: unknown): number | null {
  const num =
    typeof rawScore100 === 'number'
      ? rawScore100
      : typeof rawScore100 === 'string'
        ? Number(rawScore100.trim())
        : NaN;
  if (!Number.isFinite(num) || num <= 0 || num > 100) return null;
  const scaled = Math.round((num / 10) * 10) / 10;
  return scaled >= 0 && scaled <= 10 ? scaled : null;
}

function extractMangaDexCoverUrl(item: MangaDexRichItem): string | null {
  const mangaId = typeof item.id === 'string' ? item.id.trim() : '';
  if (!mangaId || !/^[a-f0-9-]+$/i.test(mangaId)) return null;
  const rels = Array.isArray(item.relationships) ? item.relationships : [];
  const coverRel = rels.find(
    (r) =>
      r?.type === 'cover_art' &&
      typeof r?.attributes?.fileName === 'string' &&
      r.attributes.fileName.trim().length > 0,
  );
  const fileName = coverRel?.attributes?.fileName?.trim() ?? '';
  if (!fileName || fileName.includes('..') || fileName.includes('/')) return null;
  const url = `https://uploads.mangadex.org/covers/${mangaId}/${encodeURIComponent(fileName)}.512.jpg`;
  return sanitizeImageUrl(url, true);
}

function extractMangaDexGenres(item: MangaDexRichItem): string[] {
  const tags = Array.isArray(item.attributes?.tags) ? item.attributes.tags : [];
  const primary: string[] = [];
  const secondary: string[] = [];
  for (const tag of tags) {
    const group = (tag?.attributes?.group ?? '').toLowerCase();
    const enName =
      typeof tag?.attributes?.name?.en === 'string' ? tag.attributes.name.en.trim() : '';
    if (!enName) continue;
    if (group === 'genre') {
      primary.push(enName);
    } else if (group === 'theme') {
      secondary.push(enName);
    }
  }
  return normalizeServerGenres([...primary, ...secondary], 8);
}

async function fetchMangaDexRich(search: string): Promise<{
  cover_url: string | null;
  description: string | null;
  genres: string[];
  matchedTitle: string | null;
  error: UpstreamError | null;
  note?: string;
}> {
  const encoded = encodeURIComponent(search);
  const url = `https://api.mangadex.org/manga?title=${encoded}&limit=3&includes[]=cover_art`;
  const result = await fetchJsonWithTimeout<MangaDexRichResponse>(
    url,
    'MangaDex',
    DESCRIPTION_HEADERS,
    DESCRIPTION_TIMEOUT_MS,
  );
  if (result.error) {
    return { cover_url: null, description: null, genres: [], matchedTitle: null, error: result.error };
  }

  const rawList = Array.isArray(result.data?.data) ? result.data.data : [];
  if (rawList.length === 0) {
    return {
      cover_url: null,
      description: null,
      genres: [],
      matchedTitle: null,
      error: null,
      note: 'MangaDex: no match',
    };
  }

  const scored = rawList
    .map((item) => {
      const primary: string[] = [];
      const all: string[] = [];
      const titleMap = item.attributes?.title ?? {};
      for (const val of Object.values(titleMap)) {
        if (typeof val === 'string' && val.trim()) {
          primary.push(val.trim());
          all.push(val.trim());
        }
      }
      if (Array.isArray(item.attributes?.altTitles)) {
        for (const altObj of item.attributes.altTitles) {
          if (!altObj || typeof altObj !== 'object') continue;
          for (const val of Object.values(altObj)) {
            if (typeof val === 'string' && val.trim()) all.push(val.trim());
          }
        }
      }
      const titleScore = scoreTitleCandidates(search, primary, all);
      const descMap = item.attributes?.description ?? {};
      const enRaw = typeof descMap.en === 'string' ? descMap.en.trim() : '';
      const hasCover = Boolean(extractMangaDexCoverUrl(item));
      return {
        item,
        primary,
        titleScore,
        total: titleScore + (enRaw ? 10 : 0) + (hasCover ? 4 : 0),
      };
    })
    .filter((entry) => entry.titleScore >= 18)
    .sort((a, b) => b.total - a.total);

  const best = scored[0];
  if (!best) {
    return {
      cover_url: null,
      description: null,
      genres: [],
      matchedTitle: null,
      error: null,
      note: 'MangaDex: no strong title match',
    };
  }

  const matchedTitle = best.item.attributes?.title?.en?.trim() || best.primary[0] || search;
  const cover_url = extractMangaDexCoverUrl(best.item);
  const genres = extractMangaDexGenres(best.item);

  const descMap = best.item.attributes?.description ?? {};
  let rawDesc = typeof descMap.en === 'string' && descMap.en.trim() ? descMap.en.trim() : '';
  if (!rawDesc) {
    const fallback = Object.values(descMap).find((v) => typeof v === 'string' && v.trim());
    if (typeof fallback === 'string') rawDesc = fallback.trim();
  }
  const cleaned = rawDesc ? cleanDescriptionText(rawDesc) : '';
  const description = cleaned.length >= MIN_DESCRIPTION_LENGTH ? cleaned : null;

  return { cover_url, description, genres, matchedTitle, error: null };
}

async function fetchKitsuRich(search: string): Promise<{
  cover_url: string | null;
  description: string | null;
  rating: number | null;
  genres: string[];
  matchedTitle: string | null;
  error: UpstreamError | null;
  note?: string;
}> {
  const encoded = encodeURIComponent(search);
  const url = `https://kitsu.io/api/edge/manga?filter[text]=${encoded}&page[limit]=3&include=categories`;
  const result = await fetchJsonWithTimeout<KitsuRichResponse>(
    url,
    'Kitsu',
    KITSU_HEADERS,
    DESCRIPTION_TIMEOUT_MS,
  );
  if (result.error) {
    return {
      cover_url: null,
      description: null,
      rating: null,
      genres: [],
      matchedTitle: null,
      error: result.error,
    };
  }

  const rawList = Array.isArray(result.data?.data) ? result.data.data : [];
  if (rawList.length === 0) {
    return {
      cover_url: null,
      description: null,
      rating: null,
      genres: [],
      matchedTitle: null,
      error: null,
      note: 'Kitsu: no match',
    };
  }

  const categoryTitleById = new Map<string, string>();
  const included = Array.isArray(result.data?.included) ? result.data.included : [];
  for (const inc of included) {
    if (inc?.type === 'categories' && typeof inc.id === 'string' && typeof inc.attributes?.title === 'string') {
      const title = inc.attributes.title.trim();
      if (title) categoryTitleById.set(inc.id, title);
    }
  }

  const scored = rawList
    .map((item) => {
      const attrs = item.attributes ?? {};
      const primary: string[] = [];
      const all: string[] = [];
      if (typeof attrs.canonicalTitle === 'string' && attrs.canonicalTitle.trim()) {
        primary.push(attrs.canonicalTitle.trim());
        all.push(attrs.canonicalTitle.trim());
      }
      if (attrs.titles && typeof attrs.titles === 'object') {
        for (const val of Object.values(attrs.titles)) {
          if (typeof val === 'string' && val.trim()) {
            primary.push(val.trim());
            all.push(val.trim());
          }
        }
      }
      if (Array.isArray(attrs.abbreviatedTitles)) {
        for (const abbr of attrs.abbreviatedTitles) {
          if (typeof abbr === 'string' && abbr.trim()) all.push(abbr.trim());
        }
      }
      const titleScore = scoreTitleCandidates(search, primary, all);
      const rawSyn =
        (typeof attrs.synopsis === 'string' && attrs.synopsis.trim()) ||
        (typeof attrs.description === 'string' && attrs.description.trim()) ||
        '';
      return {
        item,
        primary,
        titleScore,
        total: titleScore + (rawSyn ? 8 : 0) + (attrs.averageRating ? 3 : 0),
      };
    })
    .filter((entry) => entry.titleScore >= 18)
    .sort((a, b) => b.total - a.total);

  const best = scored[0];
  if (!best) {
    return {
      cover_url: null,
      description: null,
      rating: null,
      genres: [],
      matchedTitle: null,
      error: null,
      note: 'Kitsu: no strong title match',
    };
  }

  const attrs = best.item.attributes ?? {};
  const matchedTitle =
    (typeof attrs.canonicalTitle === 'string' && attrs.canonicalTitle.trim()) ||
    best.primary[0] ||
    search;

  const rawSynopsis =
    (typeof attrs.synopsis === 'string' && attrs.synopsis.trim()) ||
    (typeof attrs.description === 'string' && attrs.description.trim()) ||
    '';
  const cleanedDesc = rawSynopsis ? cleanDescriptionText(rawSynopsis) : '';
  const description = cleanedDesc.length >= MIN_DESCRIPTION_LENGTH ? cleanedDesc : null;

  const rating = normalizeTenPointScore(attrs.averageRating);

  const rawPoster =
    attrs.posterImage?.large || attrs.posterImage?.original || attrs.posterImage?.medium || null;
  const cover_url = sanitizeImageUrl(rawPoster, true);

  const catRefs = Array.isArray(best.item.relationships?.categories?.data)
    ? best.item.relationships.categories.data
    : [];
  const rawCats: string[] = [];
  for (const ref of catRefs) {
    if (ref?.id && categoryTitleById.has(ref.id)) {
      rawCats.push(categoryTitleById.get(ref.id)!);
    }
  }
  const genres = normalizeServerGenres(rawCats, 8);

  return { cover_url, description, rating, genres, matchedTitle, error: null };
}

async function fetchAniListRich(search: string): Promise<{
  description: string | null;
  rating: number | null;
  genres: string[];
  matchedTitle: string | null;
  error: UpstreamError | null;
  note?: string;
}> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, DESCRIPTION_TIMEOUT_MS);

  try {
    const res = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': DESCRIPTION_USER_AGENT,
      },
      body: JSON.stringify({
        query: ANILIST_RICH_QUERY,
        variables: { search },
      }),
      signal: controller.signal,
    });

    if (res.status === 429) {
      const raHeader = res.headers.get('retry-after');
      const raNum = raHeader ? Number(raHeader) : NaN;
      return {
        description: null,
        rating: null,
        genres: [],
        matchedTitle: null,
        error: {
          status: 429,
          error: 'HTTP 429: AniList rate limit exceeded',
          retryAfter: Number.isFinite(raNum) && raNum > 0 ? Math.min(30, Math.ceil(raNum)) : null,
        },
      };
    }

    if (!res.ok) {
      return {
        description: null,
        rating: null,
        genres: [],
        matchedTitle: null,
        error: {
          status: res.status >= 500 ? res.status : 502,
          error: `HTTP ${res.status}: AniList error`,
          retryAfter: null,
        },
      };
    }

    const payload = (await res.json()) as AniListRichGraphQLResponse;
    const rawList = Array.isArray(payload?.data?.Page?.media) ? payload.data.Page.media : [];
    if (rawList.length === 0) {
      return {
        description: null,
        rating: null,
        genres: [],
        matchedTitle: null,
        error: null,
        note: 'AniList: no match',
      };
    }

    const scored = rawList
      .map((item) => {
        const primary: string[] = [];
        const all: string[] = [];
        for (const val of [item.title?.english, item.title?.romaji, item.title?.native]) {
          if (typeof val === 'string' && val.trim()) {
            primary.push(val.trim());
            all.push(val.trim());
          }
        }
        if (Array.isArray(item.synonyms)) {
          for (const syn of item.synonyms) {
            if (typeof syn === 'string' && syn.trim()) all.push(syn.trim());
          }
        }
        const titleScore = scoreTitleCandidates(search, primary, all);
        const hasDesc = typeof item.description === 'string' && item.description.trim().length > 0;
        const hasScore = typeof item.averageScore === 'number' && item.averageScore > 0;
        return {
          item,
          primary,
          titleScore,
          total: titleScore + (hasDesc ? 8 : 0) + (hasScore ? 3 : 0),
        };
      })
      .filter((entry) => entry.titleScore >= 18)
      .sort((a, b) => b.total - a.total);

    const best = scored[0];
    if (!best) {
      return {
        description: null,
        rating: null,
        genres: [],
        matchedTitle: null,
        error: null,
        note: 'AniList: no strong title match',
      };
    }

    const matchedTitle =
      best.item.title?.english?.trim() ||
      best.item.title?.romaji?.trim() ||
      best.primary[0] ||
      search;
    const rawDesc = typeof best.item.description === 'string' ? best.item.description.trim() : '';
    const cleaned = rawDesc ? cleanDescriptionText(rawDesc) : '';
    const description = cleaned.length >= MIN_DESCRIPTION_LENGTH ? cleaned : null;
    const rating = normalizeTenPointScore(best.item.averageScore);
    const genres = Array.isArray(best.item.genres)
      ? normalizeServerGenres(best.item.genres.filter((g): g is string => typeof g === 'string'), 8)
      : [];

    return { description, rating, genres, matchedTitle, error: null };
  } catch (err) {
    if (timedOut) {
      return {
        description: null,
        rating: null,
        genres: [],
        matchedTitle: null,
        error: {
          status: 504,
          error: `AniList timed out after ${DESCRIPTION_TIMEOUT_MS / 1000}s`,
          retryAfter: null,
        },
      };
    }
    const msg = err instanceof Error ? err.message : 'Network error';
    return {
      description: null,
      rating: null,
      genres: [],
      matchedTitle: null,
      error: { status: 502, error: `AniList error: ${msg}`, retryAfter: null },
    };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJikanRating(
  search: string,
  type: NormalizedMediaType,
): Promise<{ rating: number | null; genres: string[]; error: UpstreamError | null; note?: string }> {
  if (Date.now() < jikanUnreachableUntil) {
    return { rating: null, genres: [], error: null, note: 'Jikan skipped (temporarily unreachable)' };
  }

  const encoded = encodeURIComponent(search);
  const url = `https://api.jikan.moe/v4/manga?q=${encoded}&limit=3`;
  const result = await fetchJsonWithTimeout<JikanRichSearchResponse>(
    url,
    'Jikan (MyAnimeList)',
    DESCRIPTION_HEADERS,
    Math.min(6_000, JIKAN_TIMEOUT_MS),
  );
  if (result.error) {
    if (result.error.status === 504 || result.error.status === 502) {
      jikanUnreachableUntil = Date.now() + JIKAN_CIRCUIT_BREAKER_MS;
    }
    return { rating: null, genres: [], error: result.error };
  }

  const rawList = Array.isArray(result.data?.data) ? result.data.data : [];
  if (rawList.length === 0) {
    return { rating: null, genres: [], error: null, note: 'Jikan: no match' };
  }

  const scored = rawList
    .map((item) => {
      const jt = (item?.type ?? '').trim().toLowerCase();
      if (jt === 'doujinshi') return { item, total: 0, titleScore: 0 };
      const scoreInfo = scoreJikanCandidate(search, type, item);
      const hasScore = typeof item.score === 'number' && Number.isFinite(item.score) && item.score > 0;
      return {
        item,
        titleScore: scoreInfo.titleScore,
        total: scoreInfo.total + (hasScore ? 6 : 0),
      };
    })
    .filter((entry) => entry.titleScore >= 18)
    .sort((a, b) => b.total - a.total);

  const best = scored[0]?.item;
  if (!best) {
    return { rating: null, genres: [], error: null, note: 'Jikan: no strong title match' };
  }

  const rawScore = typeof best.score === 'number' && Number.isFinite(best.score) ? best.score : NaN;
  const rating =
    Number.isFinite(rawScore) && rawScore > 0 && rawScore <= 10
      ? Math.round(rawScore * 10) / 10
      : null;

  const rawGenres: string[] = [];
  for (const g of best.genres ?? []) {
    if (typeof g?.name === 'string' && g.name.trim()) rawGenres.push(g.name.trim());
  }
  for (const t of best.themes ?? []) {
    if (typeof t?.name === 'string' && t.name.trim()) rawGenres.push(t.name.trim());
  }
  return { rating, genres: normalizeServerGenres(rawGenres, 8), error: null };
}

function parseAutoEnrichNeeds(raw: unknown): AutoEnrichNeeds {
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const hasAnyFlag =
      'cover' in obj || 'description' in obj || 'rating' in obj || 'genres' in obj;
    if (hasAnyFlag) {
      return {
        cover: obj.cover === true,
        description: obj.description === true,
        rating: obj.rating === true,
        genres: obj.genres === true,
      };
    }
  }
  return { cover: true, description: true, rating: true, genres: true };
}

async function handleAutoEnrich(req: Request, res: Response): Promise<void> {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const rawTitle =
    req.method === 'GET' ? req.query.title : body.title ?? body.search;
  const rawType = req.method === 'GET' ? req.query.type : body.type;

  if (typeof rawTitle !== 'string' || !rawTitle.trim() || rawTitle.trim().length > MAX_SEARCH_LENGTH) {
    res.status(400).json({
      ok: false,
      error: `Invalid title (must be a non-empty string up to ${MAX_SEARCH_LENGTH} characters).`,
      status: 400,
    });
    return;
  }

  const title = rawTitle.trim();
  const type = normalizeMediaType(rawType);
  const needs =
    req.method === 'GET'
      ? { cover: true, description: true, rating: true, genres: true }
      : parseAutoEnrichNeeds(body.needs);

  if (!needs.cover && !needs.description && !needs.rating && !needs.genres) {
    res.status(200).json({
      ok: true,
      cover_url: null,
      cover_source: null,
      description: null,
      description_source: null,
      world_rating: null,
      world_rating_source: null,
      genres: [],
      genres_source: null,
      notes: ['No missing fields requested'],
    });
    return;
  }

  let cover_url: string | null = null;
  let cover_source: string | null = null;
  let description: string | null = null;
  let description_source: string | null = null;
  let world_rating: number | null = null;
  let world_rating_source: string | null = null;
  let genres: string[] = [];
  let genres_source: string | null = null;
  const notes: string[] = [];
  const errors: UpstreamError[] = [];

  // Step 1: Primary cover source
  if (type === 'novel' && needs.cover) {
    const novelCover = await searchNovelCover(title);
    if (novelCover.hit?.url) {
      cover_url = novelCover.hit.url;
      cover_source = novelCover.hit.source === 'googlebooks' ? 'Google Books' : 'Open Library';
    } else if (novelCover.error) {
      errors.push(novelCover.error);
      notes.push(`Cover: ${novelCover.error.error}`);
    } else if (novelCover.reason) {
      notes.push(`Cover: ${novelCover.reason}`);
    }
  } else if (type !== 'novel' && (needs.cover || needs.description || needs.genres)) {
    const md = await fetchMangaDexRich(title);
    if (md.error) {
      errors.push(md.error);
      notes.push(`MangaDex: ${md.error.error}`);
    } else if (md.note) {
      notes.push(md.note);
    } else {
      if (needs.cover && md.cover_url) {
        cover_url = md.cover_url;
        cover_source = 'MangaDex';
      }
      if (needs.description && md.description) {
        description = md.description;
        description_source = 'MangaDex';
      }
      if (needs.genres && md.genres.length > 0) {
        genres = md.genres;
        genres_source = 'MangaDex';
      }
    }
  }

  // Step 2: Kitsu fallback (or primary for novel description/rating/genres)
  const stillNeedsCover = needs.cover && !cover_url;
  const stillNeedsDesc = needs.description && !description;
  const stillNeedsRating = needs.rating && world_rating === null;
  const stillNeedsGenres = needs.genres && genres.length === 0;

  let kitsuRating: number | null = null;
  let anilistRating: number | null = null;

  if (stillNeedsCover || stillNeedsDesc || stillNeedsRating || stillNeedsGenres) {
    const kitsu = await fetchKitsuRich(title);
    if (kitsu.error) {
      errors.push(kitsu.error);
      notes.push(`Kitsu: ${kitsu.error.error}`);
    } else if (kitsu.note) {
      notes.push(kitsu.note);
    } else {
      if (stillNeedsCover && kitsu.cover_url) {
        cover_url = kitsu.cover_url;
        cover_source = 'Kitsu';
      }
      if (stillNeedsDesc && kitsu.description) {
        description = kitsu.description;
        description_source = 'Kitsu';
      }
      if (stillNeedsRating && kitsu.rating !== null) {
        kitsuRating = kitsu.rating;
      }
      if (stillNeedsGenres && kitsu.genres.length > 0) {
        genres = kitsu.genres;
        genres_source = 'Kitsu';
      }
    }
  }

  // Step 3: Jikan/MAL for World Rating (preferred rating source when available)
  if (needs.rating && world_rating === null) {
    const jikan = await fetchJikanRating(title, type);
    if (jikan.error) {
      errors.push(jikan.error);
      notes.push(`MAL/Jikan: ${jikan.error.error}`);
    } else if (jikan.note) {
      notes.push(jikan.note);
    } else {
      if (jikan.rating !== null) {
        world_rating = jikan.rating;
        world_rating_source = 'MAL';
      }
      if (needs.genres && genres.length === 0 && jikan.genres.length > 0) {
        genres = jikan.genres;
        genres_source = 'MAL';
      }
    }
  }

  // Step 4: AniList GraphQL fallback for description / rating / genres
  const needAniList =
    (needs.description && !description) ||
    (needs.rating && world_rating === null && kitsuRating === null) ||
    (needs.genres && genres.length === 0);

  if (needAniList) {
    const al = await fetchAniListRich(title);
    if (al.error) {
      errors.push(al.error);
      notes.push(`AniList: ${al.error.error}`);
    } else if (al.note) {
      notes.push(al.note);
    } else {
      if (needs.description && !description && al.description) {
        description = al.description;
        description_source = 'AniList';
      }
      if (needs.rating && al.rating !== null) {
        anilistRating = al.rating;
      }
      if (needs.genres && genres.length === 0 && al.genres.length > 0) {
        genres = al.genres;
        genres_source = 'AniList';
      }
    }
  }

  // Pick fallback rating if Jikan/MAL didn't yield one: Kitsu -> AniList
  if (needs.rating && world_rating === null) {
    if (kitsuRating !== null) {
      world_rating = kitsuRating;
      world_rating_source = 'Kitsu';
    } else if (anilistRating !== null) {
      world_rating = anilistRating;
      world_rating_source = 'AniList';
    }
  }

  const filledAnything = Boolean(
    cover_url || description || world_rating !== null || genres.length > 0,
  );

  if (!filledAnything && errors.length > 0) {
    const retryable = errors.find((e) => e.status === 429) ?? errors.find((e) => e.status >= 500) ?? errors[0];
    if (retryable.retryAfter) {
      res.setHeader('Retry-After', String(retryable.retryAfter));
    }
    res.status(retryable.status).json({
      ok: false,
      error: retryable.error,
      status: retryable.status,
      retryAfter: retryable.retryAfter,
      notes,
    });
    return;
  }

  res.status(200).json({
    ok: true,
    cover_url,
    cover_source,
    description,
    description_source,
    world_rating,
    world_rating_source,
    genres,
    genres_source,
    notes,
  });
}

async function handleCoverSearch(req: Request, res: Response): Promise<void> {
  const params = extractSearchParams(req);
  if (!params) {
    res.status(400).json({
      ok: false,
      error: `Invalid search query (must be a non-empty string up to ${MAX_SEARCH_LENGTH} characters).`,
      status: 400,
    });
    return;
  }

  const result =
    params.type === 'novel'
      ? await searchNovelCover(params.search)
      : await searchJikanCover(params.search, params.type);

  if (result.error) {
    if (result.error.retryAfter) {
      res.setHeader('Retry-After', String(result.error.retryAfter));
    }
    res.status(result.error.status).json({
      ok: false,
      error: result.error.error,
      status: result.error.status,
      retryAfter: result.error.retryAfter,
    });
    return;
  }

  if (!result.hit) {
    res.status(200).json({
      ok: true,
      found: false,
      url: null,
      source: null,
      matchedTitle: null,
      reason: result.reason || 'No match',
    });
    return;
  }

  const isAllowedUrl =
    params.type === 'novel'
      ? isValidOpenLibraryCoverUrl(result.hit.url) || isValidGoogleBooksCoverUrl(result.hit.url)
      : isValidMalCoverUrl(result.hit.url);

  if (!isAllowedUrl) {
    res.status(200).json({
      ok: true,
      found: false,
      url: null,
      source: null,
      matchedTitle: null,
      reason: 'Rejected invalid cover URL',
    });
    return;
  }

  res.status(200).json({
    ok: true,
    found: true,
    url: result.hit.url,
    source: result.hit.source,
    matchedTitle: result.hit.matchedTitle,
  });
}

interface OfficialReadLink {
  label: string;
  url: string;
  direct: boolean;
}

const OFFICIAL_LINK_DOMAINS: Array<{ host: string; label: string }> = [
  { host: 'mangaplus.shueisha.co.jp', label: 'MangaPlus' },
  { host: 'webtoons.com', label: 'Webtoon' },
  { host: 'viz.com', label: 'Viz' },
  { host: 'kodansha.us', label: 'Kodansha' },
  { host: 'kmanga.kodansha.com', label: 'K MANGA' },
  { host: 'yenpress.com', label: 'Yen Press' },
  { host: 'sevenseasentertainment.com', label: 'Seven Seas' },
  { host: 'global.bookwalker.jp', label: 'BookWalker' },
  { host: 'bookwalker.jp', label: 'BookWalker' },
  { host: 'tapas.io', label: 'Tapas' },
  { host: 'bilibilicomics.com', label: 'Bilibili Comics' },
  { host: 'j-novel.club', label: 'J-Novel Club' },
];

function matchOfficialPlatformLabel(rawUrl: string): { label: string; url: string } | null {
  const safe = sanitizeImageUrl(rawUrl, true);
  if (!safe) return null;
  try {
    const parsed = new URL(safe);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    for (const entry of OFFICIAL_LINK_DOMAINS) {
      if (host === entry.host || host.endsWith(`.${entry.host}`)) {
        return { label: entry.label, url: parsed.toString() };
      }
    }
    return null;
  } catch {
    return null;
  }
}

function normalizeLookupKey(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function stripSubtitleKey(raw: string): string {
  const primary = raw.split(/:\s+|\s*[\u2014\u2013]\s*|\s+-\s*|\(/)[0] ?? raw;
  return normalizeLookupKey(primary);
}

const DIRECT_OFFICIAL_SERIES: Record<string, OfficialReadLink[]> = {
  'one piece': [
    { label: 'MangaPlus', url: 'https://mangaplus.shueisha.co.jp/titles/100020', direct: true },
    { label: 'Viz', url: 'https://www.viz.com/shonenjump/chapters/one-piece', direct: true },
  ],
  'jujutsu kaisen': [
    { label: 'MangaPlus', url: 'https://mangaplus.shueisha.co.jp/titles/100034', direct: true },
    { label: 'Viz', url: 'https://www.viz.com/shonenjump/chapters/jujutsu-kaisen', direct: true },
  ],
  'chainsaw man': [
    { label: 'MangaPlus', url: 'https://mangaplus.shueisha.co.jp/titles/100037', direct: true },
    { label: 'Viz', url: 'https://www.viz.com/shonenjump/chapters/chainsaw-man', direct: true },
  ],
  'spy x family': [
    { label: 'MangaPlus', url: 'https://mangaplus.shueisha.co.jp/titles/100056', direct: true },
    { label: 'Viz', url: 'https://www.viz.com/shonenjump/chapters/spy-x-family', direct: true },
  ],
  'my hero academia': [
    { label: 'MangaPlus', url: 'https://mangaplus.shueisha.co.jp/titles/100017', direct: true },
    { label: 'Viz', url: 'https://www.viz.com/shonenjump/chapters/my-hero-academia', direct: true },
  ],
  'dandadan': [
    { label: 'MangaPlus', url: 'https://mangaplus.shueisha.co.jp/titles/100171', direct: true },
    { label: 'Viz', url: 'https://www.viz.com/shonenjump/chapters/dandadan', direct: true },
  ],
  'sakamoto days': [
    { label: 'MangaPlus', url: 'https://mangaplus.shueisha.co.jp/titles/100127', direct: true },
    { label: 'Viz', url: 'https://www.viz.com/shonenjump/chapters/sakamoto-days', direct: true },
  ],
  'kaiju no 8': [
    { label: 'MangaPlus', url: 'https://mangaplus.shueisha.co.jp/titles/100110', direct: true },
    { label: 'Viz', url: 'https://www.viz.com/shonenjump/chapters/kaiju-no-8', direct: true },
  ],
  'hunter x hunter': [
    { label: 'MangaPlus', url: 'https://mangaplus.shueisha.co.jp/titles/100015', direct: true },
    { label: 'Viz', url: 'https://www.viz.com/shonenjump/chapters/hunter-x-hunter', direct: true },
  ],
  'demon slayer': [
    { label: 'Viz', url: 'https://www.viz.com/shonenjump/chapters/demon-slayer-kimetsu-no-yaiba', direct: true },
  ],
  'berserk': [
    { label: 'BookWalker', url: 'https://global.bookwalker.jp/series/120266/', direct: true },
  ],
  'frieren': [
    { label: 'Viz', url: 'https://www.viz.com/vizmanga/chapters/frieren-the-beyond-journeys-end', direct: true },
  ],
  'frieren beyond journeys end': [
    { label: 'Viz', url: 'https://www.viz.com/vizmanga/chapters/frieren-the-beyond-journeys-end', direct: true },
  ],
  'blue lock': [
    { label: 'Kodansha', url: 'https://kodansha.us/series/blue-lock/', direct: true },
    { label: 'K MANGA', url: 'https://kmanga.kodansha.com/title/10008', direct: true },
  ],
  'vinland saga': [
    { label: 'Kodansha', url: 'https://kodansha.us/series/vinland-saga/', direct: true },
  ],
  'attack on titan': [
    { label: 'Kodansha', url: 'https://kodansha.us/series/attack-on-titan/', direct: true },
  ],
  'fire force': [
    { label: 'Kodansha', url: 'https://kodansha.us/series/fire-force/', direct: true },
  ],
  'tower of god': [
    { label: 'Webtoon', url: 'https://www.webtoons.com/en/fantasy/tower-of-god/list?title_no=95', direct: true },
  ],
  'omniscient reader': [
    { label: 'Webtoon', url: 'https://www.webtoons.com/en/action/omniscient-reader/list?title_no=2154', direct: true },
  ],
  'omniscient readers viewpoint': [
    { label: 'Webtoon', url: 'https://www.webtoons.com/en/action/omniscient-reader/list?title_no=2154', direct: true },
  ],
  'solo leveling': [
    { label: 'Tapas', url: 'https://tapas.io/series/solo-leveling-comic/info', direct: true },
    { label: 'Yen Press', url: 'https://yenpress.com/series/solo-leveling-comic', direct: true },
  ],
  'the beginning after the end': [
    { label: 'Tapas', url: 'https://tapas.io/series/tbate-comic/info', direct: true },
  ],
  'eleceed': [
    { label: 'Webtoon', url: 'https://www.webtoons.com/en/action/eleceed/list?title_no=1571', direct: true },
  ],
  'wind breaker': [
    { label: 'Webtoon', url: 'https://www.webtoons.com/en/sports/wind-breaker/list?title_no=372', direct: true },
  ],
  'unordinary': [
    { label: 'Webtoon', url: 'https://www.webtoons.com/en/super-hero/unordinary/list?title_no=679', direct: true },
  ],
  'lore olympus': [
    { label: 'Webtoon', url: 'https://www.webtoons.com/en/romance/lore-olympus/list?title_no=1320', direct: true },
  ],
  'lookism': [
    { label: 'Webtoon', url: 'https://www.webtoons.com/en/drama/lookism/list?title_no=1049', direct: true },
  ],
  'sweet home': [
    { label: 'Webtoon', url: 'https://www.webtoons.com/en/thriller/sweet-home/list?title_no=1285', direct: true },
  ],
  'noblesse': [
    { label: 'Webtoon', url: 'https://www.webtoons.com/en/action/noblesse/list?title_no=87', direct: true },
  ],
  'the god of high school': [
    { label: 'Webtoon', url: 'https://www.webtoons.com/en/action/the-god-of-high-school/list?title_no=66', direct: true },
  ],
  're zero': [
    { label: 'Yen Press', url: 'https://yenpress.com/series/re-zero-starting-life-in-another-world', direct: true },
  ],
  'rezero': [
    { label: 'Yen Press', url: 'https://yenpress.com/series/re-zero-starting-life-in-another-world', direct: true },
  ],
  'mushoku tensei': [
    { label: 'Seven Seas', url: 'https://sevenseasentertainment.com/series/mushoku-tensei-jobless-reincarnation-light-novel/', direct: true },
  ],
  'so im a spider so what': [
    { label: 'Yen Press', url: 'https://yenpress.com/series/so-i-m-a-spider-so-what-light-novel', direct: true },
  ],
};

function findCuratedOfficialLinks(title: string): OfficialReadLink[] {
  const fullKey = normalizeLookupKey(title);
  if (fullKey && DIRECT_OFFICIAL_SERIES[fullKey]) {
    return DIRECT_OFFICIAL_SERIES[fullKey];
  }
  const primaryKey = stripSubtitleKey(title);
  if (primaryKey && primaryKey.length >= 4 && DIRECT_OFFICIAL_SERIES[primaryKey]) {
    return DIRECT_OFFICIAL_SERIES[primaryKey];
  }
  return [];
}

function buildTargetedOfficialSearchLinks(
  title: string,
  type: NormalizedMediaType,
): OfficialReadLink[] {
  const q = encodeURIComponent(title);
  switch (type) {
    case 'manhwa':
      return [
        { label: 'Webtoon', url: `https://www.webtoons.com/en/search?keyword=${q}`, direct: false },
        { label: 'Tapas', url: `https://tapas.io/search?q=${q}`, direct: false },
        { label: 'BookWalker', url: `https://global.bookwalker.jp/search/?word=${q}`, direct: false },
      ];
    case 'manhua':
      return [
        { label: 'Tapas', url: `https://tapas.io/search?q=${q}`, direct: false },
        { label: 'Bilibili Comics', url: `https://www.bilibilicomics.com/search?keyword=${q}`, direct: false },
        { label: 'Webtoon', url: `https://www.webtoons.com/en/search?keyword=${q}`, direct: false },
      ];
    case 'novel':
      return [
        { label: 'BookWalker', url: `https://global.bookwalker.jp/search/?word=${q}`, direct: false },
        { label: 'Yen Press', url: `https://yenpress.com/search-list/?keyword=${q}`, direct: false },
        { label: 'Seven Seas', url: `https://sevenseasentertainment.com/?s=${q}`, direct: false },
      ];
    case 'comic':
      return [
        { label: 'Webtoon', url: `https://www.webtoons.com/en/search?keyword=${q}`, direct: false },
        { label: 'Tapas', url: `https://tapas.io/search?q=${q}`, direct: false },
        { label: 'Viz', url: `https://www.viz.com/search?search=${q}`, direct: false },
      ];
    case 'manga':
    default:
      return [
        { label: 'MangaPlus', url: `https://mangaplus.shueisha.co.jp/search?q=${q}`, direct: false },
        { label: 'Viz', url: `https://www.viz.com/search?search=${q}`, direct: false },
        { label: 'Kodansha', url: `https://kodansha.us/search/?q=${q}`, direct: false },
        { label: 'BookWalker', url: `https://global.bookwalker.jp/search/?word=${q}`, direct: false },
      ];
  }
}

interface MangaDexLinksItem {
  attributes?: {
    title?: Record<string, string | undefined>;
    altTitles?: Array<Record<string, string | undefined>>;
    links?: Record<string, string | undefined>;
  };
}

interface MangaDexLinksResponse {
  data?: MangaDexLinksItem[];
}

async function fetchMangaDexOfficialLinks(title: string): Promise<OfficialReadLink[]> {
  const encoded = encodeURIComponent(title);
  const url = `https://api.mangadex.org/manga?title=${encoded}&limit=3`;
  const result = await fetchJsonWithTimeout<MangaDexLinksResponse>(
    url,
    'MangaDex',
    DESCRIPTION_HEADERS,
    4500,
  );
  if (result.error || !Array.isArray(result.data?.data)) return [];

  const scored = result.data.data
    .map((item) => {
      const primary: string[] = [];
      const all: string[] = [];
      for (const val of Object.values(item.attributes?.title ?? {})) {
        if (typeof val === 'string' && val.trim()) {
          primary.push(val.trim());
          all.push(val.trim());
        }
      }
      if (Array.isArray(item.attributes?.altTitles)) {
        for (const obj of item.attributes.altTitles) {
          if (!obj || typeof obj !== 'object') continue;
          for (const val of Object.values(obj)) {
            if (typeof val === 'string' && val.trim()) all.push(val.trim());
          }
        }
      }
      return {
        item,
        score: scoreTitleCandidates(title, primary, all),
      };
    })
    .filter((entry) => entry.score >= 32)
    .sort((a, b) => b.score - a.score);

  const best = scored[0]?.item;
  const linkMap = best?.attributes?.links;
  if (!linkMap || typeof linkMap !== 'object') return [];

  const out: OfficialReadLink[] = [];
  const candidateUrls: string[] = [];
  if (typeof linkMap.engtl === 'string' && linkMap.engtl.trim()) {
    candidateUrls.push(linkMap.engtl.trim());
  }
  if (typeof linkMap.bw === 'string' && linkMap.bw.trim()) {
    const bw = linkMap.bw.trim();
    candidateUrls.push(bw.startsWith('http') ? bw : `https://bookwalker.jp/${bw.replace(/^\/+/, '')}`);
  }
  for (const val of Object.values(linkMap)) {
    if (typeof val === 'string' && val.startsWith('http')) {
      candidateUrls.push(val.trim());
    }
  }

  for (const rawUrl of candidateUrls) {
    const matched = matchOfficialPlatformLabel(rawUrl);
    if (matched) {
      out.push({ label: matched.label, url: matched.url, direct: true });
    }
  }
  return out;
}

const whereToReadRateMap = new Map<string, { count: number; resetAt: number }>();

function checkWhereToReadRateLimit(ip: string): boolean {
  const now = Date.now();
  const windowMs = 60_000;
  const maxPerMin = 120;
  const existing = whereToReadRateMap.get(ip);
  if (!existing || now > existing.resetAt) {
    whereToReadRateMap.set(ip, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (existing.count >= maxPerMin) return false;
  existing.count += 1;
  return true;
}

async function handleWhereToReadLookup(req: Request, res: Response): Promise<void> {
  const clientIp = req.ip || 'unknown';
  if (!checkWhereToReadRateLimit(clientIp)) {
    res.status(429).json({
      ok: false,
      error: 'Too many link lookup requests. Please wait a moment and try again.',
      status: 429,
    });
    return;
  }

  const body = req.body as Record<string, unknown> | undefined;
  const rawTitle =
    req.method === 'GET'
      ? req.query.title ?? req.query.search
      : body?.title ?? body?.search;
  const rawType = req.method === 'GET' ? req.query.type : body?.type;

  if (typeof rawTitle !== 'string' || !rawTitle.trim() || rawTitle.trim().length > MAX_SEARCH_LENGTH) {
    res.status(400).json({
      ok: false,
      error: `Invalid title parameter (must be a non-empty string up to ${MAX_SEARCH_LENGTH} characters).`,
      status: 400,
    });
    return;
  }

  const title = rawTitle.trim();
  const type = normalizeMediaType(rawType);

  const curated = findCuratedOfficialLinks(title);
  const mdLinks = type === 'novel' ? [] : await fetchMangaDexOfficialLinks(title);
  const targeted = buildTargetedOfficialSearchLinks(title, type);

  const seenUrls = new Set<string>();
  const seenLabelsWithDirect = new Set<string>();
  const links: OfficialReadLink[] = [];

  for (const candidate of [...curated, ...mdLinks]) {
    const safe = matchOfficialPlatformLabel(candidate.url);
    if (!safe) continue;
    const urlKey = safe.url.replace(/\/+$/, '').toLowerCase();
    const labelKey = (candidate.label || safe.label).toLowerCase();
    if (seenUrls.has(urlKey) || seenLabelsWithDirect.has(labelKey)) continue;
    seenUrls.add(urlKey);
    seenLabelsWithDirect.add(labelKey);
    links.push({ label: candidate.label || safe.label, url: safe.url, direct: true });
  }

  // Add targeted official search links for platforms that don't already have a direct URL
  for (const fallback of targeted) {
    if (links.length >= 6) break;
    if (seenLabelsWithDirect.has(fallback.label.toLowerCase())) continue;
    const safe = matchOfficialPlatformLabel(fallback.url);
    if (!safe) continue;
    const urlKey = safe.url.replace(/\/+$/, '').toLowerCase();
    if (seenUrls.has(urlKey)) continue;
    seenUrls.add(urlKey);
    links.push({ label: fallback.label, url: safe.url, direct: false });
  }

  res.status(200).json({
    ok: true,
    title,
    type,
    links: links.slice(0, 6),
  });
}

async function startServer(): Promise<void> {
  const app = express();
  const isProd = process.env.NODE_ENV === 'production';

  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

    if (req.path.startsWith('/api/')) {
      res.setHeader('X-Frame-Options', 'DENY');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'",
      );
      res.setHeader('Cache-Control', 'no-store');
    } else if (isProd) {
      res.setHeader('X-Frame-Options', 'DENY');
      res.setHeader(
        'Content-Security-Policy',
        "base-uri 'self'; object-src 'none'; frame-ancestors 'none'",
      );
    } else {
      // Allow the AI Studio preview iframe in development while still locking base-uri and object-src
      res.setHeader(
        'Content-Security-Policy',
        "base-uri 'self'; object-src 'none'; frame-ancestors 'self' https://aistudio.google.com https://*.google.com",
      );
    }

    next();
  });

  app.use(express.json({ limit: '16kb' }));

  app.get('/api/cover-search', (req, res, next) => {
    void requireOwnerAuth(req, res, next);
  }, (req, res) => {
    void handleCoverSearch(req, res);
  });
  app.post('/api/cover-search', (req, res, next) => {
    void requireOwnerAuth(req, res, next);
  }, (req, res) => {
    void handleCoverSearch(req, res);
  });
  app.get('/api/description-search', (req, res, next) => {
    void requireOwnerAuth(req, res, next);
  }, (req, res) => {
    void handleDescriptionSearch(req, res);
  });
  app.post('/api/description-search', (req, res, next) => {
    void requireOwnerAuth(req, res, next);
  }, (req, res) => {
    void handleDescriptionSearch(req, res);
  });
  app.get('/api/auto-enrich', (req, res, next) => {
    void requireOwnerAuth(req, res, next);
  }, (req, res) => {
    void handleAutoEnrich(req, res);
  });
  app.post('/api/auto-enrich', (req, res, next) => {
    void requireOwnerAuth(req, res, next);
  }, (req, res) => {
    void handleAutoEnrich(req, res);
  });
  app.get('/api/where-to-read', (req, res) => {
    void handleWhereToReadLookup(req, res);
  });
  app.post('/api/where-to-read', (req, res) => {
    void handleWhereToReadLookup(req, res);
  });

  app.all('/api/*', (_req, res) => {
    res.status(404).json({ ok: false, error: 'API route not found' });
  });
  if (isProd) {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`ReadSpace server running on http://0.0.0.0:${port}`);
  });
}

void startServer();
