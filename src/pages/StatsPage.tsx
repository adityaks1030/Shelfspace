import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion, useReducedMotion } from 'framer-motion';
import { BarChart3, Check, Compass, Copy, Flame } from 'lucide-react';
import { MotionPage } from '../components/MotionPage';
import { EmptyState } from '../components/EmptyState';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  listAllRemainingTitles,
  listRatingsByUser,
  listReviewsByUser,
  listUserLibrary,
} from '../lib/data';
import {
  computeReadingStreaks,
  dateToIsoDay,
  listUserDiaryEntries,
} from '../lib/phase4b';
import { extractFriendlyError } from '../lib/firebase';
import {
  formatTitleType,
  TITLE_TYPES,
  type DiaryEntryRecord,
  type LibraryEntryRecord,
  type RatingRecord,
  type ReviewRecord,
  type TitleRecord,
} from '../types/readspace';

const SUMMARY_YEARS = [2026, 2027] as const;
const HEATMAP_WEEKS = 20;

function getHeatCellClass(count: number): string {
  if (count <= 0) return 'bg-[#161622] border-[#232336]';
  if (count <= 2) return 'bg-[var(--accent)]/30 border-[var(--accent)]/40';
  if (count <= 5) return 'bg-[var(--accent)]/55 border-[var(--accent)]/65';
  if (count <= 10) return 'bg-[var(--accent)]/80 border-[var(--accent)]/90';
  return 'bg-[var(--accent-hover)] border-[var(--accent-hover)]';
}

