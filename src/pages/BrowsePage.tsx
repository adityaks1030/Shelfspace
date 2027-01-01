import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { motion, useReducedMotion } from 'framer-motion';
import {
  BookOpen,
  BookPlus,
  Flame,
  Gem,
  ImageIcon,
  ImageOff,
  Loader2,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Star,
  Tags,
  Trash2,
  Trophy,
  Upload,
  X,
} from 'lucide-react';
import type { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import { MotionPage } from '../components/MotionPage';
import { TitleCard } from '../components/TitleCard';
import { SkeletonCard } from '../components/SkeletonCard';
import { EmptyState } from '../components/EmptyState';
import { ManualAddModal } from '../components/ManualAddModal';
import { DedupeModal } from '../components/DedupeModal';
import { DiscoveryShelf, type ShelfEntry } from '../components/DiscoveryShelf';
import { SectionHeader } from '../components/SectionHeader';
import {
  getTitlesByIdsBatch,
  getTitlesWithCoverCount,
  getTitleTypeCounts,
  getTotalTitlesCount,
  listAllRemainingTitles,
  listRatingsByUser,
  listRecentRatings,
  listTitlesSortedPage,
  listTitleStats,
  listTopWorldRatedTitles,
  listUserLibrary,
} from '../lib/data';
import {
  buildPersonalizedRecommendations,
  listRecentCommunityRatings,
} from '../lib/phase4b';
import { extractFriendlyError } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  isOwnerAccount,
  formatTitleType,
  normalizePublicationStatus,
  normalizeTitleType,
  PUBLICATION_STATUSES,
  TITLE_TYPES,
  type LibraryEntryRecord,
  type PublicationStatus,
  type RatingRecord,
  type TitleRecord,
  type TitleStatsRecord,
  type TitleType,
} from '../types/readspace';

const PAGE_SIZE = 36;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const VISUAL_SHELF_TYPES = new Set<TitleType>(['manga', 'manhwa', 'manhua', 'comic']);
type SortOption = 'newest' | 'popular' | 'az';
type CoverFilter = 'all' | 'has_cover' | 'missing_cover';

