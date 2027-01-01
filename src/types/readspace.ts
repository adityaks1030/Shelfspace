export type TitleType = 'manga' | 'manhwa' | 'manhua' | 'novel' | 'comic';
export type PublicationStatus = 'Ongoing' | 'Completed' | 'Hiatus' | 'Discontinued';
export type ReadingStatus =
  | 'Reading'
  | 'Completed'
  | 'Plan to Read'
  | 'On Hold'
  | 'Dropped';

export const TITLE_TYPES: TitleType[] = ['manga', 'manhwa', 'manhua', 'novel', 'comic'];
export const PUBLICATION_STATUSES: PublicationStatus[] = [
  'Ongoing',
  'Completed',
  'Hiatus',
  'Discontinued',
];
export const READING_STATUSES: ReadingStatus[] = [
  'Reading',
  'Completed',
  'Plan to Read',
  'On Hold',
  'Dropped',
];

// Blueprint-synchronized volumetric limits
export const LIMITS = {
  TITLE_MAX: 200,
  AUTHOR_MAX: 160,
  URL_MAX: 1000,
  DESCRIPTION_MAX: 3000,
  GENRES_MAX: 15,
  GENRE_MAX_LEN: 50,
  TAGS_MAX: 20,
  TAG_MAX_LEN: 50,
  LINKS_MAX: 10,
  RELATED_MAX: 12,
  CHARACTERS_MAX: 24,
  SUGGESTION_LABEL_MAX: 80,
  SUGGESTION_NOTES_MAX: 500,
  USERNAME_MAX: 40,
  BIO_MAX: 320,
  CHAPTER_MAX: 100000,
  REVIEW_MAX: 3000,
  REPLY_MAX: 1500,
  WORLD_SOURCE_MAX: 40,
  EXTERNAL_LABEL_MAX: 100,
  FAVORITES_MAX: 5,
  CHARACTER_DESC_MAX: 600,
} as const;

export const HTTP_URL_REGEX = /^https?:\/\/.+/;
export const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]+$/;

export interface WhereToReadLink {
  label: string;
  url: string;
}

export interface CharacterEntry {
  name: string;
  role: string | null;
  description?: string | null;
  image_url: string | null;
}

export type RelatedTitleRelation =
  | 'sequel'
  | 'prequel'
  | 'spin-off'
  | 'adaptation'
  | 'same-universe'
  | 'other';

export const RELATED_TITLE_RELATIONS: RelatedTitleRelation[] = [
  'sequel',
  'prequel',
  'spin-off',
  'adaptation',
  'same-universe',
  'other',
];

export interface RelatedTitleEntry {
  title_id: string;
  title_name: string;
  relation: RelatedTitleRelation;
}

export function normalizeRelatedTitleRelation(
  raw: string | null | undefined,
): RelatedTitleRelation {
  if (!raw) return 'other';
  const cleaned = raw.trim().toLowerCase().replace(/[_\s]+/g, '-');
  const map: Record<string, RelatedTitleRelation> = {
    sequel: 'sequel',
    prequel: 'prequel',
    'spin-off': 'spin-off',
    spinoff: 'spin-off',
    'side-story': 'spin-off',
    sidestory: 'spin-off',
    adaptation: 'adaptation',
    adapted: 'adaptation',
    anime: 'adaptation',
    'same-universe': 'same-universe',
    sameuniverse: 'same-universe',
    universe: 'same-universe',
    shared: 'same-universe',
    other: 'other',
    related: 'other',
  };
  return map[cleaned] ?? 'other';
}

export function getReciprocalRelation(relation: RelatedTitleRelation): RelatedTitleRelation {
  switch (relation) {
    case 'sequel':
      return 'prequel';
    case 'prequel':
      return 'sequel';
    case 'spin-off':
    case 'adaptation':
    case 'same-universe':
    case 'other':
      return relation;
  }
}

