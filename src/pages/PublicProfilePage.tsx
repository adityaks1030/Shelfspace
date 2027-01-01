import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  Award,
  BookOpen,
  Calendar,
  Eye,
  EyeOff,
  Heart,
  Loader2,
  Lock,
  MessageSquare,
  Pencil,
  UserX,
} from 'lucide-react';
import { MotionPage } from '../components/MotionPage';
import { CoverImage } from '../components/CoverImage';
import { UserAvatar } from '../components/UserAvatar';
import { FollowButton } from '../components/FollowButton';
import { FollowListModal } from '../components/FollowListModal';
import { ActivityItemCard } from '../components/ActivityItemCard';
import { BadgesGrid } from '../components/BadgesGrid';
import { useAuth } from '../context/AuthContext';
import {
  getFollowCounts,
  getPublicProfile,
  getTitlesByIdsBatch,
  isFollowingUser,
  listActivitiesForUser,
  listReviewsByUser,
  listUserLibrary,
} from '../lib/data';
import { listAllBadges, listUserBadges } from '../lib/social3c';
import { getAccentPalette } from '../lib/theme';
import {
  ADMIN_EMAIL,
  formatRelativeTime,
  STANDARD_BADGES,
  type ActivityRecord,
  type BadgeRecord,
  type LibraryEntryRecord,
  type ProfileRecord,
  type ReviewRecord,
  type TitleRecord,
  type UserBadgeRecord,
} from '../types/readspace';

type ProfileTab = 'library' | 'reviews' | 'activity';
type LibraryFilter = 'All' | 'Reading' | 'Completed' | 'Plan to Read';

