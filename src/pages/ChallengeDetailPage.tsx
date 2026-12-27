import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Globe,
  Loader2,
  Lock,
  LogOut,
  Send,
  Trash2,
  Trophy,
  UserPlus,
  Users,
} from 'lucide-react';
import { MotionPage } from '../components/MotionPage';
import { UserAvatar } from '../components/UserAvatar';
import { Modal } from '../components/Modal';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { getProfilesByIdsBatch, listFollowing } from '../lib/data';
import {
  deleteChallenge,
  getChallengeById,
  inviteUserToChallenge,
  joinChallenge,
  leaveChallenge,
  listChallengeParticipants,
  recomputeUserChallengesProgress,
} from '../lib/social3c';
import { extractFriendlyError } from '../lib/firebase';
import {
  ADMIN_EMAIL,
  formatChallengeTarget,
  type ChallengeParticipantRecord,
  type ChallengeRecord,
  type ProfileRecord,
} from '../types/readspace';

export function ChallengeDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user, profile } = useAuth();
  const { showToast } = useToast();
  const isAdmin = Boolean(user?.emailVerified && user.email === ADMIN_EMAIL);

  const [challenge, setChallenge] = useState<ChallengeRecord | null>(null);
  const [participants, setParticipants] = useState<ChallengeParticipantRecord[]>([]);
  const [profiles, setProfiles] = useState<Record<string, ProfileRecord>>({});
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState(false);

  const [inviteOpen, setInviteOpen] = useState(false);
  const [invitees, setInvitees] = useState<ProfileRecord[]>([]);
  const [loadingInvitees, setLoadingInvitees] = useState(false);
  const [invitedIds, setInvitedIds] = useState<Set<string>>(new Set());

  const loadData = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      const found = await getChallengeById(id);
      if (!found) {
        setChallenge(null);
        return;
      }
      setChallenge(found);

      if (user) {
        const parts = await listChallengeParticipants(found.id);
        setParticipants(parts);
        const ids = Array.from(
          new Set([found.ownerId, ...parts.map((p) => p.userId)].filter(Boolean)),
        );
        const profs = await getProfilesByIdsBatch(ids);
        const map: Record<string, ProfileRecord> = {};
        for (const p of profs) map[p.id] = p;
        setProfiles(map);
      } else {
        const ownerProfs = await getProfilesByIdsBatch([found.ownerId]);
        if (ownerProfs[0]) setProfiles({ [ownerProfs[0].id]: ownerProfs[0] });
      }
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not load challenge.'), 'error');
    } finally {
      setLoading(false);
    }
  }, [id, user, showToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const myParticipation = user
    ? participants.find((p) => p.userId === user.uid) ?? null
    : null;
  const isJoined = Boolean(
    user && challenge && (myParticipation || challenge.participantIds.includes(user.uid)),
  );
  const isOwner = Boolean(user && challenge && challenge.ownerId === user.uid);

  const handleJoin = async () => {
    if (!challenge) return;
    if (!user) {
      navigate('/login', { state: { from: `/challenges/${challenge.id}` } });
      return;
    }
    setBusyAction(true);
    try {
      await joinChallenge(challenge, user.uid, profile?.username || 'Reader');
      showToast('Joined challenge!');
      await loadData();
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not join challenge.'), 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleLeave = async () => {
    if (!user || !challenge) return;
    setBusyAction(true);
    try {
      await leaveChallenge(challenge.id, user.uid);
      showToast('Left challenge.', 'info');
      await loadData();
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not leave challenge.'), 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleRefreshProgress = async () => {
    if (!user || !challenge) return;
    setBusyAction(true);
    try {
      await recomputeUserChallengesProgress(user.uid, profile?.username || 'Reader');
      showToast('Progress synced with your library.');
      await loadData();
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not refresh progress.'), 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleDelete = async () => {
    if (!challenge || (!isOwner && !isAdmin)) return;
    setBusyAction(true);
    try {
      await deleteChallenge(challenge.id);
      showToast('Challenge deleted.', 'info');
      navigate('/challenges');
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not delete challenge.'), 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleOpenInvite = async () => {
    if (!user) return;
    setInviteOpen(true);
    setLoadingInvitees(true);
    try {
      const list = await listFollowing(user.uid);
      setInvitees(
        list.filter((person) => !challenge?.participantIds.includes(person.id)),
      );
    } finally {
      setLoadingInvitees(false);
    }
  };

  const handleSendInvite = async (targetUser: ProfileRecord) => {
    if (!challenge || !user) return;
    try {
      await inviteUserToChallenge(challenge, targetUser.id, profile?.username || 'Reader');
      setInvitedIds((prev) => new Set(prev).add(targetUser.id));
      showToast(`Invited ${targetUser.username}.`);
    } catch {
      showToast('Could not send invite.', 'error');
    }
  };

  if (loading) {
    return (
      <MotionPage className="max-w-4xl mx-auto px-4 py-20 flex flex-col items-center justify-center gap-3 text-sm text-[#9CA3AF]">
        <Loader2 className="w-6 h-6 animate-spin text-[#8B5CF6]" />
        Loading challenge...
      </MotionPage>
    );
  }

  if (!challenge) {
    return (
      <MotionPage className="max-w-xl mx-auto px-4 py-20 text-center space-y-4">
        <h1 className="text-xl font-semibold text-[#F5F5F7]">Challenge not found</h1>
        <p className="text-sm text-[#9CA3AF]">
          This challenge may have been deleted or set to private.
        </p>
        <Link
          to="/challenges"
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] rounded-xl transition-colors"
        >
          Back to Challenges
        </Link>
      </MotionPage>
    );
  }

  const owner = profiles[challenge.ownerId];
  const pct = myParticipation
    ? Math.min(100, Math.round((myParticipation.progress / challenge.targetCount) * 100))
    : 0;
  const VisIcon =
    challenge.visibility === 'public'
      ? Globe
      : challenge.visibility === 'friends'
        ? Users
        : Lock;

  return (
    <MotionPage className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 space-y-8">
      <Link
        to="/challenges"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-[#9CA3AF] hover:text-[#F5F5F7] transition-colors"
      >
        <ArrowLeft className="w-3.5 h-3.5" />
        All Challenges
      </Link>

      {/* Main Challenge Header */}
      <section className="rounded-2xl bg-[#14141F] border border-[#26263A] p-6 sm:p-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="space-y-2.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#1D1B30] border border-[#7C3AED]/30 text-[10px] font-medium uppercase tracking-wide text-[#C4B5FD]">
                <VisIcon className="w-3 h-3" />
                {challenge.visibility}
              </span>
              {myParticipation?.completed && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/35 text-[11px] font-semibold text-emerald-300">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Challenge Completed
                </span>
              )}
            </div>

            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#F5F5F7]">
              {challenge.title}
            </h1>
            {challenge.description && (
              <p className="text-sm text-[#D1D5DB]/90 leading-relaxed max-w-[65ch]">
                {challenge.description}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-1 text-xs text-[#9CA3AF]">
              <span className="inline-flex items-center gap-1.5 text-[#E9D5FF] font-medium">
                <Trophy className="w-3.5 h-3.5 text-[#A78BFA]" />
                {formatChallengeTarget(challenge)}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-[#6B7280]" />
                {challenge.startDate.toLocaleDateString()} –{' '}
                {challenge.endDate.toLocaleDateString()}
              </span>
              {owner && (
                <Link
                  to={`/u/${encodeURIComponent(owner.id)}`}
                  className="inline-flex items-center gap-1.5 hover:text-[#C4B5FD] transition-colors"
                >
                  <span>Hosted by</span>
                  <span className="font-medium text-[#F5F5F7]">{owner.username}</span>
                </Link>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {isJoined ? (
              <>
                <button
                  type="button"
                  onClick={() => void handleOpenInvite()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#E9D5FF] bg-[#7C3AED]/15 hover:bg-[#7C3AED]/25 border border-[#8B5CF6]/40 rounded-xl transition-colors cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  Invite
                </button>
                {!isOwner && (
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => void handleLeave()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#D1D5DB] bg-[#0A0A0F] hover:bg-rose-500/15 hover:text-rose-200 hover:border-rose-400/40 border border-[#26263A] rounded-xl transition-colors cursor-pointer disabled:opacity-60"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Leave
                  </button>
                )}
              </>
            ) : (
              <button
                type="button"
                disabled={busyAction}
                onClick={() => void handleJoin()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] rounded-xl transition-colors cursor-pointer disabled:opacity-60"
              >
                <UserPlus className="w-3.5 h-3.5" />
                {user ? 'Join Challenge' : 'Sign in to Join'}
              </button>
            )}

            {(isOwner || isAdmin) && (
              <button
                type="button"
                disabled={busyAction}
                onClick={() => void handleDelete()}
                aria-label="Delete challenge"
                className="inline-flex items-center justify-center p-2 text-[#9CA3AF] hover:text-rose-300 bg-[#0A0A0F] border border-[#26263A] hover:border-rose-400/40 rounded-xl transition-colors cursor-pointer disabled:opacity-60"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Current User Progress Bar */}
        {isJoined && myParticipation && (
          <div className="pt-5 border-t border-[#26263A]/80 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="font-medium text-[#F5F5F7]">Your Progress</span>
              <div className="flex items-center gap-3">
                <span className="font-mono tabular-nums text-[#E9D5FF]">
                  {myParticipation.progress} / {challenge.targetCount}{' '}
                  <span className="text-[#9CA3AF]">({pct}%)</span>
                </span>
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => void handleRefreshProgress()}
                  className="text-[11px] font-medium text-[#8B5CF6] hover:text-[#A78BFA] transition-colors cursor-pointer disabled:opacity-50"
                >
                  Sync
                </button>
              </div>
            </div>
            <div className="h-2.5 rounded-full bg-[#0A0A0F] border border-[#26263A] overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  myParticipation.completed ? 'bg-emerald-400' : 'bg-[#7C3AED]'
                }`}
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        )}
      </section>

      {/* Participant Leaderboard */}
      <section className="rounded-2xl bg-[#14141F] border border-[#26263A] p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-[#F5F5F7] inline-flex items-center gap-2">
            <Users className="w-4 h-4 text-[#8B5CF6]" />
            Participants
            <span className="text-xs font-mono font-normal text-[#9CA3AF] tabular-nums">
              {challenge.participantIds.length}
            </span>
          </h2>
        </div>

        {!user ? (
          <p className="text-xs text-[#9CA3AF] py-6 text-center">
            <Link to="/login" className="text-[#A78BFA] hover:underline">
              Sign in
            </Link>{' '}
            to view the participant leaderboard and track your progress.
          </p>
        ) : participants.length === 0 ? (
          <p className="text-xs text-[#9CA3AF] py-6 text-center">
            No participants yet. Be the first to join!
          </p>
        ) : (
          <ol className="divide-y divide-[#26263A]/80">
            {participants.map((part, idx) => {
              const person = profiles[part.userId];
              const rowPct = Math.min(
                100,
                Math.round((part.progress / challenge.targetCount) * 100),
              );
              const isSelf = part.userId === user.uid;

              return (
                <li
                  key={part.id}
                  className="py-3.5 flex items-center justify-between gap-4"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <span className="w-6 text-center font-mono text-xs text-[#9CA3AF] tabular-nums shrink-0">
                      #{idx + 1}
                    </span>
                    <Link
                      to={`/u/${encodeURIComponent(part.userId)}`}
                      className="flex items-center gap-2.5 min-w-0 group"
                    >
                      <UserAvatar
                        name={person?.username || 'Reader'}
                        avatarUrl={person?.avatar_url}
                        size="sm"
                      />
                      <span
                        className={`text-sm font-medium truncate transition-colors ${
                          isSelf
                            ? 'text-[#C4B5FD]'
                            : 'text-[#F5F5F7] group-hover:text-[#C4B5FD]'
                        }`}
                      >
                        {isSelf ? 'You' : person?.username || 'Reader'}
                      </span>
                    </Link>
                    {part.completed && (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    )}
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <div className="hidden sm:block w-28 h-1.5 rounded-full bg-[#0A0A0F] overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          part.completed ? 'bg-emerald-400' : 'bg-[#7C3AED]'
                        }`}
                        style={{ width: `${rowPct}%` }}
                      />
                    </div>
                    <span className="font-mono text-xs text-[#F5F5F7] tabular-nums w-16 text-right">
                      {part.progress}/{challenge.targetCount}
                    </span>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>

      <Modal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        title="Invite Readers You Follow"
      >
        {loadingInvitees ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-[#9CA3AF]">
            <Loader2 className="w-4 h-4 animate-spin text-[#8B5CF6]" />
            Loading followed readers...
          </div>
        ) : invitees.length === 0 ? (
          <p className="text-sm text-[#9CA3AF] py-8 text-center">
            No readers available to invite (either you aren&rsquo;t following anyone yet or
            they&rsquo;ve already joined).
          </p>
        ) : (
          <ul className="divide-y divide-[#26263A]/80 max-h-[55vh] overflow-y-auto">
            {invitees.map((person) => {
              const sent = invitedIds.has(person.id);
              return (
                <li
                  key={person.id}
                  className="py-3 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <UserAvatar
                      name={person.username}
                      avatarUrl={person.avatar_url}
                      size="sm"
                    />
                    <span className="text-sm font-medium text-[#F5F5F7] truncate">
                      {person.username}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={sent}
                    onClick={() => void handleSendInvite(person)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                      sent
                        ? 'text-emerald-300 bg-emerald-500/10 border-emerald-400/30'
                        : 'text-white bg-[#7C3AED] hover:bg-[#8B5CF6] border-[#7C3AED] cursor-pointer'
                    }`}
                  >
                    {sent ? 'Invited' : 'Invite'}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </Modal>
    </MotionPage>
  );
}