export function formatRelatedTitleRelation(relation: RelatedTitleRelation): string {
  switch (relation) {
    case 'sequel':
      return 'Sequel';
    case 'prequel':
      return 'Prequel';
    case 'spin-off':
      return 'Spin-off';
    case 'adaptation':
      return 'Adaptation';
    case 'same-universe':
      return 'Same Universe';
    case 'other':
      return 'Related';
  }
}

export const CANONICAL_GENRES: string[] = [
  'Action',
  'Adventure',
  'BL',
  'Comedy',
  'Drama',
  'Fantasy',
  'Historical',
  'Horror',
  'Isekai',
  'Martial Arts',
  'Mecha',
  'Music',
  'Mystery',
  'Psychological',
  'Romance',
  'School',
  'Sci-Fi',
  'Slice of Life',
  'Sports',
  'Supernatural',
  'Thriller',
  'Villainess',
];

export const GENRE_ALIASES: Record<string, string> = {
  'sci fi': 'Sci-Fi',
  scifi: 'Sci-Fi',
  'sci-fi': 'Sci-Fi',
  'science fiction': 'Sci-Fi',
  'slice of life': 'Slice of Life',
  'slice-of-life': 'Slice of Life',
  'martial arts': 'Martial Arts',
  'martial-arts': 'Martial Arts',
  'dark fantasy': 'Dark Fantasy',
  'school life': 'School',
  romcom: 'Romance',
  'rom-com': 'Romance',
  shonen: 'Shonen',
  shounen: 'Shonen',
  seinen: 'Seinen',
  shoujo: 'Shoujo',
  shojo: 'Shoujo',
  josei: 'Josei',
  bl: 'BL',
  'boys love': 'BL',
  "boys' love": 'BL',
  'boy love': 'BL',
  gl: 'GL',
  'girls love': 'GL',
  "girls' love": 'GL',
  'girl love': 'GL',
  'post apocalyptic': 'Post-Apocalyptic',
  'post-apocalyptic': 'Post-Apocalyptic',
  'super natural': 'Supernatural',
  'action-adventure': 'Adventure',
};

