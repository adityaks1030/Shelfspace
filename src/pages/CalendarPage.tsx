import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  List,
  Plus,
  Search,
} from 'lucide-react';
import { MotionPage } from '../components/MotionPage';
import { EmptyState } from '../components/EmptyState';
import { Modal } from '../components/Modal';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { listAllRemainingTitles } from '../lib/data';
import { listApprovedCalendarEvents, submitCalendarEvent } from '../lib/phase4a';
import { extractFriendlyError } from '../lib/firebase';
import {
  CALENDAR_EVENT_TYPES,
  formatCalendarEventType,
  isOwnerAccount,
  type CalendarEventRecord,
  type CalendarEventType,
  type TitleRecord,
} from '../types/readspace';

type FilterGroup = 'all' | 'chapter' | 'volume' | 'anime' | 'hiatus_return';

function matchesFilterGroup(type: CalendarEventType, group: FilterGroup): boolean {
  if (group === 'all') return true;
  if (group === 'chapter') return type === 'chapter';
  if (group === 'volume') return type === 'volume';
  if (group === 'anime') return type === 'anime_episode' || type === 'anime_season';
  return type === 'hiatus' || type === 'return';
}

function eventBadgeClasses(type: CalendarEventType): string {
  switch (type) {
    case 'chapter':
      return 'bg-[#7C3AED]/20 border-[#8B5CF6]/45 text-[#DDD6FE]';
    case 'volume':
      return 'bg-sky-500/15 border-sky-400/40 text-sky-200';
    case 'anime_episode':
    case 'anime_season':
      return 'bg-fuchsia-500/15 border-fuchsia-400/40 text-fuchsia-200';
    case 'hiatus':
      return 'bg-amber-500/15 border-amber-400/40 text-amber-200';
    case 'return':
      return 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200';
  }
}

function eventDotColor(type: CalendarEventType): string {
  switch (type) {
    case 'chapter':
      return 'bg-[#8B5CF6]';
    case 'volume':
      return 'bg-sky-400';
    case 'anime_episode':
    case 'anime_season':
      return 'bg-fuchsia-400';
    case 'hiatus':
      return 'bg-amber-400';
    case 'return':
      return 'bg-emerald-400';
  }
}

function toIsoDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function normalizeEventDateKey(raw: string): string {
  return raw.slice(0, 10);
}

