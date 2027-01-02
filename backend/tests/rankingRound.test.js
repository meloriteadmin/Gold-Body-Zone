import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeRound2Results,
  isValidTieOnlyReorder,
  validateSubmissionPayload,
} from '../src/services/liveScoring.service.js';

function makeParticipants(n) {
  const map = new Map();
  for (let i = 1; i <= n; i++) {
    map.set(`p${i}`, { id: `p${i}`, trunkNumber: i, participantName: `Athlete ${i}` });
  }
  return map;
}

test('validateSubmissionPayload enforces unique 1..N scores for Ranking', () => {
  const heat = { round: 2, label: '55–65 kg · Ranking', participantIds: ['p1', 'p2', 'p3'] };
  assert.deepEqual(
    validateSubmissionPayload(heat, { ranks: { p1: 3, p2: 1, p3: 2 } }),
    { ranks: { p1: 3, p2: 1, p3: 2 } }
  );
  assert.throws(() => validateSubmissionPayload(heat, { ranks: { p1: 2, p2: 2, p3: 1 } }), /unique/);
  assert.throws(() => validateSubmissionPayload(heat, { ranks: { p1: 4, p2: 1, p3: 2 } }), /from 1 to 3/);
  assert.throws(() => validateSubmissionPayload(heat, { ranks: { p1: 1, p2: 2 } }), /from 1 to 3/);
});

test('computeRound2Results sums points, sorts highest total first, and exposes tieGroups', () => {
  const participants = makeParticipants(4);
  const heat = {
    id: 'r2-1',
    round: 2,
    label: '55–65 kg · Ranking',
    participantIds: ['p1', 'p2', 'p3', 'p4'],
    submissions: [
      { judgeId: 'j1', payload: { ranks: { p1: 4, p2: 3, p3: 2, p4: 1 } } },
      { judgeId: 'j2', payload: { ranks: { p1: 4, p2: 2, p3: 3, p4: 1 } } },
    ],
  };

  const res = computeRound2Results(heat, [heat], participants, []);
  assert.equal(res.rows[0].registrationId, 'p1');
  assert.equal(res.rows[0].total, 8);
  assert.equal(res.rows[1].total, 5);
  assert.equal(res.rows[2].total, 5);
  assert.equal(res.rows[3].registrationId, 'p4');
  assert.equal(res.rows[3].total, 2);
  assert.equal(res.tieGroups.length, 1);
  assert.deepEqual(res.tieGroups[0].registrationIds, ['p2', 'p3']);
});

test('Decide order allowed only inside a tied block and rejected outside', () => {
  const participants = makeParticipants(4);
  const heat = {
    id: 'r2-1',
    round: 2,
    label: '55–65 kg · Ranking',
    participantIds: ['p1', 'p2', 'p3', 'p4'],
    submissions: [
      { judgeId: 'j1', payload: { ranks: { p1: 4, p2: 3, p3: 2, p4: 1 } } },
      { judgeId: 'j2', payload: { ranks: { p1: 4, p2: 2, p3: 3, p4: 1 } } },
    ],
  };
  const base = computeRound2Results(heat, [heat], participants, []);

  // Valid: swap tied p2 & p3 inside positions 2–3
  assert.equal(isValidTieOnlyReorder(base.rows, ['p1', 'p3', 'p2', 'p4']), true);
  const decided = computeRound2Results(heat, [heat], participants, ['p1', 'p3', 'p2', 'p4']);
  assert.equal(decided.adminRanked, true);
  assert.equal(decided.decisionDropped, false);
  assert.equal(decided.rows[1].registrationId, 'p3');
  assert.equal(decided.rows[1].decidedByAdmin, true);
  assert.equal(decided.rows[2].registrationId, 'p2');
  assert.equal(decided.rows[2].decidedByAdmin, true);
  assert.equal(decided.rows[0].decidedByAdmin, false);

  // Invalid: moving p3 (total 5) above p1 (total 8)
  assert.equal(isValidTieOnlyReorder(base.rows, ['p3', 'p1', 'p2', 'p4']), false);
  // Invalid: moving p4 (total 2) above p2 (total 5)
  assert.equal(isValidTieOnlyReorder(base.rows, ['p1', 'p2', 'p4', 'p3']), false);
});

test('admin decision is dropped automatically when reopened judge sheet changes totals', () => {
  const participants = makeParticipants(4);
  // Suppose previously admin saved ['p1', 'p3', 'p2', 'p4'] when p2 and p3 were tied on 5.
  // Now j2 corrected sheet so p2 has 6 and p3 has 4 — the tie no longer exists!
  const updatedHeat = {
    id: 'r2-1',
    round: 2,
    label: '55–65 kg · Ranking',
    participantIds: ['p1', 'p2', 'p3', 'p4'],
    submissions: [
      { judgeId: 'j1', payload: { ranks: { p1: 4, p2: 3, p3: 2, p4: 1 } } },
      { judgeId: 'j2', payload: { ranks: { p1: 4, p2: 3, p3: 2, p4: 1 } } },
    ],
  };

  const res = computeRound2Results(updatedHeat, [updatedHeat], participants, ['p1', 'p3', 'p2', 'p4']);
  assert.equal(res.decisionDropped, true);
  assert.equal(res.adminRanked, false);
  assert.deepEqual(res.rows.map((r) => r.registrationId), ['p1', 'p2', 'p3', 'p4']);
});