export function normalizeSingleGenre(raw: string): string {
  const cleaned = raw.trim().replace(/\s+/g, ' ').slice(0, LIMITS.GENRE_MAX_LEN);
  if (!cleaned) return '';
  const alias = GENRE_ALIASES[cleaned.toLowerCase()];
  if (alias) return alias;
  const canonicalMatch = CANONICAL_GENRES.find(
    (g) => g.toLowerCase() === cleaned.toLowerCase(),
  );
  if (canonicalMatch) return canonicalMatch;
  return cleaned
    .split(/\s+/)
    .map((word) => {
      if (word.includes('-')) {
        return word
          .split('-')
          .map((part) =>
            part ? part.charAt(0).toUpperCase() + part.slice(1).toLowerCase() : part,
          )
          .join('-');
      }
      if (word.toUpperCase() === word && word.length <= 2) return word;
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(' ');
}

export function normalizeGenreList(genres: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of genres) {
    const normalized = normalizeSingleGenre(raw);
    if (!normalized) continue;
    const key = normalized.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(normalized);
    if (out.length >= LIMITS.GENRES_MAX) break;
  }
  return out;
}

export type SuggestionKind =
  | 'where_to_read'
  | 'status_update'
  | 'description_update'
  | 'character_suggestion'
  | 'genres'
  | 'hiatus';
export type SuggestionStatus = 'pending' | 'approved' | 'rejected';

export interface TitleSuggestionRecord {
  id: string;
  title_id: string;
  title_name: string;
  kind: SuggestionKind;
  label: string;
  url: string | null;
  suggested_status: PublicationStatus | null;
  suggested_description: string | null;
  suggested_genres: string[] | null;
  character_name: string | null;
  character_role: string | null;
  hiatus_reason: string | null;
  hiatus_start_date: string | null;
  expected_return_date: string | null;
  delay_note: string | null;
  notes: string | null;
  status: SuggestionStatus;
  submitted_by: string;
  created_at: Date | null;
  reviewed_by: string | null;
  reviewed_at: Date | null;
}

export type AdaptationStatus = 'none' | 'rumor' | 'announced' | 'upcoming' | 'released';
export type AdaptationSubmissionStatus = 'rumor' | 'announced' | 'upcoming' | 'released';
export type AdaptationType = 'anime' | 'live-action' | 'film' | 'other';

export const ADAPTATION_STATUSES: AdaptationSubmissionStatus[] = [
  'rumor',
  'announced',
  'upcoming',
  'released',
];

export const ADAPTATION_TYPES: AdaptationType[] = [
  'anime',
  'live-action',
  'film',
  'other',
];

export interface TitleRecord {
  id: string;
  title: string;
  title_lower: string;
  author: string | null;
  author_lower: string | null;
  type: TitleType | null;
  status: PublicationStatus | null;
  cover_url: string | null;
  description: string | null;
  genres: string[];
  tags: string[];
  where_to_read: WhereToReadLink[];
  related_title_ids: string[];
  related_titles: RelatedTitleEntry[];
  characters: CharacterEntry[];
  readspace_rating_avg: number;
  readspace_rating_count: number;
  world_rating: number | null;
  world_rating_source: string | null;
  adaptationStatus: AdaptationStatus;
  adaptationType: AdaptationType | null;
  adaptationNote: string | null;
  hiatusReason: string | null;
  hiatusStartDate: string | null;
  expectedReturnDate: string | null;
  delayNote: string | null;
  created_by: string;
  created_at: Date | null;
}

export interface RatingRecord {
  id: string;
  userId: string;
  titleId: string;
  score: number;
  createdAt: Date | null;
  updatedAt: Date | null;
}

export interface ReviewRecord {
  id: string;
  userId: string;
  titleId: string;
  authorName: string;
  text: string;
  contains_spoilers: boolean;
  likesCount: number;
  replyCount: number;
  createdAt: Date | null;
}

export interface ReviewLikeRecord {
  id: string;
  userId: string;
  reviewId: string;
  createdAt: Date | null;
}

export interface ReviewReplyRecord {
  id: string;
  reviewId: string;
  userId: string;
  authorName: string;
  text: string;
  createdAt: Date | null;
}

export interface ExternalDiscussionRecord {
  id: string;
  titleId: string;
  source: 'external';
  label: string;
  url: string | null;
  text: string;
  submittedBy: string;
  approved: boolean;
  createdAt: Date | null;
}

export type AccentColor = 'violet' | 'emerald' | 'amber' | 'rose' | 'sky' | 'cyan';
export const ACCENT_COLORS: AccentColor[] = [
  'violet',
  'emerald',
  'amber',
  'rose',
  'sky',
  'cyan',
];

export type LibraryLayout = 'grid' | 'compact' | 'list';
export const LIBRARY_LAYOUTS: LibraryLayout[] = ['grid', 'compact', 'list'];

export interface ProfileRecord {
  id: string;
  username: string;
  usernameLower: string;
  avatar_url: string | null;
  bio: string | null;
  isPublic: boolean;
  followersCount: number;
  followingCount: number;
  favoriteTitleIds: string[];
  accentColor?: AccentColor;
  libraryLayout?: LibraryLayout;
  profileBannerUrl?: string | null;
  created_at: Date | null;
}

export interface FollowRecord {
  id: string;
  followerId: string;
  followingId: string;
  createdAt: Date | null;
}

export type ActivityType =
  | 'rated'
  | 'reviewed'
  | 'status_changed'
  | 'progress_updated'
  | 'completed';

export interface ActivityMetadata {
  score?: number;
  contains_spoilers?: boolean;
  excerpt?: string;
  fromStatus?: ReadingStatus | null;
  toStatus?: ReadingStatus;
  chapter?: number;
}

export interface ActivityRecord {
  id: string;
  userId: string;
  type: ActivityType;
  titleId: string;
  titleName: string;
  titleCoverUrl: string | null;
  metadata: ActivityMetadata;
  createdAt: Date | null;
}

export interface LibraryEntryRecord {
  id: string;
  user_id: string;
  title_id: string;
  reading_status: ReadingStatus;
  current_chapter: number;
  total_chapters: number | null;
  title_name: string;
  title_author: string | null;
  title_type: TitleType | null;
  title_status: PublicationStatus | null;
  title_cover_url: string | null;
  updated_at: Date | null;
}

export interface TitleStatsRecord {
  title_id: string;
  total_adds: number;
  recent_adds: number;
  completed_adds: number;
  is_seeded: boolean;
  updated_at: Date | null;
}

export interface NewTitleInput {
  title: string;
  author?: string | null;
  type?: string | null;
  status?: string | null;
  cover_url?: string | null;
  description?: string | null;
  genres?: string[] | string | null;
  tags?: string[] | string | null;
  world_rating?: number | null;
  world_rating_source?: string | null;
}

export const OWNER_UID = 'RjSVQRx1QLNERuEzf2AhsSkL4Ri2';
export const ADMIN_EMAIL = 'lesgo101010@gmail.com';

export function isOwnerAccount(
  user: { uid?: string | null; email?: string | null; emailVerified?: boolean } | null | undefined,
): boolean {
  if (!user) return false;
  if (typeof user.uid === 'string' && user.uid === OWNER_UID) return true;
  return Boolean(
    user.emailVerified &&
      typeof user.email === 'string' &&
      user.email.trim().toLowerCase() === ADMIN_EMAIL.toLowerCase(),
  );
}

export function normalizeTitleType(raw: string | null | undefined): TitleType | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase();
  if ((TITLE_TYPES as string[]).includes(cleaned)) {
    return cleaned as TitleType;
  }
  return null;
}

