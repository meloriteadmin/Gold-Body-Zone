import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Plus,
  Search,
  Trophy,
  UserPlus,
} from 'lucide-react';
import { CompetitionCard } from '../components/admin/CompetitionCard.jsx';
import { CompetitionFormModal } from '../components/admin/CompetitionFormModal.jsx';
import { ManualRegistrationModal } from '../components/admin/ManualRegistrationModal.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { apiClient } from '../lib/apiClient.js';
import { isCurrentCompetition } from '../utils/competitionHelpers.js';

export function ManageCompetitionsPage() {
  const { accessToken } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const showingOtherCompetitions = searchParams.get('view') === 'other';

  const [competitions, setCompetitions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [competitionSearch, setCompetitionSearch] = useState('');
  const [manualRegistrationOpen, setManualRegistrationOpen] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingCompetition, setEditingCompetition] = useState(null);
  const currentCompetitions = competitions.filter(isCurrentCompetition);
  const displayedCompetitions = showingOtherCompetitions
    ? competitions.filter((competition) => !isCurrentCompetition(competition))
    : currentCompetitions;
  const search = competitionSearch.trim().toLowerCase();
  const visibleCompetitions = displayedCompetitions.filter((competition) =>
    [competition.name, competition.competitionType, competition.venue].some((value) =>
      value?.toLowerCase().includes(search)
    )
  );

  const loadCompetitions = useCallback(async ({ silent = false } = {}) => {
    if (!silent) { setLoading(true); setError(''); }
    try {
      const data = await apiClient.fetchAdminCompetitions(accessToken, {
        history: false,
      });
      setCompetitions(data.competitions || []);
    } catch (err) {
      if (!silent) setError(err.message || 'Failed to load competitions.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [accessToken]);

  useEffect(() => {
    loadCompetitions();
  }, [loadCompetitions]);

  useEffect(() => {
    const refresh = () => loadCompetitions({ silent: true });
    window.addEventListener('admin-data-changed', refresh);
    return () => window.removeEventListener('admin-data-changed', refresh);
  }, [loadCompetitions]);

  useEffect(() => {
    if (searchParams.get('add') === '1') {
      setEditingCompetition(null);
      setModalOpen(true);
      searchParams.delete('add');
      setSearchParams(searchParams, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const handleSaveCompetition = async (
    payload,
    { posterFile, removePoster } = {}
  ) => {
    let savedCompetition;
    if (editingCompetition) {
      const res = await apiClient.updateCompetition(
        accessToken,
        editingCompetition.id,
        payload
      );
      savedCompetition = res.competition;

      if (removePoster) {
        const removeRes = await apiClient.removeCompetitionPoster(
          accessToken,
          editingCompetition.id
        );
        savedCompetition = removeRes.competition;
      } else if (posterFile) {
        const posterRes = await apiClient.uploadCompetitionPoster(
          accessToken,
          editingCompetition.id,
          posterFile
        );
        savedCompetition = posterRes.competition;
      }
    } else {
      const res = await apiClient.createCompetition(accessToken, payload);
      savedCompetition = res.competition;

      if (posterFile && savedCompetition?.id) {
        const posterRes = await apiClient.uploadCompetitionPoster(
          accessToken,
          savedCompetition.id,
          posterFile
        );
        savedCompetition = posterRes.competition;
      }
    }

    await loadCompetitions();
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* Header Bar */}
      <div className="flex flex-col justify-between gap-4 rounded-2xl border border-white/[0.08] bg-[#222222] p-5 sm:flex-row sm:items-center">
        <div>
          <h2 className="font-display text-2xl font-extrabold tracking-wide text-white uppercase">
            {showingOtherCompetitions ? 'Other Competitions' : 'Current Competitions'}
          </h2>
          <p className="mt-0.5 text-xs text-[#A1A1AA]">
            {showingOtherCompetitions
              ? 'Drafts, hidden competitions, and past events awaiting completion.'
              : 'Published competitions that are underway or upcoming.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Link
            to={showingOtherCompetitions ? '/admin/competitions' : '/admin/competitions?view=other'}
            className="inline-flex items-center rounded-xl border border-white/10 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:border-[#F15A24]/50"
          >
            {showingOtherCompetitions ? 'Current Competitions' : 'Drafts & Other Competitions'}
          </Link>
          {!showingOtherCompetitions && (
            <button
              type="button"
              onClick={() => setManualRegistrationOpen(true)}
              disabled={currentCompetitions.length === 0}
              className="inline-flex items-center gap-2 rounded-xl border border-white/10 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:border-[#F15A24]/50 disabled:opacity-50"
            >
              <UserPlus className="h-4 w-4 text-[#F15A24]" />
              Manual Registration
            </button>
          )}
          {!showingOtherCompetitions && (
            <button
              type="button"
              onClick={() => {
                setEditingCompetition(null);
                setModalOpen(true);
              }}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#F15A24] to-[#E94B16] px-5 py-2.5 text-xs font-bold tracking-wider text-white uppercase shadow-lg shadow-[#F15A24]/25 transition-all hover:brightness-110"
            >
              <Plus className="h-4 w-4" />
              <span>Add Competition</span>
            </button>
          )}
        </div>
      </div>

      {successMsg && (
        <div
          role="status"
          className="flex items-center gap-2.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-xs font-medium text-emerald-200"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{successMsg}</span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2.5 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-xs font-medium text-red-200"
        >
          <AlertCircle className="h-4 w-4 shrink-0 text-red-400" />
          <span>{error}</span>
        </div>
      )}

      {displayedCompetitions.length > 0 && (
        <label className="relative block">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-zinc-500" />
          <input
            type="search"
            aria-label="Search competitions"
            placeholder="Search competitions by name, type, or venue"
            value={competitionSearch}
            onChange={(event) => setCompetitionSearch(event.target.value)}
            className="w-full rounded-xl border border-white/10 bg-[#171717] py-2.5 pr-4 pl-10 text-sm text-white placeholder-zinc-500"
          />
        </label>
      )}

      {loading ? (
        <div className="flex items-center justify-center rounded-2xl border border-white/10 bg-[#222222] py-20">
          <Loader2 className="h-7 w-7 animate-spin text-[#F15A24]" />
        </div>
      ) : visibleCompetitions.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/15 bg-[#222222] px-6 py-16 text-center">
          <Trophy className="h-10 w-10 text-[#F15A24]" />
          <h3 className="font-display mt-4 text-2xl font-bold tracking-wide text-white uppercase">
            {search && displayedCompetitions.length > 0
              ? 'No Matching Competitions'
              : showingOtherCompetitions ? 'No Other Competitions' : 'No Current Competitions'}
          </h3>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {visibleCompetitions.map((comp) => (
            <CompetitionCard
              key={comp.id}
              competition={comp}
            />
          ))}
        </div>
      )}

      {/* Add / Edit Competition Modal */}
      <CompetitionFormModal
        isOpen={modalOpen}
        editingCompetition={editingCompetition}
        onClose={() => {
          setModalOpen(false);
          setEditingCompetition(null);
        }}
        onSave={handleSaveCompetition}
      />
      {manualRegistrationOpen && (
        <ManualRegistrationModal
          isOpen
          competitions={currentCompetitions}
          onClose={() => setManualRegistrationOpen(false)}
          onSuccess={(registration) => {
            setSuccessMsg(`Registered ${registration.participantName} (${registration.registrationCode}).`);
          }}
        />
      )}
    </div>
  );
}
