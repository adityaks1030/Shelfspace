import { motion, useReducedMotion } from 'framer-motion';

interface ProgressBarProps {
  current: number;
  total: number | null;
  heightClass?: string;
}

export function ProgressBar({
  current,
  total,
  heightClass = 'h-1.5',
}: ProgressBarProps) {
  const reducedMotion = useReducedMotion();
  const safeCurrent = Math.max(0, current);
  const ratio =
    total && total > 0 ? Math.min(1, safeCurrent / total) : safeCurrent > 0 ? 1 : 0;

  return (
    <div
      className={`w-full overflow-hidden rounded-full bg-[#26263A] ${heightClass}`}
      role="progressbar"
      aria-valuenow={Math.round(ratio * 100)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={
        total && total > 0
          ? `${safeCurrent} of ${total} chapters read`
          : `${safeCurrent} chapters read`
      }
    >
      <motion.div
        className="h-full w-full origin-left rounded-full bg-[#22C55E]"
        initial={reducedMotion ? { scaleX: ratio } : { scaleX: 0 }}
        animate={{ scaleX: ratio }}
        transition={{ duration: reducedMotion ? 0 : 0.45, ease: [0.16, 1, 0.3, 1] }}
      />
    </div>
  );
}
