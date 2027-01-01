import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Gavel,
  RefreshCw,
  Trophy,
  UserPlus,
} from 'lucide-react';
import {
  AdminButton,
  AdminEmptyState,
  AdminPageHeader,
  AdminSearchBar,
  AdminSkeletonCard,
  AdminStatChip,
  AdminToast,
  humanizeError,
} from '../components/admin/AdminUi.jsx';
import { CompetitionCard } from '../components/admin/CompetitionCard.jsx';
import { CreateJudgeModal, LiveJudgesPanel } from '../components/admin/live/LiveJudgesPanel.jsx';
import { LiveScoringWorkspace } from '../components/admin/live/LiveScoringWorkspace.jsx';
import { IosNavBar } from '../components/admin/live/liveUi.jsx';
import { apiClient } from '../lib/apiClient.js';
import { AdminJudgeManagementPage } from './AdminJudgeManagementPage.jsx';

function CompetitionPicker({ competitions, loading, onRefresh, competitionHref }) {
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (!term) return competitions;
    return competitions.filter((c) => `${c.name} ${c.competitionType} ${c.venue || ''}`.toLowerCase().includes(term));
  }, [competitions, q]);

  if (loading && competitions.length === 0) {
    return (
      <div aria-busy="true" aria-label="Loading competitions" className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
        {[1, 2, 3].map((n) => <AdminSkeletonCard key={n} rows={3} />)}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <AdminSearchBar
          ariaLabel="Search competitions"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onClear={() => setQ('')}
          placeholder="Search competitions by name, type, or venue"
        />
        <div className="flex flex-wrap items-center gap-2">
          <AdminStatChip
            value={list.length}
            label={q.trim() ? 'matching' : list.length === 1 ? 'competition' : 'competitions'}
          />
        </div>
      </div>

      {list.length === 0 ? (
        <AdminEmptyState
          icon={Trophy}
          title={q.trim() ? 'No matching competitions' : 'No active competitions'}
          description={q.trim() ? 'Try another name, type, or venue.' : 'Completed competitions are in History.'}
          action={
            q.trim() ? (
              <AdminButton variant="secondary" onClick={() => setQ('')}>
                Clear search
              </AdminButton>
            ) : (
              <AdminButton variant="secondary" onClick={onRefresh}>
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Refresh
              </AdminButton>
            )
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {list.map((competition) => (
            <CompetitionCard
              key={competition.id}
              competition={competition}
              to={competitionHref(competition.id)}
              actionLabel="Open judging"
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
  const [judges, setJudges] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [flash, setFlash] = useState('');
  const [flashError, setFlashError] = useState(false);

  useEffect(() => {
    if (!flash) return undefined;
    const timer = window.setTimeout(() => { setFlash(''); setFlashError(false); }, 3500);
    return () => window.clearTimeout(timer);
  }, [flash]);

  const loadJudges = useCallback(async () => {
    try {
      const data = await apiClient.fetchAdminJudges(null, { activeOnly: true });
      setJudges(data.judges || []);
    } catch {
      /* keep last known judges list */
    }
  }, []);

  const loadCompetitions = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      const data = await apiClient.fetchLiveCompetitions();
      setCompetitions(data.competitions || []);
      setError('');
    } catch (err) {
      if (!silent) setError(humanizeError(err.message, 'Failed to load competitions.'));
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCompetitions();
    loadJudges();
  }, [loadCompetitions, loadJudges]);

  useEffect(() => {
    const refresh = () => {
      loadCompetitions({ silent: true });
      loadJudges();
    };
    window.addEventListener('admin-data-changed', refresh);
    return () => window.removeEventListener('admin-data-changed', refresh);
  }, [loadCompetitions, loadJudges]);

  useEffect(() => {
    if (tab === 'classic' || tab === 'judges' || competitionId) return undefined;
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
  const openJudgesView = () => {
    const next = new URLSearchParams(params);
    next.delete('c');
    next.set('tab', 'judges');
    setParams(next);
  };
  const backToCompetitions = () => setParams(competitionParams(''));

  const handleJudgeMessage = (text, isError = false) => {
    setFlashError(Boolean(isError));
    setFlash(text);
  };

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

  if (tab === 'judges') {
    return (
      <div className="ios-slide-enter w-full space-y-5">
        <AdminToast message={flash} tone={flashError ? 'error' : 'success'} onClose={() => setFlash('')} />
        <IosNavBar
          backLabel="All competitions"
          onBack={backToCompetitions}
          title="Active judges"
          subtitle="Copy or WhatsApp each judge’s private scoring link for all competitions."
          right={
            <AdminButton onClick={() => setCreateOpen(true)} className="min-h-10">
              <UserPlus className="h-4 w-4" aria-hidden="true" /> Create judge
            </AdminButton>
          }
        />
        <LiveJudgesPanel
          competition={null}
          judges={judges}
          competitions={competitions}
          onChanged={async () => {
            await loadJudges();
            await loadCompetitions({ silent: true });
            window.dispatchEvent(new Event('admin-data-changed'));
          }}
          onMessage={handleJudgeMessage}
        />
        {createOpen && (
          <CreateJudgeModal
            competitions={competitions}
            defaultCompetitionId=""
            onClose={() => setCreateOpen(false)}
            onCreated={async (judge, _compId, assignedCount) => {
              handleJudgeMessage(
                assignedCount > 1
                  ? `Judge "${judge.name}" created and assigned to all ${assignedCount} active competitions.`
                  : `Judge "${judge.name}" created.`
              );
              await loadJudges();
              await loadCompetitions({ silent: true });
              window.dispatchEvent(new Event('admin-data-changed'));
            }}
          />
        )}
      </div>
    );
  }

  return (
    <div className="ios-slide-enter w-full space-y-6">
      <AdminPageHeader
        description="Manage check-in, judges and scoring."
        actions={
          <>
            <AdminButton variant="secondary" onClick={openJudgesView}>
              <Gavel className="h-3.5 w-3.5 text-[#fb784b]" aria-hidden="true" />
              Active judges
              <span className="ml-0.5 rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] font-bold text-zinc-200 tabular-nums">
                {judges.length}
              </span>
            </AdminButton>
            <AdminButton variant="secondary" onClick={() => { loadCompetitions(); loadJudges(); }}>
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" /> Refresh
            </AdminButton>
            <AdminButton onClick={() => setCreateOpen(true)}>
              <UserPlus className="h-4 w-4" aria-hidden="true" /> Create judge
            </AdminButton>
          </>
        }
      />

      <AdminToast message={flash} tone={flashError ? 'error' : 'success'} onClose={() => setFlash('')} />
      {error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-200">
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
            {error}
          </span>
          <AdminButton variant="secondary" onClick={() => loadCompetitions()}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Retry
          </AdminButton>
        </div>
      )}

      <CompetitionPicker
        competitions={competitions}
        loading={loading}
        onRefresh={() => loadCompetitions()}
        competitionHref={(id) => ({ search: `?${competitionParams(id)}` })}
      />

      {createOpen && (
        <CreateJudgeModal
          competitions={competitions}
          defaultCompetitionId=""
          onClose={() => setCreateOpen(false)}
          onCreated={async (judge, _compId, assignedCount) => {
            handleJudgeMessage(
              assignedCount > 1
                ? `Judge "${judge.name}" created and assigned to all ${assignedCount} active competitions. Open "Active judges" to copy their link.`
                : `Judge "${judge.name}" created. Open "Active judges" to copy their link.`
            );
            await loadJudges();
            await loadCompetitions({ silent: true });
            window.dispatchEvent(new Event('admin-data-changed'));
          }}
        />
      )}
    </div>
  );
}
