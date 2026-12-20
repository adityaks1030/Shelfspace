import Papa from 'papaparse';
import {
  LIMITS,
  normalizeGenreList,
  normalizeSingleGenre,
  parseGenres,
  sanitizeHttpUrl,
  type TitleRecord,
  type WhereToReadLink,
} from '../types/readspace';

export { normalizeGenreList, normalizeSingleGenre };

export interface BackfillRow {
  rowNumber: number;
  rawTitle: string;
  normalizedTitle: string;
  hasGenresColumn: boolean;
  genres: string[];
  cover_url: string | null;
  read_links: WhereToReadLink[];
  matchedTitle: TitleRecord | null;
}

export interface ActionCleanupCandidate {
  title: TitleRecord;
  currentGenres: string[];
  reason: string;
}

export interface FullGenreCleanupItem {
  title: TitleRecord;
  before: string[];
  after: string[];
  reasons: string[];
  removedAction: boolean;
  hadDuplicates: boolean;
  hadNormalization: boolean;
}

export interface FullGenreCleanupPlan {
  totalScanned: number;
  currentEmptyCount: number;
  items: FullGenreCleanupItem[];
  actionRemovedCount: number;
  dedupedCount: number;
  normalizedCount: number;
}

const ROMANCE_OR_NON_ACTION_HINT =
  /\b(love|romance|romantic|marriage|marry|dating|bride|fianc|husband|wife|crush|villainess|duke|empress|slice of life|school life|comedy|cooking|restaurant|music|idol|basketball|soccer|baseball|volleyball|detective|murder|mystery|drama|family|train|commut|bias|band|campus|office|coworker|childhood friend)\b/i;

