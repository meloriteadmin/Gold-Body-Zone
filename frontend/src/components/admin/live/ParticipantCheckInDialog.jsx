import { useEffect, useId, useRef, useState } from 'react';
import { ClipboardCheck, Loader2, X } from 'lucide-react';
import { apiClient } from '../../../lib/apiClient.js';
import { formatDate } from '../../../utils/formatters.js';
import { Banner, GhostButton, PrimaryButton } from './liveUi.jsx';

const inputClass = 'mt-1.5 h-12 w-full rounded-xl border border-white/15 bg-[#111] px-3 text-base font-semibold text-white placeholder-zinc-500 focus:border-[#F15A24] focus:outline-none';

export function ParticipantCheckInDialog({ participant, category, allowCompetitionChange = false, onClose, onSaved }) {
  const dialogRef = useRef(null);
  const titleId = useId();
  const trunkHintId = useId();
  const competitionSelectId = useId();
  const categorySelectId = useId();
  const [age, setAge] = useState(participant.age ?? '');
  const [weight, setWeight] = useState(participant.weightKg ?? '');
  const [height, setHeight] = useState(participant.heightCm ?? '');
  const [trunkNumber, setTrunkNumber] = useState(participant.trunkNumber ?? '');
  const [competitionId, setCompetitionId] = useState(participant.competitionId);
  const [categoryId, setCategoryId] = useState('');
  const [options, setOptions] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const moving = competitionId !== participant.competitionId;
  const destination = options?.competitions?.find((competition) => competition.id === competitionId);
  const availableTypes = new Set(destination?.categories.map((entry) => entry.categoryType));
  const destinationType = destination?.categories.find(({ id }) => id === categoryId)?.categoryType
    ?? (availableTypes.size === 1 ? destination.categories[0].categoryType : null);
  const categoryType = moving ? destinationType : category?.categoryType ?? participant.category?.categoryType;
  const showWeight = categoryType !== 'HEIGHT';
  const showHeight = categoryType !== 'WEIGHT';
  const weightChanged = showWeight && String(weight) !== String(participant.weightKg ?? '');
  const heightChanged = showHeight && String(height) !== String(participant.heightCm ?? '');
  const editing = Boolean(participant.verifiedAt && participant.trunkNumber != null);
  const title = editing ? 'Edit attendance' : participant.verifiedAt ? 'Assign trunk number' : 'Check in participant';
  const submitLabel = moving ? 'Move and mark present' : editing ? 'Save changes' : participant.verifiedAt ? 'Save trunk number' : 'Save and mark present';

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  useEffect(() => {
    if (!allowCompetitionChange) return undefined;
    let active = true;
    apiClient.fetchAttendanceCompetitions()
      .then((data) => { if (active) setOptions(data); })
      .catch((error) => { if (active) setOptions({ error: error.message || 'Could not load competitions.' }); });
    return () => { active = false; };
  }, [allowCompetitionChange]);

  const submit = async (event) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      const { registration } = await apiClient.updateParticipant(participant.id, {
        expectedCompetitionId: participant.competitionId,
        ...(moving && { competitionId, ...(categoryId && { categoryId }) }),
        verified: true,
        trunkNumber: Number(trunkNumber),
        ...(Number(age) !== participant.age && { age: Number(age) }),
        ...(weightChanged && { weightKg: weight === '' ? null : Number(weight) }),
        ...(heightChanged && { heightCm: height === '' ? null : Number(height) }),
      });
      onSaved(registration);
    } catch (err) {
      setError(err.message || 'Could not save check-in.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <dialog ref={dialogRef} aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); if (!saving) onClose(); }}
      className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-2xl border border-white/15 bg-[#191919] text-white shadow-2xl backdrop:bg-black/80 backdrop:backdrop-blur-sm">
      <form onSubmit={submit}>
        <div className="flex items-start justify-between gap-3 border-b border-white/10 p-5 sm:p-6">
          <div>
            <h3 id={titleId} className="font-display text-3xl font-bold text-white">{title}</h3>
            <p className="mt-1 text-sm font-semibold">{participant.participantName}</p>
            <p className="mt-1 text-xs text-zinc-400">
              {[participant.registrationCode, moving ? destination?.name : participant.competition?.name,
                !moving && (category?.name || participant.category?.name || participant.categoryName)].filter(Boolean).join(' · ')}
            </p>
          </div>
          <button type="button" onClick={onClose} disabled={saving} aria-label="Close check-in" className="rounded-lg p-2 text-zinc-400 hover:bg-white/10 hover:text-white disabled:opacity-50">
            <X className="size-5" aria-hidden="true" />
          </button>
        </div>
        <fieldset disabled={saving} className="space-y-4 p-5 sm:p-6">
          {error && <Banner tone="error">{error}</Banner>}
          {allowCompetitionChange && (
            <div className="space-y-4">
              <div>
                <label htmlFor={competitionSelectId} className="block text-sm font-semibold">Competition</label>
                <select id={competitionSelectId} value={competitionId} disabled={!options?.competitions}
                  onChange={(event) => { setCompetitionId(event.target.value); setCategoryId(''); setError(''); }}
                  className={inputClass}>
                  <option value={participant.competitionId}>{participant.competition?.name || 'Current competition'} (current)</option>
                  {options?.competitions?.filter(({ id }) => id !== participant.competitionId).map((competition) => (
                    <option key={competition.id} value={competition.id}>
                      {competition.name}{competition.eventDate ? ` · ${formatDate(competition.eventDate)}` : ''}
                    </option>
                  ))}
                </select>
              </div>
              {options?.error && <p className="text-xs text-amber-300">{options.error}</p>}
              {moving && (
                <div>
                  <label htmlFor={categorySelectId} className="block text-sm font-semibold">Destination category</label>
                  <select id={categorySelectId} value={categoryId} onChange={(event) => { setCategoryId(event.target.value); setError(''); }} className={inputClass}>
                    <option value="">Match from measurements</option>
                    {destination?.categories.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
                  </select>
                </div>
              )}
            </div>
          )}
          <div className={showWeight && showHeight ? 'grid grid-cols-2 gap-3 sm:grid-cols-3' : 'grid grid-cols-2 gap-3'}>
            <label className="text-sm font-semibold">Age
              <input type="number" min="10" max="100" step="1" required value={age} onChange={(event) => setAge(event.target.value)} className={inputClass} />
            </label>
            {showWeight && (
              <label className="text-sm font-semibold">Weight (kg)
                <input type="number" min="25" max="300" step="0.01" required={categoryType === 'WEIGHT'} value={weight} onChange={(event) => setWeight(event.target.value)} className={inputClass} />
              </label>
            )}
            {showHeight && (
              <label className="text-sm font-semibold">Height (cm)
                <input type="number" min="80" max="260" step="0.01" required={categoryType === 'HEIGHT'} value={height} onChange={(event) => setHeight(event.target.value)} className={inputClass} />
              </label>
            )}
          </div>
          <label className="block text-sm font-semibold">Trunk number
            <input type="number" min="1" max="99999" step="1" required autoFocus inputMode="numeric"
              value={trunkNumber} onChange={(event) => setTrunkNumber(event.target.value)} aria-describedby={trunkHintId}
              placeholder="Enter trunk number" className={inputClass} />
          </label>
          <p id={trunkHintId} className="text-xs text-zinc-400">
            {moving && destination ? `Use a trunk number that’s free in ${destination.name}.` : 'Use a unique trunk number for this competition.'}
          </p>
          {(categoryType === 'WEIGHT' && weightChanged || categoryType === 'HEIGHT' && heightChanged) && (
            <p className="text-xs text-zinc-400">The new measurement is checked against this competition’s categories when you save.</p>
          )}
        </fieldset>
        <div className="flex flex-wrap justify-end gap-2 border-t border-white/10 p-5 sm:px-6">
          <GhostButton disabled={saving} onClick={onClose}>Cancel</GhostButton>
          <PrimaryButton type="submit" disabled={saving}>
            {saving ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <ClipboardCheck className="size-4" aria-hidden="true" />}
            {submitLabel}
          </PrimaryButton>
        </div>
      </form>
    </dialog>
  );
}
