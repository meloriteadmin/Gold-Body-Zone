import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  Plus,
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
import { CompetitionFormModal } from '../components/admin/CompetitionFormModal.jsx';
import { ManualRegistrationModal } from '../components/admin/ManualRegistrationModal.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { apiClient } from '../lib/apiClient.js';
import { isCurrentCompetition, isPastEvent } from '../utils/competitionHelpers.js';

export function ManageCompetitionsPage() {
  const { accessToken } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [competitions, setCompetitions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [competitionSearch, setCompetitionSearch] = useState('');
  const [manualRegistrationOpen, setManualRegistrationOpen] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingCompetition, setEditingCompetition] = useState(null);
  const currentCompetitions = competitions.filter(isCurrentCompetition);
  const search = competitionSearch.trim().toLowerCase();
  const visibleCompetitions = competitions.filter((competition) =>
    [competition.name, competition.competitionType, competition.venue].some((value) =>
      value?.toLowerCase().includes(search)
    )
  );
  const competitionGroups = [
    {
      title: 'Published & Upcoming',
      competitions: visibleCompetitions.filter(isCurrentCompetition),
    },
    {
      title: 'Past Events Awaiting Completion',
      competitions: visibleCompetitions.filter(
        (competition) => competition.isPublished && isPastEvent(competition.eventDate)
      ),
    },
    {
      title: 'Drafts & Hidden',
      competitions: visibleCompetitions.filter((competition) => !competition.isPublished),
    },
  ];

  const loadCompetitions = useCallback(async ({ silent = false } = {}) => {
    if (!silent) { setLoading(true); setError(''); }
    try {
      const data = await apiClient.fetchAdminCompetitions(accessToken, {
        history: false,
      });
      setCompetitions(data.competitions || []);
    } catch (err) {
      if (!silent) setError(humanizeError(err.message, 'Failed to load competitions.'));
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
      <AdminPageHeader
        description="Completed competitions move to History."
        actions={
          <>
            <AdminButton
              variant="secondary"
              onClick={() => setManualRegistrationOpen(true)}
              disabled={currentCompetitions.length === 0}
            >
              <UserPlus className="h-4 w-4 text-[#F15A24]" aria-hidden="true" />
              Manual registration
            </AdminButton>
            <AdminButton
              onClick={() => {
                setEditingCompetition(null);
                setModalOpen(true);
              }}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Add competition</span>
            </AdminButton>
          </>
        }
      />

      <AdminToast message={successMsg} onClose={() => setSuccessMsg('')} />

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-xs font-medium text-red-200"
        >
          <div className="flex items-center gap-2.5">
            <AlertCircle className="h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
            <span>{error}</span>
          </div>
          <AdminButton variant="secondary" onClick={() => loadCompetitions()}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry
          </AdminButton>
        </div>
      )}

      {competitions.length > 0 && (
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <AdminSearchBar
            value={competitionSearch}
            onChange={(event) => setCompetitionSearch(event.target.value)}
            onClear={() => setCompetitionSearch('')}
            ariaLabel="Search competitions"
            placeholder="Search competitions by name, type, or venue"
          />
          <div className="flex flex-wrap items-center gap-2">
            <AdminStatChip
              value={visibleCompetitions.length}
              label={search ? 'matching' : visibleCompetitions.length === 1 ? 'competition' : 'competitions'}
            />
          </div>
        </div>
      )}

      {loading ? (
        <div aria-busy="true" aria-label="Loading competitions" className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((n) => <AdminSkeletonCard key={n} rows={3} />)}
        </div>
      ) : visibleCompetitions.length === 0 ? (
        <AdminEmptyState
          icon={Trophy}
          title={search && competitions.length > 0 ? 'No matching competitions' : 'No competitions yet'}
          description={
            search && competitions.length > 0
              ? 'Try another name, type, or venue, or clear your search.'
              : 'Create your first competition to start accepting registrations.'
          }
          action={
            search && competitions.length > 0 ? (
              <AdminButton variant="secondary" onClick={() => setCompetitionSearch('')}>
                Clear search
              </AdminButton>
            ) : (
              <AdminButton
                onClick={() => {
                  setEditingCompetition(null);
                  setModalOpen(true);
                }}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add competition
              </AdminButton>
            )
          }
        />
      ) : (
        <div className="space-y-6">
          {competitionGroups.filter((group) => group.competitions.length > 0).map((group) => (
            <section key={group.title} className="space-y-3">
              <h3 className="text-sm font-semibold text-zinc-200">
                {group.title}{' '}
                <span className="font-normal text-zinc-400 tabular-nums">({group.competitions.length})</span>
              </h3>
              <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
                {group.competitions.map((comp) => (
                  <CompetitionCard key={comp.id} competition={comp} />
                ))}
              </div>
            </section>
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