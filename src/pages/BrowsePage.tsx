import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  BookPlus,
  Loader2,
  Plus,
  Search,
  SlidersHorizontal,
  Tags,
  Trash2,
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
  getTotalTitlesCount,
  listAllRemainingTitles,
  listRatingsByUser,
  listRecentRatings,
  listTitlesPage,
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
  ADMIN_EMAIL,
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

const PAGE_SIZE = 24;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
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
  return typeof item.cover_url === 'string' && item.cover_url.trim().length > 0;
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
  const [searchParams, setSearchParams] = useSearchParams();
  const catalogRef = useRef<HTMLDivElement>(null);

  const isAdmin = Boolean(user?.emailVerified && user.email === ADMIN_EMAIL);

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
  const [hasMore, setHasMore] = useState(false);
  const [allLoaded, setAllLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadingAll, setLoadingAll] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);

  const cursorRef = useRef<QueryDocumentSnapshot<DocumentData> | null>(null);
  const loadingAllPromiseRef = useRef<Promise<void> | null>(null);

  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [dedupeModalOpen, setDedupeModalOpen] = useState(false);

  const activeFilterCount =
    (selectedType ? 1 : 0) +
    (selectedStatus ? 1 : 0) +
    (coverFilter !== 'all' ? 1 : 0) +
    selectedGenres.length;
  const hasFilters = Boolean(debouncedQuery || activeFilterCount > 0);
  const needsFullCollection = hasFilters || sortBy !== 'newest';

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

  // Debounce search input by 300ms
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim().toLowerCase());
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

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
    setAllLoaded(false);
    setVisibleLimit(PAGE_SIZE);
    try {
      const [count, withCoverCount, firstPage, statsRows, recentRatingRows, topWorldRated] =
        await Promise.all([
          getTotalTitlesCount(),
          getTitlesWithCoverCount(),
          listTitlesPage(PAGE_SIZE, null),
          listTitleStats().catch(() => [] as TitleStatsRecord[]),
          listRecentRatings(7).catch(() => [] as RatingRecord[]),
          listTopWorldRatedTitles(250).catch(() => [] as TitleRecord[]),
        ]);
      setTotalCount(count);
      setServerHasCoverCount(withCoverCount >= 0 ? Math.min(count, withCoverCount) : null);
      setTitles(firstPage.items);
      setTitleStats(statsRows);
      setRecentRatings(recentRatingRows);
      cursorRef.current = firstPage.lastDoc;
      setHasMore(firstPage.hasMore);
      if (!firstPage.hasMore) {
        setAllLoaded(true);
        setTotalCount(firstPage.items.length);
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
      ).slice(0, 60);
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
  }, [showToast]);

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

  // 4 Distinct Discovery Shelves driven by world rating & real 7-day activity
  const shelves = useMemo(() => {
    if (shelfPool.length === 0) {
      return {
        newAdditions: [] as ShelfEntry[],
        trending: [] as ShelfEntry[],
        popular: [] as ShelfEntry[],
        hiddenGems: [] as ShelfEntry[],
      };
    }

    // 1. New Additions = created_at DESC (unchanged)
    const newAdditionsSorted = [...titles]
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
    const ratedGlobalPool = shelfPool.filter(hasWorldRating);
    const globalPopularSource = ratedGlobalPool.length >= 10 ? ratedGlobalPool : shelfPool;
    const globalPopularSorted = [...globalPopularSource].sort(comparePopular).slice(0, 10);
    const globalPopularIds = new Set(globalPopularSorted.map((t) => t.id));

    const popularFilteredPool =
      popularTab === 'all'
        ? shelfPool
        : shelfPool.filter((t) => t.type === popularTab);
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
    const trendingSorted = shelfPool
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
    const hiddenGemsSorted = shelfPool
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
  }, [titles, shelfPool, activityMap, recentRatingsCountMap, popularTab, comparePopular]);

  const personalizedRecs = useMemo(() => {
    if (!user || libraryEntries.length === 0 || shelfPool.length === 0) {
      return { forYou: [], becauseYouRead: [] };
    }
    return buildPersonalizedRecommendations({
      catalog: shelfPool,
      libraryEntries,
      userRatings,
      communityRatings,
      userId: user.uid,
      limitCount: 10,
    });
  }, [user, libraryEntries, shelfPool, userRatings, communityRatings]);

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
    if (needsFullCollection || allLoaded || nextLimit <= titles.length) {
      setVisibleLimit(nextLimit);
      return;
    }

    setLoadingMore(true);
    try {
      const page = await listTitlesPage(PAGE_SIZE, cursorRef.current);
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

  const displayedTitles = useMemo(
    () => filteredAndSortedTitles.slice(0, visibleLimit),
    [filteredAndSortedTitles, visibleLimit],
  );

  const canLoadMore = needsFullCollection
    ? displayedTitles.length < filteredAndSortedTitles.length
    : hasMore || displayedTitles.length < filteredAndSortedTitles.length;

  const effectiveTotal = allLoaded
    ? titles.length
    : Math.max(totalCount ?? 0, titles.length);

  const subtitleText = useMemo(() => {
    if (loading) return 'Loading titles...';
    if (loadingAll) {
      return `Scanning all ${effectiveTotal.toLocaleString()} titles...`;
    }
    if (hasFilters) {
      return `${filteredAndSortedTitles.length.toLocaleString()} matching · ${effectiveTotal.toLocaleString()} total`;
    }
    return `${effectiveTotal.toLocaleString()} unique titles in your catalog`;
  }, [loading, loadingAll, hasFilters, filteredAndSortedTitles.length, effectiveTotal]);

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
      <div className="relative overflow-hidden border-b border-[#7C3AED]/15 bg-gradient-to-b from-[#17122B]/80 via-[#0F0E18] to-[#0A0A0F]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 left-1/4 h-72 w-96 rounded-full bg-[#7C3AED]/20 blur-3xl hero-mesh-a"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-16 right-1/4 h-64 w-80 rounded-full bg-indigo-500/15 blur-3xl hero-mesh-b"
        />
        <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-7 pb-6">
          <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
            <div>
              <h1 className="text-2xl sm:text-4xl font-semibold tracking-tight text-[#F5F5F7]">
                Discover
              </h1>
              <p className="text-sm text-[#9CA3AF] mt-1 tabular-nums">{subtitleText}</p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {user && (
                <button
                  type="button"
                  onClick={() => setDedupeModalOpen(true)}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#9CA3AF] hover:text-[#F5F5F7] glass-surface hover:border-[#8B5CF6]/50 rounded-xl transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Remove Duplicates
                </button>
              )}
              <Link
                to="/import"
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#F5F5F7] glass-surface hover:border-[#8B5CF6]/50 rounded-xl transition-colors whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5 text-[#A78BFA]" />
                Import CSV
              </Link>
              <button
                type="button"
                onClick={() => setManualModalOpen(true)}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] rounded-xl transition-colors whitespace-nowrap cursor-pointer shadow-lg shadow-[#7C3AED]/25"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Title
              </button>
            </div>
          </div>

          {isAdmin && !loading && actionOnlyCount > 0 && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#1A1530]/75 border border-[#7C3AED]/30 px-4 py-2.5 text-xs">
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
      </div>

      {/* Sticky Visible Filter Bar */}
      <div className="sticky top-14 md:top-16 z-30 glass-elevated border-x-0 border-t-0 border-b border-[#7C3AED]/20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3 space-y-3">
          {/* Primary row: Search + Sort + Mobile Filters toggle */}
          <div className="flex items-center gap-2.5">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-[#9CA3AF] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search titles, authors, genres, or tags..."
                aria-label="Search titles by name, author, genre, or tag"
                className="w-full rounded-xl bg-[#0A0A0F]/85 border border-[#26263A] pl-10 pr-9 py-2 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none"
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
                className="rounded-xl bg-[#0A0A0F]/85 border border-[#26263A] px-3 py-2 text-xs font-medium text-[#F5F5F7] focus:border-[#8B5CF6] focus:outline-none cursor-pointer"
              >
                <option value="newest">Newest</option>
                <option value="popular">Popular</option>
                <option value="az">A–Z</option>
              </select>
            </div>

            <button
              type="button"
              onClick={() => setMobileFiltersOpen((prev) => !prev)}
              className={`md:hidden inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-xl border transition-colors shrink-0 cursor-pointer ${
                mobileFiltersOpen || activeFilterCount > 0
                  ? 'bg-[#7C3AED]/20 border-[#8B5CF6]/60 text-[#E9D5FF]'
                  : 'bg-[#0A0A0F]/85 border-[#26263A] text-[#9CA3AF]'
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
                className="hidden md:inline-flex items-center gap-1 text-xs text-[#9CA3AF] hover:text-[#F5F5F7] underline underline-offset-4 cursor-pointer whitespace-nowrap shrink-0"
              >
                Reset
              </button>
            )}
          </div>

          {/* Filter Chips Row */}
          <div className={`${mobileFiltersOpen ? 'block' : 'hidden'} md:block space-y-2.5`}>
            <div className="flex flex-col lg:flex-row lg:flex-wrap lg:items-center gap-2.5 lg:gap-5">
              {/* Mobile sort */}
              <div className="flex md:hidden items-center justify-between gap-2">
                <span className="text-xs text-[#9CA3AF]">Sort</span>
                <select
                  aria-label="Sort catalog"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortOption)}
                  className="rounded-xl bg-[#0A0A0F]/85 border border-[#26263A] px-3 py-1.5 text-xs text-[#F5F5F7] focus:border-[#8B5CF6] focus:outline-none"
                >
                  <option value="newest">Newest</option>
                  <option value="popular">Popular</option>
                  <option value="az">A–Z</option>
                </select>
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                <span className="text-[11px] font-medium text-[#6B7280] mr-1 shrink-0">
                  Type
                </span>
                {TITLE_TYPES.map((type) => {
                  const active = selectedType === type;
                  return (
                    <button
                      key={type}
                      type="button"
                      onClick={() => setSelectedType(active ? null : type)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'bg-[#7C3AED] border-[#7C3AED] text-white'
                          : 'bg-[#0A0A0F]/70 border-[#26263A] text-[#9CA3AF] hover:text-[#F5F5F7] hover:border-[#7C3AED]/45'
                      }`}
                    >
                      {formatTitleType(type)}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                <span className="text-[11px] font-medium text-[#6B7280] mr-1 shrink-0">
                  Status
                </span>
                {PUBLICATION_STATUSES.map((status) => {
                  const active = selectedStatus === status;
                  return (
                    <button
                      key={status}
                      type="button"
                      onClick={() => setSelectedStatus(active ? null : status)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'bg-[#7C3AED] border-[#7C3AED] text-white'
                          : 'bg-[#0A0A0F]/70 border-[#26263A] text-[#9CA3AF] hover:text-[#F5F5F7] hover:border-[#7C3AED]/45'
                      }`}
                    >
                      {status}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                <span className="text-[11px] font-medium text-[#6B7280] mr-1 shrink-0">
                  Cover
                </span>
                {(() => {
                  const hasServerCounts =
                    !allLoaded &&
                    totalCount !== null &&
                    serverHasCoverCount !== null &&
                    !hasFilters;
                  const chipAll = allLoaded
                    ? coverCounts.all
                    : hasServerCounts
                      ? totalCount
                      : null;
                  const chipHas = allLoaded
                    ? coverCounts.hasCover
                    : hasServerCounts
                      ? serverHasCoverCount
                      : null;
                  const chipMissing = allLoaded
                    ? coverCounts.missingCover
                    : hasServerCounts
                      ? Math.max(0, totalCount - serverHasCoverCount)
                      : null;
                  return (
                    [
                      { key: 'all', label: 'All', count: chipAll },
                      { key: 'has_cover', label: 'Has cover', count: chipHas },
                      { key: 'missing_cover', label: 'Missing cover', count: chipMissing },
                    ] as const
                  ).map(({ key, label, count }) => {
                    const active = coverFilter === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setCoverFilter(key)}
                        className={`px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                          active
                            ? 'bg-[#7C3AED] border-[#7C3AED] text-white'
                            : 'bg-[#0A0A0F]/70 border-[#26263A] text-[#9CA3AF] hover:text-[#F5F5F7] hover:border-[#7C3AED]/45'
                        }`}
                      >
                        {count !== null ? `${label} (${count.toLocaleString()})` : label}
                      </button>
                    );
                  });
                })()}
              </div>
            </div>

            {availableGenres.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                <span className="text-[11px] font-medium text-[#6B7280] mr-1 shrink-0">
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
                      onClick={() => handleToggleGenre(genre)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'bg-[#7C3AED] border-[#7C3AED] text-white'
                          : 'bg-[#0A0A0F]/70 border-[#26263A] text-[#C4B5FD]/85 hover:text-white hover:border-[#7C3AED]/50'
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
                className="md:hidden text-xs text-[#A78BFA] hover:text-[#C4B5FD] underline underline-offset-4 cursor-pointer"
              >
                Reset all filters
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Main Content Container */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-8 sm:pt-10 space-y-12">
        {/* Horizontal Discovery Shelves (unfiltered view) */}
        {!loading && !hasFilters && sortBy === 'newest' && titles.length > 0 && (
          <div className="space-y-11 pb-10 border-b border-[#7C3AED]/15">
            <DiscoveryShelf
              title="New Additions"
              subtitle="Sorted by created date (newest first)"
              items={shelves.newAdditions}
              actionLabel="Browse all"
              onAction={scrollToCatalog}
            />
            <DiscoveryShelf
              title="Trending Now"
              subtitle="Titles with ratings or library adds in the last 7 days"
              items={shelves.trending}
              emptyMessage="Not enough activity yet"
              emptySubtext="Titles rated or added to libraries over the past 7 days will appear here."
            />
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1 p-1 rounded-xl glass-surface">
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
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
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
              <DiscoveryShelf
                title={
                  popularTab === 'all'
                    ? 'Popular All-Time'
                    : popularTab === 'manga'
                      ? 'Popular Manga'
                      : popularTab === 'manhwa'
                        ? 'Popular Manhwa'
                        : 'Popular Novel'
                }
                subtitle="Sorted by world rating, then ReadSpace rating count, average, and library adds"
                items={shelves.popular}
                emptyMessage="No matching titles in this format yet"
                actionLabel="Sort popular"
                onAction={() => {
                  setSortBy('popular');
                  scrollToCatalog();
                }}
              />
            </div>
            <DiscoveryShelf
              title="Hidden Gems"
              subtitle="World rating ≥ 8.0 with ≤ 10 ratings and ≤ 10 adds, excluding Popular"
              items={shelves.hiddenGems}
              emptyMessage="No hidden gems yet"
              emptySubtext="Titles with a world rating of 8.0+ and few or no community ratings appear here once outside Popular."
            />
            {user && personalizedRecs.forYou.length > 0 && (
              <DiscoveryShelf
                title="Recommended for You"
                subtitle="Matched to your favorite genres, formats, and similar readers — excluding titles in your library"
                items={personalizedRecs.forYou.map((r) => ({
                  item: r.title,
                  reason: r.reason,
                }))}
              />
            )}
            {user &&
              personalizedRecs.becauseYouRead.map((shelf) => (
                <DiscoveryShelf
                  key={shelf.source.id}
                  title={`Because you read ${shelf.source.title}`}
                  subtitle="Ranked by shared genres, format, and rating proximity"
                  items={shelf.recommendations.map((r) => ({
                    item: r.title,
                    reason: r.reason,
                  }))}
                />
              ))}
          </div>
        )}

        {/* Main Catalog Grid */}
        <div ref={catalogRef} className="scroll-mt-40 space-y-5">
          {loading ? (
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4 sm:gap-5">
              {Array.from({ length: 10 }).map((_, idx) => (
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
          ) : loadingAll && displayedTitles.length === 0 ? (
            <div className="flex items-center justify-center py-20 text-sm text-[#9CA3AF] gap-2.5">
              <Loader2 className="w-4 h-4 animate-spin text-[#8B5CF6]" />
              Loading full catalog...
            </div>
          ) : filteredAndSortedTitles.length === 0 && !loadingAll ? (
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
                title="No titles yet — import a CSV or add one manually"
                description="ReadSpace never auto-populates titles from external sites. Bring your own list via CSV or create your first entry."
                actions={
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
                }
              />
            )
          ) : (
            <>
              <SectionHeader
                title={hasFilters ? 'Filtered Results' : 'All Titles'}
                subtitle={`Showing ${displayedTitles.length.toLocaleString()} of ${(hasFilters ? filteredAndSortedTitles.length : effectiveTotal).toLocaleString()} titles`}
              />

              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4 sm:gap-5">
                {displayedTitles.map((item) => (
                  <TitleCard key={item.id} item={item} />
                ))}
              </div>

              {loadingAll && (
                <div className="mt-6 flex items-center justify-center gap-2 text-xs text-[#9CA3AF]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#8B5CF6]" />
                  Scanning full collection...
                </div>
              )}

              {canLoadMore && (
                <div className="pt-6 flex flex-col sm:flex-row items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => void handleLoadMore()}
                    disabled={loadingMore}
                    className="inline-flex items-center justify-center gap-2 px-6 py-2.5 text-sm font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-60 rounded-xl transition-colors cursor-pointer whitespace-nowrap shadow-lg shadow-[#7C3AED]/20"
                  >
                    {loadingMore ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Loading...
                      </>
                    ) : (
                      `Load More (${PAGE_SIZE})`
                    )}
                  </button>

                  {!allLoaded && !needsFullCollection && (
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
            </>
          )}
        </div>
      </div>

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
    </MotionPage>
  );
}
