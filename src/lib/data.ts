import {
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type QueryConstraint,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { EXAMPLE_RICH_SEEDS } from './exampleSeeds';
import {
  ACCENT_COLORS,
  ADAPTATION_TYPES,
  LIBRARY_LAYOUTS,
  LIMITS,
  normalizePublicationStatus,
  normalizeRelatedTitleRelation,
  normalizeTitleType,
  parseGenres,
  parseTags,
  sanitizeHttpUrl,
  type AccentColor,
  type AdaptationStatus,
  type AdaptationType,
  type LibraryLayout,
  type ActivityMetadata,
  type ActivityRecord,
  type ActivityType,
  type CharacterEntry,
  type ExternalDiscussionRecord,
  type FollowRecord,
  type LibraryEntryRecord,
  type NewTitleInput,
  type ProfileRecord,
  type PublicationStatus,
  type RatingRecord,
  type ReadingStatus,
  type RelatedTitleEntry,
  type ReviewRecord,
  type ReviewReplyRecord,
  type SuggestionKind,
  type SuggestionStatus,
  type TitleRecord,
  type TitleStatsRecord,
  type TitleSuggestionRecord,
  type TitleType,
  type WhereToReadLink,
} from '../types/readspace';

function toDate(value: unknown): Date | null {
  if (value instanceof Timestamp) return value.toDate();
  if (value instanceof Date) return value;
  return null;
}

function mapLinks(raw: unknown): WhereToReadLink[] {
  if (!Array.isArray(raw)) return [];
  const out: WhereToReadLink[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const label = typeof rec.label === 'string' ? rec.label.trim() : '';
    const url = typeof rec.url === 'string' ? sanitizeHttpUrl(rec.url) : null;
    if (label && url) out.push({ label: label.slice(0, LIMITS.SUGGESTION_LABEL_MAX), url });
    if (out.length >= LIMITS.LINKS_MAX) break;
  }
  return out;
}

function mapCharacters(raw: unknown): CharacterEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: CharacterEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const name = typeof rec.name === 'string' ? rec.name.trim() : '';
    if (!name) continue;
    out.push({
      name: name.slice(0, 80),
      role: typeof rec.role === 'string' && rec.role.trim() ? rec.role.trim().slice(0, 40) : null,
      description:
        typeof rec.description === 'string' && rec.description.trim()
          ? rec.description.trim().slice(0, LIMITS.CHARACTER_DESC_MAX)
          : null,
      image_url: typeof rec.image_url === 'string' ? sanitizeHttpUrl(rec.image_url) : null,
    });
    if (out.length >= LIMITS.CHARACTERS_MAX) break;
  }
  return out;
}

function mapRelatedTitles(raw: unknown): RelatedTitleEntry[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: RelatedTitleEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const tid = typeof rec.title_id === 'string' ? rec.title_id.trim() : '';
    const tname = typeof rec.title_name === 'string' ? rec.title_name.trim() : '';
    if (!tid || !tname || seen.has(tid)) continue;
    seen.add(tid);
    out.push({
      title_id: tid.slice(0, 128),
      title_name: tname.slice(0, LIMITS.TITLE_MAX),
      relation: normalizeRelatedTitleRelation(
        typeof rec.relation === 'string' ? rec.relation : null,
      ),
    });
    if (out.length >= LIMITS.RELATED_MAX) break;
  }
  return out;
}

function mapTitleDoc(id: string, data: Record<string, unknown>): TitleRecord {
  return {
    id,
    title: String(data.title ?? ''),
    title_lower: String(data.title_lower ?? ''),
    author: typeof data.author === 'string' && data.author ? data.author : null,
    author_lower:
      typeof data.author_lower === 'string' && data.author_lower
        ? data.author_lower
        : null,
    type: normalizeTitleType(typeof data.type === 'string' ? data.type : null),
    status: normalizePublicationStatus(
      typeof data.status === 'string' ? data.status : null,
    ),
    cover_url:
      typeof data.cover_url === 'string' ? sanitizeHttpUrl(data.cover_url) : null,
    description:
      typeof data.description === 'string' && data.description ? data.description : null,
    genres: Array.isArray(data.genres)
      ? data.genres.filter((g): g is string => typeof g === 'string')
      : [],
    tags: Array.isArray(data.tags)
      ? data.tags.filter((t): t is string => typeof t === 'string')
      : [],
    where_to_read: mapLinks(data.where_to_read),
    related_title_ids: Array.isArray(data.related_title_ids)
      ? data.related_title_ids.filter((r): r is string => typeof r === 'string' && r.length > 0)
      : [],
    related_titles: mapRelatedTitles(data.related_titles),
    characters: mapCharacters(data.characters),
    readspace_rating_avg:
      typeof data.readspace_rating_avg === 'number' &&
      Number.isFinite(data.readspace_rating_avg)
        ? Math.max(0, Math.min(10, Math.round(data.readspace_rating_avg * 10) / 10))
        : 0,
    readspace_rating_count:
      typeof data.readspace_rating_count === 'number' &&
      Number.isFinite(data.readspace_rating_count)
        ? Math.max(0, Math.floor(data.readspace_rating_count))
        : 0,
    world_rating:
      typeof data.world_rating === 'number' && Number.isFinite(data.world_rating)
        ? Math.max(0, Math.min(10, Math.round(data.world_rating * 10) / 10))
        : null,
    world_rating_source:
      typeof data.world_rating_source === 'string' && data.world_rating_source.trim()
        ? data.world_rating_source.trim().slice(0, LIMITS.WORLD_SOURCE_MAX)
        : null,
    adaptationStatus:
      data.adaptationStatus === 'rumor' ||
      data.adaptationStatus === 'announced' ||
      data.adaptationStatus === 'upcoming' ||
      data.adaptationStatus === 'released'
        ? (data.adaptationStatus as AdaptationStatus)
        : 'none',
    adaptationType:
      typeof data.adaptationType === 'string' &&
      (ADAPTATION_TYPES as string[]).includes(data.adaptationType)
        ? (data.adaptationType as AdaptationType)
        : null,
    adaptationNote:
      typeof data.adaptationNote === 'string' && data.adaptationNote.trim()
        ? data.adaptationNote.trim().slice(0, 500)
        : null,
    hiatusReason:
      typeof data.hiatusReason === 'string' && data.hiatusReason.trim()
        ? data.hiatusReason.trim().slice(0, 500)
        : null,
    hiatusStartDate:
      typeof data.hiatusStartDate === 'string' && data.hiatusStartDate.trim()
        ? data.hiatusStartDate.trim().slice(0, 40)
        : null,
    expectedReturnDate:
      typeof data.expectedReturnDate === 'string' && data.expectedReturnDate.trim()
        ? data.expectedReturnDate.trim().slice(0, 40)
        : null,
    delayNote:
      typeof data.delayNote === 'string' && data.delayNote.trim()
        ? data.delayNote.trim().slice(0, 500)
        : null,
    created_by: String(data.created_by ?? ''),
    created_at: toDate(data.created_at),
  };
}

function mapProfileDoc(id: string, data: Record<string, unknown>): ProfileRecord {
  const username = String(data.username ?? 'reader');
  const favoriteTitleIds = Array.isArray(data.favoriteTitleIds)
    ? data.favoriteTitleIds
        .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        .slice(0, LIMITS.FAVORITES_MAX)
    : [];

  const accentRaw = data.accentColor;
  const accentColor: AccentColor =
    typeof accentRaw === 'string' && (ACCENT_COLORS as string[]).includes(accentRaw)
      ? (accentRaw as AccentColor)
      : 'violet';
  const layoutRaw = data.libraryLayout;
  const libraryLayout: LibraryLayout =
    typeof layoutRaw === 'string' && (LIBRARY_LAYOUTS as string[]).includes(layoutRaw)
      ? (layoutRaw as LibraryLayout)
      : 'grid';

  return {
    id,
    username,
    usernameLower:
      typeof data.usernameLower === 'string' && data.usernameLower.trim()
        ? data.usernameLower.trim().toLowerCase()
        : username.trim().toLowerCase(),
    avatar_url:
      typeof data.avatar_url === 'string' ? sanitizeHttpUrl(data.avatar_url) : null,
    bio: typeof data.bio === 'string' && data.bio ? data.bio : null,
    isPublic: data.isPublic !== false,
    followersCount:
      typeof data.followersCount === 'number' && Number.isFinite(data.followersCount)
        ? Math.max(0, Math.floor(data.followersCount))
        : 0,
    followingCount:
      typeof data.followingCount === 'number' && Number.isFinite(data.followingCount)
        ? Math.max(0, Math.floor(data.followingCount))
        : 0,
    favoriteTitleIds,
    accentColor,
    libraryLayout,
    profileBannerUrl:
      typeof data.profileBannerUrl === 'string'
        ? sanitizeHttpUrl(data.profileBannerUrl)
        : null,
    created_at: toDate(data.created_at),
  };
}

function mapLibraryDoc(id: string, data: Record<string, unknown>): LibraryEntryRecord {
  const statusVal = data.reading_status;
  const readingStatus: ReadingStatus =
    statusVal === 'Reading' ||
    statusVal === 'Completed' ||
    statusVal === 'Plan to Read' ||
    statusVal === 'On Hold' ||
    statusVal === 'Dropped'
      ? statusVal
      : 'Plan to Read';

  return {
    id,
    user_id: String(data.user_id ?? ''),
    title_id: String(data.title_id ?? ''),
    reading_status: readingStatus,
    current_chapter:
      typeof data.current_chapter === 'number' && Number.isFinite(data.current_chapter)
        ? Math.max(0, Math.floor(data.current_chapter))
        : 0,
    total_chapters:
      typeof data.total_chapters === 'number' && Number.isFinite(data.total_chapters)
        ? Math.max(1, Math.floor(data.total_chapters))
        : null,
    title_name: String(data.title_name ?? ''),
    title_author:
      typeof data.title_author === 'string' && data.title_author ? data.title_author : null,
    title_type: normalizeTitleType(
      typeof data.title_type === 'string' ? data.title_type : null,
    ),
    title_status: normalizePublicationStatus(
      typeof data.title_status === 'string' ? data.title_status : null,
    ),
    title_cover_url:
      typeof data.title_cover_url === 'string'
        ? sanitizeHttpUrl(data.title_cover_url)
        : null,
    updated_at: toDate(data.updated_at),
  };
}

export function buildTitlePayload(input: NewTitleInput, uid: string) {
  const title = input.title.trim().slice(0, LIMITS.TITLE_MAX);
  if (!title) {
    throw new Error('Title is required.');
  }
  const rawAuthor = input.author?.trim() ?? '';
  const authorClean =
    rawAuthor && rawAuthor !== '_' ? rawAuthor.slice(0, LIMITS.AUTHOR_MAX) : null;
  const type = normalizeTitleType(input.type);
  const status = normalizePublicationStatus(input.status);
  const coverUrl = sanitizeHttpUrl(input.cover_url);
  const description = input.description?.trim().slice(0, LIMITS.DESCRIPTION_MAX) || null;
  const genres = parseGenres(input.genres);
  const tags = parseTags(input.tags);
  const worldRating =
    typeof input.world_rating === 'number' && Number.isFinite(input.world_rating)
      ? Math.max(0, Math.min(10, Math.round(input.world_rating * 10) / 10))
      : null;
  const worldRatingSource =
    input.world_rating_source?.trim().slice(0, LIMITS.WORLD_SOURCE_MAX) || null;

  const payload: Record<string, unknown> = {
    title,
    title_lower: title.toLowerCase(),
    author: authorClean,
    author_lower: authorClean ? authorClean.toLowerCase() : null,
    type,
    status,
    cover_url: coverUrl,
    description,
    genres,
    world_rating: worldRating,
    world_rating_source: worldRatingSource,
    created_by: uid,
    created_at: serverTimestamp(),
  };

  if (tags.length > 0) {
    payload.tags = tags;
  }

  return payload;
}

