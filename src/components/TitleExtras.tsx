import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Link2,
  Loader2,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { Modal } from './Modal';
import { CoverImage, getCoverTheme } from './CoverImage';
import { CornerStatusBadge, TypeBadge } from './Badges';
import { SectionHeader } from './SectionHeader';
import {
  createTitleSuggestion,
  getTitleById,
  listAllRemainingTitles,
  updateTitleMetadata,
} from '../lib/data';
import { getEffectiveRelatedEntries } from '../lib/relatedTitlesBackfill';
import { extractFriendlyError } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  fetchOfficialWhereToReadLinks,
  mergeWhereToReadLinks,
  type OfficialLinkSuggestion,
} from '../lib/whereToReadBackfill';
import {
  CANONICAL_GENRES,
  formatRelatedTitleRelation,
  getInitials,
  getReciprocalRelation,
  isOwnerAccount,
  LIMITS,
  normalizeGenreList,
  normalizeRelatedTitleRelation,
  PUBLICATION_STATUSES,
  RELATED_TITLE_RELATIONS,
  sanitizeHttpUrl,
  type CharacterEntry,
  type PublicationStatus,
  type RelatedTitleEntry,
  type RelatedTitleRelation,
  type SuggestionKind,
  type TitleRecord,
  type WhereToReadLink,
} from '../types/readspace';

interface SuggestUpdateModalProps {
  open: boolean;
  onClose: () => void;
  title: TitleRecord;
  initialKind?: SuggestionKind;
}

