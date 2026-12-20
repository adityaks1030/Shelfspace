export function SkeletonCard() {
  return (
    <div className="rounded-2xl glass-surface overflow-hidden animate-pulse">
      <div className="aspect-[2/3] w-full bg-[#1B1B29]" />
      <div className="p-3.5 space-y-2.5">
        <div className="h-4 w-4/5 rounded bg-[#26263A]" />
        <div className="h-3 w-1/2 rounded bg-[#1E1E2E]" />
        <div className="flex items-center gap-1.5 pt-1">
          <div className="h-5 w-14 rounded-md bg-[#26263A]" />
          <div className="h-5 w-16 rounded-md bg-[#1E1E2E]" />
        </div>
      </div>
    </div>
  );
}
