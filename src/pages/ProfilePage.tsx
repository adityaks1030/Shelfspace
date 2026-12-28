import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Check, CheckCircle2, ExternalLink, Globe, Heart, Image as ImageIcon, LayoutGrid, List, Lock, Award, Palette, Pencil, Rows3, Trash2, Trophy, X } from 'lucide-react';
import { MotionPage } from '../components/MotionPage';
import { CoverImage } from '../components/CoverImage';
import { UserAvatar } from '../components/UserAvatar';
import { FollowListModal } from '../components/FollowListModal';
import { BadgesGrid } from '../components/BadgesGrid';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  getFollowCounts,
  getTitlesByIdsBatch,
  listUserLibrary,
  updateProfile,
} from '../lib/data';
import {
  checkAndAwardBadges,
  listAllBadges,
  listUserBadges,
  listUserParticipations,
  seedStandardBadgesIfMissing,
} from '../lib/social3c';
import { extractFriendlyError } from '../lib/firebase';
import { ACCENT_PALETTES, applyAccentTheme } from '../lib/theme';
import {
  ACCENT_COLORS,
  ADMIN_EMAIL,
  formatChallengeTarget,
  LIBRARY_LAYOUTS,
  LIMITS,
  STANDARD_BADGES,
  type AccentColor,
  type BadgeRecord,
  type ChallengeParticipantRecord,
  type ChallengeRecord,
  type LibraryEntryRecord,
  type LibraryLayout,
  type TitleRecord,
  type UserBadgeRecord,
} from '../types/readspace';