export function normalizePublicationStatus(
  raw: string | null | undefined,
): PublicationStatus | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase();
  const map: Record<string, PublicationStatus> = {
    ongoing: 'Ongoing',
    releasing: 'Ongoing',
    publishing: 'Ongoing',
    completed: 'Completed',
    finished: 'Completed',
    hiatus: 'Hiatus',
    'on hiatus': 'Hiatus',
    discontinued: 'Discontinued',
    cancelled: 'Discontinued',
    canceled: 'Discontinued',
    dropped: 'Discontinued',
  };
  return map[cleaned] ?? null;
}

export function sanitizeHttpUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > LIMITS.URL_MAX) return null;
  if (!HTTP_URL_REGEX.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function parseGenres(raw: string[] | string | null | undefined): string[] {
  if (!raw) return [];
  const items = Array.isArray(raw) ? raw : raw.split(/[,;|]/);
  return normalizeGenreList(items.map((item) => String(item)));
}

export function parseTags(raw: string[] | string | null | undefined): string[] {
  if (!raw) return [];
  const items = Array.isArray(raw) ? raw : raw.split(/[,;|]/);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of items) {
    const cleaned = String(item).trim().slice(0, LIMITS.TAG_MAX_LEN);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
    if (result.length >= LIMITS.TAGS_MAX) break;
  }
  return result;
}

