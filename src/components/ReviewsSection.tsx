import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  ExternalLink,
  Eye,
  EyeOff,
  Globe2,
  Heart,
  MessageSquare,
  Plus,
  Send,
  Trash2,
} from 'lucide-react';
import { Modal } from './Modal';
import { SectionHeader } from './SectionHeader';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  approveExternalDiscussion,
  createExternalDiscussion,
  createReview,
  createReviewReply,
  deleteExternalDiscussion,
  deleteReview,
  deleteReviewReply,
  listExternalDiscussions,
  listRepliesForReview,
  listReviewsForTitle,
  listUserReviewLikes,
  logActivity,
  toggleReviewLike,
} from '../lib/data';
import { checkAndAwardBadges, createNotification } from '../lib/social3c';
import { extractFriendlyError } from '../lib/firebase';
import {
  ADMIN_EMAIL,
  getInitials,
  LIMITS,
  sanitizeHttpUrl,
  type ExternalDiscussionRecord,
  type ReviewRecord,
  type ReviewReplyRecord,
  type TitleRecord,
} from '../types/readspace';

interface ReviewsSectionProps {
  title: TitleRecord;
}

function formatDateShort(date: Date | null): string {
  if (!date) return 'Just now';
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function ReviewsSection({ title }: ReviewsSectionProps) {
  const { user, profile } = useAuth();
  const { showToast } = useToast();
  const isAdmin = Boolean(user?.emailVerified && user.email === ADMIN_EMAIL);

  const [tab, setTab] = useState<'readspace' | 'external'>('readspace');

  // ReadSpace reviews state
  const [reviews, setReviews] = useState<ReviewRecord[]>([]);
  const [loadingReviews, setLoadingReviews] = useState(true);
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set());
  const [revealedSpoilers, setRevealedSpoilers] = useState<Set<string>>(new Set());
  const [expandedReplies, setExpandedReplies] = useState<Set<string>>(new Set());
  const [repliesByReview, setRepliesByReview] = useState<Record<string, ReviewReplyRecord[]>>({});
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [busyLikeId, setBusyLikeId] = useState<string | null>(null);
  const [busyReplyId, setBusyReplyId] = useState<string | null>(null);

  // Write review modal
  const [writeOpen, setWriteOpen] = useState(false);
  const [reviewText, setReviewText] = useState('');
  const [containsSpoilers, setContainsSpoilers] = useState(false);
  const [submittingReview, setSubmittingReview] = useState(false);

  // External discussion state (separate realm)
  const [externalNotes, setExternalNotes] = useState<ExternalDiscussionRecord[]>([]);
  const [loadingExternal, setLoadingExternal] = useState(true);
  const [externalModalOpen, setExternalModalOpen] = useState(false);
  const [extLabel, setExtLabel] = useState('');
  const [extUrl, setExtUrl] = useState('');
  const [extText, setExtText] = useState('');
  const [submittingExt, setSubmittingExt] = useState(false);

  const displayName =
    profile?.username?.trim() ||
    user?.displayName?.trim() ||
    user?.email?.split('@')[0] ||
    'Reader';

  const [reviewsError, setReviewsError] = useState<string | null>(null);
  const [externalError, setExternalError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoadingReviews(true);
    setLoadingExternal(true);
    setReviewsError(null);
    setExternalError(null);

    const [revRes, extRes, likesRes] = await Promise.allSettled([
      listReviewsForTitle(title.id),
      listExternalDiscussions(title.id, isAdmin, user?.uid ?? null),
      user ? listUserReviewLikes(user.uid) : Promise.resolve(new Set<string>()),
    ]);

    if (revRes.status === 'fulfilled') {
      setReviews(revRes.value);
    } else {
      const msg = extractFriendlyError(revRes.reason, 'Could not load reviews.');
      setReviewsError(msg);
      showToast(msg, 'error');
    }

    if (extRes.status === 'fulfilled') {
      setExternalNotes(extRes.value);
    } else {
      const msg = extractFriendlyError(
        extRes.reason,
        'Could not load external discussion.',
      );
      setExternalError(msg);
      showToast(msg, 'error');
    }

    if (likesRes.status === 'fulfilled') {
      setLikedIds(likesRes.value);
    }

    setLoadingReviews(false);
    setLoadingExternal(false);
  }, [title.id, user, isAdmin, showToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSubmitReview = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) {
      showToast('Sign in to write a review.', 'info');
      return;
    }
    if (!reviewText.trim()) {
      showToast('Please enter your review text.', 'error');
      return;
    }

    setSubmittingReview(true);
    try {
      const cleanText = reviewText.trim();
      await createReview({
        userId: user.uid,
        titleId: title.id,
        authorName: displayName,
        text: cleanText,
        contains_spoilers: containsSpoilers,
      });
      void logActivity({
        userId: user.uid,
        type: 'reviewed',
        titleId: title.id,
        titleName: title.title,
        titleCoverUrl: title.cover_url,
        metadata: {
          contains_spoilers: containsSpoilers,
          excerpt: containsSpoilers ? '' : cleanText.slice(0, 140),
        },
      });
      void checkAndAwardBadges(user.uid);
      setReviewText('');
      setContainsSpoilers(false);
      setWriteOpen(false);
      const fresh = await listReviewsForTitle(title.id);
      setReviews(fresh);
      setReviewsError(null);
      showToast('Review posted.');
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not post review.'), 'error');
    } finally {
      setSubmittingReview(false);
    }
  };

  const handleDeleteReview = async (review: ReviewRecord) => {
    try {
      await deleteReview(review.id);
      const fresh = await listReviewsForTitle(title.id);
      setReviews(fresh);
      showToast('Review deleted.', 'info');
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not delete review.'), 'error');
    }
  };

  const handleToggleLike = async (review: ReviewRecord) => {
    if (!user) {
      showToast('Sign in to like reviews.', 'info');
      return;
    }
    const alreadyLiked = likedIds.has(review.id);
    setBusyLikeId(review.id);
    try {
      const res = await toggleReviewLike(user.uid, review.id, alreadyLiked);
      setLikedIds((prev) => {
        const next = new Set(prev);
        if (res.liked) next.add(review.id);
        else next.delete(review.id);
        return next;
      });
      setReviews((prev) =>
        prev.map((r) =>
          r.id === review.id ? { ...r, likesCount: res.likesCount } : r,
        ),
      );
      if (res.liked && review.userId !== user.uid) {
        void createNotification({
          userId: review.userId,
          type: 'review_like',
          title: 'Review liked',
          message: `${displayName} liked your review on "${title.title}".`,
          link: `/titles/${encodeURIComponent(title.id)}`,
        });
      }
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not update like.'), 'error');
    } finally {
      setBusyLikeId(null);
    }
  };

  const handleToggleReplies = async (reviewId: string) => {
    const isOpen = expandedReplies.has(reviewId);
    setExpandedReplies((prev) => {
      const next = new Set(prev);
      if (isOpen) next.delete(reviewId);
      else next.add(reviewId);
      return next;
    });
    if (!isOpen && !repliesByReview[reviewId]) {
      try {
        const rows = await listRepliesForReview(reviewId);
        setRepliesByReview((prev) => ({ ...prev, [reviewId]: rows }));
      } catch (err) {
        showToast(extractFriendlyError(err, 'Could not load replies.'), 'error');
      }
    }
  };

  const handleSubmitReply = async (e: FormEvent, review: ReviewRecord) => {
    e.preventDefault();
    if (!user) {
      showToast('Sign in to reply.', 'info');
      return;
    }
    const draft = (replyDrafts[review.id] ?? '').trim();
    if (!draft) return;

    setBusyReplyId(review.id);
    try {
      const res = await createReviewReply({
        reviewId: review.id,
        userId: user.uid,
        authorName: displayName,
        text: draft,
      });
      const freshReplies = await listRepliesForReview(review.id);
      setRepliesByReview((prev) => ({
        ...prev,
        [review.id]: freshReplies,
      }));
      setReplyDrafts((prev) => ({ ...prev, [review.id]: '' }));
      setReviews((prev) =>
        prev.map((r) =>
          r.id === review.id ? { ...r, replyCount: res.replyCount } : r,
        ),
      );
      if (review.userId !== user.uid) {
        void createNotification({
          userId: review.userId,
          type: 'review_reply',
          title: 'New reply on your review',
          message: `${displayName} replied to your review on "${title.title}".`,
          link: `/titles/${encodeURIComponent(title.id)}`,
        });
      }
      showToast('Reply added.');
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not post reply.'), 'error');
    } finally {
      setBusyReplyId(null);
    }
  };

  const handleDeleteReply = async (reviewId: string, replyId: string) => {
    try {
      const nextCount = await deleteReviewReply(replyId, reviewId);
      const freshReplies = await listRepliesForReview(reviewId);
      setRepliesByReview((prev) => ({
        ...prev,
        [reviewId]: freshReplies,
      }));
      setReviews((prev) =>
        prev.map((r) => (r.id === reviewId ? { ...r, replyCount: nextCount } : r)),
      );
      showToast('Reply deleted.', 'info');
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not delete reply.'), 'error');
    }
  };

  const handleSubmitExternalNote = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) {
      showToast('Sign in to add an external note.', 'info');
      return;
    }
    if (extUrl.trim() && !sanitizeHttpUrl(extUrl)) {
      showToast('URL must start with http:// or https://.', 'error');
      return;
    }

    setSubmittingExt(true);
    try {
      await createExternalDiscussion({
        titleId: title.id,
        label: extLabel.trim(),
        url: extUrl.trim() || null,
        text: extText.trim(),
        submittedBy: user.uid,
        autoApprove: isAdmin,
      });
      const freshExt = await listExternalDiscussions(title.id, isAdmin, user.uid);
      setExternalNotes(freshExt);
      setExternalError(null);
      if (isAdmin) {
        showToast('External note published.');
      } else {
        showToast('External note submitted for moderator approval.');
      }
      setExtLabel('');
      setExtUrl('');
      setExtText('');
      setExternalModalOpen(false);
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not save note.'), 'error');
    } finally {
      setSubmittingExt(false);
    }
  };

  const handleApproveExt = async (noteId: string) => {
    try {
      await approveExternalDiscussion(noteId);
      const freshExt = await listExternalDiscussions(
        title.id,
        isAdmin,
        user?.uid ?? null,
      );
      setExternalNotes(freshExt);
      showToast('External note approved.');
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not approve note.'), 'error');
    }
  };

  const handleDeleteExt = async (noteId: string) => {
    try {
      await deleteExternalDiscussion(noteId);
      const freshExt = await listExternalDiscussions(
        title.id,
        isAdmin,
        user?.uid ?? null,
      );
      setExternalNotes(freshExt);
      showToast('External note removed.', 'info');
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not remove note.'), 'error');
    }
  };

  return (
    <section className="space-y-5">
      <SectionHeader
        title="Reviews & Discussion"
        subtitle="Book-level thoughts only — Shelfspace reviews and external discussion are kept separate"
        action={
          tab === 'readspace' ? (
            <button
              type="button"
              onClick={() => {
                if (!user) {
                  showToast('Sign in to write a review.', 'info');
                  return;
                }
                setWriteOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] rounded-xl transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Write a review
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                if (!user) {
                  showToast('Sign in to suggest an external note.', 'info');
                  return;
                }
                setExternalModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#F5F5F7] glass-surface hover:border-[#8B5CF6]/55 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5 text-[#A78BFA]" />
              {isAdmin ? 'Add external note' : 'Suggest external note'}
            </button>
          )
        }
      />

      {/* Separate Realm Tabs */}
      <div className="inline-flex items-center gap-1 p-1 rounded-xl glass-surface">
        <button
          type="button"
          onClick={() => setTab('readspace')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
            tab === 'readspace'
              ? 'bg-[#7C3AED] text-white'
              : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
          }`}
        >
          <MessageSquare className="w-3.5 h-3.5" />
          Shelfspace Reviews ({reviews.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('external')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
            tab === 'external'
              ? 'bg-[#7C3AED] text-white'
              : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
          }`}
        >
          <Globe2 className="w-3.5 h-3.5" />
          Overall / External Discussion ({externalNotes.length})
        </button>
      </div>

      {tab === 'readspace' ? (
        loadingReviews ? (
          <div className="space-y-3">
            <div className="h-24 rounded-2xl glass-surface animate-pulse" />
            <div className="h-24 rounded-2xl glass-surface animate-pulse" />
          </div>
        ) : reviews.length === 0 ? (
          <div className="rounded-2xl glass-surface px-5 py-8 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="space-y-1">
              <p className="text-sm text-[#9CA3AF]">No reviews yet — write the first one</p>
              {reviewsError && (
                <p className="text-xs text-rose-300" role="alert">
                  {reviewsError}
                </p>
              )}
            </div>
            {user ? (
              <button
                type="button"
                onClick={() => setWriteOpen(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] rounded-xl cursor-pointer w-fit"
              >
                <Plus className="w-3.5 h-3.5" />
                Write a review
              </button>
            ) : (
              <Link
                to="/login"
                className="text-xs font-medium text-[#A78BFA] hover:text-[#C4B5FD] underline underline-offset-4"
              >
                Sign in to write a review
              </Link>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            {reviews.map((review) => {
              const isOwner = Boolean(user && user.uid === review.userId);
              const liked = likedIds.has(review.id);
              const isSpoilerHidden =
                review.contains_spoilers && !revealedSpoilers.has(review.id);
              const repliesOpen = expandedReplies.has(review.id);
              const replies = repliesByReview[review.id] ?? [];

              return (
                <article
                  key={review.id}
                  className="rounded-2xl glass-surface p-5 space-y-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <Link
                        to={`/u/${encodeURIComponent(review.userId)}`}
                        className="inline-flex items-center gap-2 group"
                      >
                        <span className="h-6 w-6 rounded-full bg-gradient-to-br from-[#7C3AED] to-[#312E81] flex items-center justify-center text-[10px] font-semibold text-white border border-[#8B5CF6]/40">
                          {getInitials(review.authorName)}
                        </span>
                        <span className="font-semibold text-[#F5F5F7] group-hover:text-[#C4B5FD] transition-colors">
                          {review.authorName}
                        </span>
                      </Link>
                      <span className="text-[#6B7280]">
                        {formatDateShort(review.createdAt)}
                      </span>
                      {review.contains_spoilers && (
                        <span className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide rounded-md bg-amber-500/15 border border-amber-500/35 text-amber-300">
                          Spoilers
                        </span>
                      )}
                    </div>
                    {(isOwner || isAdmin) && (
                      <button
                        type="button"
                        onClick={() => void handleDeleteReview(review)}
                        aria-label="Delete review"
                        className="inline-flex items-center gap-1 text-[11px] text-[#9CA3AF] hover:text-rose-300 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete
                      </button>
                    )}
                  </div>

                  {/* Review Body with optional spoiler blur */}
                  <div className="relative">
                    <p
                      className={`text-sm text-[#E5E7EB] leading-relaxed whitespace-pre-line transition-all duration-200 ${
                        isSpoilerHidden ? 'blur-md select-none opacity-60' : ''
                      }`}
                    >
                      {review.text}
                    </p>
                    {isSpoilerHidden && (
                      <div className="absolute inset-0 flex items-center justify-center">
                        <button
                          type="button"
                          onClick={() =>
                            setRevealedSpoilers((prev) => new Set(prev).add(review.id))
                          }
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#181826]/95 hover:bg-[#7C3AED] border border-[#8B5CF6]/55 rounded-xl shadow-lg cursor-pointer transition-colors"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Reveal spoilers
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Actions row */}
                  <div className="flex flex-wrap items-center gap-4 pt-1 text-xs">
                    <button
                      type="button"
                      disabled={busyLikeId === review.id}
                      onClick={() => void handleToggleLike(review)}
                      className={`inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 ${
                        liked
                          ? 'text-rose-400 font-medium'
                          : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
                      }`}
                    >
                      <Heart
                        className={`w-3.5 h-3.5 ${liked ? 'fill-rose-400' : ''}`}
                      />
                      <span className="tabular-nums">{review.likesCount}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleToggleReplies(review.id)}
                      className="inline-flex items-center gap-1.5 text-[#9CA3AF] hover:text-[#F5F5F7] transition-colors cursor-pointer"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      <span className="tabular-nums">
                        {review.replyCount} {review.replyCount === 1 ? 'reply' : 'replies'}
                      </span>
                    </button>

                    {review.contains_spoilers && revealedSpoilers.has(review.id) && (
                      <button
                        type="button"
                        onClick={() =>
                          setRevealedSpoilers((prev) => {
                            const next = new Set(prev);
                            next.delete(review.id);
                            return next;
                          })
                        }
                        className="inline-flex items-center gap-1 text-[#9CA3AF] hover:text-[#F5F5F7] cursor-pointer"
                      >
                        <EyeOff className="w-3.5 h-3.5" />
                        Hide spoilers
                      </button>
                    )}
                  </div>

                  {/* Replies thread */}
                  {repliesOpen && (
                    <div className="pt-3 border-t border-[#26263A]/80 space-y-3 pl-3 sm:pl-4 border-l-2 border-l-[#7C3AED]/30">
                      {replies.length === 0 ? (
                        <p className="text-xs text-[#6B7280]">No replies yet.</p>
                      ) : (
                        <ul className="space-y-2.5">
                          {replies.map((reply) => {
                            const canDeleteReply = Boolean(
                              user && (user.uid === reply.userId || isAdmin),
                            );
                            return (
                              <li
                                key={reply.id}
                                className="rounded-xl bg-[#0A0A0F]/70 border border-[#26263A]/80 px-3.5 py-2.5 text-xs space-y-1"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-2">
                                    <Link
                                      to={`/u/${encodeURIComponent(reply.userId)}`}
                                      className="inline-flex items-center gap-1.5 group"
                                    >
                                      <span className="h-5 w-5 rounded-full bg-gradient-to-br from-[#7C3AED]/80 to-[#312E81] flex items-center justify-center text-[9px] font-semibold text-white">
                                        {getInitials(reply.authorName)}
                                      </span>
                                      <span className="font-semibold text-[#F5F5F7] group-hover:text-[#C4B5FD] transition-colors">
                                        {reply.authorName}
                                      </span>
                                    </Link>
                                    <span className="text-[#6B7280]">
                                      {formatDateShort(reply.createdAt)}
                                    </span>
                                  </div>
                                  {canDeleteReply && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleDeleteReply(review.id, reply.id)
                                      }
                                      className="text-[#6B7280] hover:text-rose-300 cursor-pointer"
                                      aria-label="Delete reply"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  )}
                                </div>
                                <p className="text-[#D1D5DB] leading-relaxed whitespace-pre-line">
                                  {reply.text}
                                </p>
                              </li>
                            );
                          })}
                        </ul>
                      )}

                      <form
                        onSubmit={(e) => void handleSubmitReply(e, review)}
                        className="flex items-center gap-2"
                      >
                        <input
                          type="text"
                          maxLength={LIMITS.REPLY_MAX}
                          value={replyDrafts[review.id] ?? ''}
                          onChange={(e) =>
                            setReplyDrafts((prev) => ({
                              ...prev,
                              [review.id]: e.target.value,
                            }))
                          }
                          placeholder={
                            user ? 'Write a reply...' : 'Sign in to reply...'
                          }
                          disabled={!user || busyReplyId === review.id}
                          className="flex-1 rounded-xl bg-[#0A0A0F]/90 border border-[#26263A] px-3 py-2 text-xs text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none disabled:opacity-50"
                        />
                        <button
                          type="submit"
                          disabled={
                            !user ||
                            busyReplyId === review.id ||
                            !(replyDrafts[review.id] ?? '').trim()
                          }
                          className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-50 rounded-xl cursor-pointer"
                        >
                          <Send className="w-3.5 h-3.5" />
                          Reply
                        </button>
                      </form>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )
      ) : loadingExternal ? (
        <div className="h-24 rounded-2xl glass-surface animate-pulse" />
      ) : externalNotes.length === 0 ? (
        <div className="rounded-2xl glass-surface px-5 py-8 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="space-y-1">
            <p className="text-sm text-[#9CA3AF]">No external discussion yet</p>
            {externalError && (
              <p className="text-xs text-rose-300" role="alert">
                {externalError}
              </p>
            )}
          </div>
          {user ? (
            <button
              type="button"
              onClick={() => setExternalModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#F5F5F7] bg-[#1C1A30] hover:bg-[#272342] border border-[#7C3AED]/35 rounded-xl cursor-pointer w-fit"
            >
              <Plus className="w-3.5 h-3.5 text-[#A78BFA]" />
              {isAdmin ? 'Add external note' : 'Suggest external note'}
            </button>
          ) : (
            <Link
              to="/login"
              className="text-xs font-medium text-[#A78BFA] hover:text-[#C4B5FD] underline underline-offset-4"
            >
              Sign in to add an external note
            </Link>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {externalNotes.map((note) => (
            <article
              key={note.id}
              className="rounded-2xl glass-surface p-5 space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide rounded-md bg-[#1D1B30] border border-[#7C3AED]/30 text-[#C4B5FD]">
                    External
                  </span>
                  <span className="font-semibold text-[#F5F5F7]">{note.label}</span>
                  {!note.approved && (
                    <span className="px-2 py-0.5 text-[10px] font-medium rounded-md bg-amber-500/15 border border-amber-500/35 text-amber-300">
                      Pending approval
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 text-[11px]">
                  {isAdmin && !note.approved && (
                    <button
                      type="button"
                      onClick={() => void handleApproveExt(note.id)}
                      className="text-[#4ADE80] hover:text-emerald-300 cursor-pointer"
                    >
                      Approve
                    </button>
                  )}
                  {(isAdmin || (user && user.uid === note.submittedBy)) && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteExt(note.id)}
                      className="text-[#9CA3AF] hover:text-rose-300 cursor-pointer"
                    >
                      Delete
                    </button>
                  )}
                </div>
              </div>
              <p className="text-sm text-[#D1D5DB] leading-relaxed whitespace-pre-line">
                {note.text}
              </p>
              {note.url && (
                <a
                  href={note.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs text-[#A78BFA] hover:text-[#C4B5FD]"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  View source
                </a>
              )}
            </article>
          ))}
        </div>
      )}

      {/* Write ReadSpace Review Modal */}
      <Modal
        open={writeOpen}
        onClose={() => setWriteOpen(false)}
        title="Write a review"
      >
        <form onSubmit={handleSubmitReview} className="space-y-4">
          <p className="text-xs text-[#9CA3AF]">
            Share your overall thoughts on{' '}
            <span className="text-[#F5F5F7] font-medium">{title.title}</span>.
          </p>
          <textarea
            rows={5}
            required
            maxLength={LIMITS.REVIEW_MAX}
            value={reviewText}
            onChange={(e) => setReviewText(e.target.value)}
            placeholder="Write your book-level review..."
            className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none resize-y"
          />
          <label className="inline-flex items-center gap-2 text-xs text-[#D1D5DB] cursor-pointer">
            <input
              type="checkbox"
              checked={containsSpoilers}
              onChange={(e) => setContainsSpoilers(e.target.checked)}
              className="rounded border-[#3B3B56] bg-[#0A0A0F] accent-[#7C3AED]"
            />
            <span>Contains spoilers (blurs text until clicked)</span>
          </label>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setWriteOpen(false)}
              className="px-4 py-2 text-sm text-[#9CA3AF] hover:text-[#F5F5F7] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submittingReview}
              className="px-5 py-2 text-sm font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-60 rounded-xl cursor-pointer"
            >
              {submittingReview ? 'Posting...' : 'Post Review'}
            </button>
          </div>
        </form>
      </Modal>

      {/* External Discussion Note Modal */}
      <Modal
        open={externalModalOpen}
        onClose={() => setExternalModalOpen(false)}
        title="Add External Discussion Note"
      >
        <form onSubmit={handleSubmitExternalNote} className="space-y-4">
          <p className="text-xs text-[#9CA3AF] leading-relaxed">
            This realm is for book-level overall or external discussion summaries (e.g.
            reception, awards, MAL/AniList consensus). Kept separate from Shelfspace user
            reviews.
          </p>
          <input
            type="text"
            required
            maxLength={LIMITS.EXTERNAL_LABEL_MAX}
            value={extLabel}
            onChange={(e) => setExtLabel(e.target.value)}
            placeholder="Source label (e.g. MAL Consensus, Community Summary)"
            className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none"
          />
          <input
            type="url"
            maxLength={LIMITS.URL_MAX}
            value={extUrl}
            onChange={(e) => setExtUrl(e.target.value)}
            placeholder="Optional source URL (https://...)"
            className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none"
          />
          <textarea
            rows={4}
            required
            maxLength={LIMITS.REVIEW_MAX}
            value={extText}
            onChange={(e) => setExtText(e.target.value)}
            placeholder="Summarize overall external discussion..."
            className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none resize-y"
          />
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setExternalModalOpen(false)}
              className="px-4 py-2 text-sm text-[#9CA3AF] hover:text-[#F5F5F7] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submittingExt}
              className="px-5 py-2 text-sm font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-60 rounded-xl cursor-pointer"
            >
              {submittingExt ? 'Saving...' : isAdmin ? 'Publish Note' : 'Submit for Review'}
            </button>
          </div>
        </form>
      </Modal>
    </section>
  );
}
