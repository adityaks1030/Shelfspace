import { Link } from 'react-router-dom';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowRight, BookMarked, FileSpreadsheet, TrendingUp } from 'lucide-react';
import { MotionPage } from '../components/MotionPage';

const FEATURES = [
  {
    icon: FileSpreadsheet,
    index: '01',
    title: 'Your own catalog via CSV',
    description:
      'Import hundreds of manga, manhwa, manhua, novels, or comics straight from a CSV spreadsheet with live validation and batch progress.',
  },
  {
    icon: TrendingUp,
    index: '02',
    title: 'Chapter progress that sticks',
    description:
      'Log your current chapter in one click, save automatically on blur or Enter, and watch your green progress bar fill as you read.',
  },
  {
    icon: BookMarked,
    index: '03',
    title: 'Calm personal shelves',
    description:
      'Organize every title across Reading, Completed, Plan to Read, On Hold, and Dropped without clutter, noise, or unwanted feeds.',
  },
] as const;

export function LandingPage() {
  const reducedMotion = useReducedMotion();

  return (
    <MotionPage>
      {/* Hero */}
      <section className="relative overflow-hidden border-b border-[#26263A]/80">
        {/* Background generated atmospheric artwork */}
        <img
          src="/src/assets/images/readspace_hero_mesh_1797745943519.jpg"
          alt=""
          aria-hidden="true"
          className="absolute inset-0 h-full w-full object-cover opacity-55 pointer-events-none select-none"
        />

        {/* Animated gradient mesh layers (violet -> deep indigo) */}
        <div
          aria-hidden="true"
          className="hero-mesh-a absolute -top-32 -left-24 h-[520px] w-[520px] rounded-full bg-[#7C3AED]/28 blur-[120px] pointer-events-none"
        />
        <div
          aria-hidden="true"
          className="hero-mesh-b absolute -bottom-36 right-[-8%] h-[540px] w-[580px] rounded-full bg-[#312E81]/45 blur-[130px] pointer-events-none"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-b from-[#0A0A0F]/45 via-[#0A0A0F]/65 to-[#0A0A0F]"
        />

        <div className="relative z-10 max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-24 sm:py-32 lg:py-40 text-center">
          <motion.h1
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
            className="text-4xl sm:text-5xl lg:text-[60px] font-semibold tracking-tight leading-[1.08] text-[#F5F5F7] max-w-3xl mx-auto [text-wrap:balance]"
          >
            Track what you read. Discover what&apos;s next.
          </motion.h1>

          <motion.p
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
            className="mt-6 text-base sm:text-lg text-[#9CA3AF] max-w-2xl mx-auto leading-relaxed"
          >
            A quiet, dark reading workspace built for manga, manhwa, manhua, novels, and comics.
            Bring your own catalog via CSV or manual entry and keep every chapter in sync.
          </motion.p>

          <motion.div
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, delay: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="mt-9 flex flex-col sm:flex-row items-center justify-center gap-3.5"
          >
            <Link
              to="/signup"
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] rounded-xl transition-colors whitespace-nowrap"
            >
              Get Started
              <ArrowRight className="w-4 h-4" />
            </Link>
            <Link
              to="/browse"
              className="w-full sm:w-auto inline-flex items-center justify-center px-6 py-3 text-sm font-medium text-[#F5F5F7] bg-[#14141F]/90 hover:bg-[#1B1B29] border border-[#26263A] rounded-xl transition-colors whitespace-nowrap"
            >
              Browse
            </Link>
          </motion.div>
        </div>
      </section>

      {/* Three Feature Cards */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 sm:py-24">
        <motion.div
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.25 }}
          transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
          className="max-w-2xl mb-12"
        >
          <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#F5F5F7] [text-wrap:balance]">
            Built strictly around your reading list
          </h2>
          <p className="text-sm sm:text-base text-[#9CA3AF] mt-2.5 leading-relaxed">
            No third-party scraping or noisy social timelines. Just clean importing, fast search,
            and focused progress tracking.
          </p>
        </motion.div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5 sm:gap-6">
          {FEATURES.map((feature, idx) => {
            const Icon = feature.icon;
            return (
              <motion.article
                key={feature.index}
                initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.2 }}
                transition={{
                  duration: 0.4,
                  delay: reducedMotion ? 0 : idx * 0.08,
                  ease: [0.16, 1, 0.3, 1],
                }}
                whileHover={reducedMotion ? undefined : { y: -4 }}
                className="group relative rounded-2xl bg-[#14141F] border border-[#26263A] p-7 transition-all hover:border-[#7C3AED]/55 hover:shadow-[0_12px_40px_-12px_rgba(124,58,237,0.32)]"
              >
                <div className="flex items-center justify-between mb-5">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#1F1B33] text-[#8B5CF6]">
                    <Icon className="w-5 h-5" strokeWidth={1.7} />
                  </div>
                  <span className="text-xs font-mono text-[#6B7280] tabular-nums">
                    {feature.index}
                  </span>
                </div>
                <h3 className="text-base font-semibold text-[#F5F5F7] mb-2">
                  {feature.title}
                </h3>
                <p className="text-sm text-[#9CA3AF] leading-relaxed">
                  {feature.description}
                </p>
              </motion.article>
            );
          })}
        </div>
      </section>

      {/* Quiet Footer */}
      <footer className="border-t border-[#26263A]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#9CA3AF]">
          <span className="font-semibold text-[#F5F5F7] tracking-tight">ReadSpace</span>
          <div className="flex items-center gap-6">
            <Link to="/browse" className="hover:text-[#F5F5F7] transition-colors">
              Browse
            </Link>
            <Link to="/library" className="hover:text-[#F5F5F7] transition-colors">
              Library
            </Link>
            <Link to="/import" className="hover:text-[#F5F5F7] transition-colors">
              Import
            </Link>
            <Link to="/login" className="hover:text-[#F5F5F7] transition-colors">
              Sign In
            </Link>
          </div>
          <span className="text-[#6B7280]">Personal reading tracker</span>
        </div>
      </footer>
    </MotionPage>
  );
}
