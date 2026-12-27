import {
  Award,
  BookMarked,
  BookOpen,
  BookText,
  Calendar,
  CalendarCheck,
  CheckCircle2,
  Compass,
  Crown,
  DoorOpen,
  Dumbbell,
  EyeOff,
  FastForward,
  Flag,
  Flame,
  Globe,
  Heart,
  HeartHandshake,
  Layers,
  Library,
  LibraryBig,
  Medal,
  MessageSquare,
  MessageSquareQuote,
  MessagesSquare,
  Moon,
  Mountain,
  PenTool,
  ScrollText,
  Sparkle,
  Sparkles,
  Star,
  Sun,
  Swords,
  ThumbsUp,
  Trophy,
  UserPlus,
  Users,
  Wand2,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import {
  BADGE_CATEGORIES,
  STANDARD_BADGES,
  type BadgeCategory,
  type BadgeRecord,
  type UserBadgeRecord,
} from '../types/readspace';

const ICON_MAP: Record<string, LucideIcon> = {
  Award,
  BookMarked,
  BookOpen,
  BookText,
  Calendar,
  CalendarCheck,
  CheckCircle2,
  Compass,
  Crown,
  DoorOpen,
  Dumbbell,
  EyeOff,
  FastForward,
  Flag,
  Flame,
  Globe,
  Heart,
  HeartHandshake,
  Layers,
  Library,
  LibraryBig,
  Medal,
  MessageSquare,
  MessageSquareQuote,
  MessagesSquare,
  Moon,
  Mountain,
  PenTool,
  ScrollText,
  Sparkle,
  Sparkles,
  Star,
  Sun,
  Swords,
  ThumbsUp,
  Trophy,
  UserPlus,
  Users,
  Wand2,
  Zap,
};

interface BadgesGridProps {
  earnedBadges: UserBadgeRecord[];
  allBadges?: BadgeRecord[];
  showLocked?: boolean;
}

function BadgeTile({
  badge,
  earned,
}: {
  badge: BadgeRecord;
  earned?: UserBadgeRecord;
}) {
  const Icon = ICON_MAP[badge.icon] ?? Award;
  const unlocked = Boolean(earned);
  const tooltip = unlocked
    ? `${badge.description}${earned?.earnedAt ? ` (Earned ${earned.earnedAt.toLocaleDateString()})` : ''}`
    : `${badge.condition} — ${badge.description}`;

  return (
    <div
      title={tooltip}
      className={`group relative rounded-2xl border p-3.5 flex flex-col items-center text-center gap-2 transition-colors ${
        unlocked
          ? 'bg-gradient-to-b from-[#1D1833] to-[#14141F] border-[#7C3AED]/45 hover:border-[#8B5CF6]'
          : 'bg-[#0E0E17] border-[#26263A]/70 opacity-50 hover:opacity-80'
      }`}
    >
      <div
        className={`h-10 w-10 rounded-xl flex items-center justify-center border ${
          unlocked
            ? 'bg-[#7C3AED]/20 border-[#8B5CF6]/45 text-[#C4B5FD]'
            : 'bg-[#14141F] border-[#26263A] text-[#6B7280]'
        }`}
      >
        <Icon className="w-5 h-5" />
      </div>
      <div className="space-y-0.5 min-w-0">
        <p
          className={`text-xs font-semibold leading-tight ${
            unlocked ? 'text-[#F5F5F7]' : 'text-[#9CA3AF]'
          }`}
        >
          {badge.name}
        </p>
        <p className="text-[10px] text-[#9CA3AF] leading-snug line-clamp-2">
          {badge.condition}
        </p>
      </div>
    </div>
  );
}

export function BadgesGrid({
  earnedBadges,
  allBadges = STANDARD_BADGES,
  showLocked = false,
}: BadgesGridProps) {
  const earnedById = new Map(earnedBadges.map((ub) => [ub.badgeId, ub]));

  if (!showLocked) {
    const earnedItems = allBadges.filter((badge) => earnedById.has(badge.id));
    if (earnedItems.length === 0) {
      return (
        <div className="rounded-2xl bg-[#14141F] border border-[#26263A] px-5 py-7 text-center text-xs text-[#9CA3AF]">
          No badges earned yet.
        </div>
      );
    }
    return (
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3">
        {earnedItems.map((badge) => (
          <BadgeTile key={badge.id} badge={badge} earned={earnedById.get(badge.id)} />
        ))}
      </div>
    );
  }

  // Grouped view when showing all badges (earned + locked)
  const fallbackCategoryById = new Map(
    STANDARD_BADGES.map((b) => [b.id, b.category ?? 'Reading & Library']),
  );

  return (
    <div className="space-y-6">
      {BADGE_CATEGORIES.map((category: BadgeCategory) => {
        const group = allBadges.filter(
          (b) => (b.category ?? fallbackCategoryById.get(b.id) ?? 'Reading & Library') === category,
        );
        if (group.length === 0) return null;
        const unlockedCount = group.filter((b) => earnedById.has(b.id)).length;

        return (
          <div key={category} className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9CA3AF]">
                {category}
              </h3>
              <span className="text-[11px] font-mono text-[#9CA3AF] tabular-nums">
                {unlockedCount}/{group.length}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-7 gap-3">
              {group.map((badge) => (
                <BadgeTile key={badge.id} badge={badge} earned={earnedById.get(badge.id)} />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