export function ProfilePage() {
  const { user, profile, setProfileLocal } = useAuth();
  const { showToast } = useToast();

  const [entries, setEntries] = useState<LibraryEntryRecord[]>([]);
  const [favorites, setFavorites] = useState<TitleRecord[]>([]);
  const [allBadges, setAllBadges] = useState<BadgeRecord[]>(STANDARD_BADGES);
  const [earnedBadges, setEarnedBadges] = useState<UserBadgeRecord[]>([]);
  const [activeChallenges, setActiveChallenges] = useState<
    Array<{ challenge: ChallengeRecord; participant: ChallengeParticipantRecord }>
  >([]);
  const [completedChallenges, setCompletedChallenges] = useState<
    Array<{ challenge: ChallengeRecord; participant: ChallengeParticipantRecord }>
  >([]);
  const [loading, setLoading] = useState(true);

  const [followCounts, setFollowCounts] = useState({ followersCount: 0, followingCount: 0 });
  const [followModal, setFollowModal] = useState<'followers' | 'following' | null>(null);
  const [togglingPrivacy, setTogglingPrivacy] = useState(false);

  const [editing, setEditing] = useState(false);
  const [usernameDraft, setUsernameDraft] = useState('');
  const [bioDraft, setBioDraft] = useState('');
  const [bannerDraft, setBannerDraft] = useState('');
  const [savingBanner, setSavingBanner] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (profile) {
      setUsernameDraft(profile.username);
      setBioDraft(profile.bio ?? '');
      setBannerDraft(profile.profileBannerUrl ?? '');
    }
  }, [profile]);

  const refreshCounts = useCallback(async () => {
    if (!user) return;
    const counts = await getFollowCounts(user.uid);
    setFollowCounts(counts);
  }, [user]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    setLoading(true);
    const isAdmin = Boolean(user.emailVerified && user.email === ADMIN_EMAIL);
    if (isAdmin) void seedStandardBadgesIfMissing();

    Promise.all([
      listUserLibrary(user.uid),
      getFollowCounts(user.uid),
      listAllBadges(),
      listUserBadges(user.uid),
      listUserParticipations(user.uid),
    ])
      .then(([rows, counts, badgesList, userBadges, participations]) => {
        if (!active) return;
        setEntries(rows);
        setFollowCounts(counts);
        setAllBadges(badgesList);
        setEarnedBadges(userBadges);
        setActiveChallenges(participations.active);
        setCompletedChallenges(participations.completed);

        // Evaluate any newly unlocked badges silently in the background
        void checkAndAwardBadges(user.uid).then((newly) => {
          if (active && newly.length > 0) {
            void listUserBadges(user.uid).then((fresh) => {
              if (active) setEarnedBadges(fresh);
            });
          }
        });
      })
      .catch((err) => {
        showToast(extractFriendlyError(err, 'Could not load reading stats.'), 'error');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user, showToast]);

  const favIds = profile?.favoriteTitleIds;
  useEffect(() => {
    if (!favIds || favIds.length === 0) {
      setFavorites([]);
      return;
    }
    let active = true;
    getTitlesByIdsBatch(favIds)
      .then((docs) => {
        if (!active) return;
        const map = new Map(docs.map((t) => [t.id, t]));
        setFavorites(
          favIds.map((id) => map.get(id)).filter((t): t is TitleRecord => Boolean(t)),
        );
      })
      .catch(() => {
        if (active) setFavorites([]);
      });
    return () => {
      active = false;
    };
  }, [favIds]);

  const stats = useMemo(() => {
    const totalInLibrary = entries.length;
    const completed = entries.filter((e) => e.reading_status === 'Completed');
    const totalChapters = entries.reduce((sum, e) => sum + e.current_chapter, 0);
    return {
      totalInLibrary,
      completedCount: completed.length,
      totalChapters,
      recentlyCompleted: completed.slice(0, 5),
    };
  }, [entries]);

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !profile) return;
    if (!user.emailVerified) {
      showToast('Please verify your email address before editing your profile.', 'error');
      return;
    }
    const cleanName = usernameDraft.trim();
    if (!cleanName) {
      showToast('Username cannot be empty.', 'error');
      return;
    }
    setSaving(true);
    try {
      await updateProfile(user.uid, {
        username: cleanName,
        bio: bioDraft.trim() || null,
      });
      setProfileLocal({
        ...profile,
        username: cleanName,
        usernameLower: cleanName.toLowerCase(),
        bio: bioDraft.trim() || null,
      });
      setEditing(false);
      showToast('Profile saved.');
    } catch (err) {
      showToast(extractFriendlyError(err, 'Failed to save profile.'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePrivacy = async () => {
    if (!user || !profile || togglingPrivacy) return;
    const nextIsPublic = !profile.isPublic;
    setTogglingPrivacy(true);
    try {
      await updateProfile(user.uid, { isPublic: nextIsPublic });
      setProfileLocal({ ...profile, isPublic: nextIsPublic });
      showToast(
        nextIsPublic
          ? 'Profile is now public.'
          : 'Profile is now private. Only followers can see your library and activity.',
        'info',
      );
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not update privacy setting.'), 'error');
    } finally {
      setTogglingPrivacy(false);
    }
  };

  const handleRemoveFavorite = async (titleId: string) => {
    if (!user || !profile) return;
    const nextFavs = (profile.favoriteTitleIds ?? []).filter((id) => id !== titleId);
    try {
      await updateProfile(user.uid, { favoriteTitleIds: nextFavs });
      setProfileLocal({ ...profile, favoriteTitleIds: nextFavs });
      showToast('Removed from favorites.', 'info');
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not update favorites.'), 'error');
    }
  };

  const handleSelectAccent = async (color: AccentColor) => {
    if (!user || !profile) return;
    applyAccentTheme(color);
    try {
      await updateProfile(user.uid, { accentColor: color });
      setProfileLocal({ ...profile, accentColor: color });
      showToast(`Accent theme set to ${ACCENT_PALETTES[color].label}.`);
    } catch (err) {
      applyAccentTheme(profile.accentColor ?? 'violet');
      showToast(extractFriendlyError(err, 'Could not update theme color.'), 'error');
    }
  };

  const handleSelectLayout = async (layout: LibraryLayout) => {
    if (!user || !profile) return;
    try {
      await updateProfile(user.uid, { libraryLayout: layout });
      setProfileLocal({ ...profile, libraryLayout: layout });
      showToast(`Library layout set to ${layout}.`);
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not update library layout.'), 'error');
    }
  };

  const handleSaveBanner = async () => {
    if (!user || !profile) return;
    const trimmed = bannerDraft.trim();
    if (trimmed && !/^https?:\/\//i.test(trimmed)) {
      showToast('Banner URL must start with http:// or https://', 'error');
      return;
    }
    setSavingBanner(true);
    try {
      await updateProfile(user.uid, { profileBannerUrl: trimmed || null });
      setProfileLocal({ ...profile, profileBannerUrl: trimmed || null });
      showToast(trimmed ? 'Profile banner updated.' : 'Profile banner cleared.');
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not save banner URL.'), 'error');
    } finally {
      setSavingBanner(false);
    }
  };

  const displayName = profile?.username || 'Reader';
  const isPublic = profile?.isPublic ?? true;
  const activeAccent: AccentColor = profile?.accentColor ?? 'violet';
  const activeLayout: LibraryLayout = profile?.libraryLayout ?? 'grid';
  const publicProfilePath = `/u/${encodeURIComponent(user?.uid || displayName)}`;

  return (
    <MotionPage className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 space-y-10">
      {/* Header Card */}
      <section className="rounded-2xl bg-[#14141F] border border-[var(--accent)]/30 overflow-hidden">
        {profile?.profileBannerUrl && (
          <div className="relative h-36 sm:h-44 w-full overflow-hidden bg-[#0E0E17]">
            <img
              src={profile.profileBannerUrl}
              alt={`${displayName}'s profile banner`}
              className="h-full w-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#14141F] via-[#14141F]/35 to-transparent" />
          </div>
        )}
        <div className="p-6 sm:p-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-start gap-6">
          <UserAvatar
            name={displayName}
            avatarUrl={profile?.avatar_url}
            size="lg"
          />

          <div className="flex-1 min-w-0">
            {editing ? (
              <form onSubmit={handleSaveProfile} className="space-y-4 max-w-md">
                <div>
                  <label
                    htmlFor="profile-username"
                    className="block text-xs font-medium text-[#9CA3AF] mb-1"
                  >
                    Username
                  </label>
                  <input
                    id="profile-username"
                    type="text"
                    required
                    maxLength={LIMITS.USERNAME_MAX}
                    value={usernameDraft}
                    onChange={(e) => setUsernameDraft(e.target.value)}
                    className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2 text-sm text-[#F5F5F7] focus:border-[#7C3AED] focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="profile-bio"
                    className="block text-xs font-medium text-[#9CA3AF] mb-1"
                  >
                    Bio
                  </label>
                  <textarea
                    id="profile-bio"
                    rows={3}
                    maxLength={LIMITS.BIO_MAX}
                    value={bioDraft}
                    onChange={(e) => setBioDraft(e.target.value)}
                    placeholder="What genres do you enjoy?"
                    className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#7C3AED] focus:outline-none resize-none"
                  />
                </div>
                <div className="flex items-center gap-2.5">
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-60 rounded-xl transition-colors cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    {saving ? 'Saving...' : 'Save'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditing(false);
                      setUsernameDraft(profile?.username || '');
                      setBioDraft(profile?.bio || '');
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#9CA3AF] hover:text-[#F5F5F7] rounded-xl transition-colors cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h1 className="text-2xl font-semibold tracking-tight text-[#F5F5F7] truncate">
                    {displayName}
                  </h1>
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      to={publicProfilePath}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-[#C4B5FD] bg-[#7C3AED]/15 hover:bg-[#7C3AED]/25 border border-[#8B5CF6]/35 rounded-xl transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Public Profile
                    </Link>
                    <button
                      type="button"
                      onClick={() => setEditing(true)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-[#F5F5F7] bg-[#0A0A0F] hover:bg-[#1B1B29] border border-[#26263A] rounded-xl transition-colors cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5 text-[#9CA3AF]" />
                      Edit Profile
                    </button>
                  </div>
                </div>
                <p className="text-sm text-[#9CA3AF] mt-2 max-w-[60ch] leading-relaxed">
                  {profile?.bio || 'No bio yet. Add a short note about what you read.'}
                </p>

                {/* Clickable Social Counts */}
                <div className="flex flex-wrap items-center gap-6 mt-4">
                  <button
                    type="button"
                    onClick={() => setFollowModal('followers')}
                    className="group inline-flex items-baseline gap-1.5 cursor-pointer"
                  >
                    <span className="font-mono font-semibold text-sm text-[#F5F5F7] tabular-nums group-hover:text-[#C4B5FD] transition-colors">
                      {loading ? '—' : followCounts.followersCount}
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
                    <span className="font-mono font-semibold text-sm text-[#F5F5F7] tabular-nums group-hover:text-[#C4B5FD] transition-colors">
                      {loading ? '—' : followCounts.followingCount}
                    </span>
                    <span className="text-xs text-[#9CA3AF] group-hover:text-[#D1D5DB] transition-colors">
                      Following
                    </span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Privacy Setting Row */}
        <div className="pt-5 border-t border-[#26263A]/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <p className="text-xs font-semibold text-[#F5F5F7] inline-flex items-center gap-1.5">
              {isPublic ? (
                <Globe className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Lock className="w-3.5 h-3.5 text-[#A78BFA]" />
              )}
              {isPublic ? 'Public profile' : 'Private profile'}
            </p>
            <p className="text-xs text-[#9CA3AF]">
              {isPublic
                ? 'Anyone can view your library shelf, favorites, and reading activity.'
                : 'Your library, favorites, and activity are hidden from non-followers.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleTogglePrivacy()}
            disabled={togglingPrivacy}
            role="switch"
            aria-checked={isPublic}
            aria-label="Toggle public profile"
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-60 ${
              isPublic
                ? 'bg-[#7C3AED] border-[#8B5CF6]'
                : 'bg-[#0A0A0F] border-[#26263A]'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                isPublic ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>
        </div>
      </section>

      {/* Appearance & Preferences (Own Profile Only) */}
      <section className="rounded-2xl bg-[#14141F] border border-[#26263A] p-6 space-y-6">
        <div className="flex items-center gap-2">
          <Palette className="w-4 h-4 text-[var(--accent-hover)]" />
          <h2 className="text-base font-semibold text-[#F5F5F7]">Appearance &amp; Preferences</h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Accent Theme Swatches */}
          <div className="space-y-2.5">
            <p className="text-xs font-medium text-[#D1D5DB]">Accent Color</p>
            <div className="flex flex-wrap gap-2.5">
              {ACCENT_COLORS.map((color) => {
                const palette = ACCENT_PALETTES[color];
                const selected = activeAccent === color;
                return (
                  <button
                    key={color}
                    type="button"
                    onClick={() => void handleSelectAccent(color)}
                    title={palette.label}
                    className={`inline-flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
                      selected
                        ? 'bg-[#1D1D2C] border-white/50 text-white'
                        : 'bg-[#0E0E17] border-[#26263A] text-[#9CA3AF] hover:text-[#F5F5F7]'
                    }`}
                  >
                    <span
                      className="h-3.5 w-3.5 rounded-full border border-white/25"
                      style={{ backgroundColor: palette.primary }}
                    />
                    {palette.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Library Layout Selector */}
          <div className="space-y-2.5">
            <p className="text-xs font-medium text-[#D1D5DB]">Library Layout</p>
            <div className="grid grid-cols-3 gap-2">
              {LIBRARY_LAYOUTS.map((layout) => {
                const selected = activeLayout === layout;
                const Icon =
                  layout === 'grid' ? LayoutGrid : layout === 'compact' ? Rows3 : List;
                const label =
                  layout === 'grid' ? 'Grid' : layout === 'compact' ? 'Compact' : 'List';
                return (
                  <button
                    key={layout}
                    type="button"
                    onClick={() => void handleSelectLayout(layout)}
                    className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
                      selected
                        ? 'accent-bg border-transparent text-white'
                        : 'bg-[#0E0E17] border-[#26263A] text-[#9CA3AF] hover:text-[#F5F5F7]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Profile Banner URL */}
        <div className="space-y-2.5 pt-4 border-t border-[#26263A]/80">
          <label
            htmlFor="profile-banner-url"
            className="text-xs font-medium text-[#D1D5DB] inline-flex items-center gap-1.5"
          >
            <ImageIcon className="w-3.5 h-3.5 text-[#9CA3AF]" />
            Profile Banner URL (optional)
          </label>
          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              id="profile-banner-url"
              type="url"
              value={bannerDraft}
              onChange={(e) => setBannerDraft(e.target.value)}
              placeholder="https://example.com/banner.jpg"
              className="flex-1 rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[var(--accent)] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void handleSaveBanner()}
              disabled={savingBanner}
              className="px-4 py-2 rounded-xl accent-bg text-xs font-semibold text-white hover:opacity-95 disabled:opacity-50 transition-opacity cursor-pointer whitespace-nowrap"
            >
              {savingBanner ? 'Saving...' : 'Save Banner'}
            </button>
          </div>
          {bannerDraft.trim() && /^https?:\/\//i.test(bannerDraft.trim()) && (
            <div className="relative h-28 w-full rounded-xl overflow-hidden border border-[#26263A] bg-[#0A0A0F]">
              <img
                src={bannerDraft.trim()}
                alt="Banner preview"
                className="h-full w-full object-cover"
              />
            </div>
          )}
        </div>
      </section>

      {/* Stats Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4 sm:gap-5">
        <div className="rounded-2xl bg-[#14141F] border border-[#26263A] p-6">
          <p className="text-xs font-medium text-[#9CA3AF]">In Library</p>
          <p className="text-3xl font-semibold tracking-tight text-[#F5F5F7] mt-2 font-mono tabular-nums">
            {loading ? '—' : stats.totalInLibrary}
          </p>
        </div>
        <div className="rounded-2xl bg-[#14141F] border border-[#26263A] p-6">
          <p className="text-xs font-medium text-[#9CA3AF]">Completed</p>
          <p className="text-3xl font-semibold tracking-tight text-[#22C55E] mt-2 font-mono tabular-nums">
            {loading ? '—' : stats.completedCount}
          </p>
        </div>
        <div className="rounded-2xl bg-[#14141F] border border-[#26263A] p-6">
          <p className="text-xs font-medium text-[#9CA3AF]">Chapters Read</p>
          <p className="text-3xl font-semibold tracking-tight text-[#F5F5F7] mt-2 font-mono tabular-nums">
            {loading ? '—' : stats.totalChapters.toLocaleString()}
          </p>
        </div>
      </section>

      {/* Badges Section */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-[#F5F5F7] inline-flex items-center gap-2">
            <Award className="w-4 h-4 text-[#A78BFA]" />
            Badges
            <span className="text-xs font-mono font-normal text-[#9CA3AF] tabular-nums">
              {earnedBadges.length}/{allBadges.length}
            </span>
          </h2>
          <Link
            to="/leaderboards"
            className="text-xs font-medium text-[#8B5CF6] hover:text-[#A78BFA] transition-colors"
          >
            Leaderboards
          </Link>
        </div>
        <BadgesGrid
          earnedBadges={earnedBadges}
          allBadges={allBadges}
          showLocked
        />
      </section>

      {/* Active & Completed Challenges */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-[#F5F5F7] inline-flex items-center gap-2">
            <Trophy className="w-4 h-4 text-[#A78BFA]" />
            Reading Challenges
          </h2>
          <Link
            to="/challenges"
            className="text-xs font-medium text-[#8B5CF6] hover:text-[#A78BFA] transition-colors"
          >
            Browse Challenges
          </Link>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-2xl bg-[#14141F] border border-[#26263A] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9CA3AF]">
                Active Challenges
              </h3>
              <span className="text-xs font-mono text-[#E9D5FF] tabular-nums">
                {activeChallenges.length}
              </span>
            </div>
            {activeChallenges.length === 0 ? (
              <p className="text-xs text-[#9CA3AF]">No active challenges yet.</p>
            ) : (
              <ul className="space-y-2.5">
                {activeChallenges.slice(0, 5).map(({ challenge, participant }) => {
                  const pct = Math.min(
                    100,
                    Math.round((participant.progress / challenge.targetCount) * 100),
                  );
                  return (
                    <li key={challenge.id}>
                      <Link
                        to={`/challenges/${encodeURIComponent(challenge.id)}`}
                        className="block rounded-xl bg-[#0A0A0F] border border-[#26263A] hover:border-[#7C3AED]/45 p-3 space-y-1.5 transition-colors"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-[#F5F5F7] truncate">
                            {challenge.title}
                          </span>
                          <span className="font-mono text-[#C4B5FD] tabular-nums shrink-0">
                            {participant.progress}/{challenge.targetCount}
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-[#14141F] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[#7C3AED]"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="rounded-2xl bg-[#14141F] border border-[#26263A] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9CA3AF]">
                Completed Challenges
              </h3>
              <span className="text-xs font-mono text-emerald-300 tabular-nums">
                {completedChallenges.length}
              </span>
            </div>
            {completedChallenges.length === 0 ? (
              <p className="text-xs text-[#9CA3AF]">
                Complete a reading challenge to unlock the Challenge Champion badge.
              </p>
            ) : (
              <ul className="space-y-2.5">
                {completedChallenges.slice(0, 5).map(({ challenge }) => (
                  <li key={challenge.id}>
                    <Link
                      to={`/challenges/${encodeURIComponent(challenge.id)}`}
                      className="flex items-center justify-between gap-3 rounded-xl bg-[#0A0A0F] border border-emerald-500/25 hover:border-emerald-400/45 p-3 transition-colors"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-[#F5F5F7] truncate">
                          {challenge.title}
                        </p>
                        <p className="text-[11px] text-[#9CA3AF] truncate">
                          {formatChallengeTarget(challenge)}
                        </p>
                      </div>
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>

      {/* Favorites Shelf (up to 5 titles) */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-[#F5F5F7] inline-flex items-center gap-2">
            <Heart className="w-4 h-4 text-[#A78BFA]" />
            Favorites
            <span className="text-xs font-mono font-normal text-[#9CA3AF] tabular-nums">
              {favorites.length}/{LIMITS.FAVORITES_MAX}
            </span>
          </h2>
          <Link
            to="/browse"
            className="text-xs font-medium text-[#8B5CF6] hover:text-[#A78BFA] transition-colors"
          >
            Browse Titles
          </Link>
        </div>
        {favorites.length === 0 ? (
          <div className="rounded-2xl bg-[#14141F] border border-[#26263A] px-6 py-8 text-center text-sm text-[#9CA3AF]">
            Pin up to {LIMITS.FAVORITES_MAX} favorite titles from any title page to showcase
            them on your profile.
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-4">
            {favorites.map((item) => (
              <div
                key={item.id}
                className="group relative rounded-2xl bg-[#14141F] border border-[#26263A] overflow-hidden hover:border-[#7C3AED]/50 transition-colors"
              >
                <Link to={`/titles/${encodeURIComponent(item.id)}`} className="block">
                  <CoverImage
                    src={item.cover_url}
                    title={item.title}
                    imgClassName="transition-transform duration-300 group-hover:scale-[1.03]"
                  />
                  <div className="p-3">
                    <p className="text-xs font-medium text-[#F5F5F7] line-clamp-1">
                      {item.title}
                    </p>
                  </div>
                </Link>
                <button
                  type="button"
                  onClick={() => void handleRemoveFavorite(item.id)}
                  aria-label={`Remove ${item.title} from favorites`}
                  className="absolute top-2 right-2 h-7 w-7 rounded-lg bg-[#0A0A0F]/80 backdrop-blur border border-[#26263A] flex items-center justify-center text-[#9CA3AF] hover:text-rose-300 hover:border-rose-400/40 transition-colors cursor-pointer opacity-90 sm:opacity-0 sm:group-hover:opacity-100"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Recently Completed Shelf */}
      {stats.recentlyCompleted.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold text-[#F5F5F7]">
              Recently Completed
            </h2>
            <Link
              to="/library"
              className="text-xs font-medium text-[#8B5CF6] hover:text-[#A78BFA] transition-colors"
            >
              View Library
            </Link>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-4">
            {stats.recentlyCompleted.map((item) => (
              <Link
                key={item.id}
                to={`/titles/${item.title_id}`}
                className="group block rounded-2xl bg-[#14141F] border border-[#26263A] overflow-hidden hover:border-[#7C3AED]/50 transition-colors"
              >
                <CoverImage
                  src={item.title_cover_url}
                  title={item.title_name}
                  imgClassName="transition-transform duration-300 group-hover:scale-[1.03]"
                />
                <div className="p-3">
                  <p className="text-xs font-medium text-[#F5F5F7] line-clamp-1">
                    {item.title_name}
                  </p>
                  <p className="text-[11px] font-mono tabular-nums text-[#9CA3AF] mt-0.5">
                    {item.current_chapter} ch
                  </p>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {user && (
        <FollowListModal
          open={followModal !== null}
          onClose={() => setFollowModal(null)}
          userId={user.uid}
          mode={followModal ?? 'followers'}
          username={displayName}
          onFollowChanged={() => void refreshCounts()}
        />
      )}
    </MotionPage>
  );
}
