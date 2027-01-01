import { useState } from 'react';
import { CheckCircle2, Loader2, ShieldCheck, Sparkles, Trash2 } from 'lucide-react';
import { doc, writeBatch } from 'firebase/firestore';
import { SectionHeader } from './SectionHeader';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { getTotalTitlesCount, listAllRemainingTitles } from '../lib/data';
import { db, extractFriendlyError, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  ADMIN_EMAIL,
  type PublicationStatus,
  type TitleRecord,
  type TitleType,
} from '../types/readspace';

interface FixSpec {
  matchTitle: string;
  existingCanonical?: string;
  newTitle: string;
  author?: string;
  type: TitleType;
  status: PublicationStatus;
  genres: string[];
  world_rating: number;
  world_rating_source: string;
}

const BROKEN_TITLE_FIXES: FixSpec[] = [
  {
    matchTitle: 'Player Who Returned 10',
    newTitle: 'Player Who Returned 10,000 Years Later',
    type: 'manhwa',
    status: 'Ongoing',
    genres: ['Action', 'Fantasy', 'System'],
    world_rating: 8.0,
    world_rating_source: 'MAL',
  },
  {
    matchTitle: "So I'm a Spider",
    newTitle: "So I'm a Spider, So What?",
    type: 'manga',
    status: 'Ongoing',
    genres: ['Fantasy', 'Isekai', 'Action'],
    world_rating: 8.0,
    world_rating_source: 'MAL',
  },
  {
    matchTitle: 'Cry',
    existingCanonical: 'Cry or Better Yet Beg',
    newTitle: 'Cry, or Better Yet, Beg',
    type: 'manhwa',
    status: 'Ongoing',
    genres: ['Romance', 'Drama', 'Historical'],
    world_rating: 8.4,
    world_rating_source: 'MAL',
  },
  {
    matchTitle: 'Farewell',
    newTitle: 'Farewell, My Dear Cramer',
    type: 'manga',
    status: 'Completed',
    genres: ['Sports', 'Drama', 'Soccer'],
    world_rating: 8.1,
    world_rating_source: 'MAL',
  },
  {
    matchTitle: 'Myst',
    existingCanonical: 'Myst Might Mayhem',
    newTitle: 'Myst, Might, Mayhem',
    type: 'manhwa',
    status: 'Ongoing',
    genres: ['Action', 'Martial Arts', 'Historical'],
    world_rating: 8.5,
    world_rating_source: 'MAL',
  },
  {
    matchTitle: 'Oversummoned',
    newTitle: 'Oversummoned, Overpowered, and Over It!',
    type: 'manhwa',
    status: 'Ongoing',
    genres: ['Fantasy', 'Action', 'Comedy'],
    world_rating: 7.8,
    world_rating_source: 'MAL',
  },
  {
    matchTitle: 'Sweet Romance',
    newTitle: 'Sweet Romance, Spicy Roommates',
    type: 'manhwa',
    status: 'Ongoing',
    genres: ['Romance', 'Comedy', 'Drama'],
    world_rating: 7.9,
    world_rating_source: 'MAL',
  },
  {
    matchTitle: 'Mikadono Sanshimai wa Angai',
    newTitle: 'Mikadono Sanshimai wa Angai, Choroi',
    type: 'manga',
    status: 'Ongoing',
    genres: ['Comedy', 'Romance', 'School'],
    world_rating: 8.0,
    world_rating_source: 'MAL',
  },
  {
    matchTitle: 'Fire Force:Atsushi Ohkubo',
    existingCanonical: 'Fire Force',
    newTitle: 'Fire Force',
    author: 'Atsushi Ohkubo',
    type: 'manga',
    status: 'Completed',
    genres: ['Action', 'Fantasy', 'Firefighters'],
    world_rating: 8.1,
    world_rating_source: 'MAL',
  },
];

