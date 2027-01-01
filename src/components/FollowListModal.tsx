import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, Users } from 'lucide-react';
import { Modal } from './Modal';
import { UserAvatar } from './UserAvatar';
import { FollowButton } from './FollowButton';
import { listFollowers, listFollowing } from '../lib/data';
import { useAuth } from '../context/AuthContext';
import type { ProfileRecord } from '../types/readspace';

interface FollowListModalProps {
  open: boolean;
  onClose: () => void;
  userId: string;
  mode: 'followers' | 'following';
  username: string;
  onFollowChanged?: () => void;
}

export function FollowListModal({
  open,
  onClose,
  userId,
  mode,
  username,
  onFollowChanged,
}: FollowListModalProps) {
  const { user } = useAuth();
  const [rows, setRows] = useState<ProfileRecord[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open || !userId) return;
    let active = true;
    setLoading(true);
    const fetcher = mode === 'followers' ? listFollowers(userId) : listFollowing(userId);
    fetcher
      .then((list) => {
        if (active) setRows(list);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, userId, mode]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={mode === 'followers' ? `${username}'s Followers` : `${username} Follows`}
    >
      {loading ? (
        <div className="flex items-center justify-center gap-2 py-10 text-xs text-[#9CA3AF]">
          <Loader2 className="w-4 h-4 animate-spin text-[#8B5CF6]" />
          Loading {mode}...
        </div>
      ) : rows.length === 0 ? (
        <div className="flex flex-col items-center justify-center text-center py-10 gap-2">
          <Users className="w-7 h-7 text-[#6B7280]" />
          <p className="text-sm text-[#9CA3AF]">
            {mode === 'followers' ? 'No followers yet.' : 'Not following anyone yet.'}
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-[#26263A]/80 max-h-[60vh] overflow-y-auto -mx-2 px-2">
          {rows.map((person) => (
            <li
              key={person.id}
              className="flex items-center justify-between gap-3 py-3"
            >
              <Link
                to={`/u/${encodeURIComponent(person.id)}`}
                onClick={onClose}
                className="flex items-center gap-3 min-w-0 group flex-1"
              >
                <UserAvatar
                  name={person.username}
                  avatarUrl={person.avatar_url}
                  size="sm"
                />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[#F5F5F7] group-hover:text-[#C4B5FD] truncate transition-colors">
                    {person.username}
                  </p>
                  <p className="text-xs text-[#9CA3AF] truncate">
                    {person.bio || 'Shelfspace reader'}
                  </p>
                </div>
              </Link>
              {user?.uid !== person.id && (
                <FollowButton
                  targetUserId={person.id}
                  size="sm"
                  initialFollowing={
                    mode === 'following' && user?.uid === userId ? true : undefined
                  }
                  onChange={() => onFollowChanged?.()}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
