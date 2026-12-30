import { updateTitleMetadata } from './data';
import {
  LIMITS,
  sanitizeHttpUrl,
  type CharacterEntry,
  type TitleRecord,
} from '../types/readspace';

export interface CharacterCsvRowInput {
  rowNumber: number;
  title: string;
  characterName: string;
  role: string;
  description: string;
  imageUrl: string;
}

export interface CharacterCsvIssueRow {
  rowNumber: number;
  label: string;
  reason: string;
}

export interface CharacterCsvImportResult {
  addedCount: number;
  updatedCount: number;
  skippedCount: number;
  failedCount: number;
  skipped: CharacterCsvIssueRow[];
  failed: CharacterCsvIssueRow[];
  updatedCharactersByTitle: Record<string, CharacterEntry[]>;
}

export async function bulkBackfillCharactersFromCsv(params: {
  rows: CharacterCsvRowInput[];
  catalog: TitleRecord[];
  onProgress?: (done: number, total: number) => void;
}): Promise<CharacterCsvImportResult> {
  const { rows, catalog, onProgress } = params;

  const byLowerTitle = new Map<string, TitleRecord>();
  for (const item of catalog) {
    const key = (item.title || '').trim().toLowerCase();
    if (key && !byLowerTitle.has(key)) {
      byLowerTitle.set(key, item);
    }
  }

  let addedCount = 0;
  let updatedCount = 0;
  const skipped: CharacterCsvIssueRow[] = [];
  const failed: CharacterCsvIssueRow[] = [];

  // Stage merged character arrays per title so multiple CSV rows for the same title write once
  const stagedByTitleId = new Map<
    string,
    {
      title: TitleRecord;
      characters: CharacterEntry[];
      addedForTitle: number;
      updatedForTitle: number;
    }
  >();

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const trimmedTitle = row.title.trim();
    const trimmedName = row.characterName.trim().slice(0, 80);
    const trimmedRole = row.role.trim().slice(0, 40);
    const trimmedDesc = row.description.trim().slice(0, LIMITS.CHARACTER_DESC_MAX);
    const trimmedImg = row.imageUrl.trim();
    const label = trimmedTitle && trimmedName
      ? `${trimmedTitle} — ${trimmedName}`
      : trimmedTitle || trimmedName || '(empty row)';

    if (!trimmedTitle) {
      skipped.push({ rowNumber: row.rowNumber, label, reason: 'Missing title' });
      continue;
    }
    if (!trimmedName) {
      skipped.push({ rowNumber: row.rowNumber, label, reason: 'Missing character_name' });
      continue;
    }

    const match = byLowerTitle.get(trimmedTitle.toLowerCase());
    if (!match) {
      skipped.push({
        rowNumber: row.rowNumber,
        label,
        reason: 'No matching title found in catalog',
      });
      continue;
    }

    let cleanImg: string | null = null;
    if (trimmedImg) {
      cleanImg = sanitizeHttpUrl(trimmedImg);
      if (!cleanImg) {
        skipped.push({
          rowNumber: row.rowNumber,
          label,
          reason: 'Invalid image_url (must start with http:// or https://)',
        });
        continue;
      }
    }

    let bucket = stagedByTitleId.get(match.id);
    if (!bucket) {
      bucket = {
        title: match,
        characters: match.characters.map((c) => ({
          name: c.name,
          role: c.role ?? null,
          description: c.description ?? null,
          image_url: c.image_url ?? null,
        })),
        addedForTitle: 0,
        updatedForTitle: 0,
      };
      stagedByTitleId.set(match.id, bucket);
    }

    const normName = trimmedName.toLowerCase();
    const existingIdx = bucket.characters.findIndex(
      (c) => c.name.trim().toLowerCase() === normName,
    );

    if (existingIdx >= 0) {
      const existing = bucket.characters[existingIdx];
      const nextEntry: CharacterEntry = {
        name: existing.name,
        role: trimmedRole || existing.role || null,
        description: trimmedDesc || existing.description || null,
        image_url: cleanImg ?? existing.image_url ?? null,
      };

      const changed =
        nextEntry.role !== (existing.role ?? null) ||
        nextEntry.description !== (existing.description ?? null) ||
        nextEntry.image_url !== (existing.image_url ?? null);

      if (changed) {
        bucket.characters[existingIdx] = nextEntry;
        bucket.updatedForTitle += 1;
      } else {
        skipped.push({
          rowNumber: row.rowNumber,
          label,
          reason: 'No new character fields to update',
        });
      }
    } else {
      if (bucket.characters.length >= LIMITS.CHARACTERS_MAX) {
        skipped.push({
          rowNumber: row.rowNumber,
          label,
          reason: `Reached max limit of ${LIMITS.CHARACTERS_MAX} characters on this title`,
        });
        continue;
      }
      bucket.characters.push({
        name: trimmedName,
        role: trimmedRole || null,
        description: trimmedDesc || null,
        image_url: cleanImg,
      });
      bucket.addedForTitle += 1;
    }
  }

  const bucketsToSave = Array.from(stagedByTitleId.values()).filter(
    (b) => b.addedForTitle > 0 || b.updatedForTitle > 0,
  );
  const updatedCharactersByTitle: Record<string, CharacterEntry[]> = {};

  for (let i = 0; i < bucketsToSave.length; i++) {
    const bucket = bucketsToSave[i];
    try {
      await updateTitleMetadata(bucket.title.id, { characters: bucket.characters });
      updatedCharactersByTitle[bucket.title.id] = bucket.characters;
      addedCount += bucket.addedForTitle;
      updatedCount += bucket.updatedForTitle;
    } catch (err) {
      failed.push({
        rowNumber: 0,
        label: bucket.title.title,
        reason: err instanceof Error ? err.message : 'Failed to save characters in Firestore',
      });
    }
    onProgress?.(i + 1, bucketsToSave.length);
  }

  return {
    addedCount,
    updatedCount,
    skippedCount: skipped.length,
    failedCount: failed.length,
    skipped,
    failed,
    updatedCharactersByTitle,
  };
}