const DUPLICATE_PAIRS: Array<{ remove: string; keep: string }> = [
  { remove: 'HxH', keep: 'Hunter x Hunter' },
  { remove: 'Sousou no Frieren', keep: "Frieren: Beyond Journey's End" },
  { remove: 'Steel Ball Run', keep: "JoJo's Bizarre Adventure: Steel Ball Run" },
  { remove: 'Houseki no Kuni', keep: 'Land of the Lustrous' },
  { remove: 'Dungeon Meshi', keep: 'Delicious in Dungeon' },
  { remove: 'Mahoutsukai no Yome', keep: "The Ancient Magus' Bride" },
  { remove: 'Kusuriya no Hitorigoto', keep: 'The Apothecary Diaries' },
  { remove: 'Omniscient Reader', keep: "Omniscient Reader's Viewpoint" },
  { remove: "The Lout of Count's Family", keep: "Trash of the Count's Family" },
  { remove: 'Roxana', keep: "The Way to Protect the Female Lead's Older Brother" },
  {
    remove: "The Way to Protect the Female Lead's Older Brother: Roxana",
    keep: "The Way to Protect the Female Lead's Older Brother",
  },
  {
    remove: 'The Villainess Reverses the Hourglass',
    keep: 'The Villainess Turns the Hourglass',
  },
  { remove: 'Kaze ga Tsuyoku Fuiteiru', keep: 'Run with the Wind' },
  { remove: 'Ao Haru Ride', keep: 'Blue Spring Ride' },
  { remove: 'Teppuu', keep: 'Teppu' },
  { remove: "The Dragon's Son Changsik", keep: "Dragon's Son Changsik" },
  { remove: 'The Fantasie of a Stepmother', keep: "A Stepmother's Marchen" },
  {
    remove: 'Girl from the Other Side: Siuil a Run',
    keep: 'The Girl From the Other Side',
  },
  {
    remove: 'The Journey of Elaina',
    keep: 'Wandering Witch: The Journey of Elaina',
  },
  { remove: 'Ookiku Furikabutte', keep: 'Big Windup!' },
  { remove: 'Case Closed (Detective Conan)', keep: 'Detective Conan' },
  { remove: 'KochiKame: Tokyo Beat Cops', keep: 'KochiKame' },
  {
    remove: 'The Rising of the Shield Hero (Novel)',
    keep: 'The Rising of the Shield Hero',
  },
  {
    remove: "The Reason Why Raeliana Ended Up at the Duke's Mansion",
    keep: "Why Raeliana Ended Up at the Duke's Mansion",
  },
  { remove: 'Shadow Star', keep: 'Narutaru' },
];

interface CleanupPlan {
  renames: Array<{ doc: TitleRecord; spec: FixSpec }>;
  mergeUpdates: Array<{ deleteDoc: TitleRecord; updateDoc: TitleRecord; spec: FixSpec }>;
  deletes: Array<{ doc: TitleRecord; keptTitle: string }>;
  totalBefore: number;
}

function norm(value: string): string {
  return value.trim().toLowerCase();
}

