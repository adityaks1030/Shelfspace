import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  BookOpen,
  ChevronDown,
  Heart,
  PencilLine,
  Plus,
  Tags,
  Trash2,
} from 'lucide-react';
import { MotionPage } from '../components/MotionPage';
import { CoverImage, getCoverTheme } from '../components/CoverImage';
import { CornerStatusBadge, StatusBadge, TypeBadge } from '../components/Badges';
import { ProgressBar } from '../components/ProgressBar';
import { EmptyState } from '../components/EmptyState';
import { DiscoveryShelf } from '../components/DiscoveryShelf';
import {
  CharacterGallerySection,
  RelatedTitlesSection,
  SuggestGenreFixModal,
  SuggestUpdateModal,
  WhereToReadSection,
} from '../components/TitleExtras';
import { DualRatingPanel } from '../components/DualRatingPanel';
import { ReviewsSection } from '../components/ReviewsSection';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  addOrSetLibraryEntry,
  bumpTitleStats,
  getLibraryEntry,
  getMoreLikeThisByFormat,
  getTitleById,
  getTitlesByIds,
  logActivity,
  removeLibraryEntry,
  updateLibraryEntry,
  updateProfile,
  type FormatRelatedShelves,
} from '../lib/data';
import { checkAndAwardBadges, recomputeUserChallengesProgress } from '../lib/social3c';
import { extractFriendlyError } from '../lib/firebase';
import {
  ADMIN_EMAIL,
  LIMITS,
  READING_STATUSES,
  type LibraryEntryRecord,
  type ReadingStatus,
  type TitleRecord,
} from '../types/readspace';

