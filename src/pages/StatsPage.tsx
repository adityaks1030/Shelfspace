import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion, useReducedMotion } from 'framer-motion';
import { BarChart3, Compass } from 'lucide-react';
import { MotionPage } from '../components/MotionPage';
import { EmptyState } from '../components/EmptyState';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { listAllRemainingTitles, listUserLibrary } from '../lib/data';
import { extractFriendlyError } from '../lib/firebase';
import {
  formatTitleType,
  TITLE_TYPES,
  type LibraryEntryRecord,
  type TitleRecord,
} from '../types/readspace';

export function StatsPage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const reducedMotion = useReducedMotion();

  const [entries, setEntries] = useState<LibraryEntryRecord[]>([]);
  const [titlesMap, setTitlesMap] = useState<Map<string, TitleRecord>>(new Map());
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) return;
    let active = true;
    setLoading(true);
    Promise.all([
      listUserLibrary(user.uid),
      listAllRemainingTitles(null, 250).catch(() => ({ items: [] as TitleRecord[] })),
    ])
      .then(([libRows, catalogRes]) => {
        if (!active) return;
        setEntries(libRows);
        const map = new Map<string, TitleRecord>();
        for (const t of catalogRes.items) {
          map.set(t.id, t);
        }
        setTitlesMap(map);
      })
      .catch((err) => {
        if (active) showToast(extractFriendlyError(err, 'Could not load reading stats.'), 'error');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user, showToast]);

  const currentYear = new Date().getFullYear();

  const stats = useMemo(() => {
    const totalRead = entries.length;
    const completed = entries.filter((e) => e.reading_status === 'Completed');
    const totalChapters = entries.reduce((sum, e) => sum + e.current_chapter, 0);

    // By type breakdown
    const typeCounts = new Map<string, number>();
    for (const type of TITLE_TYPES) typeCounts.set(type, 0);
    let unspecified = 0;

    for (const entry of entries) {
      const t = entry.title_type ?? titlesMap.get(entry.title_id)?.type ?? null;
      if (t) {
        typeCounts.set(t, (typeCounts.get(t) ?? 0) + 1);
      } else {
        unspecified += 1;
      }
    }

    const byType = TITLE_TYPES.map((type) => ({
      label: formatTitleType(type),
      count: typeCounts.get(type) ?? 0,
    })).filter((row) => row.count > 0);
    if (unspecified > 0) byType.push({ label: 'Unspecified', count: unspecified });
    byType.sort((a, b) => b.count - a.count);

    // Top genres
    const genreCounts = new Map<string, { label: string; count: number }>();
    for (const entry of entries) {
      const record = titlesMap.get(entry.title_id);
      if (!record) continue;
      for (const g of record.genres) {
        const key = g.toLowerCase();
        const curr = genreCounts.get(key);
        if (curr) curr.count += 1;
        else genreCounts.set(key, { label: g, count: 1 });
      }
    }
    const topGenres = Array.from(genreCounts.values())
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
      .slice(0, 8);

    // Yearly summary
    const yearEntries = entries.filter(
      (e) => e.updated_at && e.updated_at.getFullYear() === currentYear,
    );
    const yearCompleted = yearEntries.filter((e) => e.reading_status === 'Completed').length;
    const yearChapters = yearEntries.reduce((sum, e) => sum + e.current_chapter, 0);

    return {
      totalRead,
      completedCount: completed.length,
      completionRate: totalRead > 0 ? Math.round((completed.length / totalRead) * 100) : 0,
      totalChapters,
      byType,
      topGenres,
      yearTracked: yearEntries.length,
      yearCompleted,
      yearChapters,
    };
  }, [entries, titlesMap, currentYear]);

  const maxTypeCount = Math.max(1, ...stats.byType.map((r) => r.count));
  const maxGenreCount = Math.max(1, ...stats.topGenres.map((r) => r.count));

  if (loading) {
    return (
      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-6">
        <div className="h-9 w-48 rounded-lg bg-[#14141F] animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-28 rounded-2xl bg-[#14141F] border border-[#26263A] animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <MotionPage className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 space-y-8">
      <div>
        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#F5F5F7]">
          Reading Stats
        </h1>
        <p className="text-sm text-[#9CA3AF] mt-1">
          A clear breakdown of your personal reading library
        </p>
      </div>

      {entries.length === 0 ? (
        <EmptyState
          icon={BarChart3}
          title="No stats yet"
          description="Add titles to your library and log chapters to see your format breakdown, top genres, and yearly summary."
          actions={
            <Link
              to="/browse"
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] rounded-xl transition-colors"
            >
              <Compass className="w-4 h-4" />
              Browse Catalog
            </Link>
          }
        />
      ) : (
        <>
          {/* Headline Totals */}
          <section className="grid grid-cols-1 sm:grid-cols-3 gap-4 sm:gap-5">
            <div className="rounded-2xl bg-[#14141F] border border-[#26263A] p-6">
              <p className="text-xs font-medium text-[#9CA3AF]">Total Tracked</p>
              <p className="text-3xl font-semibold text-[#F5F5F7] font-mono tabular-nums mt-2">
                {stats.totalRead}
              </p>
            </div>
            <div className="rounded-2xl bg-[#14141F] border border-[#26263A] p-6">
              <p className="text-xs font-medium text-[#9CA3AF]">Completed</p>
              <div className="flex items-baseline gap-2.5 mt-2">
                <p className="text-3xl font-semibold text-[#22C55E] font-mono tabular-nums">
                  {stats.completedCount}
                </p>
                <span className="text-xs font-mono tabular-nums text-[#9CA3AF]">
                  {stats.completionRate}%
                </span>
              </div>
            </div>
            <div className="rounded-2xl bg-[#14141F] border border-[#26263A] p-6">
              <p className="text-xs font-medium text-[#9CA3AF]">Chapters Read</p>
              <p className="text-3xl font-semibold text-[#F5F5F7] font-mono tabular-nums mt-2">
                {stats.totalChapters.toLocaleString()}
              </p>
            </div>
          </section>

          {/* Breakdowns */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {/* By Type */}
            <section className="rounded-2xl bg-[#14141F] border border-[#26263A] p-6 space-y-4">
              <h2 className="text-base font-semibold text-[#F5F5F7]">By Format</h2>
              <div className="space-y-3.5">
                {stats.byType.map((row) => {
                  const ratio = row.count / maxTypeCount;
                  return (
                    <div key={row.label} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-[#F5F5F7] font-medium">{row.label}</span>
                        <span className="font-mono tabular-nums text-[#9CA3AF]">
                          {row.count}
                        </span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-[#26263A] overflow-hidden">
                        <motion.div
                          className="h-full w-full origin-left rounded-full bg-[#7C3AED]"
                          initial={reducedMotion ? { scaleX: ratio } : { scaleX: 0 }}
                          animate={{ scaleX: ratio }}
                          transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Top Genres */}
            <section className="rounded-2xl bg-[#14141F] border border-[#26263A] p-6 space-y-4">
              <h2 className="text-base font-semibold text-[#F5F5F7]">Top Genres</h2>
              {stats.topGenres.length === 0 ? (
                <p className="text-xs text-[#6B7280]">
                  Add genres to titles in your catalog to see your top genres here.
                </p>
              ) : (
                <div className="space-y-3.5">
                  {stats.topGenres.map((genre) => {
                    const ratio = genre.count / maxGenreCount;
                    return (
                      <div key={genre.label} className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <Link
                            to={`/browse?genres=${encodeURIComponent(genre.label)}`}
                            className="text-[#F5F5F7] hover:text-[#C4B5FD] font-medium transition-colors"
                          >
                            {genre.label}
                          </Link>
                          <span className="font-mono tabular-nums text-[#9CA3AF]">
                            {genre.count}
                          </span>
                        </div>
                        <div className="h-2 w-full rounded-full bg-[#26263A] overflow-hidden">
                          <motion.div
                            className="h-full w-full origin-left rounded-full bg-[#22C55E]"
                            initial={reducedMotion ? { scaleX: ratio } : { scaleX: 0 }}
                            animate={{ scaleX: ratio }}
                            transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {/* Yearly Summary Card */}
          <section className="relative overflow-hidden rounded-2xl border border-[#7C3AED]/35 bg-gradient-to-br from-[#1B1633] via-[#14141F] to-[#0E1326] p-6 sm:p-8">
            <div className="relative z-10 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-6">
              <div>
                <p className="text-xs font-medium text-[#C4B5FD]">{currentYear} Summary</p>
                <h2 className="text-2xl font-semibold tracking-tight text-[#F5F5F7] mt-1">
                  {stats.yearCompleted} {stats.yearCompleted === 1 ? 'title' : 'titles'} completed this year
                </h2>
                <p className="text-sm text-[#9CA3AF] mt-1.5">
                  Across {stats.yearTracked} updated entries in your reading shelf.
                </p>
              </div>
              <div className="shrink-0">
                <p className="text-xs text-[#9CA3AF]">Chapters Logged ({currentYear})</p>
                <p className="text-4xl font-semibold font-mono tabular-nums text-[#22C55E] mt-1">
                  {stats.yearChapters.toLocaleString()}
                </p>
              </div>
            </div>
          </section>
        </>
      )}
    </MotionPage>
  );
}
