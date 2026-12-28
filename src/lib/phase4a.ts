import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  ADAPTATION_STATUSES,
  ADAPTATION_TYPES,
  CALENDAR_EVENT_TYPES,
  LIMITS,
  type AdaptationRecord,
  type AdaptationSubmissionStatus,
  type AdaptationType,
  type CalendarEventRecord,
  type CalendarEventType,
  type TitleRecord,
} from '../types/readspace';

function toDate(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Timestamp) return value.toDate();
  if (value instanceof Date) return value;
  if (typeof value === 'object' && value !== null && 'toDate' in value) {
    const fn = (value as { toDate?: () => Date }).toDate;
    if (typeof fn === 'function') return fn();
  }
  return null;
}

function mapAdaptationDoc(id: string, data: Record<string, unknown>): AdaptationRecord {
  const typeRaw = String(data.adaptationType ?? 'anime');
  const adaptationType: AdaptationType = (ADAPTATION_TYPES as string[]).includes(typeRaw)
    ? (typeRaw as AdaptationType)
    : 'other';
  const statusRaw = String(data.status ?? 'announced');
  const status: AdaptationSubmissionStatus = (ADAPTATION_STATUSES as string[]).includes(
    statusRaw,
  )
    ? (statusRaw as AdaptationSubmissionStatus)
    : 'announced';

  return {
    id,
    sourceTitleId: String(data.sourceTitleId ?? ''),
    sourceTitleName: String(data.sourceTitleName ?? ''),
    adaptedTitleName: String(data.adaptedTitleName ?? ''),
    adaptationType,
    status,
    releaseDate:
      typeof data.releaseDate === 'string' && data.releaseDate.trim()
        ? data.releaseDate.trim().slice(0, 60)
        : null,
    studioOrProducer:
      typeof data.studioOrProducer === 'string' && data.studioOrProducer.trim()
        ? data.studioOrProducer.trim().slice(0, 120)
        : null,
    notes:
      typeof data.notes === 'string' && data.notes.trim()
        ? data.notes.trim().slice(0, 1000)
        : null,
    submittedBy: String(data.submittedBy ?? ''),
    approved: data.approved === true,
    createdAt: toDate(data.createdAt),
  };
}

function mapCalendarEventDoc(id: string, data: Record<string, unknown>): CalendarEventRecord {
  const typeRaw = String(data.eventType ?? 'chapter');
  const eventType: CalendarEventType = (CALENDAR_EVENT_TYPES as string[]).includes(typeRaw)
    ? (typeRaw as CalendarEventType)
    : 'chapter';

  return {
    id,
    titleId: String(data.titleId ?? ''),
    titleName: String(data.titleName ?? ''),
    eventType,
    eventDate: String(data.eventDate ?? '').slice(0, 40),
    description:
      typeof data.description === 'string' && data.description.trim()
        ? data.description.trim().slice(0, 600)
        : null,
    submittedBy: String(data.submittedBy ?? ''),
    approved: data.approved === true,
    createdAt: toDate(data.createdAt),
  };
}

// =====================================================================
// Adaptations CRUD
// =====================================================================

