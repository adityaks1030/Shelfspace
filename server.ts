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
  return (process.env.OWNER_UID ?? '').trim();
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

    const isAuthorized = ownerUid
      ? decoded.uid === ownerUid
      : decoded.email_verified === true &&
        typeof decoded.email === 'string' &&
        decoded.email.trim().toLowerCase() === ownerEmail;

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
  source: 'mangadex' | 'kitsu' | null;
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
      } else if (kitsuRes.error) {
        result = kitsuRes;
      } else if (mdRes.error) {
        result = mdRes;
      } else {
        const mdReason = mdRes.reason || 'MangaDex miss';
        const kitsuReason = kitsuRes.reason || 'Kitsu miss';
        result = {
          description: null,
          matchedTitle: kitsuRes.matchedTitle || mdRes.matchedTitle,
          source: null,
          error: null,
          reason: `${mdReason}; ${kitsuReason}`,
        };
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
