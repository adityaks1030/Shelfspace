import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, Compass, LayoutGrid, List, Rows3 } from 'lucide-react';
import { MotionPage } from '../components/MotionPage';
import { CoverImage } from '../components/CoverImage';
import { ProgressBar } from '../components/ProgressBar';
import { SkeletonCard } from '../components/SkeletonCard';
import { EmptyState } from '../components/EmptyState';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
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
} from '../types/readspace';

type LibraryTab = 'All' | ReadingStatus;
const TABS: LibraryTab[] = ['All', ...READING_STATUSES];

export function LibraryPage() {
  const { user, profile, setProfileLocal } = useAuth();
  const { showToast } = useToast();

  const [entries, setEntries] = useState<LibraryEntryRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<LibraryTab>('All');
  const [layout, setLayout] = useState<LibraryLayout>(profile?.libraryLayout ?? 'grid');

  useEffect(() => {
    if (profile?.libraryLayout) {
      setLayout(profile.libraryLayout);
    }
  }, [profile?.libraryLayout]);

  const fetchLibrary = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const data = await listUserLibrary(user.uid);
      setEntries(data);
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not load your library.'), 'error');
    } finally {
      setLoading(false);
    }
  }, [user, showToast]);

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

  const visibleEntries = useMemo(() => {
    if (activeTab === 'All') return entries;
    return entries.filter((item) => item.reading_status === activeTab);
  }, [entries, activeTab]);

  const handleQuickStatus = async (entry: LibraryEntryRecord, nextStatus: ReadingStatus) => {
    if (!user || nextStatus === entry.reading_status) return;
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
        titleName: entry.title_name,
        titleCoverUrl: entry.title_cover_url,
        metadata: { fromStatus: entry.reading_status, toStatus: nextStatus },
      });
      void recomputeUserChallengesProgress(user.uid, user.displayName || 'A reader');
      void checkAndAwardBadges(user.uid);
      showToast(`Moved "${entry.title_name}" to ${nextStatus}.`);
    } catch (err) {
      setEntries(prev);
      showToast(extractFriendlyError(err, 'Could not update reading status.'), 'error');
    }
  };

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
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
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
      <div className="flex items-center gap-1.5 overflow-x-auto pb-2 mb-8">
        {TABS.map((tab) => {
          const active = activeTab === tab;
          return (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveTab(tab)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-xl border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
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
      {loading ? (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4 sm:gap-5">
          {Array.from({ length: 5 }).map((_, idx) => (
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
          {visibleEntries.map((entry) => (
            <div
              key={entry.id}
              className="rounded-2xl bg-[#14141F] border border-[#26263A] hover:border-[var(--accent)]/45 p-3 sm:p-4 flex items-center gap-4 transition-colors"
            >
              <Link
                to={`/titles/${entry.title_id}`}
                className="w-12 sm:w-14 shrink-0 rounded-lg overflow-hidden border border-[#26263A]"
              >
                <CoverImage
                  src={entry.title_cover_url}
                  title={entry.title_name}
                  size="sm"
                />
              </Link>

              <div className="flex-1 min-w-0 grid grid-cols-1 sm:grid-cols-12 gap-2.5 sm:gap-4 items-center">
                <div className="sm:col-span-5 min-w-0">
                  <Link
                    to={`/titles/${entry.title_id}`}
                    className="text-sm font-semibold text-[#F5F5F7] hover:text-[var(--accent-hover)] line-clamp-1 transition-colors"
                  >
                    {entry.title_name}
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
                    aria-label={`Change reading status for ${entry.title_name}`}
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
          ))}
        </div>
      ) : layout === 'compact' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {visibleEntries.map((entry) => (
            <div
              key={entry.id}
              className="rounded-2xl bg-[#14141F] border border-[#26263A] hover:border-[var(--accent)]/45 p-3 flex gap-3 items-stretch transition-colors"
            >
              <Link
                to={`/titles/${entry.title_id}`}
                className="w-16 shrink-0 rounded-xl overflow-hidden border border-[#26263A]"
              >
                <CoverImage
                  src={entry.title_cover_url}
                  title={entry.title_name}
                  size="sm"
                />
              </Link>
              <div className="flex-1 min-w-0 flex flex-col justify-between gap-2">
                <Link
                  to={`/titles/${entry.title_id}`}
                  className="text-sm font-semibold text-[#F5F5F7] hover:text-[var(--accent-hover)] line-clamp-1 leading-snug transition-colors"
                >
                  {entry.title_name}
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
                  aria-label={`Change reading status for ${entry.title_name}`}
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
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4 sm:gap-5">
          {visibleEntries.map((entry) => (
            <div
              key={entry.id}
              className="flex flex-col rounded-2xl bg-[#14141F] border border-[#26263A] overflow-hidden hover:border-[var(--accent)]/45 transition-colors"
            >
              <Link
                to={`/titles/${entry.title_id}`}
                className="block overflow-hidden focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              >
                <CoverImage
                  src={entry.title_cover_url}
                  title={entry.title_name}
                  imgClassName="transition-transform duration-300 ease-out hover:scale-[1.03]"
                />
              </Link>

              <div className="p-3.5 flex flex-col gap-3 flex-1">
                <Link
                  to={`/titles/${entry.title_id}`}
                  className="text-sm font-semibold text-[#F5F5F7] hover:text-[var(--accent-hover)] line-clamp-1 leading-snug transition-colors"
                >
                  {entry.title_name}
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
                  aria-label={`Change reading status for ${entry.title_name}`}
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
          ))}
        </div>
      )}
    </MotionPage>
  );
}
