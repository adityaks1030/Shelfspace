import { Link } from 'react-router-dom';
import {
  Bookmark,
  BookOpen,
  CheckCircle2,
  MessageSquare,
  Star,
} from 'lucide-react';
import { UserAvatar } from './UserAvatar';
import { CoverImage } from './CoverImage';
import {
  formatRelativeTime,
  type ActivityRecord,
  type ProfileRecord,
} from '../types/readspace';

interface ActivityItemCardProps {
  activity: ActivityRecord;
  actor?: ProfileRecord | null;
  hideActor?: boolean;
  isCurrentUser?: boolean;
}

export function ActivityItemCard({
  activity,
  actor,
  hideActor = false,
  isCurrentUser = false,
}: ActivityItemCardProps) {
  const actorName = actor?.username || 'Reader';
  const displayActorLabel = isCurrentUser ? 'You' : actorName;
  const profileUrl = `/u/${encodeURIComponent(activity.userId)}`;
  const titleUrl = `/titles/${encodeURIComponent(activity.titleId)}`;

  let actionText = 'updated';
  let badgeNode: React.ReactNode = null;
  let Icon = Bookmark;

  switch (activity.type) {
    case 'rated':
      Icon = Star;
      actionText = 'rated';
      if (typeof activity.metadata.score === 'number') {
        badgeNode = (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/35 text-[11px] font-mono font-semibold text-amber-200 tabular-nums">
            <Star className="w-3 h-3 text-amber-400 fill-amber-400" />
            {activity.metadata.score}/10
          </span>
        );
      }
      break;
    case 'reviewed':
      Icon = MessageSquare;
      actionText = 'reviewed';
      if (activity.metadata.contains_spoilers) {
        badgeNode = (
          <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/35 text-[10px] font-semibold uppercase tracking-wide text-amber-300">
            Contains Spoilers
          </span>
        );
      }
      break;
    case 'completed':
      Icon = CheckCircle2;
      actionText = 'completed';
      badgeNode = (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/35 text-[11px] font-medium text-emerald-300">
          <CheckCircle2 className="w-3 h-3" />
          Completed
        </span>
      );
      break;
    case 'progress_updated':
      Icon = BookOpen;
      actionText = 'read up to';
      if (typeof activity.metadata.chapter === 'number') {
        badgeNode = (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#7C3AED]/15 border border-[#8B5CF6]/35 text-[11px] font-mono font-medium text-[#E9D5FF] tabular-nums">
            Ch. {activity.metadata.chapter}
          </span>
        );
      }
      break;
    case 'status_changed':
    default:
      Icon = Bookmark;
      actionText = activity.metadata.toStatus
        ? activity.metadata.fromStatus === null
          ? `added to ${activity.metadata.toStatus}`
          : `moved to ${activity.metadata.toStatus}`
        : 'updated';
      if (activity.metadata.toStatus) {
        badgeNode = (
          <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#1D1B30] border border-[#7C3AED]/30 text-[11px] font-medium text-[#D8D4F2]">
            {activity.metadata.toStatus}
          </span>
        );
      }
      break;
  }

  return (
    <article className="rounded-2xl glass-surface p-4 sm:p-5 flex items-start gap-4 hover:border-[#7C3AED]/35 transition-colors">
      <Link
        to={titleUrl}
        className="w-12 sm:w-14 shrink-0 rounded-lg overflow-hidden border border-[#26263A] block"
      >
        <CoverImage
          src={activity.titleCoverUrl}
          title={activity.titleName}
          size="sm"
        />
      </Link>

      <div className="flex-1 min-w-0 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm min-w-0">
            {!hideActor && (
              <Link
                to={profileUrl}
                className="inline-flex items-center gap-2 group shrink-0"
              >
                <UserAvatar
                  name={actorName}
                  avatarUrl={actor?.avatar_url}
                  size="xs"
                />
                <span
                  className={`font-semibold transition-colors ${
                    isCurrentUser
                      ? 'text-[#C4B5FD] group-hover:text-[#DDD6FE]'
                      : 'text-[#F5F5F7] group-hover:text-[#C4B5FD]'
                  }`}
                >
                  {displayActorLabel}
                </span>
              </Link>
            )}
            {hideActor && (
              <span className="inline-flex items-center text-[#A78BFA]">
                <Icon className="w-3.5 h-3.5" />
              </span>
            )}
            <span className="text-[#9CA3AF]">{actionText}</span>
            <Link
              to={titleUrl}
              className="font-semibold text-[#F5F5F7] hover:text-[#C4B5FD] transition-colors truncate max-w-[260px]"
            >
              {activity.titleName}
            </Link>
          </div>
          <span className="text-[11px] text-[#6B7280] whitespace-nowrap shrink-0 tabular-nums">
            {formatRelativeTime(activity.createdAt)}
          </span>
        </div>

        {badgeNode && <div className="pt-0.5">{badgeNode}</div>}

        {activity.type === 'reviewed' &&
          !activity.metadata.contains_spoilers &&
          activity.metadata.excerpt && (
            <p className="text-xs text-[#D1D5DB]/90 leading-relaxed line-clamp-2 pt-0.5">
              &ldquo;{activity.metadata.excerpt}&rdquo;
            </p>
          )}
      </div>
    </article>
  );
}