export function PublicProfilePage() {
  const { identifier, userId } = useParams<{ identifier?: string; userId?: string }>();
  const lookupKey = identifier || userId || '';
  const { user } = useAuth();
  const isAdmin = Boolean(user?.emailVerified && user.email === ADMIN_EMAIL);

  const [profile, setProfile] = useState<ProfileRecord | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(true);
  const [notFound, setNotFound] = useState(false);

  const [counts, setCounts] = useState({ followersCount: 0, followingCount: 0 });
  const [isFollowing, setIsFollowing] = useState(false);

  const [activeTab, setActiveTab] = useState<ProfileTab>('library');
  const [libraryFilter, setLibraryFilter] = useState<LibraryFilter>('All');

  const [entries, setEntries] = useState<LibraryEntryRecord[]>([]);
  const [favorites, setFavorites] = useState<TitleRecord[]>([]);
  const [allBadges, setAllBadges] = useState<BadgeRecord[]>(STANDARD_BADGES);
  const [earnedBadges, setEarnedBadges] = useState<UserBadgeRecord[]>([]);
  const [reviews, setReviews] = useState<ReviewRecord[]>([]);
  const [reviewTitles, setReviewTitles] = useState<Record<string, TitleRecord>>({});
  const [activities, setActivities] = useState<ActivityRecord[]>([]);
  const [loadingContent, setLoadingContent] = useState(false);
  const [revealedSpoilers, setRevealedSpoilers] = useState<Record<string, boolean>>({});

  const [followModal, setFollowModal] = useState<'followers' | 'following' | null>(null);

  const isOwnProfile = Boolean(user && profile && user.uid === profile.id);
  const canViewPrivate = Boolean(
    profile && (isOwnProfile || isAdmin || profile.isPublic || isFollowing),
  );

  // 1. Load public profile + counts + follow relationship
  useEffect(() => {
    let active = true;
    setLoadingProfile(true);
    setNotFound(false);
    setProfile(null);
    setEntries([]);
    setFavorites([]);
    setReviews([]);
    setActivities([]);

    if (!lookupKey.trim()) {
      setNotFound(true);
      setLoadingProfile(false);
      return;
    }

    (async () => {
      try {
        const found = await getPublicProfile(decodeURIComponent(lookupKey));
        if (!active) return;
        if (!found) {
          setNotFound(true);
          setLoadingProfile(false);
          return;
        }
        setProfile(found);

        const [nextCounts, followingFlag, badgesList, userBadgeRows] = await Promise.all([
          getFollowCounts(found.id),
          user && user.uid !== found.id ? isFollowingUser(user.uid, found.id) : Promise.resolve(false),
          listAllBadges(),
          listUserBadges(found.id),
        ]);
        if (!active) return;
        setCounts(nextCounts);
        setIsFollowing(followingFlag);
        setAllBadges(badgesList);
        setEarnedBadges(userBadgeRows);
      } catch {
        if (active) setNotFound(true);
      } finally {
        if (active) setLoadingProfile(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [lookupKey, user]);

  // 2. Load reviews (always visible on public title pages) and private content when permitted
  const loadProfileContent = useCallback(
    async (target: ProfileRecord, allowPrivate: boolean) => {
      setLoadingContent(true);
      try {
        const reviewsPromise = listReviewsByUser(target.id, 30).catch(() => [] as ReviewRecord[]);
        const libraryPromise = allowPrivate
          ? listUserLibrary(target.id).catch(() => [] as LibraryEntryRecord[])
          : Promise.resolve([] as LibraryEntryRecord[]);
        const activityPromise = allowPrivate
          ? listActivitiesForUser(target.id, 30).catch(() => [] as ActivityRecord[])
          : Promise.resolve([] as ActivityRecord[]);
        const favoritesPromise =
          allowPrivate && target.favoriteTitleIds.length > 0
            ? getTitlesByIdsBatch(target.favoriteTitleIds).catch(() => [] as TitleRecord[])
            : Promise.resolve([] as TitleRecord[]);

        const [revRows, libRows, actRows, favRows] = await Promise.all([
          reviewsPromise,
          libraryPromise,
          activityPromise,
          favoritesPromise,
        ]);

        setReviews(revRows);
        setEntries(libRows);
        setActivities(actRows);

        // Preserve user's favorite order
        const favMap = new Map(favRows.map((t) => [t.id, t]));
        setFavorites(
          target.favoriteTitleIds
            .map((id) => favMap.get(id))
            .filter((t): t is TitleRecord => Boolean(t)),
        );

        const uniqueReviewTitleIds = Array.from(new Set(revRows.map((r) => r.titleId)));
        if (uniqueReviewTitleIds.length > 0) {
          const titleDocs = await getTitlesByIdsBatch(uniqueReviewTitleIds).catch(
            () => [] as TitleRecord[],
          );
          const map: Record<string, TitleRecord> = {};
          for (const t of titleDocs) map[t.id] = t;
          setReviewTitles(map);
        } else {
          setReviewTitles({});
        }
      } finally {
        setLoadingContent(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (!profile) return;
    void loadProfileContent(profile, canViewPrivate);
  }, [profile, canViewPrivate, loadProfileContent]);

  const stats = useMemo(() => {
    const totalTitles = entries.length;
    const completed = entries.filter((e) => e.reading_status === 'Completed').length;
    const chaptersRead = entries.reduce((sum, e) => sum + e.current_chapter, 0);
    return { totalTitles, completed, chaptersRead };
  }, [entries]);

  const filteredLibrary = useMemo(() => {
    if (libraryFilter === 'All') return entries;
    return entries.filter((e) => e.reading_status === libraryFilter);
  }, [entries, libraryFilter]);

  const refreshCounts = useCallback(async () => {
    if (!profile) return;
    const next = await getFollowCounts(profile.id);
    setCounts(next);
  }, [profile]);

  if (loadingProfile) {
    return (
      <MotionPage className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-20 flex flex-col items-center justify-center gap-3 text-sm text-[#9CA3AF]">
        <Loader2 className="w-6 h-6 animate-spin text-[#8B5CF6]" />
        Loading profile...
      </MotionPage>
    );
  }

  if (notFound || !profile) {
    return (
      <MotionPage className="max-w-xl mx-auto px-4 py-20 text-center space-y-4">
        <div className="mx-auto h-14 w-14 rounded-2xl bg-[#14141F] border border-[#26263A] flex items-center justify-center">
          <UserX className="w-6 h-6 text-[#9CA3AF]" />
        </div>
        <h1 className="text-xl font-semibold text-[#F5F5F7]">Reader not found</h1>
        <p className="text-sm text-[#9CA3AF]">
          We couldn&rsquo;t find a Shelfspace profile matching that username or ID.
        </p>
        <div className="pt-2">
          <Link
            to="/browse"
            className="inline-flex items-center justify-center px-5 py-2.5 text-sm font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] rounded-xl transition-colors"
          >
            Browse Catalog
          </Link>
        </div>
      </MotionPage>
    );
  }

  const joinedLabel = profile.created_at
    ? profile.created_at.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
    : 'Member';

  const accentPalette = getAccentPalette(profile.accentColor);

  return (
    <MotionPage className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 space-y-8">
      {/* Header Card */}
      <section
        className="rounded-2xl bg-[#14141F] border overflow-hidden"
        style={{ borderColor: `rgba(${accentPalette.borderRgb}, 0.35)` }}
      >
        {profile.profileBannerUrl && (
          <div className="relative h-36 sm:h-48 w-full overflow-hidden bg-[#0E0E17]">
            <img
              src={profile.profileBannerUrl}
              alt={`${profile.username}'s banner`}
              className="h-full w-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#14141F] via-[#14141F]/35 to-transparent" />
          </div>
        )}
        <div className="p-6 sm:p-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-start gap-5 sm:gap-6">
          <UserAvatar
            name={profile.username}
            avatarUrl={profile.avatar_url}
            size="lg"
          />

          <div className="flex-1 min-w-0 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="text-2xl font-semibold tracking-tight text-[#F5F5F7] truncate">
                    {profile.username}
                  </h1>
                  {!profile.isPublic && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#1D1B30] border border-[#7C3AED]/30 text-[11px] font-medium text-[#C4B5FD]">
                      <Lock className="w-3 h-3" />
                      Private
                    </span>
                  )}
                </div>
                <p className="inline-flex items-center gap-1.5 text-xs text-[#9CA3AF]">
                  <Calendar className="w-3.5 h-3.5 text-[#6B7280]" />
                  Joined {joinedLabel}
                </p>
              </div>

              <div className="flex items-center gap-2">
                {isOwnProfile ? (
                  <Link
                    to="/profile"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#F5F5F7] bg-[#0A0A0F] hover:bg-[#1B1B29] border border-[#26263A] rounded-xl transition-colors"
                  >
                    <Pencil className="w-3.5 h-3.5 text-[#9CA3AF]" />
                    Edit Profile
                  </Link>
                ) : (
                  <FollowButton
                    targetUserId={profile.id}
                    initialFollowing={isFollowing}
                    onChange={(nextFollowing, nextCounts) => {
                      setIsFollowing(nextFollowing);
                      setCounts(nextCounts);
                    }}
                  />
                )}
              </div>
            </div>

            <p className="text-sm text-[#D1D5DB]/90 leading-relaxed max-w-[65ch]">
              {profile.bio || 'No bio yet.'}
            </p>

            {/* Social Counts + Compact Reading Stats */}
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-2 text-sm">
              <button
                type="button"
                onClick={() => setFollowModal('followers')}
                className="group inline-flex items-baseline gap-1.5 cursor-pointer"
              >
                <span className="font-mono font-semibold text-[#F5F5F7] tabular-nums group-hover:text-[#C4B5FD] transition-colors">
                  {counts.followersCount}
                </span>
                <span className="text-xs text-[#9CA3AF] group-hover:text-[#D1D5DB] transition-colors">
                  Followers
                </span>
              </button>
              <button
                type="button"
                onClick={() => setFollowModal('following')}
                className="group inline-flex items-baseline gap-1.5 cursor-pointer"
              >
                <span className="font-mono font-semibold text-[#F5F5F7] tabular-nums group-hover:text-[#C4B5FD] transition-colors">
                  {counts.followingCount}
                </span>
                <span className="text-xs text-[#9CA3AF] group-hover:text-[#D1D5DB] transition-colors">
                  Following
                </span>
              </button>

              {canViewPrivate && (
                <>
                  <span className="hidden sm:inline text-[#26263A]">|</span>
                  <div className="inline-flex items-baseline gap-1.5">
                    <span className="font-mono font-semibold text-[#F5F5F7] tabular-nums">
                      {loadingContent ? '—' : stats.totalTitles}
                    </span>
                    <span className="text-xs text-[#9CA3AF]">Titles</span>
                  </div>
                  <div className="inline-flex items-baseline gap-1.5">
                    <span className="font-mono font-semibold text-[#22C55E] tabular-nums">
                      {loadingContent ? '—' : stats.completed}
                    </span>
                    <span className="text-xs text-[#9CA3AF]">Completed</span>
                  </div>
                  <div className="inline-flex items-baseline gap-1.5">
                    <span className="font-mono font-semibold text-[#F5F5F7] tabular-nums">
                      {loadingContent ? '—' : stats.chaptersRead.toLocaleString()}
                    </span>
                    <span className="text-xs text-[#9CA3AF]">Chapters</span>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Earned Badges */}
        {earnedBadges.length > 0 && (
          <div className="pt-5 border-t border-[#26263A]/80 space-y-3">
            <h2 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#9CA3AF]">
              <Award className="w-3.5 h-3.5 text-[#A78BFA]" />
              Badges
            </h2>
            <BadgesGrid earnedBadges={earnedBadges} allBadges={allBadges} />
          </div>
        )}

        {/* Favorites Shelf (respects privacy) */}
        {canViewPrivate && favorites.length > 0 && (
          <div className="pt-5 border-t border-[#26263A]/80 space-y-3">
            <h2 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#9CA3AF]">
              <Heart className="w-3.5 h-3.5 text-[#A78BFA]" />
              Favorites
            </h2>
            <div className="grid grid-cols-3 sm:grid-cols-5 gap-3 sm:gap-4">
              {favorites.map((title) => (
                <Link
                  key={title.id}
                  to={`/titles/${encodeURIComponent(title.id)}`}
                  className="group block rounded-xl bg-[#0A0A0F] border border-[#26263A] overflow-hidden hover:border-[#7C3AED]/55 transition-colors"
                >
                  <CoverImage
                    src={title.cover_url}
                    title={title.title}
                    size="sm"
                    imgClassName="transition-transform duration-300 group-hover:scale-[1.03]"
                  />
                  <div className="p-2">
                    <p className="text-[11px] font-medium text-[#F5F5F7] line-clamp-1 group-hover:text-[#C4B5FD] transition-colors">
                      {title.title}
                    </p>
                  </div>
                </Link>
              ))}
            </div>
          </div>
        )}
        </div>
      </section>

      {/* Tabs */}
      <div className="flex items-center gap-6 border-b border-[#26263A]">
        {(
          [
            { key: 'library', label: 'Library', icon: BookOpen },
            { key: 'reviews', label: 'Reviews', icon: MessageSquare },
            { key: 'activity', label: 'Activity', icon: Activity },
          ] as const
        ).map(({ key, label, icon: Icon }) => {
          const active = activeTab === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setActiveTab(key)}
              className={`relative inline-flex items-center gap-2 pb-3 text-sm font-medium transition-colors cursor-pointer ${
                active ? 'text-[#F5F5F7]' : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
              }`}
            >
              <Icon className={`w-4 h-4 ${active ? 'text-[#8B5CF6]' : 'text-[#6B7280]'}`} />
              <span>{label}</span>
              {key === 'reviews' && reviews.length > 0 && (
                <span className="text-[11px] font-mono text-[#9CA3AF] tabular-nums">
                  {reviews.length}
                </span>
              )}
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 bottom-0 h-[2px] bg-[#7C3AED]"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Tab Content */}
      {activeTab === 'library' && (
        <section className="space-y-5">
          {!canViewPrivate ? (
            <PrivateNotice username={profile.username} />
          ) : loadingContent ? (
            <LoadingRow label="Loading library..." />
          ) : entries.length === 0 ? (
            <EmptyNote text={`${profile.username} hasn't added any titles yet.`} />
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                {(['All', 'Reading', 'Completed', 'Plan to Read'] as const).map((status) => {
                  const count =
                    status === 'All'
                      ? entries.length
                      : entries.filter((e) => e.reading_status === status).length;
                  const active = libraryFilter === status;
                  return (
                    <button
                      key={status}
                      type="button"
                      onClick={() => setLibraryFilter(status)}
                      className={`px-3.5 py-1.5 rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#7C3AED] border-[#7C3AED] text-white'
                          : 'bg-[#14141F] border-[#26263A] text-[#9CA3AF] hover:text-[#F5F5F7] hover:border-[#7C3AED]/40'
                      }`}
                    >
                      {status}{' '}
                      <span className="font-mono opacity-80 tabular-nums ml-1">{count}</span>
                    </button>
                  );
                })}
              </div>

              {filteredLibrary.length === 0 ? (
                <EmptyNote text={`No titles in "${libraryFilter}".`} />
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-4">
                  {filteredLibrary.map((entry) => (
                    <Link
                      key={entry.id}
                      to={`/titles/${encodeURIComponent(entry.title_id)}`}
                      className="group block rounded-2xl bg-[#14141F] border border-[#26263A] overflow-hidden hover:border-[#7C3AED]/50 transition-colors"
                    >
                      <CoverImage
                        src={entry.title_cover_url}
                        title={entry.title_name}
                        imgClassName="transition-transform duration-300 group-hover:scale-[1.03]"
                      />
                      <div className="p-3 space-y-1">
                        <p className="text-xs font-medium text-[#F5F5F7] line-clamp-1 group-hover:text-[#C4B5FD] transition-colors">
                          {entry.title_name}
                        </p>
                        <div className="flex items-center justify-between gap-2 text-[11px] text-[#9CA3AF]">
                          <span className="truncate">{entry.reading_status}</span>
                          <span className="font-mono tabular-nums shrink-0">
                            {entry.current_chapter} ch
                          </span>
                        </div>
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </>
          )}
        </section>
      )}

      {activeTab === 'reviews' && (
        <section className="space-y-4">
          {loadingContent ? (
            <LoadingRow label="Loading reviews..." />
          ) : reviews.length === 0 ? (
            <EmptyNote text={`${profile.username} hasn't written any reviews yet.`} />
          ) : (
            <div className="space-y-4">
              {reviews.map((review) => {
                const titleInfo = reviewTitles[review.titleId];
                const isBlurred = review.contains_spoilers && !revealedSpoilers[review.id];
                return (
                  <article
                    key={review.id}
                    className="rounded-2xl bg-[#14141F] border border-[#26263A] p-4 sm:p-5 flex items-start gap-4"
                  >
                    <Link
                      to={`/titles/${encodeURIComponent(review.titleId)}`}
                      className="w-12 sm:w-14 shrink-0 rounded-lg overflow-hidden border border-[#26263A] block"
                    >
                      <CoverImage
                        src={titleInfo?.cover_url ?? null}
                        title={titleInfo?.title ?? 'Title'}
                        size="sm"
                      />
                    </Link>

                    <div className="flex-1 min-w-0 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          <Link
                            to={`/titles/${encodeURIComponent(review.titleId)}`}
                            className="text-sm font-semibold text-[#F5F5F7] hover:text-[#C4B5FD] transition-colors truncate"
                          >
                            {titleInfo?.title ?? 'View title'}
                          </Link>
                          {review.contains_spoilers && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/35 text-[10px] font-semibold uppercase tracking-wide text-amber-300">
                              <AlertTriangle className="w-3 h-3" />
                              Spoiler
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] text-[#6B7280] tabular-nums whitespace-nowrap">
                          {formatRelativeTime(review.createdAt)}
                        </span>
                      </div>

                      <div className="relative">
                        <p
                          className={`text-sm text-[#D1D5DB] leading-relaxed whitespace-pre-wrap transition-all ${
                            isBlurred ? 'blur-sm select-none opacity-60' : ''
                          }`}
                        >
                          {review.text}
                        </p>
                        {review.contains_spoilers && (
                          <button
                            type="button"
                            onClick={() =>
                              setRevealedSpoilers((prev) => ({
                                ...prev,
                                [review.id]: !prev[review.id],
                              }))
                            }
                            className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-amber-300 hover:text-amber-200 transition-colors cursor-pointer"
                          >
                            {isBlurred ? (
                              <>
                                <Eye className="w-3.5 h-3.5" />
                                Show Spoiler
                              </>
                            ) : (
                              <>
                                <EyeOff className="w-3.5 h-3.5" />
                                Hide Spoiler
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {activeTab === 'activity' && (
        <section className="space-y-3">
          {!canViewPrivate ? (
            <PrivateNotice username={profile.username} />
          ) : loadingContent ? (
            <LoadingRow label="Loading activity..." />
          ) : activities.length === 0 ? (
            <EmptyNote text={`${profile.username} has no recent activity yet.`} />
          ) : (
            <div className="space-y-3">
              {activities.map((item) => (
                <ActivityItemCard
                  key={item.id}
                  activity={item}
                  actor={profile}
                  hideActor
                />
              ))}
            </div>
          )}
        </section>
      )}

      <FollowListModal
        open={followModal !== null}
        onClose={() => setFollowModal(null)}
        userId={profile.id}
        mode={followModal ?? 'followers'}
        username={profile.username}
        onFollowChanged={() => void refreshCounts()}
      />
    </MotionPage>
  );
}

function PrivateNotice({ username }: { username: string }) {
  return (
    <div className="rounded-2xl bg-[#14141F] border border-[#26263A] px-6 py-12 text-center space-y-2.5">
      <div className="mx-auto h-11 w-11 rounded-full bg-[#1D1B30] border border-[#7C3AED]/30 flex items-center justify-center">
        <Lock className="w-5 h-5 text-[#A78BFA]" />
      </div>
      <h3 className="text-sm font-semibold text-[#F5F5F7]">This profile is private</h3>
      <p className="text-xs text-[#9CA3AF] max-w-sm mx-auto">
        Follow {username} to see their reading library, favorites, and activity feed.
      </p>
    </div>
  );
}

function LoadingRow({ label }: { label: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-12 text-xs text-[#9CA3AF]">
      <Loader2 className="w-4 h-4 animate-spin text-[#8B5CF6]" />
      {label}
    </div>
  );
}

function EmptyNote({ text }: { text: string }) {
  return (
    <div className="rounded-2xl bg-[#14141F] border border-[#26263A] px-6 py-12 text-center text-sm text-[#9CA3AF]">
      {text}
    </div>
  );
}
