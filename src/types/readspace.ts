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
  image_url: string | null;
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
  | 'genres';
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
  notes: string | null;
  status: SuggestionStatus;
  submitted_by: string;
  created_at: Date | null;
  reviewed_by: string | null;
  reviewed_at: Date | null;
}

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
  characters: CharacterEntry[];
  readspace_rating_avg: number;
  readspace_rating_count: number;
  world_rating: number | null;
  world_rating_source: string | null;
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

export interface ProfileRecord {
  id: string;
  username: string;
  avatar_url: string | null;
  bio: string | null;
  created_at: Date | null;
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

export const ADMIN_EMAIL = 'lesgo101010@gmail.com';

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
