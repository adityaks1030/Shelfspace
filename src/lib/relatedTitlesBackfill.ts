import { updateTitleMetadata } from './data';
import { buildCatalogTitleMatcher } from './whereToReadBackfill';
import {
  getReciprocalRelation,
  LIMITS,
  normalizeRelatedTitleRelation,
  type RelatedTitleEntry,
  type RelatedTitleRelation,
  type TitleRecord,
} from '../types/readspace';

export interface RelatedTitlesCsvRowInput {
  rowNumber: number;
  sourceTitle: string;
  relatedTitle: string;
  relation: string;
}

export interface RelatedTitlesCsvIssueRow {
  rowNumber: number;
  label: string;
  reason: string;
}

export interface RelatedTitlesCsvImportResult {
  addedCount: number;
  updatedCount: number;
  reciprocalCount: number;
  skippedCount: number;
  failedCount: number;
  skipped: RelatedTitlesCsvIssueRow[];
  failed: RelatedTitlesCsvIssueRow[];
  updatedByTitle: Record<string, { related_titles: RelatedTitleEntry[]; related_title_ids: string[] }>;
}

/**
 * Merges legacy `related_title_ids` with typed `related_titles` so older links remain visible.
 */
export function getEffectiveRelatedEntries(
  title: Pick<TitleRecord, 'id' | 'related_title_ids' | 'related_titles'>,
  titleLookup?: Map<string, TitleRecord>,
): RelatedTitleEntry[] {
  const seen = new Set<string>();
  const out: RelatedTitleEntry[] = [];

  for (const entry of title.related_titles ?? []) {
    if (!entry.title_id || entry.title_id === title.id || seen.has(entry.title_id)) continue;
    seen.add(entry.title_id);
    out.push({
      title_id: entry.title_id,
      title_name: entry.title_name || titleLookup?.get(entry.title_id)?.title || entry.title_id,
      relation: normalizeRelatedTitleRelation(entry.relation),
    });
    if (out.length >= LIMITS.RELATED_MAX) return out;
  }

  for (const legacyId of title.related_title_ids ?? []) {
    if (!legacyId || legacyId === title.id || seen.has(legacyId)) continue;
    seen.add(legacyId);
    const resolved = titleLookup?.get(legacyId);
    out.push({
      title_id: legacyId,
      title_name: resolved?.title || legacyId,
      relation: 'other',
    });
    if (out.length >= LIMITS.RELATED_MAX) break;
  }

  return out;
}

