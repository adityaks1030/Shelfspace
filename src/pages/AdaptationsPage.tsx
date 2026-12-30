import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  BookOpen,
  Building2,
  Calendar,
  Clapperboard,
  Film,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Tv,
  Upload,
} from 'lucide-react';
import { MotionPage } from '../components/MotionPage';
import { CoverImage } from '../components/CoverImage';
import { EmptyState } from '../components/EmptyState';
import { Modal } from '../components/Modal';
import { AdaptationBulkImportModal } from '../components/AdaptationBulkImportModal';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { getTitlesByIds, listAllRemainingTitles } from '../lib/data';
import {
  deletePre2027Adaptations,
  extractAdaptationReleaseYear,
  isPre2027ReleaseDate,
  listApprovedAdaptations,
  submitAdaptation,
} from '../lib/phase4a';
import { extractFriendlyError } from '../lib/firebase';
import {
  ADAPTATION_STATUSES,
  ADAPTATION_TYPES,
  isOwnerAccount,
  formatAdaptationStatus,
  formatAdaptationType,
  formatTitleType,
  LIMITS,
  TITLE_TYPES,
  type AdaptationRecord,
  type AdaptationSubmissionStatus,
  type AdaptationType,
  type TitleRecord,
  type TitleType,
} from '../types/readspace';

function adaptationStatusClass(status: AdaptationSubmissionStatus): string {
  switch (status) {
    case 'released':
      return 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200';
    case 'upcoming':
      return 'bg-[#7C3AED]/20 border-[#8B5CF6]/45 text-[#DDD6FE]';
    case 'announced':
      return 'bg-sky-500/15 border-sky-400/40 text-sky-200';
    case 'rumor':
      return 'bg-amber-500/15 border-amber-400/40 text-amber-200';
  }
}

function AdaptationTypeIcon({ type }: { type: AdaptationType }) {
  switch (type) {
    case 'anime':
      return <Tv className="w-3.5 h-3.5" />;
    case 'film':
      return <Film className="w-3.5 h-3.5" />;
    case 'live-action':
      return <Clapperboard className="w-3.5 h-3.5" />;
    default:
      return <Sparkles className="w-3.5 h-3.5" />;
  }
}

type YearFilter = 'all' | '2027' | '2028' | '2029' | '2030+' | 'tba';

const YEAR_FILTER_OPTIONS: Array<{ value: YearFilter; label: string }> = [
  { value: 'all', label: 'All upcoming' },
  { value: '2027', label: '2027' },
  { value: '2028', label: '2028' },
  { value: '2029', label: '2029' },
  { value: '2030+', label: '2030+' },
  { value: 'tba', label: 'TBA / Unannounced' },
];

function isTbaReleaseDate(releaseDate: string | null): boolean {
  if (!releaseDate) return true;
  const cleaned = releaseDate.trim().toLowerCase();
  if (!cleaned) return true;
  return (
    cleaned === 'tba' ||
    cleaned === 'tbd' ||
    cleaned === 'unannounced' ||
    cleaned === 'unknown' ||
    cleaned === 'n/a' ||
    cleaned === '-'
  );
}

function extractReleaseYear(releaseDate: string | null): number | null {
  return extractAdaptationReleaseYear(releaseDate);
}

function matchesYearFilter(releaseDate: string | null, yearFilter: YearFilter): boolean {
  if (yearFilter === 'all') return true;
  if (yearFilter === 'tba') return isTbaReleaseDate(releaseDate);
  const year = extractReleaseYear(releaseDate);
  if (year === null) return false;
  if (yearFilter === '2030+') return year >= 2030;
  return String(year) === yearFilter;
}

const SEASON_OR_MONTH_ORDER: Array<[RegExp, string]> = [
  [/\b(jan|january|winter|q1)\b/i, '01'],
  [/\b(feb|february)\b/i, '02'],
  [/\b(mar|march)\b/i, '03'],
  [/\b(apr|april|spring|q2)\b/i, '04'],
  [/\b(may)\b/i, '05'],
  [/\b(jun|june)\b/i, '06'],
  [/\b(jul|july|summer|q3)\b/i, '07'],
  [/\b(aug|august)\b/i, '08'],
  [/\b(sep|sept|september)\b/i, '09'],
  [/\b(oct|october|fall|autumn|q4)\b/i, '10'],
  [/\b(nov|november)\b/i, '11'],
  [/\b(dec|december)\b/i, '12'],
];