const EXPLICIT_ACTION_CONTEXT =
  /\b(fight|fighting|battle|combat|war|dungeon|hunter|monster|sword|swordsman|assassin|martial|superpower|revenge|gate|system|level up|zombie|demon|kill|killing|weapon|gang|mafia|brawl|tournament|necromanc|tower|boss|raid|guild|soldier|military|spy|shoot|gun|boxing|action|supernatural combat|apocalypse|survive|survival|slayer|hunter's|quest|magic academy)\b/i;

const MANHWA_NON_ACTION_GENRES = new Set([
  'romance',
  'comedy',
  'slice of life',
  'school',
  'villainess',
]);

/**
 * Full one-time genre cleanup planner:
 * 1. Trims, deduplicates, and applies canonical capitalization to every genre.
 * 2. On manhwa/manhua titles pairing "Action" with Romance/Comedy/Slice of Life/School/Villainess,
 *    removes "Action" unless the title/description explicitly has action context.
 * 3. Flags standalone ["Action"] titles on non-action-hinted works so they can be reset to [].
 */
export function planFullGenreCleanup(titles: TitleRecord[]): FullGenreCleanupPlan {
  const items: FullGenreCleanupItem[] = [];
  let currentEmptyCount = 0;
  let actionRemovedCount = 0;
  let dedupedCount = 0;
  let normalizedCount = 0;

  for (const item of titles) {
    if (item.genres.length === 0) {
      currentEmptyCount += 1;
      continue;
    }

    const rawTrimmedCount = item.genres.filter((g) => g.trim().length > 0).length;
    const normalized = normalizeGenreList(item.genres);
    const hadDuplicates = normalized.length < rawTrimmedCount;
    const hadNormalization =
      item.genres.length !== normalized.length ||
      item.genres.some((g, idx) => g !== normalized[idx]);

    let after = [...normalized];
    const reasons: string[] = [];
    let removedAction = false;

    if (hadDuplicates) {
      reasons.push('Removed duplicate genre(s)');
    } else if (hadNormalization) {
      reasons.push('Normalized capitalization / alias');
    }

    const lowerSet = new Set(after.map((g) => g.toLowerCase()));
    const haystack = `${item.title} ${item.description ?? ''}`;
    const hasActionContext = EXPLICIT_ACTION_CONTEXT.test(haystack);
    const hasNonActionCue = ROMANCE_OR_NON_ACTION_HINT.test(haystack);
    const isManhwaOrManhua = item.type === 'manhwa' || item.type === 'manhua';
    const hasNonActionGenre = after.some((g) =>
      MANHWA_NON_ACTION_GENRES.has(g.toLowerCase()),
    );

    if (lowerSet.has('action')) {
      if (isManhwaOrManhua && hasNonActionGenre && !hasActionContext) {
        after = after.filter((g) => g.toLowerCase() !== 'action');
        removedAction = true;
        reasons.push(
          'Removed injected "Action" (non-action manhwa/manhua with no action context)',
        );
      } else if (after.length === 1 && hasNonActionCue && !hasActionContext) {
        after = [];
        removedAction = true;
        reasons.push('Removed standalone "Action" (non-action cues in title/synopsis)');
      } else if (after.length > 1 && hasNonActionGenre && hasNonActionCue && !hasActionContext) {
        after = after.filter((g) => g.toLowerCase() !== 'action');
        removedAction = true;
        reasons.push('Removed likely default "Action" alongside non-action genre');
      }
    }

    const changed =
      item.genres.length !== after.length ||
      item.genres.some((g, idx) => g !== after[idx]);

    if (changed) {
      if (removedAction) actionRemovedCount += 1;
      if (hadDuplicates) dedupedCount += 1;
      if (hadNormalization) normalizedCount += 1;
      items.push({
        title: item,
        before: item.genres,
        after,
        reasons,
        removedAction,
        hadDuplicates,
        hadNormalization,
      });
    }
  }

  items.sort((a, b) => {
    if (a.removedAction !== b.removedAction) return a.removedAction ? -1 : 1;
    return a.title.title.localeCompare(b.title.title);
  });

  return {
    totalScanned: titles.length,
    currentEmptyCount,
    items,
    actionRemovedCount,
    dedupedCount,
    normalizedCount,
  };
}

/**
 * Only normalizes casing/aliases on genres a title ALREADY has.
 * Never invents or defaults missing genres to "Action".
 */
export function planGenreCasingNormalization(
  titles: TitleRecord[],
): Array<{ title: TitleRecord; currentGenres: string[]; nextGenres: string[] }> {
  const changes: Array<{
    title: TitleRecord;
    currentGenres: string[];
    nextGenres: string[];
  }> = [];

  for (const item of titles) {
    if (item.genres.length === 0) continue;
    const nextGenres = normalizeGenreList(item.genres);
    const currentKey = item.genres.join('|');
    const nextKey = nextGenres.join('|');
    if (currentKey !== nextKey) {
      changes.push({ title: item, currentGenres: item.genres, nextGenres });
    }
  }

  return changes;
}

/**
 * Finds titles that appear to have received an incorrect auto-defaulted "Action" tag
 * (e.g. "Action" as the sole genre, or manhwa/romance-hinted entries with generic fallback pairs).
 */
export function findActionOnlyCleanupCandidates(
  titles: TitleRecord[],
  includeBroadFallbacks = false,
): ActionCleanupCandidate[] {
  const results: ActionCleanupCandidate[] = [];

  for (const item of titles) {
    if (item.genres.length === 0) continue;
    const lower = item.genres.map((g) => g.trim().toLowerCase());
    const haystack = `${item.title} ${item.description ?? ''}`;
    const hasNonActionHint = ROMANCE_OR_NON_ACTION_HINT.test(haystack);

    const isActionOnly = lower.length === 1 && lower[0] === 'action';
    const isGenericActionManhwa =
      includeBroadFallbacks &&
      item.type === 'manhwa' &&
      lower.length === 2 &&
      lower.includes('action') &&
      (lower.includes('fantasy') || lower.includes('drama'));
    const isGenericActionRomance =
      includeBroadFallbacks &&
      hasNonActionHint &&
      lower.includes('action') &&
      lower.length <= 2 &&
      (lower.includes('fantasy') || lower.includes('drama') || lower.length === 1);

    if (isActionOnly) {
      results.push({
        title: item,
        currentGenres: item.genres,
        reason:
          item.type === 'manhwa'
            ? 'Manhwa with "Action" as only genre'
            : hasNonActionHint
              ? 'Non-action / romance cues with "Action" only'
              : '"Action" is the only genre',
      });
    } else if (isGenericActionManhwa) {
      results.push({
        title: item,
        currentGenres: item.genres,
        reason: 'Likely fallback genres on manhwa (Action + Fantasy/Drama)',
      });
    } else if (isGenericActionRomance) {
      results.push({
        title: item,
        currentGenres: item.genres,
        reason: 'Non-action / romance cues with fallback Action tag',
      });
    }
  }

  return results.sort((a, b) => a.title.title.localeCompare(b.title.title));
}

function labelFromUrl(url: string): string {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '');
    const base = host.split('.')[0] || host;
    return base.charAt(0).toUpperCase() + base.slice(1);
  } catch {
    return 'Read';
  }
}

