import assert from 'node:assert/strict';
import test from 'node:test';
import { computeRound1Results, validateSubmissionPayload } from '../src/services/liveScoring.service.js';

function makeParticipants(n) {
  const map = new Map();
  for (let i = 1; i <= n; i++) {
    map.set(`p${i}`, { id: `p${i}`, trunkNumber: i, participantName: `Athlete ${i}` });
  }
  return map;
}

test('computeRound1Results annotates honest position ranges and orders tied groups by trunk number', () => {
  const participants = makeParticipants(6);
  const rootHeat = {
    id: 'h1',
    round: 1,
    label: '55–65 kg · Elimination 1',
    selectionLimit: 3,
    participantIds: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'],
    submissions: [
      { judgeId: 'j1', payload: { selected: ['p3', 'p1', 'p2'] } },
      { judgeId: 'j2', payload: { selected: ['p3', 'p1', 'p2'] } },
      { judgeId: 'j3', payload: { selected: ['p5', 'p4'] } },
    ],
  };

  const res = computeRound1Results(rootHeat, [rootHeat], participants);
  const top3 = res.rows.slice(0, 3);
  assert.deepEqual(top3.map((r) => r.registrationId), ['p1', 'p2', 'p3']);
  assert.deepEqual(top3.map((r) => r.positionRange), ['1–3', '1–3', '1–3']);
  assert.deepEqual(top3.map((r) => r.tieGroupSize), [3, 3, 3]);

  const mid2 = res.rows.slice(3, 5);
  assert.deepEqual(mid2.map((r) => r.registrationId), ['p4', 'p5']);
  assert.deepEqual(mid2.map((r) => r.positionRange), ['4–5', '4–5']);
  assert.deepEqual(mid2.map((r) => r.tieGroupSize), [2, 2]);

  assert.equal(res.rows[5].registrationId, 'p6');
  assert.equal(res.rows[5].positionRange, '6');
  assert.equal(res.rows[5].tieGroupSize, 1);
  assert.equal(res.tieGroups.length, 2);
});

test('computeRound1Results applies closed tie-break inside a non-cut-off tied group', () => {
  const participants = makeParticipants(5);
  const rootHeat = {
    id: 'h1',
    round: 1,
    label: '55–65 kg · Elimination 1',
    selectionLimit: 4,
    participantIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
    submissions: [
      { judgeId: 'j1', payload: { selected: ['p1', 'p2', 'p3'] } },
      { judgeId: 'j2', payload: { selected: ['p1', 'p2', 'p3'] } },
    ],
  };
  const tiebreak = {
    id: 'tb1',
    parentHeatId: 'h1',
    isTiebreak: true,
    heatType: 'TIEBREAK',
    status: 'CLOSED',
    label: '55–65 kg · Elimination 1 · Tie-break (pos 1)',
    participantIds: ['p1', 'p2', 'p3'],
    submissions: [
      { judgeId: 'j1', payload: { selected: ['p3'] } },
      { judgeId: 'j2', payload: { selected: ['p3'] } },
    ],
  };

  const res = computeRound1Results(rootHeat, [rootHeat, tiebreak], participants);
  // Tie-break winner p3 moves to top of the tied group
  assert.equal(res.rows[0].registrationId, 'p3');
  assert.equal(res.rows[0].tiebreaks[0], 2);
});

test('computeRound1Results supports manual order override and vote overrides with badges', () => {
  const participants = makeParticipants(4);
  const rootHeat = {
    id: 'h1',
    round: 1,
    label: '55–65 kg · Elimination 1',
    selectionLimit: 2,
    participantIds: ['p1', 'p2', 'p3', 'p4'],
    submissions: [
      { judgeId: 'j1', payload: { selected: ['p1', 'p2'] } },
    ],
  };

  // Vote override corrects p3 from 0 -> 3 while preserving judgeVotes=0
  const corrected = computeRound1Results(rootHeat, [rootHeat], participants, { p3: 3 });
  assert.equal(corrected.rows[0].registrationId, 'p3');
  assert.equal(corrected.rows[0].votes, 3);
  assert.equal(corrected.rows[0].judgeVotes, 0);
  assert.equal(corrected.rows[0].voteCorrected, true);

  // Manual order override forces exact sequence and sets manualOrder=true
  const ordered = computeRound1Results(rootHeat, [rootHeat], participants, {}, ['p4', 'p2', 'p1', 'p3']);
  assert.equal(ordered.adminOrdered, true);
  assert.deepEqual(ordered.rows.map((r) => r.registrationId), ['p4', 'p2', 'p1', 'p3']);
  assert.deepEqual(ordered.rows.map((r) => r.positionRange), ['1', '2', '3', '4']);
  assert.ok(ordered.rows.every((r) => r.manualOrder));
  assert.equal(ordered.tieGroups.length, 0);
});

