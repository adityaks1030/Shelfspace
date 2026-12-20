import { formatTitleType, type PublicationStatus, type ReadingStatus, type TitleType } from '../types/readspace';

export function TypeBadge({ type }: { type: TitleType | null | undefined }) {
  if (!type) return null;
  return (
    <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-medium tracking-wide rounded-md bg-[#1F1B33] text-[#C4B5FD] whitespace-nowrap shrink-0">
      {formatTitleType(type)}
    </span>
  );
}

const PUB_STYLES: Record<PublicationStatus, string> = {
  Ongoing: 'bg-[#12261E] text-[#4ADE80]',
  Completed: 'bg-[#182235] text-[#93C5FD]',
  Hiatus: 'bg-[#2B2111] text-[#FCD34D]',
  Discontinued: 'bg-[#2B1519] text-[#FDA4AF]',
};

const READING_STYLES: Record<ReadingStatus, string> = {
  Reading: 'bg-[#1E1938] text-[#C4B5FD]',
  Completed: 'bg-[#12261E] text-[#4ADE80]',
  'Plan to Read': 'bg-[#1C1C28] text-[#D1D5DB]',
  'On Hold': 'bg-[#2B2111] text-[#FCD34D]',
  Dropped: 'bg-[#2B1519] text-[#FDA4AF]',
};

export function StatusBadge({
  status,
}: {
  status: PublicationStatus | ReadingStatus | null | undefined;
}) {
  if (!status) return null;
  const style =
    (PUB_STYLES as Record<string, string>)[status] ??
    (READING_STYLES as Record<string, string>)[status] ??
    'bg-[#1C1C28] text-[#D1D5DB]';

  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 text-[11px] font-medium tracking-wide rounded-md whitespace-nowrap shrink-0 ${style}`}
    >
      {status}
    </span>
  );
}

const CORNER_PUB_STYLES: Record<PublicationStatus, string> = {
  Ongoing: 'bg-[#0A0A0F]/80 text-[#6EE7B7] border-[#34D399]/30',
  Completed: 'bg-[#0A0A0F]/80 text-[#93C5FD] border-[#60A5FA]/30',
  Hiatus: 'bg-[#0A0A0F]/80 text-[#FCD34D] border-[#FBBF24]/30',
  Discontinued: 'bg-[#0A0A0F]/80 text-[#FDA4AF] border-[#FB7185]/30',
};

export function CornerStatusBadge({
  status,
  className = '',
}: {
  status: PublicationStatus | null | undefined;
  className?: string;
}) {
  if (!status) return null;
  const style =
    CORNER_PUB_STYLES[status] ?? 'bg-[#0A0A0F]/80 text-[#E5E7EB] border-white/15';

  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 text-[10px] font-semibold tracking-wide rounded-md border backdrop-blur-md shadow-sm whitespace-nowrap ${style} ${className}`}
    >
      {status}
    </span>
  );
}
