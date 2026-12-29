import React from 'react';
import { Moon, Sun, ArrowRight, Activity, GitBranch, RotateCcw } from 'lucide-react';

interface LandingAuthProps {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onSignIn: () => void;
  signingIn: boolean;
  error: string | null;
}

export function LandingAuth({
  theme,
  onToggleTheme,
  onSignIn,
  signingIn,
  error,
}: LandingAuthProps) {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-[#0A0D12] dark:text-[#E6ECF5] transition-colors duration-200 flex flex-col">
      {/* Clean single-row header */}
      <header className="w-full max-w-[1280px] mx-auto px-6 sm:px-10 h-16 flex items-center justify-between gap-8 border-b border-slate-200/80 dark:border-[#1E2633]">
        <span className="font-display text-lg font-bold tracking-tight whitespace-nowrap shrink-0">
          BlackBoxImpact
        </span>
        <nav className="hidden md:flex items-center gap-6 text-sm text-slate-600 dark:text-slate-400">
          <a href="#capabilities" className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
            Flight Recorder
          </a>
          <a href="#capabilities" className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
            Code Impact
          </a>
          <a href="#capabilities" className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
            Replay Lab
          </a>
        </nav>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            className="h-9 w-9 inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-[#243044] bg-white dark:bg-[#11161F] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#192231] transition-colors cursor-pointer"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={onSignIn}
            disabled={signingIn}
            className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer"
          >
            {signingIn ? 'Signing in...' : 'Sign in'}
          </button>
        </div>
      </header>

      {/* Main split hero */}
      <main className="flex-1 w-full max-w-[1280px] mx-auto px-6 sm:px-10 py-12 lg:py-20 flex flex-col justify-center">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center">
            <p className="text-xs font-medium text-blue-600 dark:text-blue-400 mb-4 tracking-wide">
              Agent observability meets static program analysis
            </p>
            <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-tight leading-[1.1] text-slate-900 dark:text-white text-balance">
              Debug every agent step and see what breaks before it ships
            </h1>
            <p className="mt-5 text-base sm:text-lg text-slate-600 dark:text-slate-400 leading-relaxed max-w-xl">
              Record prompts, model responses, tool calls, tokens, and errors in PostgreSQL. Connect public GitHub repositories to map function-to-endpoint blast radius and replay failed steps side by side.
            </p>

            {error && (
              <div className="mt-5 p-3 rounded-lg border border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-950/30 text-sm text-rose-700 dark:text-rose-300">
                {error}
              </div>
            )}

            <div className="mt-8 flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={onSignIn}
                disabled={signingIn}
                className="h-11 px-6 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-blue-500 dark:hover:bg-blue-600 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer"
              >
                <span>{signingIn ? 'Opening Google Sign-In...' : 'Continue with Google'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                PostgreSQL backed · Public GitHub repos · Free-tier Gemini models
              </span>
            </div>
          </div>

          <div className="lg:col-span-6 flex">
            <div className="relative w-full rounded-xl overflow-hidden border border-slate-200 dark:border-[#1E2633] bg-[#0F141D] min-h-[280px] lg:min-h-[380px]">
              <img
                src="/src/assets/images/blackbox_hero_visual_1798533926226.jpg"
                alt="Isometric flight recorder connected to a dependency graph of software modules"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-transparent pointer-events-none" />
              <div className="absolute bottom-5 left-5 right-5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-200 font-mono tabular-nums">
                <span>verifyAccessToken → 6 impacted nodes</span>
                <span>Replay delta · -310 ms</span>
              </div>
            </div>
          </div>
        </div>

        {/* 3 unified pillars below fold */}
        <section
          id="capabilities"
          className="mt-16 pt-10 border-t border-slate-200 dark:border-[#1E2633] grid grid-cols-1 md:grid-cols-3 gap-8"
        >
          <div>
            <Activity className="w-5 h-5 text-blue-600 dark:text-blue-400 mb-3" />
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Agent Flight Recorder
            </h2>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Waterfall execution timeline capturing prompts, tool arguments, database queries, tokens, latency, and automatic failure classification.
            </p>
          </div>
          <div>
            <GitBranch className="w-5 h-5 text-blue-600 dark:text-blue-400 mb-3" />
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Code Impact Graph
            </h2>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Import any public GitHub repository to extract functions, API endpoints, and tests into a traversable reverse-dependency graph.
            </p>
          </div>
          <div>
            <RotateCcw className="w-5 h-5 text-blue-600 dark:text-blue-400 mb-3" />
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Impact-Aware Replay
            </h2>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Modify prompts, swap between Gemini models, adjust thinking depth, and compare line diffs alongside downstream blast-radius risk.
            </p>
          </div>
        </section>
      </main>
    </div>
  );
}
