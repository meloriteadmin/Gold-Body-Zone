import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeRound2Results,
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

test('ranking tie-break reorders only the tied athletes and keeps others in place', () => {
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
  const tb1 = {
    id: 'r2-tb1',
    parentHeatId: 'r2-1',
    isTiebreak: true,
    heatType: 'TIEBREAK',
    status: 'CLOSED',
    label: '55–65 kg · Ranking · Tie-break 1',
    participantIds: ['p2', 'p3'],
    submissions: [
      { judgeId: 'j1', payload: { ranks: { p3: 2, p2: 1 } } },
      { judgeId: 'j2', payload: { ranks: { p3: 2, p2: 1 } } },
    ],
  };

  const res = computeRound2Results(heat, [heat, tb1], participants, []);
  assert.deepEqual(res.rows.map((r) => r.registrationId), ['p1', 'p3', 'p2', 'p4']);
  assert.equal(res.tieGroups.length, 0);
  assert.equal(res.hasTiebreakEffect, true);
});

test('repeated ranking tie-break keeps only still-tied athletes in tieGroups', () => {
  const participants = makeParticipants(5);
  const heat = {
    id: 'r2-1',
    round: 2,
    label: '55–65 kg · Ranking',
    participantIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
    submissions: [
      { judgeId: 'j1', payload: { ranks: { p1: 5, p2: 3, p3: 3, p4: 3, p5: 1 } } },
    ],
  };
  const tb1 = {
    id: 'r2-tb1',
    parentHeatId: 'r2-1',
    isTiebreak: true,
    heatType: 'TIEBREAK',
    status: 'CLOSED',
    label: '55–65 kg · Ranking · Tie-break 1',
    participantIds: ['p2', 'p3', 'p4'],
    submissions: [
      { judgeId: 'j1', payload: { ranks: { p2: 3, p3: 2, p4: 1 } } },
      { judgeId: 'j2', payload: { ranks: { p2: 3, p3: 1, p4: 2 } } },
    ],
  };

  const res = computeRound2Results(heat, [heat, tb1], participants, []);
  assert.equal(res.rows[0].registrationId, 'p1');
  assert.equal(res.rows[1].registrationId, 'p2');
  assert.equal(res.tieGroups.length, 1);
  assert.deepEqual(res.tieGroups[0].registrationIds, ['p3', 'p4']);
});

test('full admin Edit order moves any athlete to any position and marks only moved rows Set by admin', () => {
  const participants = makeParticipants(4);
  const heat = {
    id: 'r2-1',
    round: 2,
    label: '55–65 kg · Ranking',
    participantIds: ['p1', 'p2', 'p3', 'p4'],
    submissions: [
      { judgeId: 'j1', payload: { ranks: { p1: 4, p2: 3, p3: 2, p4: 1 } } },
    ],
  };

  // Move p4 from #4 straight to #1 (full admin control across score tiers)
  const ordered = computeRound2Results(heat, [heat], participants, ['p4', 'p1', 'p2', 'p3']);
  assert.equal(ordered.adminRanked, true);
  assert.deepEqual(ordered.rows.map((r) => r.registrationId), ['p4', 'p1', 'p2', 'p3']);
  assert.ok(ordered.rows.every((r) => r.setByAdmin));

  // Reset to totals (empty override) restores original judge order
  const reset = computeRound2Results(heat, [heat], participants, []);
  assert.equal(reset.adminRanked, false);
  assert.deepEqual(reset.rows.map((r) => r.registrationId), ['p1', 'p2', 'p3', 'p4']);
  assert.ok(reset.rows.every((r) => !r.setByAdmin));
});
