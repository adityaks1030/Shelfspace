import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Loader2, UserPlus } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { followUser, isFollowingUser, unfollowUser } from '../lib/data';
import { createNotification, checkAndAwardBadges } from '../lib/social3c';
import { extractFriendlyError } from '../lib/firebase';

interface FollowButtonProps {
  targetUserId: string;
  initialFollowing?: boolean;
  size?: 'sm' | 'md';
  onChange?: (
    following: boolean,
    counts: { followersCount: number; followingCount: number },
  ) => void;
}

export function FollowButton({
  targetUserId,
  initialFollowing,
  size = 'md',
  onChange,
}: FollowButtonProps) {
  const { user, profile } = useAuth();
  const { showToast } = useToast();

  const [following, setFollowing] = useState<boolean>(initialFollowing ?? false);
  const [checking, setChecking] = useState<boolean>(
    Boolean(user && user.uid !== targetUserId && initialFollowing === undefined),
  );
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (initialFollowing !== undefined) {
      setFollowing(initialFollowing);
      setChecking(false);
      return;
    }
    if (!user || user.uid === targetUserId) {
      setFollowing(false);
      setChecking(false);
      return;
    }
    let active = true;
    setChecking(true);
    isFollowingUser(user.uid, targetUserId)
      .then((res) => {
        if (active) setFollowing(res);
      })
      .finally(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, [user, targetUserId, initialFollowing]);

  const sizeClass =
    size === 'sm' ? 'px-3 py-1.5 text-xs rounded-lg' : 'px-4 py-2 text-xs rounded-xl';

  if (!user) {
    return (
      <Link
        to="/login"
        className={`inline-flex items-center justify-center gap-1.5 font-medium text-[#E9D5FF] bg-[#7C3AED]/20 hover:bg-[#7C3AED]/30 border border-[#8B5CF6]/45 transition-colors whitespace-nowrap shrink-0 ${sizeClass}`}
      >
        <UserPlus className="w-3.5 h-3.5" />
        Sign in to follow
      </Link>
    );
  }

  if (user.uid === targetUserId) {
    return null;
  }

  const handleToggle = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (following) {
        const counts = await unfollowUser(user.uid, targetUserId);
        setFollowing(false);
        onChange?.(false, counts);
        showToast('Unfollowed.', 'info');
      } else {
        const counts = await followUser(user.uid, targetUserId);
        setFollowing(true);
        onChange?.(true, counts);
        void createNotification({
          userId: targetUserId,
          type: 'follow',
          title: 'New follower',
          message: `${profile?.username || 'A reader'} started following you.`,
          link: `/u/${encodeURIComponent(user.uid)}`,
        });
        void checkAndAwardBadges(user.uid, { eventKind: 'follow' });
        showToast('Now following!');
      }
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not update follow status.'), 'error');
    } finally {
      setBusy(false);
    }
  };

  if (checking) {
    return (
      <button
        type="button"
        disabled
        className={`inline-flex items-center justify-center gap-1.5 font-medium text-[#9CA3AF] bg-[#14141F] border border-[#26263A] opacity-70 whitespace-nowrap shrink-0 ${sizeClass}`}
      >
        <Loader2 className="w-3.5 h-3.5 animate-spin" />
        Loading
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={() => void handleToggle()}
      disabled={busy}
      className={`inline-flex items-center justify-center gap-1.5 font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 ${sizeClass} ${
        following
          ? 'text-[#D1D5DB] bg-[#181826] hover:bg-rose-500/15 hover:text-rose-200 hover:border-rose-400/40 border border-[#26263A]'
          : 'text-white bg-[#7C3AED] hover:bg-[#8B5CF6] border border-[#7C3AED] shadow-md shadow-[#7C3AED]/20'
      }`}
    >
      {busy ? (
        <Loader2 className="w-3.5 h-3.5 animate-spin" />
      ) : following ? (
        <Check className="w-3.5 h-3.5" />
      ) : (
        <UserPlus className="w-3.5 h-3.5" />
      )}
      {following ? 'Following' : 'Follow'}
    </button>
  );
}
