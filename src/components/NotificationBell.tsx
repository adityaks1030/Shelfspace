import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Award,
  Bell,
  BellRing,
  CheckCheck,
  Heart,
  MessageSquare,
  Trophy,
  UserPlus,
  Users,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  markAllNotificationsRead,
  markNotificationRead,
  subscribeNotifications,
} from '../lib/social3c';
import { formatRelativeTime, type NotificationRecord, type NotificationType } from '../types/readspace';

export function getNotificationIcon(type: NotificationType) {
  switch (type) {
    case 'follow':
      return UserPlus;
    case 'review_like':
      return Heart;
    case 'review_reply':
      return MessageSquare;
    case 'challenge_update':
      return Trophy;
    case 'badge_earned':
      return Award;
    case 'title_update':
      return BellRing;
    case 'friend_activity':
    default:
      return Users;
  }
}

export function NotificationBell() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationRecord[]>([]);

  useEffect(() => {
    if (!user) {
      setItems([]);
      return;
    }
    const unsub = subscribeNotifications(user.uid, (next) => {
      setItems(next);
    });
    return () => unsub();
  }, [user]);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  if (!user) return null;

  const unreadCount = items.filter((n) => !n.read).length;
  const preview = items.slice(0, 6);

  const handleClickItem = async (notif: NotificationRecord) => {
    setOpen(false);
    if (!notif.read) {
      void markNotificationRead(notif.id);
    }
    navigate(notif.link || '/notifications');
  };

  const handleMarkAllRead = async () => {
    if (unreadCount === 0) return;
    await markAllNotificationsRead(user.uid);
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ''}`}
        aria-expanded={open}
        className={`relative inline-flex h-11 w-11 md:h-9 md:w-9 items-center justify-center rounded-xl border transition-colors cursor-pointer ${
          open
            ? 'bg-[#7C3AED]/20 border-[#8B5CF6]/55 text-white'
            : unreadCount > 0
              ? 'bg-[#161426]/90 hover:bg-[#1E1A36] border-[#7C3AED]/45 text-[#E9D5FF] hover:text-white'
              : 'bg-[#14141F]/80 hover:bg-[#1B1B29] border-white/[0.08] text-[#D1D5DB] hover:text-white'
        }`}
      >
        <Bell className="w-4 h-4" />
        {unreadCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 md:-top-1 md:-right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#7C3AED] text-[10px] font-mono font-bold text-white flex items-center justify-center ring-2 ring-[#0A0A0F] tabular-nums bell-unread-pulse">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="fixed left-3 right-3 top-[4.75rem] sm:absolute sm:left-auto sm:right-0 sm:top-auto sm:mt-2.5 sm:w-96 sm:max-w-sm rounded-2xl bg-[#12111E]/95 backdrop-blur-xl border border-[#8B5CF6]/30 shadow-2xl shadow-black/70 overflow-hidden z-50">
          <div className="flex items-center justify-between px-4 py-3 border-b border-[#26263A]">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-[#F5F5F7]">Notifications</span>
              {unreadCount > 0 && (
                <span className="text-[11px] font-mono text-[#C4B5FD] tabular-nums">
                  {unreadCount} new
                </span>
              )}
            </div>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => void handleMarkAllRead()}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#A78BFA] hover:text-[#C4B5FD] transition-colors cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                Mark all read
              </button>
            )}
          </div>

          {preview.length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-[#9CA3AF]">
              You&rsquo;re all caught up. No notifications yet.
            </div>
          ) : (
            <ul className="divide-y divide-[#26263A]/80 max-h-96 overflow-y-auto">
              {preview.map((notif) => {
                const Icon = getNotificationIcon(notif.type);
                return (
                  <li key={notif.id}>
                    <button
                      type="button"
                      onClick={() => void handleClickItem(notif)}
                      className={`w-full text-left px-4 py-3 flex items-start gap-3 transition-colors cursor-pointer ${
                        notif.read
                          ? 'hover:bg-[#1B1B29]/70 opacity-75'
                          : 'bg-[#7C3AED]/[0.08] hover:bg-[#7C3AED]/[0.14]'
                      }`}
                    >
                      <div
                        className={`mt-0.5 h-8 w-8 rounded-lg flex items-center justify-center shrink-0 border ${
                          notif.read
                            ? 'bg-[#0A0A0F] border-[#26263A] text-[#9CA3AF]'
                            : 'bg-[#7C3AED]/20 border-[#8B5CF6]/40 text-[#C4B5FD]'
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                      </div>
                      <div className="flex-1 min-w-0 space-y-0.5">
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-xs font-semibold text-[#F5F5F7] line-clamp-1">
                            {notif.title}
                          </p>
                          {!notif.read && (
                            <span
                              aria-hidden="true"
                              className="mt-1 h-2 w-2 rounded-full bg-[#8B5CF6] shrink-0"
                            />
                          )}
                        </div>
                        <p className="text-[11px] text-[#9CA3AF] line-clamp-2 leading-relaxed">
                          {notif.message}
                        </p>
                        <p className="text-[10px] text-[#6B7280] tabular-nums">
                          {formatRelativeTime(notif.createdAt)}
                        </p>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          <div className="border-t border-[#26263A] px-4 py-2.5 text-center bg-[#0F0F18]">
            <Link
              to="/notifications"
              onClick={() => setOpen(false)}
              className="text-xs font-medium text-[#A78BFA] hover:text-[#C4B5FD] transition-colors"
            >
              View all notifications
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