function formatReadableDate(iso: string): string {
  const parts = iso.slice(0, 10).split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return iso;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return d.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function CalendarPage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const isAdmin = isOwnerAccount(user);

  const today = useMemo(() => new Date(), []);
  const todayKey = useMemo(() => toIsoDateKey(today), [today]);

  const [view, setView] = useState<'month' | 'list'>('month');
  const [filterGroup, setFilterGroup] = useState<FilterGroup>('all');
  const [cursorMonth, setCursorMonth] = useState(
    () => new Date(today.getFullYear(), today.getMonth(), 1),
  );
  const [selectedDayKey, setSelectedDayKey] = useState<string>(todayKey);

  const [events, setEvents] = useState<CalendarEventRecord[]>([]);
  const [loading, setLoading] = useState(true);

  // Submit event modal
  const [modalOpen, setModalOpen] = useState(false);
  const [catalog, setCatalog] = useState<TitleRecord[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [titleQuery, setTitleQuery] = useState('');
  const [selectedTitle, setSelectedTitle] = useState<TitleRecord | null>(null);
  const [eventType, setEventType] = useState<CalendarEventType>('chapter');
  const [eventDate, setEventDate] = useState(todayKey);
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadEvents = useCallback(async () => {
    setLoading(true);
    try {
      const list = await listApprovedCalendarEvents();
      setEvents(list);
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not load release calendar.'), 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void loadEvents();
  }, [loadEvents]);

  useEffect(() => {
    if (!modalOpen || catalog.length > 0) return;
    let active = true;
    setCatalogLoading(true);
    listAllRemainingTitles(null, 250)
      .then((res) => {
        if (active) setCatalog(res.items);
      })
      .catch(() => {
        if (active) showToast('Could not load catalog titles.', 'error');
      })
      .finally(() => {
        if (active) setCatalogLoading(false);
      });
    return () => {
      active = false;
    };
  }, [modalOpen, catalog.length, showToast]);

  const filteredEvents = useMemo(
    () => events.filter((ev) => matchesFilterGroup(ev.eventType, filterGroup)),
    [events, filterGroup],
  );

  const eventsByDay = useMemo(() => {
    const map = new Map<string, CalendarEventRecord[]>();
    for (const ev of filteredEvents) {
      const key = normalizeEventDateKey(ev.eventDate);
      const curr = map.get(key) ?? [];
      curr.push(ev);
      map.set(key, curr);
    }
    return map;
  }, [filteredEvents]);

  const calendarDays = useMemo(() => {
    const year = cursorMonth.getFullYear();
    const month = cursorMonth.getMonth();
    const firstWeekday = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: Array<{ key: string; day: number | null }> = [];
    for (let i = 0; i < firstWeekday; i += 1) {
      cells.push({ key: `pad-start-${i}`, day: null });
    }
    for (let day = 1; day <= daysInMonth; day += 1) {
      const key = toIsoDateKey(new Date(year, month, day));
      cells.push({ key, day });
    }
    while (cells.length % 7 !== 0) {
      cells.push({ key: `pad-end-${cells.length}`, day: null });
    }
    return cells;
  }, [cursorMonth]);

  const groupedUpcoming = useMemo(() => {
    const groups = new Map<string, CalendarEventRecord[]>();
    const sorted = [...filteredEvents].sort((a, b) => a.eventDate.localeCompare(b.eventDate));
    for (const ev of sorted) {
      const key = normalizeEventDateKey(ev.eventDate);
      const arr = groups.get(key) ?? [];
      arr.push(ev);
      groups.set(key, arr);
    }
    return Array.from(groups.entries());
  }, [filteredEvents]);

  const selectedDayEvents = eventsByDay.get(selectedDayKey) ?? [];

  const matchingCatalog = useMemo(() => {
    const needle = titleQuery.trim().toLowerCase();
    return catalog
      .filter((t) =>
        !needle ? true : t.title_lower.includes(needle) || (t.author_lower ?? '').includes(needle),
      )
      .slice(0, 12);
  }, [catalog, titleQuery]);

  const openSubmitModal = () => {
    if (!user) {
      navigate('/login', { state: { from: '/calendar' } });
      return;
    }
    setModalOpen(true);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) {
      navigate('/login', { state: { from: '/calendar' } });
      return;
    }
    if (!selectedTitle) {
      showToast('Please select a title from the catalog.', 'error');
      return;
    }
    if (!eventDate) {
      showToast('Please choose an event date.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      await submitCalendarEvent({
        titleId: selectedTitle.id,
        titleName: selectedTitle.title,
        eventType,
        eventDate,
        description: description.trim() || null,
        submittedBy: user.uid,
      });
      showToast('Event submitted for moderation.');
      setSelectedTitle(null);
      setTitleQuery('');
      setDescription('');
      setEventType('chapter');
      setEventDate(todayKey);
      setModalOpen(false);
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not submit calendar event.'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const monthLabel = cursorMonth.toLocaleDateString(undefined, {
    month: 'long',
    year: 'numeric',
  });

  const filterChips: Array<{ id: FilterGroup; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'chapter', label: 'Chapters' },
    { id: 'volume', label: 'Volumes' },
    { id: 'anime', label: 'Anime' },
    { id: 'hiatus_return', label: 'Hiatus / Return' },
  ];

  return (
    <MotionPage className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#F5F5F7]">
            Release Calendar
          </h1>
          <p className="text-sm text-[#9CA3AF] mt-1">
            Upcoming chapters, volumes, anime premieres, hiatus notices, and returns
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-1 p-1 rounded-xl glass-surface">
            <button
              type="button"
              onClick={() => setView('month')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                view === 'month'
                  ? 'bg-[#7C3AED] text-white'
                  : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
              }`}
            >
              <CalendarDays className="w-3.5 h-3.5" />
              Month
            </button>
            <button
              type="button"
              onClick={() => setView('list')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                view === 'list'
                  ? 'bg-[#7C3AED] text-white'
                  : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              Upcoming
            </button>
          </div>

          {isAdmin && (
            <button
              type="button"
              onClick={openSubmitModal}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] rounded-xl transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              Submit event
            </button>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        {filterChips.map((chip) => {
          const active = filterGroup === chip.id;
          return (
            <button
              key={chip.id}
              type="button"
              onClick={() => setFilterGroup(chip.id)}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-xl border transition-colors cursor-pointer whitespace-nowrap ${
                active
                  ? 'bg-[#7C3AED] border-[#8B5CF6] text-white'
                  : 'bg-[#14141F]/90 border-[#26263A] text-[#9CA3AF] hover:text-[#F5F5F7] hover:border-[#7C3AED]/45'
              }`}
            >
              {chip.label}
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="h-80 rounded-2xl glass-surface animate-pulse" />
      ) : view === 'month' ? (
        <div className="space-y-6">
          <div className="rounded-2xl glass-surface p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-base sm:text-lg font-semibold text-[#F5F5F7]">
                {monthLabel}
              </h2>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setCursorMonth(new Date(today.getFullYear(), today.getMonth(), 1));
                    setSelectedDayKey(todayKey);
                  }}
                  className="px-3 py-1.5 text-xs font-medium text-[#D1D5DB] hover:text-white bg-[#0A0A0F]/80 border border-[#26263A] rounded-lg transition-colors cursor-pointer"
                >
                  Today
                </button>
                <button
                  type="button"
                  aria-label="Previous month"
                  onClick={() =>
                    setCursorMonth(
                      (prev) => new Date(prev.getFullYear(), prev.getMonth() - 1, 1),
                    )
                  }
                  className="h-8 w-8 inline-flex items-center justify-center rounded-lg bg-[#0A0A0F]/80 border border-[#26263A] text-[#D1D5DB] hover:text-white cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  aria-label="Next month"
                  onClick={() =>
                    setCursorMonth(
                      (prev) => new Date(prev.getFullYear(), prev.getMonth() + 1, 1),
                    )
                  }
                  className="h-8 w-8 inline-flex items-center justify-center rounded-lg bg-[#0A0A0F]/80 border border-[#26263A] text-[#D1D5DB] hover:text-white cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-7 gap-1 sm:gap-2">
              {WEEKDAYS.map((day) => (
                <div
                  key={day}
                  className="text-center text-[11px] font-medium text-[#9CA3AF] py-1"
                >
                  {day}
                </div>
              ))}
              {calendarDays.map((cell) => {
                if (cell.day === null) {
                  return <div key={cell.key} className="min-h-[52px] sm:min-h-[86px]" />;
                }
                const dayEvents = eventsByDay.get(cell.key) ?? [];
                const isToday = cell.key === todayKey;
                const isSelected = cell.key === selectedDayKey;
                return (
                  <button
                    key={cell.key}
                    type="button"
                    onClick={() => setSelectedDayKey(cell.key)}
                    className={`min-h-[52px] sm:min-h-[86px] rounded-xl border p-1.5 sm:p-2 text-left flex flex-col justify-between transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#7C3AED]/18 border-[#8B5CF6]'
                        : isToday
                          ? 'bg-[#1C1A30]/75 border-[#7C3AED]/45'
                          : 'bg-[#0A0A0F]/55 border-[#26263A]/80 hover:border-[#7C3AED]/40'
                    }`}
                  >
                    <span
                      className={`text-xs font-medium tabular-nums ${
                        isToday ? 'text-[#C4B5FD]' : 'text-[#E5E7EB]'
                      }`}
                    >
                      {cell.day}
                    </span>

                    {dayEvents.length > 0 && (
                      <div className="space-y-1 mt-1">
                        {/* Compact dots on mobile */}
                        <div className="flex sm:hidden flex-wrap gap-1">
                          {dayEvents.slice(0, 3).map((ev) => (
                            <span
                              key={ev.id}
                              className={`h-1.5 w-1.5 rounded-full ${eventDotColor(ev.eventType)}`}
                            />
                          ))}
                        </div>
                        {/* Crisp labels on sm+ */}
                        <div className="hidden sm:flex flex-col gap-1">
                          {dayEvents.slice(0, 2).map((ev) => (
                            <span
                              key={ev.id}
                              className={`text-[10px] font-medium px-1.5 py-0.5 rounded border truncate ${eventBadgeClasses(ev.eventType)}`}
                            >
                              {ev.titleName}
                            </span>
                          ))}
                          {dayEvents.length > 2 && (
                            <span className="text-[10px] text-[#9CA3AF] tabular-nums">
                              +{dayEvents.length - 2} more
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Selected Day Events */}
          <section className="rounded-2xl glass-surface p-5 space-y-3">
            <h3 className="text-sm font-semibold text-[#F5F5F7]">
              Events on {formatReadableDate(selectedDayKey)}
            </h3>
            {selectedDayEvents.length === 0 ? (
              <p className="text-xs text-[#9CA3AF]">
                No approved events scheduled for this date.
              </p>
            ) : (
              <div className="space-y-2.5">
                {selectedDayEvents.map((ev) => (
                  <Link
                    key={ev.id}
                    to={`/titles/${ev.titleId}`}
                    className="block rounded-xl bg-[#0A0A0F]/75 border border-[#26263A] hover:border-[#8B5CF6]/55 p-3.5 transition-colors"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2 py-0.5 text-[11px] font-medium rounded-md border ${eventBadgeClasses(ev.eventType)}`}
                      >
                        {formatCalendarEventType(ev.eventType)}
                      </span>
                      <span className="text-sm font-medium text-[#F5F5F7]">
                        {ev.titleName}
                      </span>
                    </div>
                    {ev.description && (
                      <p className="text-xs text-[#9CA3AF] mt-1.5 leading-relaxed">
                        {ev.description}
                      </p>
                    )}
                  </Link>
                ))}
              </div>
            )}
          </section>
        </div>
      ) : groupedUpcoming.length === 0 ? (
        <EmptyState
          icon={CalendarDays}
          title="No calendar events yet"
          description="Submit upcoming chapter releases, volumes, anime episodes, hiatus notices, or return dates."
          actions={
            <button
              type="button"
              onClick={openSubmitModal}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] rounded-xl transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Submit event
            </button>
          }
        />
      ) : (
        <div className="space-y-5">
          {groupedUpcoming.map(([dateKey, dayEvents]) => (
            <section key={dateKey} className="space-y-2.5">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[#A78BFA]">
                {formatReadableDate(dateKey)}
              </h2>
              <div className="space-y-2.5">
                {dayEvents.map((ev) => (
                  <Link
                    key={ev.id}
                    to={`/titles/${ev.titleId}`}
                    className="block rounded-2xl glass-surface hover:border-[#8B5CF6]/55 p-4 transition-colors"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`px-2 py-0.5 text-[11px] font-medium rounded-md border ${eventBadgeClasses(ev.eventType)}`}
                        >
                          {formatCalendarEventType(ev.eventType)}
                        </span>
                        <span className="text-sm font-semibold text-[#F5F5F7]">
                          {ev.titleName}
                        </span>
                      </div>
                      <span className="text-xs text-[#9CA3AF] font-mono tabular-nums">
                        {dateKey}
                      </span>
                    </div>
                    {ev.description && (
                      <p className="text-xs text-[#9CA3AF] mt-1.5 leading-relaxed">
                        {ev.description}
                      </p>
                    )}
                  </Link>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Submit Event Modal */}
      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Submit calendar event">
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <label className="block text-xs font-medium text-[#9CA3AF]">Title *</label>
            {selectedTitle ? (
              <div className="flex items-center justify-between gap-3 rounded-xl bg-[#1C1A30] border border-[#7C3AED]/40 px-3.5 py-2.5">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[#F5F5F7] truncate">
                    {selectedTitle.title}
                  </p>
                  <p className="text-xs text-[#9CA3AF] truncate">
                    {selectedTitle.author || 'Unknown author'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedTitle(null)}
                  className="text-xs text-[#A78BFA] hover:text-white cursor-pointer shrink-0"
                >
                  Change
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="relative">
                  <Search className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={titleQuery}
                    onChange={(e) => setTitleQuery(e.target.value)}
                    placeholder="Search catalog titles..."
                    className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] pl-9 pr-3 py-2 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none"
                  />
                </div>
                <div className="max-h-40 overflow-y-auto rounded-xl border border-[#26263A] bg-[#0A0A0F] divide-y divide-[#26263A]/60">
                  {catalogLoading ? (
                    <p className="p-3 text-xs text-[#9CA3AF] text-center">Loading catalog...</p>
                  ) : matchingCatalog.length === 0 ? (
                    <p className="p-3 text-xs text-[#6B7280] text-center">No titles found.</p>
                  ) : (
                    matchingCatalog.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setSelectedTitle(t)}
                        className="w-full text-left px-3.5 py-2 hover:bg-[#1C1A30] transition-colors cursor-pointer"
                      >
                        <p className="text-xs font-medium text-[#F5F5F7] truncate">{t.title}</p>
                        <p className="text-[11px] text-[#9CA3AF] truncate">
                          {t.type ? `${t.type} · ` : ''}
                          {t.author || 'Unknown author'}
                        </p>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label htmlFor="event-type" className="block text-xs font-medium text-[#9CA3AF]">
                Event Type
              </label>
              <select
                id="event-type"
                value={eventType}
                onChange={(e) => setEventType(e.target.value as CalendarEventType)}
                className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3 py-2.5 text-sm text-[#F5F5F7] focus:border-[#8B5CF6] focus:outline-none"
              >
                {CALENDAR_EVENT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {formatCalendarEventType(t)}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="event-date" className="block text-xs font-medium text-[#9CA3AF]">
                Date *
              </label>
              <input
                id="event-date"
                type="date"
                required
                value={eventDate}
                onChange={(e) => setEventDate(e.target.value)}
                className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3 py-2.5 text-sm text-[#F5F5F7] focus:border-[#8B5CF6] focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="event-desc" className="block text-xs font-medium text-[#9CA3AF]">
              Description (optional)
            </label>
            <textarea
              id="event-desc"
              rows={3}
              maxLength={600}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. Chapter 142 releases worldwide, or Season 2 Episode 1 premiere"
              className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none resize-none"
            />
          </div>

          <p className="text-[11px] text-[#9CA3AF]">
            Events appear on the public calendar after moderator approval.
          </p>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 text-sm text-[#9CA3AF] hover:text-[#F5F5F7] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 text-sm font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-60 rounded-xl transition-colors cursor-pointer"
            >
              {submitting ? 'Submitting...' : 'Submit for Review'}
            </button>
          </div>
        </form>
      </Modal>
    </MotionPage>
  );
}
