import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, Compass, LayoutGrid, List, Loader2, Rows3 } from 'lucide-react';
import { MotionPage } from '../components/MotionPage';
import { CoverImage } from '../components/CoverImage';
import { ProgressBar } from '../components/ProgressBar';
import { SkeletonCard } from '../components/SkeletonCard';
import { EmptyState } from '../components/EmptyState';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  getTitlesByIdsBatch,
  listUserLibrary,
  logActivity,
  updateLibraryEntry,
  updateProfile,
} from '../lib/data';
import { checkAndAwardBadges, recomputeUserChallengesProgress } from '../lib/social3c';
import { extractFriendlyError } from '../lib/firebase';
import {
  READING_STATUSES,
  type LibraryEntryRecord,
  type LibraryLayout,
  type ReadingStatus,
  type TitleRecord,
} from '../types/readspace';

type LibraryTab = 'All' | ReadingStatus;
const TABS: LibraryTab[] = ['All', ...READING_STATUSES];
const PAGE_SIZE = 36;

export function LibraryPage() {
  const { user, profile, setProfileLocal } = useAuth();
  const { showToast } = useToast();

  const [entries, setEntries] = useState<LibraryEntryRecord[]>([]);
  const [liveTitles, setLiveTitles] = useState<Record<string, TitleRecord>>({});
  const [loading, setLoading] = useState(true);
  const [loadingMoreTitles, setLoadingMoreTitles] = useState(false);
  const [hydratingInitial, setHydratingInitial] = useState(false);
  const [activeTab, setActiveTab] = useState<LibraryTab>('All');
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);
  const [layout, setLayout] = useState<LibraryLayout>(profile?.libraryLayout ?? 'grid');

  // Track which title docs were fetched fresh in the current mount so navigating back always refreshes
  const fetchedTitleIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (profile?.libraryLayout) {
      setLayout(profile.libraryLayout);
    }
  }, [profile?.libraryLayout]);

  // Reset pagination to first 36 when changing tab
  useEffect(() => {
    setVisibleLimit(PAGE_SIZE);
  }, [activeTab]);

  const hydrateTitleDocs = useCallback(async (titleIds: string[], isInitial = false) => {
    const missing = Array.from(new Set(titleIds)).filter(
      (id) => id && !fetchedTitleIdsRef.current.has(id),
    );
    if (missing.length === 0) return;

    for (const id of missing) {
      fetchedTitleIdsRef.current.add(id);
    }

    if (isInitial) setHydratingInitial(true);
    else setLoadingMoreTitles(true);

    try {
      const merged: TitleRecord[] = [];
      // Fetch in chunks of 36 to stay within getTitlesByIdsBatch's 60-doc cap
      for (let i = 0; i < missing.length; i += PAGE_SIZE) {
        const chunk = missing.slice(i, i + PAGE_SIZE);
        const docs = await getTitlesByIdsBatch(chunk).catch(() => [] as TitleRecord[]);
        merged.push(...docs);
      }
      if (merged.length > 0) {
        setLiveTitles((prev) => {
          const next = { ...prev };
          for (const doc of merged) {
            next[doc.id] = doc;
          }
          return next;
        });
      }
    } finally {
      if (isInitial) setHydratingInitial(false);
      else setLoadingMoreTitles(false);
    }
  }, []);

  const fetchLibrary = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    fetchedTitleIdsRef.current.clear();
    setLiveTitles({});
    setVisibleLimit(PAGE_SIZE);
    try {
      const data = await listUserLibrary(user.uid);
      setEntries(data);
      // Immediately fetch fresh title documents for the first 36 entries so covers are never stale
      const initialIds = data.slice(0, PAGE_SIZE).map((item) => item.title_id);
      if (initialIds.length > 0) {
        await hydrateTitleDocs(initialIds, true);
      }
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not load your library.'), 'error');
    } finally {
      setLoading(false);
    }
  }, [user, hydrateTitleDocs, showToast]);

  useEffect(() => {
    void fetchLibrary();
  }, [fetchLibrary]);

  const handleLayoutChange = async (next: LibraryLayout) => {
    setLayout(next);
    if (!user || !profile) return;
    try {
      await updateProfile(user.uid, { libraryLayout: next });
      setProfileLocal({ ...profile, libraryLayout: next });
    } catch {
      // Keep local toggle smooth even if network save fails transiently
    }
  };

  const counts = useMemo(() => {
    const map: Record<LibraryTab, number> = {
      All: entries.length,
      Reading: 0,
      Completed: 0,
      'Plan to Read': 0,
      'On Hold': 0,
      Dropped: 0,
    };
    for (const item of entries) {
      map[item.reading_status] += 1;
    }
    return map;
  }, [entries]);

  const filteredEntries = useMemo(() => {
    if (activeTab === 'All') return entries;
    return entries.filter((item) => item.reading_status === activeTab);
  }, [entries, activeTab]);

  const visibleEntries = useMemo(
    () => filteredEntries.slice(0, visibleLimit),
    [filteredEntries, visibleLimit],
  );

  // Lazily hydrate fresh title docs for any newly revealed entries (e.g. tab switch or Load More)
  useEffect(() => {
    if (loading || visibleEntries.length === 0) return;
    const unhydrated = visibleEntries
      .map((item) => item.title_id)
      .filter((id) => id && !fetchedTitleIdsRef.current.has(id));
    if (unhydrated.length > 0) {
      void hydrateTitleDocs(unhydrated, false);
    }
  }, [loading, visibleEntries, hydrateTitleDocs]);

  const getDisplayData = useCallback(
    (entry: LibraryEntryRecord) => {
      const live = liveTitles[entry.title_id];
      return {
        titleName: live?.title || entry.title_name,
        coverUrl: live ? live.cover_url : entry.title_cover_url,
        author: live?.author ?? null,
        type: live?.type ?? null,
      };
    },
    [liveTitles],
  );

  const handleLoadMore = () => {
    setVisibleLimit((prev) => prev + PAGE_SIZE);
  };

  const handleQuickStatus = async (entry: LibraryEntryRecord, nextStatus: ReadingStatus) => {
    if (!user || nextStatus === entry.reading_status) return;
    const display = getDisplayData(entry);
    const prev = entries;
    setEntries((curr) =>
      curr.map((item) =>
        item.id === entry.id ? { ...item, reading_status: nextStatus } : item,
      ),
    );
    try {
      await updateLibraryEntry(user.uid, entry.title_id, { reading_status: nextStatus });
      void logActivity({
        userId: user.uid,
        type: nextStatus === 'Completed' ? 'completed' : 'status_changed',
        titleId: entry.title_id,
        titleName: display.titleName,
        titleCoverUrl: display.coverUrl,
        metadata: { fromStatus: entry.reading_status, toStatus: nextStatus },
      });
      void recomputeUserChallengesProgress(user.uid, user.displayName || 'A reader');
      void checkAndAwardBadges(user.uid);
      showToast(`Moved "${display.titleName}" to ${nextStatus}.`);
    } catch (err) {
      setEntries(prev);
      showToast(extractFriendlyError(err, 'Could not update reading status.'), 'error');
    }
  };

  const canLoadMore = visibleEntries.length < filteredEntries.length;

  return (
    <MotionPage className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#F5F5F7]">
            My Library
          </h1>
          <p className="text-sm text-[#9CA3AF] mt-1 tabular-nums">
            {loading ? 'Loading shelf...' : `${entries.length} titles tracked`}
          </p>
        </div>

        {/* Inline Layout Switcher */}
        <div
          className="inline-flex rounded-xl bg-[#14141F] border border-[#26263A] p-1"
          role="group"
          aria-label="Library layout"
        >
          {(
            [
              { id: 'grid', label: 'Grid', icon: LayoutGrid },
              { id: 'compact', label: 'Compact', icon: Rows3 },
              { id: 'list', label: 'List', icon: List },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => void handleLayoutChange(id)}
              title={`${label} view`}
              className={`inline-flex items-center gap-1.5 min-h-[38px] sm:min-h-0 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                layout === id
                  ? 'accent-bg text-white'
                  : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Status Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-2 mb-8">
        {TABS.map((tab) => {
          const active = activeTab === tab;
          return (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveTab(tab)}
              className={`inline-flex items-center gap-2 min-h-[40px] sm:min-h-0 px-3.5 py-2 text-xs font-medium rounded-xl border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'accent-bg border-transparent text-white'
                  : 'bg-[#14141F] border-[#26263A] text-[#9CA3AF] hover:text-[#F5F5F7] hover:border-[#3B3B56]'
              }`}
            >
              <span>{tab}</span>
              <span
                className={`font-mono text-[11px] tabular-nums ${
                  active ? 'text-white/80' : 'text-[#6B7280]'
                }`}
              >
                {counts[tab]}
              </span>
            </button>
          );
        })}
      </div>

      {/* Content */}
      {loading || hydratingInitial ? (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3.5 sm:gap-4 lg:gap-5">
          {Array.from({ length: 6 }).map((_, idx) => (
            <SkeletonCard key={idx} />
          ))}
        </div>
      ) : visibleEntries.length === 0 ? (
        <EmptyState
          icon={BookOpen}
          title={
            activeTab === 'All'
              ? 'Your library is empty'
              : `No titles in ${activeTab}`
          }
          description={
            activeTab === 'All'
              ? 'Browse your catalog to start tracking chapters and reading progress.'
              : `Move a title to ${activeTab} or explore your catalog to add more.`
          }
          actions={
            <Link
              to="/browse"
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white accent-bg rounded-xl hover:opacity-95 transition-opacity"
            >
              <Compass className="w-4 h-4" />
              Browse Catalog
            </Link>
          }
        />
      ) : layout === 'list' ? (
        <div className="space-y-2.5">
          {visibleEntries.map((entry) => {
            const display = getDisplayData(entry);
            return (
              <div
                key={entry.id}
                className="rounded-2xl bg-[#14141F] border border-[#26263A] hover:border-[var(--accent)]/45 p-3 sm:p-4 flex items-center gap-4 transition-colors"
              >
                <Link
                  to={`/titles/${entry.title_id}`}
                  className="w-12 sm:w-14 shrink-0 rounded-lg overflow-hidden border border-[#26263A]"
                >
                  <CoverImage
                    src={display.coverUrl}
                    title={display.titleName}
                    author={display.author}
                    type={display.type}
                    size="sm"
                  />
                </Link>

                <div className="flex-1 min-w-0 grid grid-cols-1 sm:grid-cols-12 gap-2.5 sm:gap-4 items-center">
                  <div className="sm:col-span-5 min-w-0">
                    <Link
                      to={`/titles/${entry.title_id}`}
                      className="text-sm font-semibold text-[#F5F5F7] hover:text-[var(--accent-hover)] line-clamp-1 transition-colors"
                    >
                      {display.titleName}
                    </Link>
                    <p className="text-[11px] font-mono text-[#9CA3AF] mt-0.5 tabular-nums">
                      Ch {entry.current_chapter}
                      {entry.total_chapters ? ` / ${entry.total_chapters}` : ''}
                    </p>
                  </div>

                  <div className="sm:col-span-4">
                    <ProgressBar
                      current={entry.current_chapter}
                      total={entry.total_chapters}
                    />
                  </div>

                  <div className="sm:col-span-3">
                    <select
                      aria-label={`Change reading status for ${display.titleName}`}
                      value={entry.reading_status}
                      onChange={(e) =>
                        void handleQuickStatus(entry, e.target.value as ReadingStatus)
                      }
                      className="w-full rounded-lg bg-[#0A0A0F] border border-[#26263A] px-2.5 py-1.5 text-xs text-[#F5F5F7] focus:border-[var(--accent)] focus:outline-none cursor-pointer"
                    >
                      {READING_STATUSES.map((status) => (
                        <option key={status} value={status}>
                          {status}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : layout === 'compact' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {visibleEntries.map((entry) => {
            const display = getDisplayData(entry);
            return (
              <div
                key={entry.id}
                className="rounded-2xl bg-[#14141F] border border-[#26263A] hover:border-[var(--accent)]/45 p-3 flex gap-3 items-stretch transition-colors"
              >
                <Link
                  to={`/titles/${entry.title_id}`}
                  className="w-16 shrink-0 rounded-xl overflow-hidden border border-[#26263A]"
                >
                  <CoverImage
                    src={display.coverUrl}
                    title={display.titleName}
                    author={display.author}
                    type={display.type}
                    size="sm"
                  />
                </Link>
                <div className="flex-1 min-w-0 flex flex-col justify-between gap-2">
                  <Link
                    to={`/titles/${entry.title_id}`}
                    className="text-sm font-semibold text-[#F5F5F7] hover:text-[var(--accent-hover)] line-clamp-1 leading-snug transition-colors"
                  >
                    {display.titleName}
                  </Link>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-[#9CA3AF]">
                      <span>Progress</span>
                      <span className="text-[#F5F5F7]">
                        {entry.current_chapter}
                        {entry.total_chapters ? ` / ${entry.total_chapters}` : ''}
                      </span>
                    </div>
                    <ProgressBar
                      current={entry.current_chapter}
                      total={entry.total_chapters}
                    />
                  </div>
                  <select
                    aria-label={`Change reading status for ${display.titleName}`}
                    value={entry.reading_status}
                    onChange={(e) =>
                      void handleQuickStatus(entry, e.target.value as ReadingStatus)
                    }
                    className="w-full rounded-lg bg-[#0A0A0F] border border-[#26263A] px-2 py-1 text-[11px] text-[#F5F5F7] focus:border-[var(--accent)] focus:outline-none cursor-pointer"
                  >
                    {READING_STATUSES.map((status) => (
                      <option key={status} value={status}>
                        {status}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3.5 sm:gap-4 lg:gap-5">
          {visibleEntries.map((entry) => {
            const display = getDisplayData(entry);
            return (
              <div
                key={entry.id}
                className="flex flex-col rounded-2xl bg-[#14141F] border border-[#26263A] overflow-hidden hover:border-[var(--accent)]/45 transition-colors"
              >
                <Link
                  to={`/titles/${entry.title_id}`}
                  className="block overflow-hidden focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                >
                  <CoverImage
                    src={display.coverUrl}
                    title={display.titleName}
                    author={display.author}
                    type={display.type}
                    imgClassName="transition-transform duration-300 ease-out hover:scale-[1.03]"
                  />
                </Link>

                <div className="p-3.5 flex flex-col gap-3 flex-1">
                  <Link
                    to={`/titles/${entry.title_id}`}
                    className="text-sm font-semibold text-[#F5F5F7] hover:text-[var(--accent-hover)] line-clamp-1 leading-snug transition-colors"
                  >
                    {display.titleName}
                  </Link>

                  <div className="space-y-1.5 mt-auto">
                    <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[#9CA3AF]">
                      <span>Chapters</span>
                      <span className="text-[#F5F5F7]">
                        {entry.current_chapter}
                        {entry.total_chapters ? ` / ${entry.total_chapters}` : ''}
                      </span>
                    </div>
                    <ProgressBar
                      current={entry.current_chapter}
                      total={entry.total_chapters}
                    />
                  </div>

                  <select
                    aria-label={`Change reading status for ${display.titleName}`}
                    value={entry.reading_status}
                    onChange={(e) =>
                      void handleQuickStatus(entry, e.target.value as ReadingStatus)
                    }
                    className="w-full rounded-lg bg-[#0A0A0F] border border-[#26263A] px-2.5 py-1.5 text-xs text-[#F5F5F7] focus:border-[var(--accent)] focus:outline-none cursor-pointer"
                  >
                    {READING_STATUSES.map((status) => (
                      <option key={status} value={status}>
                        {status}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Subtle count & Load More pagination */}
      {!loading && !hydratingInitial && filteredEntries.length > 0 && (
        <div className="pt-8 flex flex-col items-center gap-3">
          <p className="text-xs text-[#8C90A4] tabular-nums">
            Showing {visibleEntries.length.toLocaleString()} of{' '}
            {filteredEntries.length.toLocaleString()}
          </p>
          {canLoadMore && (
            <button
              type="button"
              onClick={handleLoadMore}
              disabled={loadingMoreTitles}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-6 py-2.5 text-sm font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-60 rounded-xl transition-colors cursor-pointer shadow-lg shadow-[#7C3AED]/20"
            >
              {loadingMoreTitles ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Loading...
                </>
              ) : (
                'Load More'
              )}
            </button>
          )}
        </div>
      )}
    </MotionPage>
  );
}