function dedupeById(items: TitleRecord[]): TitleRecord[] {
  const seen = new Set<string>();
  const out: TitleRecord[] = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

function parseSort(raw: string | null): SortOption {
  if (raw === 'popular' || raw === 'az' || raw === 'newest') return raw;
  return 'newest';
}

function parseCoverFilter(raw: string | null): CoverFilter {
  if (raw === 'has_cover' || raw === 'missing_cover' || raw === 'all') return raw;
  return 'all';
}

function hasCoverUrl(item: TitleRecord): boolean {
  if (typeof item.cover_url !== 'string') return false;
  const trimmed = item.cover_url.trim();
  return trimmed.length > 0 && /^https?:\/\//i.test(trimmed);
}

function isCoveredNonNovel(item: TitleRecord): boolean {
  return hasCoverUrl(item) && item.type !== null && VISUAL_SHELF_TYPES.has(item.type);
}

function hasWorldRating(item: TitleRecord): item is TitleRecord & { world_rating: number } {
  return typeof item.world_rating === 'number' && Number.isFinite(item.world_rating);
}

function getWorldRatingRank(item: TitleRecord): number {
  return hasWorldRating(item) ? item.world_rating : -1;
}

interface MergedActivity {
  totalAdds: number;
  recentAdds: number;
  completedAdds: number;
  completionRate: number;
}

export function BrowsePage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const reducedMotion = useReducedMotion();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const catalogRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const isAdmin = isOwnerAccount(user);

  // Initialize filter state from URL query params
  const [searchInput, setSearchInput] = useState(() => searchParams.get('q') ?? '');
  const [debouncedQuery, setDebouncedQuery] = useState(() =>
    (searchParams.get('q') ?? '').trim().toLowerCase(),
  );
  const [selectedType, setSelectedType] = useState<TitleType | null>(() =>
    normalizeTitleType(searchParams.get('type')),
  );
  const [selectedStatus, setSelectedStatus] = useState<PublicationStatus | null>(() =>
    normalizePublicationStatus(searchParams.get('status')),
  );
  const [selectedGenres, setSelectedGenres] = useState<string[]>(() => {
    const raw = searchParams.get('genres');
    if (!raw) return [];
    return raw
      .split(',')
      .map((g) => g.trim())
      .filter(Boolean);
  });
  const [coverFilter, setCoverFilter] = useState<CoverFilter>(() =>
    parseCoverFilter(searchParams.get('cover')),
  );
  const [sortBy, setSortBy] = useState<SortOption>(() => parseSort(searchParams.get('sort')));
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  const [titles, setTitles] = useState<TitleRecord[]>([]);
  const [extraShelfTitles, setExtraShelfTitles] = useState<TitleRecord[]>([]);
  const [libraryEntries, setLibraryEntries] = useState<LibraryEntryRecord[]>([]);
  const [titleStats, setTitleStats] = useState<TitleStatsRecord[]>([]);
  const [recentRatings, setRecentRatings] = useState<RatingRecord[]>([]);
  const [userRatings, setUserRatings] = useState<RatingRecord[]>([]);
  const [communityRatings, setCommunityRatings] = useState<RatingRecord[]>([]);
  const [popularTab, setPopularTab] = useState<'all' | 'manga' | 'manhwa' | 'novel'>('all');
  const [totalCount, setTotalCount] = useState<number | null>(null);
  const [serverHasCoverCount, setServerHasCoverCount] = useState<number | null>(null);
  const [serverTypeCounts, setServerTypeCounts] = useState<Partial<Record<TitleType, number>>>({});
  const [hasMore, setHasMore] = useState(false);
  const [allLoaded, setAllLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadingAll, setLoadingAll] = useState(false);
  const [loadingSortPage, setLoadingSortPage] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);
  const [altSortState, setAltSortState] = useState<{
    sort: 'az' | 'popular';
    items: TitleRecord[];
    hasMore: boolean;
  } | null>(null);

  const cursorRef = useRef<QueryDocumentSnapshot<DocumentData> | null>(null);
  const sortCacheRef = useRef<
    Partial<
      Record<
        'az' | 'popular',
        {
          items: TitleRecord[];
          lastDoc: QueryDocumentSnapshot<DocumentData> | null;
          hasMore: boolean;
        }
      >
    >
  >({});
  const loadingAllPromiseRef = useRef<Promise<void> | null>(null);

  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [dedupeModalOpen, setDedupeModalOpen] = useState(false);

  const activeFilterCount =
    (selectedType ? 1 : 0) +
    (selectedStatus ? 1 : 0) +
    (coverFilter !== 'all' ? 1 : 0) +
    selectedGenres.length;
  const hasFilters = Boolean(debouncedQuery || activeFilterCount > 0);
  const needsFullCollection = hasFilters;
  const isUsingAltSortPagination =
    !hasFilters && !allLoaded && (sortBy === 'az' || sortBy === 'popular');
  const isDefaultShelfMode = selectedType === null && coverFilter === 'all';
  const showDiscoveryShelves =
    !loading &&
    sortBy === 'newest' &&
    !debouncedQuery &&
    !selectedStatus &&
    selectedGenres.length === 0 &&
    titles.length > 0;

  // Sync filters and sort into URL query params
  useEffect(() => {
    const next = new URLSearchParams();
    if (debouncedQuery) next.set('q', debouncedQuery);
    if (selectedType) next.set('type', selectedType);
    if (selectedStatus) next.set('status', selectedStatus);
    if (selectedGenres.length > 0) next.set('genres', selectedGenres.join(','));
    if (coverFilter !== 'all') next.set('cover', coverFilter);
    if (sortBy !== 'newest') next.set('sort', sortBy);
    setSearchParams(next, { replace: true });
  }, [
    debouncedQuery,
    selectedType,
    selectedStatus,
    selectedGenres,
    coverFilter,
    sortBy,
    setSearchParams,
  ]);

  // Prevent non-owner users from accessing the Missing cover admin view via URL query param
  useEffect(() => {
    if (!isAdmin && coverFilter === 'missing_cover') {
      setCoverFilter('all');
    }
  }, [isAdmin, coverFilter]);

  // Debounce search input by 300ms
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim().toLowerCase());
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // Focus search input when arriving via navbar Search quick-jump button
  useEffect(() => {
    const focusKey = (location.state as { focusSearch?: number } | null)?.focusSearch;
    if (!focusKey) return;
    const timer = window.setTimeout(() => {
      searchInputRef.current?.scrollIntoView({
        behavior: reducedMotion ? 'auto' : 'smooth',
        block: 'center',
      });
      searchInputRef.current?.focus({ preventScroll: true });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [location.state, reducedMotion]);

  // Fetch signed-in user's library entries to count real adds, recent adds, and completions
  useEffect(() => {
    if (!user) {
      setLibraryEntries([]);
      return;
    }
    let active = true;
    listUserLibrary(user.uid)
      .then((rows) => {
        if (active) setLibraryEntries(rows);
      })
      .catch(() => {
        // Non-fatal
      });
    return () => {
      active = false;
    };
  }, [user]);

  const fetchInitialCatalog = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    cursorRef.current = null;
    sortCacheRef.current = {};
    setAltSortState(null);
    setAllLoaded(false);
    setVisibleLimit(PAGE_SIZE);
    try {
      const [
        count,
        withCoverCount,
        typeCountMap,
        firstPage,
        statsRows,
        recentRatingRows,
        topWorldRated,
      ] = await Promise.all([
        getTotalTitlesCount().catch(() => null),
        isAdmin ? getTitlesWithCoverCount() : Promise.resolve<number>(-1),
        isAdmin
          ? getTitleTypeCounts().catch(() => ({}) as Partial<Record<TitleType, number>>)
          : Promise.resolve({} as Partial<Record<TitleType, number>>),
        listTitlesSortedPage('newest', PAGE_SIZE, null),
        listTitleStats().catch(() => [] as TitleStatsRecord[]),
        listRecentRatings(7).catch(() => [] as RatingRecord[]),
        listTopWorldRatedTitles(PAGE_SIZE).catch(() => [] as TitleRecord[]),
      ]);
      setTotalCount(count);
      setServerHasCoverCount(
        count !== null && withCoverCount >= 0 ? Math.min(count, withCoverCount) : null,
      );
      setServerTypeCounts(typeCountMap);
      setTitles(firstPage.items);
      setTitleStats(statsRows);
      setRecentRatings(recentRatingRows);
      cursorRef.current = firstPage.lastDoc;
      setHasMore(firstPage.hasMore);
      if (!firstPage.hasMore) {
        setAllLoaded(true);
        setTotalCount(firstPage.items.length);
      }

      // Seed the Popular sort cache from the 36-title top world-rated shelf fetch (0 extra reads)
      if (topWorldRated.length > 0) {
        setExtraShelfTitles(topWorldRated);
      }

      // Quota-efficiently load titles referenced by title_stats or recent ratings if not already fetched
      const knownIds = new Set([
        ...firstPage.items.map((t) => t.id),
        ...topWorldRated.map((t) => t.id),
      ]);
      const missingIds = Array.from(
        new Set([
          ...statsRows
            .filter((s) => !knownIds.has(s.title_id) && (s.total_adds > 0 || s.recent_adds > 0))
            .map((s) => s.title_id),
          ...recentRatingRows
            .filter((r) => !knownIds.has(r.titleId))
            .map((r) => r.titleId),
        ]),
      ).slice(0, 24);
      if (missingIds.length > 0) {
        const fetched = await getTitlesByIdsBatch(missingIds).catch(() => [] as TitleRecord[]);
        setExtraShelfTitles(dedupeById([...topWorldRated, ...fetched]));
      } else {
        setExtraShelfTitles(topWorldRated);
      }
    } catch (err) {
      const msg = extractFriendlyError(err, 'Failed to load catalog.');
      setLoadError(msg);
      showToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  }, [isAdmin, showToast]);

  useEffect(() => {
    void fetchInitialCatalog();
  }, [fetchInitialCatalog]);

  // Load ratings for personalized recommendations when signed in
  useEffect(() => {
    if (!user) {
      setUserRatings([]);
      setCommunityRatings([]);
      return;
    }
    let active = true;
    Promise.all([
      listRatingsByUser(user.uid, 120).catch(() => [] as RatingRecord[]),
      listRecentCommunityRatings(180).catch(() => [] as RatingRecord[]),
    ]).then(([uRows, cRows]) => {
      if (!active) return;
      setUserRatings(uRows);
      setCommunityRatings(cRows);
    });
    return () => {
      active = false;
    };
  }, [user]);

  const ensureAllLoaded = useCallback(async () => {
    if (allLoaded) return;
    if (loadingAllPromiseRef.current) {
      await loadingAllPromiseRef.current;
      return;
    }

    const promise = (async () => {
      setLoadingAll(true);
      try {
        const rest = await listAllRemainingTitles(cursorRef.current, 250);
        cursorRef.current = rest.lastDoc;
        setTitles((prev) => dedupeById([...prev, ...rest.items]));
        setHasMore(false);
        setAllLoaded(true);
      } catch (err) {
        showToast(extractFriendlyError(err, 'Could not load full catalog.'), 'error');
      } finally {
        setLoadingAll(false);
        loadingAllPromiseRef.current = null;
      }
    })();

    loadingAllPromiseRef.current = promise;
    await promise;
  }, [allLoaded, showToast]);

  useEffect(() => {
    if (!loading && needsFullCollection && !allLoaded) {
      void ensureAllLoaded();
    }
  }, [loading, needsFullCollection, allLoaded, ensureAllLoaded]);

  // Fetch only 36 titles on demand when switching sort to A–Z or Popular with no filters
  useEffect(() => {
    if (loading || hasFilters || allLoaded || (sortBy !== 'az' && sortBy !== 'popular')) {
      return;
    }
    const cached = sortCacheRef.current[sortBy];
    if (cached) {
      setAltSortState({ sort: sortBy, items: cached.items, hasMore: cached.hasMore });
      return;
    }
    let active = true;
    setLoadingSortPage(true);
    listTitlesSortedPage(sortBy, PAGE_SIZE, null)
      .then((page) => {
        if (!active) return;
        sortCacheRef.current[sortBy] = page;
        setAltSortState({ sort: sortBy, items: page.items, hasMore: page.hasMore });
      })
      .catch((err) => {
        if (!active) return;
        showToast(extractFriendlyError(err, 'Could not sort catalog.'), 'error');
      })
      .finally(() => {
        if (active) setLoadingSortPage(false);
      });
    return () => {
      active = false;
    };
  }, [loading, hasFilters, allLoaded, sortBy, showToast]);

  useEffect(() => {
    setVisibleLimit(PAGE_SIZE);
  }, [debouncedQuery, selectedType, selectedStatus, selectedGenres, coverFilter, sortBy]);

  // Pool of titles available for discovery shelves (loaded page + top world-rated + stat-referenced docs)
  const shelfPool = useMemo(
    () => dedupeById([...titles, ...extraShelfTitles]),
    [titles, extraShelfTitles],
  );

  // If a format-specific Popular tab has fewer than 10 world-rated titles in the partial pool, load the rest
  useEffect(() => {
    if (loading || allLoaded || popularTab === 'all') return;
    const ratedInTab = shelfPool.filter((t) => t.type === popularTab && hasWorldRating(t)).length;
    if (ratedInTab < 10) {
      void ensureAllLoaded();
    }
  }, [loading, allLoaded, popularTab, shelfPool, ensureAllLoaded]);

  // Build available genre chips from catalog (never forcing "Action")
  const availableGenres = useMemo(() => {
    const counts = new Map<string, { label: string; count: number }>();
    for (const item of titles) {
      for (const g of item.genres) {
        const key = g.toLowerCase();
        const curr = counts.get(key);
        if (curr) curr.count += 1;
        else counts.set(key, { label: g, count: 1 });
      }
    }
    return Array.from(counts.values())
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
      .slice(0, 18)
      .map((g) => g.label);
  }, [titles]);

  const actionOnlyCount = useMemo(
    () =>
      titles.filter(
        (t) => t.genres.length === 1 && t.genres[0].trim().toLowerCase() === 'action',
      ).length,
    [titles],
  );

  // Merge aggregate /title_stats counts with real signed-in user_library rows
  const activityMap = useMemo(() => {
    const now = Date.now();
    const map = new Map<string, MergedActivity>();

    for (const s of titleStats) {
      const totalAdds = Math.max(0, s.total_adds);
      const completedAdds = Math.max(0, Math.min(totalAdds, s.completed_adds));
      map.set(s.title_id, {
        totalAdds,
        recentAdds: Math.max(0, s.recent_adds),
        completedAdds,
        completionRate: totalAdds > 0 ? completedAdds / totalAdds : 0,
      });
    }

    const userCounts = new Map<string, { adds: number; recent: number; completed: number }>();
    for (const entry of libraryEntries) {
      const curr = userCounts.get(entry.title_id) ?? { adds: 0, recent: 0, completed: 0 };
      curr.adds += 1;
      if (entry.updated_at && now - entry.updated_at.getTime() <= SEVEN_DAYS_MS) {
        curr.recent += 1;
      }
      if (entry.reading_status === 'Completed') {
        curr.completed += 1;
      }
      userCounts.set(entry.title_id, curr);
    }

    for (const [titleId, u] of userCounts.entries()) {
      const existing = map.get(titleId);
      const totalAdds = Math.max(existing?.totalAdds ?? 0, u.adds);
      const recentAdds = Math.max(existing?.recentAdds ?? 0, u.recent);
      const completedAdds = Math.max(existing?.completedAdds ?? 0, u.completed);
      map.set(titleId, {
        totalAdds,
        recentAdds,
        completedAdds,
        completionRate: totalAdds > 0 ? completedAdds / totalAdds : 0,
      });
    }

    return map;
  }, [titleStats, libraryEntries]);

  // Count ratings in the last 7 days per titleId
  const recentRatingsCountMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of recentRatings) {
      map.set(r.titleId, (map.get(r.titleId) ?? 0) + 1);
    }
    return map;
  }, [recentRatings]);

  const comparePopular = useCallback(
    (a: TitleRecord, b: TitleRecord) => {
      const worldDiff = getWorldRatingRank(b) - getWorldRatingRank(a);
      if (worldDiff !== 0) return worldDiff;
      if (b.readspace_rating_count !== a.readspace_rating_count) {
        return b.readspace_rating_count - a.readspace_rating_count;
      }
      if (b.readspace_rating_avg !== a.readspace_rating_avg) {
        return b.readspace_rating_avg - a.readspace_rating_avg;
      }
      const aAdds = activityMap.get(a.id)?.totalAdds ?? 0;
      const bAdds = activityMap.get(b.id)?.totalAdds ?? 0;
      if (bAdds !== aAdds) return bAdds - aAdds;
      return a.title.localeCompare(b.title);
    },
    [activityMap],
  );

  // 4 Distinct Discovery Shelves:
  // - Default (no Type filter & coverFilter === 'all'): covered non-novel titles only
  // - Explicit Type filter (including Novel) or explicit Cover filter: respects user's selection
  const shelves = useMemo(() => {
    if (shelfPool.length === 0) {
      return {
        newAdditions: [] as ShelfEntry[],
        trending: [] as ShelfEntry[],
        popular: [] as ShelfEntry[],
        hiddenGems: [] as ShelfEntry[],
      };
    }

    const matchesExplicitCover = (item: TitleRecord) => {
      if (coverFilter === 'has_cover') return hasCoverUrl(item);
      if (coverFilter === 'missing_cover') return !hasCoverUrl(item);
      return true;
    };

    const baseShelfPool = shelfPool.filter((item) => {
      // Explicit cover filter takes priority (e.g. "Missing cover" shows coverless titles everywhere)
      if (coverFilter !== 'all') {
        if (!matchesExplicitCover(item)) return false;
        if (selectedType && item.type !== selectedType) return false;
        return true;
      }

      // Explicit Novel type shows novels regardless of cover status
      if (selectedType === 'novel') {
        return item.type === 'novel';
      }

      // Explicit non-novel type shows covered titles of that type by default
      if (selectedType !== null) {
        return item.type === selectedType && hasCoverUrl(item);
      }

      // Default (All): covered non-novel titles only (manga, manhwa, manhua, comic)
      return isCoveredNonNovel(item);
    });

    // 1. New Additions = sorted by created_at DESC
    const newAdditionsSorted = [...baseShelfPool]
      .sort((a, b) => {
        const diff = (b.created_at?.getTime() ?? 0) - (a.created_at?.getTime() ?? 0);
        if (diff !== 0) return diff;
        return a.title.localeCompare(b.title);
      })
      .slice(0, 10);
    const newAdditions: ShelfEntry[] = newAdditionsSorted.map((item) => ({
      item,
      label: 'New',
    }));

    // 2. Popular All-Time = world_rating DESC, ReadSpace count DESC, avg DESC, library adds DESC
    const ratedGlobalPool = baseShelfPool.filter(hasWorldRating);
    const globalPopularSource = ratedGlobalPool.length >= 10 ? ratedGlobalPool : baseShelfPool;
    const globalPopularSorted = [...globalPopularSource].sort(comparePopular).slice(0, 10);
    const globalPopularIds = new Set(globalPopularSorted.map((t) => t.id));

    const popularFilteredPool = (() => {
      if (selectedType !== null) return baseShelfPool;
      if (popularTab === 'all') return baseShelfPool;
      // Clicking "Popular Novel" inside the Popular shelf always includes novels regardless of cover status
      if (popularTab === 'novel') {
        return shelfPool.filter((t) => t.type === 'novel' && matchesExplicitCover(t));
      }
      return baseShelfPool.filter((t) => t.type === popularTab);
    })();

    const ratedPopularFilteredPool = popularFilteredPool.filter(hasWorldRating);
    const popularSource =
      ratedPopularFilteredPool.length >= 10 ? ratedPopularFilteredPool : popularFilteredPool;

    const popularSorted = [...popularSource].sort(comparePopular).slice(0, 10);
    const popular: ShelfEntry[] = popularSorted.map((item) => {
      if (hasWorldRating(item)) {
        const source = item.world_rating_source?.trim();
        return {
          item,
          label: source
            ? `World ${item.world_rating.toFixed(1)} (${source})`
            : `World ${item.world_rating.toFixed(1)}`,
        };
      }
      const adds = activityMap.get(item.id)?.totalAdds ?? 0;
      return {
        item,
        label: adds > 0 ? (adds === 1 ? '1 reader' : `${adds} readers`) : 'Unrated',
      };
    });

    // 3. Trending Now = titles with ratings OR library adds in the last 7 days
    const trendingSorted = baseShelfPool
      .map((t) => {
        const adds7d = activityMap.get(t.id)?.recentAdds ?? 0;
        const ratings7d = recentRatingsCountMap.get(t.id) ?? 0;
        return { item: t, adds7d, ratings7d, score: adds7d + ratings7d };
      })
      .filter((entry) => entry.score > 0)
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return comparePopular(a.item, b.item);
      })
      .slice(0, 10);

    const trending: ShelfEntry[] = trendingSorted.map(({ item, adds7d, ratings7d }) => {
      const parts: string[] = [];
      if (ratings7d > 0) parts.push(`${ratings7d} ${ratings7d === 1 ? 'rating' : 'ratings'}`);
      if (adds7d > 0) parts.push(`${adds7d} ${adds7d === 1 ? 'add' : 'adds'}`);
      return {
        item,
        label: `${parts.join(' · ')} (7d)`,
      };
    });

    // 4. Hidden Gems = world_rating >= 8.0 AND readspace_rating_count <= 10 AND total adds <= 10, excluding Popular
    const hiddenGemsSorted = baseShelfPool
      .filter((t) => {
        if (globalPopularIds.has(t.id)) return false;
        if (!hasWorldRating(t) || t.world_rating < 8.0) return false;
        const totalAdds = activityMap.get(t.id)?.totalAdds ?? 0;
        return t.readspace_rating_count <= 10 && totalAdds <= 10;
      })
      .sort((a, b) => {
        const worldDiff = getWorldRatingRank(b) - getWorldRatingRank(a);
        if (worldDiff !== 0) return worldDiff;
        if (b.readspace_rating_avg !== a.readspace_rating_avg) {
          return b.readspace_rating_avg - a.readspace_rating_avg;
        }
        return a.title.localeCompare(b.title);
      })
      .slice(0, 10);

    const hiddenGems: ShelfEntry[] = hiddenGemsSorted.map((item) => ({
      item,
      label:
        item.readspace_rating_count > 0
          ? `Gem · ${item.world_rating!.toFixed(1)} (${item.readspace_rating_count} ${item.readspace_rating_count === 1 ? 'rating' : 'ratings'})`
          : `Gem · ${item.world_rating!.toFixed(1)}`,
    }));

    return { newAdditions, trending, popular, hiddenGems };
  }, [
    shelfPool,
    selectedType,
    coverFilter,
    activityMap,
    recentRatingsCountMap,
    popularTab,
    comparePopular,
  ]);

  const personalizedRecs = useMemo(() => {
    if (!user || libraryEntries.length === 0 || shelfPool.length === 0) {
      return { forYou: [], becauseYouRead: [] };
    }
    const recsPool = isDefaultShelfMode ? shelfPool.filter(isCoveredNonNovel) : shelfPool;
    return buildPersonalizedRecommendations({
      catalog: recsPool,
      libraryEntries,
      userRatings,
      communityRatings,
      userId: user.uid,
      limitCount: 10,
    });
  }, [user, libraryEntries, shelfPool, isDefaultShelfMode, userRatings, communityRatings]);

  const scrollToCatalog = () => {
    catalogRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleToggleGenre = (genre: string) => {
    setSelectedGenres((prev) => {
      const lower = genre.toLowerCase();
      const exists = prev.some((g) => g.toLowerCase() === lower);
      if (exists) return prev.filter((g) => g.toLowerCase() !== lower);
      return [...prev, genre];
    });
  };

  const handleLoadMore = async () => {
    const nextLimit = visibleLimit + PAGE_SIZE;

    if (isUsingAltSortPagination && (sortBy === 'az' || sortBy === 'popular')) {
      const current = sortCacheRef.current[sortBy];
      if (!current) return;
      if (nextLimit <= current.items.length || !current.hasMore) {
        setVisibleLimit(nextLimit);
        return;
      }
      setLoadingMore(true);
      try {
        const page = await listTitlesSortedPage(sortBy, PAGE_SIZE, current.lastDoc);
        const merged = dedupeById([...current.items, ...page.items]);
        const nextEntry = { items: merged, lastDoc: page.lastDoc, hasMore: page.hasMore };
        sortCacheRef.current[sortBy] = nextEntry;
        setAltSortState({ sort: sortBy, items: merged, hasMore: page.hasMore });
        setVisibleLimit(nextLimit);
      } catch (err) {
        showToast(extractFriendlyError(err, 'Could not load more titles.'), 'error');
      } finally {
        setLoadingMore(false);
      }
      return;
    }

    if (needsFullCollection || allLoaded || nextLimit <= titles.length) {
      setVisibleLimit(nextLimit);
      return;
    }

    setLoadingMore(true);
    try {
      const page = await listTitlesSortedPage('newest', PAGE_SIZE, cursorRef.current);
      cursorRef.current = page.lastDoc;
      setTitles((prev) => dedupeById([...prev, ...page.items]));
      setHasMore(page.hasMore);
      if (!page.hasMore) setAllLoaded(true);
      setVisibleLimit(nextLimit);
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not load more titles.'), 'error');
    } finally {
      setLoadingMore(false);
    }
  };

  // Multi-select genre filter = OR across selected genres, AND with type/status/search
  const nonCoverFilteredTitles = useMemo(() => {
    const selectedGenreSet = selectedGenres.map((g) => g.toLowerCase());

    return titles.filter((item) => {
      if (selectedType && item.type !== selectedType) return false;
      if (selectedStatus && item.status !== selectedStatus) return false;
      if (selectedGenreSet.length > 0) {
        const itemGenreSet = new Set(item.genres.map((g) => g.toLowerCase()));
        const matchesAnyGenre = selectedGenreSet.some((g) => itemGenreSet.has(g));
        if (!matchesAnyGenre) return false;
      }
      if (debouncedQuery) {
        const matchesTitle = item.title_lower.includes(debouncedQuery);
        const matchesAuthor = item.author_lower?.includes(debouncedQuery) ?? false;
        const matchesTag = item.tags.some((t) => t.toLowerCase().includes(debouncedQuery));
        const matchesGenre = item.genres.some((g) => g.toLowerCase().includes(debouncedQuery));
        if (!matchesTitle && !matchesAuthor && !matchesTag && !matchesGenre) return false;
      }
      return true;
    });
  }, [titles, selectedType, selectedStatus, selectedGenres, debouncedQuery]);

  // Cover chip counts respect all active non-cover filters (type, status, genre, search)
  const coverCounts = useMemo(() => {
    let hasCover = 0;
    let missingCover = 0;
    for (const item of nonCoverFilteredTitles) {
      if (hasCoverUrl(item)) hasCover += 1;
      else missingCover += 1;
    }
    return {
      all: nonCoverFilteredTitles.length,
      hasCover,
      missingCover,
    };
  }, [nonCoverFilteredTitles]);

  const filteredAndSortedTitles = useMemo(() => {
    const filtered =
      coverFilter === 'has_cover'
        ? nonCoverFilteredTitles.filter(hasCoverUrl)
        : coverFilter === 'missing_cover'
          ? nonCoverFilteredTitles.filter((item) => !hasCoverUrl(item))
          : nonCoverFilteredTitles;

    if (sortBy === 'az') {
      return [...filtered].sort((a, b) => a.title.localeCompare(b.title));
    }
    if (sortBy === 'popular') {
      return [...filtered].sort(comparePopular);
    }
    return [...filtered].sort((a, b) => {
      const diff = (b.created_at?.getTime() ?? 0) - (a.created_at?.getTime() ?? 0);
      if (diff !== 0) return diff;
      return a.title.localeCompare(b.title);
    });
  }, [nonCoverFilteredTitles, coverFilter, sortBy, comparePopular]);

  const activeAltSort =
    isUsingAltSortPagination && altSortState?.sort === sortBy ? altSortState : null;

  const displayedTitles = useMemo(() => {
    if (isUsingAltSortPagination) {
      return (activeAltSort?.items ?? []).slice(0, visibleLimit);
    }
    return filteredAndSortedTitles.slice(0, visibleLimit);
  }, [isUsingAltSortPagination, activeAltSort, filteredAndSortedTitles, visibleLimit]);

  const canLoadMore = isUsingAltSortPagination
    ? Boolean(
        activeAltSort &&
          (activeAltSort.hasMore || displayedTitles.length < activeAltSort.items.length),
      )
    : needsFullCollection
      ? displayedTitles.length < filteredAndSortedTitles.length
      : hasMore || displayedTitles.length < filteredAndSortedTitles.length;

  const effectiveTotal = allLoaded
    ? titles.length
    : Math.max(totalCount ?? 0, titles.length, activeAltSort?.items.length ?? 0);

  const globalCoverSummary = useMemo(() => {
    if (allLoaded) {
      let withCovers = 0;
      for (const item of titles) {
        if (hasCoverUrl(item)) withCovers += 1;
      }
      return {
        total: titles.length,
        withCovers,
        missingCovers: Math.max(0, titles.length - withCovers),
      };
    }
    if (totalCount !== null && serverHasCoverCount !== null) {
      return {
        total: effectiveTotal,
        withCovers: Math.min(effectiveTotal, serverHasCoverCount),
        missingCovers: Math.max(0, effectiveTotal - serverHasCoverCount),
      };
    }
    return null;
  }, [allLoaded, titles, totalCount, serverHasCoverCount, effectiveTotal]);

  const categoryCounts = useMemo<Partial<Record<TitleType, number>>>(() => {
    if (allLoaded) {
      const counts: Partial<Record<TitleType, number>> = {
        manga: 0,
        manhwa: 0,
        manhua: 0,
        novel: 0,
        comic: 0,
      };
      for (const item of titles) {
        if (item.type) counts[item.type] = (counts[item.type] ?? 0) + 1;
      }
      return counts;
    }
    return serverTypeCounts;
  }, [allLoaded, titles, serverTypeCounts]);

  const subtitleText = useMemo(() => {
    if (loading) return 'Loading titles...';
    if (!isAdmin) {
      if (loadingAll) return 'Searching titles...';
      return 'Explore manga, manhwa, manhua, novels, and comics';
    }
    if (loadingAll) {
      return `Scanning all ${effectiveTotal.toLocaleString()} titles...`;
    }
    if (globalCoverSummary) {
      return `${globalCoverSummary.total.toLocaleString()} titles · ${globalCoverSummary.withCovers.toLocaleString()} with covers · ${globalCoverSummary.missingCovers.toLocaleString()} missing`;
    }
    return `${effectiveTotal.toLocaleString()} unique titles in your catalog`;
  }, [loading, isAdmin, loadingAll, globalCoverSummary, effectiveTotal]);

  const clearFilters = () => {
    setSearchInput('');
    setDebouncedQuery('');
    setSelectedType(null);
    setSelectedStatus(null);
    setSelectedGenres([]);
    setCoverFilter('all');
    setSortBy('newest');
  };

  return (
    <MotionPage className="pb-16">
      {/* Hero Discovery Header */}
      <section className="relative overflow-hidden mx-3 sm:mx-4 lg:mx-3 mt-2 rounded-3xl border border-[#8B5CF6]/22 bg-gradient-to-br from-[#191136]/90 via-[#0F0C20]/90 to-[#0A0A0F]/90 shadow-[0_22px_54px_-24px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.06)] hero-gradient-shift">
        {/* Animated gradient mesh & radial glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-32 left-[12%] h-80 w-[28rem] rounded-full bg-[#7C3AED]/28 blur-[100px] hero-mesh-a"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-20 right-[10%] h-72 w-96 rounded-full bg-indigo-500/22 blur-[95px] hero-mesh-b"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-28 left-1/2 h-56 w-[44rem] rounded-full bg-fuchsia-600/12 blur-[100px] hero-radial-glow"
        />
        {/* Subtle radial spotlight behind headline */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,rgba(139,92,246,0.18),transparent_55%)]"
        />

        {/* Faded anime illustration integrated cleanly into the right side */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 w-[82%] sm:w-[66%] lg:w-[54%] overflow-hidden [mask-image:linear-gradient(to_right,transparent_0%,rgba(0,0,0,0.42)_34%,rgba(0,0,0,0.92)_74%,rgba(0,0,0,0.85)_100%)] [-webkit-mask-image:linear-gradient(to_right,transparent_0%,rgba(0,0,0,0.42)_34%,rgba(0,0,0,0.92)_74%,rgba(0,0,0,0.85)_100%)]"
        >
          <img
            src="/assets/aistudio/image_5f6941c4.png"
            alt=""
            loading="eager"
            decoding="async"
            draggable={false}
            className="h-full w-full object-cover object-[54%_28%] sm:object-[52%_26%] lg:object-[50%_26%] opacity-[0.20] sm:opacity-[0.24] mix-blend-luminosity saturate-[0.7] contrast-[1.08] brightness-[0.88] select-none"
          />
          {/* Subtle violet color-integration glaze */}
          <div className="absolute inset-0 bg-gradient-to-br from-[#3B1D6E]/55 via-[#4C1D95]/32 to-[#120D24]/70 mix-blend-color" />
          <div className="absolute inset-0 bg-gradient-to-tr from-[#6D28D9]/22 via-transparent to-indigo-500/20 mix-blend-soft-light" />
        </div>

        {/* Directional readability scrims over artwork so all text & chips remain crisp */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#130D28] via-[#130D28]/68 to-[#130D28]/20 sm:via-[#110C24]/48 sm:to-transparent"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0A0A0F]/82 via-transparent to-[#191136]/42"
        />

        {/* Subtle ambient accent icons placed away from character faces */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden hidden sm:block">
          <motion.div
            animate={
              reducedMotion
                ? undefined
                : { y: [0, 7, 0], scale: [1, 1.08, 1], opacity: [0.25, 0.45, 0.25] }
            }
            transition={{ duration: 5.8, repeat: Infinity, ease: 'easeInOut', delay: 0.4 }}
            className="absolute top-8 left-[40%] text-amber-300/28"
          >
            <Star className="w-4 h-4" />
          </motion.div>
          <motion.div
            animate={
              reducedMotion
                ? undefined
                : { y: [0, -8, 0], rotate: [0, 6, 0], opacity: [0.22, 0.38, 0.22] }
            }
            transition={{ duration: 7.2, repeat: Infinity, ease: 'easeInOut', delay: 1.0 }}
            className="absolute top-12 left-[48%] text-[#C4B5FD]/30"
          >
            <Sparkles className="w-5 h-5" />
          </motion.div>
        </div>

        <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 sm:pt-10 pb-6 sm:pb-8 space-y-5 sm:space-y-6">
          <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4 sm:gap-5">
            <div className="space-y-2.5 min-w-0">
              {/* Animated Trending pill in hero corner */}
              <div className="flex flex-wrap items-center gap-2.5">
                <motion.span
                  initial={reducedMotion ? false : { opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
                  className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#7C3AED]/30 via-fuchsia-500/25 to-orange-500/25 border border-[#A78BFA]/45 px-3 py-1 text-[11px] font-semibold tracking-wide text-[#F3E8FF] trending-pill-glow whitespace-nowrap"
                >
                  <Flame className="w-3.5 h-3.5 text-orange-400" />
                  <span>Trending</span>
                </motion.span>
                {isAdmin && hasFilters && !loading && (
                  <span className="text-xs font-medium text-[#C4B5FD] tabular-nums whitespace-nowrap">
                    {filteredAndSortedTitles.length.toLocaleString()} matching
                  </span>
                )}
              </div>

              <h1 className="text-3xl sm:text-5xl lg:text-[54px] font-bold tracking-tight leading-[1.05]">
                <span className="bg-gradient-to-r from-[#FFFFFF] via-[#DDD6FE] to-[#A78BFA] bg-clip-text text-transparent">
                  Discover
                </span>
              </h1>
              <p className="text-sm sm:text-[15px] text-[#B4B6C7] tabular-nums">
                {subtitleText}
              </p>
            </div>

            {isAdmin && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setDedupeModalOpen(true)}
                  className="inline-flex items-center justify-center gap-2 min-h-[44px] sm:min-h-0 px-3.5 py-2 text-xs font-medium text-[#C4C7D4] hover:text-[#F5F5F7] glass-surface hover:border-[#8B5CF6]/55 rounded-xl transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Remove Duplicates
                </button>
                <Link
                  to="/import"
                  className="inline-flex items-center justify-center gap-2 min-h-[44px] sm:min-h-0 px-3.5 py-2 text-xs font-medium text-[#F5F5F7] glass-surface hover:border-[#8B5CF6]/55 rounded-xl transition-colors whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5 text-[#A78BFA]" />
                  Import CSV
                </Link>
                <button
                  type="button"
                  onClick={() => setManualModalOpen(true)}
                  className="inline-flex items-center justify-center gap-2 min-h-[44px] sm:min-h-0 px-4 py-2 text-xs font-semibold text-white bg-[#7C3AED] hover:bg-[#8B5CF6] rounded-xl transition-colors whitespace-nowrap cursor-pointer shadow-lg shadow-[#7C3AED]/30"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Title
                </button>
              </div>
            )}
          </div>

          {/* Quick Category Chips */}
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5 -mx-4 px-4 sm:mx-0 sm:px-0">
            {TITLE_TYPES.map((type) => {
              const active = selectedType === type;
              const count = categoryCounts[type];
              return (
                <button
                  key={type}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setSelectedType(active ? null : type);
                    scrollToCatalog();
                  }}
                  className={`group inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-xl border backdrop-blur-md transition-all duration-200 whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                    active
                      ? 'bg-[#7C3AED] border-[#A78BFA] text-white shadow-[0_8px_24px_-10px_rgba(124,58,237,0.85)]'
                      : 'bg-[#171529]/65 border-[#8B5CF6]/25 text-[#E5E7EB] hover:bg-[#231D42]/80 hover:border-[#A78BFA]/60 hover:text-white'
                  }`}
                >
                  <span>{formatTitleType(type)}</span>
                  {isAdmin && typeof count === 'number' && (
                    <span
                      className={`text-[11px] font-mono px-1.5 py-0.5 rounded-md ${
                        active
                          ? 'bg-white/20 text-white'
                          : 'bg-[#0A0A0F]/65 text-[#C4B5FD] group-hover:text-white'
                      }`}
                    >
                      {count.toLocaleString()}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {isAdmin && !loading && actionOnlyCount > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#1A1530]/80 border border-[#7C3AED]/30 px-4 py-2.5 text-xs">
              <span className="inline-flex items-center gap-2 text-[#D8D4F2]">
                <Tags className="w-3.5 h-3.5 text-[#A78BFA] shrink-0" />
                <span>
                  {actionOnlyCount} loaded title{actionOnlyCount === 1 ? ' has' : 's have'}{' '}
                  only &ldquo;Action&rdquo; assigned. Review or overwrite via CSV.
                </span>
              </span>
              <Link
                to="/import?tab=backfill"
                className="font-medium text-[#C4B5FD] hover:text-white underline underline-offset-4 whitespace-nowrap"
              >
                Open genre cleanup
              </Link>
            </div>
          )}
        </div>
      </section>

      {/* Sleek Sticky Glass Filter Toolbar */}
      <div className="sticky top-[72px] z-20 pt-3 pb-2 px-4 sm:px-6 lg:px-8 pointer-events-none">
        <div className="max-w-7xl mx-auto pointer-events-auto rounded-2xl glass-elevated border border-[#8B5CF6]/25 px-3.5 sm:px-5 py-3 space-y-3">
          {/* Primary row: Search + Sort + Clear all + Mobile Filters toggle */}
          <div className="flex items-center gap-2.5">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-[#9CA3AF] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search titles, authors, genres, or tags..."
                aria-label="Search titles by name, author, genre, or tag"
                className="w-full rounded-xl bg-[#0A0A0F]/80 border border-[#2C2B42] pl-10 pr-9 py-2 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none focus:ring-2 focus:ring-[#7C3AED]/20 transition-all"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => setSearchInput('')}
                  aria-label="Clear search"
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[#9CA3AF] hover:text-[#F5F5F7] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="hidden md:flex items-center gap-2 shrink-0">
              <label htmlFor="browse-sort" className="text-xs text-[#9CA3AF]">
                Sort
              </label>
              <select
                id="browse-sort"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortOption)}
                className="rounded-xl bg-[#0A0A0F]/80 border border-[#2C2B42] px-3 py-2 text-xs font-medium text-[#F5F5F7] focus:border-[#8B5CF6] focus:outline-none cursor-pointer"
              >
                <option value="newest">Newest</option>
                <option value="popular">Popular</option>
                <option value="az">A–Z</option>
              </select>
            </div>

            <button
              type="button"
              onClick={() => setMobileFiltersOpen((prev) => !prev)}
              className={`md:hidden inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3.5 py-2 text-xs font-medium rounded-xl border transition-colors shrink-0 cursor-pointer whitespace-nowrap ${
                mobileFiltersOpen || activeFilterCount > 0
                  ? 'bg-[#7C3AED]/25 border-[#8B5CF6]/65 text-[#F3E8FF]'
                  : 'bg-[#0A0A0F]/80 border-[#2C2B42] text-[#9CA3AF]'
              }`}
              aria-expanded={mobileFiltersOpen}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
            </button>

            {(hasFilters || sortBy !== 'newest') && (
              <button
                type="button"
                onClick={clearFilters}
                className="hidden md:inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#E9D5FF] hover:text-white bg-[#7C3AED]/15 hover:bg-[#7C3AED]/30 border border-[#8B5CF6]/35 rounded-xl transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <X className="w-3.5 h-3.5" />
                Clear all
              </button>
            )}
          </div>

          {/* Filter Chips Row */}
          <div className={`${mobileFiltersOpen ? 'block' : 'hidden'} md:block space-y-2.5 pt-2 border-t border-[#26263A]/80`}>
            <div className="flex flex-col lg:flex-row lg:flex-wrap lg:items-center gap-2.5 lg:gap-x-5 lg:gap-y-2">
              {/* Mobile sort */}
              <div className="flex md:hidden items-center justify-between gap-2">
                <span className="text-xs text-[#9CA3AF]">Sort</span>
                <select
                  aria-label="Sort catalog"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortOption)}
                  className="rounded-xl bg-[#0A0A0F]/80 border border-[#2C2B42] px-3 py-1.5 text-xs text-[#F5F5F7] focus:border-[#8B5CF6] focus:outline-none"
                >
                  <option value="newest">Newest</option>
                  <option value="popular">Popular</option>
                  <option value="az">A–Z</option>
                </select>
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                <span className="text-[11px] font-medium text-[#7B7F94] mr-1 shrink-0">
                  Type
                </span>
                {TITLE_TYPES.map((type) => {
                  const active = selectedType === type;
                  return (
                    <button
                      key={type}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setSelectedType(active ? null : type)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-lg border transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'bg-[#7C3AED] border-[#A78BFA]/80 text-white shadow-[0_4px_14px_-4px_rgba(124,58,237,0.85)]'
                          : 'bg-[#0A0A0F]/65 border-[#2C2B42] text-[#A1A5B7] hover:text-[#F5F5F7] hover:border-[#7C3AED]/50'
                      }`}
                    >
                      {formatTitleType(type)}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                <span className="text-[11px] font-medium text-[#7B7F94] mr-1 shrink-0">
                  Status
                </span>
                {PUBLICATION_STATUSES.map((status) => {
                  const active = selectedStatus === status;
                  return (
                    <button
                      key={status}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setSelectedStatus(active ? null : status)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-lg border transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'bg-[#7C3AED] border-[#A78BFA]/80 text-white shadow-[0_4px_14px_-4px_rgba(124,58,237,0.85)]'
                          : 'bg-[#0A0A0F]/65 border-[#2C2B42] text-[#A1A5B7] hover:text-[#F5F5F7] hover:border-[#7C3AED]/50'
                      }`}
                    >
                      {status}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                <span className="text-[11px] font-medium text-[#7B7F94] mr-1 shrink-0">
                  Cover
                </span>
                {(() => {
                  const hasServerCounts =
                    isAdmin &&
                    !allLoaded &&
                    totalCount !== null &&
                    serverHasCoverCount !== null &&
                    !hasFilters;
                  const chipAll = !isAdmin
                    ? null
                    : allLoaded
                      ? coverCounts.all
                      : hasServerCounts
                        ? totalCount
                        : null;
                  const chipHas = !isAdmin
                    ? null
                    : allLoaded
                      ? coverCounts.hasCover
                      : hasServerCounts
                        ? serverHasCoverCount
                        : null;
                  const chipMissing = !isAdmin
                    ? null
                    : allLoaded
                      ? coverCounts.missingCover
                      : hasServerCounts
                        ? Math.max(0, totalCount - serverHasCoverCount)
                        : null;
                  const options = isAdmin
                    ? ([
                        { key: 'all', label: 'All', count: chipAll, icon: null },
                        { key: 'has_cover', label: 'Has cover', count: chipHas, icon: ImageIcon },
                        {
                          key: 'missing_cover',
                          label: 'Missing cover',
                          count: chipMissing,
                          icon: ImageOff,
                        },
                      ] as const)
                    : ([
                        { key: 'all', label: 'All', count: null, icon: null },
                        { key: 'has_cover', label: 'Has cover', count: null, icon: ImageIcon },
                      ] as const);
                  return options.map(({ key, label, count, icon: ChipIcon }) => {
                    const active = coverFilter === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setCoverFilter(key)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border transition-all whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                          active
                            ? 'bg-[#7C3AED] border-[#A78BFA]/80 text-white shadow-[0_4px_14px_-4px_rgba(124,58,237,0.85)]'
                            : 'bg-[#0A0A0F]/65 border-[#2C2B42] text-[#A1A5B7] hover:text-[#F5F5F7] hover:border-[#7C3AED]/50'
                        }`}
                      >
                        {ChipIcon && <ChipIcon className="w-3 h-3 opacity-80" />}
                        <span>{count !== null ? `${label} (${count.toLocaleString()})` : label}</span>
                      </button>
                    );
                  });
                })()}
              </div>
            </div>

            {availableGenres.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                <span className="text-[11px] font-medium text-[#7B7F94] mr-1 shrink-0">
                  Genres (any)
                </span>
                {availableGenres.map((genre) => {
                  const active = selectedGenres.some(
                    (g) => g.toLowerCase() === genre.toLowerCase(),
                  );
                  return (
                    <button
                      key={genre}
                      type="button"
                      aria-pressed={active}
                      onClick={() => handleToggleGenre(genre)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-lg border transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'bg-[#7C3AED] border-[#A78BFA]/80 text-white shadow-[0_4px_14px_-4px_rgba(124,58,237,0.85)]'
                          : 'bg-[#0A0A0F]/65 border-[#2C2B42] text-[#C4B5FD]/85 hover:text-white hover:border-[#7C3AED]/55'
                      }`}
                    >
                      {genre}
                    </button>
                  );
                })}
              </div>
            )}

            {(hasFilters || sortBy !== 'newest') && (
              <button
                type="button"
                onClick={clearFilters}
                className="md:hidden inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#E9D5FF] bg-[#7C3AED]/20 border border-[#8B5CF6]/40 rounded-lg cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                Clear all
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Main Content Container */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-7 sm:pt-9 space-y-12">
        {/* Horizontal Discovery Shelves */}
        {showDiscoveryShelves && (() => {
          const minItems = isDefaultShelfMode ? 3 : 1;
          const popularMinItems =
            selectedType === null && popularTab === 'novel' ? 1 : minItems;
          const showNew = shelves.newAdditions.length >= minItems;
          const showTrending = shelves.trending.length >= minItems;
          const showPopular = shelves.popular.length >= popularMinItems;
          const showPopularTabBar = selectedType === null;
          const showGems = shelves.hiddenGems.length >= minItems;
          const showForYou = Boolean(user && personalizedRecs.forYou.length > 0);
          const showBecause = Boolean(user && personalizedRecs.becauseYouRead.length > 0);
          const anyShelfVisible =
            showNew || showTrending || showPopular || showPopularTabBar || showGems || showForYou || showBecause;
          if (!anyShelfVisible) return null;

          return (
            <div className="space-y-11 pb-10 border-b border-[#7C3AED]/15">
              {showNew && (
                <DiscoveryShelf
                  title="New Additions"
                  subtitle={
                    coverFilter === 'missing_cover'
                      ? 'Titles missing cover art (newest first)'
                      : selectedType === 'novel'
                        ? 'Newest novels in the catalog'
                        : 'Newest titles with covers'
                  }
                  icon={<Sparkles className="w-4 h-4" />}
                  iconBgClass="bg-violet-500/15 border-violet-400/35 text-violet-300"
                  accentGradient="from-violet-500 via-fuchsia-500 to-transparent"
                  sticker={{
                    label: '✨ Fresh',
                    className: 'bg-violet-500/15 border-violet-400/35 text-violet-200',
                  }}
                  items={shelves.newAdditions}
                  actionLabel="View all"
                  onAction={scrollToCatalog}
                />
              )}
              {showTrending && (
                <DiscoveryShelf
                  title="Trending Now"
                  subtitle="Titles with ratings or library adds in the last 7 days"
                  icon={<Flame className="w-4 h-4" />}
                  iconBgClass="bg-orange-500/15 border-orange-400/35 text-orange-300"
                  accentGradient="from-amber-400 via-orange-500 to-rose-500/0"
                  sticker={{
                    label: '🔥 Hot',
                    className: 'bg-orange-500/15 border-orange-400/35 text-orange-200',
                  }}
                  items={shelves.trending}
                  actionLabel="View all"
                  onAction={scrollToCatalog}
                />
              )}
              {(showPopular || showPopularTabBar) && (
                <div className="space-y-4">
                  {showPopularTabBar && (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="inline-flex items-center gap-1 p-1 rounded-xl glass-surface overflow-x-auto max-w-full no-scrollbar">
                        {(
                          [
                            ['all', 'All Popular'],
                            ['manga', 'Popular Manga'],
                            ['manhwa', 'Popular Manhwa'],
                            ['novel', 'Popular Novel'],
                          ] as const
                        ).map(([key, label]) => (
                          <button
                            key={key}
                            type="button"
                            onClick={() => setPopularTab(key)}
                            className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                              popularTab === key
                                ? 'bg-[#7C3AED] text-white'
                                : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {showPopular && (
                    <DiscoveryShelf
                      title={
                        selectedType !== null
                          ? `Popular ${formatTitleType(selectedType)}`
                          : popularTab === 'all'
                            ? 'Popular All-Time'
                            : popularTab === 'manga'
                              ? 'Popular Manga'
                              : popularTab === 'manhwa'
                                ? 'Popular Manhwa'
                                : 'Popular Novel'
                      }
                      subtitle="Sorted by world rating, then Shelfspace rating count, average, and library adds"
                      icon={<Trophy className="w-4 h-4" />}
                      iconBgClass="bg-amber-500/15 border-amber-400/35 text-amber-300"
                      accentGradient="from-sky-400 via-indigo-500 to-transparent"
                      sticker={{
                        label: '⭐ All-Time',
                        className: 'bg-indigo-500/15 border-indigo-400/35 text-indigo-200',
                      }}
                      items={shelves.popular}
                      actionLabel="View all"
                      onAction={() => {
                        setSortBy('popular');
                        scrollToCatalog();
                      }}
                    />
                  )}
                </div>
              )}
              {showGems && (
                <DiscoveryShelf
                  title="Hidden Gems"
                  subtitle="World rating ≥ 8.0 with ≤ 10 ratings and ≤ 10 adds, excluding Popular"
                  icon={<Gem className="w-4 h-4" />}
                  iconBgClass="bg-emerald-500/15 border-emerald-400/35 text-emerald-300"
                  accentGradient="from-emerald-400 via-teal-500 to-transparent"
                  sticker={{
                    label: '💎 Gems',
                    className: 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200',
                  }}
                  items={shelves.hiddenGems}
                  actionLabel="View all"
                  onAction={scrollToCatalog}
                />
              )}
              {showForYou && (
                <DiscoveryShelf
                  title="Recommended for You"
                  subtitle="Matched to your favorite genres, formats, and similar readers — excluding titles in your library"
                  icon={<Sparkles className="w-4 h-4" />}
                  iconBgClass="bg-fuchsia-500/15 border-fuchsia-400/35 text-fuchsia-300"
                  accentGradient="from-fuchsia-400 via-violet-500 to-transparent"
                  items={personalizedRecs.forYou.map((r) => ({
                    item: r.title,
                    reason: r.reason,
                  }))}
                />
              )}
              {showBecause &&
                personalizedRecs.becauseYouRead.map((shelf) => (
                  <DiscoveryShelf
                    key={shelf.source.id}
                    title={`Because you read ${shelf.source.title}`}
                    subtitle="Ranked by shared genres, format, and rating proximity"
                    icon={<BookOpen className="w-4 h-4" />}
                    iconBgClass="bg-indigo-500/15 border-indigo-400/35 text-indigo-300"
                    accentGradient="from-indigo-400 via-violet-500 to-transparent"
                    items={shelf.recommendations.map((r) => ({
                      item: r.title,
                      reason: r.reason,
                    }))}
                  />
                ))}
            </div>
          );
        })()}

        {/* Main Catalog Grid */}
        <div ref={catalogRef} className="scroll-mt-48 md:scroll-mt-56 space-y-5">
          {loading ? (
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3.5 sm:gap-4 lg:gap-5">
              {Array.from({ length: 12 }).map((_, idx) => (
                <SkeletonCard key={idx} />
              ))}
            </div>
          ) : loadError ? (
            <EmptyState
              icon={BookPlus}
              title="Could not load catalog"
              description={loadError}
              actions={
                <button
                  type="button"
                  onClick={() => void fetchInitialCatalog()}
                  className="px-4 py-2.5 text-sm font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] rounded-xl transition-colors cursor-pointer"
                >
                  Retry
                </button>
              }
            />
          ) : (loadingAll || loadingSortPage) && displayedTitles.length === 0 ? (
            <div className="flex items-center justify-center py-20 text-sm text-[#9CA3AF] gap-2.5">
              <Loader2 className="w-4 h-4 animate-spin text-[#8B5CF6]" />
              {loadingSortPage ? 'Sorting titles...' : 'Loading matching titles...'}
            </div>
          ) : !loadingSortPage && displayedTitles.length === 0 && !loadingAll ? (
            hasFilters ? (
              <EmptyState
                icon={Search}
                title="No matching titles"
                description="Try adjusting your search query or clearing the active filters."
                actions={
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="px-4 py-2.5 text-sm font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] rounded-xl transition-colors cursor-pointer"
                  >
                    Clear Filters
                  </button>
                }
              />
            ) : (
              <EmptyState
                icon={BookPlus}
                title={isAdmin ? 'No titles yet — import a CSV or add one manually' : 'No titles in the catalog yet'}
                description={
                  isAdmin
                    ? 'Shelfspace never auto-populates titles from external sites. Bring your own list via CSV or create your first entry.'
                    : 'Check back soon once the catalog owner publishes titles.'
                }
                actions={
                  isAdmin ? (
                    <>
                      <Link
                        to="/import"
                        className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] rounded-xl transition-colors"
                      >
                        <Upload className="w-4 h-4" />
                        Import CSV
                      </Link>
                      <button
                        type="button"
                        onClick={() => setManualModalOpen(true)}
                        className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-[#F5F5F7] glass-surface hover:border-[#8B5CF6]/55 rounded-xl transition-colors cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                        Add Manually
                      </button>
                    </>
                  ) : undefined
                }
              />
            )
          ) : (
            <>
              <SectionHeader
                title={hasFilters ? 'Filtered Results' : 'All Titles'}
                subtitle={
                  hasFilters
                    ? `Showing ${displayedTitles.length.toLocaleString()} of ${filteredAndSortedTitles.length.toLocaleString()}`
                    : `Showing ${displayedTitles.length.toLocaleString()} of ${effectiveTotal.toLocaleString()}`
                }
              />

              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3.5 sm:gap-4 lg:gap-5">
                {displayedTitles.map((item, idx) => (
                  <motion.div
                    key={item.id}
                    initial={reducedMotion ? false : { opacity: 0, y: 14 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={
                      reducedMotion
                        ? { duration: 0 }
                        : {
                            duration: 0.34,
                            delay: Math.min(idx % PAGE_SIZE, 10) * 0.035,
                            ease: [0.16, 1, 0.3, 1],
                          }
                    }
                    className="h-full"
                  >
                    <TitleCard item={item} />
                  </motion.div>
                ))}
              </div>

              {(loadingAll || loadingSortPage) && (
                <div className="mt-6 flex items-center justify-center gap-2 text-xs text-[#9CA3AF]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#8B5CF6]" />
                  {loadingSortPage ? 'Loading sorted page...' : 'Scanning catalog for matches...'}
                </div>
              )}

              <div className="pt-6 flex flex-col items-center gap-3">
                <p className="text-xs text-[#8C90A4] tabular-nums">
                  {hasFilters
                    ? `Showing ${displayedTitles.length.toLocaleString()} of ${filteredAndSortedTitles.length.toLocaleString()}`
                    : `Showing ${displayedTitles.length.toLocaleString()} of ${effectiveTotal.toLocaleString()}`}
                </p>

                {canLoadMore && (
                  <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={() => void handleLoadMore()}
                      disabled={loadingMore || loadingSortPage}
                      className="inline-flex items-center justify-center gap-2 px-6 py-2.5 text-sm font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-60 rounded-xl transition-colors cursor-pointer whitespace-nowrap shadow-lg shadow-[#7C3AED]/20"
                    >
                      {loadingMore ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          Loading...
                        </>
                      ) : (
                        'Load More'
                      )}
                    </button>

                    {isAdmin && !allLoaded && !needsFullCollection && !isUsingAltSortPagination && (
                      <button
                        type="button"
                        onClick={() => {
                          void ensureAllLoaded().then(() =>
                            setVisibleLimit(Number.MAX_SAFE_INTEGER),
                          );
                        }}
                        disabled={loadingAll || loadingMore}
                        className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium text-[#F5F5F7] glass-surface hover:border-[#8B5CF6]/55 disabled:opacity-60 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {loadingAll
                          ? 'Loading all...'
                          : `Show All (${effectiveTotal.toLocaleString()})`}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {isAdmin && (
        <>
          <ManualAddModal
            open={manualModalOpen}
            onClose={() => setManualModalOpen(false)}
            onCreated={(created) => {
              setTitles((prev) => [created, ...prev]);
              setTotalCount((prev) => (prev !== null ? prev + 1 : 1));
            }}
          />

          <DedupeModal
            open={dedupeModalOpen}
            onClose={() => setDedupeModalOpen(false)}
            onComplete={() => {
              void fetchInitialCatalog();
            }}
          />
        </>
      )}
    </MotionPage>
  );
}
