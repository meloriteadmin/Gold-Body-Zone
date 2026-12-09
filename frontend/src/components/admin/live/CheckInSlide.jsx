import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Hash,
  Loader2,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { apiClient } from '../../../lib/apiClient.js';
import { ManualRegistrationModal } from '../ManualRegistrationModal.jsx';
import { ParticipantEditModal } from '../ParticipantEditModal.jsx';
import {
  Banner,
  IosNavBar,
  IosSegmentedControl,
  TrunkBadge,
} from './liveUi.jsx';

function statusBadge(p) {
  if (p.registrationStatus === 'CANCELLED') {
    return <span className="rounded-md bg-red-500/15 px-2 py-0.5 text-[10px] font-bold text-red-300 uppercase">Removed</span>;
  }
  if (p.paymentStatus !== 'PAID') {
    return <span className="rounded-md bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-300 uppercase">{p.paymentStatus}</span>;
  }
  if (p.verifiedAt) {
    return <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300 uppercase"><ShieldCheck className="h-3 w-3" /> Verified</span>;
  }
  return <span className="rounded-md bg-blue-500/15 px-2 py-0.5 text-[10px] font-bold text-blue-300 uppercase">Paid · Waiting</span>;
}

export function CheckInSlide({ competition, initialCategoryId = '', onBack, onDataChanged }) {
  const [board, setBoard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [flash, setFlash] = useState('');
  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [selectedCatId, setSelectedCatId] = useState(initialCategoryId || '');
  const [attendanceFilter, setAttendanceFilter] = useState(initialCategoryId ? 'VERIFIED' : 'WAITING');
  const [showCancelled, setShowCancelled] = useState(false);
  const [editing, setEditing] = useState(null);
  const [busyId, setBusyId] = useState('');
  const [manualOpen, setManualOpen] = useState(false);
  const [manualCompetition, setManualCompetition] = useState(null);
  const searchReqId = useRef(0);

  useEffect(() => {
    if (!flash) return undefined;
    const timer = window.setTimeout(() => setFlash(''), 3500);
    return () => window.clearTimeout(timer);
  }, [flash]);

  const loadBoard = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      const data = await apiClient.fetchCategoryBoard(competition.id);
      setBoard(data);
      setError('');
    } catch (err) {
      if (!silent) setError(err.message || 'Could not load check-in list.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [competition.id]);

  useEffect(() => {
    loadBoard();
  }, [loadBoard]);

  useEffect(() => {
    const refresh = () => loadBoard({ silent: true });
    window.addEventListener('admin-data-changed', refresh);
    return () => window.removeEventListener('admin-data-changed', refresh);
  }, [loadBoard]);

  const runSearch = useCallback(async (q) => {
    const term = q.trim();
    const id = ++searchReqId.current;
    if (!term) {
      setSearchResults([]);
      return;
    }
    setSearching(true);
    try {
      const data = await apiClient.searchCompetitionParticipants(competition.id, term);
      if (id === searchReqId.current) {
        setSearchResults(data.participants || []);
        setError('');
      }
    } catch (err) {
      if (id === searchReqId.current) setError(err.message || 'Search failed.');
    } finally {
      if (id === searchReqId.current) setSearching(false);
    }
  }, [competition.id]);

  useEffect(() => {
    const t = window.setTimeout(() => runSearch(query), 250);
    return () => window.clearTimeout(t);
  }, [query, runSearch]);

  const notifySaved = async (msg) => {
    if (msg) setFlash(msg);
    await loadBoard({ silent: true });
    if (query.trim()) await runSearch(query);
    onDataChanged?.();
  };

  const categories = board?.categories || [];

  const allParticipants = useMemo(() => {
    if (!board) return [];
    const list = [];
    categories.forEach((cat) => {
      (cat.participants || []).forEach((p) => {
        list.push({ ...p, categoryName: cat.name, trunkStart: cat.trunkStart, trunkEnd: cat.trunkEnd });
      });
    });
    (board.uncategorized || []).forEach((p) => list.push({ ...p, categoryName: 'No category' }));
    return list;
  }, [board, categories]);

  const scopedParticipants = useMemo(() => {
    let list = selectedCatId ? allParticipants.filter((p) => p.categoryId === selectedCatId) : allParticipants;
    if (!showCancelled) list = list.filter((p) => p.registrationStatus !== 'CANCELLED');
    return list;
  }, [allParticipants, selectedCatId, showCancelled]);

  const counts = useMemo(() => ({
    VERIFIED: scopedParticipants.filter((p) => p.registrationStatus === 'CONFIRMED' && p.paymentStatus === 'PAID' && p.verifiedAt).length,
    WAITING: scopedParticipants.filter((p) => p.registrationStatus === 'CONFIRMED' && p.paymentStatus === 'PAID' && !p.verifiedAt).length,
    UNPAID: scopedParticipants.filter((p) => p.registrationStatus !== 'CANCELLED' && p.paymentStatus !== 'PAID').length,
    ALL: scopedParticipants.length,
  }), [scopedParticipants]);

  const visibleList = useMemo(() => {
    if (query.trim()) return searchResults;
    if (!selectedCatId) return [];
    if (attendanceFilter === 'VERIFIED') {
      return scopedParticipants.filter((p) => p.registrationStatus === 'CONFIRMED' && p.paymentStatus === 'PAID' && p.verifiedAt);
    }
    if (attendanceFilter === 'WAITING') {
      return scopedParticipants.filter((p) => p.registrationStatus === 'CONFIRMED' && p.paymentStatus === 'PAID' && !p.verifiedAt);
    }
    if (attendanceFilter === 'UNPAID') {
      return scopedParticipants.filter((p) => p.registrationStatus !== 'CANCELLED' && p.paymentStatus !== 'PAID');
    }
    return scopedParticipants;
  }, [query, searchResults, selectedCatId, attendanceFilter, scopedParticipants]);

  const quickVerifyPayment = async (person) => {
    setBusyId(person.id);
    setError('');
    try {
      const res = await apiClient.confirmOnSitePayment(person.id, 'Verified by admin at venue');
      const updated = res.registration;
      await notifySaved(`${updated.participantName} payment verified. Assign trunk number and mark Present.`);
    } catch (err) {
      setError(err.message || 'Could not verify payment.');
    } finally {
      setBusyId('');
    }
  };

  const quickMarkPresent = async (person, { assignTrunk = false } = {}) => {
    setBusyId(person.id);
    setError('');
    try {
      const payload = { verified: true };
      if (assignTrunk && person.trunkNumber == null) {
        const res = await apiClient.fetchNextTrunkNumber(competition.id, person.categoryId);
        payload.trunkNumber = res.nextTrunkNumber;
      }
      const res = await apiClient.updateParticipant(person.id, payload);
      const updated = res.registration;
      await notifySaved(
        `${updated.participantName} marked present${updated.trunkNumber != null ? ` · Trunk #${updated.trunkNumber}` : ''}.`
      );
    } catch (err) {
      setError(err.message || 'Could not mark participant present.');
    } finally {
      setBusyId('');
    }
  };

  const quickUndoPresent = async (person) => {
    setBusyId(person.id);
    setError('');
    try {
      await apiClient.updateParticipant(person.id, { verified: false });
      await notifySaved(`${person.participantName} moved back to waiting check-in.`);
    } catch (err) {
      setError(err.message || 'Could not update attendance.');
    } finally {
      setBusyId('');
    }
  };

  const removeParticipant = async (person) => {
    if (!window.confirm(`Remove ${person.participantName} from the active line-up? Payment records stay safe.`)) return;
    setBusyId(person.id);
    try {
      await apiClient.updateRegistrationStatus(null, person.id, 'CANCELLED');
      await notifySaved(`${person.participantName} removed from active line-up.`);
    } catch (err) {
      setError(err.message || 'Could not remove participant.');
    } finally {
      setBusyId('');
    }
  };

  const openManual = async () => {
    try {
      const res = await apiClient.fetchAdminCompetition(null, competition.id);
      setManualCompetition(res.competition);
      setManualOpen(true);
    } catch (err) {
      setError(err.message || 'Could not open manual registration.');
    }
  };

  const handleSelectCategoryChip = (catId) => {
    setSelectedCatId(catId);
    // Requirement 1: clicking a category defaults to Verified (Attendance) view!
    if (catId) setAttendanceFilter('VERIFIED');
  };

  return (
    <div className="ios-slide-enter space-y-4">
      <IosNavBar
        backLabel={competition.name}
        onBack={onBack}
        title="Check-in & Attendance"
        subtitle="Verified participants appear in the category judging line-up."
        right={(
          <button
            type="button"
            onClick={openManual}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-[#F15A24] px-3.5 text-xs font-bold text-white shadow-sm hover:brightness-110"
          >
            <Plus className="h-4 w-4" /> Manual Add
          </button>
        )}
      />

      {flash && <Banner tone="success" onClose={() => setFlash('')}>{flash}</Banner>}
      {error && <Banner tone="error" onClose={() => setError('')}>{error}</Banner>}

      {/* Search bar */}
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-4 h-5 w-5 -translate-y-1/2 text-zinc-500" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search name, phone, code, trunk #, gym…"
          className="h-12 w-full rounded-2xl border border-white/10 bg-[#1c1c1e] pr-11 pl-12 text-sm text-white placeholder-zinc-500 focus:border-[#F15A24] focus:outline-none"
        />
        {searching ? (
          <Loader2 className="absolute top-1/2 right-4 h-4 w-4 -translate-y-1/2 animate-spin text-[#F15A24]" />
        ) : query ? (
          <button type="button" onClick={() => setQuery('')} className="absolute top-1/2 right-3 -translate-y-1/2 rounded-lg p-1 text-zinc-400 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        ) : null}
      </div>

      {!query.trim() && (
        <div className="space-y-3">
          {/* Category chips */}
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => handleSelectCategoryChip('')}
              className={`min-h-9 rounded-full border px-3.5 text-xs font-bold transition-all ${
                !selectedCatId ? 'border-[#F15A24] bg-[#F15A24] text-white' : 'border-white/10 bg-[#1c1c1e] text-zinc-300 hover:border-white/25'
              }`}
            >
              All Categories
            </button>
            {categories.map((cat) => {
              const active = selectedCatId === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => handleSelectCategoryChip(cat.id)}
                  className={`min-h-9 rounded-full border px-3.5 text-xs font-bold transition-all ${
                    active ? 'border-[#F15A24] bg-[#F15A24] text-white' : 'border-white/10 bg-[#1c1c1e] text-zinc-300 hover:border-white/25'
                  }`}
                >
                  {cat.name}
                  <span className={`ml-1.5 text-[10px] ${active ? 'text-white/90' : 'text-emerald-400'}`}>
                    {cat.summary?.verified || 0}✓
                  </span>
                </button>
              );
            })}
          </div>

          {/* iOS Segmented Control (only shown when a category is selected) */}
          {selectedCatId && (
            <IosSegmentedControl
              value={attendanceFilter}
              onChange={setAttendanceFilter}
              options={[
                { value: 'VERIFIED', label: 'Verified (Present)', count: counts.VERIFIED },
                { value: 'WAITING', label: 'Waiting Check-in', count: counts.WAITING },
                { value: 'UNPAID', label: 'Need Payment', count: counts.UNPAID },
                { value: 'ALL', label: 'All', count: counts.ALL },
              ]}
            />
          )}
        </div>
      )}

      {/* Participant List */}
      {loading && !board ? (
        <div className="flex items-center justify-center rounded-2xl border border-white/10 bg-[#1c1c1e] py-16">
          <Loader2 className="h-6 w-6 animate-spin text-[#F15A24]" />
        </div>
      ) : !query.trim() && !selectedCatId ? (
        <div className="rounded-2xl border border-dashed border-white/15 bg-[#1c1c1e] p-8 text-center">
          <UserCheck className="mx-auto h-9 w-9 text-zinc-500" />
          <p className="mt-2.5 text-sm font-bold text-white">Select a category above or search by name / phone / trunk #</p>
          <p className="mt-1 text-xs text-zinc-400">No participants are shown under &ldquo;All Categories&rdquo;. Tap a category to see its verified (present) athletes.</p>
        </div>
      ) : visibleList.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/15 bg-[#1c1c1e] p-8 text-center">
          <UserCheck className="mx-auto h-9 w-9 text-zinc-500" />
          <p className="mt-2.5 text-sm font-bold text-white">
            {query.trim()
              ? `No participant matches "${query.trim()}".`
              : attendanceFilter === 'VERIFIED'
                ? 'No verified (present) participants yet.'
                : attendanceFilter === 'WAITING'
                  ? 'Everyone who paid is already checked in.'
                  : attendanceFilter === 'UNPAID'
                    ? 'No pending or failed payments.'
                    : 'No participants in this category.'}
          </p>
          {!query.trim() && attendanceFilter === 'VERIFIED' && counts.WAITING > 0 && (
            <button
              type="button"
              onClick={() => setAttendanceFilter('WAITING')}
              className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-[#F15A24] px-4 py-2.5 text-xs font-bold text-white"
            >
              Show {counts.WAITING} Waiting Check-in →
            </button>
          )}
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#1c1c1e] divide-y divide-white/[0.06]">
          {visibleList.map((p) => {
            const isBusy = busyId === p.id;
            const cat = categories.find((c) => c.id === p.categoryId);
            const hasRange = cat?.trunkStart != null && cat?.trunkEnd != null;
            const isPaid = p.paymentStatus === 'PAID' && p.registrationStatus === 'CONFIRMED';
            return (
              <div key={p.id} className="flex flex-wrap items-center gap-3 px-4 py-3.5 hover:bg-white/[0.02]">
                <TrunkBadge value={p.trunkNumber} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate text-sm font-bold text-white">{p.participantName}</p>
                    {statusBadge(p)}
                  </div>
                  <p className="mt-0.5 text-[11px] text-zinc-400">
                    <span className="font-mono text-[#F15A24]">{p.registrationCode}</span>
                    {' · '}{p.categoryName || p.category?.name || 'No category'}
                    {' · '}{p.weightKg ?? '—'} kg · {p.heightCm ?? '—'} cm
                    {' · '}{p.mobileNumber}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {p.registrationStatus !== 'CANCELLED' && p.paymentStatus !== 'PAID' && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => quickVerifyPayment(p)}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
                    >
                      {isBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                      Verify Payment Done
                    </button>
                  )}
                  {isPaid && !p.verifiedAt && (
                    p.trunkNumber == null && hasRange ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => quickMarkPresent(p, { assignTrunk: true })}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-[#F15A24] px-3 py-1.5 text-xs font-bold text-white hover:brightness-110 disabled:opacity-50"
                      >
                        {isBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Hash className="h-3.5 w-3.5" />}
                        Present + Give Trunk
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => quickMarkPresent(p)}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-500 disabled:opacity-50"
                      >
                        {isBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
                        Mark Present
                      </button>
                    )
                  )}
                  {isPaid && p.verifiedAt && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => quickUndoPresent(p)}
                      title="Remove attendance verification"
                      className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-bold text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" /> Present ✓
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setEditing(p)}
                    className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-white/10 bg-[#2c2c2e] px-3 py-1.5 text-xs font-semibold text-zinc-200 hover:border-[#F15A24] hover:text-white"
                  >
                    <Pencil className="h-3.5 w-3.5" /> Edit
                  </button>
                  {p.registrationStatus !== 'CANCELLED' && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => removeParticipant(p)}
                      aria-label={`Remove ${p.participantName}`}
                      className="inline-flex min-h-9 items-center rounded-xl border border-red-500/25 bg-red-500/10 px-2.5 py-1.5 text-xs font-semibold text-red-300 hover:bg-red-500/20"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {!query.trim() && selectedCatId && (
        <label className="inline-flex cursor-pointer items-center gap-2 px-1 text-xs text-zinc-400">
          <input type="checkbox" checked={showCancelled} onChange={(e) => setShowCancelled(e.target.checked)} className="h-4 w-4 accent-[#F15A24]" />
          Show removed / cancelled participants
        </label>
      )}

      {editing && (
        <ParticipantEditModal
          participant={editing}
          categories={categories}
          competitionId={competition.id}
          onClose={() => setEditing(null)}
          onSaved={async (updated, opts) => {
            if (!opts?.keepOpen) setEditing(null);
            else setEditing(updated);
            await notifySaved(
              `${updated.participantName} saved${updated.trunkNumber != null ? ` · Trunk #${updated.trunkNumber}` : ''}.`
            );
          }}
        />
      )}

      {manualOpen && manualCompetition && (
        <ManualRegistrationModal
          isOpen
          competitions={[manualCompetition]}
          selectedCompetitionId={competition.id}
          initialCategoryId={selectedCatId}
          onClose={() => setManualOpen(false)}
          onSuccess={async () => {
            setManualOpen(false);
            await notifySaved('Participant registered. Mark them Present when they arrive.');
          }}
        />
      )}
    </div>
  );
}
