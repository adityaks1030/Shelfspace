import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  motion,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
} from 'framer-motion';
import {
  ArrowRight,
  BarChart3,
  BookMarked,
  BookOpen,
  CalendarDays,
  Clapperboard,
  Flame,
  MessageSquareText,
  Sparkles,
  TrendingUp,
  Trophy,
} from 'lucide-react';
import { MotionPage } from '../components/MotionPage';
import { listTitlesPage, listTopWorldRatedTitles } from '../lib/data';
import { formatTitleType, type TitleRecord } from '../types/readspace';

const PREFERRED_SHOWCASE_KEYS = [
  'berserk',
  'solo leveling',
  'frieren',
  'lord of the mysteries',
  'lord of mysteries',
  'shadow slave',
  'jujutsu kaisen',
] as const;

const FEATURES = [
  {
    icon: BookMarked,
    title: 'Personal Library',
    description: 'Currently Reading, Completed, Plan to Read, On Hold, Dropped.',
    accent: 'violet',
  },
  {
    icon: TrendingUp,
    title: 'Chapter Progress',
    description:
      'Animated progress rings and bars across manga, manhwa, manhua, and novels.',
    accent: 'gold',
  },
  {
    icon: Trophy,
    title: 'Challenges & Streaks',
    description: 'Reading runs, leaderboards, and achievement badges.',
    accent: 'gold',
  },
  {
    icon: Clapperboard,
    title: 'Adaptations & Calendar',
    description: 'Track anime/film adaptations and release dates.',
    accent: 'violet',
  },
  {
    icon: BarChart3,
    title: 'Reading Diary & Stats',
    description: 'Daily logs, heatmaps, and yearly summaries.',
    accent: 'violet',
  },
  {
    icon: MessageSquareText,
    title: 'Community Reviews',
    description: 'Spoiler-tagged reviews, dual ratings, and friend activity.',
    accent: 'gold',
  },
] as const;

const FALLBACK_COVERS = [
  {
    title: 'Berserk',
    type: 'Manga',
    status: 'Ongoing',
    gradient: 'from-[#3B1D7A] via-[#1C1638] to-[#0B0916]',
    accent: 'text-[#FDE68A]',
  },
  {
    title: 'Solo Leveling',
    type: 'Manhwa',
    status: 'Completed',
    gradient: 'from-[#1E3A8A] via-[#1B1840] to-[#0A0A16]',
    accent: 'text-[#93C5FD]',
  },
  {
    title: 'Lord of the Mysteries',
    type: 'Novel',
    status: 'Completed',
    gradient: 'from-[#854D0E] via-[#2C1A2A] to-[#0E0A16]',
    accent: 'text-[#FDE68A]',
  },
  {
    title: 'Frieren',
    type: 'Manga',
    status: 'Ongoing',
    gradient: 'from-[#4C1D95] via-[#1F1A3B] to-[#0C0B17]',
    accent: 'text-[#DDD6FE]',
  },
  {
    title: 'Shadow Slave',
    type: 'Novel',
    status: 'Ongoing',
    gradient: 'from-[#6B2D5C] via-[#231533] to-[#0D0A16]',
    accent: 'text-[#FCD34D]',
  },
] as const;

// Desktop 5-card 3D fan geometry (center card stands upright in front)
const FAN_SLOTS = [
  { x: -168, y: 28, rotate: -16, scale: 0.84, z: 10 },
  { x: -92, y: 12, rotate: -8, scale: 0.92, z: 20 },
  { x: 0, y: 0, rotate: 0, scale: 1.0, z: 30 },
  { x: 92, y: 12, rotate: 8, scale: 0.92, z: 20 },
  { x: 168, y: 28, rotate: 16, scale: 0.84, z: 10 },
] as const;

function hasValidCover(item: TitleRecord): boolean {
  return typeof item.cover_url === 'string' && /^https?:\/\//i.test(item.cover_url.trim());
}

function ProgressRing({
  percent,
  color,
  size = 42,
  strokeWidth = 3.5,
}: {
  percent: number;
  color: string;
  size?: number;
  strokeWidth?: number;
}) {
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (percent / 100) * circumference;

  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90 shrink-0">
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke="rgba(255,255,255,0.12)"
        strokeWidth={strokeWidth}
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={offset}
      />
    </svg>
  );
}

