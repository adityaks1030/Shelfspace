import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  getFollowCounts,
  getProfilesByIdsBatch,
  getTitlesByIdsBatch,
  listActivitiesForUser,
  listFollowers,
  listFollowingIds,
  listRatingsByUser,
  listReviewsByUser,
  listUserLibrary,
} from './data';
import {
  LIMITS,
  STANDARD_BADGES,
  type BadgeRecord,
  type ChallengeMetadata,
  type ChallengeParticipantRecord,
  type ChallengeRecord,
  type ChallengeTargetType,
  type ChallengeVisibility,
  type LeaderboardEntry,
  type LibraryEntryRecord,
  type NotificationRecord,
  type NotificationType,
  type ProfileRecord,
  type TitleRecord,
  type TitleType,
  type UserBadgeRecord,
} from '../types/readspace';

function toDate(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Timestamp) return value.toDate();
  if (value instanceof Date) return value;
  if (
    typeof value === 'object' &&
    value !== null &&
    'toDate' in value &&
    typeof (value as { toDate: unknown }).toDate === 'function'
  ) {
    try {
      return (value as { toDate: () => Date }).toDate();
    } catch {
      return null;
    }
  }
  return null;
}

// =====================================================================
// Notifications
// =====================================================================

function mapNotificationDoc(id: string, data: Record<string, unknown>): NotificationRecord {
  const rawType = String(data.type ?? 'challenge_update');
  const type: NotificationType =
    rawType === 'follow' ||
    rawType === 'review_like' ||
    rawType === 'review_reply' ||
    rawType === 'challenge_update' ||
    rawType === 'badge_earned' ||
    rawType === 'friend_activity' ||
    rawType === 'title_update'
      ? rawType
      : 'challenge_update';

  return {
    id,
    userId: String(data.userId ?? ''),
    type,
    title: String(data.title ?? 'Notification'),
    message: String(data.message ?? ''),
    link: String(data.link ?? '/notifications'),
    read: Boolean(data.read),
    createdAt: toDate(data.createdAt),
  };
}

export async function createNotification(input: {
  userId: string;
  type: NotificationType;
  title: string;
  message: string;
  link: string;
}): Promise<void> {
  if (!input.userId.trim() || !input.title.trim() || !input.message.trim()) return;
  try {
    const safeLink =
      input.link.startsWith('/') && input.link.length <= 200 ? input.link : '/notifications';
    await setDoc(doc(collection(db, 'notifications')), {
      userId: input.userId,
      type: input.type,
      title: input.title.trim().slice(0, 120),
      message: input.message.trim().slice(0, 300),
      link: safeLink,
      read: false,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    // Non-blocking: notifications must never break core user actions
    console.warn('Notification skipped:', err);
  }
}

export function subscribeNotifications(
  userId: string,
  onUpdate: (items: NotificationRecord[]) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'notifications'),
    where('userId', '==', userId),
    limit(60),
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => mapNotificationDoc(d.id, d.data()))
        .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0));
      onUpdate(items);
    },
    (err) => {
      console.warn('Notification subscription paused:', err);
    },
  );
}

export async function listNotificationsForUser(
  userId: string,
  max = 60,
): Promise<NotificationRecord[]> {
  try {
    const q = query(
      collection(db, 'notifications'),
      where('userId', '==', userId),
      limit(max),
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapNotificationDoc(d.id, d.data()))
      .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'notifications');
  }
}

export async function markNotificationRead(notificationId: string): Promise<void> {
  if (!notificationId) return;
  try {
    await updateDoc(doc(db, 'notifications', notificationId), { read: true });
  } catch (err) {
    console.warn('Could not mark notification read:', err);
  }
}

export async function markAllNotificationsRead(userId: string): Promise<void> {
  try {
    const q = query(
      collection(db, 'notifications'),
      where('userId', '==', userId),
      limit(100),
    );
    const snap = await getDocs(q);
    const unreadDocs = snap.docs.filter((d) => d.data().read === false);
    if (unreadDocs.length === 0) return;

    const batch = writeBatch(db);
    for (const d of unreadDocs) {
      batch.update(d.ref, { read: true });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'notifications');
  }
}

// =====================================================================
// Reading Challenges
// =====================================================================

export function getChallengeParticipantDocId(challengeId: string, userId: string): string {
  return `${challengeId}_${userId}`;
}

