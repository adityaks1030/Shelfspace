import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  CalendarDays,
  Check,
  Clapperboard,
  Database,
  Download,
  ExternalLink,
  FileText,
  Globe2,
  ImagePlus,
  Link2,
  Loader2,
  Search,
  ShieldCheck,
  Sparkles,
  Tags,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { MotionPage } from '../components/MotionPage';
import { EmptyState } from '../components/EmptyState';
import { StatusBadge } from '../components/Badges';
import { BackfillPanel } from '../components/BackfillPanel';
import { WorldRatingCsvPanel } from '../components/WorldRatingCsvPanel';
import { FullBackfillPanel } from '../components/FullBackfillPanel';
import { CatalogCleanupCard } from '../components/CatalogCleanupCard';
import { SectionHeader } from '../components/SectionHeader';
import { AdaptationBulkImportModal } from '../components/AdaptationBulkImportModal';
import { CalendarEventBulkImportModal } from '../components/CalendarEventBulkImportModal';
import { CoverBackfillModal } from '../components/CoverBackfillModal';
import { CoverUrlCsvModal } from '../components/CoverUrlCsvModal';
import { ClearNovelCoversModal } from '../components/ClearNovelCoversModal';
import { ClearAllCoversModal } from '../components/ClearAllCoversModal';
import { FixTruncatedTitlesModal } from '../components/FixTruncatedTitlesModal';
import { DescriptionBackfillModal } from '../components/DescriptionBackfillModal';
import { CharacterCsvModal } from '../components/CharacterCsvModal';
import { RelatedTitlesCsvModal } from '../components/RelatedTitlesCsvModal';
import { WhereToReadCsvModal } from '../components/WhereToReadCsvModal';
import { BulkOfficialLinksModal } from '../components/BulkOfficialLinksModal';
import { AutoEnrichModal } from '../components/AutoEnrichModal';
import { CoverImage } from '../components/CoverImage';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  approveExternalDiscussion,
  approveSuggestion,
  BACKUP_COLLECTIONS,
  clearSeededTitleStats,
  deleteExternalDiscussion,
  exportCollectionsBackup,
  listAllRemainingTitles,
  listPendingExternalDiscussions,
  listPendingSuggestions,
  rejectSuggestion,
  seedExampleRichMetadata,
  seedTitleActivityStats,
  updateTitleWorldRating,
  type BackupCollectionName,
} from '../lib/data';
import {
  approveAdaptation,
  approveCalendarEvent,
  listPendingAdaptations,
  listPendingCalendarEvents,
  rejectAdaptation,
  rejectCalendarEvent,
} from '../lib/phase4a';
import { updateTitleCoverUrl } from '../lib/coverBackfill';
import { extractFriendlyError } from '../lib/firebase';
import {
  isOwnerAccount,
  formatAdaptationStatus,
  formatAdaptationType,
  formatCalendarEventType,
  type AdaptationRecord,
  type CalendarEventRecord,
  type ExternalDiscussionRecord,
  type TitleRecord,
  type TitleSuggestionRecord,
} from '../types/readspace';

