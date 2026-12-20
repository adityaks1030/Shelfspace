import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Check, Pencil, X } from 'lucide-react';
import { MotionPage } from '../components/MotionPage';
import { CoverImage } from '../components/CoverImage';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { listUserLibrary, updateProfile } from '../lib/data';
import { extractFriendlyError } from '../lib/firebase';
import {
  getInitials,
  LIMITS,
  type LibraryEntryRecord,
} from '../types/readspace';

export function ProfilePage() {
  const { user, profile, setProfileLocal } = useAuth();
  const { showToast } = useToast();

  const [entries, setEntries] = useState<LibraryEntryRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [avatarFailed, setAvatarFailed] = useState(false);

  const [editing, setEditing] = useState(false);
  const [usernameDraft, setUsernameDraft] = useState('');
  const [bioDraft, setBioDraft] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (profile) {
      setUsernameDraft(profile.username);
      setBioDraft(profile.bio ?? '');
    }
  }, [profile]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    setLoading(true);
    listUserLibrary(user.uid)
      .then((rows) => {
        if (active) setEntries(rows);
      })
      .catch((err) => {
        showToast(extractFriendlyError(err, 'Could not load reading stats.'), 'error');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user, showToast]);

  const stats = useMemo(() => {
    const totalInLibrary = entries.length;
    const completed = entries.filter((e) => e.reading_status === 'Completed');
    const totalChapters = entries.reduce((sum, e) => sum + e.current_chapter, 0);
    return {
      totalInLibrary,
      completedCount: completed.length,
      totalChapters,
      recentlyCompleted: completed.slice(0, 5),
    };
  }, [entries]);

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !profile) return;
    if (!user.emailVerified) {
      showToast('Please verify your email address before editing your profile.', 'error');
      return;
    }
    const cleanName = usernameDraft.trim();
    if (!cleanName) {
      showToast('Username cannot be empty.', 'error');
      return;
    }
    setSaving(true);
    try {
      await updateProfile(user.uid, {
        username: cleanName,
        bio: bioDraft.trim() || null,
      });
      setProfileLocal({
        ...profile,
        username: cleanName,
        bio: bioDraft.trim() || null,
      });
      setEditing(false);
      showToast('Profile saved.');
    } catch (err) {
      showToast(extractFriendlyError(err, 'Failed to save profile.'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const displayName = profile?.username || 'Reader';
  const showAvatarImg = Boolean(profile?.avatar_url) && !avatarFailed;

  return (
    <MotionPage className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 space-y-10">
      {/* Header Card */}
      <section className="rounded-2xl bg-[#14141F] border border-[#26263A] p-6 sm:p-8">
        <div className="flex flex-col sm:flex-row sm:items-start gap-6">
          <div className="h-20 w-20 rounded-full overflow-hidden shrink-0 bg-gradient-to-br from-[#7C3AED] to-[#312E81] flex items-center justify-center text-2xl font-semibold text-white border border-[#26263A]">
            {showAvatarImg ? (
              <img
                src={profile!.avatar_url!}
                alt={displayName}
                referrerPolicy="no-referrer"
                onError={() => setAvatarFailed(true)}
                className="h-full w-full object-cover"
              />
            ) : (
              <span>{getInitials(displayName)}</span>
            )}
          </div>

          <div className="flex-1 min-w-0">
            {editing ? (
              <form onSubmit={handleSaveProfile} className="space-y-4 max-w-md">
                <div>
                  <label
                    htmlFor="profile-username"
                    className="block text-xs font-medium text-[#9CA3AF] mb-1"
                  >
                    Username
                  </label>
                  <input
                    id="profile-username"
                    type="text"
                    required
                    maxLength={LIMITS.USERNAME_MAX}
                    value={usernameDraft}
                    onChange={(e) => setUsernameDraft(e.target.value)}
                    className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2 text-sm text-[#F5F5F7] focus:border-[#7C3AED] focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="profile-bio"
                    className="block text-xs font-medium text-[#9CA3AF] mb-1"
                  >
                    Bio
                  </label>
                  <textarea
                    id="profile-bio"
                    rows={3}
                    maxLength={LIMITS.BIO_MAX}
                    value={bioDraft}
                    onChange={(e) => setBioDraft(e.target.value)}
                    placeholder="What genres do you enjoy?"
                    className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#7C3AED] focus:outline-none resize-none"
                  />
                </div>
                <div className="flex items-center gap-2.5">
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-60 rounded-xl transition-colors cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    {saving ? 'Saving...' : 'Save'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditing(false);
                      setUsernameDraft(profile?.username || '');
                      setBioDraft(profile?.bio || '');
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#9CA3AF] hover:text-[#F5F5F7] rounded-xl transition-colors cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h1 className="text-2xl font-semibold tracking-tight text-[#F5F5F7] truncate">
                    {displayName}
                  </h1>
                  <button
                    type="button"
                    onClick={() => setEditing(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-[#F5F5F7] bg-[#0A0A0F] hover:bg-[#1B1B29] border border-[#26263A] rounded-xl transition-colors cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5 text-[#9CA3AF]" />
                    Edit Profile
                  </button>
                </div>
                <p className="text-sm text-[#9CA3AF] mt-2 max-w-[60ch] leading-relaxed">
                  {profile?.bio || 'No bio yet. Add a short note about what you read.'}
                </p>
              </>
            )}
          </div>
        </div>
      </section>

      {/* Stats Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4 sm:gap-5">
        <div className="rounded-2xl bg-[#14141F] border border-[#26263A] p-6">
          <p className="text-xs font-medium text-[#9CA3AF]">In Library</p>
          <p className="text-3xl font-semibold tracking-tight text-[#F5F5F7] mt-2 font-mono tabular-nums">
            {loading ? '—' : stats.totalInLibrary}
          </p>
        </div>
        <div className="rounded-2xl bg-[#14141F] border border-[#26263A] p-6">
          <p className="text-xs font-medium text-[#9CA3AF]">Completed</p>
          <p className="text-3xl font-semibold tracking-tight text-[#22C55E] mt-2 font-mono tabular-nums">
            {loading ? '—' : stats.completedCount}
          </p>
        </div>
        <div className="rounded-2xl bg-[#14141F] border border-[#26263A] p-6">
          <p className="text-xs font-medium text-[#9CA3AF]">Chapters Read</p>
          <p className="text-3xl font-semibold tracking-tight text-[#F5F5F7] mt-2 font-mono tabular-nums">
            {loading ? '—' : stats.totalChapters.toLocaleString()}
          </p>
        </div>
      </section>

      {/* Recently Completed Shelf */}
      {stats.recentlyCompleted.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold text-[#F5F5F7]">
              Recently Completed
            </h2>
            <Link
              to="/library"
              className="text-xs font-medium text-[#8B5CF6] hover:text-[#A78BFA] transition-colors"
            >
              View Library
            </Link>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-4">
            {stats.recentlyCompleted.map((item) => (
              <Link
                key={item.id}
                to={`/titles/${item.title_id}`}
                className="group block rounded-2xl bg-[#14141F] border border-[#26263A] overflow-hidden hover:border-[#7C3AED]/50 transition-colors"
              >
                <CoverImage
                  src={item.title_cover_url}
                  title={item.title_name}
                  imgClassName="transition-transform duration-300 group-hover:scale-[1.03]"
                />
                <div className="p-3">
                  <p className="text-xs font-medium text-[#F5F5F7] line-clamp-1">
                    {item.title_name}
                  </p>
                  <p className="text-[11px] font-mono tabular-nums text-[#9CA3AF] mt-0.5">
                    {item.current_chapter} ch
                  </p>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}
    </MotionPage>
  );
}