function mapChallengeDoc(id: string, data: Record<string, unknown>): ChallengeRecord {
  const rawTarget = String(data.targetType ?? 'titles_read');
  const targetType: ChallengeTargetType =
    rawTarget === 'titles_read' ||
    rawTarget === 'chapters_read' ||
    rawTarget === 'specific_type' ||
    rawTarget === 'specific_genre'
      ? rawTarget
      : 'titles_read';

  const rawVis = String(data.visibility ?? 'public');
  const visibility: ChallengeVisibility =
    rawVis === 'public' || rawVis === 'friends' || rawVis === 'private' ? rawVis : 'public';

  const rawMeta =
    data.metadata && typeof data.metadata === 'object'
      ? (data.metadata as Record<string, unknown>)
      : {};
  const metadata: ChallengeMetadata = {};
  if (
    typeof rawMeta.bookType === 'string' &&
    ['manga', 'manhwa', 'manhua', 'novel', 'comic'].includes(rawMeta.bookType)
  ) {
    metadata.bookType = rawMeta.bookType as TitleType;
  }
  if (typeof rawMeta.genre === 'string' && rawMeta.genre.trim()) {
    metadata.genre = rawMeta.genre.trim();
  }

  const startDate = toDate(data.startDate) ?? new Date();
  const endDate = toDate(data.endDate) ?? new Date(Date.now() + 30 * 86400000);

  return {
    id,
    ownerId: String(data.ownerId ?? ''),
    title: String(data.title ?? 'Reading Challenge'),
    description: String(data.description ?? ''),
    targetType,
    targetCount: Math.max(1, Number(data.targetCount) || 1),
    metadata,
    startDate,
    endDate,
    visibility,
    participantIds: Array.isArray(data.participantIds)
      ? data.participantIds.map((v) => String(v)).filter(Boolean)
      : [],
    createdAt: toDate(data.createdAt),
  };
}

function mapParticipantDoc(
  id: string,
  data: Record<string, unknown>,
): ChallengeParticipantRecord {
  return {
    id,
    challengeId: String(data.challengeId ?? ''),
    userId: String(data.userId ?? ''),
    joinedAt: toDate(data.joinedAt),
    progress: Math.max(0, Math.floor(Number(data.progress) || 0)),
    completed: Boolean(data.completed),
    completedAt: toDate(data.completedAt),
  };
}

function isInChallengeWindow(entry: LibraryEntryRecord, challenge: ChallengeRecord): boolean {
  const startMs = new Date(
    challenge.startDate.getFullYear(),
    challenge.startDate.getMonth(),
    challenge.startDate.getDate(),
    0,
    0,
    0,
    0,
  ).getTime();
  const endMs = new Date(
    challenge.endDate.getFullYear(),
    challenge.endDate.getMonth(),
    challenge.endDate.getDate(),
    23,
    59,
    59,
    999,
  ).getTime();
  const ts = entry.updated_at?.getTime();
  if (!ts) return false;
  return ts >= startMs && ts <= endMs;
}

export function computeProgressForChallenge(
  challenge: ChallengeRecord,
  entries: LibraryEntryRecord[],
  titleMap: Record<string, TitleRecord>,
): number {
  const inWindow = entries.filter((e) => isInChallengeWindow(e, challenge));
  switch (challenge.targetType) {
    case 'titles_read':
      return inWindow.filter((e) => e.reading_status === 'Completed').length;
    case 'chapters_read':
      return inWindow.reduce((sum, e) => sum + Math.max(0, e.current_chapter), 0);
    case 'specific_type': {
      const targetBookType = challenge.metadata.bookType;
      return inWindow.filter(
        (e) =>
          e.reading_status === 'Completed' &&
          (!targetBookType || e.title_type === targetBookType),
      ).length;
    }
    case 'specific_genre': {
      const wantedGenre = (challenge.metadata.genre ?? '').trim().toLowerCase();
      if (!wantedGenre) {
        return inWindow.filter((e) => e.reading_status === 'Completed').length;
      }
      return inWindow.filter((e) => {
        if (e.reading_status !== 'Completed') return false;
        const catalogTitle = titleMap[e.title_id];
        if (!catalogTitle) return false;
        return catalogTitle.genres.some((g) => g.toLowerCase() === wantedGenre);
      }).length;
    }
  }
}

export interface CreateChallengeInput {
  title: string;
  description: string;
  targetType: ChallengeTargetType;
  targetCount: number;
  metadata?: ChallengeMetadata;
  startDate: Date;
  endDate: Date;
  visibility: ChallengeVisibility;
}