test('validateSubmissionPayload supports all 3 tie-break types (Selection, Ranking, Single winner)', () => {
  const baseIds = ['p1', 'p2', 'p3'];

  // 1. Selection (exact N picks)
  const selHeat = { round: 1, label: '55–65 kg · Elimination 1 · Tie-break (Selection)', participantIds: baseIds, selectionLimit: 2 };
  assert.deepEqual(validateSubmissionPayload(selHeat, { selected: ['p1', 'p3'] }), { selected: ['p1', 'p3'] });
  assert.throws(() => validateSubmissionPayload(selHeat, { selected: ['p1'] }), /exactly 2/);

  // 2. Single winner (selectionLimit = 1)
  const singleHeat = { round: 1, label: '55–65 kg · Elimination 1 · Tie-break (Single winner)', participantIds: baseIds, selectionLimit: 1 };
  assert.deepEqual(validateSubmissionPayload(singleHeat, { selected: ['p2'] }), { selected: ['p2'] });
  assert.throws(() => validateSubmissionPayload(singleHeat, { selected: ['p1', 'p2'] }), /exactly 1/);

  // 3. Ranking (unique points 1..N)
  const rankHeat = { round: 1, label: '55–65 kg · Elimination 1 · Tie-break (Ranking)', participantIds: baseIds, selectionLimit: null };
  assert.deepEqual(
    validateSubmissionPayload(rankHeat, { ranks: { p1: 1, p2: 3, p3: 2 } }),
    { ranks: { p1: 1, p2: 3, p3: 2 } }
  );
  assert.throws(() => validateSubmissionPayload(rankHeat, { ranks: { p1: 2, p2: 2, p3: 1 } }), /unique/);
});

test('Ranking tie-break reorders only the selected athletes inside their parent group', () => {
  const participants = makeParticipants(5);
  const rootHeat = {
    id: 'h1',
    round: 1,
    label: '55–65 kg · Elimination 1',
    selectionLimit: 3,
    participantIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
    submissions: [
      { judgeId: 'j1', payload: { selected: ['p1', 'p2', 'p3', 'p4'] } },
      { judgeId: 'j2', payload: { selected: ['p1', 'p2', 'p3', 'p4'] } },
      { judgeId: 'j3', payload: { selected: ['p1'] } },
    ],
  };
  const rankingTb = {
    id: 'tb-rank',
    parentHeatId: 'h1',
    isTiebreak: true,
    heatType: 'TIEBREAK',
    status: 'CLOSED',
    label: '55–65 kg · Elimination 1 · Tie-break (Ranking)',
    participantIds: ['p2', 'p3', 'p4'],
    submissions: [
      { judgeId: 'j1', payload: { ranks: { p4: 3, p3: 2, p2: 1 } } },
      { judgeId: 'j2', payload: { ranks: { p4: 3, p3: 1, p2: 2 } } },
    ],
  };

  const res = computeRound1Results(rootHeat, [rootHeat, rankingTb], participants);
  // p1 stays #1, p5 stays #5, and {p2, p3, p4} reorder by Ranking points: p4 (6) > p2 (3) = p3 (3)
  assert.equal(res.rows[0].registrationId, 'p1');
  assert.equal(res.rows[1].registrationId, 'p4');
  assert.equal(res.rows[1].tiebreaks[0], 6);
  assert.equal(res.rows[4].registrationId, 'p5');
});
