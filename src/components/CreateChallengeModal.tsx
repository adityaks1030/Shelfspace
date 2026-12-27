import { useState, type FormEvent } from 'react';
import { Loader2, Trophy } from 'lucide-react';
import { Modal } from './Modal';
import { createChallenge } from '../lib/social3c';
import { extractFriendlyError } from '../lib/firebase';
import { useToast } from '../context/ToastContext';
import {
  CANONICAL_GENRES,
  TITLE_TYPES,
  formatTitleType,
  type ChallengeRecord,
  type ChallengeTargetType,
  type ChallengeVisibility,
  type TitleType,
} from '../types/readspace';

interface CreateChallengeModalProps {
  open: boolean;
  onClose: () => void;
  ownerId: string;
  onCreated: (challenge: ChallengeRecord) => void;
}

function toDateInputValue(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function CreateChallengeModal({
  open,
  onClose,
  ownerId,
  onCreated,
}: CreateChallengeModalProps) {
  const { showToast } = useToast();
  const today = new Date();
  const in30Days = new Date(Date.now() + 30 * 86400000);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [targetType, setTargetType] = useState<ChallengeTargetType>('titles_read');
  const [targetCount, setTargetCount] = useState('5');
  const [bookType, setBookType] = useState<TitleType>('manhwa');
  const [genre, setGenre] = useState('Fantasy');
  const [startDate, setStartDate] = useState(toDateInputValue(today));
  const [endDate, setEndDate] = useState(toDateInputValue(in30Days));
  const [visibility, setVisibility] = useState<ChallengeVisibility>('public');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      showToast('Please enter a challenge title.', 'error');
      return;
    }
    const parsedCount = Math.floor(Number(targetCount));
    if (!Number.isFinite(parsedCount) || parsedCount < 1) {
      showToast('Target count must be at least 1.', 'error');
      return;
    }
    const start = new Date(`${startDate}T00:00:00`);
    const end = new Date(`${endDate}T23:59:59`);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
      showToast('End date must be on or after the start date.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const created = await createChallenge(ownerId, {
        title: title.trim(),
        description: description.trim(),
        targetType,
        targetCount: parsedCount,
        metadata:
          targetType === 'specific_type'
            ? { bookType }
            : targetType === 'specific_genre'
              ? { genre }
              : undefined,
        startDate: start,
        endDate: end,
        visibility,
      });
      showToast('Challenge created!');
      setTitle('');
      setDescription('');
      setTargetType('titles_read');
      setTargetCount('5');
      setVisibility('public');
      onCreated(created);
      onClose();
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not create challenge.'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Create Reading Challenge">
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div>
          <label
            htmlFor="challenge-title"
            className="block text-xs font-medium text-[#9CA3AF] mb-1"
          >
            Challenge Title
          </label>
          <input
            id="challenge-title"
            type="text"
            required
            maxLength={120}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Winter Manhwa Sprint"
            className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#7C3AED] focus:outline-none"
          />
        </div>

        <div>
          <label
            htmlFor="challenge-desc"
            className="block text-xs font-medium text-[#9CA3AF] mb-1"
          >
            Description
          </label>
          <textarea
            id="challenge-desc"
            rows={2}
            maxLength={1000}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What's the goal or theme?"
            className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#7C3AED] focus:outline-none resize-none"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="challenge-target-type"
              className="block text-xs font-medium text-[#9CA3AF] mb-1"
            >
              Goal Type
            </label>
            <select
              id="challenge-target-type"
              value={targetType}
              onChange={(e) => setTargetType(e.target.value as ChallengeTargetType)}
              className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3 py-2 text-sm text-[#F5F5F7] focus:border-[#7C3AED] focus:outline-none"
            >
              <option value="titles_read">Completed Titles</option>
              <option value="chapters_read">Chapters Read</option>
              <option value="specific_type">Specific Book Type</option>
              <option value="specific_genre">Specific Genre</option>
            </select>
          </div>
          <div>
            <label
              htmlFor="challenge-target-count"
              className="block text-xs font-medium text-[#9CA3AF] mb-1"
            >
              Target Count
            </label>
            <input
              id="challenge-target-count"
              type="number"
              min={1}
              max={100000}
              required
              value={targetCount}
              onChange={(e) => setTargetCount(e.target.value)}
              className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2 text-sm font-mono text-[#F5F5F7] focus:border-[#7C3AED] focus:outline-none"
            />
          </div>
        </div>

        {targetType === 'specific_type' && (
          <div>
            <label
              htmlFor="challenge-book-type"
              className="block text-xs font-medium text-[#9CA3AF] mb-1"
            >
              Format Type
            </label>
            <select
              id="challenge-book-type"
              value={bookType}
              onChange={(e) => setBookType(e.target.value as TitleType)}
              className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3 py-2 text-sm text-[#F5F5F7] focus:border-[#7C3AED] focus:outline-none"
            >
              {TITLE_TYPES.map((t) => (
                <option key={t} value={t}>
                  {formatTitleType(t)}
                </option>
              ))}
            </select>
          </div>
        )}

        {targetType === 'specific_genre' && (
          <div>
            <label
              htmlFor="challenge-genre"
              className="block text-xs font-medium text-[#9CA3AF] mb-1"
            >
              Genre
            </label>
            <select
              id="challenge-genre"
              value={genre}
              onChange={(e) => setGenre(e.target.value)}
              className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3 py-2 text-sm text-[#F5F5F7] focus:border-[#7C3AED] focus:outline-none"
            >
              {CANONICAL_GENRES.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="challenge-start"
              className="block text-xs font-medium text-[#9CA3AF] mb-1"
            >
              Start Date
            </label>
            <input
              id="challenge-start"
              type="date"
              required
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3 py-2 text-sm text-[#F5F5F7] focus:border-[#7C3AED] focus:outline-none"
            />
          </div>
          <div>
            <label
              htmlFor="challenge-end"
              className="block text-xs font-medium text-[#9CA3AF] mb-1"
            >
              End Date
            </label>
            <input
              id="challenge-end"
              type="date"
              required
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3 py-2 text-sm text-[#F5F5F7] focus:border-[#7C3AED] focus:outline-none"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="challenge-visibility"
            className="block text-xs font-medium text-[#9CA3AF] mb-1"
          >
            Visibility
          </label>
          <select
            id="challenge-visibility"
            value={visibility}
            onChange={(e) => setVisibility(e.target.value as ChallengeVisibility)}
            className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3 py-2 text-sm text-[#F5F5F7] focus:border-[#7C3AED] focus:outline-none"
          >
            <option value="public">Public — anyone can view & join</option>
            <option value="friends">Friends — visible to your followers</option>
            <option value="private">Private — only you and invited participants</option>
          </select>
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-[#9CA3AF] hover:text-[#F5F5F7] rounded-xl transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-60 rounded-xl transition-colors cursor-pointer"
          >
            {submitting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Trophy className="w-3.5 h-3.5" />
            )}
            {submitting ? 'Creating...' : 'Create Challenge'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
