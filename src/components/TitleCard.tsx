import { Link } from 'react-router-dom';
import { motion, useReducedMotion } from 'framer-motion';
import { Star } from 'lucide-react';
import { CoverImage } from './CoverImage';
import { CornerStatusBadge } from './Badges';
import { formatTitleType, type TitleRecord } from '../types/readspace';

interface TitleCardProps {
  item: TitleRecord;
  compact?: boolean;
  shelfLabel?: string;
  reasonChip?: string;
}

export function TitleCard({ item, compact = false, shelfLabel, reasonChip }: TitleCardProps) {
  const reducedMotion = useReducedMotion();
  const visibleGenres = item.genres.slice(0, compact ? 2 : 3);
  const metaParts: string[] = [];
  if (item.type) metaParts.push(formatTitleType(item.type));
  if (item.author) metaParts.push(item.author);

  return (
    <motion.div
      whileHover={reducedMotion ? undefined : { y: -5 }}
      transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
      className="group h-full"
    >
      <Link
        to={`/titles/${item.id}`}
        className="relative flex h-full flex-col rounded-2xl glass-surface overflow-hidden transition-all duration-200 hover:border-[#A78BFA]/65 hover:shadow-[0_18px_38px_-14px_rgba(124,58,237,0.5),0_0_0_1px_rgba(167,139,250,0.2)] focus-visible:ring-2 focus-visible:ring-[#8B5CF6]"
      >
        <div className="relative overflow-hidden">
          <CoverImage
            src={item.cover_url}
            title={item.title}
            author={item.author}
            type={item.type}
            size={compact ? 'sm' : 'md'}
            imgClassName={
              reducedMotion
                ? ''
                : 'transition-transform duration-300 ease-out group-hover:scale-[1.06]'
            }
          />

          {/* Subtle bottom vignette so cover edges blend into the dark glass body */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[#14141F]/90 via-[#14141F]/35 to-transparent"
          />

          {/* World Rating Badge */}
          {typeof item.world_rating === 'number' && Number.isFinite(item.world_rating) && (
            <div className="absolute top-2.5 left-2.5 z-20 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#0A0A0F]/85 border border-amber-400/35 text-[11px] font-mono font-semibold text-[#F5F5F7] backdrop-blur-md tabular-nums">
              <Star className="w-3 h-3 text-amber-400 fill-amber-400" />
              <span>{item.world_rating.toFixed(1)}</span>
            </div>
          )}

          {/* Corner Status Badge */}
          {item.status && (
            <div className="absolute top-2.5 right-2.5 z-20">
              <CornerStatusBadge status={item.status} />
            </div>
          )}

          {/* Optional Shelf Reason Label */}
          {shelfLabel && (
            <div className="absolute bottom-2 left-2 right-2 z-20">
              <span className="inline-flex max-w-full items-center px-2 py-0.5 text-[10px] font-semibold rounded-md bg-[#0A0A0F]/85 border border-[#8B5CF6]/35 text-[#E9D5FF] backdrop-blur-md truncate">
                {shelfLabel}
              </span>
            </div>
          )}
        </div>

        <div className={`flex flex-1 flex-col justify-between ${compact ? 'p-3 gap-2' : 'p-3.5 gap-2.5'}`}>
          <div className="min-w-0">
            <h3
              className={`font-semibold text-[#F5F5F7] group-hover:text-white line-clamp-1 leading-snug transition-colors ${
                compact ? 'text-[13px]' : 'text-sm'
              }`}
            >
              {item.title}
            </h3>
            <p className="text-xs text-[#9CA3AF] line-clamp-1 mt-0.5">
              {metaParts.length > 0 ? metaParts.join(' · ') : 'Unknown author'}
            </p>
          </div>

          <div className="flex flex-wrap gap-1.5 pt-0.5">
            {visibleGenres.length > 0 ? (
              visibleGenres.map((genre) => (
                <span
                  key={genre}
                  className="inline-flex items-center px-2 py-0.5 text-[10px] font-medium rounded-md bg-[#1D1B30]/90 border border-[#7C3AED]/20 text-[#D8D4F2] whitespace-nowrap max-w-full truncate"
                >
                  {genre}
                </span>
              ))
            ) : (
              <span className="inline-flex items-center px-2 py-0.5 text-[10px] font-medium rounded-md bg-[#1A1A26]/90 border border-[#32324A]/80 text-[#9CA3AF] whitespace-nowrap">
                Uncategorized
              </span>
            )}
          </div>

          {reasonChip && (
            <p className="mt-0.5 text-[10px] font-medium text-[var(--accent-hover)] line-clamp-1 pt-1.5 border-t border-[#26263A]/80">
              {reasonChip}
            </p>
          )}
        </div>
      </Link>
    </motion.div>
  );
}
