import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeCutoffTieInfo,
  computeOpenPlacesForSelection,
  computeRound1Results,
} from '../src/services/liveScoring.service.js';

function makeParticipants(n) {
  const map = new Map();
  for (let i = 1; i <= n; i++) {
    map.set(`p${i}`, { id: `p${i}`, trunkNumber: i, participantName: `Athlete ${i}` });
  }
  return map;
}

test('tie-break is offered only across the cut-off, not fully above or below', () => {
  // Tie fully above cut-off (pos 1-2 tied, cut-off = 3, pos 3 unique)
  const aboveOnly = [
    { registrationId: 'p1', votes: 3, tiebreaks: [] },
    { registrationId: 'p2', votes: 3, tiebreaks: [] },
    { registrationId: 'p3', votes: 2, tiebreaks: [] },
    { registrationId: 'p4', votes: 1, tiebreaks: [] },
  ];
  assert.equal(computeCutoffTieInfo(aboveOnly, 3).hasTie, false);

  // Tie fully below cut-off (cut-off = 2, pos 3-4 tied)
  const belowOnly = [
    { registrationId: 'p1', votes: 4, tiebreaks: [] },
    { registrationId: 'p2', votes: 3, tiebreaks: [] },
    { registrationId: 'p3', votes: 1, tiebreaks: [] },
    { registrationId: 'p4', votes: 1, tiebreaks: [] },
  ];
  assert.equal(computeCutoffTieInfo(belowOnly, 2).hasTie, false);

  // Tie crossing the cut-off: 15 clearly in (3 votes), 7 tied on 2 votes for 5 open places
  const crossing = [];
  for (let i = 1; i <= 15; i++) crossing.push({ registrationId: `p${i}`, votes: 3, tiebreaks: [] });
  for (let i = 16; i <= 22; i++) crossing.push({ registrationId: `p${i}`, votes: 2, tiebreaks: [] });
  const info = computeCutoffTieInfo(crossing, 20);
  assert.equal(info.hasTie, true);
  assert.equal(info.openPlaces, 5);
  assert.equal(info.tiedVotes, 2);
  assert.equal(info.tiedIds.length, 7);
  assert.equal(info.clearlyInIds.length, 15);
});

test('open places follow the admin selection (adding clearly-in +1, adding lower +0)', () => {
  const clearlyInIds = ['p1', 'p2', 'p3', 'p4', 'p5'];
  const tiedIds = ['p6', 'p7', 'p8', 'p9'];
  const cutoff = 7; // 5 clearly in + 2 open places among 4 tied

  // Default tied group -> 2 open places
  assert.equal(computeOpenPlacesForSelection(cutoff, clearlyInIds, tiedIds), 2);

  // Adding a clearly-in athlete (p1) -> their place becomes contested (3 open places)
  assert.equal(computeOpenPlacesForSelection(cutoff, clearlyInIds, [...tiedIds, 'p1']), 3);

  // Adding a lower-vote athlete (p99) -> same 2 open places
  assert.equal(computeOpenPlacesForSelection(cutoff, clearlyInIds, [...tiedIds, 'p99']), 2);

  // Removing a clearly-in athlete back out -> drops back to 2
  assert.equal(computeOpenPlacesForSelection(cutoff, clearlyInIds, [...tiedIds, 'p99']), 2);
});