export async function createChallenge(
  ownerId: string,
  input: CreateChallengeInput,
): Promise<ChallengeRecord> {
  const cleanTitle = input.title.trim().slice(0, 120);
  if (!cleanTitle) throw new Error('Challenge title is required.');

  const ref = doc(collection(db, 'challenges'));
  const targetCount = Math.max(1, Math.min(LIMITS.CHAPTER_MAX, Math.floor(input.targetCount)));

  const metadata: ChallengeMetadata = {};
  if (input.targetType === 'specific_type' && input.metadata?.bookType) {
    metadata.bookType = input.metadata.bookType;
  }
  if (input.targetType === 'specific_genre' && input.metadata?.genre?.trim()) {
    metadata.genre = input.metadata.genre.trim().slice(0, 50);
  }

  try {
    await setDoc(ref, {
      ownerId,
      title: cleanTitle,
      description: input.description.trim().slice(0, 1000),
      targetType: input.targetType,
      targetCount,
      metadata,
      startDate: Timestamp.fromDate(input.startDate),
      endDate: Timestamp.fromDate(input.endDate),
      visibility: input.visibility,
      participantIds: [ownerId],
      createdAt: serverTimestamp(),
    });

    const created: ChallengeRecord = {
      id: ref.id,
      ownerId,
      title: cleanTitle,
      description: input.description.trim().slice(0, 1000),
      targetType: input.targetType,
      targetCount,
      metadata,
      startDate: input.startDate,
      endDate: input.endDate,
      visibility: input.visibility,
      participantIds: [ownerId],
      createdAt: new Date(),
    };

    // Auto-enroll creator with initial computed progress
    await upsertParticipantProgress(created, ownerId, true);
    void checkAndAwardBadges(ownerId, { eventKind: 'challenge' });
    return created;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `challenges/${ref.id}`);
  }
}

export async function getChallengeById(challengeId: string): Promise<ChallengeRecord | null> {
  if (!challengeId.trim()) return null;
  try {
    const snap = await getDoc(doc(db, 'challenges', challengeId));
    if (!snap.exists()) return null;
    return mapChallengeDoc(snap.id, snap.data());
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `challenges/${challengeId}`);
  }
}

