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

  const setRank = (id, rank) =>
    setRanks((prev) => {
      const next = { ...prev };
      if (!rank) {
        delete next[id];
        return next;
      }
      // If another athlete already holds this score, move it cleanly to this athlete
      Object.keys(next).forEach((otherId) => {
        if (otherId !== id && next[otherId] === rank) {
          delete next[otherId];
        }
      });
      next[id] = rank;
      return next;
    });

  return (
    <>
      <p className="mt-3 text-sm font-semibold text-black">
        Give each athlete a different score. <strong>{n} = best, 1 = lowest.</strong>
      </p>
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
const PLACING_ORDER = [
  'Category Winner',
  'Overall Champion',
  'First Runner-Up',
  'Second Runner-Up',
];

function isPlacingTitle(title) {
  const norm = String(title || '').trim().toLowerCase();
  return PLACING_ORDER.some((t) => t.toLowerCase() === norm);
}

function placingRank(title) {
  const norm = String(title || '').trim().toLowerCase();
  const idx = PLACING_ORDER.findIndex((t) => t.toLowerCase() === norm);
  return idx === -1 ? 999 : idx;
}

function Form3({ heat, onSubmit, busy }) {
  const orderedTitles = useMemo(() => {
    const raw = Array.isArray(heat.titles) ? heat.titles : [];
    return [...raw].sort((a, b) => {
      const ap = isPlacingTitle(a) ? 0 : 1;
      const bp = isPlacingTitle(b) ? 0 : 1;
      if (ap !== bp) return ap - bp;
      if (ap === 0) return placingRank(a) - placingRank(b);
      return 0;
    });
  }, [heat.titles]);

  const [picks, setPicks] = useState({}); // { [title]: participantId }
  const [confirm, setConfirm] = useState(false);
  const byId = useMemo(() => new Map(heat.participants.map((p) => [p.id, p])), [heat.participants]);

  // Which placing title each athlete is currently picked for
  const placingTakenByAthlete = useMemo(() => {
    const map = new Map();
    orderedTitles.forEach((t) => {
      if (isPlacingTitle(t) && picks[t]) {
        map.set(picks[t], t);
      }
    });
    return map;
  }, [orderedTitles, picks]);

  const pickedCount = orderedTitles.filter((t) => Boolean(picks[t])).length;
  const complete = orderedTitles.length > 0 && pickedCount === orderedTitles.length;

  const selectForTitle = (title, participantId) => {
    setPicks((prev) => {
      if (isPlacingTitle(title)) {
        const alreadyFor = placingTakenByAthlete.get(participantId);
        if (alreadyFor && alreadyFor !== title) return prev;
      }
      if (prev[title] === participantId) {
        const next = { ...prev };
        delete next[title];
        return next;
      }
      return { ...prev, [title]: participantId };
    });
  };

  const confirmLines = orderedTitles.map((t) => `${t} → Trunk #${byId.get(picks[t])?.trunkNumber}`);

  return (
    <>
      <p className="mt-3 text-sm font-semibold text-black">
        Pick exactly 1 athlete for each title below. An athlete can win only <strong>one placing title</strong>, but can also win any award titles.
      </p>

      <div className="mt-4 space-y-5">
        {orderedTitles.map((title) => {
          const placing = isPlacingTitle(title);
          const selectedId = picks[title] || '';
          return (
            <section key={title} className="overflow-hidden rounded-xl border-2 border-black">
              <div className="flex items-center justify-between gap-2 border-b-2 border-black bg-black/5 px-3 py-2">
                <h2 className="font-display text-lg font-extrabold tracking-wide text-black uppercase">
                  {title}: pick 1
                </h2>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                  placing ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-800'
                }`}>
                  {placing ? 'Placing' : 'Award'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 p-2.5 sm:grid-cols-3">
                {heat.participants.map((p) => {
                  const isSelected = selectedId === p.id;
                  const takenByPlacing = placing ? placingTakenByAthlete.get(p.id) : null;
                  const disabled = Boolean(placing && takenByPlacing && takenByPlacing !== title);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      disabled={disabled || busy}
                      onClick={() => selectForTitle(title, p.id)}
                      className={`flex min-h-[54px] flex-col items-center justify-center rounded-xl border-2 px-2 py-2 text-center transition-colors ${
                        isSelected
                          ? 'border-red-600 bg-red-600 text-white'
                          : disabled
                            ? 'cursor-not-allowed border-black/10 bg-black/[0.04] text-black/30'
                            : 'border-black/20 bg-white text-black hover:border-red-500 hover:bg-red-50'
                      }`}
                    >
                      <span className="font-display text-2xl leading-none font-extrabold">
                        #{p.trunkNumber ?? '—'}
                      </span>
                      {disabled && (
                        <span className="mt-1 text-[9px] font-bold leading-tight uppercase">
                          {takenByPlacing}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>

      <div className="sticky bottom-0 mt-4 -mx-4 border-t-2 border-black/10 bg-white px-4 py-3 sm:-mx-6 sm:px-6">
        <div className="flex items-center gap-2">
          <p className="flex-1 text-sm font-bold text-black tabular-nums">
            {pickedCount} of {orderedTitles.length} titles selected
          </p>
          <button
            type="button"
            onClick={() => setPicks({})}
            disabled={pickedCount === 0 || busy}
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
          title="Submit your title picks?"
          lines={confirmLines}
          busy={busy}
          onCancel={() => setConfirm(false)}
          onConfirm={async () => {
            await onSubmit({ titles: picks });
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
  const [lastFailedPayload, setLastFailedPayload] = useState(null);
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
    setLastFailedPayload(null);
    try {
      await apiClient.submitJudgeScoringSheet(token, state.heat.id, payload);
      await load();
    } catch (err) {
      const raw = String(err?.message || '');
      const isTechnical =
        !raw
        || /prisma\.|invocation:|argument .* is missing|does not exist|P20\d\d|ECONNREFUSED|sql|syntax error/i.test(raw)
        || (err?.status >= 500);
      setNotice(isTechnical ? "Couldn't submit your sheet. Please try again." : raw);
      setLastFailedPayload(payload);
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
            {notice && (
              <div role="alert" className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">
                <span>{notice}</span>
                {lastFailedPayload && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => submit(lastFailedPayload)}
                    className="rounded-md bg-red-600 px-3 py-1 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-50"
                  >
                    Retry
                  </button>
                )}
              </div>
            )}
            {state.heat.round === 1 && <Form1 heat={state.heat} onSubmit={submit} busy={busy} />}
            {state.heat.round === 2 && <Form2 heat={state.heat} onSubmit={submit} busy={busy} />}
            {state.heat.round === 3 && <Form3 key={state.heat.id} heat={state.heat} onSubmit={submit} busy={busy} />}
          </div>
        )}
      </div>
    </div>
  );
}