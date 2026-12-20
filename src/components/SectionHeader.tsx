import { motion, useReducedMotion } from 'framer-motion';
import type { ReactNode } from 'react';

interface SectionHeaderProps {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  className?: string;
}

export function SectionHeader({
  title,
  subtitle,
  action,
  className = '',
}: SectionHeaderProps) {
  const reducedMotion = useReducedMotion();

  return (
    <motion.div
      initial={reducedMotion ? false : { opacity: 0, y: 10 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.4 }}
      transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
      className={`flex flex-wrap items-end justify-between gap-3 ${className}`}
    >
      <div className="min-w-0">
        <div className="flex items-center gap-3">
          <h2 className="text-lg sm:text-xl font-semibold tracking-tight text-[#F5F5F7]">
            {title}
          </h2>
          <motion.span
            aria-hidden="true"
            initial={reducedMotion ? { scaleX: 1 } : { scaleX: 0 }}
            whileInView={{ scaleX: 1 }}
            viewport={{ once: true, amount: 0.4 }}
            transition={{ duration: 0.45, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
            className="hidden sm:block h-px w-12 origin-left bg-gradient-to-r from-[#8B5CF6]/80 to-transparent"
          />
        </div>
        {subtitle && (
          <p className="text-xs sm:text-[13px] text-[#9CA3AF] mt-1 leading-snug">
            {subtitle}
          </p>
        )}
      </div>

      {action && <div className="shrink-0">{action}</div>}
    </motion.div>
  );
}
