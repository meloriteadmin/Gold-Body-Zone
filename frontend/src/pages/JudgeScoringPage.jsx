import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Dumbbell, Loader2, RotateCcw, Send, X } from 'lucide-react';
import { apiClient } from '../lib/apiClient.js';

/**
 * Judge's private scoring screen (/score/:token).
 * Shows ONLY trunk numbers — never participant names or details.
 * Form 1 = mark X (voting), Form 2 = rank, Form 3 = titles.
 */

function FormNumber({ n }) {
  return (
    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-[3px] border-red-600 font-display text-2xl font-extrabold text-red-600">
      {n}
    </span>
  );
}

function SheetHeader({ state }) {
  const { heat, competition, judge } = state;
  const isComparison = heat.heatType === 'COMPARISON';
  const isRealTiebreak = heat.heatType === 'TIEBREAK' || (heat.isTiebreak && !isComparison);
  const roundLabel = heat.roundName || (heat.round === 1 ? 'Elimination round' : heat.round === 2 ? 'Ranking' : 'Title round');
  const titleLine = isComparison
    ? [heat.categoryName, roundLabel].filter(Boolean).join(' · ')
    : [competition?.name, heat.categoryName, roundLabel].filter(Boolean).join(' · ');
  return (
    <div className="flex items-start justify-between gap-3 border-b-2 border-black/80 pb-3">
      <div className="min-w-0">
        <p className="text-[11px] font-bold tracking-wider text-black/60 uppercase">{titleLine}</p>
        <h1 className="font-display text-2xl leading-tight font-extrabold text-black uppercase">
          {roundLabel}
          {isRealTiebreak && <span className="ml-2 rounded bg-red-600 px-1.5 py-0.5 align-middle text-xs text-white">TIE-BREAK</span>}
        </h1>
        <p className="text-[11px] text-black/60">Judge: {judge.name}</p>
      </div>
      <FormNumber n={heat.round} />
    </div>
  );
}

