import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Award,
  Calendar,
  CheckCircle2,
  Globe,
  Loader2,
  Lock,
  Plus,
  Trophy,
  Users,
} from 'lucide-react';
import { MotionPage } from '../components/MotionPage';
import { CreateChallengeModal } from '../components/CreateChallengeModal';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { listFollowingIds } from '../lib/data';
import {
  listChallengesForUser,
  listUserParticipations,
  seedStandardBadgesIfMissing,
} from '../lib/social3c';
import { extractFriendlyError } from '../lib/firebase';
import {
  ADMIN_EMAIL,
  formatChallengeTarget,
  type ChallengeParticipantRecord,
  type ChallengeRecord,
} from '../types/readspace';

type FilterTab = 'all' | 'mine' | 'public';

export function ChallengesPage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const isAdmin = Boolean(user?.emailVerified && user.email === ADMIN_EMAIL);

  const [challenges, setChallenges] = useState<ChallengeRecord[]>([]);
  const [myParticipations, setMyParticipations] = useState<
    Record<string, ChallengeParticipantRecord>
  >({});
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<FilterTab>('all');
  const [createOpen, setCreateOpen] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      if (isAdmin) {
        void seedStandardBadgesIfMissing();
      }
      const followingIds = user ? await listFollowingIds(user.uid).catch(() => []) : [];
      const [rows, parts] = await Promise.all([
        listChallengesForUser(user?.uid ?? null, followingIds),
        user ? listUserParticipations(user.uid) : Promise.resolve({ active: [], completed: [] }),
      ]);
      setChallenges(rows);
      const map: Record<string, ChallengeParticipantRecord> = {};
      for (const item of [...parts.active, ...parts.completed]) {
        map[item.challenge.id] = item.participant;
      }
      setMyParticipations(map);
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not load challenges.'), 'error');
    } finally {
      setLoading(false);
    }
  }, [user, isAdmin, showToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const visibleChallenges = useMemo(() => {
    if (filter === 'mine') {
      return challenges.filter(
        (c) =>
          Boolean(user) &&
          (c.ownerId === user!.uid || c.participantIds.includes(user!.uid)),
      );
    }
    if (filter === 'public') {
      return challenges.filter((c) => c.visibility === 'public');
    }
    return challenges;
  }, [challenges, filter, user]);

  return (
    <MotionPage className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 text-xs font-medium text-[#A78BFA]">
            <Trophy className="w-3.5 h-3.5" />
            Reading Goals
          </div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#F5F5F7]">
            Reading Challenges
          </h1>
          <p className="text-sm text-[#9CA3AF]">
            Set personal or community reading goals. Progress updates automatically from your
            library.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            to="/leaderboards"
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#F5F5F7] bg-[#14141F] hover:bg-[#1B1B29] border border-[#26263A] rounded-xl transition-colors"
          >
            <Award className="w-3.5 h-3.5 text-[#A78BFA]" />
            Leaderboards
          </Link>
          <button
            type="button"
            onClick={() => {
              if (!user) {
                navigate('/login', { state: { from: '/challenges' } });
                return;
              }
              setCreateOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] rounded-xl transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Create Challenge
          </button>
        </div>
      </div>

      {/* Filter Tabs */}
      <div className="flex items-center gap-6 border-b border-[#26263A] overflow-x-auto no-scrollbar">
        {(
          [
            { key: 'all', label: 'All Challenges' },
            { key: 'mine', label: 'Joined & Owned' },
            { key: 'public', label: 'Public' },
          ] as const
        ).map((tab) => {
          const active = filter === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setFilter(tab.key)}
              className={`relative pb-3 text-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                active ? 'text-[#F5F5F7]' : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
              }`}
            >
              {tab.label}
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

      {loading ? (
        <div className="py-20 flex flex-col items-center justify-center gap-3 text-xs text-[#9CA3AF]">
          <Loader2 className="w-5 h-5 animate-spin text-[#8B5CF6]" />
          Loading challenges...
        </div>
      ) : visibleChallenges.length === 0 ? (
        <div className="rounded-2xl bg-[#14141F] border border-[#26263A] px-6 py-16 text-center space-y-4">
          <div className="mx-auto h-12 w-12 rounded-2xl bg-[#1D1B30] border border-[#7C3AED]/30 flex items-center justify-center">
            <Trophy className="w-5 h-5 text-[#A78BFA]" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-base font-semibold text-[#F5F5F7]">No challenges yet</h2>
            <p className="text-sm text-[#9CA3AF] max-w-md mx-auto">
              Start the first reading challenge for yourself or invite readers to join you.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              if (!user) {
                navigate('/login', { state: { from: '/challenges' } });
                return;
              }
              setCreateOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] rounded-xl transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Create Challenge
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {visibleChallenges.map((challenge) => {
            const participation = myParticipations[challenge.id];
            const pct = participation
              ? Math.min(100, Math.round((participation.progress / challenge.targetCount) * 100))
              : 0;
            const VisIcon =
              challenge.visibility === 'public'
                ? Globe
                : challenge.visibility === 'friends'
                  ? Users
                  : Lock;
            const ended = challenge.endDate.getTime() < Date.now();

            return (
              <Link
                key={challenge.id}
                to={`/challenges/${encodeURIComponent(challenge.id)}`}
                className="group rounded-2xl bg-[#14141F] border border-[#26263A] hover:border-[#7C3AED]/55 p-5 flex flex-col justify-between gap-4 transition-colors"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#1D1B30] border border-[#7C3AED]/30 text-[10px] font-medium uppercase tracking-wide text-[#C4B5FD]">
                      <VisIcon className="w-3 h-3" />
                      {challenge.visibility}
                    </span>
                    {participation?.completed ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/35 text-[10px] font-semibold uppercase tracking-wide text-emerald-300">
                        <CheckCircle2 className="w-3 h-3" />
                        Completed
                      </span>
                    ) : ended ? (
                      <span className="text-[10px] font-medium uppercase tracking-wide text-[#6B7280]">
                        Ended
                      </span>
                    ) : null}
                  </div>

                  <div>
                    <h2 className="text-base font-semibold text-[#F5F5F7] group-hover:text-[#C4B5FD] transition-colors line-clamp-1">
                      {challenge.title}
                    </h2>
                    {challenge.description && (
                      <p className="text-xs text-[#9CA3AF] mt-1 line-clamp-2 leading-relaxed">
                        {challenge.description}
                      </p>
                    )}
                  </div>

                  <p className="text-xs font-medium text-[#E9D5FF]">
                    {formatChallengeTarget(challenge)}
                  </p>
                </div>

                <div className="space-y-3 pt-2 border-t border-[#26263A]/80">
                  {participation && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[#9CA3AF]">Your progress</span>
                        <span className="font-mono text-[#F5F5F7] tabular-nums">
                          {participation.progress}/{challenge.targetCount} ({pct}%)
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-[#0A0A0F] overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            participation.completed ? 'bg-emerald-400' : 'bg-[#7C3AED]'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 text-[11px] text-[#9CA3AF]">
                    <span className="inline-flex items-center gap-1 truncate">
                      <Calendar className="w-3 h-3 shrink-0 text-[#6B7280]" />
                      {challenge.startDate.toLocaleDateString(undefined, {
                        month: 'short',
                        day: 'numeric',
                      })}{' '}
                      –{' '}
                      {challenge.endDate.toLocaleDateString(undefined, {
                        month: 'short',
                        day: 'numeric',
                      })}
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono tabular-nums shrink-0">
                      <Users className="w-3 h-3 text-[#6B7280]" />
                      {challenge.participantIds.length}
                    </span>
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      )}

      {user && (
        <CreateChallengeModal
          open={createOpen}
          onClose={() => setCreateOpen(false)}
          ownerId={user.uid}
          onCreated={(created) => {
            navigate(`/challenges/${encodeURIComponent(created.id)}`);
          }}
        />
      )}
    </MotionPage>
  );
}
