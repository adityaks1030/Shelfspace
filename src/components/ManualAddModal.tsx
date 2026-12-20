import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Modal } from './Modal';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { createTitle } from '../lib/data';
import { extractFriendlyError } from '../lib/firebase';
import {
  formatTitleType,
  LIMITS,
  PUBLICATION_STATUSES,
  sanitizeHttpUrl,
  TITLE_TYPES,
  type TitleRecord,
} from '../types/readspace';

interface ManualAddModalProps {
  open: boolean;
  onClose: () => void;
  onCreated?: (created: TitleRecord) => void;
}

export function ManualAddModal({ open, onClose, onCreated }: ManualAddModalProps) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [type, setType] = useState('manga');
  const [status, setStatus] = useState('Ongoing');
  const [coverUrl, setCoverUrl] = useState('');
  const [genres, setGenres] = useState('');
  const [tags, setTags] = useState('');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const resetForm = () => {
    setTitle('');
    setAuthor('');
    setType('manga');
    setStatus('Ongoing');
    setCoverUrl('');
    setGenres('');
    setTags('');
    setDescription('');
    setError(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!user) {
      onClose();
      navigate('/login', { state: { from: '/browse' } });
      return;
    }

    if (!user.emailVerified) {
      setError('Please verify your email address before adding titles.');
      return;
    }

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError('Title is required.');
      return;
    }

    if (coverUrl.trim() && !sanitizeHttpUrl(coverUrl)) {
      setError('Cover URL must start with http:// or https://.');
      return;
    }

    setSubmitting(true);
    try {
      const created = await createTitle(
        {
          title: trimmedTitle,
          author: author.trim() || null,
          type,
          status,
          cover_url: coverUrl.trim() || null,
          genres: genres.trim() || null,
          tags: tags.trim() || null,
          description: description.trim() || null,
        },
        user.uid,
      );
      showToast(`Added "${created.title}" to catalog.`);
      resetForm();
      onCreated?.(created);
      onClose();
    } catch (err) {
      setError(extractFriendlyError(err, 'Failed to add title.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Add Title Manually">
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-sm text-rose-200">
            {error}
          </div>
        )}

        <div>
          <label htmlFor="manual-title" className="block text-xs font-medium text-[#9CA3AF] mb-1.5">
            Title *
          </label>
          <input
            id="manual-title"
            type="text"
            required
            maxLength={LIMITS.TITLE_MAX}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Enter title name"
            className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#7C3AED] focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="manual-author" className="block text-xs font-medium text-[#9CA3AF] mb-1.5">
              Author
            </label>
            <input
              id="manual-author"
              type="text"
              maxLength={LIMITS.AUTHOR_MAX}
              value={author}
              onChange={(e) => setAuthor(e.target.value)}
              placeholder="Author or creator"
              className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#7C3AED] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="manual-genres" className="block text-xs font-medium text-[#9CA3AF] mb-1.5">
              Genres (comma-separated)
            </label>
            <input
              id="manual-genres"
              type="text"
              value={genres}
              onChange={(e) => setGenres(e.target.value)}
              placeholder="Romance, Slice of Life, Fantasy"
              className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#7C3AED] focus:outline-none"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label htmlFor="manual-type" className="block text-xs font-medium text-[#9CA3AF] mb-1.5">
              Type
            </label>
            <select
              id="manual-type"
              value={type}
              onChange={(e) => setType(e.target.value)}
              className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] focus:border-[#7C3AED] focus:outline-none"
            >
              {TITLE_TYPES.map((t) => (
                <option key={t} value={t}>
                  {formatTitleType(t)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="manual-status" className="block text-xs font-medium text-[#9CA3AF] mb-1.5">
              Status
            </label>
            <select
              id="manual-status"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] focus:border-[#7C3AED] focus:outline-none"
            >
              {PUBLICATION_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label htmlFor="manual-cover" className="block text-xs font-medium text-[#9CA3AF] mb-1.5">
            Cover Image URL
          </label>
          <input
            id="manual-cover"
            type="url"
            maxLength={LIMITS.URL_MAX}
            value={coverUrl}
            onChange={(e) => setCoverUrl(e.target.value)}
            placeholder="https://example.com/cover.jpg"
            className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#7C3AED] focus:outline-none"
          />
        </div>

        <div>
          <label htmlFor="manual-tags" className="block text-xs font-medium text-[#9CA3AF] mb-1.5">
            Tags (comma-separated)
          </label>
          <input
            id="manual-tags"
            type="text"
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            placeholder="Time Loop, Strong Lead, Award Winner"
            className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#7C3AED] focus:outline-none"
          />
        </div>

        <div>
          <label htmlFor="manual-desc" className="block text-xs font-medium text-[#9CA3AF] mb-1.5">
            Description
          </label>
          <textarea
            id="manual-desc"
            rows={3}
            maxLength={LIMITS.DESCRIPTION_MAX}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Short synopsis or reading notes"
            className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#7C3AED] focus:outline-none resize-none"
          />
        </div>

        <div className="flex items-center justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-[#9CA3AF] hover:text-[#F5F5F7] rounded-xl transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-5 py-2 text-sm font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-60 rounded-xl transition-colors cursor-pointer"
          >
            {submitting ? 'Saving...' : 'Add Title'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
