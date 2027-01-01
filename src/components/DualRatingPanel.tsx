import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Globe2, PencilLine, Star, Trash2 } from 'lucide-react';
import { Modal } from './Modal';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  deleteUserRating,
  getTitleById,
  getUserRating,
  logActivity,
  setUserRating,
  updateTitleWorldRating,
} from '../lib/data';
import { checkAndAwardBadges } from '../lib/social3c';
import { extractFriendlyError } from '../lib/firebase';
import { isOwnerAccount, LIMITS, type TitleRecord } from '../types/readspace';

interface DualRatingPanelProps {
  title: TitleRecord;
  onTitleUpdated: (patch: Partial<TitleRecord>) => void;
}

export function DualRatingPanel({ title, onTitleUpdated }: DualRatingPanelProps) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const isAdmin = isOwnerAccount(user);

  const [userScore, setUserScore] = useState<number | null>(null);
  const [hoveredScore, setHoveredScore] = useState<number | null>(null);
  const [loadingUserRating, setLoadingUserRating] = useState(false);
  const [savingScore, setSavingScore] = useState(false);

  // Mod-only World Rating editor modal
  const [worldModalOpen, setWorldModalOpen] = useState(false);
  const [worldScoreDraft, setWorldScoreDraft] = useState('');
  const [worldSourceDraft, setWorldSourceDraft] = useState('MAL');
  const [savingWorld, setSavingWorld] = useState(false);

  const [ratingError, setRatingError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) {
      setUserScore(null);
      setRatingError(null);
      return;
    }
    let active = true;
    setLoadingUserRating(true);
    setRatingError(null);
    getUserRating(user.uid, title.id)
      .then((rec) => {
        if (active) setUserScore(rec ? rec.score : null);
      })
      .catch((err) => {
        if (!active) return;
        const msg = extractFriendlyError(err, 'Could not load your rating.');
        setRatingError(msg);
        showToast(msg, 'error');
      })
      .finally(() => {
        if (active) setLoadingUserRating(false);
      });
    return () => {
      active = false;
    };
  }, [user, title.id, showToast]);

  const handleRate = async (score: number) => {
    if (!user) {
      showToast('Sign in to rate this title.', 'info');
      return;
    }
    setSavingScore(true);
    setRatingError(null);
    try {
      const res = await setUserRating(user.uid, title.id, score);
      setUserScore(res.rating.score);
      onTitleUpdated({
        readspace_rating_avg: res.avg,
        readspace_rating_count: res.count,
      });
      void logActivity({
        userId: user.uid,
        type: 'rated',
        titleId: title.id,
        titleName: title.title,
        titleCoverUrl: title.cover_url,
        metadata: { score: res.rating.score },
      });
      void checkAndAwardBadges(user.uid, {
        eventKind: 'rating',
        eventTime: new Date(),
      });
      // Immediately re-fetch persisted state from Firestore
      const [persistedRating, persistedTitle] = await Promise.all([
        getUserRating(user.uid, title.id),
        getTitleById(title.id),
      ]);
      setUserScore(persistedRating ? persistedRating.score : res.rating.score);
      if (persistedTitle) {
        onTitleUpdated({
          readspace_rating_avg: persistedTitle.readspace_rating_avg,
          readspace_rating_count: persistedTitle.readspace_rating_count,
        });
      }
      showToast(`Rated ${score}/10.`);
    } catch (err) {
      const msg = extractFriendlyError(err, 'Could not save rating.');
      setRatingError(msg);
      showToast(msg, 'error');
    } finally {
      setSavingScore(false);
    }
  };

  const handleClearRating = async () => {
    if (!user || userScore === null) return;
    setSavingScore(true);
    setRatingError(null);
    try {
      const agg = await deleteUserRating(user.uid, title.id);
      setUserScore(null);
      onTitleUpdated({
        readspace_rating_avg: agg.avg,
        readspace_rating_count: agg.count,
      });
      const persistedTitle = await getTitleById(title.id);
      if (persistedTitle) {
        onTitleUpdated({
          readspace_rating_avg: persistedTitle.readspace_rating_avg,
          readspace_rating_count: persistedTitle.readspace_rating_count,
        });
      }
      showToast('Rating removed.', 'info');
    } catch (err) {
      const msg = extractFriendlyError(err, 'Could not remove rating.');
      setRatingError(msg);
      showToast(msg, 'error');
    } finally {
      setSavingScore(false);
    }
  };

  const openWorldModal = () => {
    setWorldScoreDraft(
      title.world_rating !== null ? String(title.world_rating) : '',
    );
    setWorldSourceDraft(title.world_rating_source ?? 'MAL');
    setWorldModalOpen(true);
  };

  const handleSaveWorldRating = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = worldScoreDraft.trim();
    let parsed: number | null = null;
    if (trimmed !== '') {
      const num = Number(trimmed);
      if (!Number.isFinite(num) || num < 0 || num > 10) {
        showToast('Enter a world rating between 0 and 10, or leave blank.', 'error');
        return;
      }
      parsed = Math.round(num * 10) / 10;
    }
    const cleanSource =
      parsed === null ? null : worldSourceDraft.trim().slice(0, LIMITS.WORLD_SOURCE_MAX) || 'External';

    setSavingWorld(true);
    try {
      await updateTitleWorldRating(title.id, parsed, cleanSource);
      onTitleUpdated({
        world_rating: parsed,
        world_rating_source: cleanSource,
      });
      setWorldModalOpen(false);
      showToast(parsed === null ? 'World rating cleared.' : 'World rating saved.');
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not update world rating.'), 'error');
    } finally {
      setSavingWorld(false);
    }
  };

  const displayScore = hoveredScore ?? userScore;
  const hasCommunityRating = title.readspace_rating_count > 0;
  const hasWorldRating = title.world_rating !== null;

  return (
    <div className="rounded-2xl glass-elevated p-5 space-y-5">
      {/* Two strictly separated rating realms */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pb-4 border-b border-[#26263A]/80">
        {/* Realm A: Shelfspace Community Rating */}
        <div className="space-y-1">
          <p className="text-[11px] font-medium uppercase tracking-wider text-[#A78BFA]">
            Shelfspace Rating
          </p>
          {hasCommunityRating ? (
            <div className="flex items-baseline gap-2.5 tabular-nums">
              <span className="inline-flex items-center gap-1.5 text-2xl font-semibold text-[#F5F5F7]">
                <Star className="w-5 h-5 text-amber-400 fill-amber-400" />
                {title.readspace_rating_avg.toFixed(1)}
              </span>
              <span className="text-xs text-[#9CA3AF]">
                / 10 · {title.readspace_rating_count}{' '}
                {title.readspace_rating_count === 1 ? 'rating' : 'ratings'}
              </span>
            </div>
          ) : (
            <p className="text-xs text-[#9CA3AF] pt-1">
              No ratings yet — be the first
            </p>
          )}
        </div>

        {/* Realm B: Overall / World Rating (External, never mixed) */}
        <div className="space-y-1 sm:border-l sm:border-[#26263A]/80 sm:pl-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-medium uppercase tracking-wider text-[#9CA3AF] inline-flex items-center gap-1.5">
              <Globe2 className="w-3.5 h-3.5" />
              World Rating
            </p>
            {isAdmin && (
              <button
                type="button"
                onClick={openWorldModal}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#A78BFA] hover:text-[#C4B5FD] cursor-pointer"
              >
                <PencilLine className="w-3 h-3" />
                {hasWorldRating ? 'Edit' : 'Set'}
              </button>
            )}
          </div>
          {hasWorldRating ? (
            <div className="flex items-baseline gap-2 tabular-nums">
              <span className="text-xl font-semibold text-[#E5E7EB]">
                World: {title.world_rating!.toFixed(1)}
              </span>
              <span className="text-xs text-[#9CA3AF]">
                ({title.world_rating_source || 'External'})
              </span>
            </div>
          ) : (
            <p className="text-sm text-[#6B7280] pt-1">—</p>
          )}
        </div>
      </div>

      {/* Interactive 1-10 Shelfspace Rating Picker */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-medium text-[#D1D5DB]">
            {loadingUserRating
              ? 'Loading your rating...'
              : userScore !== null
                ? `Your rating: ${userScore} / 10`
                : 'Rate this title (1–10)'}
          </p>
          {user && userScore !== null && (
            <button
              type="button"
              disabled={savingScore}
              onClick={() => void handleClearRating()}
              className="inline-flex items-center gap-1 text-[11px] text-[#9CA3AF] hover:text-rose-300 transition-colors cursor-pointer disabled:opacity-50"
            >
              <Trash2 className="w-3 h-3" />
              Clear rating
            </button>
          )}
        </div>

        {user ? (
          <div
            className="grid grid-cols-5 sm:flex sm:flex-wrap items-center gap-2 sm:gap-1.5"
            onMouseLeave={() => setHoveredScore(null)}
            role="radiogroup"
            aria-label="Rate this title from 1 to 10"
          >
            {Array.from({ length: 10 }, (_, i) => i + 1).map((score) => {
              const active = displayScore !== null && score <= displayScore;
              const isSelected = userScore === score;
              return (
                <button
                  key={score}
                  type="button"
                  disabled={savingScore}
                  onMouseEnter={() => setHoveredScore(score)}
                  onClick={() => void handleRate(score)}
                  aria-label={`Rate ${score} out of 10`}
                  aria-checked={isSelected}
                  role="radio"
                  className={`h-11 sm:h-9 w-full sm:w-9 rounded-xl sm:rounded-lg text-sm sm:text-xs font-mono font-semibold transition-all cursor-pointer disabled:opacity-50 border ${
                    isSelected
                      ? 'bg-[#7C3AED] border-[#A78BFA] text-white shadow-md shadow-[#7C3AED]/30'
                      : active
                        ? 'bg-[#7C3AED]/25 border-[#8B5CF6]/55 text-[#F5F5F7]'
                        : 'bg-[#0A0A0F]/80 border-[#26263A] text-[#9CA3AF] hover:text-[#F5F5F7] hover:border-[#7C3AED]/45'
                  }`}
                >
                  {score}
                </button>
              );
            })}
          </div>
        ) : (
          <p className="text-xs text-[#9CA3AF]">
            <Link
              to="/login"
              className="text-[#A78BFA] hover:text-[#C4B5FD] underline underline-offset-4"
            >
              Sign in
            </Link>{' '}
            to add your 1–10 Shelfspace score.
          </p>
        )}
        {ratingError && (
          <p className="text-xs text-rose-300" role="alert">
            {ratingError}
          </p>
        )}
      </div>

      {/* Mod-only World Rating Editor Modal */}
      {isAdmin && (
        <Modal
          open={worldModalOpen}
          onClose={() => setWorldModalOpen(false)}
          title="Set World Rating (External)"
        >
          <form onSubmit={handleSaveWorldRating} className="space-y-4">
            <p className="text-xs text-[#9CA3AF] leading-relaxed">
              Manually record an external reference rating for{' '}
              <span className="text-[#F5F5F7] font-medium">{title.title}</span>. This is
              never mixed into the Shelfspace community rating.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="world-rating-score"
                  className="block text-xs font-medium text-[#9CA3AF] mb-1.5"
                >
                  Score (0–10, blank to clear)
                </label>
                <input
                  id="world-rating-score"
                  type="number"
                  step="0.1"
                  min="0"
                  max="10"
                  value={worldScoreDraft}
                  onChange={(e) => setWorldScoreDraft(e.target.value)}
                  placeholder="e.g. 8.7"
                  className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm font-mono text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="world-rating-source"
                  className="block text-xs font-medium text-[#9CA3AF] mb-1.5"
                >
                  Source label
                </label>
                <input
                  id="world-rating-source"
                  type="text"
                  maxLength={LIMITS.WORLD_SOURCE_MAX}
                  value={worldSourceDraft}
                  onChange={(e) => setWorldSourceDraft(e.target.value)}
                  placeholder="MAL, AniList, External"
                  className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setWorldModalOpen(false)}
                className="px-4 py-2 text-sm text-[#9CA3AF] hover:text-[#F5F5F7] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingWorld}
                className="px-5 py-2 text-sm font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-60 rounded-xl transition-colors cursor-pointer"
              >
                {savingWorld ? 'Saving...' : 'Save World Rating'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
