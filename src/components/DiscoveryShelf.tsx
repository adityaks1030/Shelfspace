import { useRef, type ReactNode } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { TitleCard } from './TitleCard';
import type { TitleRecord } from '../types/readspace';

export interface ShelfEntry {
  item: TitleRecord;
  label?: string;
  reason?: string;
}

export interface ShelfSticker {
  label: string;
  className: string;
}

interface DiscoveryShelfProps {
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  iconBgClass?: string;
  accentGradient?: string;
  sticker?: ShelfSticker;
  items: Array<TitleRecord | ShelfEntry>;
  actionLabel?: string;
  onAction?: () => void;
  emptyMessage?: string;
  emptySubtext?: string;
}

function isShelfEntry(entry: TitleRecord | ShelfEntry): entry is ShelfEntry {
  return 'item' in entry && typeof entry.item === 'object' && entry.item !== null;
}

export function DiscoveryShelf({
  title,
  subtitle,
  icon,
  iconBgClass = 'bg-[#7C3AED]/15 border-[#8B5CF6]/30 text-[#C4B5FD]',
  accentGradient = 'from-[#7C3AED] via-[#A855F7] to-transparent',
  sticker,
  items,
  actionLabel,
  onAction,
  emptyMessage,
  emptySubtext,
}: DiscoveryShelfProps) {
  const railRef = useRef<HTMLDivElement>(null);
  const reducedMotion = useReducedMotion();

  if (items.length === 0 && !emptyMessage) return null;

  const scrollByAmount = (direction: -1 | 1) => {
    const el = railRef.current;
    if (!el) return;
    const distance = Math.max(260, Math.floor(el.clientWidth * 0.72));
    el.scrollBy({ left: direction * distance, behavior: 'smooth' });
  };

  return (
    <section className="relative space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            {icon && (
              <span
                aria-hidden="true"
                className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border ${iconBgClass}`}
              >
                {icon}
              </span>
            )}
            <h2 className="text-lg sm:text-xl font-semibold tracking-tight text-[#F5F5F7]">
              {title}
            </h2>
            {sticker && (
              <span
                className={`inline-flex items-center px-2 py-0.5 text-[11px] font-semibold tracking-tight rounded-md border whitespace-nowrap shrink-0 select-none ${sticker.className} ${
                  reducedMotion ? '' : 'transition-transform duration-200 hover:scale-105'
                }`}
              >
                {sticker.label}
              </span>
            )}
          </div>
          <div
            aria-hidden="true"
            className={`h-[2px] w-24 rounded-full bg-gradient-to-r ${accentGradient}`}
          />
          {subtitle && (
            <p className="text-xs sm:text-[13px] text-[#9CA3AF] leading-relaxed">{subtitle}</p>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0 self-start sm:self-end">
          {actionLabel && onAction && items.length > 0 && (
            <button
              type="button"
              onClick={onAction}
              className="group/link inline-flex items-center gap-1 text-xs font-medium text-[#C4B5FD] hover:text-white transition-colors whitespace-nowrap cursor-pointer px-2.5 py-1.5 rounded-lg hover:bg-[#7C3AED]/15"
            >
              <span>{actionLabel}</span>
              <ArrowRight className="w-3.5 h-3.5 transition-transform duration-200 group-hover/link:translate-x-0.5" />
            </button>
          )}
          {items.length > 0 && (
            <div className="hidden sm:flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => scrollByAmount(-1)}
                aria-label={`Scroll ${title} left`}
                className="flex h-8 w-8 items-center justify-center rounded-lg glass-surface text-[#9CA3AF] hover:text-[#F5F5F7] hover:border-[#8B5CF6]/50 transition-colors cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => scrollByAmount(1)}
                aria-label={`Scroll ${title} right`}
                className="flex h-8 w-8 items-center justify-center rounded-lg glass-surface text-[#9CA3AF] hover:text-[#F5F5F7] hover:border-[#8B5CF6]/50 transition-colors cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      </div>

      {items.length === 0 ? (
        <div className="rounded-2xl glass-surface px-5 py-7 text-center">
          <p className="text-sm font-medium text-[#D1D5DB]">{emptyMessage}</p>
          {emptySubtext && (
            <p className="text-xs text-[#6B7280] mt-1">{emptySubtext}</p>
          )}
        </div>
      ) : (
        <div
          ref={railRef}
          className="flex gap-4 overflow-x-auto pb-3 pt-1 snap-x snap-mandatory no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0"
        >
          {items.map((entry, idx) => {
            const record = isShelfEntry(entry) ? entry.item : entry;
            const shelfLabel = isShelfEntry(entry) ? entry.label : undefined;
            const reasonChip = isShelfEntry(entry) ? entry.reason : undefined;
            return (
              <motion.div
                key={record.id}
                initial={reducedMotion ? false : { opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                transition={
                  reducedMotion
                    ? { duration: 0 }
                    : {
                        duration: 0.35,
                        delay: Math.min(idx, 8) * 0.04,
                        ease: [0.16, 1, 0.3, 1],
                      }
                }
                className="w-[158px] sm:w-[186px] shrink-0 snap-start"
              >
                <TitleCard item={record} compact shelfLabel={shelfLabel} reasonChip={reasonChip} />
              </motion.div>
            );
          })}
        </div>
      )}
    </section>
  );
}