export function StatsPage() {
  const { user, profile } = useAuth();
  const { showToast } = useToast();
  const reducedMotion = useReducedMotion();

  const [entries, setEntries] = useState<LibraryEntryRecord[]>([]);
  const [diaryEntries, setDiaryEntries] = useState<DiaryEntryRecord[]>([]);
  const [reviews, setReviews] = useState<ReviewRecord[]>([]);
  const [ratings, setRatings] = useState<RatingRecord[]>([]);
  const [titlesMap, setTitlesMap] = useState<Map<string, TitleRecord>>(new Map());
  const [loading, setLoading] = useState(true);

  const defaultYear = new Date().getFullYear() >= 2027 ? 2027 : 2026;
  const [summaryYear, setSummaryYear] = useState<2026 | 2027>(defaultYear);
  const [copiedSummary, setCopiedSummary] = useState(false);

  useEffect(() => {
    if (!user) return;
    let active = true;
    setLoading(true);
    Promise.all([
      listUserLibrary(user.uid),
      listAllRemainingTitles(null, 500).catch(() => ({ items: [] as TitleRecord[] })),
      listUserDiaryEntries(user.uid, 350).catch(() => [] as DiaryEntryRecord[]),
      listReviewsByUser(user.uid, 100).catch(() => [] as ReviewRecord[]),
      listRatingsByUser(user.uid, 200).catch(() => [] as RatingRecord[]),
    ])
      .then(([libRows, catalogRes, diaryRows, reviewRows, ratingRows]) => {
        if (!active) return;
        setEntries(libRows);
        setDiaryEntries(diaryRows);
        setReviews(reviewRows);
        setRatings(ratingRows);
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

  const streakStats = useMemo(
    () => computeReadingStreaks(diaryEntries, entries),
    [diaryEntries, entries],
  );

  const stats = useMemo(() => {
    const totalTitles = entries.length;
    const completed = entries.filter((e) => e.reading_status === 'Completed');
    const libraryChapters = entries.reduce((sum, e) => sum + e.current_chapter, 0);
    const diaryChapters = streakStats.totalDiaryChapters;
    const totalChapters = libraryChapters + diaryChapters;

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

    // Genres explored breakdown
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
    const allGenres = Array.from(genreCounts.values()).sort(
      (a, b) => b.count - a.count || a.label.localeCompare(b.label),
    );
    const topGenres = allGenres.slice(0, 10);

    // Selected Yearly summary (2026 / 2027)
    const yearLibEntries = entries.filter(
      (e) => e.updated_at && e.updated_at.getFullYear() === summaryYear,
    );
    const yearDiaryEntries = diaryEntries.filter((d) =>
      d.entryDate.startsWith(`${summaryYear}-`),
    );
    const yearCompleted = yearLibEntries.filter((e) => e.reading_status === 'Completed').length;
    const yearChaptersLib = yearLibEntries.reduce((sum, e) => sum + e.current_chapter, 0);
    const yearChaptersDiary = yearDiaryEntries.reduce((sum, d) => sum + d.chaptersRead, 0);
    const yearReviews = reviews.filter(
      (r) => r.createdAt && r.createdAt.getFullYear() === summaryYear,
    ).length;

    return {
      totalTitles,
      completedCount: completed.length,
      completionRate: totalTitles > 0 ? Math.round((completed.length / totalTitles) * 100) : 0,
      libraryChapters,
      diaryChapters,
      totalChapters,
      reviewsWritten: reviews.length,
      ratingsGiven: ratings.length,
      byType,
      topGenres,
      genresExplored: allGenres.length,
      yearTracked: yearLibEntries.length,
      yearDiaryCount: yearDiaryEntries.length,
      yearCompleted,
      yearChapters: yearChaptersLib + yearChaptersDiary,
      yearReviews,
    };
  }, [entries, diaryEntries, reviews, ratings, titlesMap, streakStats.totalDiaryChapters, summaryYear]);

  // Build GitHub-style activity heatmap for last HEATMAP_WEEKS weeks
  const heatmapWeeks = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    // Align end of final column to today's weekday Saturday (or start 20 weeks ago Sunday)
    const endDay = new Date(today);
    const startDay = new Date(today);
    startDay.setDate(today.getDate() - (HEATMAP_WEEKS * 7 - 1) - today.getDay());

    const weeks: Array<Array<{ dateStr: string; count: number; future: boolean }>> = [];
    const cursor = new Date(startDay);
    while (cursor <= endDay || weeks.length < HEATMAP_WEEKS) {
      const col: Array<{ dateStr: string; count: number; future: boolean }> = [];
      for (let d = 0; d < 7; d++) {
        const key = dateToIsoDay(cursor);
        const isFuture = cursor > today;
        col.push({
          dateStr: key,
          count: isFuture ? 0 : streakStats.dailyCounts[key] ?? 0,
          future: isFuture,
        });
        cursor.setDate(cursor.getDate() + 1);
      }
      weeks.push(col);
      if (weeks.length >= HEATMAP_WEEKS && cursor > endDay) break;
    }
    return weeks;
  }, [streakStats.dailyCounts]);

  const maxTypeCount = Math.max(1, ...stats.byType.map((r) => r.count));
  const maxGenreCount = Math.max(1, ...stats.topGenres.map((r) => r.count));

  const shareText = useMemo(() => {
    const name = profile?.username || 'My';
    const possessive = name === 'My' ? 'My' : `${name}'s`;
    const topGenreName = stats.topGenres[0]?.label;
    return [
      `📚 ${possessive} ${summaryYear} Shelfspace Summary`,
      `✅ ${stats.yearCompleted} titles completed`,
      `📖 ${stats.yearChapters.toLocaleString()} chapters logged`,
      `🔥 ${streakStats.currentStreak}-day current streak (best: ${streakStats.longestStreak}d)`,
      topGenreName ? `✨ Top genre: ${topGenreName}` : null,
      `⭐ ${stats.ratingsGiven} ratings · ${stats.reviewsWritten} reviews`,
    ]
      .filter(Boolean)
      .join('\n');
  }, [profile?.username, summaryYear, stats, streakStats.currentStreak, streakStats.longestStreak]);

  const handleCopyShare = async () => {
    try {
      await navigator.clipboard.writeText(shareText);
      setCopiedSummary(true);
      showToast(`${summaryYear} summary copied to clipboard!`);
      setTimeout(() => setCopiedSummary(false), 2000);
    } catch {
      showToast('Could not copy summary text.', 'error');
    }
  };

  if (loading) {
    return (
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-6">
        <div className="h-9 w-48 rounded-lg bg-[#14141F] animate-pulse" />
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-24 rounded-2xl bg-[#14141F] border border-[#26263A] animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  const hasAnyData = entries.length > 0 || diaryEntries.length > 0 || reviews.length > 0 || ratings.length > 0;

  return (
    <MotionPage className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#F5F5F7]">
            Reading Stats
          </h1>
          <p className="text-sm text-[#9CA3AF] mt-1">
            Streaks, activity heatmap, genres, and your yearly reading summary
          </p>
        </div>
        <Link
          to="/diary"
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white accent-bg rounded-xl hover:opacity-95 transition-opacity"
        >
          Open Reading Diary
        </Link>
      </div>

      {!hasAnyData ? (
        <EmptyState
          icon={BarChart3}
          title="No stats yet"
          description="Add titles to your library or log a diary session to unlock streaks, genre breakdowns, and your activity heatmap."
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
      ) : (
        <>
          {/* Headline KPI Strip */}
          <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4">
            <div className="rounded-2xl bg-[#14141F] border border-[#26263A] p-5">
              <p className="text-xs font-medium text-[#9CA3AF]">Total Titles</p>
              <p className="text-2xl sm:text-3xl font-semibold text-[#F5F5F7] font-mono tabular-nums mt-2">
                {stats.totalTitles}
              </p>
            </div>
            <div className="rounded-2xl bg-[#14141F] border border-[#26263A] p-5">
              <p className="text-xs font-medium text-[#9CA3AF]">Completed</p>
              <div className="flex items-baseline gap-2 mt-2">
                <p className="text-2xl sm:text-3xl font-semibold text-[#22C55E] font-mono tabular-nums">
                  {stats.completedCount}
                </p>
                <span className="text-[11px] font-mono tabular-nums text-[#9CA3AF]">
                  {stats.completionRate}%
                </span>
              </div>
            </div>
            <div className="rounded-2xl bg-[#14141F] border border-[#26263A] p-5">
              <p className="text-xs font-medium text-[#9CA3AF]">Chapters Read</p>
              <p className="text-2xl sm:text-3xl font-semibold text-[var(--accent-hover)] font-mono tabular-nums mt-2">
                {stats.totalChapters.toLocaleString()}
              </p>
              <p className="text-[10px] text-[#6B7280] mt-1 font-mono">
                {stats.libraryChapters.toLocaleString()} lib + {stats.diaryChapters.toLocaleString()} diary
              </p>
            </div>
            <div className="rounded-2xl bg-[#14141F] border border-[#26263A] p-5">
              <p className="text-xs font-medium text-[#9CA3AF]">Reviews Written</p>
              <p className="text-2xl sm:text-3xl font-semibold text-[#F5F5F7] font-mono tabular-nums mt-2">
                {stats.reviewsWritten}
              </p>
            </div>
            <div className="rounded-2xl bg-[#14141F] border border-[#26263A] p-5 col-span-2 sm:col-span-1">
              <p className="text-xs font-medium text-[#9CA3AF]">Ratings Given</p>
              <p className="text-2xl sm:text-3xl font-semibold text-amber-300 font-mono tabular-nums mt-2">
                {stats.ratingsGiven}
              </p>
            </div>
          </section>

          {/* Reading Streak + Activity Heatmap */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-4 rounded-2xl bg-[#14141F] border border-[#26263A] p-6 flex flex-col justify-between gap-6">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-medium uppercase tracking-wider text-[#9CA3AF]">
                    Reading Streak
                  </p>
                  <div className="flex items-center gap-2.5 mt-2">
                    <Flame
                      className={`w-7 h-7 ${
                        streakStats.currentStreak > 0 ? 'text-amber-400' : 'text-[#6B7280]'
                      }`}
                    />
                    <span className="text-3xl font-semibold font-mono tabular-nums text-[#F5F5F7]">
                      {streakStats.currentStreak} day streak
                    </span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-4 border-t border-[#26263A]">
                <div>
                  <p className="text-[11px] text-[#9CA3AF]">Longest Streak</p>
                  <p className="text-lg font-mono font-semibold text-[#F5F5F7] tabular-nums mt-0.5">
                    {streakStats.longestStreak} {streakStats.longestStreak === 1 ? 'day' : 'days'}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#9CA3AF]">Active Days</p>
                  <p className="text-lg font-mono font-semibold text-[#F5F5F7] tabular-nums mt-0.5">
                    {streakStats.activeDays}
                  </p>
                </div>
              </div>
            </div>

            <div className="lg:col-span-8 rounded-2xl bg-[#14141F] border border-[#26263A] p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-[#F5F5F7]">Activity Heatmap</h2>
                  <p className="text-xs text-[#9CA3AF] mt-0.5">
                    Diary entries &amp; library updates over the last {HEATMAP_WEEKS} weeks
                  </p>
                </div>
                <div className="flex items-center gap-1.5 text-[10px] text-[#9CA3AF]">
                  <span>Less</span>
                  <span className="h-3 w-3 rounded-sm border bg-[#161622] border-[#232336]" />
                  <span className="h-3 w-3 rounded-sm border bg-[var(--accent)]/30 border-[var(--accent)]/40" />
                  <span className="h-3 w-3 rounded-sm border bg-[var(--accent)]/55 border-[var(--accent)]/65" />
                  <span className="h-3 w-3 rounded-sm border bg-[var(--accent)]/80 border-[var(--accent)]/90" />
                  <span className="h-3 w-3 rounded-sm border bg-[var(--accent-hover)] border-[var(--accent-hover)]" />
                  <span>More</span>
                </div>
              </div>

              <div className="overflow-x-auto pb-1">
                <div className="inline-flex gap-1.5">
                  {heatmapWeeks.map((week, wIdx) => (
                    <div key={wIdx} className="flex flex-col gap-1.5">
                      {week.map((day) => (
                        <div
                          key={day.dateStr}
                          title={
                            day.future
                              ? ''
                              : `${day.dateStr}: ${day.count} ${day.count === 1 ? 'activity' : 'activities'}`
                          }
                          className={`h-3.5 w-3.5 rounded-[4px] border transition-colors ${
                            day.future ? 'opacity-20 bg-transparent border-transparent' : getHeatCellClass(day.count)
                          }`}
                        />
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* Format & Genres Breakdowns */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <section className="rounded-2xl bg-[#14141F] border border-[#26263A] p-6 space-y-4">
              <h2 className="text-base font-semibold text-[#F5F5F7]">By Format</h2>
              {stats.byType.length === 0 ? (
                <p className="text-xs text-[#6B7280]">No format data available yet.</p>
              ) : (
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
                            className="h-full w-full origin-left rounded-full accent-bg"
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

            <section className="rounded-2xl bg-[#14141F] border border-[#26263A] p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-[#F5F5F7]">Genres Explored</h2>
                <span className="text-xs font-mono text-[#9CA3AF] tabular-nums">
                  {stats.genresExplored} unique
                </span>
              </div>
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
                            className="text-[#F5F5F7] hover:text-[var(--accent-hover)] font-medium transition-colors"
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

          {/* Yearly Summary Card (2026 / 2027) with Shareable Text */}
          <section className="relative overflow-hidden rounded-2xl border border-[var(--accent)]/40 bg-gradient-to-br from-[#1B1633] via-[#14141F] to-[#0E1326] p-6 sm:p-8 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex rounded-xl bg-[#0A0A0F]/70 border border-[#26263A] p-1">
                {SUMMARY_YEARS.map((y) => (
                  <button
                    key={y}
                    type="button"
                    onClick={() => setSummaryYear(y)}
                    className={`px-3 py-1 rounded-lg text-xs font-mono font-semibold transition-colors cursor-pointer ${
                      summaryYear === y
                        ? 'accent-bg text-white'
                        : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
                    }`}
                  >
                    {y}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => void handleCopyShare()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0A0A0F]/80 hover:bg-[#1A1A28] border border-[#26263A] text-xs font-medium text-[#F5F5F7] transition-colors cursor-pointer"
              >
                {copiedSummary ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    Copied!
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-[var(--accent-hover)]" />
                    Copy Share Text
                  </>
                )}
              </button>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-6">
              <div>
                <p className="text-xs font-medium text-[var(--accent-hover)]">
                  {summaryYear} Yearly Summary
                </p>
                <h2 className="text-2xl font-semibold tracking-tight text-[#F5F5F7] mt-1">
                  {stats.yearCompleted} {stats.yearCompleted === 1 ? 'title' : 'titles'} completed in {summaryYear}
                </h2>
                <p className="text-sm text-[#9CA3AF] mt-1.5">
                  {stats.yearTracked} library updates · {stats.yearDiaryCount} diary logs · {stats.yearReviews} reviews written
                </p>
              </div>
              <div className="shrink-0">
                <p className="text-xs text-[#9CA3AF]">Chapters Logged ({summaryYear})</p>
                <p className="text-4xl font-semibold font-mono tabular-nums text-[#22C55E] mt-1">
                  {stats.yearChapters.toLocaleString()}
                </p>
              </div>
            </div>

            <pre className="rounded-xl bg-[#0A0A0F]/70 border border-[#26263A] p-4 text-xs text-[#D1D5DB] whitespace-pre-wrap font-mono leading-relaxed">
              {shareText}
            </pre>
          </section>
        </>
      )}
    </MotionPage>
  );
}