export async function bulkBackfillRelatedTitlesFromCsv(params: {
  rows: RelatedTitlesCsvRowInput[];
  catalog: TitleRecord[];
  addReciprocal: boolean;
  onProgress?: (done: number, total: number) => void;
}): Promise<RelatedTitlesCsvImportResult> {
  const { rows, catalog, addReciprocal, onProgress } = params;
  const matchTitle = buildCatalogTitleMatcher(catalog);
  const byId = new Map<string, TitleRecord>(catalog.map((t) => [t.id, t]));

  let addedCount = 0;
  let updatedCount = 0;
  let reciprocalCount = 0;
  const skipped: RelatedTitlesCsvIssueRow[] = [];
  const failed: RelatedTitlesCsvIssueRow[] = [];

  const stagedByTitleId = new Map<
    string,
    {
      title: TitleRecord;
      entries: RelatedTitleEntry[];
      addedForTitle: number;
      updatedForTitle: number;
      reciprocalForTitle: number;
    }
  >();

  const getBucket = (target: TitleRecord) => {
    let bucket = stagedByTitleId.get(target.id);
    if (!bucket) {
      bucket = {
        title: target,
        entries: getEffectiveRelatedEntries(target, byId),
        addedForTitle: 0,
        updatedForTitle: 0,
        reciprocalForTitle: 0,
      };
      stagedByTitleId.set(target.id, bucket);
    }
    return bucket;
  };

  const applyLink = (
    owner: TitleRecord,
    linked: TitleRecord,
    relation: RelatedTitleRelation,
    isReciprocal: boolean,
  ): 'added' | 'updated' | 'unchanged' | 'limit' => {
    const bucket = getBucket(owner);
    const idx = bucket.entries.findIndex((e) => e.title_id === linked.id);
    if (idx >= 0) {
      const existing = bucket.entries[idx];
      if (existing.relation === relation && existing.title_name === linked.title) {
        return 'unchanged';
      }
      bucket.entries[idx] = {
        title_id: linked.id,
        title_name: linked.title,
        relation,
      };
      if (isReciprocal) bucket.reciprocalForTitle += 1;
      else bucket.updatedForTitle += 1;
      return 'updated';
    }
    if (bucket.entries.length >= LIMITS.RELATED_MAX) {
      return 'limit';
    }
    bucket.entries.push({
      title_id: linked.id,
      title_name: linked.title,
      relation,
    });
    if (isReciprocal) bucket.reciprocalForTitle += 1;
    else bucket.addedForTitle += 1;
    return 'added';
  };

  for (const row of rows) {
    const rawSource = row.sourceTitle.trim();
    const rawRelated = row.relatedTitle.trim();
    const label = rawSource && rawRelated
      ? `${rawSource} → ${rawRelated}`
      : rawSource || rawRelated || '(empty row)';

    if (!rawSource) {
      skipped.push({ rowNumber: row.rowNumber, label, reason: 'Missing source_title' });
      continue;
    }
    if (!rawRelated) {
      skipped.push({ rowNumber: row.rowNumber, label, reason: 'Missing related_title' });
      continue;
    }

    const sourceMatch = matchTitle(rawSource);
    if (!sourceMatch) {
      skipped.push({
        rowNumber: row.rowNumber,
        label,
        reason: `No matching source_title found: "${rawSource}"`,
      });
      continue;
    }

    const relatedMatch = matchTitle(rawRelated);
    if (!relatedMatch) {
      skipped.push({
        rowNumber: row.rowNumber,
        label,
        reason: `No matching related_title found: "${rawRelated}"`,
      });
      continue;
    }

    if (sourceMatch.id === relatedMatch.id) {
      skipped.push({
        rowNumber: row.rowNumber,
        label,
        reason: 'Source and related title resolve to the same entry',
      });
      continue;
    }

    const relation = normalizeRelatedTitleRelation(row.relation);
    const outcome = applyLink(sourceMatch, relatedMatch, relation, false);

    let recipOutcome: 'added' | 'updated' | 'unchanged' | 'limit' | null = null;
    if (addReciprocal) {
      recipOutcome = applyLink(
        relatedMatch,
        sourceMatch,
        getReciprocalRelation(relation),
        true,
      );
    }

    if (outcome === 'limit') {
      skipped.push({
        rowNumber: row.rowNumber,
        label,
        reason: `Reached max limit of ${LIMITS.RELATED_MAX} related titles on "${sourceMatch.title}"`,
      });
    } else if (outcome === 'unchanged' && (!addReciprocal || recipOutcome === 'unchanged')) {
      skipped.push({
        rowNumber: row.rowNumber,
        label,
        reason: 'Link with same relation already exists',
      });
    }
  }

  const bucketsToSave = Array.from(stagedByTitleId.values()).filter(
    (b) => b.addedForTitle > 0 || b.updatedForTitle > 0 || b.reciprocalForTitle > 0,
  );
  const updatedByTitle: RelatedTitlesCsvImportResult['updatedByTitle'] = {};

  for (let i = 0; i < bucketsToSave.length; i++) {
    const bucket = bucketsToSave[i];
    try {
      await updateTitleMetadata(bucket.title.id, { related_titles: bucket.entries });
      updatedByTitle[bucket.title.id] = {
        related_titles: bucket.entries,
        related_title_ids: bucket.entries.map((e) => e.title_id),
      };
      addedCount += bucket.addedForTitle;
      updatedCount += bucket.updatedForTitle;
      reciprocalCount += bucket.reciprocalForTitle;
    } catch (err) {
      failed.push({
        rowNumber: 0,
        label: bucket.title.title,
        reason: err instanceof Error ? err.message : 'Failed to save related titles in Firestore',
      });
    }
    onProgress?.(i + 1, bucketsToSave.length);
  }

  return {
    addedCount,
    updatedCount,
    reciprocalCount,
    skippedCount: skipped.length,
    failedCount: failed.length,
    skipped,
    failed,
    updatedByTitle,
  };
}