function ConfirmSheet({ title, lines, onCancel, onConfirm, busy }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-3 sm:items-center" role="dialog" aria-modal="true">
      <div className="w-full max-w-md rounded-2xl bg-white p-5 text-black shadow-2xl">
        <h2 className="font-display text-xl font-extrabold uppercase">{title}</h2>
        <div className="mt-3 max-h-[50vh] space-y-1 overflow-y-auto text-sm">
          {lines.map((l, i) => (
            <p key={i} className="rounded-lg bg-black/5 px-3 py-2 font-semibold">{l}</p>
          ))}
        </div>
        <p className="mt-3 text-xs text-black/60">After submitting you cannot change your sheet. Ask the admin to reopen it if needed.</p>
        <div className="mt-4 flex gap-2">
          <button type="button" onClick={onCancel} disabled={busy} className="flex-1 rounded-xl border-2 border-black/20 py-3 text-sm font-bold">Back</button>
          <button type="button" onClick={onConfirm} disabled={busy} className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-red-600 py-3 text-sm font-bold text-white disabled:opacity-60">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Submit
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------- Form 1: X marks ----------------
function Form1({ heat, onSubmit, busy }) {
  const [selected, setSelected] = useState([]);
  const [confirm, setConfirm] = useState(false);
  const limit = heat.selectionLimit;
  const atLimit = Boolean(limit && selected.length >= limit);
  const half = Math.ceil(heat.participants.length / 2);
  const columns = heat.participants.length > 8 ? [heat.participants.slice(0, half), heat.participants.slice(half)] : [heat.participants];
  const byId = new Map(heat.participants.map((p) => [p.id, p]));

  const toggle = (id) => {
    setSelected((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (limit && prev.length >= limit) return prev;
      return [...prev, id];
    });
  };

  return (
    <>
      <p className="mt-3 text-sm font-semibold text-black">
        Procedure: Mark the <u>best</u> competitor(s) with “X”.{' '}
        {limit ? <span className="text-red-600">Select exactly {limit}.</span> : <span className="text-black/60">No limit.</span>}
      </p>
      <div className={`mt-3 grid gap-3 ${columns.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}`}>
        {columns.map((col, ci) => (
          <table key={ci} className="w-full border-2 border-black text-black">
            <thead>
              <tr className="bg-black/5 text-xs font-bold uppercase">
                <th className="border border-black px-2 py-1.5">Number</th>
                <th className="border border-black px-2 py-1.5">Selection</th>
              </tr>
            </thead>
            <tbody>
              {col.map((p) => {
                const on = selected.includes(p.id);
                const disabled = atLimit && !on;
                return (
                  <tr
                    key={p.id}
                    onClick={() => !disabled && toggle(p.id)}
                    aria-disabled={disabled}
                    className={`select-none ${on ? 'cursor-pointer bg-red-50' : disabled ? 'cursor-not-allowed bg-black/[0.03] opacity-45' : 'cursor-pointer'}`}
                  >
                    <td className="border border-black px-2 py-2 text-center font-display text-2xl font-extrabold">{p.trunkNumber ?? '—'}</td>
                    <td className="border border-black px-2 py-1 text-center">
                      <span className={`inline-flex h-10 w-10 items-center justify-center rounded-lg ${on ? 'text-red-600' : 'text-black/10'}`}>
                        <X className="h-9 w-9" strokeWidth={on ? 4 : 2} />
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ))}
      </div>
      <div className="sticky bottom-0 mt-4 -mx-4 border-t-2 border-black/10 bg-white px-4 py-3 sm:-mx-6 sm:px-6">
        <div className="flex items-center gap-2">
          <p className="flex-1 text-sm font-bold text-black tabular-nums">
            {limit ? `${selected.length} of ${limit} selected` : `${selected.length} selected`}
          </p>
          <button type="button" onClick={() => setSelected([])} disabled={!selected.length || busy} className="rounded-xl border-2 border-black/20 px-3 py-3 text-sm font-bold text-black disabled:opacity-40">
            <RotateCcw className="h-4 w-4" />
          </button>
          <button type="button" onClick={() => setConfirm(true)} disabled={busy || (limit ? selected.length !== limit : !selected.length)} className="flex items-center gap-2 rounded-xl bg-red-600 px-6 py-3 text-sm font-bold text-white disabled:opacity-40">
            <Send className="h-4 w-4" /> Submit sheet
          </button>
        </div>
      </div>
      {confirm && (
        <ConfirmSheet
          title={limit ? `Submit your ${limit} picks? You can't change them after.` : 'Submit your X marks?'}
          lines={[`Marked trunk numbers: ${selected.map((id) => byId.get(id)?.trunkNumber).sort((a, b) => a - b).join(', ')}`]}
          busy={busy}
          onCancel={() => setConfirm(false)}
          onConfirm={async () => { await onSubmit({ selected }); setConfirm(false); }}
        />
      )}
    </>
  );
}

// ---------------- Form 2: ranking ----------------
function Form2({ heat, onSubmit, busy }) {
  const n = heat.participants.length;
  const [ranks, setRanks] = useState({});
  const [confirm, setConfirm] = useState(false);
  const used = new Map();
  Object.entries(ranks).forEach(([id, r]) => {
    if (r) used.set(r, [...(used.get(r) || []), id]);
  });
  const duplicates = [...used.entries()].filter(([, ids]) => ids.length > 1).map(([r]) => r);
  const complete = heat.participants.every((p) => ranks[p.id]) && duplicates.length === 0;

  const setRank = (id, rank) => setRanks((prev) => ({ ...prev, [id]: rank }));

  return (
    <>
      <p className="mt-3 text-sm font-semibold text-black">Give every competitor a unique number vote. <strong>{n} = best (1 = lowest); highest total ranks 1st.</strong></p>
      <table className="mt-3 w-full border-2 border-black text-black">
        <thead>
          <tr className="bg-black/5 text-xs font-bold uppercase">
            <th className="border border-black px-2 py-1.5">Competitor Number</th>
            <th className="border border-black px-2 py-1.5">Number Vote (1–{n})</th>
          </tr>
        </thead>
        <tbody>
          {heat.participants.map((p) => {
            const r = ranks[p.id];
            const dup = r && duplicates.includes(r);
            return (
              <tr key={p.id}>
                <td className="w-1/3 border border-black px-2 py-2 text-center font-display text-3xl font-extrabold">{p.trunkNumber ?? '—'}</td>
                <td className="border border-black p-2">
                  <div className="flex flex-wrap justify-center gap-1.5">
                    {Array.from({ length: n }, (_, i) => i + 1).map((rank) => {
                      const takenByOther = used.has(rank) && !(used.get(rank) || []).includes(p.id);
                      const on = r === rank;
                      return (
                        <button
                          type="button"
                          key={rank}
                          onClick={() => setRank(p.id, on ? undefined : rank)}
                          className={`h-11 min-w-11 rounded-lg border-2 font-display text-lg font-extrabold ${
                            on ? (dup ? 'border-red-600 bg-red-600 text-white' : 'border-black bg-black text-white') : takenByOther ? 'border-black/10 text-black/25' : 'border-black/30 text-black'
                          }`}
                        >
                          {rank}
                        </button>
                      );
                    })}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {duplicates.length > 0 && <p className="mt-2 text-sm font-bold text-red-600">Points {duplicates.join(', ')} used more than once.</p>}
      <div className="sticky bottom-0 mt-4 -mx-4 border-t-2 border-black/10 bg-white px-4 py-3 sm:-mx-6 sm:px-6">
        <div className="flex items-center gap-2">
          <p className="flex-1 text-sm font-bold text-black">{Object.values(ranks).filter(Boolean).length} / {n} ranked</p>
          <button type="button" onClick={() => setRanks({})} className="rounded-xl border-2 border-black/20 px-3 py-3 text-sm font-bold text-black"><RotateCcw className="h-4 w-4" /></button>
          <button type="button" onClick={() => setConfirm(true)} disabled={!complete || busy} className="flex items-center gap-2 rounded-xl bg-red-600 px-6 py-3 text-sm font-bold text-white disabled:opacity-40">
            <Send className="h-4 w-4" /> Submit sheet
          </button>
        </div>
      </div>
      {confirm && (
        <ConfirmSheet
          title="Submit your points?"
          lines={[...heat.participants].sort((a, b) => ranks[b.id] - ranks[a.id]).map((p) => `${ranks[p.id]} points → Trunk #${p.trunkNumber}`)}
          busy={busy}
          onCancel={() => setConfirm(false)}
          onConfirm={async () => { await onSubmit({ ranks }); setConfirm(false); }}
        />
      )}
    </>
  );
}

// ---------------- Form 3: titles ----------------
function Form3({ heat, onSubmit, busy }) {
  const [assigned, setAssigned] = useState({}); // { [participantId]: title }
  const [confirm, setConfirm] = useState(false);
  const byId = useMemo(() => new Map(heat.participants.map((p) => [p.id, p])), [heat.participants]);
  const requiredCount = Math.min(heat.titles.length, heat.participants.length);

  const ownerByTitle = useMemo(() => {
    const map = new Map();
    Object.entries(assigned).forEach(([regId, title]) => {
      if (title) map.set(title, regId);
    });
    return map;
  }, [assigned]);

  const assignedCount = ownerByTitle.size;
  const complete = requiredCount > 0 && assignedCount >= requiredCount;

  const handleSelect = (participantId, nextTitle) => {
    setAssigned((prev) => {
      const next = { ...prev };
      if (!nextTitle) {
        delete next[participantId];
      } else {
        // Prevent duplicate assignment across participants
        const existingOwner = Object.entries(next).find(([id, t]) => t === nextTitle && id !== participantId);
        if (existingOwner) return prev;
        next[participantId] = nextTitle;
      }
      return next;
    });
  };

  const confirmLines = heat.titles
    .filter((t) => ownerByTitle.has(t))
    .map((t) => `${t} → Trunk #${byId.get(ownerByTitle.get(t))?.trunkNumber}`);

  return (
    <>
      <p className="mt-3 text-sm font-semibold text-black">
        Assign each title using the dropdown beside each trunk number. Once a title is assigned, it cannot be given to another participant.
      </p>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {heat.titles.map((t) => {
          const ownerId = ownerByTitle.get(t);
          const owner = ownerId ? byId.get(ownerId) : null;
          return (
            <span
              key={t}
              className={`rounded-lg border px-2.5 py-1 text-xs font-bold ${
                owner
                  ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                  : 'border-black/15 bg-black/5 text-black/70'
              }`}
            >
              {t}{owner ? ` → #${owner.trunkNumber}` : ''}
            </span>
          );
        })}
      </div>

      <table className="mt-3 w-full border-2 border-black text-black">
        <thead>
          <tr className="bg-black/5 text-xs font-bold uppercase">
            <th className="border border-black px-3 py-2 text-left">Trunk No.</th>
            <th className="border border-black px-3 py-2 text-left">Assign Title</th>
          </tr>
        </thead>
        <tbody>
          {heat.participants.map((p) => {
            const currentTitle = assigned[p.id] || '';
            return (
              <tr key={p.id} className={currentTitle ? 'bg-red-50' : ''}>
                <td className="w-28 border border-black px-3 py-2.5 text-center font-display text-3xl font-extrabold">
                  #{p.trunkNumber ?? '—'}
                </td>
                <td className="border border-black p-2.5">
                  <select
                    value={currentTitle}
                    onChange={(e) => handleSelect(p.id, e.target.value)}
                    className={`h-12 w-full rounded-xl border-2 px-3 text-sm font-bold focus:outline-none ${
                      currentTitle
                        ? 'border-red-600 bg-white text-red-700'
                        : 'border-black/25 bg-zinc-50 text-black'
                    }`}
                  >
                    <option value="">— No title —</option>
                    {heat.titles.map((title) => {
                      const ownerId = ownerByTitle.get(title);
                      const takenByOther = Boolean(ownerId && ownerId !== p.id);
                      const ownerTrunk = takenByOther ? byId.get(ownerId)?.trunkNumber : null;
                      return (
                        <option key={title} value={title} disabled={takenByOther}>
                          {takenByOther ? `${title} (Assigned to #${ownerTrunk})` : title}
                        </option>
                      );
                    })}
                  </select>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <div className="sticky bottom-0 mt-4 -mx-4 border-t-2 border-black/10 bg-white px-4 py-3 sm:-mx-6 sm:px-6">
        <div className="flex items-center gap-2">
          <p className="flex-1 text-sm font-bold text-black">
            {assignedCount} / {requiredCount} title{requiredCount === 1 ? '' : 's'} assigned
          </p>
          <button
            type="button"
            onClick={() => setAssigned({})}
            disabled={assignedCount === 0}
            className="rounded-xl border-2 border-black/20 px-3 py-3 text-sm font-bold text-black disabled:opacity-40"
            aria-label="Reset selection"
          >
            <RotateCcw className="h-4 w-4" />
          </button>
          <button type="button" onClick={() => setConfirm(true)} disabled={!complete || busy} className="flex items-center gap-2 rounded-xl bg-red-600 px-6 py-3 text-sm font-bold text-white disabled:opacity-40">
            <Send className="h-4 w-4" /> Submit sheet
          </button>
        </div>
      </div>

      {confirm && (
        <ConfirmSheet
          title="Submit your title selections?"
          lines={confirmLines}
          busy={busy}
          onCancel={() => setConfirm(false)}
          onConfirm={async () => {
            const cleanTitles = {};
            heat.titles.forEach((t) => {
              const ownerId = ownerByTitle.get(t);
              if (ownerId) cleanTitles[t] = ownerId;
            });
            await onSubmit({ titles: cleanTitles });
            setConfirm(false);
          }}
        />
      )}
    </>
  );
}

function SubmittedSummary({ state }) {
  const { heat, mySubmission } = state;
  const byId = new Map(heat.participants.map((p) => [p.id, p]));
  const payload = mySubmission?.payload || {};
  let lines = [];
  if (heat.round === 1) {
    lines = [`X marked: ${(payload.selected || []).map((id) => byId.get(id)?.trunkNumber).sort((a, b) => a - b).join(', ')}`];
  } else if (heat.round === 2) {
    lines = Object.entries(payload.ranks || {})
      .sort((a, b) => b[1] - a[1])
      .map(([id, r]) => `${r} points → #${byId.get(id)?.trunkNumber}`);
  } else {
    lines = Object.entries(payload.titles || {}).map(([t, id]) => `${t} → #${byId.get(id)?.trunkNumber}`);
  }
  return (
    <div className="flex min-h-[70vh] flex-col items-center justify-center text-center">
      <CheckCircle2 className="h-16 w-16 text-emerald-500" />
      <h2 className="mt-3 font-display text-3xl font-extrabold text-white uppercase">Sheet submitted</h2>
      <p className="mt-1 text-sm text-zinc-400">{heat.label}</p>
      <div className="mt-5 w-full max-w-sm space-y-1 text-left">
        {lines.map((l, i) => (
          <p key={i} className="rounded-lg bg-white/5 px-3 py-2 text-sm font-semibold text-zinc-200">{l}</p>
        ))}
      </div>
      <p className="mt-6 flex items-center gap-2 text-xs text-zinc-400">
        <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" aria-hidden="true" />
        Your votes are submitted. Waiting for the next round.
      </p>
    </div>
  );
}

export function JudgeScoringPage() {
  const { token } = useParams();
  const [state, setState] = useState(null);
  const [error, setError] = useState('');
  const [fatal, setFatal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const failures = useRef(0);
  const submittingRef = useRef(false);

  const load = useCallback(async () => {
    try {
      const data = await apiClient.fetchJudgeScoringState(token);
      setState(data);
      setError('');
      setFatal(false);
      failures.current = 0;
    } catch (err) {
      failures.current += 1;
      if ([403, 404, 410].includes(err.status)) {
        setFatal(true);
        setError(err.message);
      } else if (failures.current >= 2) {
        setError('Connection problem — retrying…');
      }
    }
  }, [token]);

  useEffect(() => {
    load();
    const timer = window.setInterval(load, 2500);
    return () => window.clearInterval(timer);
  }, [load]);

  // Keep the phone screen awake while judging (where supported)
  useEffect(() => {
    let lock = null;
    const request = async () => {
      try {
        if ('wakeLock' in navigator && document.visibilityState === 'visible') lock = await navigator.wakeLock.request('screen');
      } catch {
        /* not supported */
      }
    };
    request();
    const onVis = () => document.visibilityState === 'visible' && request();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      lock?.release?.().catch(() => {});
    };
  }, []);

  useEffect(() => {
    document.title = 'Judge Sheet';
  }, []);

  const heatId = state?.heat?.id || null;
  const prevHeat = useRef(heatId);
  useEffect(() => {
    if (prevHeat.current !== heatId) {
      prevHeat.current = heatId;
      setNotice('');
    }
  }, [heatId]);

  const submit = async (payload) => {
    if (!state?.heat || submittingRef.current) return;
    submittingRef.current = true;
    setBusy(true);
    setNotice('');
    try {
      await apiClient.submitJudgeScoringSheet(token, state.heat.id, payload);
      await load();
    } catch (err) {
      setNotice(err.message || 'Could not submit. Please try again.');
      await load();
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  };

  const formKey = useMemo(() => `${heatId}:${state?.screen}`, [heatId, state?.screen]);

  if (fatal) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0b0b0b] p-6 text-center text-white">
        <div>
          <AlertCircle className="mx-auto h-12 w-12 text-red-500" />
          <h1 className="mt-3 font-display text-2xl font-extrabold uppercase">Link not valid</h1>
          <p className="mt-2 text-sm text-zinc-400">{error}</p>
        </div>
      </div>
    );
  }

  if (!state) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#0b0b0b] px-4 text-center text-white">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-[#F15A24] to-[#E94B16] shadow-lg shadow-[#F15A24]/25">
          <Dumbbell className="h-6 w-6 text-white" aria-hidden="true" />
        </div>
        <p className="mt-3 font-display text-lg font-extrabold tracking-wide text-white uppercase">
          Gold Body Zone
        </p>
        <div className="mt-5 flex items-center gap-2 text-sm text-zinc-400">
          <Loader2 className="h-4 w-4 animate-spin text-[#F15A24]" aria-hidden="true" />
          <span>Connecting…</span>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0b0b0b] px-3 py-4 sm:px-6">
      <div className="mx-auto max-w-2xl">
        {error && <p className="mb-2 rounded-lg bg-amber-500/15 px-3 py-2 text-center text-xs font-semibold text-amber-300">{error}</p>}

        {state.screen === 'WAITING' && (
          <div className="flex min-h-[85vh] flex-col items-center justify-center text-center">
            <span className="mb-4 inline-flex items-center gap-2 rounded-full border border-[#F15A24]/30 bg-[#F15A24]/10 px-3 py-1 text-xs font-medium text-[#fb784b]">
              <span className="h-2 w-2 animate-pulse rounded-full bg-[#F15A24]" aria-hidden="true" />
              Live standby
            </span>
            <h1 className="font-display text-3xl font-extrabold text-white uppercase">
              Waiting for the next round
            </h1>
            <p className="mt-2 text-sm text-zinc-400">
              Judge {state.judge.name}
            </p>
          </div>
        )}

        {state.screen === 'SUBMITTED' && state.heat && <SubmittedSummary state={state} />}

        {state.screen === 'FORM' && state.heat && (
          <div key={formKey} className="rounded-2xl bg-white p-4 shadow-2xl sm:p-6">
            <SheetHeader state={state} />
            {notice && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{notice}</p>}
            {state.heat.round === 1 && <Form1 heat={state.heat} onSubmit={submit} busy={busy} />}
            {state.heat.round === 2 && <Form2 heat={state.heat} onSubmit={submit} busy={busy} />}
            {state.heat.round === 3 && <Form3 key={state.heat.id} heat={state.heat} onSubmit={submit} busy={busy} />}
          </div>
        )}
      </div>
    </div>
  );
}