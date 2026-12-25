import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight, CalendarDays, ClipboardCheck, Hash, Loader2, Pencil, Search, Trophy, X } from 'lucide-react';
import { ParticipantCheckInDialog } from '../components/admin/live/ParticipantCheckInDialog.jsx';
import { Banner, GhostButton, PrimaryButton, TrunkBadge } from '../components/admin/live/liveUi.jsx';
import { StatusBadge } from '../components/common/StatusBadge.jsx';
import { apiClient } from '../lib/apiClient.js';
import { formatDate } from '../utils/formatters.js';

const categoryLabels = { HEIGHT: 'Height-based', WEIGHT: 'Weight-based', OPEN: 'Open category' };
const paymentLabels = { PENDING: 'Payment pending', FAILED: 'Payment failed', REFUNDED: 'Refunded' };

function AttendanceCard({ participant, onOpen }) {
  const { age, canCheckIn, category, groupName, heightCm, participantName, paymentStatus, registrationCode,
    registrationStatus, trunkNumber, verifiedAt, weightKg } = participant;
  const checkedIn = Boolean(verifiedAt && trunkNumber != null);
  const measurements = [
    age != null && `Age ${age}`,
    (category?.categoryType !== 'WEIGHT' && heightCm != null) && `${heightCm} cm`,
    (category?.categoryType !== 'HEIGHT' && weightKg != null) && `${weightKg} kg`,
  ].filter(Boolean);

  return (
    <article className="flex min-w-0 flex-col rounded-2xl border border-white/10 bg-[#1a1a1a] p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <TrunkBadge value={trunkNumber} />
        <div className="min-w-0">
          <h3 className="break-words text-base font-bold text-white">{participantName}</h3>
          <p className="mt-1 break-all font-mono text-xs text-[#fb784b]">{registrationCode}</p>
        </div>
      </div>
      <div className="mt-4 flex-1">
        <p className="text-sm font-bold text-white">{category?.name || 'Category unavailable'}{groupName && ` · ${groupName}`}</p>
        {category?.categoryType && <p className="mt-1 text-xs text-zinc-400">{categoryLabels[category.categoryType]}</p>}
        {measurements.length > 0 && <p className="mt-2 text-xs text-zinc-300">{measurements.join(' · ')}</p>}
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3">
        {registrationStatus === 'CANCELLED' ? <StatusBadge variant="cancelled">Cancelled</StatusBadge>
          : !canCheckIn ? <StatusBadge variant="pending">{paymentLabels[paymentStatus] || 'Awaiting confirmation'}</StatusBadge>
            : verifiedAt ? <StatusBadge variant="confirmed">Present</StatusBadge>
              : <StatusBadge variant="draft">Awaiting check-in</StatusBadge>}
        {canCheckIn && (checkedIn ? (
          <GhostButton onClick={onOpen}><Pencil className="size-3.5" aria-hidden="true" /> Edit attendance</GhostButton>
        ) : (
          <PrimaryButton onClick={onOpen}>
            <Hash className="size-3.5" aria-hidden="true" /> {verifiedAt ? 'Assign trunk number' : 'Present + Give Trunk Number'}
          </PrimaryButton>
        ))}
      </div>
    </article>
  );
}