export async function listApprovedAdaptations(): Promise<AdaptationRecord[]> {
  const path = 'adaptations';
  try {
    const q = query(collection(db, path), where('approved', '==', true), limit(250));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapAdaptationDoc(d.id, d.data()))
      .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function listPendingAdaptations(): Promise<AdaptationRecord[]> {
  const path = 'adaptations';
  try {
    const q = query(collection(db, path), where('approved', '==', false), limit(150));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapAdaptationDoc(d.id, d.data()))
      .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function listAllAdaptationsForAdmin(): Promise<AdaptationRecord[]> {
  const path = 'adaptations';
  try {
    const q = query(collection(db, path), limit(500));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapAdaptationDoc(d.id, d.data()))
      .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function listAdaptationsForTitle(titleId: string): Promise<AdaptationRecord[]> {
  const path = 'adaptations';
  try {
    const q = query(
      collection(db, path),
      where('approved', '==', true),
      where('sourceTitleId', '==', titleId),
      limit(20),
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapAdaptationDoc(d.id, d.data()))
      .sort((a, b) => {
        const order: Record<AdaptationSubmissionStatus, number> = {
          released: 0,
          upcoming: 1,
          announced: 2,
          rumor: 3,
        };
        return order[a.status] - order[b.status];
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function submitAdaptation(input: {
  sourceTitleId: string;
  sourceTitleName: string;
  adaptedTitleName: string;
  adaptationType: AdaptationType;
  status: AdaptationSubmissionStatus;
  releaseDate?: string | null;
  studioOrProducer?: string | null;
  notes?: string | null;
  submittedBy: string;
}): Promise<AdaptationRecord> {
  const path = 'adaptations';
  const sourceTitleName = input.sourceTitleName.trim().slice(0, LIMITS.TITLE_MAX);
  const adaptedTitleName = input.adaptedTitleName.trim().slice(0, LIMITS.TITLE_MAX);
  if (!input.sourceTitleId || !sourceTitleName) {
    throw new Error('Please choose a source title.');
  }
  if (!adaptedTitleName) {
    throw new Error('Please enter the adapted title name.');
  }

  const ref = doc(collection(db, path));
  const payload = {
    sourceTitleId: input.sourceTitleId,
    sourceTitleName,
    adaptedTitleName,
    adaptationType: input.adaptationType,
    status: input.status,
    releaseDate: input.releaseDate?.trim().slice(0, 60) || null,
    studioOrProducer: input.studioOrProducer?.trim().slice(0, 120) || null,
    notes: input.notes?.trim().slice(0, 1000) || null,
    submittedBy: input.submittedBy,
    approved: false,
    createdAt: serverTimestamp(),
  };

  try {
    await setDoc(ref, payload);
    return mapAdaptationDoc(ref.id, { ...payload, createdAt: new Date() });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function approveAdaptation(adaptation: AdaptationRecord): Promise<void> {
  const batch = writeBatch(db);
  batch.update(doc(db, 'adaptations', adaptation.id), { approved: true });
  // Keep source title summary fields in sync for quick detail page display
  batch.update(doc(db, 'titles', adaptation.sourceTitleId), {
    adaptationStatus: adaptation.status,
    adaptationType: adaptation.adaptationType,
    adaptationNote: (
      adaptation.notes ||
      [adaptation.adaptedTitleName, adaptation.studioOrProducer, adaptation.releaseDate]
        .filter(Boolean)
        .join(' · ')
    ).slice(0, 500) || null,
  });

  try {
    await batch.commit();
    const { notifyTitleFollowers } = await import('./phase4b');
    void notifyTitleFollowers({
      titleId: adaptation.sourceTitleId,
      titleName: adaptation.sourceTitleName,
      updateTitle: `Adaptation update: ${adaptation.sourceTitleName}`,
      message: `${adaptation.adaptedTitleName} (${adaptation.adaptationType}) is now ${adaptation.status}${adaptation.releaseDate ? ` · ${adaptation.releaseDate}` : ''}.`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'adaptations');
  }
}

export async function rejectAdaptation(adaptationId: string): Promise<void> {
  const path = `adaptations/${adaptationId}`;
  try {
    await deleteDoc(doc(db, 'adaptations', adaptationId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function extractAdaptationReleaseYear(releaseDate: string | null): number | null {
  if (!releaseDate) return null;
  const cleaned = releaseDate.trim().toLowerCase();
  if (
    !cleaned ||
    cleaned === 'tba' ||
    cleaned === 'tbd' ||
    cleaned === 'unannounced' ||
    cleaned === 'unknown' ||
    cleaned === 'n/a' ||
    cleaned === '-'
  ) {
    return null;
  }
  const leading = releaseDate.trim().match(/^(\d{4})/);
  if (leading) return Number(leading[1]);
  const anywhere = releaseDate.trim().match(/\b(19\d{2}|20\d{2}|21\d{2})\b/);
  return anywhere ? Number(anywhere[1]) : null;
}

export function isPre2027ReleaseDate(releaseDate: string | null): boolean {
  const year = extractAdaptationReleaseYear(releaseDate);
  return year !== null && year < 2027;
}

export interface CleanupPre2027Result {
  deletedCount: number;
  remainingCount: number;
  deletedByYear: Record<string, number>;
}

/**
 * Deletes every document in the `adaptations` collection (approved or pending)
 * whose releaseDate year is < 2027. Requires verified catalog admin privileges.
 */
export async function deletePre2027Adaptations(): Promise<CleanupPre2027Result> {
  const path = 'adaptations';
  try {
    const allDocs = await listAllAdaptationsForAdmin();
    const toDelete = allDocs.filter((a) => isPre2027ReleaseDate(a.releaseDate));
    const deletedByYear: Record<string, number> = {};

    for (const item of toDelete) {
      const y = extractAdaptationReleaseYear(item.releaseDate);
      if (y !== null) {
        deletedByYear[String(y)] = (deletedByYear[String(y)] ?? 0) + 1;
      }
    }

    const chunkSize = 100;
    for (let i = 0; i < toDelete.length; i += chunkSize) {
      const slice = toDelete.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      for (const item of slice) {
        batch.delete(doc(db, path, item.id));
      }
      await batch.commit();
    }

    return {
      deletedCount: toDelete.length,
      remainingCount: allDocs.length - toDelete.length,
      deletedByYear,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export interface AdaptationCsvRowInput {
  rowNumber: number;
  sourceTitleName: string;
  adaptedTitleName: string;
  adaptationType: string;
  status: string;
  releaseDate?: string | null;
  studioOrProducer?: string | null;
  notes?: string | null;
}

export interface SkippedAdaptationRow {
  rowNumber: number;
  sourceTitleName: string;
  adaptedTitleName: string;
  reason: string;
}

export interface AdaptationBulkImportResult {
  createdCount: number;
  updatedCount: number;
  skippedCount: number;
  skipped: SkippedAdaptationRow[];
}

function normalizeLookupKey(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').toLowerCase();
}

function parseAdaptationTypeInput(raw: string): AdaptationType | null {
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!cleaned) return null;
  if (cleaned === 'anime') return 'anime';
  if (
    cleaned === 'live-action' ||
    cleaned === 'live action' ||
    cleaned === 'liveaction' ||
    cleaned === 'drama'
  ) {
    return 'live-action';
  }
  if (cleaned === 'film' || cleaned === 'movie') return 'film';
  if (cleaned === 'other') return 'other';
  return null;
}

function parseAdaptationStatusInput(raw: string): AdaptationSubmissionStatus | null {
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!cleaned) return null;
  if (cleaned === 'rumor' || cleaned === 'rumored' || cleaned === 'rumour') return 'rumor';
  if (cleaned === 'announced') return 'announced';
  if (cleaned === 'upcoming') return 'upcoming';
  if (cleaned === 'released' || cleaned === 'airing' || cleaned === 'completed') {
    return 'released';
  }
  return null;
}

const ADAPTATION_STATUS_PRIORITY: Record<AdaptationSubmissionStatus, number> = {
  released: 4,
  upcoming: 3,
  announced: 2,
  rumor: 1,
};

interface QueuedAdaptationWrite {
  existingId: string | null;
  sourceTitle: TitleRecord;
  adaptedTitleName: string;
  adaptationType: AdaptationType;
  status: AdaptationSubmissionStatus;
  releaseDate: string | null;
  studioOrProducer: string | null;
  notes: string | null;
}

export async function bulkImportApprovedAdaptations(input: {
  rows: AdaptationCsvRowInput[];
  catalog: TitleRecord[];
  existingAdaptations: AdaptationRecord[];
  adminUid: string;
  onProgress?: (done: number, total: number) => void;
}): Promise<AdaptationBulkImportResult> {
  const titleMap = new Map<string, TitleRecord>();
  for (const title of input.catalog) {
    const key = normalizeLookupKey(title.title);
    if (key && !titleMap.has(key)) {
      titleMap.set(key, title);
    }
    const lowerKey = normalizeLookupKey(title.title_lower);
    if (lowerKey && !titleMap.has(lowerKey)) {
      titleMap.set(lowerKey, title);
    }
  }

  const existingByKey = new Map<string, AdaptationRecord>();
  for (const existing of input.existingAdaptations) {
    const key = `${existing.sourceTitleId}::${normalizeLookupKey(existing.adaptedTitleName)}::${existing.adaptationType}`;
    if (!existingByKey.has(key)) {
      existingByKey.set(key, existing);
    }
  }

  const skipped: SkippedAdaptationRow[] = [];
  const queuedByKey = new Map<string, QueuedAdaptationWrite>();
  let plannedCreates = 0;
  let plannedUpdates = 0;

  for (const row of input.rows) {
    const sourceRaw = row.sourceTitleName.trim();
    const adaptedRaw = row.adaptedTitleName.trim();

    if (!sourceRaw) {
      skipped.push({
        rowNumber: row.rowNumber,
        sourceTitleName: '',
        adaptedTitleName: adaptedRaw,
        reason: 'Missing sourceTitleName',
      });
      continue;
    }

    const matchedTitle = titleMap.get(normalizeLookupKey(sourceRaw));
    if (!matchedTitle) {
      skipped.push({
        rowNumber: row.rowNumber,
        sourceTitleName: sourceRaw,
        adaptedTitleName: adaptedRaw,
        reason: 'No matching title in catalog',
      });
      continue;
    }

    if (!adaptedRaw) {
      skipped.push({
        rowNumber: row.rowNumber,
        sourceTitleName: sourceRaw,
        adaptedTitleName: '',
        reason: 'Missing adaptedTitleName',
      });
      continue;
    }

    const adaptationType = parseAdaptationTypeInput(row.adaptationType);
    if (!adaptationType) {
      skipped.push({
        rowNumber: row.rowNumber,
        sourceTitleName: sourceRaw,
        adaptedTitleName: adaptedRaw,
        reason: `Invalid adaptationType "${row.adaptationType}" (use anime, live-action, film, or other)`,
      });
      continue;
    }

    const status = parseAdaptationStatusInput(row.status);
    if (!status) {
      skipped.push({
        rowNumber: row.rowNumber,
        sourceTitleName: sourceRaw,
        adaptedTitleName: adaptedRaw,
        reason: `Invalid status "${row.status}" (use rumor, announced, upcoming, or released)`,
      });
      continue;
    }

    const cleanAdapted = adaptedRaw.slice(0, LIMITS.TITLE_MAX);
    const dedupeKey = `${matchedTitle.id}::${normalizeLookupKey(cleanAdapted)}::${adaptationType}`;
    const existingDoc = existingByKey.get(dedupeKey);
    const alreadyQueued = queuedByKey.get(dedupeKey);

    if (alreadyQueued) {
      // Later CSV row for same key updates the queued write
      queuedByKey.set(dedupeKey, {
        ...alreadyQueued,
        adaptedTitleName: cleanAdapted,
        status,
        releaseDate: row.releaseDate?.trim().slice(0, 60) || alreadyQueued.releaseDate,
        studioOrProducer:
          row.studioOrProducer?.trim().slice(0, 120) || alreadyQueued.studioOrProducer,
        notes: row.notes?.trim().slice(0, 1000) || alreadyQueued.notes,
      });
      plannedUpdates += 1;
      continue;
    }

    if (existingDoc) {
      queuedByKey.set(dedupeKey, {
        existingId: existingDoc.id,
        sourceTitle: matchedTitle,
        adaptedTitleName: cleanAdapted,
        adaptationType,
        status,
        releaseDate: row.releaseDate?.trim().slice(0, 60) || null,
        studioOrProducer: row.studioOrProducer?.trim().slice(0, 120) || null,
        notes: row.notes?.trim().slice(0, 1000) || null,
      });
      plannedUpdates += 1;
    } else {
      queuedByKey.set(dedupeKey, {
        existingId: null,
        sourceTitle: matchedTitle,
        adaptedTitleName: cleanAdapted,
        adaptationType,
        status,
        releaseDate: row.releaseDate?.trim().slice(0, 60) || null,
        studioOrProducer: row.studioOrProducer?.trim().slice(0, 120) || null,
        notes: row.notes?.trim().slice(0, 1000) || null,
      });
      plannedCreates += 1;
    }
  }

  const allWrites = Array.from(queuedByKey.values());

  // Pick the highest-priority adaptation summary per source title
  const titlePatchMap = new Map<
    string,
    {
      priority: number;
      adaptationStatus: AdaptationSubmissionStatus;
      adaptationType: AdaptationType;
      adaptationNote: string | null;
    }
  >();

  for (const item of allWrites) {
    const priority = ADAPTATION_STATUS_PRIORITY[item.status];
    const current = titlePatchMap.get(item.sourceTitle.id);
    if (!current || priority >= current.priority) {
      titlePatchMap.set(item.sourceTitle.id, {
        priority,
        adaptationStatus: item.status,
        adaptationType: item.adaptationType,
        adaptationNote:
          (
            item.notes ||
            [item.adaptedTitleName, item.studioOrProducer, item.releaseDate]
              .filter(Boolean)
              .join(' · ')
          ).slice(0, 500) || null,
      });
    }
  }

  // Write adaptation docs in chunks of 15 so rules `exists()` checks never hit Firestore's 20-lookup-per-batch limit
  const chunkSize = 15;
  let processed = 0;

  try {
    for (let i = 0; i < allWrites.length; i += chunkSize) {
      const slice = allWrites.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      for (const item of slice) {
        const cleanSourceName = item.sourceTitle.title.trim().slice(0, LIMITS.TITLE_MAX);
        if (item.existingId) {
          // Preserve submittedBy, sourceTitleId, and createdAt to satisfy update rules
          batch.update(doc(db, 'adaptations', item.existingId), {
            sourceTitleName: cleanSourceName,
            adaptedTitleName: item.adaptedTitleName,
            adaptationType: item.adaptationType,
            status: item.status,
            releaseDate: item.releaseDate,
            studioOrProducer: item.studioOrProducer,
            notes: item.notes,
            approved: true,
          });
        } else {
          const ref = doc(collection(db, 'adaptations'));
          batch.set(ref, {
            sourceTitleId: item.sourceTitle.id,
            sourceTitleName: cleanSourceName,
            adaptedTitleName: item.adaptedTitleName,
            adaptationType: item.adaptationType,
            status: item.status,
            releaseDate: item.releaseDate,
            studioOrProducer: item.studioOrProducer,
            notes: item.notes,
            submittedBy: input.adminUid,
            approved: true,
            createdAt: serverTimestamp(),
          });
        }
      }
      await batch.commit();
      processed += slice.length;
      input.onProgress?.(processed, allWrites.length);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'adaptations');
  }

  // Sync summary adaptation fields onto matched source titles in chunks of 200
  try {
    const patchEntries = Array.from(titlePatchMap.entries());
    for (let i = 0; i < patchEntries.length; i += 200) {
      const slice = patchEntries.slice(i, i + 200);
      const batch = writeBatch(db);
      for (const [titleId, patch] of slice) {
        batch.update(doc(db, 'titles', titleId), {
          adaptationStatus: patch.adaptationStatus,
          adaptationType: patch.adaptationType,
          adaptationNote: patch.adaptationNote,
        });
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'titles');
  }

  return {
    createdCount: plannedCreates,
    updatedCount: plannedUpdates,
    skippedCount: skipped.length,
    skipped,
  };
}

// =====================================================================
// Release / Update Calendar CRUD
// =====================================================================

export async function listApprovedCalendarEvents(): Promise<CalendarEventRecord[]> {
  const path = 'calendar_events';
  try {
    const q = query(collection(db, path), where('approved', '==', true), limit(300));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapCalendarEventDoc(d.id, d.data()))
      .sort((a, b) => a.eventDate.localeCompare(b.eventDate));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function listPendingCalendarEvents(): Promise<CalendarEventRecord[]> {
  const path = 'calendar_events';
  try {
    const q = query(collection(db, path), where('approved', '==', false), limit(150));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapCalendarEventDoc(d.id, d.data()))
      .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function listCalendarEventsForTitle(
  titleId: string,
): Promise<CalendarEventRecord[]> {
  const path = 'calendar_events';
  try {
    const q = query(
      collection(db, path),
      where('approved', '==', true),
      where('titleId', '==', titleId),
      limit(30),
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapCalendarEventDoc(d.id, d.data()))
      .sort((a, b) => a.eventDate.localeCompare(b.eventDate));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function submitCalendarEvent(input: {
  titleId: string;
  titleName: string;
  eventType: CalendarEventType;
  eventDate: string;
  description?: string | null;
  submittedBy: string;
}): Promise<CalendarEventRecord> {
  const path = 'calendar_events';
  const titleName = input.titleName.trim().slice(0, LIMITS.TITLE_MAX);
  const eventDate = input.eventDate.trim().slice(0, 40);
  if (!input.titleId || !titleName) {
    throw new Error('Please choose a title.');
  }
  if (!eventDate || eventDate.length < 4) {
    throw new Error('Please select a valid date.');
  }

  const ref = doc(collection(db, path));
  const payload = {
    titleId: input.titleId,
    titleName,
    eventType: input.eventType,
    eventDate,
    description: input.description?.trim().slice(0, 600) || null,
    submittedBy: input.submittedBy,
    approved: false,
    createdAt: serverTimestamp(),
  };

  try {
    await setDoc(ref, payload);
    return mapCalendarEventDoc(ref.id, { ...payload, createdAt: new Date() });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function approveCalendarEvent(
  eventOrId: string | CalendarEventRecord,
): Promise<void> {
  const eventId = typeof eventOrId === 'string' ? eventOrId : eventOrId.id;
  const path = `calendar_events/${eventId}`;
  try {
    await updateDoc(doc(db, 'calendar_events', eventId), { approved: true });
    if (typeof eventOrId !== 'string') {
      const { notifyTitleFollowers } = await import('./phase4b');
      void notifyTitleFollowers({
        titleId: eventOrId.titleId,
        titleName: eventOrId.titleName,
        updateTitle: `Calendar update: ${eventOrId.titleName}`,
        message: `${eventOrId.eventType.replace(/_/g, ' ')} scheduled for ${eventOrId.eventDate}${eventOrId.description ? ` — ${eventOrId.description}` : ''}.`,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function rejectCalendarEvent(eventId: string): Promise<void> {
  const path = `calendar_events/${eventId}`;
  try {
    await deleteDoc(doc(db, 'calendar_events', eventId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export interface CalendarEventCsvRowInput {
  rowNumber: number;
  titleName: string;
  eventType: string;
  eventDate: string;
  description?: string | null;
}

export interface SkippedCalendarEventRow {
  rowNumber: number;
  titleName: string;
  eventDate: string;
  reason: string;
}

export interface CalendarEventBulkImportResult {
  createdCount: number;
  skippedCount: number;
  skipped: SkippedCalendarEventRow[];
}

function parseCalendarEventTypeInput(raw: string): CalendarEventType | null {
  const cleaned = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!cleaned) return null;
  if ((CALENDAR_EVENT_TYPES as string[]).includes(cleaned)) {
    return cleaned as CalendarEventType;
  }
  return null;
}

export async function bulkImportApprovedCalendarEvents(input: {
  rows: CalendarEventCsvRowInput[];
  catalog: TitleRecord[];
  adminUid: string;
  onProgress?: (done: number, total: number) => void;
}): Promise<CalendarEventBulkImportResult> {
  const titleMap = new Map<string, TitleRecord>();
  for (const title of input.catalog) {
    const key = normalizeLookupKey(title.title);
    if (key && !titleMap.has(key)) {
      titleMap.set(key, title);
    }
    const lowerKey = normalizeLookupKey(title.title_lower);
    if (lowerKey && !titleMap.has(lowerKey)) {
      titleMap.set(lowerKey, title);
    }
  }

  const skipped: SkippedCalendarEventRow[] = [];
  const queued: Array<{
    title: TitleRecord;
    eventType: CalendarEventType;
    eventDate: string;
    description: string | null;
  }> = [];

  for (const row of input.rows) {
    const titleRaw = row.titleName.trim();
    const dateRaw = row.eventDate.trim().slice(0, 40);

    if (!titleRaw) {
      skipped.push({
        rowNumber: row.rowNumber,
        titleName: '',
        eventDate: dateRaw,
        reason: 'Missing titleName',
      });
      continue;
    }

    const matchedTitle = titleMap.get(normalizeLookupKey(titleRaw));
    if (!matchedTitle) {
      skipped.push({
        rowNumber: row.rowNumber,
        titleName: titleRaw,
        eventDate: dateRaw,
        reason: 'No matching title in catalog',
      });
      continue;
    }

    const eventType = parseCalendarEventTypeInput(row.eventType);
    if (!eventType) {
      skipped.push({
        rowNumber: row.rowNumber,
        titleName: titleRaw,
        eventDate: dateRaw,
        reason: `Invalid eventType "${row.eventType}" (use chapter, volume, anime_episode, anime_season, hiatus, or return)`,
      });
      continue;
    }

    if (!dateRaw || dateRaw.length < 4) {
      skipped.push({
        rowNumber: row.rowNumber,
        titleName: titleRaw,
        eventDate: dateRaw,
        reason: 'Missing or invalid eventDate (must be 4–40 characters, e.g. 2027-01-15)',
      });
      continue;
    }

    queued.push({
      title: matchedTitle,
      eventType,
      eventDate: dateRaw,
      description: row.description?.trim().slice(0, 600) || null,
    });
  }

  // Write in chunks of 15 so rules `exists()` checks stay under Firestore's 20-lookup-per-batch limit
  const chunkSize = 15;
  let processed = 0;

  try {
    for (let i = 0; i < queued.length; i += chunkSize) {
      const slice = queued.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      for (const item of slice) {
        const ref = doc(collection(db, 'calendar_events'));
        batch.set(ref, {
          titleId: item.title.id,
          titleName: item.title.title.trim().slice(0, LIMITS.TITLE_MAX),
          eventType: item.eventType,
          eventDate: item.eventDate,
          description: item.description,
          submittedBy: input.adminUid,
          approved: true,
          createdAt: serverTimestamp(),
        });
      }
      await batch.commit();
      processed += slice.length;
      input.onProgress?.(processed, queued.length);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'calendar_events');
  }

  return {
    createdCount: queued.length,
    skippedCount: skipped.length,
    skipped,
  };
}

