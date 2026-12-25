import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Gavel,
  Loader2,
  RefreshCw,
  Search,
  Trophy,
  UserPlus,
} from 'lucide-react';
import { CompetitionCard } from '../components/admin/CompetitionCard.jsx';
import { CreateJudgeModal } from '../components/admin/live/LiveJudgesPanel.jsx';
import { LiveScoringWorkspace } from '../components/admin/live/LiveScoringWorkspace.jsx';
import { Banner, IosNavBar } from '../components/admin/live/liveUi.jsx';
import { apiClient } from '../lib/apiClient.js';
import { AdminJudgeManagementPage } from './AdminJudgeManagementPage.jsx';

function CompetitionPicker({ competitions, loading, competitionHref }) {
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (!term) return competitions;
    return competitions.filter((c) => `${c.name} ${c.competitionType} ${c.venue || ''}`.toLowerCase().includes(term));
  }, [competitions, q]);

  if (loading && competitions.length === 0) {
    return (
      <div className="flex items-center justify-center rounded-2xl border border-white/10 bg-[#1c1c1e] py-20">
        <Loader2 className="h-7 w-7 animate-spin text-[#F15A24]" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-zinc-500" />
        <input
          type="search"
          aria-label="Search competitions"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search competitions by name, type, or venue"
          className="h-11 w-full rounded-2xl border border-white/10 bg-[#1c1c1e] pr-4 pl-11 text-sm text-white placeholder-zinc-500 focus:border-[#F15A24] focus:outline-none"
        />
      </div>

      {list.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/15 bg-[#1c1c1e] p-12 text-center">
          <Trophy className="mx-auto h-10 w-10 text-zinc-600" />
          <p className="mt-3 text-sm font-semibold text-white">{q.trim() ? 'No matching competitions.' : 'No active competitions.'}</p>
          {!q.trim() && <p className="mt-1 text-xs text-zinc-400">Completed competitions are in History.</p>}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {list.map((competition) => (
            <CompetitionCard
              key={competition.id}
              competition={competition}
              to={competitionHref(competition.id)}
              actionLabel="Open Judging"
              live={competition.hasOpenHeat}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function AdminJudgeHubPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || '';
  const competitionId = params.get('c') || '';
  const [competitions, setCompetitions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [flash, setFlash] = useState('');

  useEffect(() => {
    if (!flash) return undefined;
    const timer = window.setTimeout(() => setFlash(''), 3500);
    return () => window.clearTimeout(timer);
  }, [flash]);

  const loadCompetitions = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      const data = await apiClient.fetchLiveCompetitions();
      setCompetitions(data.competitions || []);
      setError('');
    } catch (err) {
      if (!silent) setError(err.message || 'Failed to load competitions.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCompetitions();
  }, [loadCompetitions]);

  useEffect(() => {
    const refresh = () => loadCompetitions({ silent: true });
    window.addEventListener('admin-data-changed', refresh);
    return () => window.removeEventListener('admin-data-changed', refresh);
  }, [loadCompetitions]);

  useEffect(() => {
    if (tab === 'classic' || competitionId) return undefined;
    const timer = window.setInterval(() => {
      if (!document.hidden) loadCompetitions({ silent: true });
    }, 15000);
    return () => window.clearInterval(timer);
  }, [tab, competitionId, loadCompetitions]);

  const competitionParams = (id) => {
    const next = new URLSearchParams(params);
    if (id) next.set('c', id);
    else next.delete('c');
    next.delete('tab');
    return next;
  };
  const backToCompetitions = () => setParams(competitionParams(''));

  if (competitionId && tab === 'classic') {
    return (
      <div className="mx-auto max-w-6xl space-y-4">
        <IosNavBar backLabel="All Competitions" onBack={backToCompetitions} title="Judge Directory" />
        <AdminJudgeManagementPage />
      </div>
    );
  }

  if (competitionId) {
    return (
      <LiveScoringWorkspace
        key={competitionId}
        competitionId={competitionId}
        competitions={competitions}
        onBack={backToCompetitions}
      />
    );
  }

  return (
    <div className="ios-slide-enter mx-auto max-w-7xl space-y-6">
      <div className="flex flex-col justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[#1c1c1e] p-5 sm:flex-row sm:items-center">
        <div className="flex items-center gap-3.5">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-[#F15A24]/20 to-[#E94B16]/10 text-[#F15A24] ring-1 ring-[#F15A24]/30">
            <Gavel className="h-6 w-6" />
          </div>
          <div>
            <h2 className="font-display text-2xl font-extrabold tracking-wide text-white uppercase">Choose a competition</h2>
            <p className="mt-0.5 text-xs text-zinc-400">Manage check-in, judges, and scoring for each event.</p>
          </div>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => loadCompetitions()}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-white/10 bg-[#2c2c2e] px-3.5 py-2 text-xs font-semibold text-zinc-200 hover:text-white"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#F15A24] to-[#E94B16] px-4 py-2 text-xs font-bold text-white shadow-lg shadow-[#F15A24]/20 hover:brightness-110"
          >
            <UserPlus className="h-4 w-4" /> Create Judge
          </button>
        </div>
      </div>

      {flash && <Banner tone="success" onClose={() => setFlash('')}>{flash}</Banner>}
      {error && <Banner tone="error" onClose={() => setError('')}>{error}</Banner>}

      <CompetitionPicker
        competitions={competitions}
        loading={loading}
        competitionHref={(id) => ({ search: `?${competitionParams(id)}` })}
      />

      {createOpen && (
        <CreateJudgeModal
          competitions={competitions}
          defaultCompetitionId=""
          onClose={() => setCreateOpen(false)}
          onCreated={async (judge, compId, assignedCount) => {
            const comp = competitions.find((c) => c.id === compId);
            setFlash(assignedCount > 1
              ? `Judge "${judge.name}" created and assigned to all ${assignedCount} active competitions. Open a competition → "Judges & Links" to copy their link.`
              : `Judge "${judge.name}" created for ${comp?.name || 'the competition'}. Open it → "Judges & Links" to copy their link.`);
            await loadCompetitions({ silent: true });
            window.dispatchEvent(new Event('admin-data-changed'));
          }}
        />
      )}
    </div>
  );
}
