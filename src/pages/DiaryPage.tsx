import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { motion, useReducedMotion } from 'framer-motion';
import {
  BookOpen,
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Eye,
  EyeOff,
  List,
  Loader2,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { listAllRemainingTitles, listUserLibrary } from '../lib/data';
import {
  createDiaryEntry,
  deleteDiaryEntry,
  getTodayIsoDate,
  listUserDiaryEntries,
  updateDiaryEntry,
} from '../lib/phase4b';
import { extractFriendlyError } from '../lib/firebase';
import { EmptyState } from '../components/EmptyState';
import { CoverImage } from '../components/CoverImage';
import type {
  DiaryEntryRecord,
  LibraryEntryRecord,
  TitleRecord,
} from '../types/readspace';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

function formatMonthHeading(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  if (!y || !m) return monthKey;
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, {
    month: 'long',
    year: 'numeric',
  });
}

function formatDayHeading(dayKey: string): string {
  const d = new Date(`${dayKey}T00:00:00`);
  if (Number.isNaN(d.getTime())) return dayKey;
  const today = getTodayIsoDate();
  if (dayKey === today) {
    return `Today · ${d.toLocaleDateString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    })}`;
  }
  return d.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function toMonthKey(year: number, monthIndex: number): string {
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}`;
}

export function DiaryPage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const reducedMotion = useReducedMotion();

  const [entries, setEntries] = useState<DiaryEntryRecord[]>([]);
  const [library, setLibrary] = useState<LibraryEntryRecord[]>([]);
  const [catalog, setCatalog] = useState<TitleRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'timeline' | 'calendar'>('timeline');

  // Create form state
  const [sourceMode, setSourceMode] = useState<'library' | 'catalog'>('library');
  const [selectedTitleId, setSelectedTitleId] = useState('');
  const [catalogSearch, setCatalogSearch] = useState('');
  const [entryDate, setEntryDate] = useState(getTodayIsoDate());
  const [chaptersRead, setChaptersRead] = useState('1');
  const [note, setNote] = useState('');
  const [containsSpoilers, setContainsSpoilers] = useState(false);
  const [saving, setSaving] = useState(false);

  // Spoiler reveal set
  const [revealedSpoilers, setRevealedSpoilers] = useState<Set<string>>(new Set());

  // Calendar state
  const now = new Date();
  const [calYear, setCalYear] = useState(now.getFullYear());
  const [calMonth, setCalMonth] = useState(now.getMonth());
  const [selectedDay, setSelectedDay] = useState<string | null>(null);

  // Edit modal state
  const [editing, setEditing] = useState<DiaryEntryRecord | null>(null);
  const [editDate, setEditDate] = useState('');
  const [editChapters, setEditChapters] = useState('1');
  const [editNote, setEditNote] = useState('');
  const [editSpoilers, setEditSpoilers] = useState(false);
  const [editSaving, setEditSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    let active = true;
    const load = async () => {
      setLoading(true);
      try {
        const [diaryRows, libRows, titleRes] = await Promise.all([
          listUserDiaryEntries(user.uid, 300),
          listUserLibrary(user.uid),
          listAllRemainingTitles(null, 500).catch(() => ({ items: [] as TitleRecord[] })),
        ]);
        const titleRows = titleRes.items;
        if (!active) return;
        setEntries(diaryRows);
        setLibrary(libRows);
        setCatalog(titleRows);
        if (libRows.length > 0) {
          setSelectedTitleId(libRows[0].title_id);
          setSourceMode('library');
        } else {
          setSourceMode('catalog');
          if (titleRows.length > 0) {
            setSelectedTitleId(titleRows[0].id);
          }
        }
      } catch (err) {
        if (active) {
          showToast(extractFriendlyError(err, 'Could not load your reading diary.'), 'error');
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [user, showToast]);

  const catalogMap = useMemo(() => new Map(catalog.map((t) => [t.id, t])), [catalog]);

  const libraryOptions = useMemo(() => {
    return library
      .map((entry) => {
        const t = catalogMap.get(entry.title_id);
        return {
          id: entry.title_id,
          title: t?.title ?? 'Untitled',
          type: t?.type ?? null,
          status: entry.reading_status,
        };
      })
      .sort((a, b) => a.title.localeCompare(b.title));
  }, [library, catalogMap]);

  const filteredCatalog = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    const list = q
      ? catalog.filter(
          (t) =>
            t.title.toLowerCase().includes(q) ||
            (t.author && t.author.toLowerCase().includes(q)),
        )
      : catalog;
    return list.slice(0, 60);
  }, [catalog, catalogSearch]);

  const handleToggleSpoiler = (id: string) => {
    setRevealedSpoilers((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const chosenTitle = catalogMap.get(selectedTitleId);
    if (!chosenTitle) {
      showToast('Please select a title to log.', 'error');
      return;
    }
    const ch = Number(chaptersRead);
    if (!Number.isFinite(ch) || ch < 0) {
      showToast('Enter a valid chapter count (0 or more).', 'error');
      return;
    }
    setSaving(true);
    try {
      const created = await createDiaryEntry({
        userId: user.uid,
        titleId: chosenTitle.id,
        titleName: chosenTitle.title,
        entryDate,
        chaptersRead: ch,
        note: note.trim() || null,
        containsSpoilers,
      });
      setEntries((prev) =>
        [created, ...prev].sort((a, b) => {
          const cmp = b.entryDate.localeCompare(a.entryDate);
          if (cmp !== 0) return cmp;
          return (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0);
        }),
      );
      setNote('');
      setContainsSpoilers(false);
      setChaptersRead('1');
      showToast(`Logged "${chosenTitle.title}" in your diary.`);
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not save diary entry.'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const openEdit = (entry: DiaryEntryRecord) => {
    setEditing(entry);
    setEditDate(entry.entryDate);
    setEditChapters(String(entry.chaptersRead));
    setEditNote(entry.note ?? '');
    setEditSpoilers(entry.containsSpoilers);
  };

  const handleSaveEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const ch = Number(editChapters);
    if (!Number.isFinite(ch) || ch < 0) {
      showToast('Enter a valid chapter count.', 'error');
      return;
    }
    setEditSaving(true);
    try {
      await updateDiaryEntry(editing.id, {
        entryDate: editDate,
        chaptersRead: ch,
        note: editNote.trim() || null,
        containsSpoilers: editSpoilers,
      });
      setEntries((prev) =>
        prev
          .map((item) =>
            item.id === editing.id
              ? {
                  ...item,
                  entryDate: editDate,
                  chaptersRead: Math.floor(ch),
                  note: editNote.trim() || null,
                  containsSpoilers: editSpoilers,
                }
              : item,
          )
          .sort((a, b) => {
            const cmp = b.entryDate.localeCompare(a.entryDate);
            if (cmp !== 0) return cmp;
            return (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0);
          }),
      );
      setEditing(null);
      showToast('Diary entry updated.');
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not update entry.'), 'error');
    } finally {
      setEditSaving(false);
    }
  };

  const handleDelete = async (entry: DiaryEntryRecord) => {
    setDeletingId(entry.id);
    try {
      await deleteDiaryEntry(entry.id);
      setEntries((prev) => prev.filter((item) => item.id !== entry.id));
      showToast('Diary entry deleted.', 'info');
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not delete entry.'), 'error');
    } finally {
      setDeletingId(null);
    }
  };

  // Group timeline entries by YYYY-MM then YYYY-MM-DD
  const groupedTimeline = useMemo(() => {
    const monthMap = new Map<string, Map<string, DiaryEntryRecord[]>>();
    for (const entry of entries) {
      const mKey = entry.entryDate.slice(0, 7) || 'Unknown';
      const dKey = entry.entryDate || 'Unknown';
      if (!monthMap.has(mKey)) monthMap.set(mKey, new Map());
      const dayMap = monthMap.get(mKey)!;
      if (!dayMap.has(dKey)) dayMap.set(dKey, []);
      dayMap.get(dKey)!.push(entry);
    }
    return Array.from(monthMap.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([monthKey, dayMap]) => ({
        monthKey,
        days: Array.from(dayMap.entries()).sort((a, b) => b[0].localeCompare(a[0])),
      }));
  }, [entries]);

  // Calendar grid data
  const entriesByDate = useMemo(() => {
    const map = new Map<string, DiaryEntryRecord[]>();
    for (const e of entries) {
      if (!map.has(e.entryDate)) map.set(e.entryDate, []);
      map.get(e.entryDate)!.push(e);
    }
    return map;
  }, [entries]);

  const calendarCells = useMemo(() => {
    const firstDay = new Date(calYear, calMonth, 1).getDay();
    const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
    const cells: Array<{ day: number | null; dateStr: string | null }> = [];
    for (let i = 0; i < firstDay; i++) cells.push({ day: null, dateStr: null });
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({
        day: d,
        dateStr: `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
      });
    }
    return cells;
  }, [calYear, calMonth]);

  const activeMonthKey = toMonthKey(calYear, calMonth);
  const calendarVisibleEntries = useMemo(() => {
    if (selectedDay) {
      return entriesByDate.get(selectedDay) ?? [];
    }
    return entries.filter((e) => e.entryDate.startsWith(activeMonthKey));
  }, [selectedDay, entriesByDate, entries, activeMonthKey]);

  const shiftMonth = (delta: number) => {
    const next = new Date(calYear, calMonth + delta, 1);
    setCalYear(next.getFullYear());
    setCalMonth(next.getMonth());
    setSelectedDay(null);
  };

  const totalChaptersLogged = useMemo(
    () => entries.reduce((sum, e) => sum + e.chaptersRead, 0),
    [entries],
  );

  const renderEntryCard = (entry: DiaryEntryRecord) => {
    const titleDoc = catalogMap.get(entry.titleId);
    const isRevealed = revealedSpoilers.has(entry.id);
    const shouldBlur = Boolean(entry.containsSpoilers && entry.note && !isRevealed);

    return (
      <article
        key={entry.id}
        className="rounded-2xl glass-surface p-4 flex gap-3.5 sm:gap-4 items-start hover:border-[var(--accent)]/40 transition-colors"
      >
        <Link
          to={`/titles/${entry.titleId}`}
          className="w-12 sm:w-14 shrink-0 rounded-lg overflow-hidden border border-[#26263A]"
        >
          <CoverImage
            src={titleDoc?.cover_url ?? null}
            title={entry.titleName}
            author={titleDoc?.author ?? null}
            type={titleDoc?.type ?? null}
            size="sm"
          />
        </Link>

        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <Link
                to={`/titles/${entry.titleId}`}
                className="text-sm sm:text-base font-semibold text-[#F5F5F7] hover:text-[var(--accent-hover)] transition-colors line-clamp-1"
              >
                {entry.titleName}
              </Link>
              <div className="flex flex-wrap items-center gap-2 mt-1 text-xs text-[#9CA3AF]">
                <span className="font-mono tabular-nums text-[var(--accent-hover)] font-medium">
                  {entry.chaptersRead} {entry.chaptersRead === 1 ? 'chapter' : 'chapters'}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{entry.entryDate}</span>
                {entry.containsSpoilers && (
                  <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/35 text-[10px] font-semibold text-amber-300">
                    Spoiler
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => openEdit(entry)}
                aria-label={`Edit entry for ${entry.titleName}`}
                className="p-2 rounded-lg text-[#9CA3AF] hover:text-[#F5F5F7] hover:bg-[#1B1B29] transition-colors cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => handleDelete(entry)}
                disabled={deletingId === entry.id}
                aria-label={`Delete entry for ${entry.titleName}`}
                className="p-2 rounded-lg text-[#9CA3AF] hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer disabled:opacity-50"
              >
                {deletingId === entry.id ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>

          {entry.note && (
            <div className="mt-2.5">
              {entry.containsSpoilers ? (
                <button
                  type="button"
                  onClick={() => handleToggleSpoiler(entry.id)}
                  className="w-full text-left rounded-xl bg-[#0E0E17] border border-[#26263A] px-3 py-2.5 cursor-pointer group transition-colors hover:border-amber-500/40"
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-[11px] font-medium text-amber-300/90 inline-flex items-center gap-1.5">
                      {shouldBlur ? (
                        <>
                          <Eye className="w-3.5 h-3.5" />
                          Spoiler note — click to reveal
                        </>
                      ) : (
                        <>
                          <EyeOff className="w-3.5 h-3.5" />
                          Click to hide spoiler
                        </>
                      )}
                    </span>
                  </div>
                  <p
                    className={`text-sm text-[#D1D5DB] leading-relaxed whitespace-pre-wrap transition ${
                      shouldBlur ? 'blur-sm select-none' : ''
                    }`}
                  >
                    {entry.note}
                  </p>
                </button>
              ) : (
                <p className="text-sm text-[#D1D5DB] leading-relaxed whitespace-pre-wrap">
                  {entry.note}
                </p>
              )}
            </div>
          )}
        </div>
      </article>
    );
  };

  return (
    <motion.div
      initial={reducedMotion ? false : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={reducedMotion ? undefined : { opacity: 0, y: -8 }}
      transition={{ duration: 0.25 }}
      className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-8"
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-widest text-[var(--accent-soft)]">
            Personal Log
          </p>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#F5F5F7] mt-1">
            Reading Diary
          </h1>
          <p className="text-sm text-[#9CA3AF] mt-1 max-w-2xl">
            Track every reading session, capture spoiler-safe notes, and keep your reading streak alive.
          </p>
        </div>
        <div className="inline-flex rounded-xl bg-[#14141F] border border-[#26263A] p-1">
          <button
            type="button"
            onClick={() => setViewMode('timeline')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              viewMode === 'timeline'
                ? 'accent-bg text-white'
                : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
            }`}
          >
            <List className="w-3.5 h-3.5" />
            Timeline
          </button>
          <button
            type="button"
            onClick={() => setViewMode('calendar')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              viewMode === 'calendar'
                ? 'accent-bg text-white'
                : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
            }`}
          >
            <CalendarIcon className="w-3.5 h-3.5" />
            Calendar
          </button>
        </div>
      </div>

      {/* Quick KPI Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
        <div className="rounded-2xl glass-surface p-4">
          <p className="text-[11px] font-medium uppercase tracking-wider text-[#9CA3AF]">
            Diary Entries
          </p>
          <p className="mt-1 text-2xl font-mono font-semibold text-[#F5F5F7] tabular-nums">
            {entries.length}
          </p>
        </div>
        <div className="rounded-2xl glass-surface p-4">
          <p className="text-[11px] font-medium uppercase tracking-wider text-[#9CA3AF]">
            Chapters Logged
          </p>
          <p className="mt-1 text-2xl font-mono font-semibold text-[var(--accent-hover)] tabular-nums">
            {totalChaptersLogged}
          </p>
        </div>
        <div className="rounded-2xl glass-surface p-4 col-span-2 sm:col-span-1 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-wider text-[#9CA3AF]">
              Deep Stats
            </p>
            <p className="mt-1 text-sm text-[#D1D5DB]">Streaks &amp; heatmap</p>
          </div>
          <Link
            to="/stats"
            className="text-xs font-medium text-[var(--accent-hover)] hover:underline whitespace-nowrap"
          >
            View Stats →
          </Link>
        </div>
      </div>

      {/* Main 2-column layout: Log Form + Entries */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-4 rounded-2xl glass-surface p-5 space-y-4 lg:sticky lg:top-20">
          <div className="flex items-center gap-2">
            <Plus className="w-4 h-4 text-[var(--accent-hover)]" />
            <h2 className="text-base font-semibold text-[#F5F5F7]">Log Reading Session</h2>
          </div>

          <form onSubmit={handleCreate} className="space-y-4">
            {/* Library vs Catalog Search toggle */}
            <div className="flex rounded-xl bg-[#0E0E17] border border-[#26263A] p-1">
              <button
                type="button"
                onClick={() => {
                  setSourceMode('library');
                  if (libraryOptions.length > 0 && !libraryOptions.some((o) => o.id === selectedTitleId)) {
                    setSelectedTitleId(libraryOptions[0].id);
                  }
                }}
                className={`flex-1 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  sourceMode === 'library'
                    ? 'bg-[#1F1F30] text-[#F5F5F7]'
                    : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
                }`}
              >
                From Library
              </button>
              <button
                type="button"
                onClick={() => setSourceMode('catalog')}
                className={`flex-1 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  sourceMode === 'catalog'
                    ? 'bg-[#1F1F30] text-[#F5F5F7]'
                    : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
                }`}
              >
                Search Catalog
              </button>
            </div>

            {sourceMode === 'library' ? (
              <div className="space-y-1.5">
                <label htmlFor="diary-library-title" className="block text-xs font-medium text-[#D1D5DB]">
                  Title
                </label>
                {libraryOptions.length > 0 ? (
                  <select
                    id="diary-library-title"
                    value={selectedTitleId}
                    onChange={(e) => setSelectedTitleId(e.target.value)}
                    className="w-full rounded-xl bg-[#0E0E17] border border-[#26263A] px-3 py-2.5 text-sm text-[#F5F5F7] focus:outline-none focus:border-[var(--accent)]"
                  >
                    {libraryOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.title} ({opt.status})
                      </option>
                    ))}
                  </select>
                ) : (
                  <p className="text-xs text-[#9CA3AF] rounded-xl bg-[#0E0E17] border border-[#26263A] px-3 py-2.5">
                    Your library is empty. Switch to &ldquo;Search Catalog&rdquo; to pick any title.
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                <label htmlFor="diary-catalog-search" className="block text-xs font-medium text-[#D1D5DB]">
                  Find title in catalog
                </label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="diary-catalog-search"
                    type="text"
                    value={catalogSearch}
                    onChange={(e) => setCatalogSearch(e.target.value)}
                    placeholder="Search title or author..."
                    className="w-full rounded-xl bg-[#0E0E17] border border-[#26263A] pl-9 pr-3 py-2 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>
                <select
                  aria-label="Catalog search results"
                  value={selectedTitleId}
                  onChange={(e) => setSelectedTitleId(e.target.value)}
                  className="w-full rounded-xl bg-[#0E0E17] border border-[#26263A] px-3 py-2.5 text-sm text-[#F5F5F7] focus:outline-none focus:border-[var(--accent)]"
                >
                  <option value="">Select a title…</option>
                  {filteredCatalog.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label htmlFor="diary-date" className="block text-xs font-medium text-[#D1D5DB]">
                  Date
                </label>
                <input
                  id="diary-date"
                  type="date"
                  required
                  value={entryDate}
                  onChange={(e) => setEntryDate(e.target.value)}
                  className="w-full rounded-xl bg-[#0E0E17] border border-[#26263A] px-3 py-2 text-sm text-[#F5F5F7] focus:outline-none focus:border-[var(--accent)]"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="diary-chapters" className="block text-xs font-medium text-[#D1D5DB]">
                  Chapters read
                </label>
                <input
                  id="diary-chapters"
                  type="number"
                  min={0}
                  max={10000}
                  required
                  value={chaptersRead}
                  onChange={(e) => setChaptersRead(e.target.value)}
                  className="w-full rounded-xl bg-[#0E0E17] border border-[#26263A] px-3 py-2 text-sm font-mono text-[#F5F5F7] focus:outline-none focus:border-[var(--accent)]"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="diary-note" className="block text-xs font-medium text-[#D1D5DB]">
                Note (optional)
              </label>
              <textarea
                id="diary-note"
                rows={3}
                maxLength={2000}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Thoughts, favorite moment, or cliffhanger reaction..."
                className="w-full rounded-xl bg-[#0E0E17] border border-[#26263A] px-3 py-2 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:outline-none focus:border-[var(--accent)] resize-y"
              />
            </div>

            <label className="flex items-center gap-2.5 text-xs text-[#D1D5DB] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={containsSpoilers}
                onChange={(e) => setContainsSpoilers(e.target.checked)}
                className="h-4 w-4 rounded border-[#32324A] bg-[#0E0E17] accent-[var(--accent)]"
              />
              Contains spoilers (blur until clicked)
            </label>

            <button
              type="submit"
              disabled={saving || !selectedTitleId}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl accent-bg px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:opacity-95 disabled:opacity-50 cursor-pointer"
            >
              {saving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Saving…
                </>
              ) : (
                <>
                  <BookOpen className="w-4 h-4" />
                  Save Diary Entry
                </>
              )}
            </button>
          </form>
        </section>

        <section className="lg:col-span-8 space-y-6">
          {loading ? (
            <div className="space-y-3">
              {[1, 2, 3].map((k) => (
                <div key={k} className="h-24 rounded-2xl glass-surface animate-pulse" />
              ))}
            </div>
          ) : viewMode === 'timeline' ? (
            groupedTimeline.length === 0 ? (
              <EmptyState
                icon={BookOpen}
                title="No diary entries yet"
                description="Log your first reading session on the left to build your timeline and streak."
              />
            ) : (
              groupedTimeline.map(({ monthKey, days }) => (
                <div key={monthKey} className="space-y-4">
                  <div className="flex items-center justify-between border-b border-[#26263A] pb-2">
                    <h2 className="text-lg font-semibold text-[#F5F5F7]">
                      {formatMonthHeading(monthKey)}
                    </h2>
                    <span className="text-xs font-mono text-[#9CA3AF]">
                      {days.reduce((s, [, list]) => s + list.length, 0)} entries
                    </span>
                  </div>
                  <div className="space-y-5">
                    {days.map(([dayKey, list]) => (
                      <div key={dayKey} className="space-y-2.5">
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9CA3AF]">
                          {formatDayHeading(dayKey)}
                        </h3>
                        <div className="space-y-3">{list.map(renderEntryCard)}</div>
                      </div>
                    ))}
                  </div>
                </div>
              ))
            )
          ) : (
            <div className="space-y-5">
              {/* Simple Month Navigation Grid */}
              <div className="rounded-2xl glass-surface p-4 sm:p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => shiftMonth(-1)}
                    aria-label="Previous month"
                    className="p-2 rounded-xl bg-[#0E0E17] border border-[#26263A] text-[#D1D5DB] hover:text-white cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <h2 className="text-base sm:text-lg font-semibold text-[#F5F5F7]">
                    {formatMonthHeading(activeMonthKey)}
                  </h2>
                  <button
                    type="button"
                    onClick={() => shiftMonth(1)}
                    aria-label="Next month"
                    className="p-2 rounded-xl bg-[#0E0E17] border border-[#26263A] text-[#D1D5DB] hover:text-white cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-medium text-[#6B7280]">
                  {WEEKDAYS.map((w) => (
                    <div key={w} className="py-1">
                      {w}
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-7 gap-1.5">
                  {calendarCells.map((cell, idx) => {
                    if (!cell.day || !cell.dateStr) {
                      return <div key={`empty-${idx}`} className="h-12 sm:h-14" />;
                    }
                    const dayEntries = entriesByDate.get(cell.dateStr) ?? [];
                    const isSelected = selectedDay === cell.dateStr;
                    const isToday = cell.dateStr === getTodayIsoDate();
                    return (
                      <button
                        key={cell.dateStr}
                        type="button"
                        onClick={() =>
                          setSelectedDay((prev) =>
                            prev === cell.dateStr ? null : cell.dateStr,
                          )
                        }
                        className={`h-12 sm:h-14 rounded-xl border flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                          isSelected
                            ? 'accent-border accent-bg text-white'
                            : isToday
                              ? 'border-[var(--accent)]/60 bg-[#1B1830] text-[#F5F5F7]'
                              : 'border-[#26263A] bg-[#0E0E17]/70 text-[#D1D5DB] hover:border-[#3E3E5C]'
                        }`}
                      >
                        <span className="text-xs font-mono tabular-nums">{cell.day}</span>
                        {dayEntries.length > 0 && (
                          <div className="flex items-center gap-0.5">
                            {dayEntries.slice(0, 3).map((d) => (
                              <span
                                key={d.id}
                                className={`h-1.5 w-1.5 rounded-full ${
                                  isSelected ? 'bg-white' : 'bg-[var(--accent-hover)]'
                                }`}
                              />
                            ))}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-[#F5F5F7]">
                    {selectedDay
                      ? formatDayHeading(selectedDay)
                      : `Entries in ${formatMonthHeading(activeMonthKey)}`}
                  </h3>
                  {selectedDay && (
                    <button
                      type="button"
                      onClick={() => setSelectedDay(null)}
                      className="text-xs text-[var(--accent-hover)] hover:underline cursor-pointer"
                    >
                      Show whole month
                    </button>
                  )}
                </div>
                {calendarVisibleEntries.length === 0 ? (
                  <div className="rounded-2xl glass-surface p-6 text-center text-sm text-[#9CA3AF]">
                    No diary entries logged for this selection.
                  </div>
                ) : (
                  calendarVisibleEntries.map(renderEntryCard)
                )}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Edit Modal */}
      {editing && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/70 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-diary-title"
        >
          <div className="w-full sm:max-w-md max-h-[92dvh] overflow-y-auto rounded-t-3xl sm:rounded-2xl bg-[#14141F] border-t border-x sm:border border-[#26263A] px-5 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:p-6 space-y-4 shadow-2xl">
            <div
              aria-hidden="true"
              className="mx-auto mb-1 h-1 w-10 rounded-full bg-white/15 sm:hidden"
            />
            <div className="flex items-center justify-between gap-2">
              <h2 id="edit-diary-title" className="text-base font-semibold text-[#F5F5F7] truncate">
                Edit · {editing.titleName}
              </h2>
              <button
                type="button"
                onClick={() => setEditing(null)}
                aria-label="Close edit dialog"
                className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 p-2 sm:p-1.5 rounded-xl text-[#9CA3AF] hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label htmlFor="edit-date" className="block text-xs font-medium text-[#D1D5DB]">
                    Date
                  </label>
                  <input
                    id="edit-date"
                    type="date"
                    required
                    value={editDate}
                    onChange={(e) => setEditDate(e.target.value)}
                    className="w-full rounded-xl bg-[#0E0E17] border border-[#26263A] px-3 py-2 text-sm text-[#F5F5F7] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="edit-chapters" className="block text-xs font-medium text-[#D1D5DB]">
                    Chapters
                  </label>
                  <input
                    id="edit-chapters"
                    type="number"
                    min={0}
                    max={10000}
                    required
                    value={editChapters}
                    onChange={(e) => setEditChapters(e.target.value)}
                    className="w-full rounded-xl bg-[#0E0E17] border border-[#26263A] px-3 py-2 text-sm font-mono text-[#F5F5F7] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="edit-note" className="block text-xs font-medium text-[#D1D5DB]">
                  Note
                </label>
                <textarea
                  id="edit-note"
                  rows={4}
                  maxLength={2000}
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  className="w-full rounded-xl bg-[#0E0E17] border border-[#26263A] px-3 py-2 text-sm text-[#F5F5F7] focus:outline-none focus:border-[var(--accent)] resize-y"
                />
              </div>

              <label className="flex items-center gap-2.5 text-xs text-[#D1D5DB] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={editSpoilers}
                  onChange={(e) => setEditSpoilers(e.target.checked)}
                  className="h-4 w-4 rounded border-[#32324A] bg-[#0E0E17] accent-[var(--accent)]"
                />
                Contains spoilers
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditing(null)}
                  className="px-4 py-2 rounded-xl border border-[#26263A] text-xs font-medium text-[#D1D5DB] hover:bg-[#1B1B29] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={editSaving}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl accent-bg text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                >
                  {editSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </motion.div>
  );
}