export async function listChallengesForUser(
  currentUserId: string | null,
  followingIds: string[] = [],
): Promise<ChallengeRecord[]> {
  const byId = new Map<string, ChallengeRecord>();
  const followingSet = new Set(followingIds);

  try {
    const publicPromise = getDocs(
      query(collection(db, 'challenges'), where('visibility', '==', 'public'), limit(80)),
    );

    const tasks = [publicPromise];
    if (currentUserId) {
      tasks.push(
        getDocs(
          query(collection(db, 'challenges'), where('ownerId', '==', currentUserId), limit(50)),
        ),
        getDocs(
          query(
            collection(db, 'challenges'),
            where('participantIds', 'array-contains', currentUserId),
            limit(50),
          ),
        ),
        getDocs(
          query(collection(db, 'challenges'), where('visibility', '==', 'friends'), limit(50)),
        ),
      );
    }

    const snaps = await Promise.allSettled(tasks);
    snaps.forEach((res, idx) => {
      if (res.status !== 'fulfilled') return;
      for (const d of res.value.docs) {
        const challenge = mapChallengeDoc(d.id, d.data());
        if (idx === 3) {
          // Only surface friends-visibility challenges from people the user follows (or self/participant)
          if (
            currentUserId &&
            challenge.ownerId !== currentUserId &&
            !challenge.participantIds.includes(currentUserId) &&
            !followingSet.has(challenge.ownerId)
          ) {
            continue;
          }
        }
        byId.set(challenge.id, challenge);
      }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'challenges');
  }

  return Array.from(byId.values()).sort(
    (a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0),
  );
}

export async function listChallengeParticipants(
  challengeId: string,
): Promise<ChallengeParticipantRecord[]> {
  try {
    const q = query(
      collection(db, 'challenge_participants'),
      where('challengeId', '==', challengeId),
      limit(200),
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapParticipantDoc(d.id, d.data()))
      .sort((a, b) => {
        if (b.completed !== a.completed) return Number(b.completed) - Number(a.completed);
        if (b.progress !== a.progress) return b.progress - a.progress;
        return (a.joinedAt?.getTime() ?? 0) - (b.joinedAt?.getTime() ?? 0);
      });
  } catch {
    return [];
  }
}

export async function listUserParticipations(userId: string): Promise<{
  active: Array<{ challenge: ChallengeRecord; participant: ChallengeParticipantRecord }>;
  completed: Array<{ challenge: ChallengeRecord; participant: ChallengeParticipantRecord }>;
}> {
  try {
    const q = query(
      collection(db, 'challenge_participants'),
      where('userId', '==', userId),
      limit(80),
    );
    const snap = await getDocs(q);
    const participations = snap.docs.map((d) => mapParticipantDoc(d.id, d.data()));
    if (participations.length === 0) return { active: [], completed: [] };

    const challenges = await Promise.all(
      participations.map((p) => getChallengeById(p.challengeId).catch(() => null)),
    );

    const active: Array<{ challenge: ChallengeRecord; participant: ChallengeParticipantRecord }> = [];
    const completed: Array<{ challenge: ChallengeRecord; participant: ChallengeParticipantRecord }> = [];

    participations.forEach((participant, idx) => {
      const challenge = challenges[idx];
      if (!challenge) return;
      if (participant.completed) completed.push({ challenge, participant });
      else active.push({ challenge, participant });
    });

    return { active, completed };
  } catch {
    return { active: [], completed: [] };
  }
}

async function upsertParticipantProgress(
  challenge: ChallengeRecord,
  userId: string,
  isNewJoin: boolean,
  preloadedEntries?: LibraryEntryRecord[],
  preloadedTitleMap?: Record<string, TitleRecord>,
): Promise<{ record: ChallengeParticipantRecord; newlyCompleted: boolean }> {
  const entries = preloadedEntries ?? (await listUserLibrary(userId).catch(() => []));
  let titleMap = preloadedTitleMap ?? {};
  if (challenge.targetType === 'specific_genre' && Object.keys(titleMap).length === 0) {
    const ids = Array.from(new Set(entries.map((e) => e.title_id)));
    if (ids.length > 0) {
      const docs = await getTitlesByIdsBatch(ids).catch(() => []);
      titleMap = Object.fromEntries(docs.map((t) => [t.id, t]));
    }
  }

  const progress = computeProgressForChallenge(challenge, entries, titleMap);
  const completed = progress >= challenge.targetCount;
  const docId = getChallengeParticipantDocId(challenge.id, userId);
  const ref = doc(db, 'challenge_participants', docId);

  const existingSnap = await getDoc(ref);
  const wasCompleted = existingSnap.exists() ? Boolean(existingSnap.data().completed) : false;
  const newlyCompleted = completed && !wasCompleted;

  if (!existingSnap.exists() || isNewJoin) {
    await setDoc(ref, {
      challengeId: challenge.id,
      userId,
      joinedAt: serverTimestamp(),
      progress,
      completed,
      completedAt: completed ? serverTimestamp() : null,
    });
  } else {
    await updateDoc(ref, {
      progress,
      completed,
      completedAt: newlyCompleted
        ? serverTimestamp()
        : completed
          ? existingSnap.data().completedAt ?? serverTimestamp()
          : null,
    });
  }

  const record: ChallengeParticipantRecord = {
    id: docId,
    challengeId: challenge.id,
    userId,
    joinedAt: existingSnap.exists() ? toDate(existingSnap.data().joinedAt) : new Date(),
    progress,
    completed,
    completedAt: completed
      ? newlyCompleted
        ? new Date()
        : toDate(existingSnap.exists() ? existingSnap.data().completedAt : null) ?? new Date()
      : null,
  };

  return { record, newlyCompleted };
}

export async function joinChallenge(
  challenge: ChallengeRecord,
  userId: string,
  actorName: string,
): Promise<ChallengeParticipantRecord> {
  try {
    await updateDoc(doc(db, 'challenges', challenge.id), {
      participantIds: arrayUnion(userId),
    });
    const { record, newlyCompleted } = await upsertParticipantProgress(challenge, userId, true);

    if (challenge.ownerId && challenge.ownerId !== userId) {
      void createNotification({
        userId: challenge.ownerId,
        type: 'challenge_update',
        title: 'New challenge participant',
        message: `${actorName} joined "${challenge.title}".`,
        link: `/challenges/${challenge.id}`,
      });
    }

    if (newlyCompleted) {
      void handleChallengeCompletedSideEffects(challenge, userId, actorName);
    } else {
      void checkAndAwardBadges(userId, { eventKind: 'challenge' });
    }
    return record;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `challenges/${challenge.id}`);
  }
}

export async function leaveChallenge(challengeId: string, userId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'challenges', challengeId), {
      participantIds: arrayRemove(userId),
    });
    await deleteDoc(
      doc(db, 'challenge_participants', getChallengeParticipantDocId(challengeId, userId)),
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `challenge_participants/${challengeId}_${userId}`);
  }
}

export async function deleteChallenge(challengeId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'challenges', challengeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `challenges/${challengeId}`);
  }
}

export async function inviteUserToChallenge(
  challenge: ChallengeRecord,
  targetUserId: string,
  inviterName: string,
): Promise<void> {
  await createNotification({
    userId: targetUserId,
    type: 'challenge_update',
    title: 'Challenge invite',
    message: `${inviterName} invited you to join "${challenge.title}".`,
    link: `/challenges/${challenge.id}`,
  });
}

