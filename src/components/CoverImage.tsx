import { useEffect, useState } from 'react';
import { formatTitleType, getInitials, sanitizeHttpUrl, type TitleType } from '../types/readspace';

interface CoverTheme {
  gradient: string;
  glow: string;
  accentText: string;
  rule: string;
}

const COVER_THEMES: CoverTheme[] = [
  {
    gradient: 'from-[#3B1222] via-[#18101C] to-[#0E1324]',
    glow: 'radial-gradient(circle at 80% 18%, rgba(244,63,94,0.34), transparent 56%)',
    accentText: 'text-rose-200/85',
    rule: 'bg-rose-400/55',
  },
  {
    gradient: 'from-[#0C2D3E] via-[#0F1724] to-[#132038]',
    glow: 'radial-gradient(circle at 22% 20%, rgba(56,189,248,0.32), transparent 58%)',
    accentText: 'text-sky-200/85',
    rule: 'bg-sky-400/55',
  },
  {
    gradient: 'from-[#103025] via-[#0D1A18] to-[#101827]',
    glow: 'radial-gradient(circle at 78% 16%, rgba(52,211,153,0.3), transparent 56%)',
    accentText: 'text-emerald-200/85',
    rule: 'bg-emerald-400/55',
  },
  {
    gradient: 'from-[#3A2410] via-[#1C1410] to-[#141422]',
    glow: 'radial-gradient(circle at 24% 22%, rgba(251,191,36,0.3), transparent 58%)',
    accentText: 'text-amber-200/85',
    rule: 'bg-amber-400/55',
  },
  {
    gradient: 'from-[#1E1B4B] via-[#141426] to-[#2E1065]',
    glow: 'radial-gradient(circle at 76% 18%, rgba(167,139,250,0.34), transparent 58%)',
    accentText: 'text-violet-200/85',
    rule: 'bg-violet-400/55',
  },
  {
    gradient: 'from-[#123338] via-[#0E1821] to-[#1B1830]',
    glow: 'radial-gradient(circle at 26% 18%, rgba(45,212,191,0.3), transparent 56%)',
    accentText: 'text-teal-200/85',
    rule: 'bg-teal-400/55',
  },
  {
    gradient: 'from-[#38162B] via-[#1A1220] to-[#121629]',
    glow: 'radial-gradient(circle at 80% 22%, rgba(232,121,249,0.28), transparent 56%)',
    accentText: 'text-fuchsia-200/85',
    rule: 'bg-fuchsia-400/55',
  },
  {
    gradient: 'from-[#162744] via-[#101522] to-[#1E1833]',
    glow: 'radial-gradient(circle at 20% 20%, rgba(96,165,250,0.32), transparent 58%)',
    accentText: 'text-blue-200/85',
    rule: 'bg-blue-400/55',
  },
  {
    gradient: 'from-[#3B1B15] via-[#1B1312] to-[#17121F]',
    glow: 'radial-gradient(circle at 78% 18%, rgba(251,146,60,0.32), transparent 56%)',
    accentText: 'text-orange-200/85',
    rule: 'bg-orange-400/55',
  },
  {
    gradient: 'from-[#222B14] via-[#121814] to-[#131926]',
    glow: 'radial-gradient(circle at 24% 18%, rgba(163,230,53,0.24), transparent 56%)',
    accentText: 'text-lime-200/85',
    rule: 'bg-lime-400/50',
  },
  {
    gradient: 'from-[#232033] via-[#131520] to-[#1E293B]',
    glow: 'radial-gradient(circle at 74% 20%, rgba(148,163,184,0.32), transparent 58%)',
    accentText: 'text-slate-200/85',
    rule: 'bg-slate-300/50',
  },
  {
    gradient: 'from-[#2E1338] via-[#161326] to-[#0E2433]',
    glow: 'radial-gradient(circle at 22% 18%, rgba(192,132,252,0.3), transparent 58%)',
    accentText: 'text-purple-200/85',
    rule: 'bg-purple-400/55',
  },
];

export function getCoverTheme(seed: string): CoverTheme {
  let hash = 2166136261;
  const input = (seed || 'ReadSpace').trim().toLowerCase();
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return COVER_THEMES[(hash >>> 0) % COVER_THEMES.length];
}

interface CoverImageProps {
  src: string | null | undefined;
  title: string;
  author?: string | null;
  type?: TitleType | null;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  imgClassName?: string;
}

export function CoverImage({
  src,
  title,
  author,
  type,
  size = 'md',
  className = '',
  imgClassName = '',
}: CoverImageProps) {
  const [failed, setFailed] = useState(false);
  const safeUrl = sanitizeHttpUrl(src);
  useEffect(() => {
    setFailed(false);
  }, [safeUrl]);
  const showImage = Boolean(safeUrl) && !failed;
  const theme = getCoverTheme(title);
  const initials = getInitials(title || 'RS');

  return (
    <div
      className={`relative aspect-[2/3] w-full overflow-hidden bg-gradient-to-br ${theme.gradient} ${className}`}
    >
      {showImage ? (
        <img
          src={safeUrl!}
          alt={`${title} cover`}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setFailed(true)}
          className={`h-full w-full object-cover ${imgClassName}`}
        />
      ) : (
        <div
          className={`relative flex h-full w-full flex-col justify-between ${
            size === 'lg' ? 'p-6' : size === 'sm' ? 'p-3' : 'p-4'
          } transition-transform duration-300 ease-out ${imgClassName}`}
        >
          {/* Ambient radial glow unique to the title hash */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{ backgroundImage: theme.glow }}
          />
          {/* Subtle inner editorial hairline frame */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-2.5 rounded-lg border border-white/[0.08]"
          />
          {/* Book spine shadow strip on left */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 w-3 bg-gradient-to-r from-black/35 to-transparent"
          />

          {/* Top monogram & subtle format label */}
          <div className="relative z-10 flex items-center justify-between gap-2">
            <span
              className={`font-mono font-semibold tracking-tight ${theme.accentText} ${
                size === 'lg' ? 'text-xl' : size === 'sm' ? 'text-xs' : 'text-sm'
              }`}
            >
              {initials}
            </span>
          </div>

          {/* Bottom-aligned poster typography */}
          <div className="relative z-10 space-y-1.5">
            <div className={`h-[2px] w-7 rounded-full ${theme.rule}`} aria-hidden="true" />
            <p
              className={`font-semibold text-[#F5F5F7] leading-snug tracking-tight ${
                size === 'lg'
                  ? 'text-xl line-clamp-4'
                  : size === 'sm'
                    ? 'text-[12px] line-clamp-3'
                    : 'text-[13px] sm:text-sm line-clamp-3'
              }`}
            >
              {title || 'Untitled'}
            </p>
            {(author || type) && size !== 'sm' && (
              <p className="text-[11px] text-[#E5E7EB]/70 line-clamp-1">
                {author || (type ? formatTitleType(type) : '')}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
