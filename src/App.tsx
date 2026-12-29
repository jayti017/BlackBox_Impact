import React, { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  LayoutDashboard,
  Activity,
  GitBranch,
  RotateCcw,
  PlusCircle,
  Sun,
  Moon,
  LogOut,
  Menu,
  X,
} from 'lucide-react';
import { auth, authFetch, logOut, signInWithGoogle } from './lib/firebase.ts';
import type {
  AppView,
  ReplayRow,
  RepoGraphData,
  RepositoryRow,
  TraceDetailData,
  TraceRow,
  TraceSpan,
  UserProfile,
  WorkspaceSummary,
} from './types.ts';
import { LandingAuth } from './components/LandingAuth.tsx';
import { OverviewView } from './components/OverviewView.tsx';
import { FlightRecorderView } from './components/FlightRecorderView.tsx';
import { CodeImpactView } from './components/CodeImpactView.tsx';
import { ReplayLabView } from './components/ReplayLabView.tsx';
import { IngestAgentView } from './components/IngestAgentView.tsx';

const VIEW_LABELS: Record<AppView, string> = {
  overview: 'Overview',
  traces: 'Flight Recorder',
  impact: 'Code Impact',
  replay: 'Replay Lab',
  ingest: 'Run & Ingest',
};

const NAV_ITEMS: Array<{ id: AppView; label: string; icon: React.ReactNode }> = [
  { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="w-4 h-4" /> },
  { id: 'traces', label: 'Flight Recorder', icon: <Activity className="w-4 h-4" /> },
  { id: 'impact', label: 'Code Impact', icon: <GitBranch className="w-4 h-4" /> },
  { id: 'replay', label: 'Replay Lab', icon: <RotateCcw className="w-4 h-4" /> },
  { id: 'ingest', label: 'Run & Ingest', icon: <PlusCircle className="w-4 h-4" /> },
];

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const saved = localStorage.getItem('bbi-theme');
      if (saved === 'light' || saved === 'dark') return saved;
    } catch {}
    return 'dark';
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    document.documentElement.style.colorScheme = theme;
    try {
      localStorage.setItem('bbi-theme', theme);
    } catch {}
  }, [theme]);

  const toggleTheme = () => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));

  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [view, setView] = useState<AppView>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [summary, setSummary] = useState<WorkspaceSummary>({
    repoCount: 0,
    traceCount: 0,
    failedTraceCount: 0,
    totalSymbols: 0,
    replayCount: 0,
  });
  const [repos, setRepos] = useState<RepositoryRow[]>([]);
  const [traces, setTraces] = useState<TraceRow[]>([]);
  const [replays, setReplays] = useState<ReplayRow[]>([]);

  const [selectedTraceId, setSelectedTraceId] = useState<number | null>(null);
  const [traceDetail, setTraceDetail] = useState<TraceDetailData | null>(null);
  const [loadingTraceDetail, setLoadingTraceDetail] = useState(false);

  const [selectedRepoId, setSelectedRepoId] = useState<number | null>(null);
  const [repoGraph, setRepoGraph] = useState<RepoGraphData | null>(null);
  const [loadingRepoGraph, setLoadingRepoGraph] = useState(false);
  const [focusNodeId, setFocusNodeId] = useState<number | null>(null);

  const [preselectedReplay, setPreselectedReplay] = useState<{ span: TraceSpan; trace: TraceRow } | null>(null);
  const [importingRepo, setImportingRepo] = useState(false);
  const [classifyingSpanId, setClassifyingSpanId] = useState<number | null>(null);
  const [seeding, setSeeding] = useState(false);
  const [toast, setToast] = useState<{ message: string; isError: boolean } | null>(null);

  const notify = useCallback((message: string, isError = false) => {
    setToast({ message, isError });
    window.setTimeout(() => {
      setToast((current) => (current?.message === message ? null : current));
    }, 4000);
  }, []);

  const refreshWorkspace = useCallback(async () => {
    const [meRes, reposRes, tracesRes, replaysRes] = await Promise.all([
      authFetch('/api/me'),
      authFetch('/api/repos'),
      authFetch('/api/traces'),
      authFetch('/api/replays'),
    ]);

    if (meRes.ok) {
      const meData = await meRes.json();
      setProfile(meData.user);
      setSummary(meData.summary);
    }
    if (reposRes.ok) {
      const rData = await reposRes.json();
      setRepos(rData.repos ?? []);
      setSelectedRepoId((curr) => curr ?? rData.repos?.[0]?.id ?? null);
    }
    if (tracesRes.ok) {
      const tData = await tracesRes.json();
      setTraces(tData.traces ?? []);
      setSelectedTraceId((curr) => curr ?? tData.traces?.[0]?.id ?? null);
    }
    if (replaysRes.ok) {
      const rpData = await replaysRes.json();
      setReplays(rpData.replays ?? []);
    }
  }, []);

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setAuthUser(user);
      setAuthReady(true);
      if (user) {
        try {
          // Ensure first-run sample workspace exists once for smooth immediate exploration
          await authFetch('/api/workspace/seed', { method: 'POST' });
          await refreshWorkspace();
        } catch (err) {
          notify(err instanceof Error ? err.message : 'Failed to load workspace.', true);
        }
      } else {
        setProfile(null);
        setRepos([]);
        setTraces([]);
        setReplays([]);
        setTraceDetail(null);
        setRepoGraph(null);
      }
    });
    return unsub;
  }, [refreshWorkspace, notify]);

  const loadTraceDetail = useCallback(async (id: number) => {
    setLoadingTraceDetail(true);
    try {
      const res = await authFetch(`/api/traces/${id}`);
      if (!res.ok) {
        setTraceDetail(null);
        return;
      }
      setTraceDetail(await res.json());
    } finally {
      setLoadingTraceDetail(false);
    }
  }, []);

  useEffect(() => {
    if (authUser && selectedTraceId) {
      loadTraceDetail(selectedTraceId);
    }
  }, [authUser, selectedTraceId, loadTraceDetail]);

  const loadRepoGraph = useCallback(async (id: number) => {
    setLoadingRepoGraph(true);
    try {
      const res = await authFetch(`/api/repos/${id}`);
      if (!res.ok) {
        setRepoGraph(null);
        return;
      }
      setRepoGraph(await res.json());
    } finally {
      setLoadingRepoGraph(false);
    }
  }, []);

  useEffect(() => {
    if (authUser && selectedRepoId) {
      loadRepoGraph(selectedRepoId);
    }
  }, [authUser, selectedRepoId, loadRepoGraph]);

  const handleSignIn = async () => {
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-in was cancelled or failed.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await logOut();
  };

  const handleLoadSample = async () => {
    setSeeding(true);
    try {
      await authFetch('/api/workspace/seed', { method: 'POST' });
      await refreshWorkspace();
      notify('Sample workspace loaded into PostgreSQL.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not load sample workspace.', true);
    } finally {
      setSeeding(false);
    }
  };

  const handleImportGitHub = async (url: string) => {
    setImportingRepo(true);
    try {
      const res = await authFetch('/api/github/import', {
        method: 'POST',
        body: JSON.stringify({ url }),
      });
      const data = await res.json();
      if (!res.ok) {
        notify(data.error || 'GitHub import failed.', true);
        return;
      }
      await refreshWorkspace();
      setSelectedRepoId(data.repo.id);
      setRepoGraph(data);
      setFocusNodeId(null);
      notify(`Indexed ${data.repo.owner}/${data.repo.name} (${data.repo.nodeCount} symbols).`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to import GitHub repo.', true);
    } finally {
      setImportingRepo(false);
    }
  };

  const handleDeleteRepo = async (repoId: number) => {
    try {
      const res = await authFetch(`/api/repos/${repoId}`, { method: 'DELETE' });
      if (!res.ok) {
        notify('Failed to remove repository.', true);
        return;
      }
      const nextRepos = repos.filter((r) => r.id !== repoId);
      setRepos(nextRepos);
      if (selectedRepoId === repoId) {
        setSelectedRepoId(nextRepos[0]?.id ?? null);
        setRepoGraph(null);
      }
      await refreshWorkspace();
      notify('Repository removed.');
    } catch {
      notify('Failed to remove repository.', true);
    }
  };

  const handleDeleteTrace = async (traceId: number) => {
    try {
      const res = await authFetch(`/api/traces/${traceId}`, { method: 'DELETE' });
      if (!res.ok) {
        notify('Failed to delete trace.', true);
        return;
      }
      const nextTraces = traces.filter((t) => t.id !== traceId);
      setTraces(nextTraces);
      if (selectedTraceId === traceId) {
        setSelectedTraceId(nextTraces[0]?.id ?? null);
        setTraceDetail(null);
      }
      await refreshWorkspace();
      notify('Trace deleted.');
    } catch {
      notify('Failed to delete trace.', true);
    }
  };

  const handleClassifySpan = async (spanId: number) => {
    setClassifyingSpanId(spanId);
    try {
      const res = await authFetch(`/api/spans/${spanId}/classify`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        notify(data.error || 'Classification failed.', true);
        return;
      }
      if (selectedTraceId) await loadTraceDetail(selectedTraceId);
      await refreshWorkspace();
      notify(`Classified as ${data.classification.category}.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Classification failed.', true);
    } finally {
      setClassifyingSpanId(null);
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#0A0D12] text-sm text-slate-500 dark:text-slate-400">
        Loading BlackBoxImpact...
      </div>
    );
  }

  if (!authUser) {
    return (
      <LandingAuth
        theme={theme}
        onToggleTheme={toggleTheme}
        onSignIn={handleSignIn}
        signingIn={signingIn}
        error={authError}
      />
    );
  }

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white dark:bg-[#0D1118] border-r border-slate-200 dark:border-[#1E2633]">
      {/* Brand */}
      <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200 dark:border-[#1E2633] shrink-0">
        <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
          BlackBoxImpact
        </span>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          className="lg:hidden h-8 w-8 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-[#192231]"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Primary navigation */}
      <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
        {NAV_ITEMS.map((item) => {
          const active = view === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setView(item.id);
                setMobileNavOpen(false);
              }}
              className={`w-full h-10 px-3 rounded-lg text-sm font-medium flex items-center gap-3 transition-colors cursor-pointer whitespace-nowrap ${
                active
                  ? 'bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#161E2C] hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Bottom utilities: Bright/Dark toggle + User */}
      <div className="p-3 border-t border-slate-200 dark:border-[#1E2633] space-y-2 shrink-0">
        <button
          type="button"
          onClick={toggleTheme}
          className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-[#243044] bg-slate-50 dark:bg-[#131924] hover:bg-slate-100 dark:hover:bg-[#1B2433] text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center justify-between transition-colors cursor-pointer"
        >
          <span className="inline-flex items-center gap-2">
            {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            <span>{theme === 'dark' ? 'Switch to Bright Mode' : 'Switch to Dark Mode'}</span>
          </span>
        </button>

        <div className="px-2 py-2 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
              {profile?.displayName || authUser.displayName || 'Developer'}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {profile?.email || authUser.email}
            </div>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            title="Sign out"
            className="h-8 w-8 shrink-0 inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-rose-600 hover:bg-slate-100 dark:hover:bg-[#192231] transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-[#0A0D12] dark:text-[#E6ECF5] transition-colors duration-200 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[248px] shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/50"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative z-50 w-[260px] max-w-[82vw] h-full">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top bar */}
        <header className="h-16 px-4 sm:px-8 border-b border-slate-200 dark:border-[#1E2633] bg-white/90 dark:bg-[#0D1118]/90 backdrop-blur-xs sticky top-0 z-20 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden h-9 w-9 inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-[#243044] text-slate-600 dark:text-slate-300"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="text-sm text-slate-500 dark:text-slate-400 truncate">
              <span>BlackBoxImpact</span>
              <span className="mx-2">/</span>
              <span className="font-semibold text-slate-900 dark:text-white">{VIEW_LABELS[view]}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to bright mode' : 'Switch to dark mode'}
              className="h-9 w-9 inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-[#243044] bg-white dark:bg-[#131924] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1B2433] transition-colors cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => setView(view === 'impact' ? 'ingest' : 'impact')}
              className="h-9 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {view === 'impact' ? 'New Trace' : 'Import GitHub Repo'}
            </button>
          </div>
        </header>

        {/* Inline Toast Banner */}
        {toast && (
          <div className="px-4 sm:px-8 pt-4">
            <div
              className={`px-4 py-2.5 rounded-lg border text-sm flex items-center justify-between ${
                toast.isError
                  ? 'border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-200'
                  : 'border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-200'
              }`}
            >
              <span>{toast.message}</span>
              <button
                type="button"
                onClick={() => setToast(null)}
                className="ml-4 text-xs opacity-70 hover:opacity-100 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* Active View */}
        <main className="flex-1 px-4 sm:px-8 py-6 max-w-[1440px] w-full mx-auto">
          {view === 'overview' && (
            <OverviewView
              summary={summary}
              traces={traces}
              repos={repos}
              onNavigate={setView}
              onOpenTrace={(traceId) => {
                setSelectedTraceId(traceId);
                setView('traces');
              }}
              onOpenRepo={(repoId) => {
                setSelectedRepoId(repoId);
                setFocusNodeId(null);
                setView('impact');
              }}
              onLoadSample={handleLoadSample}
              seeding={seeding}
            />
          )}

          {view === 'traces' && (
            <FlightRecorderView
              traces={traces}
              selectedTraceId={selectedTraceId}
              traceDetail={traceDetail}
              loadingDetail={loadingTraceDetail}
              onSelectTrace={(id) => setSelectedTraceId(id)}
              onDeleteTrace={handleDeleteTrace}
              onClassifySpan={handleClassifySpan}
              classifyingSpanId={classifyingSpanId}
              onLaunchReplay={(span, trace) => {
                setPreselectedReplay({ span, trace });
                setView('replay');
              }}
              onJumpToImpact={(repoId, nodeId) => {
                setSelectedRepoId(repoId);
                setFocusNodeId(nodeId);
                setView('impact');
              }}
            />
          )}

          {view === 'impact' && (
            <CodeImpactView
              repos={repos}
              selectedRepoId={selectedRepoId}
              repoGraph={repoGraph}
              loadingGraph={loadingRepoGraph}
              initialFocusNodeId={focusNodeId}
              onSelectRepo={(id) => {
                setSelectedRepoId(id);
                loadRepoGraph(id);
              }}
              onImportGitHub={handleImportGitHub}
              importingRepo={importingRepo}
              onDeleteRepo={handleDeleteRepo}
              onOpenTraceStep={(traceId) => {
                setSelectedTraceId(traceId);
                setView('traces');
              }}
              onNotify={notify}
            />
          )}

          {view === 'replay' && (
            <ReplayLabView
              traces={traces}
              replays={replays}
              preselectedSpan={preselectedReplay}
              onReplaySaved={async () => {
                await refreshWorkspace();
                if (selectedTraceId) await loadTraceDetail(selectedTraceId);
              }}
              onNotify={notify}
            />
          )}

          {view === 'ingest' && (
            <IngestAgentView
              repos={repos}
              onTraceCreated={async (traceId) => {
                await refreshWorkspace();
                setSelectedTraceId(traceId);
                setView('traces');
              }}
              onNotify={notify}
            />
          )}
        </main>
      </div>
    </div>
  );
}
