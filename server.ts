import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const USER_AGENT = 'ReadSpace/1.0 (cover-backfill)';
const UPSTREAM_TIMEOUT_MS = 10_000;
const MAX_SEARCH_LENGTH = 200;

type NormalizedMediaType = 'manga' | 'manhwa' | 'manhua' | 'comic' | 'novel';
type CoverSource = 'mangadex' | 'openlibrary' | 'googlebooks';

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
): Promise<FetchResult<T>> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, UPSTREAM_TIMEOUT_MS);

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
          error: `Timeout contacting ${provider} after ${UPSTREAM_TIMEOUT_MS / 1000}s`,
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

interface MangaDexRelationship {
  id?: string;
  type?: string;
  attributes?: {
    fileName?: string;
  };
}

interface MangaDexMangaItem {
  id?: string;
  attributes?: {
    title?: Record<string, string>;
    altTitles?: Array<Record<string, string>>;
    originalLanguage?: string | null;
  };
  relationships?: MangaDexRelationship[];
}

interface MangaDexSearchResponse {
  data?: MangaDexMangaItem[];
}

interface MangaDexCoverListResponse {
  data?: Array<{
    attributes?: {
      fileName?: string;
    };
  }>;
}

function collectMangaDexTitles(item: MangaDexMangaItem): string[] {
  const out: string[] = [];
  if (item.attributes?.title && typeof item.attributes.title === 'object') {
    for (const v of Object.values(item.attributes.title)) {
      if (typeof v === 'string' && v.trim()) out.push(v.trim());
    }
  }
  if (Array.isArray(item.attributes?.altTitles)) {
    for (const obj of item.attributes.altTitles) {
      if (!obj || typeof obj !== 'object') continue;
      for (const v of Object.values(obj)) {
        if (typeof v === 'string' && v.trim()) out.push(v.trim());
      }
    }
  }
  return out;
}

function pickMangaDexDisplayTitle(item: MangaDexMangaItem, fallback: string): string {
  const titleObj = item.attributes?.title;
  if (!titleObj || typeof titleObj !== 'object') return fallback;
  return (
    titleObj.en ||
    titleObj['ja-ro'] ||
    titleObj['ko-ro'] ||
    Object.values(titleObj)[0] ||
    fallback
  );
}

function matchesExpectedOriginalLanguage(
  type: NormalizedMediaType,
  origLang: string | null | undefined,
): boolean {
  if (!origLang) return false;
  const lc = origLang.trim().toLowerCase();
  if (type === 'manga') return lc === 'ja' || lc === 'jp';
  if (type === 'manhwa') return lc === 'ko';
  if (type === 'manhua') return lc === 'zh' || lc === 'zh-hk' || lc === 'zh-ro';
  if (type === 'comic') return lc === 'en';
  return false;
}

function scoreMangaDexCandidate(
  search: string,
  type: NormalizedMediaType,
  item: MangaDexMangaItem,
): number {
  const normSearch = normalizeTitleForStrictMatch(search);
  const allTitles = collectMangaDexTitles(item);
  const primaryTitle = item.attributes?.title
    ? Object.values(item.attributes.title).filter((v): v is string => typeof v === 'string' && Boolean(v.trim()))
    : [];

  let bestTitleScore = 0;
  for (const raw of allTitles) {
    const normCand = normalizeTitleForStrictMatch(raw);
    if (!normCand) continue;
    const isPrimary = primaryTitle.includes(raw);
    if (normCand === normSearch) {
      bestTitleScore = Math.max(bestTitleScore, isPrimary ? 110 : 100);
    } else if (normCand.startsWith(normSearch) || normSearch.startsWith(normCand)) {
      bestTitleScore = Math.max(bestTitleScore, isPrimary ? 45 : 40);
    } else if (` ${normCand} `.includes(` ${normSearch} `) || normCand.includes(normSearch)) {
      bestTitleScore = Math.max(bestTitleScore, isPrimary ? 25 : 20);
    }
  }

  let bonus = 0;
  if (matchesExpectedOriginalLanguage(type, item.attributes?.originalLanguage)) {
    bonus += 15;
  }
  const rels = Array.isArray(item.relationships) ? item.relationships : [];
  if (rels.some((r) => r?.type === 'cover_art' && typeof r.attributes?.fileName === 'string' && r.attributes.fileName.trim())) {
    bonus += 5;
  }
  return bestTitleScore + bonus;
}

async function searchMangaDexCover(
  search: string,
  type: NormalizedMediaType,
): Promise<{ hit: CoverSearchHit | null; error: UpstreamError | null; reason?: string }> {
  const encoded = encodeURIComponent(search);
  const url = `https://api.mangadex.org/manga?title=${encoded}&limit=5&includes[]=cover_art`;

  const result = await fetchJsonWithTimeout<MangaDexSearchResponse>(url, 'MangaDex');
  if (result.error) {
    return { hit: null, error: result.error };
  }

  const list = Array.isArray(result.data?.data)
    ? result.data.data.filter((item) => typeof item?.id === 'string' && item.id.trim().length > 0)
    : [];

  if (list.length === 0) {
    return { hit: null, error: null, reason: 'No matching manga found on MangaDex' };
  }

  const ranked = [...list].sort(
    (a, b) => scoreMangaDexCandidate(search, type, b) - scoreMangaDexCandidate(search, type, a),
  );
  const best = ranked[0];
  const mangaId = best.id!.trim();

  const rels = Array.isArray(best.relationships) ? best.relationships : [];
  const coverRel = rels.find((r) => r?.type === 'cover_art');

  let fileName =
    typeof coverRel?.attributes?.fileName === 'string'
      ? coverRel.attributes.fileName.trim()
      : '';

  // Fallback per spec: query /cover?manga[]={mangaId}&limit=1 if relationship/fileName missing
  if (!fileName) {
    const coverListRes = await fetchJsonWithTimeout<MangaDexCoverListResponse>(
      `https://api.mangadex.org/cover?manga[]=${encodeURIComponent(mangaId)}&limit=1`,
      'MangaDex',
    );
    if (coverListRes.error) {
      return { hit: null, error: coverListRes.error };
    }
    const firstCover = Array.isArray(coverListRes.data?.data) ? coverListRes.data.data[0] : undefined;
    fileName =
      typeof firstCover?.attributes?.fileName === 'string'
        ? firstCover.attributes.fileName.trim()
        : '';
  }

  if (!fileName) {
    return { hit: null, error: null, reason: 'MangaDex cover_art missing fileName' };
  }

  const coverUrl = sanitizeImageUrl(
    `https://uploads.mangadex.org/covers/${encodeURIComponent(mangaId)}/${encodeURIComponent(fileName)}.512.jpg`,
    true,
  );
  if (!coverUrl) {
    return { hit: null, error: null, reason: 'Invalid MangaDex cover URL' };
  }

  return {
    hit: {
      url: coverUrl,
      source: 'mangadex',
      matchedTitle: pickMangaDexDisplayTitle(best, search),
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
      if (!coverUrl) continue;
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
    if (!cleanThumb) continue;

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
      : await searchMangaDexCover(params.search, params.type);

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
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));

  app.get('/api/cover-search', (req, res) => {
    void handleCoverSearch(req, res);
  });
  app.post('/api/cover-search', (req, res) => {
    void handleCoverSearch(req, res);
  });

  app.all('/api/*', (_req, res) => {
    res.status(404).json({ ok: false, error: 'API route not found' });
  });

  const isProd = process.env.NODE_ENV === 'production';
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