async function handleChallengeCompletedSideEffects(
  challenge: ChallengeRecord,
  userId: string,
  actorName: string,
): Promise<void> {
  void createNotification({
    userId,
    type: 'challenge_update',
    title: 'Challenge completed!',
    message: `You finished "${challenge.title}" (${challenge.targetCount}/${challenge.targetCount}).`,
    link: `/challenges/${challenge.id}`,
  });

  // Notify followers optionally (capped to 20 to keep writes light)
  try {
    const followers = await listFollowers(userId);
    for (const follower of followers.slice(0, 20)) {
      if (follower.id === userId) continue;
      void createNotification({
        userId: follower.id,
        type: 'friend_activity',
        title: `${actorName} completed a challenge`,
        message: `${actorName} finished "${challenge.title}".`,
        link: `/challenges/${challenge.id}`,
      });
    }
  } catch {
    // Non-blocking
  }

  void checkAndAwardBadges(userId);
}

export async function recomputeUserChallengesProgress(
  userId: string,
  actorName = 'A reader',
): Promise<void> {
  try {
    const q = query(
      collection(db, 'challenge_participants'),
      where('userId', '==', userId),
      limit(60),
    );
    const snap = await getDocs(q);
    if (snap.empty) return;

    const entries = await listUserLibrary(userId).catch(() => [] as LibraryEntryRecord[]);
    const participations = snap.docs.map((d) => mapParticipantDoc(d.id, d.data()));
    const challenges = (
      await Promise.all(participations.map((p) => getChallengeById(p.challengeId).catch(() => null)))
    ).filter((c): c is ChallengeRecord => c !== null);

    let titleMap: Record<string, TitleRecord> = {};
    const needsGenres = challenges.some((c) => c.targetType === 'specific_genre');
    if (needsGenres && entries.length > 0) {
      const ids = Array.from(new Set(entries.map((e) => e.title_id)));
      const docs = await getTitlesByIdsBatch(ids).catch(() => [] as TitleRecord[]);
      titleMap = Object.fromEntries(docs.map((t) => [t.id, t]));
    }

    for (const challenge of challenges) {
      try {
        const { newlyCompleted } = await upsertParticipantProgress(
          challenge,
          userId,
          false,
          entries,
          titleMap,
        );
        if (newlyCompleted) {
          void handleChallengeCompletedSideEffects(challenge, userId, actorName);
        }
      } catch {
        // Continue updating other challenges
      }
    }
  } catch (err) {
    console.warn('Challenge progress refresh skipped:', err);
  }
}

// =====================================================================
// Badges
// =====================================================================

function computeMaxStreak(dates: Array<Date | null>): number {
  const dayNumbers = Array.from(
    new Set(
      dates
        .filter((d): d is Date => d instanceof Date && !Number.isNaN(d.getTime()))
        .map((d) => Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000)),
    ),
  ).sort((a, b) => a - b);

  if (dayNumbers.length === 0) return 0;
  let maxStreak = 1;
  let current = 1;
  for (let i = 1; i < dayNumbers.length; i++) {
    if (dayNumbers[i] === dayNumbers[i - 1] + 1) {
      current += 1;
      if (current > maxStreak) maxStreak = current;
    } else {
      current = 1;
    }
  }
  return maxStreak;
}

export async function seedStandardBadgesIfMissing(): Promise<void> {
  try {
    const snap = await getDocs(collection(db, 'badges'));
    const existingById = new Map(snap.docs.map((d) => [d.id, d.data()]));
    const toWrite = STANDARD_BADGES.filter((badge) => {
      const existing = existingById.get(badge.id);
      if (!existing) return true;
      return (
        existing.name !== badge.name ||
        existing.description !== badge.description ||
        existing.icon !== badge.icon ||
        existing.condition !== badge.condition
      );
    });
    if (toWrite.length === 0) return;

    const batch = writeBatch(db);
    for (const badge of toWrite) {
      batch.set(doc(db, 'badges', badge.id), {
        id: badge.id,
        name: badge.name,
        description: badge.description,
        icon: badge.icon,
        condition: badge.condition,
      });
    }
    await batch.commit();
  } catch {
    // Non-admin accounts cannot seed /badges; UI falls back to STANDARD_BADGES
  }
}

export async function listAllBadges(): Promise<BadgeRecord[]> {
  try {
    const snap = await getDocs(collection(db, 'badges'));
    if (snap.empty) return STANDARD_BADGES;
    const byId = new Map(STANDARD_BADGES.map((b) => [b.id, b]));
    for (const d of snap.docs) {
      const data = d.data();
      const canonical = byId.get(d.id);
      byId.set(d.id, {
        id: d.id,
        name: String(data.name ?? canonical?.name ?? d.id),
        description: String(data.description ?? canonical?.description ?? ''),
        icon: String(data.icon ?? canonical?.icon ?? 'Award'),
        condition: String(data.condition ?? canonical?.condition ?? ''),
        category: canonical?.category ?? 'Reading & Library',
      });
    }
    return Array.from(byId.values());
  } catch {
    return STANDARD_BADGES;
  }
}

