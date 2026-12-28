import { useRef } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { SectionHeader } from './SectionHeader';
import { TitleCard } from './TitleCard';
import type { TitleRecord } from '../types/readspace';

export interface ShelfEntry {
  item: TitleRecord;
  label?: string;
  reason?: string;
}

interface DiscoveryShelfProps {
  title: string;
  subtitle?: string;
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
  items,
  actionLabel,
  onAction,
  emptyMessage,
  emptySubtext,
}: DiscoveryShelfProps) {
  const railRef = useRef<HTMLDivElement>(null);

  if (items.length === 0 && !emptyMessage) return null;

  const scrollByAmount = (direction: -1 | 1) => {
    const el = railRef.current;
    if (!el) return;
    const distance = Math.max(260, Math.floor(el.clientWidth * 0.72));
    el.scrollBy({ left: direction * distance, behavior: 'smooth' });
  };

  return (
    <section className="space-y-4">
      <SectionHeader
        title={title}
        subtitle={subtitle}
        action={
          <div className="flex items-center gap-2">
            {actionLabel && onAction && items.length > 0 && (
              <button
                type="button"
                onClick={onAction}
                className="text-xs font-medium text-[#A78BFA] hover:text-[#C4B5FD] transition-colors whitespace-nowrap cursor-pointer mr-1"
              >
                {actionLabel}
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
        }
      />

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
          className="flex gap-4 overflow-x-auto pb-2 snap-x snap-mandatory no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0"
        >
          {items.map((entry) => {
            const record = isShelfEntry(entry) ? entry.item : entry;
            const shelfLabel = isShelfEntry(entry) ? entry.label : undefined;
            const reasonChip = isShelfEntry(entry) ? entry.reason : undefined;
            return (
              <div
                key={record.id}
                className="w-[158px] sm:w-[186px] shrink-0 snap-start"
              >
                <TitleCard item={record} compact shelfLabel={shelfLabel} reasonChip={reasonChip} />
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