export function parseReadLinksField(raw: string): WhereToReadLink[] {
  if (!raw.trim()) return [];
  const entries = raw
    .split(/[;\n]/)
    .map((part) => part.trim())
    .filter(Boolean);

  const out: WhereToReadLink[] = [];
  const seenUrls = new Set<string>();

  for (const entry of entries) {
    let label = '';
    let urlRaw = '';

    if (entry.includes('|')) {
      const [l, u] = entry.split('|').map((p) => p.trim());
      label = l || '';
      urlRaw = u || '';
    } else if (entry.includes('::')) {
      const [l, u] = entry.split('::').map((p) => p.trim());
      label = l || '';
      urlRaw = u || '';
    } else {
      urlRaw = entry;
      label = labelFromUrl(entry);
    }

    const safeUrl = sanitizeHttpUrl(urlRaw);
    if (!safeUrl || seenUrls.has(safeUrl)) continue;
    seenUrls.add(safeUrl);
    out.push({
      label: (label || labelFromUrl(safeUrl)).slice(0, LIMITS.SUGGESTION_LABEL_MAX),
      url: safeUrl,
    });
    if (out.length >= LIMITS.LINKS_MAX) break;
  }

  return out;
}

function readCsvField(row: Record<string, unknown>, ...keys: string[]): {
  present: boolean;
  value: string;
} {
  const lower = new Map<string, unknown>();
  for (const [k, v] of Object.entries(row)) {
    lower.set(k.trim().toLowerCase(), v);
  }
  for (const key of keys) {
    if (lower.has(key)) {
      const val = lower.get(key);
      return {
        present: true,
        value: val !== undefined && val !== null ? String(val).trim() : '',
      };
    }
  }
  return { present: false, value: '' };
}

export function parseBackfillCsv(
  csvText: string,
  catalogTitles: TitleRecord[],
): BackfillRow[] {
  const byNormalized = new Map<string, TitleRecord>();
  for (const item of catalogTitles) {
    const key = item.title.trim().toLowerCase();
    if (!byNormalized.has(key)) byNormalized.set(key, item);
  }

  const parsed = Papa.parse<Record<string, unknown>>(csvText, {
    header: true,
    skipEmptyLines: 'greedy',
  });

  return (parsed.data || [])
    .map((row, idx) => {
      const titleField = readCsvField(row, 'title', 'name');
      const rawTitle = titleField.value;
      const normalizedTitle = rawTitle.trim().toLowerCase();
      const genresField = readCsvField(row, 'genres', 'genre');
      const coverField = readCsvField(row, 'cover_url', 'cover', 'image_url');
      const linksField = readCsvField(
        row,
        'read_links',
        'where_to_read',
        'links',
        'read_link',
      );

      return {
        rowNumber: idx + 2,
        rawTitle,
        normalizedTitle,
        hasGenresColumn: genresField.present,
        genres: genresField.value ? normalizeGenreList(parseGenres(genresField.value)) : [],
        cover_url: sanitizeHttpUrl(coverField.value),
        read_links: parseReadLinksField(linksField.value),
        matchedTitle: normalizedTitle ? (byNormalized.get(normalizedTitle) ?? null) : null,
      };
    })
    .filter((row) => Boolean(row.rawTitle));
}

export function buildBackfillTemplateCsv(titles: TitleRecord[]): string {
  const sample = titles.slice(0, 3);
  const lines = ['title,genres,cover_url,read_links'];
  if (sample.length === 0) {
    lines.push(
      '"One Piece","Adventure,Fantasy,Shonen","","MANGA Plus|https://mangaplus.shueisha.co.jp/"',
    );
  } else {
    for (const item of sample) {
      const g = item.genres.join(',');
      const safeTitle = item.title.replace(/"/g, '""');
      const safeCover = (item.cover_url ?? '').replace(/"/g, '""');
      const safeLinks = item.where_to_read
        .map((l) => `${l.label}|${l.url}`)
        .join(';')
        .replace(/"/g, '""');
      lines.push(`"${safeTitle}","${g}","${safeCover}","${safeLinks}"`);
    }
  }
  return lines.join('\n');
}