export async function listUserBadges(userId: string): Promise<UserBadgeRecord[]> {
  try {
    const q = query(collection(db, 'user_badges'), where('userId', '==', userId), limit(100));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({
        id: d.id,
        userId: String(d.data().userId ?? ''),
        badgeId: String(d.data().badgeId ?? ''),
        earnedAt: toDate(d.data().earnedAt),
      }))
      .sort((a, b) => (b.earnedAt?.getTime() ?? 0) - (a.earnedAt?.getTime() ?? 0));
  } catch {
    return [];
  }
}

export interface BadgeCheckContext {
  eventKind?: 'progress' | 'rating' | 'review' | 'library' | 'challenge' | 'follow';
  eventTime?: Date;
}

export async function checkAndAwardBadges(
  userId: string,
  context?: BadgeCheckContext,
): Promise<BadgeRecord[]> {
  if (!userId) return [];
  try {
    const [
      existingEarned,
      entries,
      reviews,
      ratings,
      participationsSnap,
      ownedChallengesSnap,
      followingIds,
      followCounts,
      activities,
    ] = await Promise.all([
      listUserBadges(userId),
      listUserLibrary(userId).catch(() => [] as LibraryEntryRecord[]),
      listReviewsByUser(userId, 100).catch(() => []),
      listRatingsByUser(userId, 100).catch(() => []),
      getDocs(
        query(collection(db, 'challenge_participants'), where('userId', '==', userId), limit(100)),
      ).catch(() => null),
      getDocs(
        query(collection(db, 'challenges'), where('ownerId', '==', userId), limit(10)),
      ).catch(() => null),
      listFollowingIds(userId).catch(() => [] as string[]),
      getFollowCounts(userId).catch(() => ({ followersCount: 0, followingCount: 0 })),
      listActivitiesForUser(userId, 200).catch(() => []),
    ]);

    const earnedSet = new Set(existingEarned.map((b) => b.badgeId));
    const completedEntries = entries.filter((e) => e.reading_status === 'Completed');
    const totalChapters = entries.reduce((sum, e) => sum + Math.max(0, e.current_chapter), 0);

    const joinedChallengesCount = participationsSnap ? participationsSnap.docs.length : 0;
    const completedChallengesCount = participationsSnap
      ? participationsSnap.docs.filter((d) => Boolean(d.data().completed)).length
      : 0;
    const ownedChallengesCount = ownedChallengesSnap ? ownedChallengesSnap.docs.length : 0;

    // Fetch catalog metadata in chunks of 60 for genres, genre counts, and world ratings
    const allTitleIds = Array.from(new Set(entries.map((e) => e.title_id).filter(Boolean)));
    const titleMap: Record<string, TitleRecord> = {};
    for (let i = 0; i < allTitleIds.length; i += 60) {
      const chunk = allTitleIds.slice(i, i + 60);
      const docs = await getTitlesByIdsBatch(chunk).catch(() => [] as TitleRecord[]);
      for (const t of docs) titleMap[t.id] = t;
    }

    const readEntries = entries.filter(
      (e) =>
        e.reading_status === 'Completed' ||
        e.reading_status === 'Reading' ||
        e.current_chapter > 0,
    );
    const uniqueGenreSet = new Set<string>();
    for (const entry of readEntries) {
      const titleDoc = titleMap[entry.title_id];
      if (!titleDoc) continue;
      for (const g of titleDoc.genres) {
        if (g.trim()) uniqueGenreSet.add(g.trim().toLowerCase());
      }
    }

    // Completed counts by format type
    const completedByType: Record<string, number> = {};
    for (const entry of completedEntries) {
      const type = entry.title_type ?? titleMap[entry.title_id]?.type ?? null;
      if (type) completedByType[type] = (completedByType[type] ?? 0) + 1;
    }

    // Completed counts by genre
    const completedByGenre: Record<string, number> = {};
    for (const entry of completedEntries) {
      const titleDoc = titleMap[entry.title_id];
      if (!titleDoc) continue;
      const seen = new Set<string>();
      for (const g of titleDoc.genres) {
        const key = g.trim().toLowerCase();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        completedByGenre[key] = (completedByGenre[key] ?? 0) + 1;
      }
    }

    // World-rated titles added to library
    const worldRatedInLibraryCount = entries.filter((e) => {
      const wr = titleMap[e.title_id]?.world_rating;
      return typeof wr === 'number' && Number.isFinite(wr);
    }).length;

    // Review stats
    const totalReviewLikes = reviews.reduce((sum, r) => sum + Math.max(0, r.likesCount), 0);
    const totalReviewReplies = reviews.reduce((sum, r) => sum + Math.max(0, r.replyCount), 0);
    const spoilerReviewsCount = reviews.filter((r) => r.contains_spoilers).length;

    // Time-of-day badges (local time)
    const eventHour = context?.eventTime ? context.eventTime.getHours() : null;
    const isNightHour = (d: Date | null) => {
      if (!d) return false;
      const h = d.getHours();
      return h >= 0 && h < 5;
    };
    const isEarlyHour = (d: Date | null) => {
      if (!d) return false;
      const h = d.getHours();
      return h >= 5 && h < 8;
    };

    const nightOwlMet =
      ((context?.eventKind === 'progress' || context?.eventKind === 'rating') &&
        eventHour !== null &&
        eventHour >= 0 &&
        eventHour < 5) ||
      activities.some(
        (a) =>
          (a.type === 'progress_updated' || a.type === 'rated') && isNightHour(a.createdAt),
      ) ||
      ratings.some((r) => isNightHour(r.updatedAt ?? r.createdAt));

    const earlyBirdMet =
      (context?.eventKind === 'progress' &&
        eventHour !== null &&
        eventHour >= 5 &&
        eventHour < 8) ||
      activities.some((a) => a.type === 'progress_updated' && isEarlyHour(a.createdAt));

    // Reading streak derived from activity timestamps & library update dates
    const streakDates: Array<Date | null> = [
      ...activities.map((a) => a.createdAt),
      ...entries.map((e) => e.updated_at),
    ];
    if (context?.eventTime) streakDates.push(context.eventTime);
    const maxStreak = computeMaxStreak(streakDates);

    const candidates: Array<{ id: string; met: boolean }> = [
      // Existing + Reading & Library
      { id: 'first_chapter', met: entries.length >= 1 },
      { id: 'first_shelf', met: entries.length >= 1 },
      { id: 'ten_titles', met: entries.length >= 10 },
      { id: 'fifty_titles', met: entries.length >= 50 },
      { id: 'hundred_club', met: entries.length >= 100 },
      { id: 'first_finish', met: completedEntries.length >= 1 },
      { id: 'bookworm', met: completedEntries.length >= 10 },
      { id: 'completionist', met: completedEntries.length >= 50 },
      { id: 'marathoner', met: totalChapters >= 100 },
      { id: 'chapter_grinder', met: totalChapters >= 500 },
      { id: 'chapter_legend', met: totalChapters >= 1000 },
      { id: 'night_owl', met: nightOwlMet },
      { id: 'early_bird', met: earlyBirdMet },
      { id: 'streak_starter', met: maxStreak >= 3 },
      { id: 'week_warrior', met: maxStreak >= 7 },

      // Genres & Types
      { id: 'genre_explorer', met: uniqueGenreSet.size >= 5 },
      { id: 'genre_master', met: uniqueGenreSet.size >= 10 },
      { id: 'manga_reader', met: (completedByType.manga ?? 0) >= 5 },
      { id: 'manhwa_reader', met: (completedByType.manhwa ?? 0) >= 5 },
      { id: 'manhua_reader', met: (completedByType.manhua ?? 0) >= 5 },
      { id: 'novel_reader', met: (completedByType.novel ?? 0) >= 5 },
      { id: 'fantasy_fan', met: (completedByGenre.fantasy ?? 0) >= 5 },
      { id: 'romance_fan', met: (completedByGenre.romance ?? 0) >= 5 },
      { id: 'action_fan', met: (completedByGenre.action ?? 0) >= 5 },
      { id: 'isekai_traveler', met: (completedByGenre.isekai ?? 0) >= 5 },
      { id: 'cultivation_adept', met: (completedByGenre.cultivation ?? 0) >= 5 },
      { id: 'sports_fan', met: (completedByGenre.sports ?? 0) >= 5 },

      // Reviews & Ratings
      { id: 'first_rating', met: ratings.length >= 1 },
      { id: 'critic', met: reviews.length >= 5 },
      { id: 'prolific_reviewer', met: reviews.length >= 25 },
      { id: 'helpful_hand', met: totalReviewLikes >= 10 },
      { id: 'discussion_starter', met: totalReviewReplies >= 5 },
      { id: 'spoiler_chief', met: spoilerReviewsCount >= 3 },
      { id: 'world_traveler', met: worldRatedInLibraryCount >= 10 },

      // Challenges & Social
      { id: 'challenge_rookie', met: joinedChallengesCount >= 1 },
      { id: 'challenge_champion', met: completedChallengesCount >= 1 },
      { id: 'challenge_veteran', met: completedChallengesCount >= 5 },
      { id: 'host', met: ownedChallengesCount >= 1 },
      { id: 'social_butterfly', met: followingIds.length >= 10 },
      { id: 'popular_reader', met: followCounts.followersCount >= 10 },
    ];

    const newlyEarned: BadgeRecord[] = [];
    const awardBadge = async (badgeId: string) => {
      if (earnedSet.has(badgeId)) return;
      const badgeDef = STANDARD_BADGES.find((b) => b.id === badgeId);
      if (!badgeDef) return;
      const docId = `${userId}_${badgeId}`;
      await setDoc(doc(db, 'user_badges', docId), {
        userId,
        badgeId,
        earnedAt: serverTimestamp(),
      });
      earnedSet.add(badgeId);
      newlyEarned.push(badgeDef);
      void createNotification({
        userId,
        type: 'badge_earned',
        title: `Badge earned: ${badgeDef.name}`,
        message: badgeDef.description,
        link: '/profile',
      });
    };

    for (const c of candidates) {
      if (c.met && !earnedSet.has(c.id)) {
        await awardBadge(c.id);
      }
    }

    // Meta badge: Community Pillar (15 total badges earned)
    if (earnedSet.size >= 15 && !earnedSet.has('community_pillar')) {
      await awardBadge('community_pillar');
    }

    return newlyEarned;
  } catch (err) {
    console.warn('Badge evaluation skipped:', err);
    return [];
  }
}

