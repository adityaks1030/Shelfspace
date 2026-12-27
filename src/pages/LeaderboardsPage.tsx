import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Award, BookOpen, Loader2, MessageSquare, Trophy } from 'lucide-react';
import { MotionPage } from '../components/MotionPage';
import { UserAvatar } from '../components/UserAvatar';
import { useAuth } from '../context/AuthContext';
import { getLeaderboardsData } from '../lib/social3c';
import type { LeaderboardEntry } from '../types/readspace';

type BoardTab = 'readers' | 'reviewers' | 'challengers';

export function LeaderboardsPage() {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState<BoardTab>('readers');
  const [loading, setLoading] = useState(true);
  const [topReaders, setTopReaders] = useState<LeaderboardEntry[]>([]);
  const [topReviewers, setTopReviewers] = useState<LeaderboardEntry[]>([]);
  const [topChallengers, setTopChallengers] = useState<LeaderboardEntry[]>([]);
  const [errors, setErrors] = useState<{
    readers?: boolean;
    reviewers?: boolean;
    challengers?: boolean;
  }>({});

  useEffect(() => {
    let active = true;
    setLoading(true);
    getLeaderboardsData(20)
      .then((res) => {
        if (!active) return;
        setTopReaders(res.topReaders);
        setTopReviewers(res.topReviewers);
        setTopChallengers(res.topChallengers);
        setErrors(res.errors);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user]);

  const rows =
    activeTab === 'readers'
      ? topReaders
      : activeTab === 'reviewers'
        ? topReviewers
        : topChallengers;

  const scoreLabel =
    activeTab === 'readers'
      ? 'completed'
      : activeTab === 'reviewers'
        ? 'reviews'
        : 'challenges';

  const hasError = Boolean(errors[activeTab]);

  return (
    <MotionPage className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 text-xs font-medium text-[#A78BFA]">
            <Award className="w-3.5 h-3.5" />
            Community Standings
          </div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#F5F5F7]">
            Leaderboards
          </h1>
          <p className="text-sm text-[#9CA3AF]">
            Top 20 readers across completed titles, reviews, and reading challenges.
          </p>
        </div>
        <Link
          to="/challenges"
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#F5F5F7] bg-[#14141F] hover:bg-[#1B1B29] border border-[#26263A] rounded-xl transition-colors w-fit"
        >
          <Trophy className="w-3.5 h-3.5 text-[#8B5CF6]" />
          Challenges
        </Link>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-6 border-b border-[#26263A] overflow-x-auto">
        {(
          [
            { key: 'readers', label: 'Top Readers', icon: BookOpen },
            { key: 'reviewers', label: 'Top Reviewers', icon: MessageSquare },
            { key: 'challengers', label: 'Challenge Completers', icon: Trophy },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`relative inline-flex items-center gap-2 pb-3 text-sm font-medium whitespace-nowrap transition-colors cursor-pointer ${
                active ? 'text-[#F5F5F7]' : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
              }`}
            >
              <Icon className={`w-4 h-4 ${active ? 'text-[#8B5CF6]' : 'text-[#6B7280]'}`} />
              <span>{tab.label}</span>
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

      <section className="rounded-2xl bg-[#14141F] border border-[#26263A] overflow-hidden">
        {loading ? (
          <div className="py-16 flex flex-col items-center justify-center gap-3 text-xs text-[#9CA3AF]">
            <Loader2 className="w-5 h-5 animate-spin text-[#8B5CF6]" />
            Calculating standings...
          </div>
        ) : hasError && !user ? (
          <div className="py-14 px-6 text-center space-y-3">
            <p className="text-sm text-[#9CA3AF]">
              Sign in to view this leaderboard.
            </p>
            <Link
              to="/login"
              className="inline-flex items-center px-4 py-2 text-xs font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] rounded-xl transition-colors"
            >
              Sign In
            </Link>
          </div>
        ) : rows.length === 0 ? (
          <div className="py-14 px-6 text-center text-sm text-[#9CA3AF]">
            No entries on this leaderboard yet. Start reading to claim the top spot!
          </div>
        ) : (
          <ol className="divide-y divide-[#26263A]/80">
            {rows.map((entry, idx) => {
              const rank = idx + 1;
              const name = entry.profile?.username || 'Reader';
              const isSelf = user?.uid === entry.userId;
              const rankClass =
                rank === 1
                  ? 'text-amber-300'
                  : rank === 2
                    ? 'text-slate-200'
                    : rank === 3
                      ? 'text-orange-300'
                      : 'text-[#6B7280]';

              return (
                <li
                  key={entry.userId}
                  className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-[#191928] transition-colors"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <span
                      className={`w-7 text-center font-mono text-sm font-semibold tabular-nums shrink-0 ${rankClass}`}
                    >
                      #{rank}
                    </span>
                    <Link
                      to={`/u/${encodeURIComponent(entry.userId)}`}
                      className="flex items-center gap-3 min-w-0 group"
                    >
                      <UserAvatar
                        name={name}
                        avatarUrl={entry.profile?.avatar_url}
                        size="sm"
                      />
                      <span
                        className={`text-sm font-medium truncate transition-colors ${
                          isSelf
                            ? 'text-[#C4B5FD]'
                            : 'text-[#F5F5F7] group-hover:text-[#C4B5FD]'
                        }`}
                      >
                        {isSelf ? `${name} (You)` : name}
                      </span>
                    </Link>
                  </div>

                  <div className="text-right shrink-0">
                    <span className="font-mono text-sm font-semibold text-[#F5F5F7] tabular-nums">
                      {entry.score.toLocaleString()}
                    </span>
                    <span className="ml-1.5 text-[11px] text-[#9CA3AF]">{scoreLabel}</span>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </MotionPage>
  );
}