function getReleaseSortKey(releaseDate: string | null): string | null {
  if (isTbaReleaseDate(releaseDate)) return null;
  const trimmed = releaseDate!.trim();
  const isoMatch = trimmed.match(/^(\d{4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?/);
  if (isoMatch) {
    const year = isoMatch[1];
    const month = isoMatch[2] ? isoMatch[2].padStart(2, '0') : '99';
    const day = isoMatch[3] ? isoMatch[3].padStart(2, '0') : '99';
    return `${year}-${month}-${day}`;
  }
  const year = extractReleaseYear(trimmed);
  if (year === null) return null;
  let month = '99';
  for (const [regex, mm] of SEASON_OR_MONTH_ORDER) {
    if (regex.test(trimmed)) {
      month = mm;
      break;
    }
  }
  return `${year}-${month}-99`;
}

function formatReleaseBadge(releaseDate: string | null): string {
  if (isTbaReleaseDate(releaseDate)) return 'TBA';
  return releaseDate!.trim();
}

export function AdaptationsPage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const isAdmin = isOwnerAccount(user);

  const [tab, setTab] = useState<'confirmed' | 'rumors'>('confirmed');
  const [yearFilter, setYearFilter] = useState<YearFilter>('all');
  const [sourceTypeFilter, setSourceTypeFilter] = useState<'all' | TitleType>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | AdaptationType>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | Exclude<AdaptationSubmissionStatus, 'rumor'>>('all');

  const [items, setItems] = useState<AdaptationRecord[]>([]);
  const [covers, setCovers] = useState<Record<string, TitleRecord>>({});
  const [loading, setLoading] = useState(true);

  // Suggest, bulk import, & pre-2027 cleanup modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [cleanupModalOpen, setCleanupModalOpen] = useState(false);
  const [cleaningUp, setCleaningUp] = useState(false);
  const [catalog, setCatalog] = useState<TitleRecord[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [titleQuery, setTitleQuery] = useState('');
  const [selectedTitle, setSelectedTitle] = useState<TitleRecord | null>(null);
  const [adaptedTitleName, setAdaptedTitleName] = useState('');
  const [adaptationType, setAdaptationType] = useState<AdaptationType>('anime');
  const [status, setStatus] = useState<AdaptationSubmissionStatus>('announced');
  const [releaseDate, setReleaseDate] = useState('');
  const [studioOrProducer, setStudioOrProducer] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadAdaptations = useCallback(async () => {
    setLoading(true);
    try {
      const list = await listApprovedAdaptations();
      setItems(list);
      const uniqueIds = Array.from(new Set(list.map((a) => a.sourceTitleId).filter(Boolean)));
      if (uniqueIds.length > 0) {
        const fetched = await getTitlesByIds(uniqueIds).catch(() => []);
        const map: Record<string, TitleRecord> = {};
        for (const t of fetched) map[t.id] = t;

        // Fall back to matching by sourceTitleName if any adaptation ID wasn't found directly
        const hasUnmatched = list.some((a) => !map[a.sourceTitleId] && a.sourceTitleName.trim());
        if (hasUnmatched) {
          const { items: allTitles } = await listAllRemainingTitles(null, 250).catch(() => ({
            items: [] as TitleRecord[],
          }));
          if (allTitles.length > 0) {
            setCatalog(allTitles);
            const byLower = new Map<string, TitleRecord>();
            for (const t of allTitles) {
              const key = t.title.trim().toLowerCase();
              if (key && !byLower.has(key)) byLower.set(key, t);
              const lowerKey = t.title_lower.trim().toLowerCase();
              if (lowerKey && !byLower.has(lowerKey)) byLower.set(lowerKey, t);
            }
            for (const a of list) {
              if (!map[a.sourceTitleId]) {
                const match = byLower.get(a.sourceTitleName.trim().toLowerCase());
                if (match) map[a.sourceTitleId] = match;
              }
            }
          }
        }
        setCovers(map);
      }
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not load adaptations.'), 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void loadAdaptations();
  }, [loadAdaptations]);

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

  const titlesByLowerName = useMemo(() => {
    const map = new Map<string, TitleRecord>();
    const addTitle = (t: TitleRecord) => {
      const key = t.title.trim().toLowerCase();
      if (key && !map.has(key)) map.set(key, t);
      const lowerKey = t.title_lower.trim().toLowerCase();
      if (lowerKey && !map.has(lowerKey)) map.set(lowerKey, t);
    };
    for (const t of Object.values(covers)) addTitle(t);
    for (const t of catalog) addTitle(t);
    return map;
  }, [covers, catalog]);

  const resolveSourceTitle = useCallback(
    (item: AdaptationRecord): TitleRecord | undefined =>
      covers[item.sourceTitleId] ??
      titlesByLowerName.get(item.sourceTitleName.trim().toLowerCase()),
    [covers, titlesByLowerName],
  );

  const matchesSourceType = useCallback(
    (item: AdaptationRecord, filter: 'all' | TitleType): boolean => {
      if (filter === 'all') return true;
      return resolveSourceTitle(item)?.type === filter;
    },
    [resolveSourceTitle],
  );

  // Never display pre-2027 adaptation records on /adaptations
  const upcomingItems = useMemo(
    () => items.filter((a) => !isPre2027ReleaseDate(a.releaseDate)),
    [items],
  );
  const pre2027Count = useMemo(
    () => items.length - upcomingItems.length,
    [items.length, upcomingItems.length],
  );

  const confirmedCount = useMemo(
    () =>
      upcomingItems.filter(
        (a) =>
          a.status !== 'rumor' &&
          (typeFilter === 'all' || a.adaptationType === typeFilter) &&
          matchesSourceType(a, sourceTypeFilter) &&
          matchesYearFilter(a.releaseDate, yearFilter),
      ).length,
    [upcomingItems, typeFilter, sourceTypeFilter, yearFilter, matchesSourceType],
  );
  const rumorCount = useMemo(
    () =>
      upcomingItems.filter(
        (a) =>
          a.status === 'rumor' &&
          (typeFilter === 'all' || a.adaptationType === typeFilter) &&
          matchesSourceType(a, sourceTypeFilter) &&
          matchesYearFilter(a.releaseDate, yearFilter),
      ).length,
    [upcomingItems, typeFilter, sourceTypeFilter, yearFilter, matchesSourceType],
  );

  const yearCounts = useMemo(() => {
    const base = upcomingItems.filter((a) => {
      if (tab === 'confirmed' && a.status === 'rumor') return false;
      if (tab === 'rumors' && a.status !== 'rumor') return false;
      if (typeFilter !== 'all' && a.adaptationType !== typeFilter) return false;
      if (!matchesSourceType(a, sourceTypeFilter)) return false;
      if (tab === 'confirmed' && statusFilter !== 'all' && a.status !== statusFilter) {
        return false;
      }
      return true;
    });

    const counts: Record<YearFilter, number> = {
      all: base.length,
      '2027': 0,
      '2028': 0,
      '2029': 0,
      '2030+': 0,
      tba: 0,
    };

    for (const a of base) {
      if (isTbaReleaseDate(a.releaseDate)) {
        counts.tba += 1;
        continue;
      }
      const year = extractReleaseYear(a.releaseDate);
      if (year === 2027) counts['2027'] += 1;
      else if (year === 2028) counts['2028'] += 1;
      else if (year === 2029) counts['2029'] += 1;
      else if (year !== null && year >= 2030) counts['2030+'] += 1;
    }

    return counts;
  }, [upcomingItems, tab, typeFilter, sourceTypeFilter, statusFilter, matchesSourceType]);

  const sourceTypeCounts = useMemo(() => {
    const base = upcomingItems.filter((a) => {
      if (tab === 'confirmed' && a.status === 'rumor') return false;
      if (tab === 'rumors' && a.status !== 'rumor') return false;
      if (typeFilter !== 'all' && a.adaptationType !== typeFilter) return false;
      if (tab === 'confirmed' && statusFilter !== 'all' && a.status !== statusFilter) {
        return false;
      }
      if (!matchesYearFilter(a.releaseDate, yearFilter)) return false;
      return true;
    });

    const counts: Record<'all' | TitleType, number> = {
      all: base.length,
      manga: 0,
      manhwa: 0,
      manhua: 0,
      novel: 0,
      comic: 0,
    };

    for (const a of base) {
      const sourceType = resolveSourceTitle(a)?.type;
      if (sourceType && sourceType in counts) {
        counts[sourceType] += 1;
      }
    }

    return counts;
  }, [upcomingItems, tab, typeFilter, statusFilter, yearFilter, resolveSourceTitle]);

  const filtered = useMemo(() => {
    const matched = upcomingItems.filter((a) => {
      if (tab === 'confirmed' && a.status === 'rumor') return false;
      if (tab === 'rumors' && a.status !== 'rumor') return false;
      if (typeFilter !== 'all' && a.adaptationType !== typeFilter) return false;
      if (!matchesSourceType(a, sourceTypeFilter)) return false;
      if (tab === 'confirmed' && statusFilter !== 'all' && a.status !== statusFilter) {
        return false;
      }
      if (!matchesYearFilter(a.releaseDate, yearFilter)) return false;
      return true;
    });

    return [...matched].sort((a, b) => {
      const createdDiff = (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0);
      if (yearFilter === 'tba') {
        return createdDiff;
      }
      const keyA = getReleaseSortKey(a.releaseDate);
      const keyB = getReleaseSortKey(b.releaseDate);
      if (keyA && keyB) {
        const cmp = keyA.localeCompare(keyB);
        if (cmp !== 0) return cmp;
        return createdDiff;
      }
      if (keyA && !keyB) return -1;
      if (!keyA && keyB) return 1;
      return createdDiff;
    });
  }, [upcomingItems, tab, yearFilter, sourceTypeFilter, typeFilter, statusFilter, matchesSourceType]);

  const hasActiveFilters =
    yearFilter !== 'all' ||
    sourceTypeFilter !== 'all' ||
    typeFilter !== 'all' ||
    (tab === 'confirmed' && statusFilter !== 'all');

  const matchingCatalog = useMemo(() => {
    const needle = titleQuery.trim().toLowerCase();
    return catalog
      .filter((t) =>
        !needle ? true : t.title_lower.includes(needle) || (t.author_lower ?? '').includes(needle),
      )
      .slice(0, 12);
  }, [catalog, titleQuery]);

  const openSuggestModal = () => {
    if (!user) {
      navigate('/login', { state: { from: '/adaptations' } });
      return;
    }
    setModalOpen(true);
  };

  const resetForm = () => {
    setSelectedTitle(null);
    setTitleQuery('');
    setAdaptedTitleName('');
    setAdaptationType('anime');
    setStatus('announced');
    setReleaseDate('');
    setStudioOrProducer('');
    setNotes('');
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) {
      navigate('/login', { state: { from: '/adaptations' } });
      return;
    }
    if (!selectedTitle) {
      showToast('Please select a source title from the catalog.', 'error');
      return;
    }
    if (!adaptedTitleName.trim()) {
      showToast('Please enter the adapted title name.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      await submitAdaptation({
        sourceTitleId: selectedTitle.id,
        sourceTitleName: selectedTitle.title,
        adaptedTitleName: adaptedTitleName.trim(),
        adaptationType,
        status,
        releaseDate: releaseDate.trim() || null,
        studioOrProducer: studioOrProducer.trim() || null,
        notes: notes.trim() || null,
        submittedBy: user.uid,
      });
      showToast('Adaptation submitted for moderation.');
      resetForm();
      setModalOpen(false);
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not submit adaptation.'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <MotionPage className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#F5F5F7]">
            Adaptations
          </h1>
          <p className="text-sm text-[#9CA3AF] mt-1">
            Confirmed anime, live-action, and film adaptations alongside tracked rumors
          </p>
        </div>

        {isAdmin && (
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {pre2027Count > 0 && (
              <button
                type="button"
                onClick={() => setCleanupModalOpen(true)}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-rose-200 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/35 hover:border-rose-400/60 rounded-xl transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-4 h-4 text-rose-300" />
                Delete Pre-2027 ({pre2027Count})
              </button>
            )}
            <button
              type="button"
              onClick={() => setImportModalOpen(true)}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-[#E5E2F8] bg-[#14141F]/90 hover:bg-[#1C1A30] border border-[#7C3AED]/40 hover:border-[#8B5CF6]/70 rounded-xl transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Upload className="w-4 h-4 text-[#A78BFA]" />
              Bulk Import Adaptations CSV
            </button>
            <button
              type="button"
              onClick={openSuggestModal}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] rounded-xl transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              Add Adaptation
            </button>
          </div>
        )}
      </div>

      {/* Tabs + Filters */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="inline-flex items-center gap-1 p-1 rounded-xl glass-surface w-fit">
          <button
            type="button"
            onClick={() => setTab('confirmed')}
            className={`px-4 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
              tab === 'confirmed'
                ? 'bg-[#7C3AED] text-white'
                : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
            }`}
          >
            Confirmed ({confirmedCount})
          </button>
          <button
            type="button"
            onClick={() => setTab('rumors')}
            className={`px-4 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
              tab === 'rumors'
                ? 'bg-[#7C3AED] text-white'
                : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
            }`}
          >
            Rumors ({rumorCount})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Filter by release year"
            value={yearFilter}
            onChange={(e) => setYearFilter(e.target.value as YearFilter)}
            className="rounded-xl bg-[#14141F]/90 border border-[#26263A] px-3 py-2 text-xs font-medium text-[#F5F5F7] focus:border-[#8B5CF6] focus:outline-none tabular-nums"
          >
            {YEAR_FILTER_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label} ({yearCounts[opt.value]})
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by source type"
            value={sourceTypeFilter}
            onChange={(e) => setSourceTypeFilter(e.target.value as 'all' | TitleType)}
            className="rounded-xl bg-[#14141F]/90 border border-[#26263A] px-3 py-2 text-xs font-medium text-[#F5F5F7] focus:border-[#8B5CF6] focus:outline-none tabular-nums"
          >
            <option value="all">All source types ({sourceTypeCounts.all})</option>
            {TITLE_TYPES.map((t) => (
              <option key={t} value={t}>
                {formatTitleType(t)} ({sourceTypeCounts[t]})
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by adaptation type"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'all' | AdaptationType)}
            className="rounded-xl bg-[#14141F]/90 border border-[#26263A] px-3 py-2 text-xs font-medium text-[#F5F5F7] focus:border-[#8B5CF6] focus:outline-none"
          >
            <option value="all">All types</option>
            {ADAPTATION_TYPES.map((t) => (
              <option key={t} value={t}>
                {formatAdaptationType(t)}
              </option>
            ))}
          </select>

          {tab === 'confirmed' && (
            <select
              aria-label="Filter by adaptation status"
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(
                  e.target.value as 'all' | Exclude<AdaptationSubmissionStatus, 'rumor'>,
                )
              }
              className="rounded-xl bg-[#14141F]/90 border border-[#26263A] px-3 py-2 text-xs font-medium text-[#F5F5F7] focus:border-[#8B5CF6] focus:outline-none"
            >
              <option value="all">All statuses</option>
              <option value="announced">Announced</option>
              <option value="upcoming">Upcoming</option>
              <option value="released">Released</option>
            </select>
          )}
        </div>
      </div>

      {/* Results */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div key={idx} className="h-44 rounded-2xl glass-surface animate-pulse" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={Clapperboard}
          title={
            tab === 'confirmed' ? 'No confirmed adaptations found' : 'No rumored adaptations yet'
          }
          description={
            upcomingItems.length === 0
              ? 'Know about an announced or rumored upcoming adaptation? Submit one for moderator review.'
              : 'Try clearing the year, source type, type, or status filter to see more adaptations.'
          }
          actions={
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setYearFilter('all');
                    setSourceTypeFilter('all');
                    setTypeFilter('all');
                    setStatusFilter('all');
                  }}
                  className="px-4 py-2 text-xs font-medium text-[#E5E2F8] bg-[#14141F]/90 hover:bg-[#1C1A30] border border-[#26263A] rounded-xl transition-colors cursor-pointer"
                >
                  Clear filters
                </button>
              )}
              {isAdmin && (
                <button
                  type="button"
                  onClick={openSuggestModal}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] rounded-xl transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Adaptation
                </button>
              )}
            </div>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((item) => {
            const source = resolveSourceTitle(item);
            const sourceHref = `/titles/${source?.id ?? item.sourceTitleId}`;
            return (
              <article
                key={item.id}
                className="rounded-2xl glass-surface p-4 sm:p-5 flex gap-4 hover:border-[#8B5CF6]/45 transition-colors"
              >
                <Link
                  to={sourceHref}
                  className="w-24 sm:w-28 shrink-0 rounded-xl overflow-hidden border border-[#26263A] self-start"
                >
                  <CoverImage
                    src={source?.cover_url ?? null}
                    title={item.sourceTitleName}
                    author={source?.author ?? null}
                    type={source?.type ?? null}
                    size="sm"
                  />
                </Link>

                <div className="min-w-0 flex-1 flex flex-col justify-between gap-3">
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-md bg-[#1C1A30] border border-[#7C3AED]/30 text-[#E5E2F8]">
                        <AdaptationTypeIcon type={item.adaptationType} />
                        {formatAdaptationType(item.adaptationType)}
                      </span>
                      <span
                        className={`px-2 py-0.5 text-[11px] font-medium rounded-md border ${adaptationStatusClass(item.status)}`}
                      >
                        {formatAdaptationStatus(item.status)}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-md border tabular-nums ${
                          isTbaReleaseDate(item.releaseDate)
                            ? 'bg-[#14141F]/90 border-[#26263A] text-[#9CA3AF]'
                            : 'bg-[#14141F]/90 border-[#7C3AED]/35 text-[#DDD6FE]'
                        }`}
                      >
                        <Calendar className="w-3 h-3 text-[#A78BFA]" />
                        {formatReleaseBadge(item.releaseDate)}
                      </span>
                    </div>

                    <div>
                      <h2 className="text-base font-semibold text-[#F5F5F7] leading-snug line-clamp-2">
                        {item.adaptedTitleName}
                      </h2>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#9CA3AF] mt-1">
                        <span>
                          From{' '}
                          <Link
                            to={sourceHref}
                            className="text-[#C4B5FD] hover:text-white underline-offset-2 hover:underline transition-colors"
                          >
                            {item.sourceTitleName}
                          </Link>
                        </span>
                        {source?.type && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium rounded bg-[#14141F]/90 border border-[#26263A] text-[#D1D5DB]">
                            <BookOpen className="w-2.5 h-2.5 text-[#A78BFA]" />
                            {formatTitleType(source.type)}
                          </span>
                        )}
                      </div>
                    </div>

                    {item.studioOrProducer && (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#D1D5DB]">
                        <span className="inline-flex items-center gap-1">
                          <Building2 className="w-3.5 h-3.5 text-[#A78BFA]" />
                          {item.studioOrProducer}
                        </span>
                      </div>
                    )}

                    {item.notes && (
                      <p className="text-xs text-[#9CA3AF] leading-relaxed line-clamp-3">
                        {item.notes}
                      </p>
                    )}
                  </div>

                  <div>
                    <Link
                      to={sourceHref}
                      className="text-xs font-medium text-[#A78BFA] hover:text-[#C4B5FD] transition-colors"
                    >
                      View source title →
                    </Link>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Suggest Adaptation Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Suggest an adaptation"
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <label className="block text-xs font-medium text-[#9CA3AF]">
              Source Title *
            </label>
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
                        onClick={() => {
                          setSelectedTitle(t);
                          if (!adaptedTitleName.trim()) setAdaptedTitleName(t.title);
                        }}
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

          <div className="space-y-1.5">
            <label htmlFor="adapted-name" className="block text-xs font-medium text-[#9CA3AF]">
              Adapted Title Name *
            </label>
            <input
              id="adapted-name"
              type="text"
              required
              maxLength={LIMITS.TITLE_MAX}
              value={adaptedTitleName}
              onChange={(e) => setAdaptedTitleName(e.target.value)}
              placeholder="e.g. Solo Leveling Season 2"
              className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label htmlFor="adapt-type" className="block text-xs font-medium text-[#9CA3AF]">
                Type
              </label>
              <select
                id="adapt-type"
                value={adaptationType}
                onChange={(e) => setAdaptationType(e.target.value as AdaptationType)}
                className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3 py-2.5 text-sm text-[#F5F5F7] focus:border-[#8B5CF6] focus:outline-none"
              >
                {ADAPTATION_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {formatAdaptationType(t)}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="adapt-status" className="block text-xs font-medium text-[#9CA3AF]">
                Status
              </label>
              <select
                id="adapt-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as AdaptationSubmissionStatus)}
                className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3 py-2.5 text-sm text-[#F5F5F7] focus:border-[#8B5CF6] focus:outline-none"
              >
                {ADAPTATION_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {formatAdaptationStatus(s)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label htmlFor="adapt-release" className="block text-xs font-medium text-[#9CA3AF]">
                Release Date (optional)
              </label>
              <input
                id="adapt-release"
                type="text"
                maxLength={60}
                value={releaseDate}
                onChange={(e) => setReleaseDate(e.target.value)}
                placeholder="e.g. Jan 2027 or TBD"
                className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="adapt-studio" className="block text-xs font-medium text-[#9CA3AF]">
                Studio / Producer (optional)
              </label>
              <input
                id="adapt-studio"
                type="text"
                maxLength={120}
                value={studioOrProducer}
                onChange={(e) => setStudioOrProducer(e.target.value)}
                placeholder="e.g. A-1 Pictures"
                className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="adapt-notes" className="block text-xs font-medium text-[#9CA3AF]">
              Notes / Source (optional)
            </label>
            <textarea
              id="adapt-notes"
              rows={3}
              maxLength={1000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Any announcement details or helpful context..."
              className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none resize-none"
            />
          </div>

          <p className="text-[11px] text-[#9CA3AF]">
            Submissions are reviewed by a moderator before appearing publicly.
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

      {isAdmin && (
        <AdaptationBulkImportModal
          open={importModalOpen}
          onClose={() => setImportModalOpen(false)}
          existingAdaptations={items}
          onImported={loadAdaptations}
        />
      )}

      {isAdmin && (
        <Modal
          open={cleanupModalOpen}
          onClose={() => {
            if (!cleaningUp) setCleanupModalOpen(false);
          }}
          title="Delete pre-2027 adaptations?"
        >
          <div className="space-y-4">
            <p className="text-sm text-[#D1D5DB] leading-relaxed">
              This will permanently delete all adaptation documents (approved and pending) whose{' '}
              <span className="font-mono text-[#F5F5F7]">releaseDate</span> is before 2027 (such as
              2013–2026). Documents for 2027, 2028, 2029, 2030+, or TBA/empty will be kept.
            </p>
            <div className="rounded-xl bg-[#0A0A0F] border border-[#26263A] p-3.5 text-xs text-[#9CA3AF] space-y-1">
              <p>
                Approved pre-2027 found right now:{' '}
                <span className="font-mono font-semibold text-rose-300">{pre2027Count}</span>
              </p>
              <p>
                Approved 2027+ / TBA kept:{' '}
                <span className="font-mono font-semibold text-emerald-300">
                  {upcomingItems.length}
                </span>
              </p>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={cleaningUp}
                onClick={() => setCleanupModalOpen(false)}
                className="px-4 py-2 text-xs font-medium text-[#9CA3AF] hover:text-[#F5F5F7] cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={cleaningUp}
                onClick={async () => {
                  setCleaningUp(true);
                  try {
                    const result = await deletePre2027Adaptations();
                    showToast(
                      `Deleted ${result.deletedCount} pre-2027 adaptations. ${result.remainingCount} remain.`,
                    );
                    setCleanupModalOpen(false);
                    await loadAdaptations();
                  } catch (err) {
                    showToast(
                      extractFriendlyError(err, 'Could not delete pre-2027 adaptations.'),
                      'error',
                    );
                  } finally {
                    setCleaningUp(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 rounded-xl transition-colors cursor-pointer disabled:opacity-60"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {cleaningUp ? 'Deleting...' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </MotionPage>
  );
}