export function ModerationPage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const isAdmin = isOwnerAccount(user);

  const [tab, setTab] = useState<'queue' | 'world' | 'backfill'>('queue');
  const [suggestions, setSuggestions] = useState<TitleSuggestionRecord[]>([]);
  const [pendingExternal, setPendingExternal] = useState<ExternalDiscussionRecord[]>([]);
  const [pendingAdaptations, setPendingAdaptations] = useState<AdaptationRecord[]>([]);
  const [pendingEvents, setPendingEvents] = useState<CalendarEventRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [adaptImportOpen, setAdaptImportOpen] = useState(false);
  const [eventImportOpen, setEventImportOpen] = useState(false);
  const [coverBackfillOpen, setCoverBackfillOpen] = useState(false);
  const [coverCsvOpen, setCoverCsvOpen] = useState(false);
  const [clearNovelCoversOpen, setClearNovelCoversOpen] = useState(false);
  const [clearAllCoversOpen, setClearAllCoversOpen] = useState(false);
  const [fixTruncatedOpen, setFixTruncatedOpen] = useState(false);
  const [descBackfillOpen, setDescBackfillOpen] = useState(false);
  const [characterCsvOpen, setCharacterCsvOpen] = useState(false);
  const [relatedTitlesCsvOpen, setRelatedTitlesCsvOpen] = useState(false);
  const [whereToReadCsvOpen, setWhereToReadCsvOpen] = useState(false);
  const [bulkOfficialLinksOpen, setBulkOfficialLinksOpen] = useState(false);
  const [autoEnrichOpen, setAutoEnrichOpen] = useState(false);

  useEffect(() => {
    if (isAdmin && searchParams.get('importAdaptations') === '1') {
      setTab('queue');
      setAdaptImportOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete('importAdaptations');
      setSearchParams(next, { replace: true });
    }
  }, [isAdmin, searchParams, setSearchParams]);

  // World Rating editor state
  const [worldMode, setWorldMode] = useState<'scores' | 'full'>('scores');
  const [worldTitles, setWorldTitles] = useState<TitleRecord[]>([]);
  const [worldLoaded, setWorldLoaded] = useState(false);
  const [worldLoading, setWorldLoading] = useState(false);
  const [worldQuery, setWorldQuery] = useState('');
  const [worldDrafts, setWorldDrafts] = useState<Record<string, { score: string; source: string }>>({});
  const [coverDrafts, setCoverDrafts] = useState<Record<string, string>>({});
  const [coverSavingId, setCoverSavingId] = useState<string | null>(null);
  const [worldSavingId, setWorldSavingId] = useState<string | null>(null);

  // Debug Seed activity & example rich data state
  const [seeding, setSeeding] = useState(false);
  const [seedingExamples, setSeedingExamples] = useState(false);
  const [clearingSeed, setClearingSeed] = useState(false);
  const [seedMessage, setSeedMessage] = useState<string | null>(null);
  const [activeBackupKey, setActiveBackupKey] = useState<string | null>(null);
  const [backupProgress, setBackupProgress] = useState<string | null>(null);
  const [backupSummary, setBackupSummary] = useState<{
    text: string;
    partial: boolean;
  } | null>(null);

  const fetchQueue = useCallback(async () => {
    if (!isAdmin) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [pending, extNotes, adaptList, eventList] = await Promise.all([
        listPendingSuggestions(),
        listPendingExternalDiscussions(),
        listPendingAdaptations().catch(() => []),
        listPendingCalendarEvents().catch(() => []),
      ]);
      setSuggestions(pending);
      setPendingExternal(extNotes);
      setPendingAdaptations(adaptList);
      setPendingEvents(eventList);
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not load moderation queue.'), 'error');
    } finally {
      setLoading(false);
    }
  }, [isAdmin, showToast]);

  useEffect(() => {
    void fetchQueue();
  }, [fetchQueue]);

  const loadWorldTitles = useCallback(async () => {
    if (!isAdmin || worldLoaded || worldLoading) return;
    setWorldLoading(true);
    try {
      const { items } = await listAllRemainingTitles(null, 250);
      setWorldTitles(items);
      const drafts: Record<string, { score: string; source: string }> = {};
      const covers: Record<string, string> = {};
      for (const item of items) {
        drafts[item.id] = {
          score: item.world_rating !== null ? String(item.world_rating) : '',
          source: item.world_rating_source ?? 'MAL',
        };
        covers[item.id] = item.cover_url ?? '';
      }
      setWorldDrafts(drafts);
      setCoverDrafts(covers);
      setWorldLoaded(true);
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not load titles for World Ratings.'), 'error');
    } finally {
      setWorldLoading(false);
    }
  }, [isAdmin, worldLoaded, worldLoading, showToast]);

  useEffect(() => {
    if (tab === 'world' && !worldLoaded && !worldLoading) {
      void loadWorldTitles();
    }
  }, [tab, worldLoaded, worldLoading, loadWorldTitles]);

  const handleApprove = async (item: TitleSuggestionRecord) => {
    if (!user) return;
    setBusyId(item.id);
    try {
      await approveSuggestion(item, user.uid);
      setSuggestions((prev) => prev.filter((s) => s.id !== item.id));
      showToast(`Approved suggestion for "${item.title_name}".`);
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not approve suggestion.'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (item: TitleSuggestionRecord) => {
    if (!user) return;
    setBusyId(item.id);
    try {
      await rejectSuggestion(item.id, user.uid);
      setSuggestions((prev) => prev.filter((s) => s.id !== item.id));
      showToast('Suggestion rejected.', 'info');
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not reject suggestion.'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleApproveExternal = async (note: ExternalDiscussionRecord) => {
    setBusyId(note.id);
    try {
      await approveExternalDiscussion(note.id);
      setPendingExternal((prev) => prev.filter((n) => n.id !== note.id));
      showToast('Approved external discussion note.');
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not approve note.'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteExternal = async (note: ExternalDiscussionRecord) => {
    setBusyId(note.id);
    try {
      await deleteExternalDiscussion(note.id);
      setPendingExternal((prev) => prev.filter((n) => n.id !== note.id));
      showToast('External discussion note deleted.', 'info');
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not delete note.'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleApproveAdaptation = async (item: AdaptationRecord) => {
    setBusyId(item.id);
    try {
      await approveAdaptation(item);
      setPendingAdaptations((prev) => prev.filter((a) => a.id !== item.id));
      showToast(`Approved adaptation "${item.adaptedTitleName}".`);
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not approve adaptation.'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleRejectAdaptation = async (item: AdaptationRecord) => {
    setBusyId(item.id);
    try {
      await rejectAdaptation(item.id);
      setPendingAdaptations((prev) => prev.filter((a) => a.id !== item.id));
      showToast('Adaptation submission rejected.', 'info');
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not reject adaptation.'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleApproveEvent = async (item: CalendarEventRecord) => {
    setBusyId(item.id);
    try {
      await approveCalendarEvent(item);
      setPendingEvents((prev) => prev.filter((e) => e.id !== item.id));
      showToast(`Approved calendar event for "${item.titleName}".`);
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not approve calendar event.'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleRejectEvent = async (item: CalendarEventRecord) => {
    setBusyId(item.id);
    try {
      await rejectCalendarEvent(item.id);
      setPendingEvents((prev) => prev.filter((e) => e.id !== item.id));
      showToast('Calendar event rejected.', 'info');
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not reject calendar event.'), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleWorldSave = async (title: TitleRecord) => {
    const draft = worldDrafts[title.id] ?? { score: '', source: 'MAL' };
    const trimmedScore = draft.score.trim();
    const parsed = trimmedScore === '' ? null : Number(trimmedScore);
    if (parsed !== null && (!Number.isFinite(parsed) || parsed < 0 || parsed > 10)) {
      showToast('Enter a World rating between 0 and 10.', 'error');
      return;
    }
    const cleanSource = parsed === null ? null : draft.source.trim() || 'External';

    setWorldSavingId(title.id);
    try {
      await updateTitleWorldRating(title.id, parsed, cleanSource);
      const rounded = parsed === null ? null : Math.round(parsed * 10) / 10;
      setWorldTitles((prev) =>
        prev.map((t) =>
          t.id === title.id
            ? { ...t, world_rating: rounded, world_rating_source: cleanSource }
            : t,
        ),
      );
      setWorldDrafts((prev) => ({
        ...prev,
        [title.id]: {
          score: rounded !== null ? String(rounded) : '',
          source: cleanSource ?? 'MAL',
        },
      }));
      showToast(
        rounded !== null
          ? `Saved World rating ${rounded.toFixed(1)} (${cleanSource}) for "${title.title}".`
          : `Cleared World rating for "${title.title}".`,
      );
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not save World rating.'), 'error');
    } finally {
      setWorldSavingId(null);
    }
  };

  const handleWorldClear = async (title: TitleRecord) => {
    setWorldSavingId(title.id);
    try {
      await updateTitleWorldRating(title.id, null, null);
      setWorldTitles((prev) =>
        prev.map((t) =>
          t.id === title.id ? { ...t, world_rating: null, world_rating_source: null } : t,
        ),
      );
      setWorldDrafts((prev) => ({
        ...prev,
        [title.id]: { score: '', source: 'MAL' },
      }));
      showToast(`Cleared World rating for "${title.title}".`, 'info');
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not clear World rating.'), 'error');
    } finally {
      setWorldSavingId(null);
    }
  };

  const handleSeedActivity = async () => {
    setSeeding(true);
    setSeedMessage(null);
    try {
      const { items } = await listAllRemainingTitles(null, 250);
      if (items.length === 0) {
        showToast('Import titles first before seeding shelf activity.', 'info');
        return;
      }
      const res = await seedTitleActivityStats(items);
      const msg = `Seeded activity on ${res.seededCount} distinct titles (${res.popularCount} Popular, ${res.trendingCount} Trending, ${res.gemsCount} Hidden Gems). Open Browse to see differentiated shelves.`;
      setSeedMessage(msg);
      showToast(`Seeded activity on ${res.seededCount} titles.`);
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not seed activity.'), 'error');
    } finally {
      setSeeding(false);
    }
  };

  const handleSeedExamples = async () => {
    setSeedingExamples(true);
    setSeedMessage(null);
    try {
      const { items } = await listAllRemainingTitles(null, 500);
      if (items.length === 0) {
        showToast('Import titles first before adding example links.', 'info');
        return;
      }
      const res = await seedExampleRichMetadata(items);
      const msg =
        res.updatedTitles > 0
          ? `Added example links & characters to ${res.updatedTitles} title${res.updatedTitles === 1 ? '' : 's'}: ${res.matchedNames.join(', ')}.`
          : res.skippedCount > 0
            ? `Matching popular titles already have those example links & characters (${res.skippedCount} checked).`
            : 'No matching popular titles (One Piece, Solo Leveling, Frieren, Omniscient Reader, Berserk, Tower of God, The Hero\'s Savior) were found in the catalog.';
      setSeedMessage(msg);
      showToast(
        res.updatedTitles > 0
          ? `Updated ${res.updatedTitles} title${res.updatedTitles === 1 ? '' : 's'}.`
          : 'No new example entries needed.',
        res.updatedTitles > 0 ? 'success' : 'info',
      );
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not seed example metadata.'), 'error');
    } finally {
      setSeedingExamples(false);
    }
  };

  const handleClearSeeded = async () => {
    setClearingSeed(true);
    setSeedMessage(null);
    try {
      const removed = await clearSeededTitleStats();
      const msg = `Removed ${removed} seeded activity record${removed === 1 ? '' : 's'}.`;
      setSeedMessage(msg);
      showToast(msg, 'info');
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not clear seeded activity.'), 'error');
    } finally {
      setClearingSeed(false);
    }
  };

  const backupPresets: Array<{
    key: string;
    label: string;
    filename: string;
    collections: readonly BackupCollectionName[];
  }> = [
    {
      key: 'titles',
      label: 'Backup titles',
      filename: 'titles_backup.json',
      collections: ['titles'],
    },
    {
      key: 'social',
      label: 'Backup ratings+reviews',
      filename: 'social_backup.json',
      collections: ['ratings', 'reviews', 'review_likes', 'review_replies'],
    },
    {
      key: 'user',
      label: 'Backup profiles+library',
      filename: 'user_backup.json',
      collections: ['profiles', 'user_library', 'title_suggestions'],
    },
    {
      key: 'all',
      label: 'Backup everything (slow)',
      filename: 'shelfspace_backup.json',
      collections: BACKUP_COLLECTIONS,
    },
  ];

  const handleRunBackup = async (preset: (typeof backupPresets)[number]) => {
    setActiveBackupKey(preset.key);
    setBackupProgress(`Starting ${preset.label} (0/${preset.collections.length} collections · 0 docs)...`);
    setBackupSummary(null);
    try {
      const result = await exportCollectionsBackup(
        preset.collections,
        ({ collection: name, index, total, phase, count, totalDocs }) => {
          if (phase === 'reading') {
            setBackupProgress(
              `Reading ${name} (${index}/${total}) · ${totalDocs} docs collected so far...`,
            );
          } else if (phase === 'done') {
            setBackupProgress(
              `Finished ${name} (${count ?? 0} docs) · ${index}/${total} collections · ${totalDocs} docs total`,
            );
          } else if (phase === 'waiting') {
            setBackupProgress(
              `Paused 1s after ${name} (${index}/${total}) · ${totalDocs} docs collected so far...`,
            );
          }
        },
        1000,
      );

      const json = JSON.stringify(result.payload, null, 2);
      const blob = new Blob([json], { type: 'application/json;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = preset.filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);

      const exportedParts = result.exportedCollections.map(
        (name) => `${name}: ${result.counts[name] ?? 0}`,
      );
      if (result.stoppedOnQuota) {
        const skippedText = result.skippedCollections.join(', ');
        setBackupSummary({
          partial: true,
          text: `Saved partial ${preset.filename} — stopped at "${result.failedCollection}" due to Firestore quota limit. Exported (${result.totalDocs} docs): ${exportedParts.length > 0 ? exportedParts.join(' · ') : 'none'}. Not exported: ${skippedText}.`,
        });
        showToast(
          `Quota limit hit on "${result.failedCollection}". Saved partial ${preset.filename}.`,
          'info',
        );
      } else {
        setBackupSummary({
          partial: false,
          text: `Downloaded ${preset.filename} (${result.totalDocs} docs total — ${exportedParts.join(' · ')})`,
        });
        showToast(`Downloaded ${preset.filename}.`);
      }
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not export backup.'), 'error');
    } finally {
      setActiveBackupKey(null);
      setBackupProgress(null);
    }
  };

  if (!isAdmin) {
    return (
      <MotionPage className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
        <EmptyState
          icon={ShieldCheck}
          title="Restricted to owner/mod only"
          description="Only the verified catalog owner account can review suggestions, clean up genres, backfill covers, or run bulk tools."
          actions={
            <Link
              to="/browse"
              className="px-5 py-2.5 text-sm font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] rounded-xl transition-colors"
            >
              Back to Browse
            </Link>
          }
        />
      </MotionPage>
    );
  }

  return (
    <MotionPage className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#F5F5F7]">
            Moderation
          </h1>
          <p className="text-sm text-[#9CA3AF] mt-1 tabular-nums">
            {loading
              ? 'Loading pending items...'
              : `${suggestions.length + pendingExternal.length + pendingAdaptations.length + pendingEvents.length} pending`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl glass-surface max-w-full">
          <button
            type="button"
            onClick={() => setTab('queue')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
              tab === 'queue'
                ? 'bg-[#7C3AED] text-white'
                : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            Queue ({suggestions.length + pendingExternal.length + pendingAdaptations.length + pendingEvents.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('world')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
              tab === 'world'
                ? 'bg-[#7C3AED] text-white'
                : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
            }`}
          >
            <Globe2 className="w-3.5 h-3.5" />
            World Ratings
          </button>
          <button
            type="button"
            onClick={() => setTab('backfill')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
              tab === 'backfill'
                ? 'bg-[#7C3AED] text-white'
                : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
            }`}
          >
            <Tags className="w-3.5 h-3.5" />
            Backfill &amp; Cleanup
          </button>
          <button
            type="button"
            onClick={() => setAutoEnrichOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-[#7C3AED] hover:bg-[#8B5CF6] text-white transition-colors cursor-pointer whitespace-nowrap shadow-sm shadow-[#7C3AED]/30"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Auto-Enrich All Missing
          </button>
          <button
            type="button"
            onClick={() => setCoverBackfillOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-[#1C1A30] hover:bg-[#272342] text-[#E5E2F8] border border-[#7C3AED]/35 transition-colors cursor-pointer whitespace-nowrap"
          >
            <ImagePlus className="w-3.5 h-3.5 text-[#A78BFA]" />
            Backfill Missing Covers
          </button>
          <button
            type="button"
            onClick={() => setDescBackfillOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-[#1C1A30] hover:bg-[#272342] text-[#E5E2F8] border border-[#7C3AED]/35 transition-colors cursor-pointer whitespace-nowrap"
          >
            <FileText className="w-3.5 h-3.5 text-[#A78BFA]" />
            Backfill Descriptions (MangaDex+Kitsu)
          </button>
          <button
            type="button"
            onClick={() => setCharacterCsvOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-[#1C1A30] hover:bg-[#272342] text-[#E5E2F8] border border-[#7C3AED]/35 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Users className="w-3.5 h-3.5 text-[#A78BFA]" />
            Characters Backfill CSV
          </button>
          <button
            type="button"
            onClick={() => setRelatedTitlesCsvOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-[#1C1A30] hover:bg-[#272342] text-[#E5E2F8] border border-[#7C3AED]/35 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Link2 className="w-3.5 h-3.5 text-[#A78BFA]" />
            Related Titles CSV
          </button>
          <button
            type="button"
            onClick={() => setWhereToReadCsvOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-[#1C1A30] hover:bg-[#272342] text-[#E5E2F8] border border-[#7C3AED]/35 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Link2 className="w-3.5 h-3.5 text-[#A78BFA]" />
            Where to Read CSV
          </button>
          <button
            type="button"
            onClick={() => setBulkOfficialLinksOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-[#1C1A30] hover:bg-[#272342] text-[#E5E2F8] border border-[#7C3AED]/35 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#A78BFA]" />
            Bulk Fetch Official Links
          </button>
          <button
            type="button"
            onClick={() => setCoverCsvOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-[#1C1A30] hover:bg-[#272342] text-[#E5E2F8] border border-[#7C3AED]/35 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5 text-[#A78BFA]" />
            Cover URL Backfill CSV
          </button>
          <button
            type="button"
            onClick={() => setClearNovelCoversOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-rose-500/12 hover:bg-rose-500/20 text-rose-200 border border-rose-400/35 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Clear Bad Novel Covers
          </button>
          <button
            type="button"
            onClick={() => setFixTruncatedOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-[#1C1A30] hover:bg-[#272342] text-[#E5E2F8] border border-[#7C3AED]/35 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Tags className="w-3.5 h-3.5 text-[#A78BFA]" />
            Fix 9 Truncated Titles
          </button>
          <button
            type="button"
            onClick={() => setClearAllCoversOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-100 border border-rose-400/45 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Clear All Covers (Reset to null)
          </button>
        </div>
      </div>

      {/* Temporary Read-Only Backup Card */}
      <section className="rounded-2xl glass-surface p-5 space-y-3 border border-[#7C3AED]/30">
        <div className="space-y-1">
          <h2 className="text-sm font-semibold text-[#F5F5F7] inline-flex items-center gap-2">
            <Download className="w-4 h-4 text-[#A78BFA]" />
            Database Backup (Temporary · Read-Only)
          </h2>
          <p className="text-xs text-[#9CA3AF] max-w-2xl leading-relaxed">
            Export one group at a time sequentially with a 1s pause between collections to conserve
            Firestore read quota. Stops gracefully and downloads a partial JSON file if a quota
            error occurs.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {backupPresets.map((preset) => {
            const isActive = activeBackupKey === preset.key;
            const isAnyBusy = activeBackupKey !== null;
            return (
              <button
                key={preset.key}
                type="button"
                onClick={() => void handleRunBackup(preset)}
                disabled={isAnyBusy}
                className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-55 ${
                  preset.key === 'titles'
                    ? 'text-white bg-[#7C3AED] hover:bg-[#8B5CF6]'
                    : 'text-[#F5F5F7] bg-[#14141F]/90 border border-[#26263A] hover:border-[#8B5CF6]/55'
                }`}
              >
                {isActive ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download
                    className={`w-3.5 h-3.5 ${
                      preset.key === 'titles' ? 'text-white' : 'text-[#A78BFA]'
                    }`}
                  />
                )}
                {isActive ? 'Exporting...' : preset.label}
              </button>
            );
          })}
        </div>
        {backupProgress && (
          <p className="text-xs text-[#C4B5FD] bg-[#0A0A0F]/60 border border-[#7C3AED]/30 rounded-xl px-3.5 py-2 tabular-nums">
            {backupProgress}
          </p>
        )}
        {backupSummary && (
          <p
            className={`text-xs rounded-xl px-3.5 py-2 tabular-nums border ${
              backupSummary.partial
                ? 'text-amber-200 bg-amber-500/10 border-amber-400/35'
                : 'text-[#C4B5FD] bg-[#0A0A0F]/60 border-[#26263A]'
            }`}
          >
            {backupSummary.text}
          </p>
        )}
      </section>

      {/* Testing Debug Card: Seed / Clear Shelf Activity */}
      <section className="rounded-2xl glass-surface p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-[#F5F5F7] inline-flex items-center gap-2">
              <Database className="w-4 h-4 text-[#A78BFA]" />
              Discovery Shelf Test Data
            </h2>
            <p className="text-xs text-[#9CA3AF] max-w-xl leading-relaxed">
              Creates sample aggregate reader counts across 24 distinct titles so Popular
              All-Time, Trending Now, and Hidden Gems can be tested independently. Remove
              anytime.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={seeding || seedingExamples || clearingSeed}
              onClick={() => void handleSeedActivity()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-50 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
            >
              {seeding ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Database className="w-3.5 h-3.5" />
              )}
              {seeding ? 'Seeding...' : 'Seed activity'}
            </button>
            <button
              type="button"
              disabled={seeding || seedingExamples || clearingSeed}
              onClick={() => void handleSeedExamples()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#E5E2F8] bg-[#1C1A30] hover:bg-[#272342] border border-[#7C3AED]/35 disabled:opacity-50 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
            >
              {seedingExamples && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {seedingExamples ? 'Adding...' : 'Seed example links & characters'}
            </button>
            <button
              type="button"
              disabled={seeding || seedingExamples || clearingSeed}
              onClick={() => void handleClearSeeded()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#9CA3AF] hover:text-rose-200 bg-[#0A0A0F]/80 hover:bg-rose-500/15 border border-[#26263A] disabled:opacity-50 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear seeded
            </button>
          </div>
        </div>
        {seedMessage && (
          <p className="text-xs text-[#4ADE80] pt-1">{seedMessage}</p>
        )}
      </section>

      {tab === 'backfill' ? (
        <div className="space-y-8">
          <section className="rounded-2xl glass-surface p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border border-[#8B5CF6]/45 bg-[#1B1730]/60">
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-[#F5F5F7] inline-flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#A78BFA]" />
                Auto-Enrich All Missing (One-Click Workflow)
              </h2>
              <p className="text-xs text-[#9CA3AF] max-w-xl leading-relaxed">
                Runs one combined enrichment pass for titles missing{' '}
                <strong className="text-[#E5E7EB]">cover_url</strong>,{' '}
                <strong className="text-[#E5E7EB]">description (&lt; 200 chars)</strong>,{' '}
                <strong className="text-[#E5E7EB]">world_rating</strong>, or{' '}
                <strong className="text-[#E5E7EB]">genres</strong> using MangaDex, Kitsu, AniList,
                MAL/Jikan, and Open Library. Never overwrites existing good data. Includes a{' '}
                <strong className="text-[#E5E7EB]">Newly Added (7 days) / Missing Everything</strong>{' '}
                mode.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setAutoEnrichOpen(true)}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#7C3AED] hover:bg-[#8B5CF6] rounded-xl transition-colors cursor-pointer whitespace-nowrap shadow-sm shadow-[#7C3AED]/30"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Auto-Enrich All Missing
              </button>
            </div>
          </section>

          <section className="rounded-2xl glass-surface p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border border-[#7C3AED]/30">
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-[#F5F5F7] inline-flex items-center gap-2">
                <ImagePlus className="w-4 h-4 text-[#A78BFA]" />
                Safe Cover Backfill (MyAnimeList / Jikan, Open Library &amp; CSV)
              </h2>
              <p className="text-xs text-[#9CA3AF] max-w-xl leading-relaxed">
                Uses the free <strong className="text-[#E5E7EB]">Jikan API (MyAnimeList)</strong>{' '}
                for empty <span className="font-mono text-[#D1D5DB]">manga/manhwa/manhua/comic</span>{' '}
                covers (strict <span className="font-mono text-[#D1D5DB]">cdn.myanimelist.net</span>{' '}
                URLs) and strict Open Library / Google Books matching for novels, in batches of 5
                with a 2s delay and 429 retries. Never overwrites existing covers.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setFixTruncatedOpen(true)}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-[#E5E2F8] bg-[#1C1A30] hover:bg-[#272342] border border-[#7C3AED]/35 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
              >
                <Tags className="w-3.5 h-3.5 text-[#A78BFA]" />
                Fix 9 Truncated Titles
              </button>
              <button
                type="button"
                onClick={() => setClearAllCoversOpen(true)}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-rose-100 bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/45 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear All Covers (Reset to null)
              </button>
              <button
                type="button"
                onClick={() => setClearNovelCoversOpen(true)}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-rose-200 bg-rose-500/12 hover:bg-rose-500/20 border border-rose-400/35 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear Bad Novel Covers
              </button>
              <button
                type="button"
                onClick={() => setCoverCsvOpen(true)}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-[#E5E2F8] bg-[#1C1A30] hover:bg-[#272342] border border-[#7C3AED]/35 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5 text-[#A78BFA]" />
                Cover URL Backfill CSV
              </button>
              <button
                type="button"
                onClick={() => setCoverBackfillOpen(true)}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#7C3AED] hover:bg-[#8B5CF6] rounded-xl transition-colors cursor-pointer whitespace-nowrap"
              >
                <ImagePlus className="w-3.5 h-3.5" />
                Backfill Missing Covers
              </button>
            </div>
          </section>

          <section className="rounded-2xl glass-surface p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border border-[#7C3AED]/30">
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-[#F5F5F7] inline-flex items-center gap-2">
                <FileText className="w-4 h-4 text-[#A78BFA]" />
                Descriptions &amp; Characters Backfill
              </h2>
              <p className="text-xs text-[#9CA3AF] max-w-xl leading-relaxed">
                Fetch full synopses (≥ 200 chars, HTML stripped) from{' '}
                <strong className="text-[#E5E7EB]">MangaDex</strong>, then{' '}
                <strong className="text-[#E5E7EB]">Kitsu</strong>, then{' '}
                <strong className="text-[#E5E7EB]">AniList</strong> (Kitsu directly for novels)
                without overwriting existing descriptions, or merge cast entries (with descriptions)
                from a CSV.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setBulkOfficialLinksOpen(true)}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-[#E5E2F8] bg-[#1C1A30] hover:bg-[#272342] border border-[#7C3AED]/35 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5 text-[#A78BFA]" />
                Bulk Fetch Official Links
              </button>
              <button
                type="button"
                onClick={() => setWhereToReadCsvOpen(true)}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-[#E5E2F8] bg-[#1C1A30] hover:bg-[#272342] border border-[#7C3AED]/35 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
              >
                <Link2 className="w-3.5 h-3.5 text-[#A78BFA]" />
                Where to Read CSV
              </button>
              <button
                type="button"
                onClick={() => setCharacterCsvOpen(true)}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-[#E5E2F8] bg-[#1C1A30] hover:bg-[#272342] border border-[#7C3AED]/35 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
              >
                <Users className="w-3.5 h-3.5 text-[#A78BFA]" />
                Characters Backfill CSV
              </button>
              <button
                type="button"
                onClick={() => setRelatedTitlesCsvOpen(true)}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-[#E5E2F8] bg-[#1C1A30] hover:bg-[#272342] border border-[#7C3AED]/35 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
              >
                <Link2 className="w-3.5 h-3.5 text-[#A78BFA]" />
                Related Titles CSV
              </button>
              <button
                type="button"
                onClick={() => setDescBackfillOpen(true)}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#7C3AED] hover:bg-[#8B5CF6] rounded-xl transition-colors cursor-pointer whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5" />
                Backfill Descriptions (MangaDex+Kitsu)
              </button>
            </div>
          </section>
          <CatalogCleanupCard
            onDone={() => {
              setWorldLoaded(false);
            }}
          />
          <BackfillPanel />
        </div>
      ) : tab === 'world' ? (
        <div className="space-y-8">
          <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl glass-surface w-fit">
            <button
              type="button"
              onClick={() => setWorldMode('scores')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                worldMode === 'scores'
                  ? 'bg-[#7C3AED] text-white'
                  : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
              }`}
            >
              World Ratings Only CSV
            </button>
            <button
              type="button"
              onClick={() => setWorldMode('full')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                worldMode === 'full'
                  ? 'bg-[#7C3AED] text-white'
                  : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
              }`}
            >
              Full Title + World Rating Backfill
            </button>
          </div>

          {worldMode === 'full' ? (
            <FullBackfillPanel
              externalCatalog={worldLoaded ? worldTitles : undefined}
              loadingExternalCatalog={worldLoading}
              onComplete={() => {
                setWorldLoaded(false);
                void loadWorldTitles();
              }}
            />
          ) : (
            <WorldRatingCsvPanel
              titles={worldTitles}
              loadingTitles={worldLoading}
              onApplied={(updates) => {
                const map = new Map(updates.map((u) => [u.titleId, u]));
                setWorldTitles((prev) =>
                  prev.map((t) => {
                    const hit = map.get(t.id);
                    return hit
                      ? {
                          ...t,
                          world_rating: hit.world_rating,
                          world_rating_source: hit.world_rating_source,
                        }
                      : t;
                  }),
                );
                setWorldDrafts((prev) => {
                  const next = { ...prev };
                  for (const u of updates) {
                    next[u.titleId] = {
                      score: String(u.world_rating),
                      source: u.world_rating_source,
                    };
                  }
                  return next;
                });
              }}
            />
          )}

          <section className="space-y-4">
            <SectionHeader
              title="World / External Ratings"
              subtitle="Manually enter external scores (e.g. MAL, AniList). Kept strictly separate from Shelfspace community ratings."
            />

          <div className="relative max-w-md">
            <Search className="w-4 h-4 text-[#9CA3AF] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={worldQuery}
              onChange={(e) => setWorldQuery(e.target.value)}
              placeholder="Search catalog by title or author..."
              className="w-full pl-10 pr-4 py-2.5 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] bg-[#0A0A0F]/80 border border-[#26263A] focus:border-[#7C3AED] rounded-xl outline-none transition-colors"
            />
          </div>

          {worldLoading ? (
            <div className="space-y-3">
              {Array.from({ length: 4 }).map((_, idx) => (
                <div key={idx} className="h-20 rounded-2xl glass-surface animate-pulse" />
              ))}
            </div>
          ) : (() => {
            const needle = worldQuery.trim().toLowerCase();
            const matches = worldTitles
              .filter((t) => {
                if (!needle) return true;
                return (
                  t.title_lower.includes(needle) ||
                  (t.author_lower ?? '').includes(needle)
                );
              })
              .sort((a, b) => {
                const aHas = a.world_rating !== null ? 0 : 1;
                const bHas = b.world_rating !== null ? 0 : 1;
                if (aHas !== bHas) return aHas - bHas;
                return a.title.localeCompare(b.title);
              });
            const visible = matches.slice(0, 25);

            if (visible.length === 0) {
              return (
                <EmptyState
                  icon={Globe2}
                  title="No matching titles"
                  description="Try a different search query to find a title and set its external World rating."
                />
              );
            }

            return (
              <div className="space-y-3">
                <p className="text-xs text-[#9CA3AF] tabular-nums">
                  Showing {visible.length} of {matches.length} title{matches.length === 1 ? '' : 's'}
                  {matches.length > 25 ? ' — narrow search to find others' : ''}
                </p>
                {visible.map((title) => {
                  const draft = worldDrafts[title.id] ?? {
                    score: title.world_rating !== null ? String(title.world_rating) : '',
                    source: title.world_rating_source ?? 'MAL',
                  };
                  const saving = worldSavingId === title.id;
                  const coverDraft = coverDrafts[title.id] ?? (title.cover_url ?? '');
                  const coverSaving = coverSavingId === title.id;
                  return (
                    <article
                      key={title.id}
                      className="rounded-2xl glass-surface p-4 flex flex-col gap-3 hover:border-[#8B5CF6]/40 transition-colors"
                    >
                      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <Link
                            to={`/titles/${title.id}`}
                            className="w-10 shrink-0 rounded-md overflow-hidden border border-[#26263A]"
                          >
                            <CoverImage
                              src={title.cover_url}
                              title={title.title}
                              type={title.type}
                              size="sm"
                            />
                          </Link>
                          <div className="min-w-0 flex-1 space-y-1">
                            <Link
                              to={`/titles/${title.id}`}
                              className="text-sm font-semibold text-[#F5F5F7] hover:text-[#C4B5FD] transition-colors truncate block"
                            >
                              {title.title}
                            </Link>
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#9CA3AF]">
                              {title.author && <span>{title.author}</span>}
                              <span className="tabular-nums text-[#E5E7EB]">
                                World:{' '}
                                {title.world_rating !== null
                                  ? `${title.world_rating.toFixed(1)} (${title.world_rating_source || 'External'})`
                                  : '—'}
                              </span>
                              <span className="tabular-nums text-[#A78BFA]">
                                Shelfspace:{' '}
                                {title.readspace_rating_count > 0
                                  ? `${title.readspace_rating_avg.toFixed(1)} (${title.readspace_rating_count})`
                                  : 'No ratings'}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <input
                            type="number"
                            min="0"
                            max="10"
                            step="0.1"
                            value={draft.score}
                            onChange={(e) =>
                              setWorldDrafts((prev) => ({
                                ...prev,
                                [title.id]: { ...draft, score: e.target.value },
                              }))
                            }
                            placeholder="0-10"
                            aria-label={`World rating for ${title.title}`}
                            className="w-20 px-2.5 py-1.5 text-xs text-[#F5F5F7] bg-[#0A0A0F]/80 border border-[#26263A] focus:border-[#7C3AED] rounded-lg outline-none tabular-nums"
                          />
                          <input
                            type="text"
                            value={draft.source}
                            onChange={(e) =>
                              setWorldDrafts((prev) => ({
                                ...prev,
                                [title.id]: { ...draft, source: e.target.value },
                              }))
                            }
                            placeholder="MAL"
                            aria-label={`World rating source for ${title.title}`}
                            className="w-28 px-2.5 py-1.5 text-xs text-[#F5F5F7] bg-[#0A0A0F]/80 border border-[#26263A] focus:border-[#7C3AED] rounded-lg outline-none"
                          />
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleWorldSave(title)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
                          >
                            {saving ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Check className="w-3.5 h-3.5" />
                            )}
                            Save
                          </button>
                          {title.world_rating !== null && (
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => void handleWorldClear(title)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#9CA3AF] hover:text-rose-200 bg-[#0A0A0F]/80 hover:bg-rose-500/15 border border-[#26263A] disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
                            >
                              Clear
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Manual Edit Cover URL Row */}
                      <div className="flex flex-wrap items-center gap-2 pt-2.5 border-t border-[#26263A]/70">
                        <label
                          htmlFor={`cover-url-${title.id}`}
                          className="text-[11px] font-medium text-[#9CA3AF] whitespace-nowrap"
                        >
                          Edit Cover URL
                        </label>
                        <input
                          id={`cover-url-${title.id}`}
                          type="url"
                          value={coverDraft}
                          onChange={(e) =>
                            setCoverDrafts((prev) => ({
                              ...prev,
                              [title.id]: e.target.value,
                            }))
                          }
                          placeholder="https://..."
                          className="flex-1 w-full sm:w-auto sm:min-w-[200px] px-2.5 py-1.5 text-xs text-[#F5F5F7] placeholder:text-[#6B7280] bg-[#0A0A0F]/80 border border-[#26263A] focus:border-[#7C3AED] rounded-lg outline-none"
                        />
                        <button
                          type="button"
                          disabled={coverSaving}
                          onClick={async () => {
                            setCoverSavingId(title.id);
                            try {
                              const saved = await updateTitleCoverUrl(title.id, coverDraft);
                              setWorldTitles((prev) =>
                                prev.map((t) =>
                                  t.id === title.id ? { ...t, cover_url: saved } : t,
                                ),
                              );
                              setCoverDrafts((prev) => ({ ...prev, [title.id]: saved ?? '' }));
                              showToast(
                                saved
                                  ? `Updated cover URL for "${title.title}".`
                                  : `Cleared cover URL for "${title.title}".`,
                              );
                            } catch (err) {
                              showToast(
                                extractFriendlyError(err, 'Could not update cover URL.'),
                                'error',
                              );
                            } finally {
                              setCoverSavingId(null);
                            }
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-[#E5E2F8] bg-[#1C1A30] hover:bg-[#272342] border border-[#7C3AED]/35 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
                        >
                          {coverSaving ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Check className="w-3.5 h-3.5" />
                          )}
                          Save Cover
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            );
          })()}
          </section>
        </div>
      ) : (
        <div className="space-y-10">
          {/* Pending Adaptations */}
          <section className="space-y-4">
            <SectionHeader
              title={`Pending Adaptations (${pendingAdaptations.length})`}
              subtitle="Approve to publish on /adaptations and update the source title's adaptation badge"
              action={
                <button
                  type="button"
                  onClick={() => setAdaptImportOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] rounded-xl transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Bulk Import Adaptations CSV
                </button>
              }
            />
            {loading ? (
              <div className="h-24 rounded-2xl glass-surface animate-pulse" />
            ) : pendingAdaptations.length === 0 ? (
              <div className="rounded-2xl glass-surface p-5 text-xs text-[#9CA3AF] flex items-center gap-2">
                <Clapperboard className="w-4 h-4 text-[#A78BFA] shrink-0" />
                No pending adaptation submissions.
              </div>
            ) : (
              <div className="space-y-3">
                {pendingAdaptations.map((item) => {
                  const busy = busyId === item.id;
                  return (
                    <article
                      key={item.id}
                      className="rounded-2xl glass-surface p-5 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 hover:border-[#8B5CF6]/40 transition-colors"
                    >
                      <div className="space-y-2 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            to={`/titles/${item.sourceTitleId}`}
                            className="text-sm font-semibold text-[#F5F5F7] hover:text-[#C4B5FD] transition-colors truncate"
                          >
                            {item.adaptedTitleName}
                          </Link>
                          <span className="px-2 py-0.5 text-[11px] font-medium rounded-md bg-[#1C1A30] border border-[#7C3AED]/30 text-[#C4B5FD]">
                            {formatAdaptationType(item.adaptationType)}
                          </span>
                          <span className="px-2 py-0.5 text-[11px] font-medium rounded-md bg-[#14141F] border border-[#26263A] text-[#D1D5DB]">
                            {formatAdaptationStatus(item.status)}
                          </span>
                        </div>
                        <p className="text-xs text-[#9CA3AF]">
                          Source:{' '}
                          <Link
                            to={`/titles/${item.sourceTitleId}`}
                            className="text-[#C4B5FD] hover:underline"
                          >
                            {item.sourceTitleName}
                          </Link>
                          {item.studioOrProducer ? ` · ${item.studioOrProducer}` : ''}
                          {item.releaseDate ? ` · ${item.releaseDate}` : ''}
                        </p>
                        {item.notes && (
                          <p className="text-xs text-[#E5E7EB] leading-relaxed">{item.notes}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleRejectAdaptation(item)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#9CA3AF] hover:text-rose-200 bg-[#0A0A0F]/80 hover:bg-rose-500/15 border border-[#26263A] rounded-xl transition-colors disabled:opacity-50 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                          Reject
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleApproveAdaptation(item)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#22C55E] hover:bg-[#16A34A] rounded-xl transition-colors disabled:opacity-50 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Approve
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {/* Pending Calendar Events */}
          <section className="space-y-4">
            <SectionHeader
              title={`Pending Calendar Events (${pendingEvents.length})`}
              subtitle="Approve user-submitted releases, anime episodes, hiatus notices, or return dates"
              action={
                <button
                  type="button"
                  onClick={() => setEventImportOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] rounded-xl transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Bulk Import Calendar Events CSV
                </button>
              }
            />
            {loading ? (
              <div className="h-24 rounded-2xl glass-surface animate-pulse" />
            ) : pendingEvents.length === 0 ? (
              <div className="rounded-2xl glass-surface p-5 text-xs text-[#9CA3AF] flex items-center gap-2">
                <CalendarDays className="w-4 h-4 text-[#A78BFA] shrink-0" />
                No pending calendar events.
              </div>
            ) : (
              <div className="space-y-3">
                {pendingEvents.map((item) => {
                  const busy = busyId === item.id;
                  return (
                    <article
                      key={item.id}
                      className="rounded-2xl glass-surface p-5 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 hover:border-[#8B5CF6]/40 transition-colors"
                    >
                      <div className="space-y-2 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            to={`/titles/${item.titleId}`}
                            className="text-sm font-semibold text-[#F5F5F7] hover:text-[#C4B5FD] transition-colors truncate"
                          >
                            {item.titleName}
                          </Link>
                          <span className="px-2 py-0.5 text-[11px] font-medium rounded-md bg-[#1C1A30] border border-[#7C3AED]/30 text-[#C4B5FD]">
                            {formatCalendarEventType(item.eventType)}
                          </span>
                          <span className="text-xs font-mono text-[#D1D5DB] tabular-nums">
                            {item.eventDate}
                          </span>
                        </div>
                        {item.description && (
                          <p className="text-xs text-[#E5E7EB] leading-relaxed">
                            {item.description}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleRejectEvent(item)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#9CA3AF] hover:text-rose-200 bg-[#0A0A0F]/80 hover:bg-rose-500/15 border border-[#26263A] rounded-xl transition-colors disabled:opacity-50 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                          Reject
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleApproveEvent(item)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#22C55E] hover:bg-[#16A34A] rounded-xl transition-colors disabled:opacity-50 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Approve
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {/* Pending Hiatus Reports */}
          <section className="space-y-4">
            <SectionHeader
              title={`Pending Hiatus Reports (${suggestions.filter((s) => s.kind === 'hiatus').length})`}
              subtitle="Approving sets the title status to Hiatus and saves its reason, dates, and delay note"
            />
            {loading ? (
              <div className="h-24 rounded-2xl glass-surface animate-pulse" />
            ) : suggestions.filter((s) => s.kind === 'hiatus').length === 0 ? (
              <div className="rounded-2xl glass-surface p-5 text-xs text-[#9CA3AF] flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
                No pending hiatus or delay reports.
              </div>
            ) : (
              <div className="space-y-3">
                {suggestions
                  .filter((s) => s.kind === 'hiatus')
                  .map((item) => {
                    const busy = busyId === item.id;
                    return (
                      <article
                        key={item.id}
                        className="rounded-2xl glass-surface border border-amber-400/25 p-5 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 hover:border-amber-400/50 transition-colors"
                      >
                        <div className="space-y-2 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Link
                              to={`/titles/${item.title_id}`}
                              className="text-sm font-semibold text-[#F5F5F7] hover:text-[#C4B5FD] transition-colors truncate"
                            >
                              {item.title_name}
                            </Link>
                            <span className="px-2 py-0.5 text-[11px] font-medium rounded-md bg-amber-500/15 border border-amber-400/35 text-amber-200">
                              Hiatus Report
                            </span>
                          </div>
                          <div className="space-y-1 text-xs text-[#E5E7EB]">
                            {item.hiatus_reason && (
                              <p>
                                <span className="text-[#9CA3AF]">Reason:</span>{' '}
                                {item.hiatus_reason}
                              </p>
                            )}
                            {(item.hiatus_start_date || item.expected_return_date) && (
                              <p className="flex flex-wrap gap-x-4 gap-y-0.5 text-[#D1D5DB]">
                                {item.hiatus_start_date && (
                                  <span>Started: {item.hiatus_start_date}</span>
                                )}
                                {item.expected_return_date && (
                                  <span>Expected return: {item.expected_return_date}</span>
                                )}
                              </p>
                            )}
                            {item.delay_note && (
                              <p className="text-[#9CA3AF] leading-relaxed">
                                {item.delay_note}
                              </p>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleReject(item)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#9CA3AF] hover:text-rose-200 bg-[#0A0A0F]/80 hover:bg-rose-500/15 border border-[#26263A] rounded-xl transition-colors disabled:opacity-50 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                            Reject
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleApprove(item)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#22C55E] hover:bg-[#16A34A] rounded-xl transition-colors disabled:opacity-50 cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                            Approve
                          </button>
                        </div>
                      </article>
                    );
                  })}
              </div>
            )}
          </section>

          <section className="space-y-4">
            <SectionHeader
              title="Pending Suggestions"
              subtitle="Approve reading links, genre fixes, characters, status updates, or proposed synopsis edits"
            />

            {loading ? (
              <div className="space-y-3">
                {Array.from({ length: 3 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="h-28 rounded-2xl glass-surface animate-pulse"
                  />
                ))}
              </div>
            ) : suggestions.filter((s) => s.kind !== 'hiatus').length === 0 ? (
              <EmptyState
                icon={ShieldCheck}
                title="All caught up"
                description="There are no pending links, genre fixes, status updates, or description edits awaiting review."
              />
            ) : (
              <div className="space-y-4">
                {suggestions
                  .filter((s) => s.kind !== 'hiatus')
                  .map((item) => {
                  const busy = busyId === item.id;
                  const badgeText =
                    item.kind === 'where_to_read'
                      ? 'Reading Link'
                      : item.kind === 'description_update'
                        ? 'Description Edit'
                        : item.kind === 'character_suggestion'
                          ? 'Character'
                          : item.kind === 'genres'
                            ? 'Genre Fix'
                            : 'Status Update';

                  return (
                    <article
                      key={item.id}
                      className="rounded-2xl glass-surface p-5 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 hover:border-[#8B5CF6]/40 transition-colors"
                    >
                      <div className="space-y-2 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            to={`/titles/${item.title_id}`}
                            className="text-sm font-semibold text-[#F5F5F7] hover:text-[#C4B5FD] transition-colors truncate"
                          >
                            {item.title_name}
                          </Link>
                          <span className="px-2 py-0.5 text-[11px] font-medium rounded-md bg-[#1F1B33] border border-[#7C3AED]/25 text-[#C4B5FD]">
                            {badgeText}
                          </span>
                        </div>

                        {item.kind === 'where_to_read' && item.url ? (
                          <div className="flex flex-wrap items-center gap-2 text-xs text-[#9CA3AF]">
                            <span className="text-[#F5F5F7]">{item.label}</span>
                            <a
                              href={item.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[#A78BFA] hover:text-[#C4B5FD] truncate max-w-sm"
                            >
                              <span className="truncate">{item.url}</span>
                              <ExternalLink className="w-3 h-3 shrink-0" />
                            </a>
                          </div>
                        ) : item.kind === 'description_update' ? (
                          <div className="space-y-1.5">
                            <p className="text-xs text-[#E5E7EB] leading-relaxed whitespace-pre-line rounded-xl bg-[#0A0A0F]/80 border border-[#26263A] p-3">
                              {item.suggested_description}
                            </p>
                            {item.label && (
                              <p className="text-[11px] text-[#9CA3AF]">{item.label}</p>
                            )}
                          </div>
                        ) : item.kind === 'character_suggestion' ? (
                          <div className="flex flex-wrap items-center gap-2 text-xs text-[#9CA3AF]">
                            <span className="text-[#F5F5F7] font-medium">
                              {item.character_name || item.label}
                            </span>
                            {item.character_role && (
                              <span className="px-2 py-0.5 rounded-md bg-[#1A1A26] border border-[#26263A] text-[#D1D5DB]">
                                {item.character_role}
                              </span>
                            )}
                            {item.url && (
                              <a
                                href={item.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[#A78BFA] hover:text-[#C4B5FD] truncate max-w-xs"
                              >
                                <span className="truncate">Portrait link</span>
                                <ExternalLink className="w-3 h-3 shrink-0" />
                              </a>
                            )}
                          </div>
                        ) : item.kind === 'genres' ? (
                          <div className="space-y-1.5">
                            <p className="text-[11px] text-[#9CA3AF]">
                              Replaces title genres on approval:
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                              {item.suggested_genres && item.suggested_genres.length > 0 ? (
                                item.suggested_genres.map((genre) => (
                                  <span
                                    key={genre}
                                    className="px-2.5 py-0.5 text-xs font-medium rounded-md bg-[#1C1A30] border border-[#7C3AED]/30 text-[#E5E2F8]"
                                  >
                                    {genre}
                                  </span>
                                ))
                              ) : (
                                <span className="px-2.5 py-0.5 text-xs font-medium rounded-md bg-[#1A1A26] border border-[#32324A] text-[#9CA3AF]">
                                  Uncategorized ([])
                                </span>
                              )}
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-center gap-2 text-xs text-[#9CA3AF]">
                            <span>Suggested status:</span>
                            <StatusBadge status={item.suggested_status} />
                            {item.label && <span>· {item.label}</span>}
                          </div>
                        )}

                        {item.notes && (
                          <p className="text-xs text-[#9CA3AF] max-w-xl leading-relaxed">
                            Note: {item.notes}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleReject(item)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#9CA3AF] hover:text-rose-200 bg-[#0A0A0F]/80 hover:bg-rose-500/15 border border-[#26263A] rounded-xl transition-colors disabled:opacity-50 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                          Reject
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleApprove(item)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#22C55E] hover:bg-[#16A34A] rounded-xl transition-colors disabled:opacity-50 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Approve
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          <section className="space-y-4">
            <SectionHeader
              title="Pending External Discussion"
              subtitle="Approve or delete user-submitted external notes before they appear in the Overall / External tab"
            />

            {loading ? (
              <div className="h-24 rounded-2xl glass-surface animate-pulse" />
            ) : pendingExternal.length === 0 ? (
              <div className="rounded-2xl glass-surface p-5 text-xs text-[#9CA3AF]">
                No pending external discussion notes.
              </div>
            ) : (
              <div className="space-y-3">
                {pendingExternal.map((note) => {
                  const busy = busyId === note.id;
                  return (
                    <article
                      key={note.id}
                      className="rounded-2xl glass-surface p-5 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 hover:border-[#8B5CF6]/40 transition-colors"
                    >
                      <div className="space-y-2 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            to={`/titles/${note.titleId}`}
                            className="text-sm font-semibold text-[#F5F5F7] hover:text-[#C4B5FD] transition-colors truncate"
                          >
                            {note.label || 'External note'}
                          </Link>
                          <span className="px-2 py-0.5 text-[11px] font-medium rounded-md bg-[#1F1B33] border border-[#7C3AED]/25 text-[#C4B5FD]">
                            External
                          </span>
                        </div>
                        <p className="text-xs text-[#E5E7EB] leading-relaxed whitespace-pre-line">
                          {note.text}
                        </p>
                        {note.url && (
                          <a
                            href={note.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs text-[#A78BFA] hover:text-[#C4B5FD] truncate max-w-sm"
                          >
                            <span className="truncate">{note.url}</span>
                            <ExternalLink className="w-3 h-3 shrink-0" />
                          </a>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDeleteExternal(note)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#9CA3AF] hover:text-rose-200 bg-[#0A0A0F]/80 hover:bg-rose-500/15 border border-[#26263A] rounded-xl transition-colors disabled:opacity-50 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Delete
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleApproveExternal(note)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#22C55E] hover:bg-[#16A34A] rounded-xl transition-colors disabled:opacity-50 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Approve
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      <AdaptationBulkImportModal
        open={adaptImportOpen}
        onClose={() => setAdaptImportOpen(false)}
        onImported={() => void fetchQueue()}
      />
      <CalendarEventBulkImportModal
        open={eventImportOpen}
        onClose={() => setEventImportOpen(false)}
        onImported={() => void fetchQueue()}
      />
      <CoverBackfillModal
        open={coverBackfillOpen}
        onClose={() => setCoverBackfillOpen(false)}
        onUpdated={(updates) => {
          setWorldTitles((prev) =>
            prev.map((t) =>
              Object.prototype.hasOwnProperty.call(updates, t.id)
                ? { ...t, cover_url: updates[t.id] }
                : t,
            ),
          );
          setCoverDrafts((prev) => {
            const next = { ...prev };
            for (const [id, url] of Object.entries(updates)) {
              next[id] = url ?? '';
            }
            return next;
          });
        }}
      />
      <CoverUrlCsvModal
        open={coverCsvOpen}
        onClose={() => setCoverCsvOpen(false)}
        onUpdated={(updates) => {
          setWorldTitles((prev) =>
            prev.map((t) => (updates[t.id] ? { ...t, cover_url: updates[t.id] } : t)),
          );
          setCoverDrafts((prev) => ({ ...prev, ...updates }));
        }}
      />
      <ClearNovelCoversModal
        open={clearNovelCoversOpen}
        onClose={() => setClearNovelCoversOpen(false)}
        onCleared={(clearedIds) => {
          const idSet = new Set(clearedIds);
          setWorldTitles((prev) =>
            prev.map((t) => (idSet.has(t.id) ? { ...t, cover_url: null } : t)),
          );
          setCoverDrafts((prev) => {
            const next = { ...prev };
            for (const cid of clearedIds) next[cid] = '';
            return next;
          });
        }}
      />
      <ClearAllCoversModal
        open={clearAllCoversOpen}
        onClose={() => setClearAllCoversOpen(false)}
        onCleared={(clearedIds) => {
          const idSet = new Set(clearedIds);
          setWorldTitles((prev) =>
            prev.map((t) => (idSet.has(t.id) ? { ...t, cover_url: null } : t)),
          );
          setCoverDrafts((prev) => {
            const next = { ...prev };
            for (const cid of clearedIds) next[cid] = '';
            return next;
          });
        }}
      />
      <FixTruncatedTitlesModal
        open={fixTruncatedOpen}
        onClose={() => setFixTruncatedOpen(false)}
        onUpdated={(updates) => {
          setWorldTitles((prev) =>
            prev.map((t) => (updates[t.id] ? { ...t, ...updates[t.id] } : t)),
          );
          setCoverDrafts((prev) => {
            const next = { ...prev };
            for (const [id, patch] of Object.entries(updates)) {
              if (patch.cover_url !== undefined) next[id] = patch.cover_url ?? '';
            }
            return next;
          });
        }}
      />
      <DescriptionBackfillModal
        open={descBackfillOpen}
        onClose={() => setDescBackfillOpen(false)}
        onUpdated={(updates) => {
          setWorldTitles((prev) =>
            prev.map((t) => (updates[t.id] ? { ...t, description: updates[t.id] } : t)),
          );
        }}
      />
      <CharacterCsvModal
        open={characterCsvOpen}
        onClose={() => setCharacterCsvOpen(false)}
        onUpdated={(updates) => {
          setWorldTitles((prev) =>
            prev.map((t) => (updates[t.id] ? { ...t, characters: updates[t.id] } : t)),
          );
        }}
      />
      <RelatedTitlesCsvModal
        open={relatedTitlesCsvOpen}
        onClose={() => setRelatedTitlesCsvOpen(false)}
        onUpdated={(updates) => {
          setWorldTitles((prev) =>
            prev.map((t) => (updates[t.id] ? { ...t, ...updates[t.id] } : t)),
          );
        }}
      />
      <WhereToReadCsvModal
        open={whereToReadCsvOpen}
        onClose={() => setWhereToReadCsvOpen(false)}
        onUpdated={(updates) => {
          setWorldTitles((prev) =>
            prev.map((t) => (updates[t.id] ? { ...t, where_to_read: updates[t.id] } : t)),
          );
        }}
      />
      <BulkOfficialLinksModal
        open={bulkOfficialLinksOpen}
        onClose={() => setBulkOfficialLinksOpen(false)}
        onUpdated={(updates) => {
          setWorldTitles((prev) =>
            prev.map((t) => (updates[t.id] ? { ...t, where_to_read: updates[t.id] } : t)),
          );
        }}
      />
      <AutoEnrichModal
        open={autoEnrichOpen}
        onClose={() => setAutoEnrichOpen(false)}
        onUpdated={(updates) => {
          setWorldTitles((prev) =>
            prev.map((t) => (updates[t.id] ? { ...t, ...updates[t.id] } : t)),
          );
          setCoverDrafts((prev) => {
            const next = { ...prev };
            for (const [id, patch] of Object.entries(updates)) {
              if (patch.cover_url !== undefined) next[id] = patch.cover_url ?? '';
            }
            return next;
          });
          setWorldDrafts((prev) => {
            const next = { ...prev };
            for (const [id, patch] of Object.entries(updates)) {
              if (patch.world_rating !== undefined || patch.world_rating_source !== undefined) {
                const current = next[id] ?? { score: '', source: 'MAL' };
                next[id] = {
                  score:
                    patch.world_rating !== undefined && patch.world_rating !== null
                      ? String(patch.world_rating)
                      : current.score,
                  source:
                    patch.world_rating_source !== undefined && patch.world_rating_source !== null
                      ? patch.world_rating_source
                      : current.source,
                };
              }
            }
            return next;
          });
        }}
      />
    </MotionPage>
  );
}