export function SuggestUpdateModal({
  open,
  onClose,
  title,
  initialKind = 'status_update',
}: SuggestUpdateModalProps) {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [kind, setKind] = useState<SuggestionKind>(initialKind);
  const [label, setLabel] = useState('');
  const [url, setUrl] = useState('');
  const [suggestedStatus, setSuggestedStatus] = useState<PublicationStatus>(
    title.status ?? 'Ongoing',
  );
  const [suggestedDescription, setSuggestedDescription] = useState(
    title.description ?? '',
  );
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setKind(initialKind);
      setSuggestedStatus(title.status ?? 'Ongoing');
      setSuggestedDescription(title.description ?? '');
      setLabel('');
      setUrl('');
      setNotes('');
    }
  }, [open, initialKind, title.status, title.description]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) {
      showToast('Please sign in to submit an update.', 'info');
      return;
    }
    if (!user.emailVerified) {
      showToast('Please verify your email address before submitting.', 'error');
      return;
    }

    if (kind === 'where_to_read') {
      if (!label.trim()) {
        showToast('Please enter a platform name.', 'error');
        return;
      }
      if (!sanitizeHttpUrl(url)) {
        showToast('Please enter a valid http:// or https:// URL.', 'error');
        return;
      }
    } else if (kind === 'description_update') {
      if (!suggestedDescription.trim()) {
        showToast('Please enter a description.', 'error');
        return;
      }
    }

    const finalLabel =
      kind === 'where_to_read'
        ? label.trim()
        : kind === 'status_update'
          ? label.trim() || `Status → ${suggestedStatus}`
          : label.trim() || 'Synopsis update';

    setSubmitting(true);
    try {
      await createTitleSuggestion({
        title_id: title.id,
        title_name: title.title,
        kind,
        label: finalLabel,
        url: kind === 'where_to_read' ? url.trim() : null,
        suggested_status: kind === 'status_update' ? suggestedStatus : null,
        suggested_description:
          kind === 'description_update' ? suggestedDescription.trim() : null,
        notes: notes.trim() || null,
        submitted_by: user.uid,
      });
      showToast('Update sent to moderation queue.');
      onClose();
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not submit update.'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Edit / Suggest Update">
      <form onSubmit={handleSubmit} className="space-y-4">
        <p className="text-xs text-[#9CA3AF] leading-relaxed">
          Suggestions are saved to the moderation queue so a moderator can review and apply
          them to <span className="text-[#F5F5F7] font-medium">{title.title}</span>.
        </p>

        <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[#0A0A0F] border border-[#26263A]">
          {(
            [
              ['status_update', 'Status'],
              ['description_update', 'Description'],
              ['where_to_read', 'Read Link'],
            ] as const
          ).map(([value, text]) => (
            <button
              key={value}
              type="button"
              onClick={() => setKind(value)}
              className={`px-2.5 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                kind === value
                  ? 'bg-[#7C3AED] text-white'
                  : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
              }`}
            >
              {text}
            </button>
          ))}
        </div>

        {kind === 'status_update' && (
          <div className="space-y-3">
            <div>
              <label
                htmlFor="suggest-status"
                className="block text-xs font-medium text-[#9CA3AF] mb-1.5"
              >
                Publication Status
              </label>
              <select
                id="suggest-status"
                value={suggestedStatus}
                onChange={(e) => setSuggestedStatus(e.target.value as PublicationStatus)}
                className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] focus:border-[#8B5CF6] focus:outline-none"
              >
                {PUBLICATION_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <input
              type="text"
              maxLength={LIMITS.SUGGESTION_LABEL_MAX}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Short summary (optional)"
              className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none"
            />
          </div>
        )}

        {kind === 'description_update' && (
          <div className="space-y-3">
            <div>
              <label
                htmlFor="suggest-desc"
                className="block text-xs font-medium text-[#9CA3AF] mb-1.5"
              >
                Suggested Description
              </label>
              <textarea
                id="suggest-desc"
                rows={5}
                required
                maxLength={LIMITS.DESCRIPTION_MAX}
                value={suggestedDescription}
                onChange={(e) => setSuggestedDescription(e.target.value)}
                placeholder="Write a clear, spoiler-free synopsis..."
                className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none resize-y"
              />
            </div>
            <input
              type="text"
              maxLength={LIMITS.SUGGESTION_LABEL_MAX}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Edit summary (optional)"
              className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none"
            />
          </div>
        )}

        {kind === 'where_to_read' && (
          <div className="space-y-3">
            <input
              type="text"
              required
              maxLength={LIMITS.SUGGESTION_LABEL_MAX}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Official platform (e.g. Webtoon, MANGA Plus)"
              className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none"
            />
            <input
              type="url"
              required
              maxLength={LIMITS.URL_MAX}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://..."
              className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none"
            />
          </div>
        )}

        <textarea
          rows={2}
          maxLength={LIMITS.SUGGESTION_NOTES_MAX}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Optional note or source context for moderator"
          className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none resize-none"
        />

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm text-[#9CA3AF] hover:text-[#F5F5F7] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-5 py-2 text-sm font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-60 rounded-xl transition-colors cursor-pointer"
          >
            {submitting ? 'Submitting...' : 'Send for Review'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

interface WhereToReadProps {
  title: TitleRecord;
  onLinksUpdated?: (nextLinks: WhereToReadLink[]) => void;
}

export function WhereToReadSection({ title, onLinksUpdated }: WhereToReadProps) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const isAdmin = isOwnerAccount(user);

  const [formOpen, setFormOpen] = useState(false);
  const [label, setLabel] = useState('');
  const [url, setUrl] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [lookingUp, setLookingUp] = useState(false);
  const [suggestedOfficial, setSuggestedOfficial] = useState<OfficialLinkSuggestion[]>([]);

  const safeLinks = title.where_to_read
    .map((link) => {
      const cleanUrl = sanitizeHttpUrl(link.url);
      return cleanUrl ? { label: link.label, url: cleanUrl } : null;
    })
    .filter((l): l is { label: string; url: string } => Boolean(l));

  const handleToggleForm = () => {
    if (!user) {
      showToast('Please sign in to suggest a reading link.', 'info');
      return;
    }
    setFormOpen((prev) => !prev);
  };

  const handleFindOfficialLinks = async () => {
    if (lookingUp) return;
    setLookingUp(true);
    try {
      const found = await fetchOfficialWhereToReadLinks(title.title, title.type);
      if (found.length === 0) {
        showToast('No official reading links found for this title.', 'info');
        return;
      }

      if (isAdmin) {
        const { merged, added } = mergeWhereToReadLinks(title.where_to_read, found);
        if (added === 0) {
          showToast('All official links are already added to this title.', 'info');
          return;
        }
        await updateTitleMetadata(title.id, { where_to_read: merged });
        onLinksUpdated?.(merged);
        setSuggestedOfficial([]);
        showToast(`Added ${added} official link${added === 1 ? '' : 's'} to Where to Read.`);
      } else {
        setSuggestedOfficial(found);
        showToast(`Found ${found.length} official reading link${found.length === 1 ? '' : 's'}.`);
      }
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not fetch official links.'), 'error');
    } finally {
      setLookingUp(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) {
      showToast('Please sign in to suggest a reading link.', 'info');
      return;
    }
    if (!user.emailVerified) {
      showToast('Please verify your email address before submitting.', 'error');
      return;
    }
    if (!label.trim()) {
      showToast('Please enter a platform name.', 'error');
      return;
    }
    if (!sanitizeHttpUrl(url)) {
      showToast('Please enter a valid http:// or https:// URL.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      await createTitleSuggestion({
        title_id: title.id,
        title_name: title.title,
        kind: 'where_to_read',
        label: label.trim(),
        url: url.trim(),
        notes: notes.trim() || null,
        submitted_by: user.uid,
      });
      setLabel('');
      setUrl('');
      setNotes('');
      setFormOpen(false);
      showToast('Reading link sent for moderation.');
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not submit link.'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="rounded-2xl glass-surface p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-[#F5F5F7]">Where to Read</h2>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={lookingUp}
            onClick={() => void handleFindOfficialLinks()}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#E5E2F8] bg-[#1C1A30] hover:bg-[#272342] border border-[#7C3AED]/35 px-2.5 py-1 rounded-lg transition-colors cursor-pointer disabled:opacity-55"
          >
            {lookingUp ? (
              <Loader2 className="w-3 h-3 animate-spin text-[#A78BFA]" />
            ) : (
              <Sparkles className="w-3 h-3 text-[#A78BFA]" />
            )}
            {lookingUp ? 'Finding...' : 'Find Official Links'}
          </button>
          <button
            type="button"
            onClick={handleToggleForm}
            className="inline-flex items-center gap-1 text-xs font-medium text-[#A78BFA] hover:text-[#C4B5FD] transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            {formOpen ? 'Close form' : 'Suggest a link'}
          </button>
        </div>
      </div>

      {safeLinks.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {safeLinks.map((link) => {
            const lower = `${link.label} ${link.url}`.toLowerCase();
            let pillStyle =
              'bg-[#1C1A30]/90 hover:bg-[#272342] text-[#E5E2F8] border-[#7C3AED]/35 hover:border-[#A78BFA]/70';
            let dotColor = 'bg-[#A78BFA]';

            if (lower.includes('mangaplus') || lower.includes('manga plus') || lower.includes('shueisha')) {
              pillStyle =
                'bg-rose-500/12 hover:bg-rose-500/22 text-rose-100 border-rose-400/35 hover:border-rose-300/70';
              dotColor = 'bg-rose-400';
            } else if (lower.includes('viz')) {
              pillStyle =
                'bg-red-500/12 hover:bg-red-500/22 text-red-100 border-red-400/35 hover:border-red-300/70';
              dotColor = 'bg-red-400';
            } else if (lower.includes('webtoon')) {
              pillStyle =
                'bg-emerald-500/12 hover:bg-emerald-500/22 text-emerald-100 border-emerald-400/35 hover:border-emerald-300/70';
              dotColor = 'bg-emerald-400';
            } else if (lower.includes('tapas')) {
              pillStyle =
                'bg-amber-500/12 hover:bg-amber-500/22 text-amber-100 border-amber-400/35 hover:border-amber-300/70';
              dotColor = 'bg-amber-400';
            } else if (lower.includes('bookwalker')) {
              pillStyle =
                'bg-sky-500/12 hover:bg-sky-500/22 text-sky-100 border-sky-400/35 hover:border-sky-300/70';
              dotColor = 'bg-sky-400';
            } else if (lower.includes('crunchyroll')) {
              pillStyle =
                'bg-orange-500/12 hover:bg-orange-500/22 text-orange-100 border-orange-400/35 hover:border-orange-300/70';
              dotColor = 'bg-orange-400';
            } else if (lower.includes('k-manga') || lower.includes('kmanga') || lower.includes('kodansha')) {
              pillStyle =
                'bg-indigo-500/12 hover:bg-indigo-500/22 text-indigo-100 border-indigo-400/35 hover:border-indigo-300/70';
              dotColor = 'bg-indigo-400';
            } else if (lower.includes('j-novel') || lower.includes('yenpress') || lower.includes('yen press')) {
              pillStyle =
                'bg-cyan-500/12 hover:bg-cyan-500/22 text-cyan-100 border-cyan-400/35 hover:border-cyan-300/70';
              dotColor = 'bg-cyan-400';
            }

            let hostname = '';
            try {
              hostname = new URL(link.url).hostname.replace(/^www\./, '');
            } catch {
              hostname = '';
            }

            return (
              <a
                key={link.url}
                href={link.url}
                target="_blank"
                rel="noopener noreferrer"
                title={hostname ? `${link.label} (${hostname})` : link.label}
                className={`group inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-full border transition-all duration-150 ${pillStyle}`}
              >
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotColor}`} />
                <span className="truncate max-w-[180px]">{link.label}</span>
                <ExternalLink className="w-3 h-3 opacity-75 group-hover:opacity-100 shrink-0 transition-opacity" />
              </a>
            );
          })}
        </div>
      ) : (
        <div className="rounded-xl bg-[#0A0A0F]/65 border border-[#26263A]/80 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-[#9CA3AF]">No official links yet.</p>
          {!formOpen && (
            <button
              type="button"
              onClick={handleToggleForm}
              className="text-xs font-medium text-[#A78BFA] hover:text-[#C4B5FD] transition-colors cursor-pointer"
            >
              Suggest a link
            </button>
          )}
        </div>
      )}

      {!isAdmin && suggestedOfficial.length > 0 && (
        <div className="rounded-xl bg-[#0A0A0F]/75 border border-[#7C3AED]/25 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-medium text-[#C4B5FD]">
              Official links found for &ldquo;{title.title}&rdquo;:
            </p>
            <button
              type="button"
              onClick={() => setSuggestedOfficial([])}
              className="text-[11px] text-[#9CA3AF] hover:text-[#F5F5F7] cursor-pointer"
            >
              Dismiss
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {suggestedOfficial.map((link) => (
              <a
                key={link.url}
                href={link.url}
                target="_blank"
                rel="noopener noreferrer"
                className="group inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-full border bg-[#1C1A30]/90 hover:bg-[#272342] text-[#E5E2F8] border-[#7C3AED]/35 hover:border-[#A78BFA]/70 transition-colors"
              >
                <span>{link.label}</span>
                {link.direct && (
                  <span className="text-[10px] text-emerald-300/90">Direct</span>
                )}
                <ExternalLink className="w-3 h-3 opacity-75 group-hover:opacity-100 shrink-0" />
              </a>
            ))}
          </div>
        </div>
      )}

      {user && formOpen && (
        <form
          onSubmit={handleSubmit}
          className="rounded-xl bg-[#0A0A0F]/80 border border-[#26263A] p-4 space-y-3"
        >
          <p className="text-[11px] text-[#9CA3AF]">
            Submitted links go to the moderation queue for approval before appearing publicly.
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-[#9CA3AF] mr-1">Quick source:</span>
            {['MangaPlus', 'Webtoon', 'Viz', 'Tapas', 'BookWalker', 'Kodansha'].map(
              (preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setLabel(preset)}
                  className={`px-2 py-0.5 text-[11px] rounded-md border transition-colors cursor-pointer ${
                    label === preset
                      ? 'bg-[#7C3AED]/25 border-[#8B5CF6]/60 text-[#F5F5F7]'
                      : 'bg-[#14141F] border-[#26263A] text-[#9CA3AF] hover:text-[#F5F5F7]'
                  }`}
                >
                  {preset}
                </button>
              ),
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              required
              maxLength={LIMITS.SUGGESTION_LABEL_MAX}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Platform name (e.g. Webtoon, MangaPlus)"
              className="w-full rounded-xl bg-[#14141F] border border-[#26263A] px-3 py-2 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none"
            />
            <input
              type="url"
              required
              maxLength={LIMITS.URL_MAX}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://..."
              className="w-full rounded-xl bg-[#14141F] border border-[#26263A] px-3 py-2 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none"
            />
          </div>

          <textarea
            rows={2}
            maxLength={LIMITS.SUGGESTION_NOTES_MAX}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Optional notes for moderator"
            className="w-full rounded-xl bg-[#14141F] border border-[#26263A] px-3 py-2 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none resize-none"
          />

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-xs font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-60 rounded-xl transition-colors cursor-pointer"
            >
              {submitting ? 'Submitting...' : 'Submit Link'}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

function getRelationBadgeClass(relation: RelatedTitleRelation): string {
  switch (relation) {
    case 'sequel':
      return 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200';
    case 'prequel':
      return 'bg-sky-500/15 border-sky-400/40 text-sky-200';
    case 'spin-off':
      return 'bg-amber-500/15 border-amber-400/40 text-amber-200';
    case 'adaptation':
      return 'bg-[#7C3AED]/20 border-[#A78BFA]/45 text-[#DDD6FE]';
    case 'same-universe':
      return 'bg-cyan-500/15 border-cyan-400/40 text-cyan-200';
    case 'other':
      return 'bg-[#1F1F2E] border-[#32324A] text-[#D1D5DB]';
  }
}

function getCharacterRoleBadgeClass(role: string | null): string {
  const lower = (role ?? '').trim().toLowerCase();
  if (lower === 'main' || lower === 'protagonist' || lower === 'lead') {
    return 'bg-[#7C3AED]/20 border-[#A78BFA]/45 text-[#DDD6FE]';
  }
  if (lower === 'supporting' || lower === 'secondary') {
    return 'bg-sky-500/15 border-sky-400/35 text-sky-200';
  }
  if (lower === 'antagonist' || lower === 'villain') {
    return 'bg-rose-500/15 border-rose-400/35 text-rose-200';
  }
  return 'bg-[#1F1F2E] border-[#32324A] text-[#D1D5DB]';
}

interface RelatedTitlesProps {
  title: TitleRecord;
  relatedTitles: TitleRecord[];
  canEdit: boolean;
  onUpdated: (
    nextEntries: RelatedTitleEntry[],
    nextIds: string[],
    nextRecords: TitleRecord[],
  ) => void;
}

export function RelatedTitlesSection({
  title,
  relatedTitles,
  canEdit,
  onUpdated,
}: RelatedTitlesProps) {
  const { showToast } = useToast();
  const [modalOpen, setModalOpen] = useState(false);
  const [pool, setPool] = useState<TitleRecord[]>([]);
  const [loadingPool, setLoadingPool] = useState(false);
  const [query, setQuery] = useState('');
  const [selectedRelation, setSelectedRelation] = useState<RelatedTitleRelation>('adaptation');
  const [addReciprocal, setAddReciprocal] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [updatingRelId, setUpdatingRelId] = useState<string | null>(null);

  const byId = useMemo(
    () => new Map<string, TitleRecord>(relatedTitles.map((r) => [r.id, r])),
    [relatedTitles],
  );

  const entries = useMemo(
    () => getEffectiveRelatedEntries(title, byId),
    [title, byId],
  );

  useEffect(() => {
    if (!modalOpen || pool.length > 0) return;
    let active = true;
    setLoadingPool(true);
    listAllRemainingTitles(null, 300)
      .then((res) => {
        if (active) setPool(res.items);
      })
      .catch(() => {
        if (active) showToast('Could not load titles to link.', 'error');
      })
      .finally(() => {
        if (active) setLoadingPool(false);
      });
    return () => {
      active = false;
    };
  }, [modalOpen, pool.length, showToast]);

  const candidates = useMemo(() => {
    const linked = new Set(entries.map((e) => e.title_id));
    const q = query.trim().toLowerCase();
    return pool
      .filter((t) => t.id !== title.id && !linked.has(t.id))
      .filter(
        (t) => !q || t.title_lower.includes(q) || (t.author_lower?.includes(q) ?? false),
      )
      .slice(0, 14);
  }, [pool, title.id, entries, query]);

  const handleLink = async (candidate: TitleRecord) => {
    if (entries.length >= LIMITS.RELATED_MAX) {
      showToast(`Maximum ${LIMITS.RELATED_MAX} related titles allowed.`, 'info');
      return;
    }
    const nextEntry: RelatedTitleEntry = {
      title_id: candidate.id,
      title_name: candidate.title,
      relation: selectedRelation,
    };
    const nextEntries = [...entries, nextEntry].slice(0, LIMITS.RELATED_MAX);
    const nextIds = nextEntries.map((e) => e.title_id);
    const nextRecords = byId.has(candidate.id)
      ? relatedTitles
      : [...relatedTitles, candidate];

    setSavingId(candidate.id);
    try {
      await updateTitleMetadata(title.id, { related_titles: nextEntries });

      if (addReciprocal) {
        const freshTarget = pool.find((t) => t.id === candidate.id) ?? (await getTitleById(candidate.id));
        if (freshTarget) {
          const poolMap = new Map<string, TitleRecord>(pool.map((t) => [t.id, t]));
          const targetEntries = getEffectiveRelatedEntries(freshTarget, poolMap);
          const recipRelation = getReciprocalRelation(selectedRelation);
          const existingIdx = targetEntries.findIndex((e) => e.title_id === title.id);
          const nextTargetEntries = [...targetEntries];
          if (existingIdx >= 0) {
            nextTargetEntries[existingIdx] = {
              title_id: title.id,
              title_name: title.title,
              relation: recipRelation,
            };
          } else if (nextTargetEntries.length < LIMITS.RELATED_MAX) {
            nextTargetEntries.push({
              title_id: title.id,
              title_name: title.title,
              relation: recipRelation,
            });
          }
          await updateTitleMetadata(candidate.id, { related_titles: nextTargetEntries });
        }
      }

      onUpdated(nextEntries, nextIds, nextRecords);
      showToast(`Linked "${candidate.title}" (${formatRelatedTitleRelation(selectedRelation)}).`);
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not link related title.'), 'error');
    } finally {
      setSavingId(null);
    }
  };

  const handleChangeRelation = async (targetId: string, nextRelation: RelatedTitleRelation) => {
    const nextEntries = entries.map((e) =>
      e.title_id === targetId ? { ...e, relation: nextRelation } : e,
    );
    setUpdatingRelId(targetId);
    try {
      await updateTitleMetadata(title.id, { related_titles: nextEntries });
      onUpdated(
        nextEntries,
        nextEntries.map((e) => e.title_id),
        relatedTitles,
      );
      showToast(`Updated relation to ${formatRelatedTitleRelation(nextRelation)}.`);
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not update relation.'), 'error');
    } finally {
      setUpdatingRelId(null);
    }
  };

  const handleUnlink = async (removeId: string) => {
    const nextEntries = entries.filter((e) => e.title_id !== removeId);
    setUpdatingRelId(removeId);
    try {
      await updateTitleMetadata(title.id, { related_titles: nextEntries });
      onUpdated(
        nextEntries,
        nextEntries.map((e) => e.title_id),
        relatedTitles.filter((t) => t.id !== removeId),
      );
      showToast('Removed related title.', 'info');
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not remove related title.'), 'error');
    } finally {
      setUpdatingRelId(null);
    }
  };

  if (entries.length === 0 && !canEdit) return null;

  return (
    <section className="space-y-4">
      <SectionHeader
        title="Related Titles"
        subtitle="Connected sequels, prequels, spin-offs, and adaptations"
        action={
          canEdit ? (
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#F5F5F7] glass-surface hover:border-[#8B5CF6]/55 rounded-xl transition-colors cursor-pointer"
            >
              <Link2 className="w-3.5 h-3.5 text-[#A78BFA]" />
              Edit Related Titles
            </button>
          ) : undefined
        }
      />

      {entries.length === 0 ? (
        <div className="rounded-2xl glass-surface px-5 py-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <p className="text-sm text-[#9CA3AF]">No related titles linked yet.</p>
          {canEdit && (
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] rounded-xl transition-colors cursor-pointer w-fit"
            >
              <Link2 className="w-3.5 h-3.5" />
              Edit Related Titles
            </button>
          )}
        </div>
      ) : (
        <div className="flex gap-4 overflow-x-auto pb-2 snap-x snap-mandatory no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0">
          {entries.map((entry) => {
            const item = byId.get(entry.title_id);
            const displayName = item?.title || entry.title_name;
            return (
              <div
                key={entry.title_id}
                className="relative w-[156px] sm:w-[176px] shrink-0 snap-start group rounded-2xl glass-surface overflow-hidden hover:border-[#8B5CF6]/55 transition-colors"
              >
                <Link to={`/titles/${entry.title_id}`} className="block">
                  <div className="relative overflow-hidden">
                    <CoverImage
                      src={item?.cover_url ?? null}
                      title={displayName}
                      author={item?.author ?? null}
                      type={item?.type ?? null}
                      size="sm"
                    />
                    <div className="absolute top-2 left-2 z-10">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide rounded-md border backdrop-blur-sm ${getRelationBadgeClass(entry.relation)}`}
                      >
                        {formatRelatedTitleRelation(entry.relation)}
                      </span>
                    </div>
                    {item?.status && (
                      <div className="absolute top-2 right-2">
                        <CornerStatusBadge status={item.status} />
                      </div>
                    )}
                  </div>
                  <div className="p-2.5 space-y-1.5">
                    <p className="text-xs font-semibold text-[#F5F5F7] line-clamp-1">
                      {displayName}
                    </p>
                    <div className="flex items-center justify-between gap-1.5">
                      {item?.type ? (
                        <TypeBadge type={item.type} />
                      ) : (
                        <span className="text-[10px] text-[#9CA3AF]">Linked</span>
                      )}
                    </div>
                  </div>
                </Link>
                {canEdit && (
                  <button
                    type="button"
                    disabled={updatingRelId === entry.title_id}
                    onClick={() => void handleUnlink(entry.title_id)}
                    aria-label={`Remove ${displayName}`}
                    className="absolute bottom-2.5 right-2.5 p-1 rounded-full bg-black/75 text-[#F5F5F7] hover:bg-rose-600 transition-colors opacity-0 group-hover:opacity-100 focus:opacity-100 cursor-pointer disabled:opacity-50"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Edit Related Titles">
        <div className="space-y-5">
          {/* Current Links */}
          <div className="space-y-2">
            <p className="text-xs font-medium text-[#D1D5DB] tabular-nums">
              Current links ({entries.length} / {LIMITS.RELATED_MAX})
            </p>
            {entries.length === 0 ? (
              <p className="text-xs text-[#6B7280] rounded-xl border border-[#26263A] bg-[#0A0A0F]/60 px-3.5 py-3">
                No titles linked yet. Use the search below to add one.
              </p>
            ) : (
              <div className="max-h-48 overflow-y-auto rounded-xl border border-[#26263A] bg-[#0A0A0F] divide-y divide-[#26263A]/60">
                {entries.map((entry) => {
                  const busy = updatingRelId === entry.title_id;
                  const displayName = byId.get(entry.title_id)?.title || entry.title_name;
                  return (
                    <div
                      key={entry.title_id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                    >
                      <span className="text-xs font-medium text-[#F5F5F7] truncate min-w-0 flex-1">
                        {displayName}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <select
                          aria-label={`Relation for ${displayName}`}
                          value={entry.relation}
                          disabled={busy}
                          onChange={(e) =>
                            void handleChangeRelation(
                              entry.title_id,
                              normalizeRelatedTitleRelation(e.target.value),
                            )
                          }
                          className="rounded-lg bg-[#14141F] border border-[#26263A] px-2 py-1 text-[11px] text-[#E5E2F8] focus:border-[#8B5CF6] focus:outline-none disabled:opacity-50"
                        >
                          {RELATED_TITLE_RELATIONS.map((rel) => (
                            <option key={rel} value={rel}>
                              {formatRelatedTitleRelation(rel)}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleUnlink(entry.title_id)}
                          aria-label={`Unlink ${displayName}`}
                          className="p-1.5 rounded-lg text-[#9CA3AF] hover:text-rose-200 hover:bg-rose-500/15 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Add New Link */}
          <div className="space-y-3 pt-3 border-t border-[#26263A]/80">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-medium text-[#D1D5DB]">Add a related title</p>
              <select
                aria-label="Relation type for new link"
                value={selectedRelation}
                onChange={(e) =>
                  setSelectedRelation(normalizeRelatedTitleRelation(e.target.value))
                }
                className="rounded-lg bg-[#0A0A0F] border border-[#26263A] px-2.5 py-1.5 text-xs text-[#E5E2F8] focus:border-[#8B5CF6] focus:outline-none"
              >
                {RELATED_TITLE_RELATIONS.map((rel) => (
                  <option key={rel} value={rel}>
                    {formatRelatedTitleRelation(rel)}
                  </option>
                ))}
              </select>
            </div>

            <label className="flex items-center gap-2 text-[11px] text-[#9CA3AF] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={addReciprocal}
                onChange={(e) => setAddReciprocal(e.target.checked)}
                className="rounded border-[#3B3B56] bg-[#0A0A0F] accent-[#7C3AED]"
              />
              <span>
                Also add reciprocal link on target title (reverses sequel ↔ prequel)
              </span>
            </label>

            <div className="relative">
              <Search className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search catalog titles..."
                className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] pl-9 pr-3 py-2 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none"
              />
            </div>

            <div className="max-h-56 overflow-y-auto divide-y divide-[#26263A]/60 rounded-xl border border-[#26263A] bg-[#0A0A0F]">
              {loadingPool ? (
                <p className="p-4 text-xs text-[#9CA3AF] text-center">Loading catalog...</p>
              ) : candidates.length === 0 ? (
                <p className="p-4 text-xs text-[#6B7280] text-center">
                  No matching titles found.
                </p>
              ) : (
                candidates.map((cand) => (
                  <div
                    key={cand.id}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[#F5F5F7] truncate">{cand.title}</p>
                      <p className="text-xs text-[#9CA3AF] truncate">
                        {cand.type ? `${cand.type} · ` : ''}
                        {cand.author || 'Unknown author'}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={savingId === cand.id || entries.length >= LIMITS.RELATED_MAX}
                      onClick={() => void handleLink(cand)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-50 rounded-lg transition-colors shrink-0 cursor-pointer"
                    >
                      {savingId === cand.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Plus className="w-3.5 h-3.5" />
                      )}
                      Link
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </Modal>
    </section>
  );
}

interface CharacterGalleryProps {
  title: TitleRecord;
  canEdit: boolean;
  onUpdated: (next: CharacterEntry[]) => void;
}

export function CharacterGallerySection({
  title,
  canEdit,
  onUpdated,
}: CharacterGalleryProps) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const railRef = useRef<HTMLDivElement>(null);

  const [editModalOpen, setEditModalOpen] = useState(false);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [draftChars, setDraftChars] = useState<CharacterEntry[]>([]);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [name, setName] = useState('');
  const [role, setRole] = useState('Main');
  const [description, setDescription] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [failedImages, setFailedImages] = useState<Set<string>>(new Set());

  const scrollRail = (dir: -1 | 1) => {
    railRef.current?.scrollBy({ left: dir * 280, behavior: 'smooth' });
  };

  const resetForm = () => {
    setEditingIndex(null);
    setName('');
    setRole('Main');
    setDescription('');
    setImageUrl('');
  };

  const openEditModal = () => {
    setDraftChars(
      title.characters.map((c) => ({
        name: c.name,
        role: c.role ?? null,
        description: c.description ?? null,
        image_url: c.image_url ?? null,
      })),
    );
    resetForm();
    setEditModalOpen(true);
  };

  const startEditingRow = (index: number) => {
    const target = draftChars[index];
    if (!target) return;
    setEditingIndex(index);
    setName(target.name);
    setRole(target.role ?? 'Main');
    setDescription(target.description ?? '');
    setImageUrl(target.image_url ?? '');
  };

  const handleStageCharacter = (e: FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) return;
    if (imageUrl.trim() && !sanitizeHttpUrl(imageUrl)) {
      showToast('Image URL must start with http:// or https://.', 'error');
      return;
    }

    const entry: CharacterEntry = {
      name: cleanName.slice(0, 80),
      role: role.trim().slice(0, 40) || null,
      description: description.trim().slice(0, LIMITS.CHARACTER_DESC_MAX) || null,
      image_url: sanitizeHttpUrl(imageUrl),
    };

    if (editingIndex !== null) {
      setDraftChars((prev) =>
        prev.map((item, idx) => (idx === editingIndex ? entry : item)),
      );
    } else {
      if (draftChars.length >= LIMITS.CHARACTERS_MAX) {
        showToast(`Maximum ${LIMITS.CHARACTERS_MAX} characters allowed.`, 'info');
        return;
      }
      setDraftChars((prev) => [...prev, entry]);
    }
    resetForm();
  };

  const handleRemoveDraft = (index: number) => {
    setDraftChars((prev) => prev.filter((_, idx) => idx !== index));
    if (editingIndex === index) {
      resetForm();
    } else if (editingIndex !== null && editingIndex > index) {
      setEditingIndex(editingIndex - 1);
    }
  };

  const handleSaveAllCharacters = async () => {
    setSaving(true);
    try {
      const cleanList = draftChars.slice(0, LIMITS.CHARACTERS_MAX).map((c) => ({
        name: c.name.trim().slice(0, 80),
        role: c.role?.trim().slice(0, 40) || null,
        description: c.description?.trim().slice(0, LIMITS.CHARACTER_DESC_MAX) || null,
        image_url: sanitizeHttpUrl(c.image_url),
      }));
      await updateTitleMetadata(title.id, { characters: cleanList });
      onUpdated(cleanList);
      setFailedImages(new Set());
      setEditModalOpen(false);
      showToast(`Saved ${cleanList.length} character${cleanList.length === 1 ? '' : 's'}.`);
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not save characters.'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSuggest = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) {
      showToast('Please sign in to suggest a character.', 'info');
      return;
    }
    if (!user.emailVerified) {
      showToast('Please verify your email address before submitting.', 'error');
      return;
    }
    const cleanName = name.trim();
    if (!cleanName) {
      showToast('Please enter a character name.', 'error');
      return;
    }
    if (imageUrl.trim() && !sanitizeHttpUrl(imageUrl)) {
      showToast('Portrait URL must start with http:// or https://.', 'error');
      return;
    }

    setSaving(true);
    try {
      await createTitleSuggestion({
        title_id: title.id,
        title_name: title.title,
        kind: 'character_suggestion',
        label: `Character: ${cleanName}`,
        character_name: cleanName.slice(0, 80),
        character_role: role.trim().slice(0, 40) || null,
        url: imageUrl.trim() || null,
        notes: notes.trim() || null,
        submitted_by: user.uid,
      });
      setName('');
      setRole('Main');
      setImageUrl('');
      setNotes('');
      setSuggestOpen(false);
      showToast('Character suggestion sent to moderation.');
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not submit character.'), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="space-y-4">
      <SectionHeader
        title="Characters"
        subtitle={
          title.characters.length > 0
            ? `${title.characters.length} listed`
            : 'Cast gallery'
        }
        action={
          <div className="flex items-center gap-2">
            {canEdit && (
              <button
                type="button"
                onClick={openEditModal}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#F5F5F7] glass-surface hover:border-[#8B5CF6]/55 rounded-xl transition-colors cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5 text-[#A78BFA]" />
                Edit Characters
              </button>
            )}
            {title.characters.length > 4 && (
              <div className="hidden sm:flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => scrollRail(-1)}
                  aria-label="Scroll characters left"
                  className="flex h-8 w-8 items-center justify-center rounded-lg glass-surface text-[#9CA3AF] hover:text-[#F5F5F7] cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => scrollRail(1)}
                  aria-label="Scroll characters right"
                  className="flex h-8 w-8 items-center justify-center rounded-lg glass-surface text-[#9CA3AF] hover:text-[#F5F5F7] cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        }
      />

      {title.characters.length === 0 ? (
        <div className="rounded-2xl glass-surface px-5 py-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <p className="text-sm text-[#9CA3AF]">No characters added yet.</p>
          {canEdit && (
            <button
              type="button"
              onClick={openEditModal}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] rounded-xl transition-colors cursor-pointer w-fit"
            >
              <UserPlus className="w-3.5 h-3.5" />
              Add Character
            </button>
          )}
        </div>
      ) : (
        <div
          ref={railRef}
          className="flex gap-3.5 overflow-x-auto pb-2 snap-x snap-mandatory no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0"
        >
          {title.characters.map((char, idx) => {
            const key = `${char.name}_${idx}`;
            const imgValid = Boolean(char.image_url) && !failedImages.has(key);
            const charTheme = getCoverTheme(char.name);
            return (
              <div
                key={key}
                className="w-[156px] sm:w-[176px] shrink-0 snap-start rounded-2xl glass-surface p-3 hover:border-[#8B5CF6]/45 transition-colors flex flex-col"
              >
                <div
                  className={`aspect-square w-full rounded-xl overflow-hidden bg-gradient-to-br ${charTheme.gradient} flex items-center justify-center mb-2.5 border border-white/[0.06]`}
                >
                  {imgValid ? (
                    <img
                      src={char.image_url!}
                      alt={char.name}
                      referrerPolicy="no-referrer"
                      onError={() =>
                        setFailedImages((prev) => new Set(prev).add(key))
                      }
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span className={`text-xl font-semibold ${charTheme.accentText}`}>
                      {getInitials(char.name)}
                    </span>
                  )}
                </div>
                <div className="space-y-1.5 flex-1 flex flex-col">
                  <p className="text-xs font-semibold text-[#F5F5F7] truncate text-center">
                    {char.name}
                  </p>
                  {char.role && (
                    <div className="flex justify-center">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 text-[10px] font-semibold rounded-md border ${getCharacterRoleBadgeClass(char.role)}`}
                      >
                        {char.role}
                      </span>
                    </div>
                  )}
                  {char.description && (
                    <p
                      title={char.description}
                      className="text-[11px] text-[#9CA3AF] leading-snug line-clamp-3 mt-1 text-left"
                    >
                      {char.description}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Modal
        open={editModalOpen}
        onClose={() => {
          if (!saving) setEditModalOpen(false);
        }}
        title="Edit Characters"
      >
        <div className="space-y-5">
          {/* Existing characters list */}
          <div className="space-y-2">
            <p className="text-xs font-medium text-[#D1D5DB] tabular-nums">
              Characters ({draftChars.length} / {LIMITS.CHARACTERS_MAX})
            </p>
            {draftChars.length === 0 ? (
              <p className="text-xs text-[#6B7280] rounded-xl border border-[#26263A] bg-[#0A0A0F]/60 px-3.5 py-3">
                No characters yet. Add one below and click Save Changes.
              </p>
            ) : (
              <div className="max-h-48 overflow-y-auto rounded-xl border border-[#26263A] bg-[#0A0A0F] divide-y divide-[#26263A]/60">
                {draftChars.map((char, idx) => (
                  <div
                    key={`${char.name}-${idx}`}
                    className={`flex items-center justify-between gap-2 px-3 py-2 ${
                      editingIndex === idx ? 'bg-[#7C3AED]/15' : ''
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-medium text-[#F5F5F7] truncate">
                          {char.name}
                        </span>
                        {char.role && (
                          <span
                            className={`inline-flex items-center px-1.5 py-0.5 text-[10px] font-medium rounded border shrink-0 ${getCharacterRoleBadgeClass(char.role)}`}
                          >
                            {char.role}
                          </span>
                        )}
                      </div>
                      {char.description && (
                        <p className="text-[11px] text-[#9CA3AF] truncate mt-0.5">
                          {char.description}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => startEditingRow(idx)}
                        aria-label={`Edit ${char.name}`}
                        className="p-1.5 rounded-lg text-[#9CA3AF] hover:text-[#F5F5F7] hover:bg-white/[0.06] transition-colors cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemoveDraft(idx)}
                        aria-label={`Remove ${char.name}`}
                        className="p-1.5 rounded-lg text-[#9CA3AF] hover:text-rose-200 hover:bg-rose-500/15 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Add / Edit Character form */}
          <form
            onSubmit={handleStageCharacter}
            className="space-y-3 pt-3 border-t border-[#26263A]/80"
          >
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-[#D1D5DB]">
                {editingIndex !== null ? 'Edit character' : 'Add character'}
              </p>
              {editingIndex !== null && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="text-[11px] text-[#A78BFA] hover:text-[#C4B5FD] cursor-pointer"
                >
                  Cancel edit
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                required
                maxLength={80}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Character name *"
                className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none"
              />
              <input
                type="text"
                maxLength={40}
                list="character-role-presets"
                value={role}
                onChange={(e) => setRole(e.target.value)}
                placeholder="Role (Main, Supporting)"
                className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none"
              />
              <datalist id="character-role-presets">
                <option value="Main" />
                <option value="Supporting" />
                <option value="Antagonist" />
              </datalist>
            </div>
            <textarea
              rows={2}
              maxLength={LIMITS.CHARACTER_DESC_MAX}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Short character description (optional)"
              className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none resize-y"
            />
            <input
              type="url"
              maxLength={LIMITS.URL_MAX}
              value={imageUrl}
              onChange={(e) => setImageUrl(e.target.value)}
              placeholder="Portrait image URL (optional)"
              className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none"
            />
            <div className="flex justify-end">
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-[#E5E2F8] bg-[#1C1A30] hover:bg-[#272342] border border-[#7C3AED]/40 rounded-lg transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-[#A78BFA]" />
                {editingIndex !== null ? 'Apply Edit' : 'Add to List'}
              </button>
            </div>
          </form>

          <div className="flex justify-end gap-2 pt-3 border-t border-[#26263A]/80">
            <button
              type="button"
              disabled={saving}
              onClick={() => setEditModalOpen(false)}
              className="px-4 py-2 text-sm text-[#9CA3AF] hover:text-[#F5F5F7] cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveAllCharacters()}
              className="inline-flex items-center gap-1.5 px-5 py-2 text-sm font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-60 rounded-xl transition-colors cursor-pointer"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Save Changes
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        open={suggestOpen}
        onClose={() => setSuggestOpen(false)}
        title="Suggest Character"
      >
        <form onSubmit={handleSuggest} className="space-y-4">
          <p className="text-xs text-[#9CA3AF] leading-relaxed">
            Suggest a character for{' '}
            <span className="text-[#F5F5F7] font-medium">{title.title}</span>. Approved
            entries appear in the character gallery.
          </p>
          <input
            type="text"
            required
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Character name *"
            className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none"
          />
          <input
            type="text"
            maxLength={40}
            value={role}
            onChange={(e) => setRole(e.target.value)}
            placeholder="Role (e.g. Main, Supporting)"
            className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none"
          />
          <input
            type="url"
            maxLength={LIMITS.URL_MAX}
            value={imageUrl}
            onChange={(e) => setImageUrl(e.target.value)}
            placeholder="Portrait image URL (optional)"
            className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none"
          />
          <textarea
            rows={2}
            maxLength={LIMITS.SUGGESTION_NOTES_MAX}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Optional notes for moderator"
            className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none resize-none"
          />
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setSuggestOpen(false)}
              className="px-4 py-2 text-sm text-[#9CA3AF] hover:text-[#F5F5F7] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-60 rounded-xl cursor-pointer"
            >
              {saving ? 'Submitting...' : 'Send for Review'}
            </button>
          </div>
        </form>
      </Modal>
    </section>
  );
}

interface SuggestGenreFixModalProps {
  open: boolean;
  onClose: () => void;
  title: TitleRecord;
}

export function SuggestGenreFixModal({
  open,
  onClose,
  title,
}: SuggestGenreFixModalProps) {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [selected, setSelected] = useState<string[]>([]);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const genreOptions = useMemo(() => {
    const merged = normalizeGenreList([...CANONICAL_GENRES, ...title.genres]);
    return merged.sort((a, b) => a.localeCompare(b));
  }, [title.genres]);

  useEffect(() => {
    if (open) {
      setSelected(normalizeGenreList(title.genres));
      setNotes('');
    }
  }, [open, title.genres]);

  const toggleGenre = (genre: string) => {
    setSelected((prev) => {
      const exists = prev.some((g) => g.toLowerCase() === genre.toLowerCase());
      if (exists) {
        return prev.filter((g) => g.toLowerCase() !== genre.toLowerCase());
      }
      if (prev.length >= LIMITS.GENRES_MAX) {
        showToast(`Maximum ${LIMITS.GENRES_MAX} genres per title.`, 'info');
        return prev;
      }
      return [...prev, genre];
    });
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) {
      showToast('Please sign in to suggest a genre fix.', 'info');
      return;
    }
    if (!user.emailVerified) {
      showToast('Please verify your email address before submitting.', 'error');
      return;
    }

    const cleanGenres = normalizeGenreList(selected);
    const labelText =
      cleanGenres.length > 0
        ? `Genres → ${cleanGenres.join(', ')}`.slice(0, LIMITS.SUGGESTION_LABEL_MAX)
        : 'Genres → Uncategorized ([])';

    setSubmitting(true);
    try {
      await createTitleSuggestion({
        title_id: title.id,
        title_name: title.title,
        kind: 'genres',
        label: labelText,
        suggested_genres: cleanGenres,
        notes: notes.trim() || null,
        submitted_by: user.uid,
      });
      showToast('Genre fix sent to moderation queue.');
      onClose();
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not submit genre fix.'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Suggest genre fix">
      <form onSubmit={handleSubmit} className="space-y-4">
        <p className="text-xs text-[#9CA3AF] leading-relaxed">
          Select the accurate genres for{' '}
          <span className="text-[#F5F5F7] font-medium">{title.title}</span>. Approved
          suggestions replace the title&apos;s current genres. Leave all unchecked to mark
          it Uncategorized.
        </p>

        <div className="flex items-center justify-between text-xs text-[#9CA3AF]">
          <span className="tabular-nums">
            {selected.length} selected
            {selected.length === 0 ? ' (Uncategorized)' : ''}
          </span>
          {selected.length > 0 && (
            <button
              type="button"
              onClick={() => setSelected([])}
              className="text-[#A78BFA] hover:text-[#C4B5FD] cursor-pointer"
            >
              Clear all
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-64 overflow-y-auto pr-1">
          {genreOptions.map((genre) => {
            const checked = selected.some(
              (g) => g.toLowerCase() === genre.toLowerCase(),
            );
            return (
              <label
                key={genre}
                className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs cursor-pointer transition-colors ${
                  checked
                    ? 'bg-[#7C3AED]/20 border-[#8B5CF6]/70 text-[#F5F5F7]'
                    : 'bg-[#0A0A0F]/80 border-[#26263A] text-[#D1D5DB] hover:border-[#7C3AED]/45'
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleGenre(genre)}
                  className="rounded border-[#3B3B56] bg-[#0A0A0F] accent-[#7C3AED]"
                />
                <span className="truncate">{genre}</span>
              </label>
            );
          })}
        </div>

        <textarea
          rows={2}
          maxLength={LIMITS.SUGGESTION_NOTES_MAX}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Optional context for moderator (e.g. 'Romance slice of life, no action')"
          className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none resize-none"
        />

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm text-[#9CA3AF] hover:text-[#F5F5F7] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-5 py-2 text-sm font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-60 rounded-xl transition-colors cursor-pointer"
          >
            {submitting ? 'Submitting...' : 'Send for Review'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

interface SuggestHiatusModalProps {
  open: boolean;
  onClose: () => void;
  title: TitleRecord;
}

export function SuggestHiatusModal({
  open,
  onClose,
  title,
}: SuggestHiatusModalProps) {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [reason, setReason] = useState('');
  const [startDate, setStartDate] = useState('');
  const [expectedReturn, setExpectedReturn] = useState('');
  const [delayNote, setDelayNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setReason(title.hiatusReason ?? '');
      setStartDate(title.hiatusStartDate ?? '');
      setExpectedReturn(title.expectedReturnDate ?? '');
      setDelayNote(title.delayNote ?? '');
    }
  }, [open, title.hiatusReason, title.hiatusStartDate, title.expectedReturnDate, title.delayNote]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) {
      showToast('Please sign in to submit a hiatus or delay report.', 'info');
      return;
    }
    if (!user.emailVerified) {
      showToast('Please verify your email address before submitting.', 'error');
      return;
    }
    if (!reason.trim() && !delayNote.trim() && !expectedReturn.trim()) {
      showToast('Please provide a reason, expected return, or delay note.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      await createTitleSuggestion({
        title_id: title.id,
        title_name: title.title,
        kind: 'hiatus',
        label: 'Hiatus / Delay report',
        hiatus_reason: reason.trim() || null,
        hiatus_start_date: startDate.trim() || null,
        expected_return_date: expectedReturn.trim() || null,
        delay_note: delayNote.trim() || null,
        submitted_by: user.uid,
      });
      showToast('Hiatus report sent to moderation queue.');
      onClose();
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not submit hiatus report.'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Report hiatus / delay">
      <form onSubmit={handleSubmit} className="space-y-4">
        <p className="text-xs text-[#9CA3AF] leading-relaxed">
          Report hiatus or schedule delay details for{' '}
          <span className="text-[#F5F5F7] font-medium">{title.title}</span>. Approving sets
          the title&apos;s status to Hiatus and displays these details on its page.
        </p>

        <div className="space-y-1.5">
          <label htmlFor="hiatus-reason" className="block text-xs font-medium text-[#9CA3AF]">
            Reason (optional)
          </label>
          <input
            id="hiatus-reason"
            type="text"
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Author health break, season finale hiatus"
            className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label htmlFor="hiatus-start" className="block text-xs font-medium text-[#9CA3AF]">
              Start Date (optional)
            </label>
            <input
              id="hiatus-start"
              type="text"
              maxLength={40}
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              placeholder="e.g. 2026-10-01 or Oct 2026"
              className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none"
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="hiatus-return" className="block text-xs font-medium text-[#9CA3AF]">
              Expected Return (optional)
            </label>
            <input
              id="hiatus-return"
              type="text"
              maxLength={40}
              value={expectedReturn}
              onChange={(e) => setExpectedReturn(e.target.value)}
              placeholder="e.g. Q2 2027 or TBD"
              className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="hiatus-delay-note" className="block text-xs font-medium text-[#9CA3AF]">
            Delay Note / Source (optional)
          </label>
          <textarea
            id="hiatus-delay-note"
            rows={3}
            maxLength={500}
            value={delayNote}
            onChange={(e) => setDelayNote(e.target.value)}
            placeholder="Any publisher announcement or extra context..."
            className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#8B5CF6] focus:outline-none resize-none"
          />
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm text-[#9CA3AF] hover:text-[#F5F5F7] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-5 py-2 text-sm font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-60 rounded-xl transition-colors cursor-pointer"
          >
            {submitting ? 'Submitting...' : 'Send for Review'}
          </button>
        </div>
      </form>
    </Modal>
  );
}


