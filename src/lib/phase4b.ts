import {
  collection,
  deleteDoc,
  doc,
  getDoc,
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
  formatTitleType,
  LIMITS,
  type DiaryEntryRecord,
  type LibraryEntryRecord,
  type RatingRecord,
  type RecommendedTitle,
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

export function getTodayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function dateToIsoDay(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// =====================================================================
// Reading Diary CRUD
// =====================================================================

function mapDiaryDoc(id: string, data: Record<string, unknown>): DiaryEntryRecord {
  return {
    id,
    userId: String(data.userId ?? ''),
    titleId: String(data.titleId ?? ''),
    titleName: String(data.titleName ?? ''),
    entryDate: String(data.entryDate ?? ''),
    chaptersRead:
      typeof data.chaptersRead === 'number' && Number.isFinite(data.chaptersRead)
        ? Math.max(0, Math.floor(data.chaptersRead))
        : 0,
    note:
      typeof data.note === 'string' && data.note.trim()
        ? data.note.trim().slice(0, 2000)
        : null,
    containsSpoilers: data.containsSpoilers === true,
    createdAt: toDate(data.createdAt),
  };
}

export async function listUserDiaryEntries(
  userId: string,
  max = 250,
): Promise<DiaryEntryRecord[]> {
  const path = 'diary_entries';
  try {
    const q = query(collection(db, path), where('userId', '==', userId), limit(max));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapDiaryDoc(d.id, d.data()))
      .sort((a, b) => {
        const cmp = b.entryDate.localeCompare(a.entryDate);
        if (cmp !== 0) return cmp;
        return (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0);
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createDiaryEntry(input: {
  userId: string;
  titleId: string;
  titleName: string;
  entryDate: string;
  chaptersRead: number;
  note?: string | null;
  containsSpoilers: boolean;
}): Promise<DiaryEntryRecord> {
  const path = 'diary_entries';
  const cleanTitle = input.titleName.trim().slice(0, LIMITS.TITLE_MAX);
  const cleanDate = input.entryDate.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    throw new Error('Please choose a valid date (YYYY-MM-DD).');
  }
  const chaptersRead = Math.max(
    0,
    Math.min(LIMITS.CHAPTER_MAX, Math.floor(Number(input.chaptersRead) || 0)),
  );
  const cleanNote = input.note?.trim().slice(0, 2000) || null;
  const ref = doc(collection(db, path));
  const payload = {
    userId: input.userId,
    titleId: input.titleId,
    titleName: cleanTitle,
    entryDate: cleanDate,
    chaptersRead,
    note: cleanNote,
    containsSpoilers: Boolean(input.containsSpoilers),
    createdAt: serverTimestamp(),
  };

  try {
    await setDoc(ref, payload);
    return mapDiaryDoc(ref.id, { ...payload, createdAt: new Date() });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateDiaryEntry(
  entryId: string,
  updates: {
    titleName?: string;
    entryDate?: string;
    chaptersRead?: number;
    note?: string | null;
    containsSpoilers?: boolean;
  },
): Promise<void> {
  const path = `diary_entries/${entryId}`;
  const patch: Record<string, unknown> = {};
  if (updates.titleName !== undefined) {
    patch.titleName = updates.titleName.trim().slice(0, LIMITS.TITLE_MAX);
  }
  if (updates.entryDate !== undefined) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(updates.entryDate.trim())) {
      throw new Error('Please choose a valid date (YYYY-MM-DD).');
    }
    patch.entryDate = updates.entryDate.trim();
  }
  if (updates.chaptersRead !== undefined) {
    patch.chaptersRead = Math.max(
      0,
      Math.min(LIMITS.CHAPTER_MAX, Math.floor(Number(updates.chaptersRead) || 0)),
    );
  }
  if (updates.note !== undefined) {
    patch.note = updates.note?.trim().slice(0, 2000) || null;
  }
  if (updates.containsSpoilers !== undefined) {
    patch.containsSpoilers = Boolean(updates.containsSpoilers);
  }
  if (Object.keys(patch).length === 0) return;

  try {
    await updateDoc(doc(db, 'diary_entries', entryId), patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteDiaryEntry(entryId: string): Promise<void> {
  const path = `diary_entries/${entryId}`;
  try {
    await deleteDoc(doc(db, 'diary_entries', entryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// =====================================================================
// Reading Streaks & Activity Heatmap Computation
// =====================================================================

export interface ReadingStreakStats {
  currentStreak: number;
  longestStreak: number;
  activeDays: number;
  totalDiaryChapters: number;
  dailyCounts: Record<string, number>;
}

export function computeReadingStreaks(
  diaryEntries: DiaryEntryRecord[],
  libraryEntries: LibraryEntryRecord[],
): ReadingStreakStats {
  const dailyCounts: Record<string, number> = {};
  let totalDiaryChapters = 0;

  for (const d of diaryEntries) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.entryDate)) continue;
    const weight = Math.max(1, d.chaptersRead);
    dailyCounts[d.entryDate] = (dailyCounts[d.entryDate] ?? 0) + weight;
    totalDiaryChapters += d.chaptersRead;
  }

  for (const lib of libraryEntries) {
    if (!lib.updated_at) continue;
    const dayKey = dateToIsoDay(lib.updated_at);
    dailyCounts[dayKey] = (dailyCounts[dayKey] ?? 0) + 1;
  }

  const sortedDays = Object.keys(dailyCounts).sort();
  if (sortedDays.length === 0) {
    return {
      currentStreak: 0,
      longestStreak: 0,
      activeDays: 0,
      totalDiaryChapters: 0,
      dailyCounts,
    };
  }

  // Compute longest streak across all sorted unique YYYY-MM-DD dates
  let longestStreak = 1;
  let run = 1;
  for (let i = 1; i < sortedDays.length; i++) {
    const prev = new Date(`${sortedDays[i - 1]}T00:00:00`);
    const curr = new Date(`${sortedDays[i]}T00:00:00`);
    const diffDays = Math.round((curr.getTime() - prev.getTime()) / (1000 * 60 * 60 * 24));
    if (diffDays === 1) {
      run += 1;
      if (run > longestStreak) longestStreak = run;
    } else if (diffDays > 1) {
      run = 1;
    }
  }

  // Compute current streak ending today or yesterday
  const todayStr = getTodayIsoDate();
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayStr = dateToIsoDay(yesterday);

  let currentStreak = 0;
  const cursor = dailyCounts[todayStr]
    ? new Date(`${todayStr}T00:00:00`)
    : dailyCounts[yesterdayStr]
      ? new Date(`${yesterdayStr}T00:00:00`)
      : null;

  if (cursor) {
    while (dailyCounts[dateToIsoDay(cursor)]) {
      currentStreak += 1;
      cursor.setDate(cursor.getDate() - 1);
    }
  }

  return {
    currentStreak,
    longestStreak,
    activeDays: sortedDays.length,
    totalDiaryChapters,
    dailyCounts,
  };
}

// =====================================================================
// Title Following (Content Alerts)
// =====================================================================

export function getTitleFollowDocId(userId: string, titleId: string): string {
  return `${userId}_${titleId}`;
}

export async function isFollowingTitle(userId: string, titleId: string): Promise<boolean> {
  const path = `title_follows/${getTitleFollowDocId(userId, titleId)}`;
  try {
    const snap = await getDoc(doc(db, path));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function followTitle(userId: string, titleId: string): Promise<void> {
  const docId = getTitleFollowDocId(userId, titleId);
  const path = `title_follows/${docId}`;
  try {
    await setDoc(doc(db, path), {
      userId,
      titleId,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function unfollowTitle(userId: string, titleId: string): Promise<void> {
  const docId = getTitleFollowDocId(userId, titleId);
  const path = `title_follows/${docId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function notifyTitleFollowers(input: {
  titleId: string;
  titleName: string;
  updateTitle: string;
  message: string;
}): Promise<number> {
  try {
    const q = query(
      collection(db, 'title_follows'),
      where('titleId', '==', input.titleId),
      limit(150),
    );
    const snap = await getDocs(q);
    if (snap.empty) return 0;

    const recipientIds = Array.from(
      new Set(
        snap.docs
          .map((d) => String(d.data().userId ?? ''))
          .filter(Boolean),
      ),
    );

    // Non-blocking notifications in safe chunks
    for (let i = 0; i < recipientIds.length; i += 200) {
      const slice = recipientIds.slice(i, i + 200);
      const batch = writeBatch(db);
      for (const uid of slice) {
        const ref = doc(collection(db, 'notifications'));
        batch.set(ref, {
          userId: uid,
          type: 'title_update',
          title: input.updateTitle.trim().slice(0, 120),
          message: input.message.trim().slice(0, 300),
          link: `/titles/${input.titleId}`,
          read: false,
          createdAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
    return recipientIds.length;
  } catch (err) {
    // Notification fan-out never crashes moderation approvals
    console.warn('Could not notify title followers:', err);
    return 0;
  }
}

// =====================================================================
// Enhanced Content + Collaborative Recommendation Engine
// =====================================================================

function buildReasonText(sharedGenres: string[], sameType: boolean, type: TitleRecord['type']): string {
  const parts: string[] = [];
  if (sharedGenres.length > 0) {
    parts.push(...sharedGenres.slice(0, 2));
  }
  if (sameType && type) {
    parts.push(formatTitleType(type));
  }
  if (parts.length === 0) return 'Similar rating';
  return `Why: shares ${parts.join(' & ')}`;
}

export function scoreTitleSimilarity(
  seed: TitleRecord,
  candidate: TitleRecord,
): { score: number; sharedGenres: string[]; sameType: boolean; reason: string } {
  const seedGenres = new Map<string, string>();
  for (const g of seed.genres) {
    const k = g.trim().toLowerCase();
    if (k && !seedGenres.has(k)) seedGenres.set(k, g.trim());
  }

  const sharedGenres: string[] = [];
  for (const g of candidate.genres) {
    const k = g.trim().toLowerCase();
    if (seedGenres.has(k)) sharedGenres.push(seedGenres.get(k)!);
  }

  let score = sharedGenres.length * 3;
  const sameType = Boolean(seed.type && candidate.type && seed.type === candidate.type);
  if (sameType) score += 2;

  if (
    typeof seed.world_rating === 'number' &&
    typeof candidate.world_rating === 'number' &&
    Math.abs(seed.world_rating - candidate.world_rating) <= 0.8
  ) {
    score += 1;
  }

  return {
    score,
    sharedGenres,
    sameType,
    reason: buildReasonText(sharedGenres, sameType, candidate.type),
  };
}

export async function listRecentCommunityRatings(max = 150): Promise<RatingRecord[]> {
  try {
    const snap = await getDocs(query(collection(db, 'ratings'), limit(max)));
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        userId: String(data.userId ?? ''),
        titleId: String(data.titleId ?? ''),
        score: Number(data.score ?? 0),
        createdAt: toDate(data.createdAt),
        updatedAt: toDate(data.updatedAt),
      };
    });
  } catch {
    return [];
  }
}

export function buildPersonalizedRecommendations(input: {
  catalog: TitleRecord[];
  libraryEntries: LibraryEntryRecord[];
  userRatings: RatingRecord[];
  communityRatings: RatingRecord[];
  userId: string;
  limitCount?: number;
}): {
  forYou: RecommendedTitle[];
  becauseYouRead: Array<{ source: TitleRecord; recommendations: RecommendedTitle[] }>;
} {
  const {
    catalog,
    libraryEntries,
    userRatings,
    communityRatings,
    userId,
    limitCount = 10,
  } = input;

  if (catalog.length === 0 || libraryEntries.length === 0) {
    return { forYou: [], becauseYouRead: [] };
  }

  const catalogMap = new Map(catalog.map((t) => [t.id, t]));
  const inLibraryIds = new Set(libraryEntries.map((e) => e.title_id));

  // Build user genre & type affinity profile
  const genreWeights = new Map<string, { label: string; weight: number }>();
  const typeWeights = new Map<string, number>();
  const ratingByTitle = new Map(userRatings.map((r) => [r.titleId, r.score]));
  let ratingSum = 0;
  let ratingCnt = 0;

  for (const entry of libraryEntries) {
    const t = catalogMap.get(entry.title_id);
    if (!t) continue;
    const scoreBoost = ratingByTitle.get(entry.title_id);
    const mult =
      entry.reading_status === 'Completed'
        ? 1.5
        : scoreBoost && scoreBoost >= 8
          ? 2
          : entry.reading_status === 'Dropped'
            ? 0.25
            : 1;

    for (const g of t.genres) {
      const k = g.trim().toLowerCase();
      if (!k) continue;
      const existing = genreWeights.get(k);
      if (existing) existing.weight += mult;
      else genreWeights.set(k, { label: g.trim(), weight: mult });
    }
    if (t.type) {
      typeWeights.set(t.type, (typeWeights.get(t.type) ?? 0) + mult);
    }
    if (typeof t.world_rating === 'number') {
      ratingSum += t.world_rating;
      ratingCnt += 1;
    }
  }

  const avgWorldRating = ratingCnt > 0 ? ratingSum / ratingCnt : null;
  const topGenreKeys = new Set(
    Array.from(genreWeights.entries())
      .sort((a, b) => b[1].weight - a[1].weight)
      .slice(0, 6)
      .map(([k]) => k),
  );
  const topType =
    Array.from(typeWeights.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

  // Collaborative boost: find users who highly rated titles sharing user's top genres
  const similarUserIds = new Set<string>();
  const collabBoost = new Map<string, number>();
  if (communityRatings.length > 0 && topGenreKeys.size > 0) {
    for (const r of communityRatings) {
      if (r.userId === userId || r.score < 8) continue;
      const t = catalogMap.get(r.titleId);
      if (!t) continue;
      if (t.genres.some((g) => topGenreKeys.has(g.trim().toLowerCase()))) {
        similarUserIds.add(r.userId);
      }
    }
    for (const r of communityRatings) {
      if (!similarUserIds.has(r.userId) || r.score < 8) continue;
      if (inLibraryIds.has(r.titleId)) continue;
      collabBoost.set(r.titleId, (collabBoost.get(r.titleId) ?? 0) + 1.5);
    }
  }

  const forYou: RecommendedTitle[] = [];
  for (const candidate of catalog) {
    if (inLibraryIds.has(candidate.id)) continue;

    const sharedGenres: string[] = [];
    for (const g of candidate.genres) {
      const k = g.trim().toLowerCase();
      if (topGenreKeys.has(k)) {
        sharedGenres.push(genreWeights.get(k)?.label ?? g.trim());
      }
    }

    const sameType = Boolean(topType && candidate.type === topType);
    let score = sharedGenres.length * 3;
    if (sameType) score += 2;
    if (
      avgWorldRating !== null &&
      typeof candidate.world_rating === 'number' &&
      Math.abs(candidate.world_rating - avgWorldRating) <= 0.8
    ) {
      score += 1;
    }

    const boost = collabBoost.get(candidate.id) ?? 0;
    score += Math.min(3, boost);

    if (score < 3) continue;

    const baseReason = buildReasonText(sharedGenres, sameType, candidate.type);
    const reason =
      boost >= 1.5 && sharedGenres.length > 0
        ? `${baseReason} · liked by similar readers`
        : baseReason;

    forYou.push({
      title: candidate,
      score: score + (candidate.world_rating ?? 0) * 0.05,
      reason,
      sharedGenres,
      sameType,
    });
  }

  forYou.sort((a, b) => b.score - a.score || a.title.title.localeCompare(b.title.title));

  // Build up to 3 "Because you read [Title]" shelves from completed (or highest-rated) titles
  const seedCandidates = libraryEntries
    .filter((e) => e.reading_status === 'Completed' || e.reading_status === 'Reading')
    .sort((a, b) => {
      const compA = a.reading_status === 'Completed' ? 1 : 0;
      const compB = b.reading_status === 'Completed' ? 1 : 0;
      if (compB !== compA) return compB - compA;
      const rA = ratingByTitle.get(a.title_id) ?? 0;
      const rB = ratingByTitle.get(b.title_id) ?? 0;
      if (rB !== rA) return rB - rA;
      return (b.updated_at?.getTime() ?? 0) - (a.updated_at?.getTime() ?? 0);
    })
    .map((e) => catalogMap.get(e.title_id))
    .filter((t): t is TitleRecord => Boolean(t && t.genres.length > 0))
    .slice(0, 3);

  const becauseYouRead = seedCandidates
    .map((source) => {
      const recs: RecommendedTitle[] = [];
      for (const candidate of catalog) {
        if (candidate.id === source.id || inLibraryIds.has(candidate.id)) continue;
        const { score, sharedGenres, sameType, reason } = scoreTitleSimilarity(
          source,
          candidate,
        );
        if (sharedGenres.length === 0 && !sameType) continue;
        recs.push({
          title: candidate,
          score: score + (candidate.world_rating ?? 0) * 0.05,
          reason,
          sharedGenres,
          sameType,
        });
      }
      recs.sort((a, b) => b.score - a.score || a.title.title.localeCompare(b.title.title));
      return {
        source,
        recommendations: recs.slice(0, 8),
      };
    })
    .filter((shelf) => shelf.recommendations.length > 0);

  return {
    forYou: forYou.slice(0, limitCount),
    becauseYouRead,
  };
}