export function formatTitleType(type: TitleType | null | undefined): string {
  if (!type) return 'Unspecified';
  return type.charAt(0).toUpperCase() + type.slice(1);
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'RS';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function formatRelativeTime(date: Date | null): string {
  if (!date) return 'Just now';
  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  const diffWeek = Math.floor(diffDay / 7);
  if (diffWeek < 5) return `${diffWeek}w ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

// =====================================================================
// Phase 3C: Reading Challenges, Leaderboards, Badges, Notifications
// =====================================================================

export type ChallengeTargetType =
  | 'titles_read'
  | 'chapters_read'
  | 'specific_type'
  | 'specific_genre';

export type ChallengeVisibility = 'public' | 'friends' | 'private';

export interface ChallengeMetadata {
  bookType?: TitleType;
  genre?: string;
}

export interface ChallengeRecord {
  id: string;
  ownerId: string;
  title: string;
  description: string;
  targetType: ChallengeTargetType;
  targetCount: number;
  metadata: ChallengeMetadata;
  startDate: Date;
  endDate: Date;
  visibility: ChallengeVisibility;
  participantIds: string[];
  createdAt: Date | null;
}

export interface ChallengeParticipantRecord {
  id: string;
  challengeId: string;
  userId: string;
  joinedAt: Date | null;
  progress: number;
  completed: boolean;
  completedAt: Date | null;
}

export type BadgeCategory =
  | 'Reading & Library'
  | 'Genres & Types'
  | 'Reviews & Ratings'
  | 'Challenges & Social';

export interface BadgeRecord {
  id: string;
  name: string;
  description: string;
  icon: string;
  condition: string;
  category?: BadgeCategory;
}

export interface UserBadgeRecord {
  id: string;
  userId: string;
  badgeId: string;
  earnedAt: Date | null;
}

export type NotificationType =
  | 'follow'
  | 'review_like'
  | 'review_reply'
  | 'challenge_update'
  | 'badge_earned'
  | 'friend_activity'
  | 'title_update';

export interface NotificationRecord {
  id: string;
  userId: string;
  type: NotificationType;
  title: string;
  message: string;
  link: string;
  read: boolean;
  createdAt: Date | null;
}

export interface LeaderboardEntry {
  userId: string;
  profile: ProfileRecord | null;
  score: number;
}

export const BADGE_CATEGORIES: BadgeCategory[] = [
  'Reading & Library',
  'Genres & Types',
  'Reviews & Ratings',
  'Challenges & Social',
];

export const STANDARD_BADGES: BadgeRecord[] = [
  // Existing ID preserved so prior awards stay intact
  {
    id: 'first_chapter',
    name: 'First Chapter',
    description: 'Added your first title to Shelfspace.',
    icon: 'BookOpen',
    condition: 'Add 1 title to library',
    category: 'Reading & Library',
  },
  // READING & LIBRARY
  {
    id: 'first_shelf',
    name: 'First Shelf',
    description: 'Add your first title to the library.',
    icon: 'BookOpen',
    condition: 'Add 1 title to library',
    category: 'Reading & Library',
  },
  {
    id: 'ten_titles',
    name: 'Ten Titles',
    description: 'Have 10 titles in your library.',
    icon: 'Library',
    condition: '10 titles in library',
    category: 'Reading & Library',
  },
  {
    id: 'fifty_titles',
    name: 'Fifty Titles',
    description: 'Have 50 titles in your library.',
    icon: 'LibraryBig',
    condition: '50 titles in library',
    category: 'Reading & Library',
  },
  {
    id: 'hundred_club',
    name: 'Hundred Club',
    description: 'Have 100 titles in your library.',
    icon: 'Trophy',
    condition: '100 titles in library',
    category: 'Reading & Library',
  },
  {
    id: 'first_finish',
    name: 'First Finish',
    description: 'Complete your first title.',
    icon: 'CheckCircle2',
    condition: 'Complete 1 title',
    category: 'Reading & Library',
  },
  {
    id: 'bookworm',
    name: 'Bookworm',
    description: 'Complete 10 titles.',
    icon: 'BookMarked',
    condition: 'Complete 10 titles',
    category: 'Reading & Library',
  },
  {
    id: 'completionist',
    name: 'Completionist',
    description: 'Complete 50 titles.',
    icon: 'Award',
    condition: 'Complete 50 titles',
    category: 'Reading & Library',
  },
  {
    id: 'marathoner',
    name: 'Marathoner',
    description: 'Read 100 total chapters.',
    icon: 'Flame',
    condition: 'Read 100 chapters',
    category: 'Reading & Library',
  },
  {
    id: 'chapter_grinder',
    name: 'Chapter Grinder',
    description: 'Read 500 total chapters.',
    icon: 'FastForward',
    condition: 'Read 500 chapters',
    category: 'Reading & Library',
  },
  {
    id: 'chapter_legend',
    name: 'Chapter Legend',
    description: 'Read 1,000 total chapters.',
    icon: 'Zap',
    condition: 'Read 1,000 chapters',
    category: 'Reading & Library',
  },
  {
    id: 'night_owl',
    name: 'Night Owl',
    description: 'Update reading progress or rate a title between 12 AM and 5 AM.',
    icon: 'Moon',
    condition: 'Read or rate 12–5 AM',
    category: 'Reading & Library',
  },
  {
    id: 'early_bird',
    name: 'Early Bird',
    description: 'Update reading progress between 5 AM and 8 AM.',
    icon: 'Sun',
    condition: 'Read 5–8 AM',
    category: 'Reading & Library',
  },
  {
    id: 'streak_starter',
    name: 'Streak Starter',
    description: 'Maintain a 3-day reading streak.',
    icon: 'Calendar',
    condition: '3-day reading streak',
    category: 'Reading & Library',
  },
  {
    id: 'week_warrior',
    name: 'Week Warrior',
    description: 'Maintain a 7-day reading streak.',
    icon: 'CalendarCheck',
    condition: '7-day reading streak',
    category: 'Reading & Library',
  },

  // GENRES & TYPES
  {
    id: 'genre_explorer',
    name: 'Genre Explorer',
    description: 'Read titles from 5 different genres.',
    icon: 'Compass',
    condition: '5 different genres',
    category: 'Genres & Types',
  },
  {
    id: 'genre_master',
    name: 'Genre Master',
    description: 'Read titles from 10 different genres.',
    icon: 'Layers',
    condition: '10 different genres',
    category: 'Genres & Types',
  },
  {
    id: 'manga_reader',
    name: 'Manga Reader',
    description: 'Complete 5 manga.',
    icon: 'BookOpen',
    condition: 'Complete 5 manga',
    category: 'Genres & Types',
  },
  {
    id: 'manhwa_reader',
    name: 'Manhwa Reader',
    description: 'Complete 5 manhwa.',
    icon: 'Sparkles',
    condition: 'Complete 5 manhwa',
    category: 'Genres & Types',
  },
  {
    id: 'manhua_reader',
    name: 'Manhua Reader',
    description: 'Complete 5 manhua.',
    icon: 'ScrollText',
    condition: 'Complete 5 manhua',
    category: 'Genres & Types',
  },
  {
    id: 'novel_reader',
    name: 'Novel Reader',
    description: 'Complete 5 novels.',
    icon: 'BookText',
    condition: 'Complete 5 novels',
    category: 'Genres & Types',
  },
  {
    id: 'fantasy_fan',
    name: 'Fantasy Fan',
    description: 'Complete 5 Fantasy titles.',
    icon: 'Wand2',
    condition: 'Complete 5 Fantasy',
    category: 'Genres & Types',
  },
  {
    id: 'romance_fan',
    name: 'Romance Fan',
    description: 'Complete 5 Romance titles.',
    icon: 'Heart',
    condition: 'Complete 5 Romance',
    category: 'Genres & Types',
  },
  {
    id: 'action_fan',
    name: 'Action Fan',
    description: 'Complete 5 Action titles.',
    icon: 'Swords',
    condition: 'Complete 5 Action',
    category: 'Genres & Types',
  },
  {
    id: 'isekai_traveler',
    name: 'Isekai Traveler',
    description: 'Complete 5 Isekai titles.',
    icon: 'DoorOpen',
    condition: 'Complete 5 Isekai',
    category: 'Genres & Types',
  },
  {
    id: 'cultivation_adept',
    name: 'Cultivation Adept',
    description: 'Complete 5 Cultivation titles.',
    icon: 'Mountain',
    condition: 'Complete 5 Cultivation',
    category: 'Genres & Types',
  },
  {
    id: 'sports_fan',
    name: 'Sports Fan',
    description: 'Complete 5 Sports titles.',
    icon: 'Dumbbell',
    condition: 'Complete 5 Sports',
    category: 'Genres & Types',
  },

  // REVIEWS & RATINGS
  {
    id: 'first_rating',
    name: 'First Rating',
    description: 'Rate your first title.',
    icon: 'Star',
    condition: 'Rate 1 title',
    category: 'Reviews & Ratings',
  },
  {
    id: 'critic',
    name: 'Critic',
    description: 'Write 5 reviews.',
    icon: 'MessageSquare',
    condition: 'Write 5 reviews',
    category: 'Reviews & Ratings',
  },
  {
    id: 'prolific_reviewer',
    name: 'Prolific Reviewer',
    description: 'Write 25 reviews.',
    icon: 'PenTool',
    condition: 'Write 25 reviews',
    category: 'Reviews & Ratings',
  },
  {
    id: 'helpful_hand',
    name: 'Helpful Hand',
    description: 'Receive 10 likes on your reviews.',
    icon: 'ThumbsUp',
    condition: '10 review likes',
    category: 'Reviews & Ratings',
  },
  {
    id: 'discussion_starter',
    name: 'Discussion Starter',
    description: 'Receive 5 replies on your reviews.',
    icon: 'MessagesSquare',
    condition: '5 review replies',
    category: 'Reviews & Ratings',
  },
  {
    id: 'spoiler_chief',
    name: 'Spoiler Chief',
    description: 'Write 3 reviews with spoiler tags.',
    icon: 'EyeOff',
    condition: '3 spoiler reviews',
    category: 'Reviews & Ratings',
  },
  {
    id: 'world_traveler',
    name: 'World Traveler',
    description: 'Add 10 titles with World Ratings to your library.',
    icon: 'Globe',
    condition: '10 world-rated titles',
    category: 'Reviews & Ratings',
  },

  // CHALLENGES & SOCIAL
  {
    id: 'challenge_rookie',
    name: 'Challenge Rookie',
    description: 'Join your first challenge.',
    icon: 'Flag',
    condition: 'Join 1 challenge',
    category: 'Challenges & Social',
  },
  {
    id: 'challenge_champion',
    name: 'Challenge Champion',
    description: 'Complete 1 reading challenge.',
    icon: 'Medal',
    condition: 'Complete 1 challenge',
    category: 'Challenges & Social',
  },
  {
    id: 'challenge_veteran',
    name: 'Challenge Veteran',
    description: 'Complete 5 reading challenges.',
    icon: 'Crown',
    condition: 'Complete 5 challenges',
    category: 'Challenges & Social',
  },
  {
    id: 'host',
    name: 'Host',
    description: 'Create your first challenge.',
    icon: 'Users',
    condition: 'Create 1 challenge',
    category: 'Challenges & Social',
  },
  {
    id: 'social_butterfly',
    name: 'Social Butterfly',
    description: 'Follow 10 readers.',
    icon: 'UserPlus',
    condition: 'Follow 10 readers',
    category: 'Challenges & Social',
  },
  {
    id: 'popular_reader',
    name: 'Popular Reader',
    description: 'Gain 10 followers.',
    icon: 'HeartHandshake',
    condition: 'Gain 10 followers',
    category: 'Challenges & Social',
  },
  {
    id: 'community_pillar',
    name: 'Community Pillar',
    description: 'Earn 15 total badges.',
    icon: 'Sparkle',
    condition: 'Earn 15 badges',
    category: 'Challenges & Social',
  },
];

export function formatChallengeTarget(challenge: {
  targetType: ChallengeTargetType;
  targetCount: number;
  metadata?: ChallengeMetadata;
}): string {
  const n = challenge.targetCount.toLocaleString();
  switch (challenge.targetType) {
    case 'titles_read':
      return `Complete ${n} title${challenge.targetCount === 1 ? '' : 's'}`;
    case 'chapters_read':
      return `Read ${n} chapter${challenge.targetCount === 1 ? '' : 's'}`;
    case 'specific_type': {
      const label = challenge.metadata?.bookType
        ? formatTitleType(challenge.metadata.bookType)
        : 'Titles';
      return `Complete ${n} ${label}`;
    }
    case 'specific_genre': {
      const genre = challenge.metadata?.genre || 'Any Genre';
      return `Complete ${n} ${genre} title${challenge.targetCount === 1 ? '' : 's'}`;
    }
  }
}

// =====================================================================
// Phase 4A: Adaptations, Release Calendar, Hiatus Tracking
// =====================================================================

export interface AdaptationRecord {
  id: string;
  sourceTitleId: string;
  sourceTitleName: string;
  adaptedTitleName: string;
  adaptationType: AdaptationType;
  status: AdaptationSubmissionStatus;
  releaseDate: string | null;
  studioOrProducer: string | null;
  notes: string | null;
  submittedBy: string;
  approved: boolean;
  createdAt: Date | null;
}

export type CalendarEventType =
  | 'chapter'
  | 'volume'
  | 'anime_episode'
  | 'anime_season'
  | 'hiatus'
  | 'return';

export const CALENDAR_EVENT_TYPES: CalendarEventType[] = [
  'chapter',
  'volume',
  'anime_episode',
  'anime_season',
  'hiatus',
  'return',
];

export interface CalendarEventRecord {
  id: string;
  titleId: string;
  titleName: string;
  eventType: CalendarEventType;
  eventDate: string; // ISO date string YYYY-MM-DD
  description: string | null;
  submittedBy: string;
  approved: boolean;
  createdAt: Date | null;
}

export function formatAdaptationType(type: AdaptationType | null | undefined): string {
  switch (type) {
    case 'anime':
      return 'Anime';
    case 'live-action':
      return 'Live-Action';
    case 'film':
      return 'Film';
    case 'other':
      return 'Other';
    default:
      return 'Adaptation';
  }
}

export function formatAdaptationStatus(status: AdaptationStatus | null | undefined): string {
  switch (status) {
    case 'rumor':
      return 'Rumor';
    case 'announced':
      return 'Announced';
    case 'upcoming':
      return 'Upcoming';
    case 'released':
      return 'Released';
    default:
      return 'None';
  }
}

export function formatCalendarEventType(type: CalendarEventType): string {
  switch (type) {
    case 'chapter':
      return 'Chapter';
    case 'volume':
      return 'Volume';
    case 'anime_episode':
      return 'Anime Episode';
    case 'anime_season':
      return 'Anime Season';
    case 'hiatus':
      return 'Hiatus';
    case 'return':
      return 'Return';
  }
}

// =====================================================================
// Phase 4B: Reading Diary, Title Alerts, Recommendations
// =====================================================================

export interface DiaryEntryRecord {
  id: string;
  userId: string;
  titleId: string;
  titleName: string;
  entryDate: string; // YYYY-MM-DD
  chaptersRead: number;
  note: string | null;
  containsSpoilers: boolean;
  createdAt: Date | null;
}

export interface TitleFollowRecord {
  id: string;
  userId: string;
  titleId: string;
  createdAt: Date | null;
}

export interface RecommendedTitle {
  title: TitleRecord;
  score: number;
  reason: string;
  sharedGenres: string[];
  sameType: boolean;
}



