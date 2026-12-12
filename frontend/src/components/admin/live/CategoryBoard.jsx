import { useEffect, useState } from 'react';
import { ArrowLeft, Plus } from 'lucide-react';
import { apiClient } from '../../../lib/apiClient.js';
import { CategoryBreakdownPanel } from '../CategoryBreakdownPanel.jsx';
import { ParticipantEditModal } from '../ParticipantEditModal.jsx';
import { VerificationDesk } from './VerificationDesk.jsx';
import { ManualRegistrationModal } from '../ManualRegistrationModal.jsx';
import { Banner, GhostButton } from './liveUi.jsx';

/**
 * Category-wise board for a competition: every category → its participants with
 * trunk numbers. Everything (including trunk numbers) can be edited.
 */
export function CategoryBoard({ competition, onBack }) {
  const [categories, setCategories] = useState([]);
  const [editing, setEditing] = useState(null);
  const [refreshAfterEdit, setRefreshAfterEdit] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [flash, setFlash] = useState('');
  const [manualOpen, setManualOpen] = useState(false);
  const [manualCompetition, setManualCompetition] = useState(null);
  const [manualCategoryId, setManualCategoryId] = useState('');
  const [error, setError] = useState('');
  const [rangeDrafts, setRangeDrafts] = useState({});
  const [savingRange, setSavingRange] = useState('');
  const openManual = async (categoryId = '') => {
    try {
      const result = await apiClient.fetchAdminCompetition(null, competition.id);
      setManualCompetition(result.competition);
      setManualCategoryId(categoryId);
      setManualOpen(true);
    } catch (err) {
      setError(err.message || 'Could not load competition categories.');
    }
  };
  const deleteParticipant = async (person) => {
    if (!window.confirm(`Delete ${person.participantName} from the active line-up? Their registration will be marked Cancelled and their payment record will be kept. You can restore them by editing the registration status.`)) return;
    try {
      await apiClient.updateRegistrationStatus(null, person.id, 'CANCELLED');
      setFlash(`${person.participantName} removed from the active line-up.`);
      setRefreshKey((key) => key + 1);
    } catch (err) {
      setError(err.message || 'Could not remove participant.');
    }
  };
  useEffect(() => {
    if (!flash) return undefined;
    const timer = window.setTimeout(() => setFlash(''), 3500);
    return () => window.clearTimeout(timer);
  }, [flash]);

  useEffect(() => {
    apiClient
      .fetchCategoryBoard(competition.id)
      .then((data) => {
        setCategories(data.categories || []);
        setRangeDrafts(Object.fromEntries((data.categories || []).map((c) => [c.id, { start: c.trunkStart ?? '', end: c.trunkEnd ?? '' }])));
      })
      .catch(() => setCategories([]));
  }, [competition.id]);

  const saveRange = async (category) => {
    const draft = rangeDrafts[category.id] || {};
    setSavingRange(category.id);
    setError('');
    try {
      await apiClient.setCategoryTrunkRange(competition.id, category.id, draft.start, draft.end);
      setCategories((prev) => prev.map((c) => c.id === category.id ? { ...c, trunkStart: Number(draft.start), trunkEnd: Number(draft.end) } : c));
      setRefreshKey((key) => key + 1);
      setFlash(`${category.name}: trunk numbers ${draft.start}–${draft.end} saved.`);
    } catch (err) {
      setError(err.message || 'Could not save this trunk range.');
    } finally { setSavingRange(''); }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-white/[0.08] bg-gradient-to-br from-[#222222] to-[#171717] p-5">
        <GhostButton onClick={onBack} className="px-2.5" title="All competitions" aria-label="All competitions"><ArrowLeft className="h-4 w-4" /></GhostButton>
        <div>
          <p className="text-[10px] font-bold tracking-[0.2em] text-[#F15A24] uppercase">Category board</p>
          <h2 className="font-display text-2xl font-extrabold text-white uppercase">{competition.name}</h2>
        </div>
        <button type="button" onClick={() => openManual()} className="ml-auto inline-flex items-center gap-1.5 rounded-xl bg-[#F15A24] px-3.5 py-2 text-xs font-bold text-white"><Plus className="h-4 w-4" /> Manual registration</button>
      </div>
      {flash && <Banner tone="success" onClose={() => setFlash('')}>{flash}</Banner>}
      {error && <Banner tone="error" onClose={() => setError('')}>{error}</Banner>}
      <section className="rounded-2xl border border-white/10 bg-[#171717] p-4 sm:p-5" aria-labelledby="trunk-ranges-title">
        <h3 id="trunk-ranges-title" className="font-display text-xl font-bold text-white">1. Set trunk number ranges</h3>
        <p className="mt-1 text-sm text-zinc-300">Give each category its own range before assigning numbers. Ranges cannot overlap, and a participant cannot receive a number outside their category.</p>
        <div className="mt-4 grid gap-3 lg:grid-cols-2">
          {categories.map((category) => (
            <div key={category.id} className="rounded-xl border border-white/10 bg-[#222222] p-4">
              <p className="font-semibold text-white">{category.name}</p>
              <p className="mb-3 text-xs text-zinc-400">{category.trunkStart != null ? `Current range: ${category.trunkStart}–${category.trunkEnd}` : 'No range set yet'}</p>
              <div className="flex flex-wrap items-end gap-2">
                <label className="min-w-24 flex-1 text-sm text-zinc-200">From<input type="number" min="1" max="99999" inputMode="numeric" value={rangeDrafts[category.id]?.start ?? ''} onChange={(event) => setRangeDrafts((prev) => ({ ...prev, [category.id]: { ...prev[category.id], start: event.target.value } }))} className="mt-1 h-11 w-full rounded-lg border border-white/20 bg-[#141414] px-3 text-base text-white" /></label>
                <label className="min-w-24 flex-1 text-sm text-zinc-200">To<input type="number" min="1" max="99999" inputMode="numeric" value={rangeDrafts[category.id]?.end ?? ''} onChange={(event) => setRangeDrafts((prev) => ({ ...prev, [category.id]: { ...prev[category.id], end: event.target.value } }))} className="mt-1 h-11 w-full rounded-lg border border-white/20 bg-[#141414] px-3 text-base text-white" /></label>
                <button type="button" disabled={savingRange === category.id} onClick={() => saveRange(category)} className="h-11 rounded-lg bg-[#F15A24] px-4 text-sm font-bold text-white disabled:opacity-50">{savingRange === category.id ? 'Saving…' : 'Save range'}</button>
              </div>
            </div>
          ))}
        </div>
      </section>
      <VerificationDesk competition={competition} embedded onBack={onBack} onManual={() => openManual()} onSaved={() => setRefreshKey((key) => key + 1)} />
      <CategoryBreakdownPanel
        competitionId={competition.id}
        mode="expand"
        refreshKey={refreshKey}
        title="Categories & Participants"
        onEditParticipant={(p, reload) => {
          setEditing(p);
          setRefreshAfterEdit(() => reload);
        }}
        onAddManual={openManual}
        onDeleteParticipant={deleteParticipant}
        hideCancelled
      />
      {editing && (
        <ParticipantEditModal
          participant={editing}
          categories={categories}
          competitionId={competition.id}
          onClose={() => {
            setEditing(null);
            refreshAfterEdit?.();
          }}
          onSaved={(updated, opts) => {
            if (!opts?.keepOpen) setEditing(null);
            else setEditing(updated);
            setFlash(updated.categoryId !== editing.categoryId && editing.trunkNumber != null && updated.trunkNumber == null
              ? `${updated.participantName} moved to ${updated.category?.name || 'the matching category'}. Assign a new trunk number from that category’s range.`
              : `${updated.participantName} updated.`);
            setRefreshKey((k) => k + 1);
          }}
        />
      )}
      {manualOpen && manualCompetition && <ManualRegistrationModal isOpen competitions={[manualCompetition]} selectedCompetitionId={competition.id} initialCategoryId={manualCategoryId} onClose={() => setManualOpen(false)} onSuccess={() => { setManualOpen(false); setFlash('Participant registered. Search to verify or edit the trunk number.'); setRefreshKey((k) => k + 1); }} />}
    </div>
  );
}
