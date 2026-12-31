import { updateTitleMetadata } from './data';
import {
  LIMITS,
  sanitizeHttpUrl,
  type TitleRecord,
  type TitleType,
  type WhereToReadLink,
} from '../types/readspace';

export interface WhereToReadCsvRowInput {
  rowNumber: number;
  title: string;
  label: string;
  url: string;
}

export interface WhereToReadCsvIssueRow {
  rowNumber: number;
  label: string;
  reason: string;
}

export interface WhereToReadCsvImportResult {
  addedCount: number;
  skippedCount: number;
  failedCount: number;
  skipped: WhereToReadCsvIssueRow[];
  failed: WhereToReadCsvIssueRow[];
  updatedLinksByTitle: Record<string, WhereToReadLink[]>;
}

export interface OfficialLinkSuggestion extends WhereToReadLink {
  direct: boolean;
}

export function normalizeUrlForDedup(rawUrl: string): string {
  const cleaned = sanitizeHttpUrl(rawUrl) ?? rawUrl.trim();
  return cleaned.replace(/\/+$/, '').toLowerCase();
}

export function normalizeTitleForMatching(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function getPrimaryTitleKey(raw: string): string {
  const primary = raw.split(/:\s+|\s*[\u2014\u2013]\s*|\s+-\s*|\(/)[0] ?? raw;
  return normalizeTitleForMatching(primary);
}

export function buildCatalogTitleMatcher(catalog: TitleRecord[]) {
  const exactLowerMap = new Map<string, TitleRecord>();
  const normalizedMap = new Map<string, TitleRecord>();
  const primaryMap = new Map<string, TitleRecord[]>();
  const normalizedEntries: Array<{ norm: string; primary: string; record: TitleRecord }> = [];

  for (const item of catalog) {
    const raw = (item.title || '').trim();
    if (!raw) continue;
    const lower = raw.toLowerCase();
    if (!exactLowerMap.has(lower)) exactLowerMap.set(lower, item);

    const norm = normalizeTitleForMatching(raw);
    if (norm && !normalizedMap.has(norm)) normalizedMap.set(norm, item);

    const primary = getPrimaryTitleKey(raw);
    if (primary) {
      const list = primaryMap.get(primary) ?? [];
      list.push(item);
      primaryMap.set(primary, list);
    }

    normalizedEntries.push({ norm, primary, record: item });
  }

  return function matchTitle(queryTitle: string): TitleRecord | null {
    const trimmed = queryTitle.trim();
    if (!trimmed) return null;

    // 1. Exact lowercase match
    const exact = exactLowerMap.get(trimmed.toLowerCase());
    if (exact) return exact;

    // 2. Punctuation/diacritic-stripped full title match
    const norm = normalizeTitleForMatching(trimmed);
    if (norm) {
      const normHit = normalizedMap.get(norm);
      if (normHit) return normHit;
    }

    // 3. Subtitle-stripped primary title match (e.g. "Re:ZERO -Starting Life-" -> "re zero")
    const primary = getPrimaryTitleKey(trimmed);
    if (primary && primary.length >= 4) {
      const directPrimary = normalizedMap.get(primary);
      if (directPrimary) return directPrimary;

      const primaryHits = primaryMap.get(primary);
      if (primaryHits && primaryHits.length === 1) {
        return primaryHits[0];
      }
      // If multiple entries share a primary key, prefer the one with best normalized overlap
      if (primaryHits && primaryHits.length > 1 && norm) {
        const prefixHit = primaryHits.find(
          (t) =>
            normalizeTitleForMatching(t.title).startsWith(norm) ||
            norm.startsWith(normalizeTitleForMatching(t.title)),
        );
        if (prefixHit) return prefixHit;
      }
    }

    // 4. Strong prefix match when normalized query is >= 8 chars
    if (norm.length >= 8) {
      const prefixMatches = normalizedEntries.filter(
        (e) =>
          e.norm.length >= 6 &&
          (e.norm.startsWith(norm) || norm.startsWith(e.norm)),
      );
      if (prefixMatches.length === 1) return prefixMatches[0].record;
    }

    return null;
  };
}

export function mergeWhereToReadLinks(
  existing: WhereToReadLink[],
  incoming: WhereToReadLink[],
): { merged: WhereToReadLink[]; added: number } {
  const merged: WhereToReadLink[] = existing
    .map((l) => {
      const safe = sanitizeHttpUrl(l.url);
      const label = l.label.trim().slice(0, LIMITS.SUGGESTION_LABEL_MAX);
      return safe && label ? { label, url: safe } : null;
    })
    .filter((l): l is WhereToReadLink => Boolean(l));

  const seenUrls = new Set(merged.map((l) => normalizeUrlForDedup(l.url)));
  let added = 0;

  for (const raw of incoming) {
    if (merged.length >= LIMITS.LINKS_MAX) break;
    const safeUrl = sanitizeHttpUrl(raw.url);
    const label = raw.label.trim().slice(0, LIMITS.SUGGESTION_LABEL_MAX);
    if (!safeUrl || !label) continue;
    const key = normalizeUrlForDedup(safeUrl);
    if (seenUrls.has(key)) continue;
    seenUrls.add(key);
    merged.push({ label, url: safeUrl });
    added += 1;
  }

  return { merged, added };
}

export async function fetchOfficialWhereToReadLinks(
  title: string,
  type: TitleType | null | undefined,
  signal?: AbortSignal,
): Promise<OfficialLinkSuggestion[]> {
  const params = new URLSearchParams({
    title: title.trim(),
    type: type ?? 'manga',
  });
  const res = await fetch(`/api/where-to-read?${params.toString()}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
  });

  let json: {
    ok?: boolean;
    links?: Array<{ label?: string; url?: string; direct?: boolean }>;
    error?: string;
  } | null = null;
  try {
    json = (await res.json()) as {
      ok?: boolean;
      links?: Array<{ label?: string; url?: string; direct?: boolean }>;
      error?: string;
    };
  } catch {
    json = null;
  }

  if (!res.ok || !json || json.ok !== true) {
    throw new Error(json?.error || `HTTP ${res.status}: Failed to fetch official links`);
  }

  const rawLinks = Array.isArray(json.links) ? json.links : [];
  const out: OfficialLinkSuggestion[] = [];
  for (const item of rawLinks) {
    if (typeof item?.label !== 'string' || typeof item?.url !== 'string') continue;
    const safeUrl = sanitizeHttpUrl(item.url);
    const label = item.label.trim().slice(0, LIMITS.SUGGESTION_LABEL_MAX);
    if (!safeUrl || !label) continue;
    out.push({ label, url: safeUrl, direct: Boolean(item.direct) });
  }
  return out;
}

export async function bulkBackfillWhereToReadFromCsv(params: {
  rows: WhereToReadCsvRowInput[];
  catalog: TitleRecord[];
  onProgress?: (done: number, total: number) => void;
}): Promise<WhereToReadCsvImportResult> {
  const { rows, catalog, onProgress } = params;
  const matchTitle = buildCatalogTitleMatcher(catalog);

  let addedCount = 0;
  const skipped: WhereToReadCsvIssueRow[] = [];
  const failed: WhereToReadCsvIssueRow[] = [];

  // Stage merged link arrays per title so multiple CSV rows for the same title write once
  const stagedByTitleId = new Map<
    string,
    {
      title: TitleRecord;
      links: WhereToReadLink[];
      seenUrls: Set<string>;
      addedForTitle: number;
    }
  >();

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const trimmedTitle = row.title.trim();
    const trimmedLabel = row.label.trim().slice(0, LIMITS.SUGGESTION_LABEL_MAX);
    const trimmedUrl = row.url.trim();
    const issueLabel =
      trimmedTitle && trimmedLabel
        ? `${trimmedTitle} — ${trimmedLabel}`
        : trimmedTitle || trimmedLabel || trimmedUrl || '(empty row)';

    if (!trimmedTitle) {
      skipped.push({ rowNumber: row.rowNumber, label: issueLabel, reason: 'Missing title' });
      continue;
    }
    if (!trimmedLabel) {
      skipped.push({ rowNumber: row.rowNumber, label: issueLabel, reason: 'Missing label' });
      continue;
    }
    if (!trimmedUrl) {
      skipped.push({ rowNumber: row.rowNumber, label: issueLabel, reason: 'Missing url' });
      continue;
    }

    const cleanUrl = sanitizeHttpUrl(trimmedUrl);
    if (!cleanUrl) {
      skipped.push({
        rowNumber: row.rowNumber,
        label: issueLabel,
        reason: 'Invalid url (must start with http:// or https://)',
      });
      continue;
    }

    const match = matchTitle(trimmedTitle);
    if (!match) {
      skipped.push({
        rowNumber: row.rowNumber,
        label: issueLabel,
        reason: 'No matching title found in catalog',
      });
      continue;
    }

    let bucket = stagedByTitleId.get(match.id);
    if (!bucket) {
      const initialLinks: WhereToReadLink[] = match.where_to_read
        .map((l) => {
          const safe = sanitizeHttpUrl(l.url);
          return safe ? { label: l.label.trim().slice(0, LIMITS.SUGGESTION_LABEL_MAX), url: safe } : null;
        })
        .filter((l): l is WhereToReadLink => Boolean(l && l.label));
      const seenUrls = new Set(initialLinks.map((l) => normalizeUrlForDedup(l.url)));
      bucket = {
        title: match,
        links: initialLinks,
        seenUrls,
        addedForTitle: 0,
      };
      stagedByTitleId.set(match.id, bucket);
    }

    const dedupKey = normalizeUrlForDedup(cleanUrl);
    if (bucket.seenUrls.has(dedupKey)) {
      skipped.push({
        rowNumber: row.rowNumber,
        label: issueLabel,
        reason: 'Duplicate URL (already on this title)',
      });
      continue;
    }

    if (bucket.links.length >= LIMITS.LINKS_MAX) {
      skipped.push({
        rowNumber: row.rowNumber,
        label: issueLabel,
        reason: `Reached max limit of ${LIMITS.LINKS_MAX} links on this title`,
      });
      continue;
    }

    bucket.links.push({ label: trimmedLabel, url: cleanUrl });
    bucket.seenUrls.add(dedupKey);
    bucket.addedForTitle += 1;
  }

  const bucketsToSave = Array.from(stagedByTitleId.values()).filter(
    (b) => b.addedForTitle > 0,
  );
  const updatedLinksByTitle: Record<string, WhereToReadLink[]> = {};

  for (let i = 0; i < bucketsToSave.length; i++) {
    const bucket = bucketsToSave[i];
    try {
      await updateTitleMetadata(bucket.title.id, { where_to_read: bucket.links });
      updatedLinksByTitle[bucket.title.id] = bucket.links;
      addedCount += bucket.addedForTitle;
    } catch (err) {
      failed.push({
        rowNumber: 0,
        label: bucket.title.title,
        reason: err instanceof Error ? err.message : 'Failed to save links in Firestore',
      });
    }
    onProgress?.(i + 1, bucketsToSave.length);
  }

  return {
    addedCount,
    skippedCount: skipped.length,
    failedCount: failed.length,
    skipped,
    failed,
    updatedLinksByTitle,
  };
}