export interface TitlesPageResult {
  items: TitleRecord[];
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}

export async function getTotalTitlesCount(): Promise<number> {
  const path = 'titles';
  try {
    const snap = await getCountFromServer(collection(db, path));
    return snap.data().count;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function getTitlesWithCoverCount(): Promise<number> {
  const path = 'titles';
  try {
    const snap = await getCountFromServer(
      query(collection(db, path), where('cover_url', '>', '')),
    );
    return snap.data().count;
  } catch {
    return -1;
  }
}

export async function getTitleTypeCounts(): Promise<Partial<Record<TitleType, number>>> {
  const path = 'titles';
  const types: TitleType[] = ['manga', 'manhwa', 'manhua', 'novel', 'comic'];
  const entries = await Promise.all(
    types.map(async (type) => {
      try {
        const snap = await getCountFromServer(
          query(collection(db, path), where('type', '==', type)),
        );
        return [type, snap.data().count] as const;
      } catch {
        return [type, undefined] as const;
      }
    }),
  );
  const out: Partial<Record<TitleType, number>> = {};
  for (const [type, count] of entries) {
    if (typeof count === 'number') out[type] = count;
  }
  return out;
}

export async function listTitlesPage(
  pageSize = 36,
  cursor: QueryDocumentSnapshot<DocumentData> | null = null,
): Promise<TitlesPageResult> {
  return listTitlesSortedPage('newest', pageSize, cursor);
}

export async function listTitlesSortedPage(
  sortBy: 'newest' | 'az' | 'popular' = 'newest',
  pageSize = 36,
  cursor: QueryDocumentSnapshot<DocumentData> | null = null,
): Promise<TitlesPageResult> {
  const path = 'titles';
  try {
    const orderConstraint =
      sortBy === 'az'
        ? orderBy('title_lower', 'asc')
        : sortBy === 'popular'
          ? orderBy('world_rating', 'desc')
          : orderBy('created_at', 'desc');
    const constraints = cursor
      ? [orderConstraint, startAfter(cursor), limit(pageSize)]
      : [orderConstraint, limit(pageSize)];
    const q = query(collection(db, path), ...constraints);
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => mapTitleDoc(d.id, d.data()));
    const lastDoc = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : cursor;
    return {
      items,
      lastDoc,
      hasMore: snap.docs.length === pageSize,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function listTopWorldRatedTitles(limitCount = 250): Promise<TitleRecord[]> {
  const path = 'titles';
  try {
    const q = query(
      collection(db, path),
      orderBy('world_rating', 'desc'),
      limit(limitCount),
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapTitleDoc(d.id, d.data()))
      .filter((item) => typeof item.world_rating === 'number' && Number.isFinite(item.world_rating));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function listAllRemainingTitles(
  startCursor: QueryDocumentSnapshot<DocumentData> | null = null,
  batchSize = 250,
): Promise<{
  items: TitleRecord[];
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
}> {
  const path = 'titles';
  const collected: TitleRecord[] = [];
  let cursor = startCursor;

  try {
    // Walk through all remaining cursor batches with no artificial 200-doc cap
    while (true) {
      const page = await listTitlesPage(batchSize, cursor);
      collected.push(...page.items);
      cursor = page.lastDoc;
      if (!page.hasMore || page.items.length === 0) break;
    }
    return { items: collected, lastDoc: cursor };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function listTitles(options?: {
  type?: TitleType | null;
  status?: PublicationStatus | null;
}): Promise<TitleRecord[]> {
  const { items } = await listAllRemainingTitles(null, 250);
  let filtered = items;
  if (options?.type) {
    filtered = filtered.filter((item) => item.type === options.type);
  }
  if (options?.status) {
    filtered = filtered.filter((item) => item.status === options.status);
  }
  return filtered;
}

export async function getTitleById(id: string): Promise<TitleRecord | null> {
  const path = `titles/${id}`;
  try {
    const snap = await getDoc(doc(db, 'titles', id));
    if (!snap.exists()) return null;
    return mapTitleDoc(snap.id, snap.data());
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function createTitle(input: NewTitleInput, uid: string): Promise<TitleRecord> {
  const path = 'titles';
  try {
    const ref = doc(collection(db, path));
    const payload = buildTitlePayload(input, uid);
    await setDoc(ref, payload);
    return mapTitleDoc(ref.id, { ...payload, created_at: new Date() });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function importTitlesInChunks(
  inputs: NewTitleInput[],
  uid: string,
  chunkSize = 50,
  onProgress?: (completed: number, total: number) => void,
): Promise<{ imported: number; failed: Array<{ title: string; reason: string }> }> {
  const path = 'titles';
  const total = inputs.length;
  let imported = 0;
  const failed: Array<{ title: string; reason: string }> = [];

  for (let start = 0; start < total; start += chunkSize) {
    const chunk = inputs.slice(start, start + chunkSize);
    const batch = writeBatch(db);
    let batchCount = 0;

    for (const item of chunk) {
      try {
        const ref = doc(collection(db, path));
        const payload = buildTitlePayload(item, uid);
        batch.set(ref, payload);
        batchCount += 1;
      } catch (err) {
        failed.push({
          title: item.title || '(Untitled)',
          reason: err instanceof Error ? err.message : 'Invalid row data',
        });
      }
    }

    if (batchCount > 0) {
      try {
        await batch.commit();
        imported += batchCount;
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, path);
      }
    }

    onProgress?.(Math.min(start + chunk.length, total), total);
  }

  return { imported, failed };
}

export async function ensureProfile(
  uid: string,
  fallbackUsername: string,
  fallbackAvatarUrl?: string | null,
): Promise<ProfileRecord> {
  const path = `profiles/${uid}`;
  try {
    const ref = doc(db, 'profiles', uid);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      return mapProfileDoc(snap.id, snap.data());
    }
    const cleanUsername =
      fallbackUsername
        .trim()
        .replace(/\s+/g, '')
        .slice(0, LIMITS.USERNAME_MAX) || 'reader';
    const cleanAvatar = sanitizeHttpUrl(fallbackAvatarUrl);
    const payload = {
      id: uid,
      username: cleanUsername,
      usernameLower: cleanUsername.toLowerCase(),
      avatar_url: cleanAvatar,
      bio: null,
      isPublic: true,
      followersCount: 0,
      followingCount: 0,
      favoriteTitleIds: [] as string[],
      created_at: serverTimestamp(),
    };
    await setDoc(ref, payload);
    return mapProfileDoc(uid, { ...payload, created_at: new Date() });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateProfile(
  uid: string,
  updates: {
    username?: string;
    bio?: string | null;
    isPublic?: boolean;
    favoriteTitleIds?: string[];
    accentColor?: AccentColor;
    libraryLayout?: LibraryLayout;
    profileBannerUrl?: string | null;
  },
): Promise<void> {
  const path = `profiles/${uid}`;
  const patch: Record<string, unknown> = {};

  if (updates.username !== undefined) {
    const cleanUsername = updates.username.trim().slice(0, LIMITS.USERNAME_MAX);
    if (!cleanUsername) {
      throw new Error('Username cannot be empty.');
    }
    patch.username = cleanUsername;
    patch.usernameLower = cleanUsername.toLowerCase();
  }
  if (updates.bio !== undefined) {
    patch.bio = updates.bio?.trim().slice(0, LIMITS.BIO_MAX) || null;
  }
  if (updates.isPublic !== undefined) {
    patch.isPublic = Boolean(updates.isPublic);
  }
  if (updates.favoriteTitleIds !== undefined) {
    patch.favoriteTitleIds = Array.from(
      new Set(updates.favoriteTitleIds.filter(Boolean)),
    ).slice(0, LIMITS.FAVORITES_MAX);
  }
  if (updates.accentColor !== undefined && (ACCENT_COLORS as string[]).includes(updates.accentColor)) {
    patch.accentColor = updates.accentColor;
  }
  if (updates.libraryLayout !== undefined && (LIBRARY_LAYOUTS as string[]).includes(updates.libraryLayout)) {
    patch.libraryLayout = updates.libraryLayout;
  }
  if (updates.profileBannerUrl !== undefined) {
    patch.profileBannerUrl = updates.profileBannerUrl
      ? sanitizeHttpUrl(updates.profileBannerUrl)
      : null;
  }

  if (Object.keys(patch).length === 0) return;

  try {
    await updateDoc(doc(db, 'profiles', uid), patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function getLibraryDocId(uid: string, titleId: string): string {
  return `${uid}_${titleId}`;
}

export async function listUserLibrary(uid: string): Promise<LibraryEntryRecord[]> {
  const path = 'user_library';
  const batchSize = 250;
  const collected: LibraryEntryRecord[] = [];
  let cursor: QueryDocumentSnapshot<DocumentData> | null = null;

  try {
    while (true) {
      const constraints: QueryConstraint[] = cursor
        ? [where('user_id', '==', uid), startAfter(cursor), limit(batchSize)]
        : [where('user_id', '==', uid), limit(batchSize)];
      const q = query(collection(db, path), ...constraints);
      const snap: QuerySnapshot<DocumentData> = await getDocs(q);
      collected.push(...snap.docs.map((d) => mapLibraryDoc(d.id, d.data())));
      if (snap.docs.length < batchSize) break;
      cursor = snap.docs[snap.docs.length - 1];
    }
    return collected.sort((a, b) => {
      const aTime = a.updated_at?.getTime() ?? 0;
      const bTime = b.updated_at?.getTime() ?? 0;
      return bTime - aTime;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function getLibraryEntry(
  uid: string,
  titleId: string,
): Promise<LibraryEntryRecord | null> {
  const entryId = getLibraryDocId(uid, titleId);
  const path = `user_library/${entryId}`;
  try {
    const snap = await getDoc(doc(db, 'user_library', entryId));
    if (!snap.exists()) return null;
    return mapLibraryDoc(snap.id, snap.data());
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function addOrSetLibraryEntry(
  uid: string,
  title: TitleRecord,
  readingStatus: ReadingStatus,
  currentChapter = 0,
  totalChapters: number | null = null,
): Promise<LibraryEntryRecord> {
  const entryId = getLibraryDocId(uid, title.id);
  const path = `user_library/${entryId}`;
  const clampedChapter = Math.max(0, Math.min(LIMITS.CHAPTER_MAX, Math.floor(currentChapter)));
  const clampedTotal =
    totalChapters !== null && Number.isFinite(totalChapters) && totalChapters >= 1
      ? Math.min(LIMITS.CHAPTER_MAX, Math.floor(totalChapters))
      : null;

  try {
    const ref = doc(db, 'user_library', entryId);
    const payload = {
      user_id: uid,
      title_id: title.id,
      reading_status: readingStatus,
      current_chapter: clampedChapter,
      total_chapters: clampedTotal,
      title_name: title.title.slice(0, LIMITS.TITLE_MAX),
      title_author: title.author ? title.author.slice(0, LIMITS.AUTHOR_MAX) : null,
      title_type: title.type,
      title_status: title.status,
      title_cover_url: sanitizeHttpUrl(title.cover_url),
      updated_at: serverTimestamp(),
    };
    await setDoc(ref, payload);
    return mapLibraryDoc(entryId, { ...payload, updated_at: new Date() });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateLibraryEntry(
  uid: string,
  titleId: string,
  updates: {
    reading_status?: ReadingStatus;
    current_chapter?: number;
    total_chapters?: number | null;
  },
): Promise<void> {
  const entryId = getLibraryDocId(uid, titleId);
  const path = `user_library/${entryId}`;
  const payload: Record<string, unknown> = {
    updated_at: serverTimestamp(),
  };
  if (updates.reading_status !== undefined) {
    payload.reading_status = updates.reading_status;
  }
  if (updates.current_chapter !== undefined) {
    payload.current_chapter = Math.max(
      0,
      Math.min(LIMITS.CHAPTER_MAX, Math.floor(updates.current_chapter)),
    );
  }
  if (updates.total_chapters !== undefined) {
    payload.total_chapters =
      updates.total_chapters === null
        ? null
        : Math.max(1, Math.min(LIMITS.CHAPTER_MAX, Math.floor(updates.total_chapters)));
  }

  try {
    await updateDoc(doc(db, 'user_library', entryId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function removeLibraryEntry(uid: string, titleId: string): Promise<void> {
  const entryId = getLibraryDocId(uid, titleId);
  const path = `user_library/${entryId}`;
  try {
    await deleteDoc(doc(db, 'user_library', entryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export interface DuplicateGroup {
  normalizedTitle: string;
  kept: TitleRecord;
  duplicates: TitleRecord[];
}

export interface DedupeResult {
  removed: number;
  reassigned: number;
  kept: number;
  summary: string;
}

function scoreTitleCompleteness(item: TitleRecord): number {
  let score = 0;
  if (item.author && item.author.trim() && item.author.trim() !== '_') score += 1;
  if (item.description && item.description.trim()) score += 1;
  if (item.cover_url && item.cover_url.trim()) score += 1;
  if (item.type) score += 1;
  if (item.status) score += 1;
  if (item.genres.length > 0) score += 1;
  return score;
}

function pickKeeper(group: TitleRecord[]): { kept: TitleRecord; duplicates: TitleRecord[] } {
  const sorted = [...group].sort((a, b) => {
    const scoreDiff = scoreTitleCompleteness(b) - scoreTitleCompleteness(a);
    if (scoreDiff !== 0) return scoreDiff;
    const aTime = a.created_at?.getTime() ?? Number.MAX_SAFE_INTEGER;
    const bTime = b.created_at?.getTime() ?? Number.MAX_SAFE_INTEGER;
    if (aTime !== bTime) return aTime - bTime;
    return a.id.localeCompare(b.id);
  });
  return { kept: sorted[0], duplicates: sorted.slice(1) };
}

export async function analyzeDuplicateTitles(): Promise<{
  totalTitles: number;
  uniqueCount: number;
  duplicateCount: number;
  groups: DuplicateGroup[];
}> {
  const { items } = await listAllRemainingTitles(null, 250);
  const grouped = new Map<string, TitleRecord[]>();

  for (const item of items) {
    const key = item.title.trim().toLowerCase();
    const bucket = grouped.get(key);
    if (bucket) {
      bucket.push(item);
    } else {
      grouped.set(key, [item]);
    }
  }

  const groups: DuplicateGroup[] = [];
  let duplicateCount = 0;

  for (const [normalizedTitle, bucket] of grouped.entries()) {
    if (bucket.length > 1) {
      const { kept, duplicates } = pickKeeper(bucket);
      groups.push({ normalizedTitle, kept, duplicates });
      duplicateCount += duplicates.length;
    }
  }

  return {
    totalTitles: items.length,
    uniqueCount: grouped.size,
    duplicateCount,
    groups,
  };
}

export async function deduplicateTitles(
  uid: string,
  onStatus?: (message: string) => void,
): Promise<DedupeResult> {
  onStatus?.('Scanning all titles...');
  const analysis = await analyzeDuplicateTitles();
  if (analysis.duplicateCount === 0) {
    return {
      removed: 0,
      reassigned: 0,
      kept: analysis.uniqueCount,
      summary: `Removed 0 duplicates, reassigned 0 library entries, kept ${analysis.uniqueCount} unique titles.`,
    };
  }

  onStatus?.('Checking library references...');
  const libraryEntries = await listUserLibrary(uid);
  const libByTitleId = new Map<string, LibraryEntryRecord>();
  for (const entry of libraryEntries) {
    libByTitleId.set(entry.title_id, entry);
  }

  // Step 1: Compute conflict-free library reassignments before deleting any duplicates
  type PendingOp =
    | { kind: 'set'; entryId: string; data: Record<string, unknown> }
    | { kind: 'update'; entryId: string; data: Record<string, unknown> }
    | { kind: 'delete'; path: 'user_library' | 'titles'; id: string };

  const libraryOps: PendingOp[] = [];
  const titleDeleteOps: PendingOp[] = [];
  let reassignedCount = 0;

  for (const group of analysis.groups) {
    const existingKept = libByTitleId.get(group.kept.id);
    const dupEntries: LibraryEntryRecord[] = [];
    for (const dup of group.duplicates) {
      const dupEntry = libByTitleId.get(dup.id);
      if (dupEntry) {
        dupEntries.push(dupEntry);
      }
      titleDeleteOps.push({ kind: 'delete', path: 'titles', id: dup.id });
    }

    if (dupEntries.length > 0) {
      let bestStatus: ReadingStatus = existingKept?.reading_status ?? dupEntries[0].reading_status;
      let maxChapter = existingKept?.current_chapter ?? 0;
      let totalChapters: number | null = existingKept?.total_chapters ?? null;

      for (const de of dupEntries) {
        if (de.current_chapter > maxChapter) {
          maxChapter = de.current_chapter;
          if (!existingKept) bestStatus = de.reading_status;
        }
        if (totalChapters === null && de.total_chapters !== null) {
          totalChapters = de.total_chapters;
        }
        libraryOps.push({ kind: 'delete', path: 'user_library', id: de.id });
      }

      const keptEntryId = getLibraryDocId(uid, group.kept.id);
      if (existingKept) {
        libraryOps.push({
          kind: 'update',
          entryId: keptEntryId,
          data: {
            reading_status: bestStatus,
            current_chapter: maxChapter,
            total_chapters: totalChapters,
            updated_at: serverTimestamp(),
          },
        });
      } else {
        libraryOps.push({
          kind: 'set',
          entryId: keptEntryId,
          data: {
            user_id: uid,
            title_id: group.kept.id,
            reading_status: bestStatus,
            current_chapter: maxChapter,
            total_chapters: totalChapters,
            title_name: group.kept.title.slice(0, LIMITS.TITLE_MAX),
            title_author: group.kept.author
              ? group.kept.author.slice(0, LIMITS.AUTHOR_MAX)
              : null,
            title_type: group.kept.type,
            title_status: group.kept.status,
            title_cover_url: sanitizeHttpUrl(group.kept.cover_url),
            updated_at: serverTimestamp(),
          },
        });
      }
      reassignedCount += dupEntries.length;
    }
  }

  // Commit library reassignments FIRST in chunks of 100
  const commitOps = async (ops: PendingOp[], label: string) => {
    const chunkSize = 100;
    for (let i = 0; i < ops.length; i += chunkSize) {
      const chunk = ops.slice(i, i + chunkSize);
      onStatus?.(`${label} (${Math.min(i + chunk.length, ops.length)}/${ops.length})...`);
      const batch = writeBatch(db);
      for (const op of chunk) {
        if (op.kind === 'set') {
          batch.set(doc(db, 'user_library', op.entryId), op.data);
        } else if (op.kind === 'update') {
          batch.update(doc(db, 'user_library', op.entryId), op.data);
        } else {
          batch.delete(doc(db, op.path, op.id));
        }
      }
      try {
        await batch.commit();
      } catch (error) {
        handleFirestoreError(
          error,
          OperationType.WRITE,
          opPathLabel(chunk),
        );
      }
    }
  };

  const opPathLabel = (ops: PendingOp[]): string => {
    const first = ops[0];
    if (!first) return 'titles';
    return first.kind === 'delete' ? first.path : 'user_library';
  };

  if (libraryOps.length > 0) {
    await commitOps(libraryOps, 'Reassigning library entries');
  }

  // Step 2: Delete duplicate title documents
  await commitOps(titleDeleteOps, 'Removing duplicate titles');

  const removed = analysis.duplicateCount;
  const kept = analysis.uniqueCount;
  return {
    removed,
    reassigned: reassignedCount,
    kept,
    summary: `Removed ${removed} duplicates, reassigned ${reassignedCount} library entries, kept ${kept} unique titles.`,
  };
}

// --- Phase 2: Title Metadata Extensions & Moderation ---

export async function updateTitleMetadata(
  titleId: string,
  updates: {
    genres?: string[];
    tags?: string[];
    related_title_ids?: string[];
    related_titles?: RelatedTitleEntry[];
    characters?: CharacterEntry[];
    where_to_read?: WhereToReadLink[];
    status?: PublicationStatus | null;
  },
): Promise<void> {
  const path = `titles/${titleId}`;
  const payload: Record<string, unknown> = {};
  if (updates.genres !== undefined) payload.genres = parseGenres(updates.genres);
  if (updates.tags !== undefined) payload.tags = parseTags(updates.tags);
  if (updates.related_titles !== undefined) {
    const seen = new Set<string>();
    const cleanEntries: RelatedTitleEntry[] = [];
    for (const item of updates.related_titles) {
      const tid = item.title_id.trim();
      const tname = item.title_name.trim().slice(0, LIMITS.TITLE_MAX);
      if (!tid || !tname || tid === titleId || seen.has(tid)) continue;
      seen.add(tid);
      cleanEntries.push({
        title_id: tid.slice(0, 128),
        title_name: tname,
        relation: normalizeRelatedTitleRelation(item.relation),
      });
      if (cleanEntries.length >= LIMITS.RELATED_MAX) break;
    }
    payload.related_titles = cleanEntries;
    payload.related_title_ids = cleanEntries.map((e) => e.title_id);
  } else if (updates.related_title_ids !== undefined) {
    payload.related_title_ids = Array.from(new Set(updates.related_title_ids))
      .filter((rid) => rid !== titleId)
      .slice(0, LIMITS.RELATED_MAX);
  }
  if (updates.characters !== undefined) {
    payload.characters = updates.characters.slice(0, LIMITS.CHARACTERS_MAX).map((c) => ({
      name: c.name.trim().slice(0, 80),
      role: c.role?.trim().slice(0, 40) || null,
      description: c.description?.trim().slice(0, LIMITS.CHARACTER_DESC_MAX) || null,
      image_url: sanitizeHttpUrl(c.image_url),
    }));
  }
  if (updates.where_to_read !== undefined) {
    payload.where_to_read = updates.where_to_read
      .filter((l) => l.label.trim() && sanitizeHttpUrl(l.url))
      .slice(0, LIMITS.LINKS_MAX)
      .map((l) => ({
        label: l.label.trim().slice(0, LIMITS.SUGGESTION_LABEL_MAX),
        url: sanitizeHttpUrl(l.url)!,
      }));
  }
  if (updates.status !== undefined) payload.status = updates.status;

  try {
    await updateDoc(doc(db, 'titles', titleId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function getTitlesByIds(ids: string[]): Promise<TitleRecord[]> {
  const uniqueIds = Array.from(new Set(ids)).filter(Boolean).slice(0, LIMITS.RELATED_MAX);
  if (uniqueIds.length === 0) return [];
  const results = await Promise.all(uniqueIds.map((id) => getTitleById(id)));
  return results.filter((t): t is TitleRecord => t !== null);
}

export async function getMoreLikeThis(
  current: TitleRecord,
  allTitles?: TitleRecord[],
): Promise<TitleRecord[]> {
  if (!current.type || current.genres.length < 2) return [];
  const pool = allTitles ?? (await listAllRemainingTitles(null, 250)).items;
  const currentGenres = new Set(current.genres.map((g) => g.toLowerCase()));

  return pool
    .filter((candidate) => candidate.id !== current.id && candidate.type === current.type)
    .map((candidate) => {
      const overlap = candidate.genres.filter((g) =>
        currentGenres.has(g.toLowerCase()),
      ).length;
      return { candidate, overlap };
    })
    .filter((entry) => entry.overlap >= 2)
    .sort((a, b) => b.overlap - a.overlap)
    .slice(0, 10)
    .map((entry) => entry.candidate);
}

export interface FormatRelatedShelves {
  manga: TitleRecord[];
  manhwa: TitleRecord[];
  novel: TitleRecord[];
}

export async function getMoreLikeThisByFormat(
  current: TitleRecord,
  allTitles?: TitleRecord[],
): Promise<FormatRelatedShelves> {
  if (current.genres.length === 0) {
    return { manga: [], manhwa: [], novel: [] };
  }
  const pool = allTitles ?? (await listAllRemainingTitles(null, 250)).items;
  const currentGenres = new Set(current.genres.map((g) => g.trim().toLowerCase()));

  const matchFormat = (format: 'manga' | 'manhwa' | 'novel'): TitleRecord[] => {
    const scored = pool
      .filter((candidate) => candidate.id !== current.id && candidate.type === format)
      .map((candidate) => {
        const overlap = candidate.genres.filter((g) =>
          currentGenres.has(g.trim().toLowerCase()),
        ).length;
        return { candidate, overlap };
      });

    const strong = scored.filter((entry) => entry.overlap >= 2);
    const chosen =
      strong.length >= 2 ? strong : scored.filter((entry) => entry.overlap >= 1);

    return chosen
      .sort((a, b) => {
        if (b.overlap !== a.overlap) return b.overlap - a.overlap;
        return a.candidate.title.localeCompare(b.candidate.title);
      })
      .slice(0, 10)
      .map((entry) => entry.candidate);
  };

  return {
    manga: matchFormat('manga'),
    manhwa: matchFormat('manhwa'),
    novel: matchFormat('novel'),
  };
}

function mapSuggestionDoc(id: string, data: Record<string, unknown>): TitleSuggestionRecord {
  const kindRaw = data.kind;
  const kind: SuggestionKind =
    kindRaw === 'status_update'
      ? 'status_update'
      : kindRaw === 'description_update'
        ? 'description_update'
        : kindRaw === 'character_suggestion'
          ? 'character_suggestion'
          : kindRaw === 'genres'
            ? 'genres'
            : kindRaw === 'hiatus'
              ? 'hiatus'
              : 'where_to_read';
  const statusRaw = data.status;
  const status: SuggestionStatus =
    statusRaw === 'approved' || statusRaw === 'rejected' ? statusRaw : 'pending';

  return {
    id,
    title_id: String(data.title_id ?? ''),
    title_name: String(data.title_name ?? ''),
    kind,
    label: String(data.label ?? ''),
    url: typeof data.url === 'string' ? sanitizeHttpUrl(data.url) : null,
    suggested_status: normalizePublicationStatus(
      typeof data.suggested_status === 'string' ? data.suggested_status : null,
    ),
    suggested_description:
      typeof data.suggested_description === 'string' && data.suggested_description
        ? data.suggested_description
        : null,
    suggested_genres: Array.isArray(data.suggested_genres)
      ? parseGenres(
          data.suggested_genres.filter((g): g is string => typeof g === 'string'),
        )
      : null,
    character_name:
      typeof data.character_name === 'string' && data.character_name
        ? data.character_name
        : null,
    character_role:
      typeof data.character_role === 'string' && data.character_role
        ? data.character_role
        : null,
    hiatus_reason:
      typeof data.hiatus_reason === 'string' && data.hiatus_reason
        ? data.hiatus_reason
        : null,
    hiatus_start_date:
      typeof data.hiatus_start_date === 'string' && data.hiatus_start_date
        ? data.hiatus_start_date
        : null,
    expected_return_date:
      typeof data.expected_return_date === 'string' && data.expected_return_date
        ? data.expected_return_date
        : null,
    delay_note:
      typeof data.delay_note === 'string' && data.delay_note
        ? data.delay_note
        : null,
    notes: typeof data.notes === 'string' && data.notes ? data.notes : null,
    status,
    submitted_by: String(data.submitted_by ?? ''),
    created_at: toDate(data.created_at),
    reviewed_by: typeof data.reviewed_by === 'string' ? data.reviewed_by : null,
    reviewed_at: toDate(data.reviewed_at),
  };
}

export async function createTitleSuggestion(input: {
  title_id: string;
  title_name: string;
  kind: SuggestionKind;
  label: string;
  url?: string | null;
  suggested_status?: PublicationStatus | null;
  suggested_description?: string | null;
  suggested_genres?: string[] | null;
  character_name?: string | null;
  character_role?: string | null;
  hiatus_reason?: string | null;
  hiatus_start_date?: string | null;
  expected_return_date?: string | null;
  delay_note?: string | null;
  notes?: string | null;
  submitted_by: string;
}): Promise<TitleSuggestionRecord> {
  const path = 'title_suggestions';
  const label = input.label.trim().slice(0, LIMITS.SUGGESTION_LABEL_MAX);
  if (!label) throw new Error('Label is required.');

  const cleanUrl =
    input.kind === 'where_to_read' || input.kind === 'character_suggestion'
      ? sanitizeHttpUrl(input.url)
      : null;
  if (input.kind === 'where_to_read' && !cleanUrl) {
    throw new Error('Please provide a valid http:// or https:// URL.');
  }

  const cleanDescription =
    input.kind === 'description_update'
      ? input.suggested_description?.trim().slice(0, LIMITS.DESCRIPTION_MAX) || null
      : null;
  if (input.kind === 'description_update' && !cleanDescription) {
    throw new Error('Please enter a suggested description.');
  }

  const cleanGenres =
    input.kind === 'genres' ? parseGenres(input.suggested_genres ?? []) : null;

  const cleanCharName =
    input.kind === 'character_suggestion'
      ? input.character_name?.trim().slice(0, 80) || null
      : null;
  if (input.kind === 'character_suggestion' && !cleanCharName) {
    throw new Error('Please enter a character name.');
  }
  const cleanCharRole =
    input.kind === 'character_suggestion'
      ? input.character_role?.trim().slice(0, 40) || null
      : null;

  const ref = doc(collection(db, path));
  const payload = {
    title_id: input.title_id,
    title_name: input.title_name.trim().slice(0, LIMITS.TITLE_MAX),
    kind: input.kind,
    label,
    url: cleanUrl,
    suggested_status: input.kind === 'status_update' ? (input.suggested_status ?? null) : null,
    suggested_description: cleanDescription,
    suggested_genres: cleanGenres,
    character_name: cleanCharName,
    character_role: cleanCharRole,
    hiatus_reason:
      input.kind === 'hiatus' ? input.hiatus_reason?.trim().slice(0, 500) || null : null,
    hiatus_start_date:
      input.kind === 'hiatus'
        ? input.hiatus_start_date?.trim().slice(0, 40) || null
        : null,
    expected_return_date:
      input.kind === 'hiatus'
        ? input.expected_return_date?.trim().slice(0, 40) || null
        : null,
    delay_note:
      input.kind === 'hiatus' ? input.delay_note?.trim().slice(0, 500) || null : null,
    notes: input.notes?.trim().slice(0, LIMITS.SUGGESTION_NOTES_MAX) || null,
    status: 'pending' as const,
    submitted_by: input.submitted_by,
    created_at: serverTimestamp(),
    reviewed_by: null,
    reviewed_at: null,
  };

  try {
    await setDoc(ref, payload);
    return mapSuggestionDoc(ref.id, { ...payload, created_at: new Date() });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function listPendingSuggestions(): Promise<TitleSuggestionRecord[]> {
  const path = 'title_suggestions';
  try {
    const q = query(collection(db, path), where('status', '==', 'pending'), limit(150));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapSuggestionDoc(d.id, d.data()))
      .sort((a, b) => (b.created_at?.getTime() ?? 0) - (a.created_at?.getTime() ?? 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function approveSuggestion(
  suggestion: TitleSuggestionRecord,
  reviewerUid: string,
): Promise<void> {
  const titleRecord = await getTitleById(suggestion.title_id);
  if (!titleRecord) {
    throw new Error('Target title no longer exists.');
  }

  const batch = writeBatch(db);
  const titleUpdates: Record<string, unknown> = {};

  if (suggestion.kind === 'where_to_read' && suggestion.url) {
    const existsAlready = titleRecord.where_to_read.some(
      (link) => link.url === suggestion.url,
    );
    if (!existsAlready) {
      titleUpdates.where_to_read = [
        ...titleRecord.where_to_read,
        { label: suggestion.label, url: suggestion.url },
      ].slice(0, LIMITS.LINKS_MAX);
    }
  } else if (suggestion.kind === 'status_update' && suggestion.suggested_status) {
    titleUpdates.status = suggestion.suggested_status;
  } else if (suggestion.kind === 'description_update' && suggestion.suggested_description) {
    titleUpdates.description = suggestion.suggested_description.slice(0, LIMITS.DESCRIPTION_MAX);
  } else if (suggestion.kind === 'character_suggestion' && suggestion.character_name) {
    const lowerName = suggestion.character_name.trim().toLowerCase();
    const existsAlready = titleRecord.characters.some(
      (c) => c.name.trim().toLowerCase() === lowerName,
    );
    if (!existsAlready) {
      titleUpdates.characters = [
        ...titleRecord.characters,
        {
          name: suggestion.character_name.trim().slice(0, 80),
          role: suggestion.character_role?.trim().slice(0, 40) || null,
          description: suggestion.notes?.trim().slice(0, LIMITS.CHARACTER_DESC_MAX) || null,
          image_url: sanitizeHttpUrl(suggestion.url),
        },
      ].slice(0, LIMITS.CHARACTERS_MAX);
    }
  } else if (suggestion.kind === 'genres') {
    titleUpdates.genres = parseGenres(suggestion.suggested_genres ?? []);
  } else if (suggestion.kind === 'hiatus') {
    titleUpdates.status = 'Hiatus';
    titleUpdates.hiatusReason = suggestion.hiatus_reason?.trim().slice(0, 500) || null;
    titleUpdates.hiatusStartDate =
      suggestion.hiatus_start_date?.trim().slice(0, 40) || null;
    titleUpdates.expectedReturnDate =
      suggestion.expected_return_date?.trim().slice(0, 40) || null;
    titleUpdates.delayNote = suggestion.delay_note?.trim().slice(0, 500) || null;
  }

  if (Object.keys(titleUpdates).length > 0) {
    batch.update(doc(db, 'titles', suggestion.title_id), titleUpdates);
  }

  batch.update(doc(db, 'title_suggestions', suggestion.id), {
    status: 'approved',
    reviewed_by: reviewerUid,
    reviewed_at: serverTimestamp(),
  });

  try {
    await batch.commit();
    if (suggestion.kind === 'hiatus') {
      const { notifyTitleFollowers } = await import('./phase4b');
      void notifyTitleFollowers({
        titleId: suggestion.title_id,
        titleName: titleRecord.title,
        updateTitle: `Hiatus update: ${titleRecord.title}`,
        message:
          suggestion.hiatus_reason?.trim() ||
          `${titleRecord.title} has been placed on hiatus${suggestion.expected_return_date ? ` (expected return: ${suggestion.expected_return_date})` : ''}.`,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'title_suggestions');
  }
}

export async function rejectSuggestion(
  suggestionId: string,
  reviewerUid: string,
): Promise<void> {
  const path = `title_suggestions/${suggestionId}`;
  try {
    await updateDoc(doc(db, 'title_suggestions', suggestionId), {
      status: 'rejected',
      reviewed_by: reviewerUid,
      reviewed_at: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// --- Batch Metadata Backfill & Genre Normalization ---

export interface TitleBackfillPatch {
  titleId: string;
  genres?: string[];
  cover_url?: string | null;
  where_to_read?: WhereToReadLink[];
}

export async function applyBackfillUpdates(
  patches: TitleBackfillPatch[],
  chunkSize = 50,
  onProgress?: (done: number, total: number) => void,
): Promise<number> {
  let updated = 0;
  const total = patches.length;

  for (let start = 0; start < total; start += chunkSize) {
    const chunk = patches.slice(start, start + chunkSize);
    const batch = writeBatch(db);
    let ops = 0;

    for (const patch of chunk) {
      const payload: Record<string, unknown> = {};
      if (patch.genres !== undefined) {
        payload.genres = parseGenres(patch.genres);
      }
      if (patch.cover_url !== undefined) {
        payload.cover_url = sanitizeHttpUrl(patch.cover_url);
      }
      if (patch.where_to_read !== undefined) {
        payload.where_to_read = patch.where_to_read
          .filter((l) => l.label.trim() && sanitizeHttpUrl(l.url))
          .slice(0, LIMITS.LINKS_MAX)
          .map((l) => ({
            label: l.label.trim().slice(0, LIMITS.SUGGESTION_LABEL_MAX),
            url: sanitizeHttpUrl(l.url)!,
          }));
      }
      if (Object.keys(payload).length > 0) {
        batch.update(doc(db, 'titles', patch.titleId), payload);
        ops += 1;
      }
    }

    if (ops > 0) {
      try {
        await batch.commit();
        updated += ops;
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, 'titles');
      }
    }

    onProgress?.(Math.min(start + chunk.length, total), total);
  }

  return updated;
}

export async function applyGenreNormalization(
  updates: Array<{ titleId: string; genres: string[] }>,
  chunkSize = 50,
  onProgress?: (done: number, total: number) => void,
): Promise<number> {
  return applyBackfillUpdates(
    updates.map((u) => ({ titleId: u.titleId, genres: u.genres })),
    chunkSize,
    onProgress,
  );
}

// --- Aggregate Activity Stats (/title_stats) ---

function mapTitleStatsDoc(id: string, data: Record<string, unknown>): TitleStatsRecord {
  return {
    title_id: String(data.title_id ?? id),
    total_adds:
      typeof data.total_adds === 'number' && Number.isFinite(data.total_adds)
        ? Math.max(0, Math.floor(data.total_adds))
        : 0,
    recent_adds:
      typeof data.recent_adds === 'number' && Number.isFinite(data.recent_adds)
        ? Math.max(0, Math.floor(data.recent_adds))
        : 0,
    completed_adds:
      typeof data.completed_adds === 'number' && Number.isFinite(data.completed_adds)
        ? Math.max(0, Math.floor(data.completed_adds))
        : 0,
    is_seeded: data.is_seeded === true,
    updated_at: toDate(data.updated_at),
  };
}

export async function listTitleStats(): Promise<TitleStatsRecord[]> {
  const path = 'title_stats';
  const collected: TitleStatsRecord[] = [];
  const batchSize = 250;
  let cursor: QueryDocumentSnapshot<DocumentData> | null = null;

  try {
    while (true) {
      const constraints: QueryConstraint[] = cursor
        ? [startAfter(cursor), limit(batchSize)]
        : [limit(batchSize)];
      const q = query(collection(db, path), ...constraints);
      const snap: QuerySnapshot<DocumentData> = await getDocs(q);
      collected.push(...snap.docs.map((d) => mapTitleStatsDoc(d.id, d.data())));
      if (snap.docs.length < batchSize) break;
      cursor = snap.docs[snap.docs.length - 1];
    }
    return collected;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function bumpTitleStats(
  titleId: string,
  delta: { total?: number; recent?: number; completed?: number },
): Promise<void> {
  const path = `title_stats/${titleId}`;
  try {
    const ref = doc(db, 'title_stats', titleId);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      const total = Math.max(0, Math.min(1, delta.total ?? 0));
      const recent = Math.max(0, Math.min(1, delta.recent ?? 0));
      const completed = Math.max(0, Math.min(1, delta.completed ?? 0));
      if (total === 0 && recent === 0 && completed === 0) return;
      await setDoc(ref, {
        title_id: titleId,
        total_adds: total,
        recent_adds: recent,
        completed_adds: completed,
        is_seeded: false,
        updated_at: serverTimestamp(),
      });
      return;
    }

    const curr = mapTitleStatsDoc(snap.id, snap.data());
    await updateDoc(ref, {
      total_adds: Math.max(0, curr.total_adds + (delta.total ?? 0)),
      recent_adds: Math.max(0, curr.recent_adds + (delta.recent ?? 0)),
      completed_adds: Math.max(0, curr.completed_adds + (delta.completed ?? 0)),
      updated_at: serverTimestamp(),
    });
  } catch {
    // Non-fatal counter sync so library updates never break
  }
}

export async function seedTitleActivityStats(
  titles: TitleRecord[],
): Promise<{ seededCount: number; popularCount: number; trendingCount: number; gemsCount: number }> {
  if (titles.length === 0) {
    return { seededCount: 0, popularCount: 0, trendingCount: 0, gemsCount: 0 };
  }

  // Spread test activity deterministically across DISTINCT subsets of titles (A–Z order)
  const ordered = [...titles].sort((a, b) => a.title.localeCompare(b.title));
  const picks = ordered.slice(0, Math.min(24, ordered.length));
  const popularSlice = picks.slice(0, Math.min(8, picks.length));
  const trendingSlice = picks.slice(Math.min(8, picks.length), Math.min(16, picks.length));
  const gemsSlice = picks.slice(Math.min(16, picks.length), Math.min(24, picks.length));

  const batch = writeBatch(db);
  let seededCount = 0;

  popularSlice.forEach((item, idx) => {
    const total = 28 - idx * 2; // 28, 26, 24...
    const completed = Math.max(2, Math.floor(total * 0.45));
    batch.set(doc(db, 'title_stats', item.id), {
      title_id: item.id,
      total_adds: total,
      recent_adds: idx < 2 ? 2 : 0,
      completed_adds: completed,
      is_seeded: true,
      updated_at: serverTimestamp(),
    });
    seededCount += 1;
  });

  trendingSlice.forEach((item, idx) => {
    const recent = 14 - idx; // 14, 13, 12...
    const total = recent + 4;
    batch.set(doc(db, 'title_stats', item.id), {
      title_id: item.id,
      total_adds: total,
      recent_adds: recent,
      completed_adds: Math.floor(total * 0.35),
      is_seeded: true,
      updated_at: serverTimestamp(),
    });
    seededCount += 1;
  });

  gemsSlice.forEach((item, idx) => {
    const total = 2 + (idx % 3); // 2..4 (<= 5 readers)
    const completed = idx % 2 === 0 ? total : Math.max(1, total - 1); // 75%–100% completed
    batch.set(doc(db, 'title_stats', item.id), {
      title_id: item.id,
      total_adds: total,
      recent_adds: 0,
      completed_adds: completed,
      is_seeded: true,
      updated_at: serverTimestamp(),
    });
    seededCount += 1;
  });

  try {
    await batch.commit();
    return {
      seededCount,
      popularCount: popularSlice.length,
      trendingCount: trendingSlice.length,
      gemsCount: gemsSlice.length,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'title_stats');
  }
}

export async function clearSeededTitleStats(): Promise<number> {
  const path = 'title_stats';
  try {
    const q = query(collection(db, path), where('is_seeded', '==', true), limit(250));
    const snap = await getDocs(q);
    if (snap.empty) return 0;
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    return snap.docs.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function seedExampleRichMetadata(
  titles: TitleRecord[],
): Promise<{ updatedTitles: number; matchedNames: string[]; skippedCount: number }> {
  if (titles.length === 0) {
    return { updatedTitles: 0, matchedNames: [], skippedCount: 0 };
  }

  const normalize = (value: string) =>
    value.trim().toLowerCase().replace(/\u2019/g, "'");

  const batch = writeBatch(db);
  const matchedNames: string[] = [];
  const touchedIds = new Set<string>();
  let updatedTitles = 0;
  let skippedCount = 0;

  for (const seed of EXAMPLE_RICH_SEEDS) {
    const terms = seed.matchTerms.map(normalize);

    // Prefer exact normalized match; fall back to startsWith / includes
    const matches = titles.filter((item) => {
      if (touchedIds.has(item.id)) return false;
      const name = normalize(item.title);
      return terms.includes(name);
    });

    const targets =
      matches.length > 0
        ? matches
        : titles.filter((item) => {
            if (touchedIds.has(item.id)) return false;
            const name = normalize(item.title);
            return terms.some((term) => name.startsWith(term) || name.includes(term));
          });

    for (const target of targets) {
      touchedIds.add(target.id);

      const existingUrls = new Set(target.where_to_read.map((l) => l.url));
      const mergedLinks: WhereToReadLink[] = [
        ...target.where_to_read,
        ...seed.where_to_read.filter((l) => !existingUrls.has(l.url)),
      ].slice(0, LIMITS.LINKS_MAX);

      const existingChars = new Set(
        target.characters.map((c) => normalize(c.name)),
      );
      const mergedChars: CharacterEntry[] = [
        ...target.characters,
        ...seed.characters.filter((c) => !existingChars.has(normalize(c.name))),
      ].slice(0, LIMITS.CHARACTERS_MAX);

      const payload: Record<string, unknown> = {};
      if (mergedLinks.length > target.where_to_read.length) {
        payload.where_to_read = mergedLinks;
      }
      if (mergedChars.length > target.characters.length) {
        payload.characters = mergedChars;
      }

      if (Object.keys(payload).length > 0) {
        batch.update(doc(db, 'titles', target.id), payload);
        updatedTitles += 1;
        matchedNames.push(target.title);
      } else {
        skippedCount += 1;
      }
    }
  }

  if (updatedTitles > 0) {
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'titles');
    }
  }

  return { updatedTitles, matchedNames, skippedCount };
}

// --- Phase 3A: Dual Ratings, Book-Level Reviews, Likes, Replies & External Discussion ---

export async function getTitlesByIdsBatch(ids: string[]): Promise<TitleRecord[]> {
  const uniqueIds = Array.from(new Set(ids)).filter(Boolean).slice(0, 60);
  if (uniqueIds.length === 0) return [];
  const results = await Promise.all(uniqueIds.map((id) => getTitleById(id)));
  return results.filter((t): t is TitleRecord => t !== null);
}

export async function setTitleOngoingAndClearHiatus(titleId: string): Promise<void> {
  const path = `titles/${titleId}`;
  try {
    await updateDoc(doc(db, 'titles', titleId), {
      status: 'Ongoing',
      hiatusReason: null,
      hiatusStartDate: null,
      expectedReturnDate: null,
      delayNote: null,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateTitleWorldRating(
  titleId: string,
  worldRating: number | null,
  worldRatingSource: string | null,
): Promise<void> {
  const path = `titles/${titleId}`;
  const cleanScore =
    worldRating === null || !Number.isFinite(worldRating)
      ? null
      : Math.max(0, Math.min(10, Math.round(worldRating * 10) / 10));
  const cleanSource =
    cleanScore === null
      ? null
      : worldRatingSource?.trim().slice(0, LIMITS.WORLD_SOURCE_MAX) || 'External';

  try {
    await updateDoc(doc(db, 'titles', titleId), {
      world_rating: cleanScore,
      world_rating_source: cleanSource,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function applyWorldRatingBatch(
  updates: Array<{
    titleId: string;
    world_rating: number | null;
    world_rating_source: string | null;
  }>,
  chunkSize = 50,
  onProgress?: (done: number, total: number) => void,
): Promise<number> {
  let updated = 0;
  const total = updates.length;

  for (let start = 0; start < total; start += chunkSize) {
    const chunk = updates.slice(start, start + chunkSize);
    const batch = writeBatch(db);
    let ops = 0;

    for (const item of chunk) {
      const cleanScore =
        item.world_rating === null || !Number.isFinite(item.world_rating)
          ? null
          : Math.max(0, Math.min(10, Math.round(item.world_rating * 10) / 10));
      const cleanSource =
        cleanScore === null
          ? null
          : item.world_rating_source?.trim().slice(0, LIMITS.WORLD_SOURCE_MAX) || 'External';

      // Strictly update ONLY World rating fields — never touch ReadSpace ratings
      batch.update(doc(db, 'titles', item.titleId), {
        world_rating: cleanScore,
        world_rating_source: cleanSource,
      });
      ops += 1;
    }

    if (ops > 0) {
      try {
        await batch.commit();
        updated += ops;
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, 'titles');
      }
    }

    onProgress?.(Math.min(start + chunk.length, total), total);
  }

  return updated;
}

export type FullBackfillOperation =
  | {
      kind: 'create';
      input: NewTitleInput;
      world_rating: number | null;
      world_rating_source: string | null;
    }
  | {
      kind: 'update';
      titleId: string;
      titleLabel: string;
      world_rating: number | null;
      world_rating_source: string | null;
      fillGenres?: string[];
    };

export async function applyFullTitleWorldBackfill(
  ops: FullBackfillOperation[],
  uid: string,
  chunkSize = 50,
  onProgress?: (done: number, total: number) => void,
): Promise<{
  created: number;
  updated: number;
  failed: Array<{ title: string; reason: string }>;
}> {
  let created = 0;
  let updated = 0;
  const failed: Array<{ title: string; reason: string }> = [];
  const total = ops.length;

  for (let start = 0; start < total; start += chunkSize) {
    const chunk = ops.slice(start, start + chunkSize);
    const batch = writeBatch(db);
    let chunkCreates = 0;
    let chunkUpdates = 0;

    for (const op of chunk) {
      const cleanScore =
        op.world_rating === null || !Number.isFinite(op.world_rating)
          ? null
          : Math.max(0, Math.min(10, Math.round(op.world_rating * 10) / 10));
      const cleanSource =
        cleanScore === null
          ? null
          : op.world_rating_source?.trim().slice(0, LIMITS.WORLD_SOURCE_MAX) || 'External';

      if (op.kind === 'create') {
        try {
          const ref = doc(collection(db, 'titles'));
          const payload = buildTitlePayload(op.input, uid);
          payload.world_rating = cleanScore;
          payload.world_rating_source = cleanSource;
          batch.set(ref, payload);
          chunkCreates += 1;
        } catch (err) {
          failed.push({
            title: op.input.title || '(Untitled)',
            reason: err instanceof Error ? err.message : 'Invalid row data',
          });
        }
      } else {
        // Strictly update ONLY world_rating & world_rating_source (+ optional genres if currently empty)
        const patch: Record<string, unknown> = {
          world_rating: cleanScore,
          world_rating_source: cleanSource,
        };
        if (op.fillGenres && op.fillGenres.length > 0) {
          patch.genres = parseGenres(op.fillGenres);
        }
        batch.update(doc(db, 'titles', op.titleId), patch);
        chunkUpdates += 1;
      }
    }

    if (chunkCreates + chunkUpdates > 0) {
      try {
        await batch.commit();
        created += chunkCreates;
        updated += chunkUpdates;
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, 'titles');
      }
    }

    onProgress?.(Math.min(start + chunk.length, total), total);
  }

  return { created, updated, failed };
}

export function getRatingDocId(userId: string, titleId: string): string {
  return `${userId}_${titleId}`;
}

function mapRatingDoc(id: string, data: Record<string, unknown>): RatingRecord {
  return {
    id,
    userId: String(data.userId ?? ''),
    titleId: String(data.titleId ?? ''),
    score:
      typeof data.score === 'number' && Number.isFinite(data.score)
        ? Math.max(1, Math.min(10, Math.round(data.score)))
        : 1,
    createdAt: toDate(data.createdAt),
    updatedAt: toDate(data.updatedAt),
  };
}

export async function getUserRating(
  userId: string,
  titleId: string,
): Promise<RatingRecord | null> {
  const id = getRatingDocId(userId, titleId);
  const path = `ratings/${id}`;
  try {
    const snap = await getDoc(doc(db, 'ratings', id));
    if (!snap.exists()) return null;
    return mapRatingDoc(snap.id, snap.data());
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function recomputeTitleRatingAggregate(
  titleId: string,
): Promise<{ avg: number; count: number }> {
  const ratingsPath = 'ratings';
  let sum = 0;
  let count = 0;

  try {
    const q = query(collection(db, ratingsPath), where('titleId', '==', titleId));
    const snap = await getDocs(q);
    for (const d of snap.docs) {
      const score = d.data().score;
      if (typeof score === 'number' && Number.isFinite(score)) {
        sum += score;
        count += 1;
      }
    }
    const avg = count > 0 ? Math.round((sum / count) * 10) / 10 : 0;

    // Strictly update ONLY ReadSpace community aggregates — never touch world_rating
    await updateDoc(doc(db, 'titles', titleId), {
      readspace_rating_avg: avg,
      readspace_rating_count: count,
    });
    return { avg, count };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `titles/${titleId}`);
  }
}

export async function setUserRating(
  userId: string,
  titleId: string,
  score: number,
): Promise<{ rating: RatingRecord; avg: number; count: number }> {
  const cleanScore = Math.max(1, Math.min(10, Math.round(score)));
  const id = getRatingDocId(userId, titleId);
  const ref = doc(db, 'ratings', id);

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        score: cleanScore,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        userId,
        titleId,
        score: cleanScore,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    const agg = await recomputeTitleRatingAggregate(titleId);
    return {
      rating: {
        id,
        userId,
        titleId,
        score: cleanScore,
        createdAt: existing.exists() ? toDate(existing.data().createdAt) : new Date(),
        updatedAt: new Date(),
      },
      avg: agg.avg,
      count: agg.count,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `ratings/${id}`);
  }
}

export async function deleteUserRating(
  userId: string,
  titleId: string,
): Promise<{ avg: number; count: number }> {
  const id = getRatingDocId(userId, titleId);
  try {
    await deleteDoc(doc(db, 'ratings', id));
    return await recomputeTitleRatingAggregate(titleId);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `ratings/${id}`);
  }
}

export async function listRecentRatings(days = 7): Promise<RatingRecord[]> {
  const cutoffMs = Date.now() - days * 24 * 60 * 60 * 1000;
  try {
    const q = query(
      collection(db, 'ratings'),
      where('updatedAt', '>=', Timestamp.fromMillis(cutoffMs)),
      limit(300),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => mapRatingDoc(d.id, d.data()));
  } catch {
    // Fallback without inequality index if needed
    const snap = await getDocs(query(collection(db, 'ratings'), limit(300)));
    return snap.docs
      .map((d) => mapRatingDoc(d.id, d.data()))
      .filter((r) => r.updatedAt && r.updatedAt.getTime() >= cutoffMs);
  }
}

// --- Book-level ReadSpace Reviews ---

function mapReviewDoc(id: string, data: Record<string, unknown>): ReviewRecord {
  return {
    id,
    userId: String(data.userId ?? ''),
    titleId: String(data.titleId ?? ''),
    authorName: String(data.authorName ?? 'Reader'),
    text: String(data.text ?? ''),
    contains_spoilers: data.contains_spoilers === true,
    likesCount:
      typeof data.likesCount === 'number' && Number.isFinite(data.likesCount)
        ? Math.max(0, Math.floor(data.likesCount))
        : 0,
    replyCount:
      typeof data.replyCount === 'number' && Number.isFinite(data.replyCount)
        ? Math.max(0, Math.floor(data.replyCount))
        : 0,
    createdAt: toDate(data.createdAt),
  };
}

export async function listReviewsForTitle(titleId: string): Promise<ReviewRecord[]> {
  const path = 'reviews';
  try {
    const q = query(collection(db, path), where('titleId', '==', titleId), limit(150));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapReviewDoc(d.id, d.data()))
      .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createReview(input: {
  userId: string;
  titleId: string;
  authorName: string;
  text: string;
  contains_spoilers: boolean;
}): Promise<ReviewRecord> {
  const path = 'reviews';
  const cleanText = input.text.trim().slice(0, LIMITS.REVIEW_MAX);
  if (!cleanText) throw new Error('Review text cannot be empty.');
  const cleanAuthor = input.authorName.trim().slice(0, 60) || 'Reader';

  const ref = doc(collection(db, path));
  const payload = {
    userId: input.userId,
    titleId: input.titleId,
    authorName: cleanAuthor,
    text: cleanText,
    contains_spoilers: Boolean(input.contains_spoilers),
    likesCount: 0,
    replyCount: 0,
    createdAt: serverTimestamp(),
  };

  try {
    await setDoc(ref, payload);
    return mapReviewDoc(ref.id, { ...payload, createdAt: new Date() });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteReview(reviewId: string): Promise<void> {
  const path = `reviews/${reviewId}`;
  try {
    await deleteDoc(doc(db, 'reviews', reviewId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function getReviewLikeDocId(userId: string, reviewId: string): string {
  return `${userId}_${reviewId}`;
}

export async function listUserReviewLikes(userId: string): Promise<Set<string>> {
  try {
    const q = query(
      collection(db, 'review_likes'),
      where('userId', '==', userId),
      limit(500),
    );
    const snap = await getDocs(q);
    return new Set(snap.docs.map((d) => String(d.data().reviewId ?? '')));
  } catch (error) {
    console.error('Failed to load user review likes:', error);
    return new Set();
  }
}

export async function toggleReviewLike(
  userId: string,
  reviewId: string,
  _currentlyLiked: boolean,
): Promise<{ liked: boolean; likesCount: number }> {
  const likeId = getReviewLikeDocId(userId, reviewId);
  const likeRef = doc(db, 'review_likes', likeId);
  const reviewRef = doc(db, 'reviews', reviewId);

  try {
    const [reviewSnap, likeSnap] = await Promise.all([
      getDoc(reviewRef),
      getDoc(likeRef),
    ]);
    const currLikes = reviewSnap.exists()
      ? Math.max(0, Number(reviewSnap.data().likesCount ?? 0))
      : 0;

    if (likeSnap.exists()) {
      const nextLikes = Math.max(0, currLikes - 1);
      await deleteDoc(likeRef);
      if (reviewSnap.exists()) {
        await updateDoc(reviewRef, { likesCount: nextLikes });
      }
      return { liked: false, likesCount: nextLikes };
    } else {
      const nextLikes = currLikes + 1;
      await setDoc(likeRef, {
        userId,
        reviewId,
        createdAt: serverTimestamp(),
      });
      if (reviewSnap.exists()) {
        await updateDoc(reviewRef, { likesCount: nextLikes });
      }
      return { liked: true, likesCount: nextLikes };
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `review_likes/${likeId}`);
  }
}

function mapReplyDoc(id: string, data: Record<string, unknown>): ReviewReplyRecord {
  return {
    id,
    reviewId: String(data.reviewId ?? ''),
    userId: String(data.userId ?? ''),
    authorName: String(data.authorName ?? 'Reader'),
    text: String(data.text ?? ''),
    createdAt: toDate(data.createdAt),
  };
}

export async function listRepliesForReview(reviewId: string): Promise<ReviewReplyRecord[]> {
  try {
    const q = query(
      collection(db, 'review_replies'),
      where('reviewId', '==', reviewId),
      limit(150),
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapReplyDoc(d.id, d.data()))
      .sort((a, b) => (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'review_replies');
  }
}

export async function createReviewReply(input: {
  reviewId: string;
  userId: string;
  authorName: string;
  text: string;
}): Promise<{ reply: ReviewReplyRecord; replyCount: number }> {
  const cleanText = input.text.trim().slice(0, LIMITS.REPLY_MAX);
  if (!cleanText) throw new Error('Reply text cannot be empty.');
  const cleanAuthor = input.authorName.trim().slice(0, 60) || 'Reader';

  const replyRef = doc(collection(db, 'review_replies'));
  const reviewRef = doc(db, 'reviews', input.reviewId);
  const payload = {
    reviewId: input.reviewId,
    userId: input.userId,
    authorName: cleanAuthor,
    text: cleanText,
    createdAt: serverTimestamp(),
  };

  try {
    const reviewSnap = await getDoc(reviewRef);
    const currCount = reviewSnap.exists()
      ? Math.max(0, Number(reviewSnap.data().replyCount ?? 0))
      : 0;
    const nextCount = currCount + 1;
    await setDoc(replyRef, payload);
    await updateDoc(reviewRef, { replyCount: nextCount });
    return {
      reply: mapReplyDoc(replyRef.id, { ...payload, createdAt: new Date() }),
      replyCount: nextCount,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'review_replies');
  }
}

export async function deleteReviewReply(
  replyId: string,
  reviewId: string,
): Promise<number> {
  const replyRef = doc(db, 'review_replies', replyId);
  const reviewRef = doc(db, 'reviews', reviewId);
  try {
    const [replySnap, reviewSnap] = await Promise.all([
      getDoc(replyRef),
      getDoc(reviewRef),
    ]);
    const currCount = reviewSnap.exists()
      ? Math.max(0, Number(reviewSnap.data().replyCount ?? 0))
      : 0;
    if (!replySnap.exists()) return currCount;

    const nextCount = Math.max(0, currCount - 1);
    await deleteDoc(replyRef);
    if (reviewSnap.exists()) {
      await updateDoc(reviewRef, { replyCount: nextCount });
    }
    return nextCount;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `review_replies/${replyId}`);
  }
}

// --- Overall / External Discussion (Separate Realm, source: "external") ---

function mapExternalDiscussionDoc(
  id: string,
  data: Record<string, unknown>,
): ExternalDiscussionRecord {
  return {
    id,
    titleId: String(data.titleId ?? ''),
    source: 'external',
    label: String(data.label ?? 'External Note'),
    url: typeof data.url === 'string' ? sanitizeHttpUrl(data.url) : null,
    text: String(data.text ?? ''),
    submittedBy: String(data.submittedBy ?? ''),
    approved: data.approved === true,
    createdAt: toDate(data.createdAt),
  };
}

export async function listExternalDiscussions(
  titleId: string,
  includeUnapproved = false,
  viewerUid?: string | null,
): Promise<ExternalDiscussionRecord[]> {
  try {
    const q = query(
      collection(db, 'external_discussions'),
      where('titleId', '==', titleId),
      limit(100),
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapExternalDiscussionDoc(d.id, d.data()))
      .filter(
        (item) =>
          includeUnapproved ||
          item.approved ||
          (Boolean(viewerUid) && item.submittedBy === viewerUid),
      )
      .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'external_discussions');
  }
}

export async function createExternalDiscussion(input: {
  titleId: string;
  label: string;
  url?: string | null;
  text: string;
  submittedBy: string;
  autoApprove?: boolean;
}): Promise<ExternalDiscussionRecord> {
  const cleanLabel = input.label.trim().slice(0, LIMITS.EXTERNAL_LABEL_MAX);
  const cleanText = input.text.trim().slice(0, LIMITS.REVIEW_MAX);
  if (!cleanLabel) throw new Error('Source label is required.');
  if (!cleanText) throw new Error('Discussion note text is required.');
  const cleanUrl = sanitizeHttpUrl(input.url);

  const ref = doc(collection(db, 'external_discussions'));
  const payload = {
    titleId: input.titleId,
    source: 'external' as const,
    label: cleanLabel,
    url: cleanUrl,
    text: cleanText,
    submittedBy: input.submittedBy,
    approved: Boolean(input.autoApprove),
    createdAt: serverTimestamp(),
  };

  try {
    await setDoc(ref, payload);
    return mapExternalDiscussionDoc(ref.id, { ...payload, createdAt: new Date() });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'external_discussions');
  }
}

export async function listPendingExternalDiscussions(): Promise<ExternalDiscussionRecord[]> {
  try {
    const q = query(
      collection(db, 'external_discussions'),
      where('approved', '==', false),
      limit(100),
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapExternalDiscussionDoc(d.id, d.data()))
      .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'external_discussions');
  }
}

export async function approveExternalDiscussion(noteId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'external_discussions', noteId), {
      approved: true,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `external_discussions/${noteId}`);
  }
}

export async function deleteExternalDiscussion(noteId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'external_discussions', noteId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `external_discussions/${noteId}`);
  }
}

export const BACKUP_COLLECTIONS = [
  'titles',
  'ratings',
  'reviews',
  'profiles',
  'user_library',
  'review_likes',
  'review_replies',
  'title_suggestions',
] as const;

export type BackupCollectionName = (typeof BACKUP_COLLECTIONS)[number];

export interface BackupPayload {
  exported_at: string;
  partial?: boolean;
  stopped_reason?: string;
  exported_collections: BackupCollectionName[];
  skipped_collections: BackupCollectionName[];
  [key: string]: unknown;
}

export interface BackupExportResult {
  payload: BackupPayload;
  stoppedOnQuota: boolean;
  failedCollection: BackupCollectionName | null;
  exportedCollections: BackupCollectionName[];
  skippedCollections: BackupCollectionName[];
  counts: Partial<Record<BackupCollectionName, number>>;
  totalDocs: number;
}

function isFirestoreQuotaError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { code?: unknown; message?: unknown };
  const code = typeof err.code === 'string' ? err.code.toLowerCase() : '';
  const message = typeof err.message === 'string' ? err.message.toLowerCase() : '';
  return (
    code === 'resource-exhausted' ||
    code.includes('resource-exhausted') ||
    message.includes('resource-exhausted') ||
    message.includes('resource exhausted') ||
    message.includes('quota')
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function serializeFirestoreValue(value: unknown): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(serializeFirestoreValue);
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (typeof obj.toDate === 'function') {
      try {
        return (obj.toDate as () => Date)().toISOString();
      } catch {
        // fall through
      }
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      out[k] = serializeFirestoreValue(v);
    }
    return out;
  }
  return value;
}

export async function exportCollectionsBackup(
  collections: readonly BackupCollectionName[],
  onProgress?: (info: {
    collection: BackupCollectionName;
    index: number;
    total: number;
    phase: 'reading' | 'waiting' | 'done';
    count?: number;
    totalDocs: number;
  }) => void,
  delayMs = 1000,
): Promise<BackupExportResult> {
  const data: Partial<Record<BackupCollectionName, Array<Record<string, unknown>>>> = {};
  const counts: Partial<Record<BackupCollectionName, number>> = {};
  const exportedCollections: BackupCollectionName[] = [];
  const skippedCollections: BackupCollectionName[] = [];
  let stoppedOnQuota = false;
  let failedCollection: BackupCollectionName | null = null;
  let totalDocs = 0;
  const total = collections.length;

  for (let i = 0; i < total; i++) {
    const name = collections[i];

    if (stoppedOnQuota) {
      data[name] = [];
      counts[name] = 0;
      skippedCollections.push(name);
      continue;
    }

    onProgress?.({ collection: name, index: i + 1, total, phase: 'reading', totalDocs });

    try {
      const snap = await getDocs(collection(db, name));
      const docs = snap.docs.map((d) => ({
        id: d.id,
        ...(serializeFirestoreValue(d.data()) as Record<string, unknown>),
      }));
      data[name] = docs;
      counts[name] = docs.length;
      totalDocs += docs.length;
      exportedCollections.push(name);
      onProgress?.({
        collection: name,
        index: i + 1,
        total,
        phase: 'done',
        count: docs.length,
        totalDocs,
      });
    } catch (error) {
      if (isFirestoreQuotaError(error)) {
        stoppedOnQuota = true;
        failedCollection = name;
        data[name] = [];
        counts[name] = 0;
        skippedCollections.push(name);
        continue;
      }
      handleFirestoreError(error, OperationType.LIST, name);
    }

    if (i < total - 1 && delayMs > 0) {
      onProgress?.({ collection: name, index: i + 1, total, phase: 'waiting', totalDocs });
      await sleep(delayMs);
    }
  }

  const payload: BackupPayload = {
    exported_at: new Date().toISOString(),
    ...(stoppedOnQuota
      ? {
          partial: true,
          stopped_reason: `Firestore quota limit reached while exporting "${failedCollection}".`,
        }
      : {}),
    exported_collections: exportedCollections,
    skipped_collections: skippedCollections,
    ...data,
  };

  return {
    payload,
    stoppedOnQuota,
    failedCollection,
    exportedCollections,
    skippedCollections,
    counts,
    totalDocs,
  };
}

export async function exportFullBackup(
  onProgress?: (info: {
    collection: BackupCollectionName;
    index: number;
    total: number;
    phase: 'reading' | 'waiting' | 'done';
    count?: number;
    totalDocs: number;
  }) => void,
): Promise<BackupExportResult> {
  return exportCollectionsBackup(BACKUP_COLLECTIONS, onProgress, 1000);
}

// =====================================================================
// Phase 3B: Public Profiles, Asymmetric Follows, and Activity Feed
// =====================================================================

export function getFollowDocId(followerId: string, followingId: string): string {
  return `${followerId}_${followingId}`;
}

function mapFollowDoc(id: string, data: Record<string, unknown>): FollowRecord {
  return {
    id,
    followerId: String(data.followerId ?? ''),
    followingId: String(data.followingId ?? ''),
    createdAt: toDate(data.createdAt),
  };
}

function mapActivityDoc(id: string, data: Record<string, unknown>): ActivityRecord {
  const rawType = String(data.type ?? 'status_changed');
  const type: ActivityType =
    rawType === 'rated' ||
    rawType === 'reviewed' ||
    rawType === 'status_changed' ||
    rawType === 'progress_updated' ||
    rawType === 'completed'
      ? rawType
      : 'status_changed';

  const rawMeta =
    data.metadata && typeof data.metadata === 'object'
      ? (data.metadata as Record<string, unknown>)
      : {};
  const metadata: ActivityMetadata = {};
  if (typeof rawMeta.score === 'number' && Number.isFinite(rawMeta.score)) {
    metadata.score = rawMeta.score;
  }
  if (typeof rawMeta.contains_spoilers === 'boolean') {
    metadata.contains_spoilers = rawMeta.contains_spoilers;
  }
  if (typeof rawMeta.excerpt === 'string') {
    metadata.excerpt = rawMeta.excerpt;
  }
  if (typeof rawMeta.fromStatus === 'string' || rawMeta.fromStatus === null) {
    metadata.fromStatus = rawMeta.fromStatus as ReadingStatus | null;
  }
  if (typeof rawMeta.toStatus === 'string') {
    metadata.toStatus = rawMeta.toStatus as ReadingStatus;
  }
  if (typeof rawMeta.chapter === 'number' && Number.isFinite(rawMeta.chapter)) {
    metadata.chapter = rawMeta.chapter;
  }

  return {
    id,
    userId: String(data.userId ?? ''),
    type,
    titleId: String(data.titleId ?? ''),
    titleName: String(data.titleName ?? 'Untitled'),
    titleCoverUrl:
      typeof data.titleCoverUrl === 'string' ? sanitizeHttpUrl(data.titleCoverUrl) : null,
    metadata,
    createdAt: toDate(data.createdAt),
  };
}

export async function getProfileById(uid: string): Promise<ProfileRecord | null> {
  if (!uid.trim()) return null;
  const path = `profiles/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'profiles', uid));
    if (!snap.exists()) return null;
    return mapProfileDoc(snap.id, snap.data());
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function getPublicProfile(identifier: string): Promise<ProfileRecord | null> {
  const decoded = identifier.trim();
  if (!decoded) return null;

  // 1. Direct UID lookup
  if (/^[a-zA-Z0-9_-]{1,128}$/.test(decoded)) {
    const byId = await getProfileById(decoded).catch(() => null);
    if (byId) return byId;
  }

  const lower = decoded.toLowerCase();
  try {
    // 2. Indexed normalized username lookup
    const q = query(
      collection(db, 'profiles'),
      where('usernameLower', '==', lower),
      limit(1),
    );
    const snap = await getDocs(q);
    if (!snap.empty) {
      return mapProfileDoc(snap.docs[0].id, snap.docs[0].data());
    }

    // 3. Fallback scan for legacy profiles created before usernameLower existed
    const allSnap = await getDocs(query(collection(db, 'profiles'), limit(150)));
    const match = allSnap.docs.find((d) => {
      const name = String(d.data().username ?? '').trim().toLowerCase();
      return name === lower;
    });
    if (match) return mapProfileDoc(match.id, match.data());
    return null;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'profiles');
  }
}

export async function getProfilesByIdsBatch(ids: string[]): Promise<ProfileRecord[]> {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  if (unique.length === 0) return [];
  const results = await Promise.all(
    unique.slice(0, 60).map((id) => getProfileById(id).catch(() => null)),
  );
  return results.filter((p): p is ProfileRecord => p !== null);
}

export async function listDiscoverReaders(
  excludeUid: string | null,
  max = 12,
): Promise<ProfileRecord[]> {
  try {
    const snap = await getDocs(query(collection(db, 'profiles'), limit(50)));
    const profiles = snap.docs
      .map((d) => mapProfileDoc(d.id, d.data()))
      .filter((p) => p.id !== excludeUid && p.isPublic);
    profiles.sort((a, b) => {
      if (b.followersCount !== a.followersCount) return b.followersCount - a.followersCount;
      const aTime = a.created_at?.getTime() ?? 0;
      const bTime = b.created_at?.getTime() ?? 0;
      return bTime - aTime;
    });
    return profiles.slice(0, max);
  } catch {
    return [];
  }
}

export async function isFollowingUser(
  followerId: string,
  followingId: string,
): Promise<boolean> {
  if (!followerId || !followingId || followerId === followingId) return false;
  try {
    const snap = await getDoc(doc(db, 'follows', getFollowDocId(followerId, followingId)));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function getFollowCounts(
  uid: string,
): Promise<{ followersCount: number; followingCount: number }> {
  try {
    const [followersSnap, followingSnap] = await Promise.all([
      getCountFromServer(query(collection(db, 'follows'), where('followingId', '==', uid))),
      getCountFromServer(query(collection(db, 'follows'), where('followerId', '==', uid))),
    ]);
    return {
      followersCount: followersSnap.data().count,
      followingCount: followingSnap.data().count,
    };
  } catch {
    return { followersCount: 0, followingCount: 0 };
  }
}

export async function followUser(
  followerId: string,
  followingId: string,
): Promise<{ followersCount: number; followingCount: number }> {
  if (followerId === followingId) {
    throw new Error('You cannot follow yourself.');
  }
  const id = getFollowDocId(followerId, followingId);
  const ref = doc(db, 'follows', id);

  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        followerId,
        followingId,
        createdAt: serverTimestamp(),
      });

      // Keep cached counters in sync on both profiles (best-effort, validated ±1 by rules)
      await Promise.allSettled([
        (async () => {
          const targetRef = doc(db, 'profiles', followingId);
          const targetSnap = await getDoc(targetRef);
          if (targetSnap.exists()) {
            const curr =
              typeof targetSnap.data().followersCount === 'number'
                ? targetSnap.data().followersCount
                : 0;
            await updateDoc(targetRef, { followersCount: curr + 1 });
          }
        })(),
        (async () => {
          const selfRef = doc(db, 'profiles', followerId);
          const selfSnap = await getDoc(selfRef);
          if (selfSnap.exists()) {
            const curr =
              typeof selfSnap.data().followingCount === 'number'
                ? selfSnap.data().followingCount
                : 0;
            await updateDoc(selfRef, { followingCount: curr + 1 });
          }
        })(),
      ]);
    }
    return await getFollowCounts(followingId);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `follows/${id}`);
  }
}

export async function unfollowUser(
  followerId: string,
  followingId: string,
): Promise<{ followersCount: number; followingCount: number }> {
  const id = getFollowDocId(followerId, followingId);
  const ref = doc(db, 'follows', id);

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await deleteDoc(ref);

      await Promise.allSettled([
        (async () => {
          const targetRef = doc(db, 'profiles', followingId);
          const targetSnap = await getDoc(targetRef);
          if (targetSnap.exists()) {
            const curr =
              typeof targetSnap.data().followersCount === 'number'
                ? targetSnap.data().followersCount
                : 0;
            await updateDoc(targetRef, { followersCount: Math.max(0, curr - 1) });
          }
        })(),
        (async () => {
          const selfRef = doc(db, 'profiles', followerId);
          const selfSnap = await getDoc(selfRef);
          if (selfSnap.exists()) {
            const curr =
              typeof selfSnap.data().followingCount === 'number'
                ? selfSnap.data().followingCount
                : 0;
            await updateDoc(selfRef, { followingCount: Math.max(0, curr - 1) });
          }
        })(),
      ]);
    }
    return await getFollowCounts(followingId);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `follows/${id}`);
  }
}

export async function listFollowingIds(followerId: string): Promise<string[]> {
  try {
    const q = query(
      collection(db, 'follows'),
      where('followerId', '==', followerId),
      limit(200),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => mapFollowDoc(d.id, d.data()).followingId).filter(Boolean);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'follows');
  }
}

export async function listFollowers(targetUid: string): Promise<ProfileRecord[]> {
  try {
    const q = query(
      collection(db, 'follows'),
      where('followingId', '==', targetUid),
      limit(100),
    );
    const snap = await getDocs(q);
    const ids = snap.docs.map((d) => mapFollowDoc(d.id, d.data()).followerId);
    return await getProfilesByIdsBatch(ids);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'follows');
  }
}

export async function listFollowing(followerUid: string): Promise<ProfileRecord[]> {
  const ids = await listFollowingIds(followerUid);
  return await getProfilesByIdsBatch(ids);
}

export async function listReviewsByUser(userId: string, max = 20): Promise<ReviewRecord[]> {
  try {
    const q = query(collection(db, 'reviews'), where('userId', '==', userId), limit(max));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapReviewDoc(d.id, d.data()))
      .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'reviews');
  }
}

export async function listRatingsByUser(userId: string, max = 50): Promise<RatingRecord[]> {
  try {
    const q = query(collection(db, 'ratings'), where('userId', '==', userId), limit(max));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapRatingDoc(d.id, d.data()))
      .sort((a, b) => (b.updatedAt?.getTime() ?? 0) - (a.updatedAt?.getTime() ?? 0));
  } catch {
    return [];
  }
}

export async function logActivity(input: {
  userId: string;
  type: ActivityType;
  titleId: string;
  titleName: string;
  titleCoverUrl?: string | null;
  metadata?: ActivityMetadata;
}): Promise<void> {
  if (!input.userId || !input.titleId) return;
  try {
    const cleanCover = sanitizeHttpUrl(input.titleCoverUrl ?? null);
    const meta: Record<string, unknown> = {};
    if (input.metadata?.score !== undefined) meta.score = input.metadata.score;
    if (input.metadata?.contains_spoilers !== undefined) {
      meta.contains_spoilers = Boolean(input.metadata.contains_spoilers);
    }
    if (input.metadata?.excerpt !== undefined) {
      meta.excerpt = String(input.metadata.excerpt).trim().slice(0, 180);
    }
    if (input.metadata?.fromStatus !== undefined) {
      meta.fromStatus = input.metadata.fromStatus;
    }
    if (input.metadata?.toStatus !== undefined) {
      meta.toStatus = input.metadata.toStatus;
    }
    if (input.metadata?.chapter !== undefined) {
      meta.chapter = Math.max(0, Math.floor(input.metadata.chapter));
    }

    const payload: Record<string, unknown> = {
      userId: input.userId,
      type: input.type,
      titleId: input.titleId,
      titleName: input.titleName.trim().slice(0, LIMITS.TITLE_MAX) || 'Untitled',
      metadata: meta,
      createdAt: serverTimestamp(),
    };
    if (cleanCover) {
      payload.titleCoverUrl = cleanCover;
    }
    await setDoc(doc(collection(db, 'activities')), payload);
  } catch (err) {
    // Non-blocking: activity logging must never break core rating/review/library flows
    console.warn('Activity log skipped:', err);
  }
}

export async function listActivitiesForUser(
  userId: string,
  max = 25,
): Promise<ActivityRecord[]> {
  try {
    const q = query(
      collection(db, 'activities'),
      where('userId', '==', userId),
      limit(Math.max(max, 40)),
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapActivityDoc(d.id, d.data()))
      .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0))
      .slice(0, max);
  } catch {
    return [];
  }
}

export async function listFeedActivities(
  followingIds: string[],
  pageSize = 20,
  beforeDate: Date | null = null,
): Promise<{ items: ActivityRecord[]; hasMore: boolean }> {
  const uniqueIds = Array.from(new Set(followingIds.filter(Boolean)));
  if (uniqueIds.length === 0) return { items: [], hasMore: false };

  const collected: ActivityRecord[] = [];
  // Firestore `in` operator accepts up to 30 values per query
  const chunkSize = 30;
  for (let i = 0; i < uniqueIds.length; i += chunkSize) {
    const chunk = uniqueIds.slice(i, i + chunkSize);
    try {
      const q = query(
        collection(db, 'activities'),
        where('userId', 'in', chunk),
        limit(120),
      );
      const snap = await getDocs(q);
      collected.push(...snap.docs.map((d) => mapActivityDoc(d.id, d.data())));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'activities');
    }
  }

  const sorted = collected
    .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0))
    .filter((item) => {
      if (!beforeDate || !item.createdAt) return true;
      return item.createdAt.getTime() < beforeDate.getTime();
    });

  return {
    items: sorted.slice(0, pageSize),
    hasMore: sorted.length > pageSize,
  };
}

export async function listCommunityActivities(
  currentUserId: string,
  followingIds: string[],
  pageSize = 15,
  beforeDate: Date | null = null,
): Promise<{
  items: ActivityRecord[];
  actors: Record<string, ProfileRecord>;
  hasMore: boolean;
  nextCursor: Date | null;
}> {
  const followingSet = new Set(followingIds.filter(Boolean));
  const collected: ActivityRecord[] = [];
  const actors: Record<string, ProfileRecord> = {};
  let cursor = beforeDate;
  let reachedEnd = false;
  // Fetch in bounded batches so we can fill a page even if some private-profile docs are filtered out
  const batchLimit = Math.max(pageSize * 3, 45);
  const maxRounds = 3;

  try {
    for (let round = 0; round < maxRounds && collected.length < pageSize + 1 && !reachedEnd; round++) {
      const constraints = cursor
        ? [
            orderBy('createdAt', 'desc'),
            where('createdAt', '<', Timestamp.fromDate(cursor)),
            limit(batchLimit),
          ]
        : [orderBy('createdAt', 'desc'), limit(batchLimit)];

      const snap = await getDocs(query(collection(db, 'activities'), ...constraints));
      if (snap.empty) {
        reachedEnd = true;
        break;
      }

      const rawBatch = snap.docs
        .map((d) => mapActivityDoc(d.id, d.data()))
        .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0));

      const missingActorIds = Array.from(
        new Set(rawBatch.map((item) => item.userId).filter((uid) => uid && !actors[uid])),
      );
      if (missingActorIds.length > 0) {
        // Hydrate in chunks of 60 so large community batches never drop actor privacy checks
        for (let i = 0; i < missingActorIds.length; i += 60) {
          const profiles = await getProfilesByIdsBatch(missingActorIds.slice(i, i + 60));
          for (const p of profiles) {
            actors[p.id] = p;
          }
        }
      }

      for (const item of rawBatch) {
        const actor = actors[item.userId];
        const isAllowed =
          item.userId === currentUserId ||
          followingSet.has(item.userId) ||
          (actor ? actor.isPublic : true);
        if (isAllowed) {
          collected.push(item);
        }
      }

      const lastRaw = rawBatch[rawBatch.length - 1];
      cursor = lastRaw?.createdAt ?? null;
      if (snap.docs.length < batchLimit || !cursor) {
        reachedEnd = true;
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'activities');
  }

  const pageItems = collected.slice(0, pageSize);
  const lastReturned = pageItems[pageItems.length - 1];
  const hasMore = collected.length > pageSize || !reachedEnd;

  return {
    items: pageItems,
    actors,
    hasMore,
    nextCursor: lastReturned?.createdAt ?? cursor,
  };
}


