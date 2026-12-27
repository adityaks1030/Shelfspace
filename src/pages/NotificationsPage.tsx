import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, CheckCheck, Loader2 } from 'lucide-react';
import { MotionPage } from '../components/MotionPage';
import { getNotificationIcon } from '../components/NotificationBell';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  markAllNotificationsRead,
  markNotificationRead,
  subscribeNotifications,
} from '../lib/social3c';
import { extractFriendlyError } from '../lib/firebase';
import { formatRelativeTime, type NotificationRecord } from '../types/readspace';

export function NotificationsPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { showToast } = useToast();

  const [items, setItems] = useState<NotificationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [markingAll, setMarkingAll] = useState(false);

  useEffect(() => {
    if (!user) return;
    setLoading(true);
    const unsub = subscribeNotifications(user.uid, (next) => {
      setItems(next);
      setLoading(false);
    });
    return () => unsub();
  }, [user]);

  const unreadCount = items.filter((n) => !n.read).length;

  const handleOpen = async (notif: NotificationRecord) => {
    if (!notif.read) {
      void markNotificationRead(notif.id);
    }
    navigate(notif.link || '/activity');
  };

  const handleMarkAll = async () => {
    if (!user || unreadCount === 0 || markingAll) return;
    setMarkingAll(true);
    try {
      await markAllNotificationsRead(user.uid);
      showToast('All notifications marked as read.', 'info');
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not mark notifications read.'), 'error');
    } finally {
      setMarkingAll(false);
    }
  };

  return (
    <MotionPage className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 text-xs font-medium text-[#A78BFA]">
            <Bell className="w-3.5 h-3.5" />
            Inbox
          </div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#F5F5F7]">
            Notifications
          </h1>
          <p className="text-sm text-[#9CA3AF]">
            {unreadCount > 0 ? `${unreadCount} unread` : 'All caught up'}
          </p>
        </div>

        {unreadCount > 0 && (
          <button
            type="button"
            disabled={markingAll}
            onClick={() => void handleMarkAll()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#E9D5FF] bg-[#7C3AED]/15 hover:bg-[#7C3AED]/25 border border-[#8B5CF6]/40 rounded-xl transition-colors cursor-pointer disabled:opacity-60 w-fit"
          >
            <CheckCheck className="w-3.5 h-3.5" />
            Mark all as read
          </button>
        )}
      </div>

      <section className="rounded-2xl bg-[#14141F] border border-[#26263A] overflow-hidden">
        {loading ? (
          <div className="py-16 flex flex-col items-center justify-center gap-3 text-xs text-[#9CA3AF]">
            <Loader2 className="w-5 h-5 animate-spin text-[#8B5CF6]" />
            Loading notifications...
          </div>
        ) : items.length === 0 ? (
          <div className="py-16 px-6 text-center space-y-2.5">
            <div className="mx-auto h-11 w-11 rounded-2xl bg-[#1D1B30] border border-[#7C3AED]/30 flex items-center justify-center">
              <Bell className="w-5 h-5 text-[#A78BFA]" />
            </div>
            <h2 className="text-sm font-semibold text-[#F5F5F7]">No notifications yet</h2>
            <p className="text-xs text-[#9CA3AF] max-w-sm mx-auto">
              Follows, review likes and replies, challenge updates, and newly earned badges
              will appear here.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-[#26263A]/80">
            {items.map((notif) => {
              const Icon = getNotificationIcon(notif.type);
              return (
                <li key={notif.id}>
                  <button
                    type="button"
                    onClick={() => void handleOpen(notif)}
                    className={`w-full text-left px-5 py-4 flex items-start gap-4 transition-colors cursor-pointer ${
                      notif.read
                        ? 'hover:bg-[#191928] opacity-75'
                        : 'bg-[#7C3AED]/[0.08] hover:bg-[#7C3AED]/[0.14]'
                    }`}
                  >
                    <div
                      className={`h-10 w-10 rounded-xl flex items-center justify-center shrink-0 border ${
                        notif.read
                          ? 'bg-[#0A0A0F] border-[#26263A] text-[#9CA3AF]'
                          : 'bg-[#7C3AED]/20 border-[#8B5CF6]/40 text-[#C4B5FD]'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-start justify-between gap-3">
                        <p className="text-sm font-semibold text-[#F5F5F7]">
                          {notif.title}
                        </p>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[11px] text-[#6B7280] tabular-nums whitespace-nowrap">
                            {formatRelativeTime(notif.createdAt)}
                          </span>
                          {!notif.read && (
                            <span
                              aria-hidden="true"
                              className="h-2 w-2 rounded-full bg-[#8B5CF6]"
                            />
                          )}
                        </div>
                      </div>
                      <p className="text-xs text-[#9CA3AF] leading-relaxed">
                        {notif.message}
                      </p>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </MotionPage>
  );
}