// =====================================================================
// Leaderboards
// =====================================================================

function rankCounts(counts: Map<string, number>, topN: number): Array<{ userId: string; score: number }> {
  return Array.from(counts.entries())
    .map(([userId, score]) => ({ userId, score }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topN);
}

export async function getLeaderboardsData(topN = 20): Promise<{
  topReaders: LeaderboardEntry[];
  topReviewers: LeaderboardEntry[];
  topChallengers: LeaderboardEntry[];
  errors: { readers?: boolean; reviewers?: boolean; challengers?: boolean };
}> {
  const errors: { readers?: boolean; reviewers?: boolean; challengers?: boolean } = {};
  const readerCounts = new Map<string, number>();
  const reviewerCounts = new Map<string, number>();
  const challengerCounts = new Map<string, number>();

  const [libRes, revRes, chalRes] = await Promise.allSettled([
    getDocs(
      query(
        collection(db, 'user_library'),
        where('reading_status', '==', 'Completed'),
        limit(1000),
      ),
    ),
    getDocs(query(collection(db, 'reviews'), limit(1000))),
    getDocs(
      query(
        collection(db, 'challenge_participants'),
        where('completed', '==', true),
        limit(1000),
      ),
    ),
  ]);

  if (libRes.status === 'fulfilled') {
    for (const d of libRes.value.docs) {
      const uid = String(d.data().user_id ?? '');
      if (uid) readerCounts.set(uid, (readerCounts.get(uid) ?? 0) + 1);
    }
  } else {
    errors.readers = true;
  }

  if (revRes.status === 'fulfilled') {
    for (const d of revRes.value.docs) {
      const uid = String(d.data().userId ?? '');
      if (uid) reviewerCounts.set(uid, (reviewerCounts.get(uid) ?? 0) + 1);
    }
  } else {
    errors.reviewers = true;
  }

  if (chalRes.status === 'fulfilled') {
    for (const d of chalRes.value.docs) {
      const uid = String(d.data().userId ?? '');
      if (uid) challengerCounts.set(uid, (challengerCounts.get(uid) ?? 0) + 1);
    }
  } else {
    errors.challengers = true;
  }

  const rankedReaders = rankCounts(readerCounts, topN);
  const rankedReviewers = rankCounts(reviewerCounts, topN);
  const rankedChallengers = rankCounts(challengerCounts, topN);

  const allIds = Array.from(
    new Set([
      ...rankedReaders.map((r) => r.userId),
      ...rankedReviewers.map((r) => r.userId),
      ...rankedChallengers.map((r) => r.userId),
    ]),
  );

  const profileMap: Record<string, ProfileRecord> = {};
  for (let i = 0; i < allIds.length; i += 60) {
    const batch = await getProfilesByIdsBatch(allIds.slice(i, i + 60));
    for (const p of batch) profileMap[p.id] = p;
  }

  const hydrate = (rows: Array<{ userId: string; score: number }>): LeaderboardEntry[] =>
    rows.map((row) => ({
      userId: row.userId,
      profile: profileMap[row.userId] ?? null,
      score: row.score,
    }));

  return {
    topReaders: hydrate(rankedReaders),
    topReviewers: hydrate(rankedReviewers),
    topChallengers: hydrate(rankedChallengers),
    errors,
  };
}
