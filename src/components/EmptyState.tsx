import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description: string;
  actions?: ReactNode;
}

export function EmptyState({ icon: Icon, title, description, actions }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-[#26263A] bg-[#14141F]/60 px-6 py-16 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#1F1B33] text-[#8B5CF6] mb-4">
        <Icon className="w-6 h-6" strokeWidth={1.6} />
      </div>
      <h3 className="text-lg font-semibold text-[#F5F5F7] mb-1.5">{title}</h3>
      <p className="text-sm text-[#9CA3AF] max-w-md mb-6 leading-relaxed">{description}</p>
      {actions && <div className="flex flex-wrap items-center justify-center gap-3">{actions}</div>}
    </div>
  );
}