test('closed tie-break reorders only tied group without pushing losers below outsiders', () => {
  const participants = makeParticipants(6);
  const rootHeat = {
    id: 'h1',
    round: 1,
    label: '55–65 kg · Elimination 1',
    selectionLimit: 3,
    participantIds: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'],
    submissions: [
      { judgeId: 'j1', payload: { selected: ['p1', 'p2', 'p3', 'p4', 'p5'] } },
      { judgeId: 'j2', payload: { selected: ['p1', 'p2'] } },
    ],
  };
  // p1, p2 clearly in (2 votes). p3, p4, p5 tied on 1 vote for 1 open place. p6 has 0 votes.
  const tb1 = {
    id: 'tb1',
    parentHeatId: 'h1',
    isTiebreak: true,
    heatType: 'TIEBREAK',
    status: 'CLOSED',
    label: '55–65 kg · Elimination 1 · Tie-break 1',
    selectionLimit: 1,
    participantIds: ['p3', 'p4', 'p5'],
    submissions: [
      { judgeId: 'j1', payload: { selected: ['p5'] } },
      { judgeId: 'j2', payload: { selected: ['p5'] } },
    ],
  };

  const res = computeRound1Results(rootHeat, [rootHeat, tb1], participants);
  assert.deepEqual(res.rows.map((r) => r.registrationId), ['p1', 'p2', 'p5', 'p3', 'p4', 'p6']);
  assert.equal(res.cutoffTie.hasTie, false);
  // p3 and p4 MUST stay above p6 (not eliminated below outsider)
  assert.equal(res.rows[5].registrationId, 'p6');
});

test('repeated tie-break is offered only for athletes still tied after Tie-break 1', () => {
  const participants = makeParticipants(6);
  const rootHeat = {
    id: 'h1',
    round: 1,
    label: '55–65 kg · Elimination 1',
    selectionLimit: 3,
    participantIds: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'],
    submissions: [
      { judgeId: 'j1', payload: { selected: ['p1', 'p2', 'p3', 'p4', 'p5'] } },
      { judgeId: 'j2', payload: { selected: ['p1'] } },
    ],
  };
  // p1 clearly in (2 votes). p2, p3, p4, p5 tied on 1 vote for 2 open places.
  // tb1 picks p2 clearly (2 votes), leaves p3, p4 tied on 1 vote for 1 open place, p5 gets 0.
  const tb1 = {
    id: 'tb1',
    parentHeatId: 'h1',
    isTiebreak: true,
    heatType: 'TIEBREAK',
    status: 'CLOSED',
    label: '55–65 kg · Elimination 1 · Tie-break 1',
    selectionLimit: 2,
    participantIds: ['p2', 'p3', 'p4', 'p5'],
    submissions: [
      { judgeId: 'j1', payload: { selected: ['p2', 'p3'] } },
      { judgeId: 'j2', payload: { selected: ['p2', 'p4'] } },
    ],
  };

  const res = computeRound1Results(rootHeat, [rootHeat, tb1], participants);
  assert.equal(res.cutoffTie.hasTie, true);
  assert.equal(res.cutoffTie.openPlaces, 1);
  assert.deepEqual(res.cutoffTie.tiedIds, ['p3', 'p4']);
});

test('cancelled tie-break is ignored by computeRound1Results', () => {
  const participants = makeParticipants(4);
  const rootHeat = {
    id: 'h1',
    round: 1,
    label: '55–65 kg · Elimination 1',
    selectionLimit: 2,
    participantIds: ['p1', 'p2', 'p3', 'p4'],
    submissions: [
      { judgeId: 'j1', payload: { selected: ['p1', 'p2', 'p3'] } },
    ],
  };
  const cancelledTb = {
    id: 'tb-cancelled',
    parentHeatId: 'h1',
    isTiebreak: true,
    heatType: 'TIEBREAK',
    status: 'CANCELLED',
    label: '55–65 kg · Elimination 1 · Tie-break 1',
    selectionLimit: 1,
    participantIds: ['p1', 'p2', 'p3'],
    submissions: [
      { judgeId: 'j1', payload: { selected: ['p3'] } },
    ],
  };

  const res = computeRound1Results(rootHeat, [rootHeat, cancelledTb], participants);
  assert.equal(res.tiebreakHeatIds.length, 0);
  assert.equal(res.cutoffTie.hasTie, true);
  assert.deepEqual(res.cutoffTie.tiedIds, ['p1', 'p2', 'p3']);
});
