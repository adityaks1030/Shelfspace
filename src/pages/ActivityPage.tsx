import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, Compass, Globe, Loader2, Users } from 'lucide-react';
import { MotionPage } from '../components/MotionPage';
import { UserAvatar } from '../components/UserAvatar';
import { FollowButton } from '../components/FollowButton';
import { ActivityItemCard } from '../components/ActivityItemCard';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  getProfilesByIdsBatch,
  listCommunityActivities,
  listDiscoverReaders,
  listFeedActivities,
  listFollowingIds,
} from '../lib/data';
import { extractFriendlyError } from '../lib/firebase';
import type { ActivityRecord, ProfileRecord } from '../types/readspace';

type FeedTab = 'following' | 'community';

const PAGE_SIZE = 15;

export function ActivityPage() {
  const { user, profile } = useAuth();
  const { showToast } = useToast();
  const discoverRef = useRef<HTMLElement | null>(null);
  const tabInitializedRef = useRef(false);

  const [activeTab, setActiveTab] = useState<FeedTab>('community');
  const [followingIds, setFollowingIds] = useState<string[]>([]);
  const [actors, setActors] = useState<Record<string, ProfileRecord>>({});

  // Following tab state
  const [followingActivities, setFollowingActivities] = useState<ActivityRecord[]>([]);
  const [followingHasMore, setFollowingHasMore] = useState(false);
  const [loadingFollowing, setLoadingFollowing] = useState(true);
  const [loadingMoreFollowing, setLoadingMoreFollowing] = useState(false);

  // Community tab state
  const [communityActivities, setCommunityActivities] = useState<ActivityRecord[]>([]);
  const [communityHasMore, setCommunityHasMore] = useState(false);
  const [communityCursor, setCommunityCursor] = useState<Date | null>(null);
  const [loadingCommunity, setLoadingCommunity] = useState(true);
  const [loadingMoreCommunity, setLoadingMoreCommunity] = useState(false);

  const [readers, setReaders] = useState<ProfileRecord[]>([]);
  const [loadingReaders, setLoadingReaders] = useState(true);

  const mergeActors = useCallback((nextMap: Record<string, ProfileRecord>) => {
    setActors((prev) => ({ ...prev, ...nextMap }));
  }, []);

  const hydrateActors = useCallback(async (items: ActivityRecord[]) => {
    const ids = Array.from(new Set(items.map((i) => i.userId).filter(Boolean)));
    if (ids.length === 0) return;
    const profiles = await getProfilesByIdsBatch(ids);
    setActors((prev) => {
      const next = { ...prev };
      for (const p of profiles) next[p.id] = p;
      return next;
    });
  }, []);

  const loadFollowingFeed = useCallback(
    async (ids: string[]) => {
      if (ids.length === 0) {
        setFollowingActivities([]);
        setFollowingHasMore(false);
        return;
      }
      const result = await listFeedActivities(ids, PAGE_SIZE, null);
      setFollowingActivities(result.items);
      setFollowingHasMore(result.hasMore);
      await hydrateActors(result.items);
    },
    [hydrateActors],
  );

  const loadCommunityFeed = useCallback(
    async (uid: string, ids: string[]) => {
      const result = await listCommunityActivities(uid, ids, PAGE_SIZE, null);
      setCommunityActivities(result.items);
      setCommunityHasMore(result.hasMore);
      setCommunityCursor(result.nextCursor);
      mergeActors(result.actors);
    },
    [mergeActors],
  );

  useEffect(() => {
    if (!user) return;
    let active = true;
    tabInitializedRef.current = false;
    setLoadingFollowing(true);
    setLoadingCommunity(true);
    setLoadingReaders(true);

    if (profile) {
      setActors((prev) => ({ ...prev, [profile.id]: profile }));
    }

    (async () => {
      try {
        const [ids, discover] = await Promise.all([
          listFollowingIds(user.uid),
          listDiscoverReaders(user.uid, 12),
        ]);
        if (!active) return;
        setFollowingIds(ids);
        setReaders(discover);
        setLoadingReaders(false);

        if (!tabInitializedRef.current) {
          setActiveTab(ids.length === 0 ? 'community' : 'following');
          tabInitializedRef.current = true;
        }

        const [followingRes, communityRes] = await Promise.allSettled([
          loadFollowingFeed(ids),
          loadCommunityFeed(user.uid, ids),
        ]);
        if (!active) return;

        if (followingRes.status === 'rejected') {
          showToast(
            extractFriendlyError(followingRes.reason, 'Could not load following feed.'),
            'error',
          );
        }
        if (communityRes.status === 'rejected') {
          showToast(
            extractFriendlyError(communityRes.reason, 'Could not load community feed.'),
            'error',
          );
        }
      } catch (err) {
        if (active) {
          showToast(extractFriendlyError(err, 'Could not load activity feed.'), 'error');
        }
      } finally {
        if (active) {
          setLoadingFollowing(false);
          setLoadingCommunity(false);
          setLoadingReaders(false);
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [user, loadFollowingFeed, loadCommunityFeed, showToast]);

  const handleLoadMoreFollowing = async () => {
    if (loadingMoreFollowing || !followingHasMore || followingActivities.length === 0) return;
    const oldest = followingActivities[followingActivities.length - 1];
    if (!oldest?.createdAt) {
      setFollowingHasMore(false);
      return;
    }
    setLoadingMoreFollowing(true);
    try {
      const result = await listFeedActivities(followingIds, PAGE_SIZE, oldest.createdAt);
      setFollowingActivities((prev) => {
        const seen = new Set(prev.map((a) => a.id));
        const merged = [...prev];
        for (const item of result.items) {
          if (!seen.has(item.id)) merged.push(item);
        }
        return merged;
      });
      setFollowingHasMore(result.hasMore);
      await hydrateActors(result.items);
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not load older activity.'), 'error');
    } finally {
      setLoadingMoreFollowing(false);
    }
  };

  const handleLoadMoreCommunity = async () => {
    if (!user || loadingMoreCommunity || !communityHasMore || !communityCursor) return;
    setLoadingMoreCommunity(true);
    try {
      const result = await listCommunityActivities(
        user.uid,
        followingIds,
        PAGE_SIZE,
        communityCursor,
      );
      setCommunityActivities((prev) => {
        const seen = new Set(prev.map((a) => a.id));
        const merged = [...prev];
        for (const item of result.items) {
          if (!seen.has(item.id)) merged.push(item);
        }
        return merged;
      });
      setCommunityHasMore(result.hasMore);
      setCommunityCursor(result.nextCursor);
      mergeActors(result.actors);
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not load older community activity.'), 'error');
    } finally {
      setLoadingMoreCommunity(false);
    }
  };

  const handleFollowToggle = async (
    targetId: string,
    nowFollowing: boolean,
    nextCounts: { followersCount: number; followingCount: number },
  ) => {
    if (!user) return;
    const updatedIds = nowFollowing
      ? Array.from(new Set([...followingIds, targetId]))
      : followingIds.filter((id) => id !== targetId);

    setFollowingIds(updatedIds);
    setReaders((prev) =>
      prev.map((r) =>
        r.id === targetId ? { ...r, followersCount: nextCounts.followersCount } : r,
      ),
    );

    try {
      await Promise.all([
        loadFollowingFeed(updatedIds),
        loadCommunityFeed(user.uid, updatedIds),
      ]);
    } catch {
      // Keep optimistic ids; user can refresh if needed
    }
  };

  const scrollToDiscoverReaders = () => {
    discoverRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const followingSet = new Set(followingIds);

  return (
    <MotionPage className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 text-xs font-medium text-[#A78BFA]">
            <Activity className="w-3.5 h-3.5" />
            Community Pulse
          </div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#F5F5F7]">
            Activity Feed
          </h1>
          <p className="text-sm text-[#9CA3AF]">
            Recent ratings, reviews, and reading updates across Shelfspace.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={scrollToDiscoverReaders}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#E9D5FF] bg-[#7C3AED]/15 hover:bg-[#7C3AED]/25 border border-[#8B5CF6]/40 rounded-xl transition-colors cursor-pointer"
          >
            <Users className="w-3.5 h-3.5" />
            Discover Readers
          </button>
          <Link
            to="/browse"
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-[#F5F5F7] bg-[#14141F] hover:bg-[#1B1B29] border border-[#26263A] rounded-xl transition-colors w-fit"
          >
            <Compass className="w-3.5 h-3.5 text-[#8B5CF6]" />
            Browse Catalog
          </Link>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-6 border-b border-[#26263A]">
        {(
          [
            { key: 'following', label: 'Following', icon: Users, count: followingIds.length },
            { key: 'community', label: 'Community', icon: Globe },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`relative inline-flex items-center gap-2 pb-3 text-sm font-medium transition-colors cursor-pointer ${
                active ? 'text-[#F5F5F7]' : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
              }`}
            >
              <Icon className={`w-4 h-4 ${active ? 'text-[#8B5CF6]' : 'text-[#6B7280]'}`} />
              <span>{tab.label}</span>
              {'count' in tab && tab.count > 0 && (
                <span className="text-[11px] font-mono text-[#9CA3AF] tabular-nums">
                  {tab.count}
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

      <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-8 items-start">
        {/* Main Feed Column */}
        <section className="space-y-4 min-w-0">
          {activeTab === 'following' ? (
            loadingFollowing ? (
              <div className="rounded-2xl bg-[#14141F] border border-[#26263A] py-16 flex flex-col items-center justify-center gap-3 text-xs text-[#9CA3AF]">
                <Loader2 className="w-5 h-5 animate-spin text-[#8B5CF6]" />
                Loading your feed...
              </div>
            ) : followingIds.length === 0 ? (
              <div className="rounded-2xl bg-[#14141F] border border-[#26263A] px-6 py-14 text-center space-y-4">
                <div className="mx-auto h-12 w-12 rounded-2xl bg-[#1D1B30] border border-[#7C3AED]/30 flex items-center justify-center">
                  <Users className="w-5 h-5 text-[#A78BFA]" />
                </div>
                <div className="space-y-1.5">
                  <h2 className="text-base font-semibold text-[#F5F5F7]">
                    Your following feed is quiet
                  </h2>
                  <p className="text-sm text-[#9CA3AF] max-w-md mx-auto leading-relaxed">
                    You aren&rsquo;t following anyone yet — check the Community tab or
                    follow readers from Discover Readers.
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => setActiveTab('community')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] rounded-xl transition-colors cursor-pointer"
                  >
                    <Globe className="w-3.5 h-3.5" />
                    Explore Community
                  </button>
                  <button
                    type="button"
                    onClick={scrollToDiscoverReaders}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#D1D5DB] bg-[#0A0A0F] hover:bg-[#1B1B29] border border-[#26263A] rounded-xl transition-colors cursor-pointer"
                  >
                    Discover Readers
                  </button>
                </div>
              </div>
            ) : followingActivities.length === 0 ? (
              <div className="rounded-2xl bg-[#14141F] border border-[#26263A] px-6 py-14 text-center space-y-2">
                <h2 className="text-base font-semibold text-[#F5F5F7]">No activity yet</h2>
                <p className="text-sm text-[#9CA3AF] max-w-md mx-auto">
                  The readers you follow haven&rsquo;t logged any ratings, reviews, or reading
                  updates yet.
                </p>
              </div>
            ) : (
              <>
                <div className="space-y-3">
                  {followingActivities.map((item) => (
                    <ActivityItemCard
                      key={item.id}
                      activity={item}
                      actor={actors[item.userId]}
                      isCurrentUser={item.userId === user?.uid}
                    />
                  ))}
                </div>

                {followingHasMore && (
                  <div className="pt-2 flex justify-center">
                    <button
                      type="button"
                      onClick={() => void handleLoadMoreFollowing()}
                      disabled={loadingMoreFollowing}
                      className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-medium text-[#F5F5F7] bg-[#14141F] hover:bg-[#1B1B29] border border-[#26263A] rounded-xl transition-colors disabled:opacity-60 cursor-pointer"
                    >
                      {loadingMoreFollowing && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#8B5CF6]" />
                      )}
                      {loadingMoreFollowing ? 'Loading...' : 'Load more'}
                    </button>
                  </div>
                )}
              </>
            )
          ) : loadingCommunity ? (
            <div className="rounded-2xl bg-[#14141F] border border-[#26263A] py-16 flex flex-col items-center justify-center gap-3 text-xs text-[#9CA3AF]">
              <Loader2 className="w-5 h-5 animate-spin text-[#8B5CF6]" />
              Loading community activity...
            </div>
          ) : communityActivities.length === 0 ? (
            <div className="rounded-2xl bg-[#14141F] border border-[#26263A] px-6 py-14 text-center space-y-3">
              <div className="mx-auto h-12 w-12 rounded-2xl bg-[#1D1B30] border border-[#7C3AED]/30 flex items-center justify-center">
                <Globe className="w-5 h-5 text-[#A78BFA]" />
              </div>
              <h2 className="text-base font-semibold text-[#F5F5F7]">
                No public activity yet
              </h2>
              <p className="text-sm text-[#9CA3AF] max-w-md mx-auto">
                Rate a title, post a review, or add something to your library to kick off
                the community feed.
              </p>
              <div className="pt-1">
                <Link
                  to="/browse"
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] rounded-xl transition-colors"
                >
                  Browse Titles
                </Link>
              </div>
            </div>
          ) : (
            <>
              <div className="space-y-3">
                {communityActivities.map((item) => (
                  <ActivityItemCard
                    key={item.id}
                    activity={item}
                    actor={actors[item.userId]}
                    isCurrentUser={item.userId === user?.uid}
                  />
                ))}
              </div>

              {communityHasMore && (
                <div className="pt-2 flex justify-center">
                  <button
                    type="button"
                    onClick={() => void handleLoadMoreCommunity()}
                    disabled={loadingMoreCommunity}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-medium text-[#F5F5F7] bg-[#14141F] hover:bg-[#1B1B29] border border-[#26263A] rounded-xl transition-colors disabled:opacity-60 cursor-pointer"
                  >
                    {loadingMoreCommunity && (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#8B5CF6]" />
                    )}
                    {loadingMoreCommunity ? 'Loading...' : 'Load more'}
                  </button>
                </div>
              )}
            </>
          )}
        </section>

        {/* Discover Readers Sidebar */}
        <aside
          ref={discoverRef}
          id="discover-readers"
          className="rounded-2xl bg-[#14141F] border border-[#26263A] p-5 space-y-4 lg:sticky lg:top-24 scroll-mt-24"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#F5F5F7] inline-flex items-center gap-2">
              <Users className="w-4 h-4 text-[#8B5CF6]" />
              Discover Readers
            </h2>
            {followingIds.length > 0 && (
              <span className="text-[11px] font-mono text-[#9CA3AF] tabular-nums">
                {followingIds.length} following
              </span>
            )}
          </div>

          {loadingReaders ? (
            <div className="flex items-center justify-center gap-2 py-8 text-xs text-[#9CA3AF]">
              <Loader2 className="w-4 h-4 animate-spin text-[#8B5CF6]" />
              Finding readers...
            </div>
          ) : readers.length === 0 ? (
            <p className="text-xs text-[#9CA3AF] py-4 leading-relaxed">
              No other public profiles yet. As more readers join Shelfspace, they&rsquo;ll
              appear here.
            </p>
          ) : (
            <ul className="divide-y divide-[#26263A]/80 -mx-2 px-2">
              {readers.map((reader) => (
                <li
                  key={reader.id}
                  className="py-3 first:pt-1 last:pb-1 flex items-center justify-between gap-3"
                >
                  <Link
                    to={`/u/${encodeURIComponent(reader.id)}`}
                    className="flex items-center gap-2.5 min-w-0 flex-1 group"
                  >
                    <UserAvatar
                      name={reader.username}
                      avatarUrl={reader.avatar_url}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#F5F5F7] group-hover:text-[#C4B5FD] truncate transition-colors">
                        {reader.username}
                      </p>
                      <p className="text-[11px] text-[#9CA3AF] truncate">
                        {reader.bio || `${reader.followersCount} followers`}
                      </p>
                    </div>
                  </Link>
                  <FollowButton
                    targetUserId={reader.id}
                    size="sm"
                    initialFollowing={followingSet.has(reader.id)}
                    onChange={(nowFollowing, nextCounts) =>
                      void handleFollowToggle(reader.id, nowFollowing, nextCounts)
                    }
                  />
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>
    </MotionPage>
  );
}