export function CatalogCleanupCard({ onDone }: { onDone?: () => void }) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const isAdmin = Boolean(user?.emailVerified && user.email === ADMIN_EMAIL);

  const [scanning, setScanning] = useState(false);
  const [applying, setApplying] = useState(false);
  const [plan, setPlan] = useState<CleanupPlan | null>(null);
  const [report, setReport] = useState<{
    renamed: number;
    deleted: number;
    totalAfter: number;
  } | null>(null);

  const handleScan = async () => {
    setScanning(true);
    setReport(null);
    try {
      const { items } = await listAllRemainingTitles(null, 250);
      const byLower = new Map<string, TitleRecord[]>();
      for (const item of items) {
        const key = norm(item.title);
        if (!byLower.has(key)) byLower.set(key, []);
        byLower.get(key)!.push(item);
      }

      const renames: CleanupPlan['renames'] = [];
      const mergeUpdates: CleanupPlan['mergeUpdates'] = [];
      const queuedDeleteIds = new Set<string>();

      for (const spec of BROKEN_TITLE_FIXES) {
        const badMatches = byLower.get(norm(spec.matchTitle)) ?? [];
        if (badMatches.length === 0) continue;

        const canonicalKey = spec.existingCanonical
          ? norm(spec.existingCanonical)
          : norm(spec.newTitle);
        const canonicalMatches = byLower.get(canonicalKey) ?? [];

        if (canonicalMatches.length > 0 && canonicalMatches[0].id !== badMatches[0].id) {
          // Canonical entry already exists: update canonical cleanly and delete broken duplicate(s)
          mergeUpdates.push({
            deleteDoc: badMatches[0],
            updateDoc: canonicalMatches[0],
            spec,
          });
          for (const extra of badMatches) {
            queuedDeleteIds.add(extra.id);
          }
        } else {
          // Rename broken doc directly in place
          renames.push({ doc: badMatches[0], spec });
          for (const extra of badMatches.slice(1)) {
            queuedDeleteIds.add(extra.id);
          }
        }
      }

      const deletes: CleanupPlan['deletes'] = [];
      for (const pair of DUPLICATE_PAIRS) {
        const keepList = byLower.get(norm(pair.keep)) ?? [];
        if (keepList.length === 0) continue;
        const removeList = byLower.get(norm(pair.remove)) ?? [];
        for (const dup of removeList) {
          if (dup.id === keepList[0].id || queuedDeleteIds.has(dup.id)) continue;
          queuedDeleteIds.add(dup.id);
          deletes.push({ doc: dup, keptTitle: keepList[0].title });
        }
      }

      setPlan({ renames, mergeUpdates, deletes, totalBefore: items.length });
      const totalChanges = renames.length + mergeUpdates.length + deletes.length;
      showToast(
        totalChanges > 0
          ? `Found ${renames.length + mergeUpdates.length} fix(es) and ${deletes.length + mergeUpdates.length} duplicate(s) to remove.`
          : 'No corrupted or duplicate titles remain.',
        'info',
      );
    } catch (err) {
      showToast(extractFriendlyError(err, 'Could not scan titles.'), 'error');
    } finally {
      setScanning(false);
    }
  };

  const handleApply = async () => {
    if (!isAdmin) {
      showToast('Verified moderator account required.', 'error');
      return;
    }
    if (!plan) return;

    const ops: Array<
      | { kind: 'update'; id: string; payload: Record<string, unknown> }
      | { kind: 'delete'; id: string }
    > = [];

    for (const r of plan.renames) {
      const payload: Record<string, unknown> = {
        title: r.spec.newTitle,
        title_lower: r.spec.newTitle.toLowerCase(),
        type: r.spec.type,
        status: r.spec.status,
        genres: r.spec.genres,
        world_rating: r.spec.world_rating,
        world_rating_source: r.spec.world_rating_source,
      };
      if (r.spec.author) {
        payload.author = r.spec.author;
        payload.author_lower = r.spec.author.toLowerCase();
      }
      ops.push({ kind: 'update', id: r.doc.id, payload });
    }

    for (const m of plan.mergeUpdates) {
      const payload: Record<string, unknown> = {
        title: m.spec.newTitle,
        title_lower: m.spec.newTitle.toLowerCase(),
        type: m.spec.type,
        status: m.spec.status,
        genres: m.spec.genres,
        world_rating: m.spec.world_rating,
        world_rating_source: m.spec.world_rating_source,
      };
      if (m.spec.author) {
        payload.author = m.spec.author;
        payload.author_lower = m.spec.author.toLowerCase();
      }
      ops.push({ kind: 'update', id: m.updateDoc.id, payload });
      ops.push({ kind: 'delete', id: m.deleteDoc.id });
    }

    for (const d of plan.deletes) {
      ops.push({ kind: 'delete', id: d.doc.id });
    }

    if (ops.length === 0) return;

    setApplying(true);
    try {
      let renamedCount = 0;
      let deletedCount = 0;
      const chunkSize = 40;
      for (let i = 0; i < ops.length; i += chunkSize) {
        const chunk = ops.slice(i, i + chunkSize);
        const batch = writeBatch(db);
        for (const op of chunk) {
          if (op.kind === 'update') {
            batch.update(doc(db, 'titles', op.id), op.payload);
            renamedCount += 1;
          } else {
            batch.delete(doc(db, 'titles', op.id));
            deletedCount += 1;
          }
        }
        try {
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, 'titles');
        }
      }

      const totalAfter = await getTotalTitlesCount();
      setReport({ renamed: renamedCount, deleted: deletedCount, totalAfter });
      setPlan(null);
      showToast(
        `Renamed/updated ${renamedCount}, deleted ${deletedCount} duplicates. Total: ${totalAfter}.`,
      );
      onDone?.();
    } catch (err) {
      showToast(extractFriendlyError(err, 'Cleanup failed.'), 'error');
    } finally {
      setApplying(false);
    }
  };

  return (
    <section className="rounded-2xl glass-surface p-5 sm:p-6 space-y-4">
      <SectionHeader
        title="One-Time Corrupt Title & Duplicate Cleanup"
        subtitle="Fixes the 9 comma-truncated/malformed titles and removes the 25 alternate-name duplicates (keeps canonical English entries and preserves existing World & Shelfspace ratings)."
        action={
          <button
            type="button"
            disabled={scanning || applying}
            onClick={() => void handleScan()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-50 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
          >
            {scanning ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            Preview Cleanup Plan
          </button>
        }
      />

      {!isAdmin && (
        <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-4 py-3 flex items-start gap-2.5 text-xs text-amber-200">
          <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
          <span>Sign in with the verified moderator account to apply this cleanup.</span>
        </div>
      )}

      {plan && (
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-xl bg-[#0A0A0F]/80 border border-[#26263A] px-3.5 py-2.5">
              <p className="text-[#9CA3AF]">Current Total</p>
              <p className="text-base font-semibold text-[#F5F5F7] tabular-nums">
                {plan.totalBefore}
              </p>
            </div>
            <div className="rounded-xl bg-[#0A0A0F]/80 border border-[#26263A] px-3.5 py-2.5">
              <p className="text-[#9CA3AF]">Rename / Fix</p>
              <p className="text-base font-semibold text-[#C4B5FD] tabular-nums">
                {plan.renames.length + plan.mergeUpdates.length}
              </p>
            </div>
            <div className="rounded-xl bg-[#0A0A0F]/80 border border-[#26263A] px-3.5 py-2.5">
              <p className="text-[#9CA3AF]">Delete Duplicates</p>
              <p className="text-base font-semibold text-rose-300 tabular-nums">
                {plan.deletes.length + plan.mergeUpdates.length}
              </p>
            </div>
            <div className="rounded-xl bg-[#0A0A0F]/80 border border-[#26263A] px-3.5 py-2.5">
              <p className="text-[#9CA3AF]">Final Total</p>
              <p className="text-base font-semibold text-[#4ADE80] tabular-nums">
                {plan.totalBefore - (plan.deletes.length + plan.mergeUpdates.length)}
              </p>
            </div>
          </div>

          {plan.renames.length + plan.mergeUpdates.length + plan.deletes.length === 0 ? (
            <div className="flex items-center gap-2 text-[#4ADE80]">
              <CheckCircle2 className="w-4 h-4" />
              <span>Catalog is already clean — nothing left to rename or delete.</span>
            </div>
          ) : (
            <div className="rounded-xl border border-[#26263A] bg-[#0A0A0F]/75 overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[#26263A]">
                <span className="text-[#F5F5F7] font-medium">
                  Verified Cleanup Actions
                </span>
                <button
                  type="button"
                  disabled={applying || !isAdmin}
                  onClick={() => void handleApply()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-[#22C55E] hover:bg-[#16A34A] disabled:opacity-50 rounded-lg cursor-pointer"
                >
                  {applying ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5" />
                  )}
                  {applying ? 'Applying...' : 'Run One-Time Cleanup'}
                </button>
              </div>
              <div className="max-h-72 overflow-y-auto divide-y divide-[#26263A]/60 px-4">
                {plan.renames.map((r) => (
                  <div key={r.doc.id} className="py-2 flex flex-wrap gap-x-2">
                    <span className="text-[#C4B5FD] font-medium">Rename:</span>
                    <span className="text-[#9CA3AF]">&ldquo;{r.doc.title}&rdquo;</span>
                    <span className="text-[#6B7280]">→</span>
                    <span className="text-[#F5F5F7]">&ldquo;{r.spec.newTitle}&rdquo;</span>
                    <span className="text-[#6B7280]">
                      ({r.spec.type}, {r.spec.world_rating.toFixed(1)} {r.spec.world_rating_source})
                    </span>
                  </div>
                ))}
                {plan.mergeUpdates.map((m) => (
                  <div key={m.deleteDoc.id} className="py-2 flex flex-wrap gap-x-2">
                    <span className="text-amber-300 font-medium">Merge &amp; Delete:</span>
                    <span className="text-[#9CA3AF]">&ldquo;{m.deleteDoc.title}&rdquo;</span>
                    <span className="text-[#6B7280]">→ update</span>
                    <span className="text-[#F5F5F7]">&ldquo;{m.spec.newTitle}&rdquo;</span>
                  </div>
                ))}
                {plan.deletes.map((d) => (
                  <div key={d.doc.id} className="py-2 flex flex-wrap gap-x-2">
                    <span className="text-rose-300 font-medium">Delete dup:</span>
                    <span className="text-[#9CA3AF]">&ldquo;{d.doc.title}&rdquo;</span>
                    <span className="text-[#6B7280]">(keeping &ldquo;{d.keptTitle}&rdquo;)</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {report && (
        <div className="rounded-xl bg-[#12261E]/60 border border-[#34D399]/25 px-4 py-3 flex items-center gap-2.5 text-xs text-[#4ADE80]">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>
            Renamed/updated {report.renamed} titles, deleted {report.deleted} duplicate
            documents. Total unique titles: <strong>{report.totalAfter}</strong>.
          </span>
        </div>
      )}
    </section>
  );
}