function FanCoverCard({
  item,
  fallback,
  index,
  isHovered,
  onHoverStart,
  onHoverEnd,
  reducedMotion,
}: {
  item: TitleRecord | null;
  fallback: (typeof FALLBACK_COVERS)[number];
  index: number;
  isHovered: boolean;
  onHoverStart: () => void;
  onHoverEnd: () => void;
  reducedMotion: boolean | null;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const slot = FAN_SLOTS[index];
  const useRealImage = Boolean(item && hasValidCover(item) && !imgFailed);
  const displayTitle = item?.title ?? fallback.title;
  const displayType = item ? formatTitleType(item.type) : fallback.type;
  const displayStatus = item?.status ?? fallback.status;

  const content = (
    <div
      className={`group relative h-[300px] w-[212px] overflow-hidden rounded-3xl border bg-gradient-to-br ${fallback.gradient} shadow-[0_28px_65px_-20px_rgba(0,0,0,0.92),inset_0_1px_0_rgba(255,255,255,0.14)] transition-all duration-300 ${
        isHovered
          ? 'border-[#FBBF24]/70 shadow-[0_32px_70px_-16px_rgba(124,58,237,0.58),0_0_28px_-6px_rgba(251,191,36,0.35),inset_0_1px_0_rgba(253,230,138,0.35)]'
          : index === 2
            ? 'border-[#A78BFA]/45 shadow-[0_28px_65px_-20px_rgba(124,58,237,0.5),inset_0_1px_0_rgba(255,255,255,0.16)]'
            : 'border-white/[0.14]'
      }`}
    >
      {useRealImage && item ? (
        <img
          src={item.cover_url!}
          alt={displayTitle}
          referrerPolicy="no-referrer"
          loading={index >= 1 && index <= 3 ? 'eager' : 'lazy'}
          onError={() => setImgFailed(true)}
          className="h-full w-full object-cover object-top transition-transform duration-500 ease-out group-hover:scale-105"
        />
      ) : (
        <div className="flex h-full w-full flex-col justify-between p-5">
          <span className="text-[11px] font-medium text-white/70">{displayType}</span>
          <div>
            <BookOpen className={`w-6 h-6 mb-2.5 opacity-80 ${fallback.accent}`} />
            <p className="text-lg font-semibold text-white leading-tight line-clamp-2">
              {displayTitle}
            </p>
            <p className="text-xs text-white/65 mt-1">{displayStatus}</p>
          </div>
        </div>
      )}

      {/* Subtle violet/gold top sheen */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-gradient-to-tr from-[#0A0A0F]/45 via-transparent to-[#FDE68A]/10"
      />

      {/* Inner shadow vignette */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-3xl shadow-[inset_0_-64px_60px_-24px_rgba(10,10,15,0.92)]"
      />

      {/* Hover / Center metadata reveal */}
      {useRealImage && (
        <div
          className={`absolute inset-x-0 bottom-0 p-4 transition-all duration-300 ${
            isHovered || index === 2 ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2'
          }`}
        >
          <p className="text-sm font-semibold text-[#F5F5F7] leading-snug line-clamp-1">
            {displayTitle}
          </p>
          <p className="mt-1 flex items-center gap-1.5 text-[11px] text-[#E5E7EB]/85 tabular-nums">
            <span>{displayType}</span>
            <span aria-hidden="true" className="text-[#A78BFA]/70">·</span>
            <span className="text-[#FDE68A]">{displayStatus}</span>
          </p>
        </div>
      )}
    </div>
  );

  return (
    <motion.div
      initial={
        reducedMotion
          ? { opacity: 0, x: slot.x, y: slot.y }
          : { opacity: 0, x: slot.x * 0.65, y: slot.y + 42, rotate: slot.rotate * 1.2, scale: 0.8 }
      }
      animate={{
        opacity: 1,
        x: slot.x,
        y: isHovered ? slot.y - 22 : slot.y,
        rotate: isHovered ? 0 : slot.rotate,
        scale: isHovered ? 1.07 : slot.scale,
      }}
      transition={{
        duration: 0.55,
        delay: reducedMotion ? 0 : isHovered ? 0 : 0.16 + Math.abs(index - 2) * 0.08,
        ease: [0.16, 1, 0.3, 1],
      }}
      style={{
        zIndex: isHovered ? 50 : slot.z,
        transformOrigin: 'center bottom',
      }}
      onMouseEnter={onHoverStart}
      onMouseLeave={onHoverEnd}
      className="absolute left-1/2 top-1/2 -ml-[106px] -mt-[150px]"
    >
      {item ? (
        <Link
          to={`/titles/${item.id}`}
          aria-label={`View ${displayTitle}`}
          className="block rounded-3xl focus-visible:outline-2 focus-visible:outline-[#FBBF24]"
        >
          {content}
        </Link>
      ) : (
        content
      )}
    </motion.div>
  );
}

function MobileCoverCard({
  item,
  fallback,
  index,
}: {
  item: TitleRecord | null;
  fallback: (typeof FALLBACK_COVERS)[number];
  index: number;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const useRealImage = Boolean(item && hasValidCover(item) && !imgFailed);
  const displayTitle = item?.title ?? fallback.title;
  const displayType = item ? formatTitleType(item.type) : fallback.type;
  const displayStatus = item?.status ?? fallback.status;

  const card = (
    <div
      className={`relative aspect-[3/4] w-[170px] sm:w-[196px] shrink-0 overflow-hidden rounded-3xl border border-white/[0.14] bg-gradient-to-br ${fallback.gradient} shadow-[0_20px_48px_-18px_rgba(0,0,0,0.9),inset_0_1px_0_rgba(255,255,255,0.12)]`}
    >
      {useRealImage && item ? (
        <img
          src={item.cover_url!}
          alt={displayTitle}
          referrerPolicy="no-referrer"
          loading={index < 2 ? 'eager' : 'lazy'}
          onError={() => setImgFailed(true)}
          className="h-full w-full object-cover object-top"
        />
      ) : (
        <div className="flex h-full w-full flex-col justify-between p-4">
          <span className="text-[11px] font-medium text-white/70">{displayType}</span>
          <div>
            <BookOpen className={`w-5 h-5 mb-2 opacity-80 ${fallback.accent}`} />
            <p className="text-sm font-semibold text-white leading-tight line-clamp-2">
              {displayTitle}
            </p>
          </div>
        </div>
      )}
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-t from-[#0A0A0F]/92 via-[#0A0A0F]/20 to-transparent"
      />
      <div className="absolute inset-x-0 bottom-0 p-3.5">
        <p className="text-xs font-semibold text-[#F5F5F7] line-clamp-1">{displayTitle}</p>
        <p className="mt-0.5 flex items-center gap-1.5 text-[10px] text-[#E5E7EB]/80">
          <span>{displayType}</span>
          <span aria-hidden="true">·</span>
          <span className="text-[#FDE68A]">{displayStatus}</span>
        </p>
      </div>
    </div>
  );

  return item ? (
    <Link to={`/titles/${item.id}`} className="snap-center shrink-0 rounded-3xl">
      {card}
    </Link>
  ) : (
    <div className="snap-center shrink-0">{card}</div>
  );
}

export function LandingPage() {
  const reducedMotion = useReducedMotion();
  const [showcaseTitles, setShowcaseTitles] = useState<TitleRecord[]>([]);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const heroStageRef = useRef<HTMLDivElement | null>(null);

  // Mouse-driven 3D parallax for the desktop cover fan (disabled when reducedMotion)
  const mouseX = useMotionValue(0);
  const mouseY = useMotionValue(0);
  const smoothX = useSpring(mouseX, { stiffness: 120, damping: 20, mass: 0.4 });
  const smoothY = useSpring(mouseY, { stiffness: 120, damping: 20, mass: 0.4 });
  const tiltY = useTransform(smoothX, [-0.5, 0.5], [-8, 8]);
  const tiltX = useTransform(smoothY, [-0.5, 0.5], [6, -6]);

  const handleStageMouseMove = (event: MouseEvent<HTMLDivElement>) => {
    if (reducedMotion || !heroStageRef.current) return;
    const rect = heroStageRef.current.getBoundingClientRect();
    const px = (event.clientX - rect.left) / rect.width - 0.5;
    const py = (event.clientY - rect.top) / rect.height - 0.5;
    mouseX.set(px);
    mouseY.set(py);
  };

  const handleStageMouseLeave = () => {
    mouseX.set(0);
    mouseY.set(0);
    setHoveredIdx(null);
  };

  useEffect(() => {
    let active = true;
    const loadShowcase = async () => {
      try {
        const topRated = await listTopWorldRatedTitles(80).catch(() => [] as TitleRecord[]);
        let covered = topRated.filter(hasValidCover);
        if (covered.length < 12) {
          const firstPage = await listTitlesPage(48, null).catch(() => ({
            items: [] as TitleRecord[],
            lastDoc: null,
            hasMore: false,
          }));
          const seen = new Set(covered.map((t) => t.id));
          for (const item of firstPage.items) {
            if (!seen.has(item.id) && hasValidCover(item)) {
              seen.add(item.id);
              covered.push(item);
            }
          }
        }

        // Prefer iconic requested titles first when present with valid covers
        const picked: TitleRecord[] = [];
        const usedIds = new Set<string>();
        for (const needle of PREFERRED_SHOWCASE_KEYS) {
          const match = covered.find(
            (t) =>
              !usedIds.has(t.id) &&
              (t.title_lower === needle || t.title_lower.includes(needle)),
          );
          if (match) {
            usedIds.add(match.id);
            picked.push(match);
          }
          if (picked.length >= 5) break;
        }
        // Fill remaining slots with top covered visual titles
        const remaining = covered.filter((t) => !usedIds.has(t.id) && t.type !== 'novel');
        for (const item of remaining) {
          if (picked.length >= 5) break;
          usedIds.add(item.id);
          picked.push(item);
        }
        if (picked.length < 5) {
          for (const item of covered) {
            if (usedIds.has(item.id)) continue;
            usedIds.add(item.id);
            picked.push(item);
            if (picked.length >= 5) break;
          }
        }

        if (active && picked.length > 0) {
          setShowcaseTitles(picked.slice(0, 5));
        }
      } catch {
        // Fallback gradient cards keep the hero polished
      }
    };
    void loadShowcase();
    return () => {
      active = false;
    };
  }, []);

  // Reorder so the strongest pick sits front-and-center in slot index 2
  const orderedSlots = [0, 1, 2, 3, 4].map((slotIdx) => {
    const mapOrder = [1, 3, 0, 2, 4];
    const titleIdx = mapOrder[slotIdx];
    return {
      item: showcaseTitles[titleIdx] ?? null,
      fallback: FALLBACK_COVERS[slotIdx],
    };
  });

  return (
    <MotionPage className="overflow-x-hidden">
      {/* Full-Viewport Dynamic Layered Hero */}
      <section className="relative min-h-[calc(100svh-4rem)] flex items-center overflow-hidden border-b border-[#8B5CF6]/20 bg-[#07060D]">
        {/* Very soft, masked ambient art-direction backdrop (11% opacity, heavily blurred + dark violet scrim) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-hidden"
          style={{
            maskImage:
              'radial-gradient(ellipse 72% 82% at 74% 48%, rgba(0,0,0,0.95) 0%, rgba(0,0,0,0.35) 55%, transparent 82%)',
            WebkitMaskImage:
              'radial-gradient(ellipse 72% 82% at 74% 48%, rgba(0,0,0,0.95) 0%, rgba(0,0,0,0.35) 55%, transparent 82%)',
          }}
        >
          <img
            src="/assets/aistudio/image_6ee0370a.png"
            alt=""
            className="h-full w-full object-cover object-top opacity-[0.12] blur-xl scale-110 select-none"
          />
        </div>

        {/* Obsidian + deep violet + electric blue-violet mesh glows */}
        <div
          aria-hidden="true"
          className="hero-mesh-a pointer-events-none absolute -top-36 -left-24 h-[540px] w-[540px] rounded-full bg-[#6D28D9]/35 blur-[130px]"
        />
        <div
          aria-hidden="true"
          className="hero-mesh-b pointer-events-none absolute top-[14%] right-[-6%] h-[500px] w-[520px] rounded-full bg-[#F59E0B]/18 blur-[135px]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-36 left-[28%] h-[420px] w-[600px] rounded-full bg-[#2563EB]/16 blur-[140px] hero-radial-glow"
        />

        {/* Animated subtle warm-gold diagonal energy streaks */}
        {!reducedMotion && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
            <motion.div
              animate={{ opacity: [0.08, 0.22, 0.08], x: ['-4%', '4%', '-4%'] }}
              transition={{ duration: 9, repeat: Infinity, ease: 'easeInOut' }}
              className="absolute top-[22%] right-[6%] h-px w-[460px] -rotate-[24deg] bg-gradient-to-r from-transparent via-[#FBBF24] to-transparent blur-[1px]"
            />
            <motion.div
              animate={{ opacity: [0.06, 0.18, 0.06], x: ['3%', '-5%', '3%'] }}
              transition={{ duration: 11, repeat: Infinity, ease: 'easeInOut', delay: 1.5 }}
              className="absolute bottom-[28%] right-[12%] h-px w-[380px] -rotate-[20deg] bg-gradient-to-r from-transparent via-[#A78BFA] to-transparent blur-[1px]"
            />
          </div>
        )}

        {/* Contrast scrim guaranteeing 100% typography readability */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#07060D]/92 via-[#0A0814]/76 to-[#090713]/52"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#07060D]/35 via-transparent to-[#0A0A0F]"
        />

        <div className="relative z-10 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-20 lg:py-24">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-8 items-center">
            {/* Left Column: Typography & Actions */}
            <div className="lg:col-span-6 space-y-6 text-center lg:text-left">
              <motion.div
                initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                className="flex justify-center lg:justify-start"
              >
                <span className="inline-flex items-center gap-2 rounded-full border border-[#FBBF24]/35 bg-[#191326]/80 backdrop-blur-md px-4 py-1.5 text-[11px] font-semibold tracking-[0.14em] text-[#FDE68A]">
                  <Sparkles className="w-3.5 h-3.5 text-[#FBBF24]" />
                  YOUR READING UNIVERSE
                </span>
              </motion.div>

              <motion.h1
                initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 18 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{
                  duration: 0.5,
                  delay: reducedMotion ? 0 : 0.06,
                  ease: [0.16, 1, 0.3, 1],
                }}
                className="font-bold tracking-tight leading-[1.04] text-[#F5F5F7] [text-wrap:balance]"
                style={{ fontSize: 'clamp(2.5rem, 5.2vw, 4.25rem)' }}
              >
                <span className="block">Track every chapter.</span>
                <span className="block mt-1.5 bg-gradient-to-r from-[#C4B5FD] via-[#FDE68A] to-[#F59E0B] bg-clip-text text-transparent">
                  Own your journey.
                </span>
              </motion.h1>

              <motion.p
                initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{
                  duration: 0.48,
                  delay: reducedMotion ? 0 : 0.14,
                  ease: [0.16, 1, 0.3, 1],
                }}
                className="text-base sm:text-lg text-[#C7C9D6] max-w-xl mx-auto lg:mx-0 leading-relaxed"
              >
                Shelfspace records your manga, manhwa, manhua, and novel journey — chapters,
                ratings, streaks, challenges, and adaptations — beautifully in one place.
              </motion.p>

              <motion.div
                initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{
                  duration: 0.45,
                  delay: reducedMotion ? 0 : 0.22,
                  ease: [0.16, 1, 0.3, 1],
                }}
                className="pt-2 flex flex-col sm:flex-row items-center justify-center lg:justify-start gap-3.5"
              >
                <Link
                  to="/signup"
                  className="group w-full sm:w-auto inline-flex items-center justify-center gap-2 px-7 py-3.5 text-sm font-semibold text-white bg-gradient-to-r from-[#7C3AED] via-[#8B5CF6] to-[#D97706] hover:brightness-110 border border-[#FDE68A]/30 rounded-2xl shadow-[0_16px_38px_-12px_rgba(124,58,237,0.75)] transition-all whitespace-nowrap"
                >
                  Start Your Shelf
                  <ArrowRight className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-0.5" />
                </Link>
                <Link
                  to="/browse"
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-7 py-3.5 text-sm font-medium text-[#F5F5F7] bg-[#14141F]/80 hover:bg-[#1E1A33] backdrop-blur-md border border-white/[0.14] hover:border-[#FBBF24]/50 rounded-2xl transition-colors whitespace-nowrap"
                >
                  Explore Titles
                </Link>
              </motion.div>
            </div>

            {/* Right Column: Interactive 3D Tilted Cover Fan (Desktop) */}
            <div className="lg:col-span-6 hidden lg:block">
              <div
                ref={heroStageRef}
                onMouseMove={handleStageMouseMove}
                onMouseLeave={handleStageMouseLeave}
                style={{ perspective: 1200 }}
                className="relative h-[430px] w-full flex items-center justify-center select-none"
              >
                {/* Warm gold + violet aura directly behind the fan */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-10 inset-y-8 rounded-full bg-gradient-to-tr from-[#7C3AED]/30 via-[#4C1D95]/20 to-[#F59E0B]/28 blur-3xl"
                />

                <motion.div
                  style={
                    reducedMotion
                      ? undefined
                      : {
                          rotateX: tiltX,
                          rotateY: tiltY,
                          transformStyle: 'preserve-3d',
                        }
                  }
                  className="relative h-full w-full"
                >
                  {orderedSlots.map((slotData, idx) => (
                    <FanCoverCard
                      key={slotData.item?.id ?? slotData.fallback.title}
                      item={slotData.item}
                      fallback={slotData.fallback}
                      index={idx}
                      isHovered={hoveredIdx === idx}
                      onHoverStart={() => setHoveredIdx(idx)}
                      onHoverEnd={() => setHoveredIdx(null)}
                      reducedMotion={reducedMotion}
                    />
                  ))}
                </motion.div>

                {/* Floating chapter progress ring badge */}
                <motion.div
                  initial={reducedMotion ? { opacity: 0 } : { opacity: 0, x: -12 }}
                  animate={
                    reducedMotion ? { opacity: 1 } : { opacity: 1, x: 0, y: [0, -7, 0] }
                  }
                  transition={
                    reducedMotion
                      ? { duration: 0.3 }
                      : {
                          opacity: { duration: 0.5, delay: 0.5 },
                          x: { duration: 0.5, delay: 0.5 },
                          y: { duration: 6.4, repeat: Infinity, ease: 'easeInOut', delay: 1 },
                        }
                  }
                  className="pointer-events-none absolute top-4 left-0 z-40 flex items-center gap-3 rounded-3xl bg-[#12111E]/90 backdrop-blur-md border border-[#A78BFA]/30 px-4 py-2.5 shadow-[0_20px_44px_-14px_rgba(0,0,0,0.9),inset_0_1px_0_rgba(255,255,255,0.1)]"
                >
                  <div className="relative flex items-center justify-center">
                    <ProgressRing percent={78} color="#22C55E" size={38} />
                    <span className="absolute text-[9px] font-mono font-semibold text-[#F5F5F7] tabular-nums">
                      78%
                    </span>
                  </div>
                  <div className="leading-tight">
                    <p className="text-xs font-semibold text-[#F5F5F7]">Chapter progress</p>
                    <p className="text-[11px] text-[#9CA3AF] font-mono tabular-nums">
                      Ch. 142 / 180
                    </p>
                  </div>
                </motion.div>

                {/* Floating reading streak badge */}
                <motion.div
                  initial={reducedMotion ? { opacity: 0 } : { opacity: 0, x: 12 }}
                  animate={
                    reducedMotion ? { opacity: 1 } : { opacity: 1, x: 0, y: [0, 7, 0] }
                  }
                  transition={
                    reducedMotion
                      ? { duration: 0.3 }
                      : {
                          opacity: { duration: 0.5, delay: 0.58 },
                          x: { duration: 0.5, delay: 0.58 },
                          y: { duration: 7.2, repeat: Infinity, ease: 'easeInOut', delay: 1.3 },
                        }
                  }
                  className="pointer-events-none absolute bottom-5 right-0 z-40 flex items-center gap-3 rounded-3xl bg-[#12111E]/90 backdrop-blur-md border border-[#F59E0B]/35 px-4 py-2.5 shadow-[0_20px_44px_-14px_rgba(0,0,0,0.9),inset_0_1px_0_rgba(253,230,138,0.15)]"
                >
                  <div className="relative flex items-center justify-center">
                    <ProgressRing percent={86} color="#FBBF24" size={38} />
                    <Flame className="w-3.5 h-3.5 text-[#FBBF24] absolute" />
                  </div>
                  <div className="leading-tight">
                    <p className="text-xs font-semibold text-[#F5F5F7]">Reading streak</p>
                    <p className="text-[11px] text-[#FCD34D] font-mono tabular-nums">
                      12 days active
                    </p>
                  </div>
                </motion.div>
              </div>
            </div>

            {/* Mobile / Tablet: Swipeable Cover Row (no horizontal overflow) */}
            <div className="lg:hidden -mx-4 px-4 overflow-x-auto snap-x snap-mandatory no-scrollbar">
              <div className="flex items-stretch gap-3.5 w-max pb-2">
                {orderedSlots.map((slotData, idx) => (
                  <MobileCoverCard
                    key={slotData.item?.id ?? slotData.fallback.title}
                    item={slotData.item}
                    fallback={slotData.fallback}
                    index={idx}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Six Glass Feature Cards */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 sm:py-24">
        <motion.div
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.25 }}
          transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
          className="max-w-2xl mb-12"
        >
          <p className="text-xs font-medium tracking-wide text-[#FCD34D] mb-2">
            Built for readers
          </p>
          <h2 className="text-2xl sm:text-3xl lg:text-4xl font-semibold tracking-tight text-[#F5F5F7] [text-wrap:balance]">
            Everything your shelf deserves
          </h2>
          <p className="text-sm sm:text-base text-[#9CA3AF] mt-3 leading-relaxed">
            Follow every chapter drop, celebrate reading streaks, and connect with readers who love
            the same stories you do.
          </p>
        </motion.div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6">
          {FEATURES.map((feature, idx) => {
            const Icon = feature.icon;
            const isGold = feature.accent === 'gold';
            return (
              <motion.article
                key={feature.title}
                initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.2 }}
                transition={{
                  duration: 0.42,
                  delay: reducedMotion ? 0 : idx * 0.06,
                  ease: [0.16, 1, 0.3, 1],
                }}
                whileHover={reducedMotion ? undefined : { y: -5 }}
                className={`group relative rounded-3xl bg-[#13121F]/78 backdrop-blur-md border border-white/[0.09] p-7 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] transition-all duration-300 ${
                  isGold
                    ? 'hover:border-[#F59E0B]/50 hover:shadow-[0_20px_48px_-16px_rgba(245,158,11,0.22),inset_0_1px_0_rgba(253,230,138,0.16)]'
                    : 'hover:border-[#8B5CF6]/55 hover:shadow-[0_20px_48px_-16px_rgba(124,58,237,0.32),inset_0_1px_0_rgba(196,181,253,0.18)]'
                }`}
              >
                <div className="flex items-center justify-between mb-5">
                  <div
                    className={`flex h-11 w-11 items-center justify-center rounded-2xl border transition-transform duration-300 group-hover:scale-105 ${
                      isGold
                        ? 'bg-[#F59E0B]/12 border-[#F59E0B]/25 text-[#FBBF24]'
                        : 'bg-[#7C3AED]/15 border-[#8B5CF6]/25 text-[#A78BFA]'
                    }`}
                  >
                    <Icon className="w-5 h-5" strokeWidth={1.75} />
                  </div>
                  {feature.title === 'Chapter Progress' && (
                    <ProgressRing percent={74} color="#FBBF24" size={30} strokeWidth={3} />
                  )}
                </div>
                <h3 className="text-base font-semibold text-[#F5F5F7] mb-2">
                  {feature.title}
                </h3>
                <p className="text-sm text-[#9CA3AF] leading-relaxed">
                  {feature.description}
                </p>
                {feature.title === 'Chapter Progress' && (
                  <div className="mt-4 h-1.5 w-full rounded-full bg-white/[0.07] overflow-hidden">
                    <motion.div
                      initial={reducedMotion ? { scaleX: 1 } : { scaleX: 0 }}
                      whileInView={{ scaleX: 0.74 }}
                      viewport={{ once: true }}
                      transition={{ duration: 0.8, delay: 0.2, ease: [0.16, 1, 0.3, 1] }}
                      style={{ transformOrigin: 'left' }}
                      className="h-full w-full rounded-full bg-gradient-to-r from-[#7C3AED] via-[#A78BFA] to-[#FBBF24]"
                    />
                  </div>
                )}
              </motion.article>
            );
          })}
        </div>
      </section>

      {/* Bottom Conversion Banner */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-20 sm:pb-24">
        <motion.div
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 18 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.25 }}
          transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
          className="relative overflow-hidden rounded-3xl border border-[#8B5CF6]/30 bg-gradient-to-br from-[#1B1238] via-[#120D22] to-[#1D1418] p-8 sm:p-12 text-center shadow-[0_24px_60px_-24px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.08)]"
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-24 -left-16 h-64 w-64 rounded-full bg-[#7C3AED]/28 blur-[95px]"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-24 -right-12 h-64 w-64 rounded-full bg-[#F59E0B]/22 blur-[95px]"
          />
          <div className="relative z-10 max-w-2xl mx-auto space-y-5">
            <h2 className="text-2xl sm:text-4xl font-bold tracking-tight text-[#F5F5F7] [text-wrap:balance]">
              Ready to start your{' '}
              <span className="bg-gradient-to-r from-[#DDD6FE] via-[#FDE68A] to-[#F59E0B] bg-clip-text text-transparent">
                Shelfspace?
              </span>
            </h2>
            <p className="text-sm sm:text-base text-[#C4C7D4] leading-relaxed">
              Create your free account in seconds and start tracking every chapter, streak, and
              adaptation across your favorite stories.
            </p>
            <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3.5">
              <Link
                to="/signup"
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-7 py-3.5 text-sm font-semibold text-white bg-gradient-to-r from-[#7C3AED] via-[#8B5CF6] to-[#D97706] hover:brightness-110 border border-[#FDE68A]/30 rounded-2xl shadow-[0_14px_34px_-12px_rgba(124,58,237,0.7)] transition-all whitespace-nowrap"
              >
                Start Your Shelf
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                to="/browse"
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-7 py-3.5 text-sm font-medium text-[#F5F5F7] bg-[#0A0A0F]/65 hover:bg-[#1C1A30] border border-white/[0.12] hover:border-[#FBBF24]/45 rounded-2xl transition-colors whitespace-nowrap"
              >
                <CalendarDays className="w-4 h-4 text-[#FBBF24]" />
                Explore Titles
              </Link>
            </div>
          </div>
        </motion.div>
      </section>

      {/* Quiet Footer */}
      <footer className="border-t border-[#26263A]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#9CA3AF]">
          <span className="font-semibold text-[#F5F5F7] tracking-tight">Shelfspace</span>
          <div className="flex flex-wrap items-center justify-center gap-6">
            <Link to="/browse" className="hover:text-[#F5F5F7] transition-colors">
              Explore
            </Link>
            <Link to="/library" className="hover:text-[#F5F5F7] transition-colors">
              Library
            </Link>
            <Link to="/challenges" className="hover:text-[#F5F5F7] transition-colors">
              Challenges
            </Link>
            <Link to="/calendar" className="hover:text-[#F5F5F7] transition-colors">
              Calendar
            </Link>
            <Link to="/login" className="hover:text-[#F5F5F7] transition-colors">
              Sign In
            </Link>
          </div>
          <span className="text-[#6B7280]">Your reading universe</span>
        </div>
      </footer>
    </MotionPage>
  );
}