export function AttendancePage() {
  const [input, setInput] = useState('');
  const [cursors, setCursors] = useState([null]);
  const [result, setResult] = useState(null);
  const [revision, setRevision] = useState(0);
  const [selection, setSelection] = useState(null);
  const [notice, setNotice] = useState('');
  const query = input.trim().replace(/\s+/g, ' ');
  const cursor = cursors.at(-1);
  const searchKey = JSON.stringify([query, cursor, revision]);

  useEffect(() => {
    if (!query) return undefined;
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const data = await apiClient.searchAttendanceParticipants(query, cursor);
        if (active) setResult({ key: searchKey, ...data });
      } catch (error) {
        if (active) setResult({ key: searchKey, error: error.message || 'Could not search for participants.' });
      }
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [query, cursor, searchKey]);

  useEffect(() => {
    const refresh = (event) => {
      if (!/^\/admin\/competitions\/[^/]+\/complete$/.test(event.detail?.path || '')) return;
      setCursors([null]);
      setRevision((value) => value + 1);
    };
    window.addEventListener('admin-data-changed', refresh);
    return () => window.removeEventListener('admin-data-changed', refresh);
  }, []);

  const current = query && result?.key === searchKey ? result : null;
  const groups = new Map();
  for (const participant of current?.participants || []) {
    const { competitionId, competition } = participant;
    if (!groups.has(competitionId)) groups.set(competitionId, { competition, participants: [] });
    groups.get(competitionId).participants.push(participant);
  }

  const changeSearch = (text) => {
    setInput(text);
    setCursors([null]);
    setNotice('');
  };

  return (
    <div className="mx-auto max-w-[90rem] space-y-6">
      <section className="rounded-2xl border border-white/10 bg-gradient-to-br from-[#F15A24]/10 via-[#1a1a1a] to-[#1a1a1a] p-5 sm:p-7">
        <h2 className="flex items-center gap-3 font-display text-3xl font-bold tracking-wide text-white uppercase sm:text-4xl">
          <ClipboardCheck className="size-6 shrink-0 text-[#fb784b]" aria-hidden="true" /> Find a participant
        </h2>
        <p className="mt-2 text-sm text-zinc-300">Search current competitions to check in an athlete or edit their attendance.</p>
        <label htmlFor="attendance-search" className="sr-only">Search participants</label>
        <div className="relative mt-5 max-w-3xl">
          <Search className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-[#fb784b]" aria-hidden="true" />
          <input id="attendance-search" type="search" maxLength={120} autoComplete="off" value={input}
            onChange={(event) => changeSearch(event.target.value)} placeholder="Name, registration code, or phone number"
            className="h-13 w-full rounded-xl border border-white/15 bg-[#111] pr-11 pl-12 text-base text-white placeholder:text-zinc-400 focus-visible:border-[#fb784b] focus-visible:outline-none [&::-webkit-search-cancel-button]:hidden" />
          {input && <button type="button" onClick={() => changeSearch('')} aria-label="Clear participant search" className="absolute top-1/2 right-3 -translate-y-1/2 rounded-lg p-2 text-zinc-400 hover:bg-white/10 hover:text-white">
            <X className="size-4" aria-hidden="true" />
          </button>}
        </div>
      </section>

      {notice && <Banner tone="success" onClose={() => setNotice('')}>{notice}</Banner>}

      {query && !current && (
        <p role="status" className="flex items-center justify-center gap-2 py-10 text-sm text-zinc-300">
          <Loader2 className="size-5 animate-spin text-[#fb784b]" aria-hidden="true" /> Searching competitions…
        </p>
      )}
      {current?.error && <Banner tone="error">{current.error} <button type="button" onClick={() => setRevision((value) => value + 1)} className="ml-2 font-bold underline">Retry</button></Banner>}
      {current?.participants && (
        <div className="space-y-6">
          {groups.size === 0 && <p role="status" className="rounded-2xl border border-dashed border-white/15 bg-[#171717] p-8 text-center text-sm text-zinc-300">No registrations in current competitions match “{query}”.</p>}
          {[...groups].map(([id, { competition, participants }]) => (
            <section key={id} aria-label={competition.name} className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-white/10 pb-3">
                <h2 className="font-display text-2xl font-bold text-white">
                  <Link to={`/admin/competitions/${id}?tab=registrations`} className="inline-flex items-center gap-2 hover:text-[#fb784b]">
                    <Trophy className="size-4 shrink-0 text-[#fb784b]" aria-hidden="true" /> {competition.name}
                  </Link>
                </h2>
                {competition.eventDate && <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400"><CalendarDays className="size-4" aria-hidden="true" />{formatDate(competition.eventDate)}</span>}
              </div>
              <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
                {participants.map((participant) => <AttendanceCard key={participant.id} participant={participant} onOpen={() => setSelection(participant)} />)}
              </div>
            </section>
          ))}
          {(cursors.length > 1 || current.nextCursor) && (
            <nav aria-label="Attendance results pages" className="flex flex-wrap items-center justify-center gap-3">
              <GhostButton disabled={cursors.length === 1} onClick={() => setCursors((values) => values.slice(0, -1))}><ArrowLeft className="size-4" aria-hidden="true" /> Previous</GhostButton>
              <span className="text-xs text-zinc-400">Page {cursors.length}</span>
              <GhostButton disabled={!current.nextCursor} onClick={() => setCursors((values) => [...values, current.nextCursor])}>Next <ArrowRight className="size-4" aria-hidden="true" /></GhostButton>
            </nav>
          )}
        </div>
      )}

      {selection && (
        <ParticipantCheckInDialog participant={selection} category={selection.category} allowCompetitionChange onClose={() => setSelection(null)} onSaved={(updated) => {
          setSelection(null);
          const category = updated.category?.name || selection.category?.name;
          setNotice(`${updated.participantName} · ${updated.competition?.name || selection.competition.name} · ${category} · Present, trunk #${updated.trunkNumber}`);
          setRevision((value) => value + 1);
        }} />
      )}
    </div>
  );
}