export function TitleDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user, profile, setProfileLocal, authReady } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [favoriteBusy, setFavoriteBusy] = useState(false);

  const [title, setTitle] = useState<TitleRecord | null>(null);
  const [entry, setEntry] = useState<LibraryEntryRecord | null>(null);
  const [relatedTitles, setRelatedTitles] = useState<TitleRecord[]>([]);
  const [relatedShelves, setRelatedShelves] = useState<FormatRelatedShelves>({
    manga: [],
    manhwa: [],
    novel: [],
  });
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [suggestModalOpen, setSuggestModalOpen] = useState(false);
  const [genreFixOpen, setGenreFixOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [chapterDraft, setChapterDraft] = useState('0');
  const [totalDraft, setTotalDraft] = useState('');

  const canEditMetadata = Boolean(
    user?.emailVerified &&
      title &&
      (user.email === ADMIN_EMAIL || title.created_by === user.uid),
  );

  const loadData = useCallback(async () => {
    if (!id) {
      setNotFound(true);
      setLoading(false);
      return;
    }
    setLoading(true);
    setNotFound(false);
    try {
      const record = await getTitleById(id);
      if (!record) {
        setNotFound(true);
        setTitle(null);
        return;
      }
      setTitle(record);

      const [relatedRes, shelvesRes, libEntry] = await Promise.all([
        record.related_title_ids.length > 0
          ? getTitlesByIds(record.related_title_ids).catch(() => [])
          : Promise.resolve([]),
        record.genres.length > 0
          ? getMoreLikeThisByFormat(record).catch(() => ({
              manga: [],
              manhwa: [],
              novel: [],
            }))
          : Promise.resolve({ manga: [], manhwa: [], novel: [] }),
        user ? getLibraryEntry(user.uid, id) : Promise.resolve(null),
      ]);

      setRelatedTitles(relatedRes);
      setRelatedShelves(shelvesRes);
      setEntry(libEntry);
      if (libEntry) {
        setChapterDraft(String(libEntry.current_chapter));
        setTotalDraft(libEntry.total_chapters ? String(libEntry.total_chapters) : '');
      }
    } catch (err) {
      showToast(extractFriendlyError(err, 'Failed to load title details.'), 'error');
    } finally {
      setLoading(false);
    }
  }, [id, user, showToast]);

  useEffect(() => {
    if (!authReady) return;
    void loadData();
  }, [authReady, loadData]);

  const handleAddToLibrary = async (status: ReadingStatus) => {
    setAddMenuOpen(false);
    if (!user) {
      navigate('/login', { state: { from: `/titles/${id}` } });
      return;
    }
    if (!user.emailVerified) {
      showToast('Please verify your email address before updating your library.', 'error');
      return;
    }
    if (!title) return;

    setBusy(true);
    try {
      const created = await addOrSetLibraryEntry(user.uid, title, status, 0, null);
      void bumpTitleStats(title.id, {
        total: 1,
        recent: 1,
        completed: status === 'Completed' ? 1 : 0,
      });
      void logActivity({
        userId: user.uid,
        type: status === 'Completed' ? 'completed' : 'status_changed',
        titleId: title.id,
        titleName: title.title,
        titleCoverUrl: title.cover_url,
        metadata: { fromStatus: null, toStatus: status },
      });
      void recomputeUserChallengesProgress(user.uid, profile?.username || 'A reader');
      void checkAndAwardBadges(user.uid);
      setEntry(created);
      setChapterDraft('0');
      setTotalDraft('');
      showToast(`Added to ${status}.`);
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not add title to library.'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleStatusChange = async (nextStatus: ReadingStatus) => {
    if (!user || !title || !entry || nextStatus === entry.reading_status) return;
    const prev = entry;
    setEntry({ ...entry, reading_status: nextStatus });
    try {
      await updateLibraryEntry(user.uid, title.id, { reading_status: nextStatus });
      const wasDone = prev.reading_status === 'Completed';
      const isDone = nextStatus === 'Completed';
      if (wasDone !== isDone) {
        void bumpTitleStats(title.id, { completed: isDone ? 1 : -1 });
      }
      void logActivity({
        userId: user.uid,
        type: isDone ? 'completed' : 'status_changed',
        titleId: title.id,
        titleName: title.title,
        titleCoverUrl: title.cover_url,
        metadata: { fromStatus: prev.reading_status, toStatus: nextStatus },
      });
      void recomputeUserChallengesProgress(user.uid, profile?.username || 'A reader');
      void checkAndAwardBadges(user.uid);
      showToast(`Status updated to ${nextStatus}.`);
    } catch (err) {
      setEntry(prev);
      showToast(extractFriendlyError(err, 'Could not update status.'), 'error');
    }
  };

  const saveChapterProgress = async () => {
    if (!user || !title || !entry) return;
    const parsedChapter = Math.max(
      0,
      Math.min(LIMITS.CHAPTER_MAX, Math.floor(Number(chapterDraft) || 0)),
    );
    const trimmedTotal = totalDraft.trim();
    const parsedTotal = trimmedTotal
      ? Math.max(1, Math.min(LIMITS.CHAPTER_MAX, Math.floor(Number(trimmedTotal) || 1)))
      : null;

    setChapterDraft(String(parsedChapter));
    setTotalDraft(parsedTotal ? String(parsedTotal) : '');

    if (
      parsedChapter === entry.current_chapter &&
      parsedTotal === entry.total_chapters
    ) {
      return;
    }

    const prev = entry;
    setEntry({
      ...entry,
      current_chapter: parsedChapter,
      total_chapters: parsedTotal,
    });
    try {
      await updateLibraryEntry(user.uid, title.id, {
        current_chapter: parsedChapter,
        total_chapters: parsedTotal,
      });
      if (parsedChapter !== prev.current_chapter) {
        void logActivity({
          userId: user.uid,
          type: 'progress_updated',
          titleId: title.id,
          titleName: title.title,
          titleCoverUrl: title.cover_url,
          metadata: { chapter: parsedChapter },
        });
        void recomputeUserChallengesProgress(user.uid, profile?.username || 'A reader');
        void checkAndAwardBadges(user.uid, {
          eventKind: 'progress',
          eventTime: new Date(),
        });
      }
      showToast('Progress saved.');
    } catch (err) {
      setEntry(prev);
      setChapterDraft(String(prev.current_chapter));
      setTotalDraft(prev.total_chapters ? String(prev.total_chapters) : '');
      showToast(extractFriendlyError(err, 'Could not save progress.'), 'error');
    }
  };

  const isFavorite = Boolean(title && profile?.favoriteTitleIds.includes(title.id));

  const handleToggleFavorite = async () => {
    if (!user || !profile || !title) {
      navigate('/login', { state: { from: `/titles/${id}` } });
      return;
    }
    const curr = profile.favoriteTitleIds ?? [];
    let next: string[];
    if (curr.includes(title.id)) {
      next = curr.filter((tid) => tid !== title.id);
    } else {
      if (curr.length >= LIMITS.FAVORITES_MAX) {
        showToast(`You can pin up to ${LIMITS.FAVORITES_MAX} favorite titles.`, 'info');
        return;
      }
      next = [...curr, title.id];
    }
    setFavoriteBusy(true);
    try {
      await updateProfile(user.uid, { favoriteTitleIds: next });
      setProfileLocal({ ...profile, favoriteTitleIds: next });
      showToast(next.includes(title.id) ? 'Added to favorites.' : 'Removed from favorites.', 'info');
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not update favorites.'), 'error');
    } finally {
      setFavoriteBusy(false);
    }
  };

  const handleRemove = async () => {
    if (!user || !title || !entry) return;
    setBusy(true);
    try {
      await removeLibraryEntry(user.uid, title.id);
      void bumpTitleStats(title.id, {
        total: -1,
        completed: entry.reading_status === 'Completed' ? -1 : 0,
      });
      setEntry(null);
      showToast('Removed from your library.', 'info');
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not remove title.'), 'error');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
        <div className="h-5 w-28 rounded bg-[#14141F] animate-pulse mb-8" />
        <div className="grid grid-cols-1 md:grid-cols-[290px_1fr] gap-8 lg:gap-12">
          <div className="aspect-[2/3] rounded-2xl glass-surface animate-pulse" />
          <div className="space-y-4">
            <div className="h-10 w-2/3 rounded bg-[#14141F] animate-pulse" />
            <div className="h-5 w-1/3 rounded bg-[#14141F] animate-pulse" />
            <div className="h-28 w-full rounded-2xl glass-surface animate-pulse mt-6" />
          </div>
        </div>
      </div>
    );
  }

  if (notFound || !title) {
    return (
      <MotionPage className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
        <EmptyState
          icon={BookOpen}
          title="Title not found"
          description="This title may have been removed or the link is invalid."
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

  const theme = getCoverTheme(title.title);

  return (
    <MotionPage className="relative pb-16">
      {/* Subtle atmospheric backdrop matched to the title */}
      <div className="relative overflow-hidden border-b border-[#7C3AED]/15">
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 bg-gradient-to-br ${theme.gradient} opacity-45`}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{ backgroundImage: theme.glow }}
        />
        {title.cover_url && (
          <img
            src={title.cover_url}
            alt=""
            aria-hidden="true"
            referrerPolicy="no-referrer"
            className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-20 blur-3xl scale-110"
          />
        )}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0A0A0F] via-[#0A0A0F]/70 to-[#0A0A0F]/55"
        />

        <div className="relative z-10 max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-7 pb-10 sm:pb-12">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-7">
            <Link
              to="/browse"
              className="inline-flex items-center gap-2 text-sm text-[#D1D5DB] hover:text-white transition-colors rounded-md"
            >
              <ArrowLeft className="w-4 h-4" />
              Back to Discover
            </Link>

            <button
              type="button"
              onClick={() => setSuggestModalOpen(true)}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#F5F5F7] glass-surface hover:border-[#8B5CF6]/60 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
            >
              <PencilLine className="w-3.5 h-3.5 text-[#A78BFA]" />
              Edit / Suggest Update
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-[260px_1fr] lg:grid-cols-[310px_1fr] gap-8 lg:gap-12 items-start">
            {/* Large Cover Column */}
            <div className="relative w-full max-w-[270px] mx-auto md:max-w-none md:mx-0 rounded-2xl overflow-hidden border border-[#7C3AED]/30 shadow-2xl shadow-black/60">
              <CoverImage
                src={title.cover_url}
                title={title.title}
                author={title.author}
                type={title.type}
                size="lg"
              />
              {title.status && (
                <div className="absolute top-3 right-3 z-20">
                  <CornerStatusBadge status={title.status} />
                </div>
              )}
            </div>

            {/* Rich Metadata Column */}
            <div className="space-y-6">
              <div>
                <h1 className="text-3xl sm:text-4xl lg:text-5xl font-semibold tracking-tight text-[#F5F5F7] [text-wrap:balance] leading-[1.12]">
                  {title.title}
                </h1>
                <p className="text-base text-[#D1D5DB]/85 mt-2.5">
                  {title.author || 'Unknown author'}
                </p>
                <div className="flex flex-wrap items-center gap-2 mt-4">
                  <TypeBadge type={title.type} />
                  <StatusBadge status={title.status} />
                  <button
                    type="button"
                    disabled={favoriteBusy}
                    onClick={() => void handleToggleFavorite()}
                    className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-lg border transition-colors cursor-pointer disabled:opacity-60 ${
                      isFavorite
                        ? 'bg-rose-500/15 border-rose-400/45 text-rose-200 hover:bg-rose-500/25'
                        : 'bg-[#0A0A0F]/65 border-[#26263A] text-[#9CA3AF] hover:text-[#F5F5F7] hover:border-[#8B5CF6]/50'
                    }`}
                  >
                    <Heart className={`w-3.5 h-3.5 ${isFavorite ? 'fill-rose-400 text-rose-400' : ''}`} />
                    {isFavorite ? 'Favorited' : 'Favorite'}
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {title.genres.length > 0 ? (
                  title.genres.map((genre) => (
                    <Link
                      key={genre}
                      to={`/browse?genres=${encodeURIComponent(genre)}`}
                      className="px-3 py-1 text-xs font-medium rounded-lg bg-[#1C1A30]/85 border border-[#7C3AED]/30 hover:border-[#8B5CF6]/70 text-[#E5E2F8] hover:text-white transition-colors"
                    >
                      {genre}
                    </Link>
                  ))
                ) : (
                  <span className="px-3 py-1 text-xs font-medium rounded-lg bg-[#1A1A26]/90 border border-[#32324A]/80 text-[#9CA3AF]">
                    Uncategorized
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setGenreFixOpen(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-[#A78BFA] hover:text-[#C4B5FD] bg-[#0A0A0F]/65 hover:bg-[#1B1B2E] border border-[#7C3AED]/25 hover:border-[#8B5CF6]/60 rounded-lg transition-colors cursor-pointer"
                >
                  <Tags className="w-3 h-3" />
                  Suggest genre fix
                </button>
              </div>

              {title.tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {title.tags.map((tag) => (
                    <Link
                      key={tag}
                      to={`/browse?q=${encodeURIComponent(tag)}`}
                      className="px-2.5 py-0.5 text-[11px] rounded-md bg-[#1B1B29]/80 text-[#9CA3AF] hover:text-[#F5F5F7] transition-colors"
                    >
                      {tag}
                    </Link>
                  ))}
                </div>
              )}

              <DualRatingPanel
                title={title}
                onTitleUpdated={(patch) =>
                  setTitle((curr) => (curr ? { ...curr, ...patch } : curr))
                }
              />

              {/* Library Tracking Panel */}
              <div className="rounded-2xl glass-elevated p-5 space-y-5">
                {!entry ? (
                  <div className="relative inline-block w-full sm:w-auto">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setAddMenuOpen((prev) => !prev)}
                      className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-60 rounded-xl transition-colors cursor-pointer shadow-lg shadow-[#7C3AED]/25"
                    >
                      <Plus className="w-4 h-4" />
                      Add to Library
                      <ChevronDown className="w-4 h-4" />
                    </button>

                    {addMenuOpen && (
                      <>
                        <div
                          className="fixed inset-0 z-10"
                          onClick={() => setAddMenuOpen(false)}
                        />
                        <div className="absolute left-0 mt-2 z-20 w-52 rounded-xl bg-[#181826] border border-[#7C3AED]/30 py-1.5 shadow-2xl shadow-black/60">
                          {READING_STATUSES.map((status) => (
                            <button
                              key={status}
                              type="button"
                              onClick={() => void handleAddToLibrary(status)}
                              className="w-full text-left px-4 py-2 text-sm text-[#F5F5F7] hover:bg-[#7C3AED]/25 hover:text-white transition-colors cursor-pointer"
                            >
                              {status}
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="text-xs font-medium text-[#9CA3AF] mb-1">
                          Reading Status
                        </p>
                        <select
                          aria-label="Reading status"
                          value={entry.reading_status}
                          onChange={(e) =>
                            void handleStatusChange(e.target.value as ReadingStatus)
                          }
                          className="rounded-xl bg-[#0A0A0F]/90 border border-[#26263A] px-3.5 py-2 text-sm font-medium text-[#F5F5F7] focus:border-[#8B5CF6] focus:outline-none"
                        >
                          {READING_STATUSES.map((status) => (
                            <option key={status} value={status}>
                              {status}
                            </option>
                          ))}
                        </select>
                      </div>

                      <button
                        type="button"
                        onClick={() => void handleRemove()}
                        disabled={busy}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-[#9CA3AF] hover:text-rose-300 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Remove from library
                      </button>
                    </div>

                    <div className="space-y-3">
                      <div className="grid grid-cols-2 gap-4 max-w-xs">
                        <div>
                          <label
                            htmlFor="chapter-current"
                            className="block text-xs font-medium text-[#9CA3AF] mb-1"
                          >
                            Current Chapter
                          </label>
                          <input
                            id="chapter-current"
                            type="number"
                            min={0}
                            max={LIMITS.CHAPTER_MAX}
                            value={chapterDraft}
                            onChange={(e) => setChapterDraft(e.target.value)}
                            onBlur={() => void saveChapterProgress()}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.currentTarget.blur();
                              }
                            }}
                            className="w-full rounded-xl bg-[#0A0A0F]/90 border border-[#26263A] px-3 py-2 text-sm font-mono tabular-nums text-[#F5F5F7] focus:border-[#8B5CF6] focus:outline-none"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="chapter-total"
                            className="block text-xs font-medium text-[#9CA3AF] mb-1"
                          >
                            Total Chapters
                          </label>
                          <input
                            id="chapter-total"
                            type="number"
                            min={1}
                            max={LIMITS.CHAPTER_MAX}
                            placeholder="Optional"
                            value={totalDraft}
                            onChange={(e) => setTotalDraft(e.target.value)}
                            onBlur={() => void saveChapterProgress()}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.currentTarget.blur();
                              }
                            }}
                            className="w-full rounded-xl bg-[#0A0A0F]/90 border border-[#26263A] px-3 py-2 text-sm font-mono tabular-nums text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none"
                          />
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs text-[#9CA3AF] tabular-nums">
                          <span>Progress</span>
                          <span className="font-mono text-[#F5F5F7]">
                            {entry.current_chapter}
                            {entry.total_chapters ? ` / ${entry.total_chapters}` : ' ch'}
                          </span>
                        </div>
                        <ProgressBar
                          current={entry.current_chapter}
                          total={entry.total_chapters}
                          heightClass="h-2"
                        />
                      </div>
                    </div>
                  </>
                )}
              </div>

              {/* Synopsis */}
              <div className="space-y-2">
                <h2 className="text-sm font-semibold text-[#F5F5F7]">Synopsis</h2>
                {title.description ? (
                  <p className="text-sm sm:text-[15px] text-[#D1D5DB]/85 leading-relaxed whitespace-pre-line max-w-[68ch]">
                    {title.description}
                  </p>
                ) : (
                  <div className="rounded-xl bg-[#0A0A0F]/65 border border-[#26263A]/80 px-4 py-3 max-w-[68ch]">
                    <p className="text-sm text-[#9CA3AF]">
                      No description yet.
                    </p>
                  </div>
                )}
              </div>

              <WhereToReadSection title={title} />
            </div>
          </div>
        </div>
      </div>

      {/* Rich Discovery & Relationship Sections */}
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-12 space-y-12">
        <RelatedTitlesSection
          title={title}
          relatedTitles={relatedTitles}
          canEdit={canEditMetadata}
          onUpdated={(nextIds, nextRecords) => {
            setTitle((curr) => (curr ? { ...curr, related_title_ids: nextIds } : curr));
            setRelatedTitles(nextRecords);
          }}
        />

        <CharacterGallerySection
          title={title}
          canEdit={canEditMetadata}
          onUpdated={(nextChars) => {
            setTitle((curr) => (curr ? { ...curr, characters: nextChars } : curr));
          }}
        />

        <ReviewsSection title={title} />

        {(
          [
            {
              key: 'manga' as const,
              heading: 'More Manga like this',
              subtitle: 'Manga sharing genres with this title',
              items: relatedShelves.manga,
            },
            {
              key: 'manhwa' as const,
              heading: 'More Manhwa like this',
              subtitle: 'Manhwa sharing genres with this title',
              items: relatedShelves.manhwa,
            },
            {
              key: 'novel' as const,
              heading: 'More Novels like this',
              subtitle: 'Novels sharing genres with this title',
              items: relatedShelves.novel,
            },
          ]
            .sort((a, b) => {
              if (a.key === title.type) return -1;
              if (b.key === title.type) return 1;
              return 0;
            })
            .filter((shelf) => shelf.items.length > 0)
        ).map((shelf) => (
          <DiscoveryShelf
            key={shelf.key}
            title={shelf.heading}
            subtitle={shelf.subtitle}
            items={shelf.items}
          />
        ))}
      </div>

      <SuggestUpdateModal
        open={suggestModalOpen}
        onClose={() => setSuggestModalOpen(false)}
        title={title}
      />

      <SuggestGenreFixModal
        open={genreFixOpen}
        onClose={() => setGenreFixOpen(false)}
        title={title}
      />
    </MotionPage>
  );
}
