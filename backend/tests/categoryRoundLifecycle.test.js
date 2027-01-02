import assert from 'node:assert/strict';
import test from 'node:test';
import { getPrismaClient } from '../src/config/prisma.js';
import {
  closeHeat,
  computeRound1Results,
  getJudgeScoringState,
  getLiveDashboard,
  openHeat,
  reopenHeat,
  setRound1Advancements,
  submitJudgeScores,
  validateSubmissionPayload,
} from '../src/services/liveScoring.service.js';

const prisma = getPrismaClient();
const admin = { id: 'test-admin-id', email: 'test-admin@example.com' };

async function seedFixture() {
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const comp = await prisma.competition.create({
    data: {
      name: `Elim Popup Test ${stamp}`,
      slug: `elim-popup-test-${stamp}`,
      competitionType: 'Bodybuilding',
      registrationFee: 500,
      isPublished: true,
      isCompleted: false,
      categories: {
        create: [
          { name: `Cat A ${stamp}`, categoryType: 'OPEN', sortOrder: 1 },
          { name: `Cat B ${stamp}`, categoryType: 'OPEN', sortOrder: 2 },
        ],
      },
    },
    include: { categories: { orderBy: { sortOrder: 'asc' } } },
  });

  const [catA, catB] = comp.categories;

  const judge1 = await prisma.judge.create({
    data: { name: `Judge One ${stamp}`, accessToken: `tok1-${stamp}`, isActive: true, competitionId: comp.id },
  });
  const judge2 = await prisma.judge.create({
    data: { name: `Judge Two ${stamp}`, accessToken: `tok2-${stamp}`, isActive: true, competitionId: comp.id },
  });
  await prisma.competitionJudge.createMany({
    data: [
      { competitionId: comp.id, judgeId: judge1.id, accessToken: `cj1-${stamp}` },
      { competitionId: comp.id, judgeId: judge2.id, accessToken: `cj2-${stamp}` },
    ],
  });

  const makeReg = (categoryId, idx, { verified = true, trunkNumber = idx } = {}) =>
    prisma.registration.create({
      data: {
        competitionId: comp.id,
        categoryId,
        participantName: `Athlete ${idx} ${stamp}`,
        mobileNumber: `90000000${String(idx).padStart(2, '0')}`,
        registrationCode: `EP-${stamp}-${categoryId.slice(0, 4)}-${idx}`,
        registrationStatus: 'CONFIRMED',
        paymentStatus: 'PAID',
        trunkNumber,
        verifiedAt: verified ? new Date() : null,
        weightKg: 70,
        heightCm: 175,
        age: 25,
        gender: 'MALE',
        district: 'Nashik',
        gymName: 'Gold Body Zone',
        payment: {
          create: {
            amount: 500,
            status: 'PAID',
            paidAt: new Date(),
            verifiedAt: new Date(),
            verificationSource: 'MANUAL',
            manualConfirmation: { reference: 'TEST-MANUAL', confirmedAt: new Date().toISOString() },
          },
        },
      },
    });

  // Cat A: 4 verified with trunk, 1 unverified, 1 without trunk
  const a1 = await makeReg(catA.id, 1, { verified: true, trunkNumber: 1 });
  const a2 = await makeReg(catA.id, 2, { verified: true, trunkNumber: 2 });
  const a3 = await makeReg(catA.id, 3, { verified: true, trunkNumber: 3 });
  const a4 = await makeReg(catA.id, 4, { verified: true, trunkNumber: 4 });
  const aUnverified = await makeReg(catA.id, 5, { verified: false, trunkNumber: 5 });
  const aNoTrunk = await makeReg(catA.id, 6, { verified: true, trunkNumber: null });

  // Cat B: 2 verified with trunk (for any-order start & cross-category lock)
  const b1 = await makeReg(catB.id, 11, { verified: true, trunkNumber: 11 });
  const b2 = await makeReg(catB.id, 12, { verified: true, trunkNumber: 12 });

  return { comp, catA, catB, judge1, judge2, a1, a2, a3, a4, aUnverified, aNoTrunk, b1, b2 };
}

test('Elimination popup: any order, one open round, selectionLimit, tie, manual override, reset, Ranking uses ticked', async () => {
  const f = await seedFixture();
  try {
    // Judge screen shows WAITING with NO competitions list when no round is live
    const waitingState = await getJudgeScoringState(f.judge1.accessToken);
    assert.equal(waitingState.screen, 'WAITING');
    assert.equal(waitingState.competitions, undefined);
    assert.equal(waitingState.heat, null);

    // 1. Any order: Ranking can start directly in Cat B without Elimination, using all verified participants
    const { heat: catBRank } = await openHeat(f.comp.id, { round: 2, categoryId: f.catB.id }, admin);
    const catBRankRow = await prisma.liveHeat.findUnique({ where: { id: catBRank.id } });
    assert.deepEqual(catBRankRow.participantIds.sort(), [f.b1.id, f.b2.id].sort());

    // 2. Global one-live-round lock: Cat A cannot start while Cat B is open (message includes comp + category)
    await assert.rejects(
      () => openHeat(f.comp.id, { round: 1, categoryId: f.catA.id, selectionLimit: 2 }, admin),
      (err) => (err.statusCode ?? err.status) === 409 && err.message.includes(f.comp.name) && err.message.includes(f.catB.name)
    );

    await prisma.liveHeatSubmission.create({
      data: { heatId: catBRank.id, judgeId: f.judge1.id, payload: { ranks: { [f.b1.id]: 2, [f.b2.id]: 1 } } },
    });
    await closeHeat(catBRank.id, admin);

    // After closing, judge returns to WAITING automatically
    const afterCloseWaiting = await getJudgeScoringState(f.judge1.accessToken);
    assert.equal(afterCloseWaiting.screen, 'WAITING');
    assert.equal(afterCloseWaiting.heat, null);

    // Submitting for a closed (non-live) round is rejected
    await assert.rejects(
      () => submitJudgeScores(f.judge1.accessToken, { heatId: catBRank.id, payload: { ranks: { [f.b1.id]: 2, [f.b2.id]: 1 } } }),
      (err) => (err.statusCode ?? err.status) === 409
    );

    // 3. selectionLimit required, >= 1, <= verified participant count (4)
    await assert.rejects(
      () => openHeat(f.comp.id, { round: 1, categoryId: f.catA.id }, admin),
      (err) => (err.statusCode ?? err.status) === 400
    );
    await assert.rejects(
      () => openHeat(f.comp.id, { round: 1, categoryId: f.catA.id, selectionLimit: 0 }, admin),
      (err) => (err.statusCode ?? err.status) === 400
    );
    await assert.rejects(
      () => openHeat(f.comp.id, { round: 1, categoryId: f.catA.id, selectionLimit: 9 }, admin),
      (err) => (err.statusCode ?? err.status) === 400
    );

    // 4. Start Elimination in Cat A with Judges select = 2
    const { heat: elim } = await openHeat(
      f.comp.id,
      { round: 1, categoryId: f.catA.id, selectionLimit: 2 },
      admin
    );
    const elimRow = await prisma.liveHeat.findUnique({ where: { id: elim.id } });
    // Now every confirmed+paid participant with a trunk number is eligible (a1..a4 + aUnverified = 5); aNoTrunk is excluded
    assert.equal(elimRow.participantIds.length, 5);
    assert.ok(elimRow.participantIds.includes(f.aUnverified.id));
    assert.ok(!elimRow.participantIds.includes(f.aNoTrunk.id));

    // Judge screen switches directly to FORM when round starts, with no competitions list
    const judgeAutoState = await getJudgeScoringState(f.judge1.accessToken);
    assert.equal(judgeAutoState.screen, 'FORM');
    assert.equal(judgeAutoState.competitions, undefined);
    assert.equal(judgeAutoState.competition.id, f.comp.id);
    assert.equal(judgeAutoState.heat.id, elim.id);
    assert.equal(judgeAutoState.heat.selectionLimit, 2);

    // Before first submission: 0 judges submitted
    const beforeVotesDash = await getLiveDashboard(f.comp.id);
    const beforeVotesElim = beforeVotesDash.round1.divisions
      .find((d) => d.categoryId === f.catA.id)
      .rounds.find((r) => r.heatId === elim.id);
    assert.equal(beforeVotesElim.judgesSubmitted, 0);

    // Judge 1 votes a1, a2; Judge 2 votes a1, a3 -> a1=2, a2=1, a3=1 (tie at 2nd place cut-off!)
    await prisma.liveHeatSubmission.create({
      data: { heatId: elim.id, judgeId: f.judge1.id, payload: { selected: [f.a1.id, f.a2.id] } },
    });
    await prisma.liveHeatSubmission.create({
      data: { heatId: elim.id, judgeId: f.judge2.id, payload: { selected: [f.a1.id, f.a3.id] } },
    });

    const liveRow = await prisma.liveHeat.findUnique({
      where: { id: elim.id },
      include: { submissions: true },
    });
    const res = computeRound1Results(liveRow, [liveRow], new Map([
      [f.a1.id, { id: f.a1.id, trunkNumber: 1 }],
      [f.a2.id, { id: f.a2.id, trunkNumber: 2 }],
      [f.a3.id, { id: f.a3.id, trunkNumber: 3 }],
      [f.a4.id, { id: f.a4.id, trunkNumber: 4 }],
    ]));
    assert.equal(res.rows[0].votes, 2);
    assert.equal(res.rows[1].votes, 1);
    assert.equal(res.rows[2].votes, 1);
    assert.equal(res.rows[1].isTied, true);
    assert.equal(res.rows[2].isTied, true);
    // Within a tie, ordered by trunk number ascending (a2 #2 before a3 #3)
    assert.equal(res.rows[1].registrationId, f.a2.id);
    assert.equal(res.rows[2].registrationId, f.a3.id);
    // Per-judge vote tracking for matrix ✓ / — columns
    assert.deepEqual(res.rows[0].votedByJudgeIds.sort(), [f.judge1.id, f.judge2.id].sort());
    assert.deepEqual(res.rows[1].votedByJudgeIds, [f.judge1.id]);
    assert.deepEqual(res.rows[2].votedByJudgeIds, [f.judge2.id]);
    assert.deepEqual(res.rows[3].votedByJudgeIds, []);

    // Exact-N enforcement on judge submission payload
    const mockHeat = { round: 1, participantIds: [f.a1.id, f.a2.id, f.a3.id, f.a4.id], selectionLimit: 2 };
    assert.throws(
      () => validateSubmissionPayload(mockHeat, { selected: [f.a1.id] }),
      (err) => (err.statusCode ?? err.status) === 400 && /exactly 2/i.test(err.message)
    );
    assert.throws(
      () => validateSubmissionPayload(mockHeat, { selected: [f.a1.id, f.a2.id, f.a3.id] }),
      (err) => (err.statusCode ?? err.status) === 400 && /exactly 2/i.test(err.message)
    );
    assert.deepEqual(
      validateSubmissionPayload(mockHeat, { selected: [f.a1.id, f.a2.id] }),
      { selected: [f.a1.id, f.a2.id] }
    );

    // 5. Manual override saved while heat is STILL OPEN
    const manualSave = await setRound1Advancements(
      f.comp.id,
      { heatId: elim.id, registrationIds: [f.a1.id, f.a3.id] },
      admin
    );
    assert.equal(manualSave.decisionSaved, true);
    assert.deepEqual(manualSave.advancementIds.sort(), [f.a1.id, f.a3.id].sort());

    const dashManual = await getLiveDashboard(f.comp.id);
    const catAManual = dashManual.round1.divisions.find((d) => d.categoryId === f.catA.id);
    const elimEntry = catAManual.rounds.find((r) => r.heatId === elim.id);
    assert.equal(elimEntry.decisionSaved, true);
    assert.deepEqual(elimEntry.advancementIds.sort(), [f.a1.id, f.a3.id].sort());

    // 6. Reset to auto top N
    const resetRes = await setRound1Advancements(f.comp.id, { heatId: elim.id, reset: true }, admin);
    assert.equal(resetRes.decisionSaved, false);

    // Re-apply manual selection [a1, a4] and close
    await setRound1Advancements(
      f.comp.id,
      { heatId: elim.id, registrationIds: [f.a1.id, f.a4.id] },
      admin
    );
    await closeHeat(elim.id, admin);

    // 7. Ranking uses the ticked participants [a1, a4] from closed Elimination
    const { heat: rank } = await openHeat(f.comp.id, { round: 2, categoryId: f.catA.id }, admin);
    const rankRow = await prisma.liveHeat.findUnique({ where: { id: rank.id } });
    assert.deepEqual(rankRow.participantIds.sort(), [f.a1.id, f.a4.id].sort());
    await closeHeat(rank.id, admin).catch(() => {});
    await prisma.liveHeatSubmission.create({
      data: { heatId: rank.id, judgeId: f.judge1.id, payload: { ranks: { [f.a1.id]: 2, [f.a4.id]: 1 } } },
    });
    await closeHeat(rank.id, admin);

    // 8. Reopen works even after Ranking has started/closed (round order removed)
    await reopenHeat(elim.id, admin);
    await closeHeat(elim.id, admin);

    // 9. Verify Comparison round: independent, 2-5 athletes, heatType='COMPARISON', never alters main rounds
    const { heat: compHeat } = await openHeat(
      f.comp.id,
      { round: 1, comparison: true, categoryId: f.catA.id, participantIds: [f.a1.id, f.a2.id, f.a3.id], selectionLimit: 1 },
      admin
    );
    const compHeatRow = await prisma.liveHeat.findUnique({ where: { id: compHeat.id } });
    assert.equal(compHeatRow.heatType, 'COMPARISON');
    assert.equal(compHeatRow.isTiebreak, true);
    assert.equal(compHeatRow.parentHeatId, null);
    assert.equal(compHeatRow.selectionLimit, 1);

    // Judge screen shows Comparison header (not Tie-break) with only selected 3 athletes
    const judgeCompState = await getJudgeScoringState(f.judge1.accessToken);
    assert.equal(judgeCompState.screen, 'FORM');
    assert.equal(judgeCompState.heat.heatType, 'COMPARISON');
    assert.equal(judgeCompState.heat.roundName, 'Comparison 1');
    assert.equal(judgeCompState.heat.participants.length, 3);

    // Global one-live-round blocks starting another round while comparison is live
    await assert.rejects(
      () => openHeat(f.comp.id, { round: 1, comparison: true, categoryId: f.catB.id, participantIds: [f.b1.id, f.b2.id], selectionLimit: 1 }, admin),
      (err) => (err.statusCode ?? err.status) === 409
    );

    await prisma.liveHeatSubmission.create({
      data: { heatId: compHeat.id, judgeId: f.judge1.id, payload: { selected: [f.a2.id] } },
    });
    await closeHeat(compHeat.id, admin);

    const compDash = await getLiveDashboard(f.comp.id);
    const compCatA = compDash.round1.divisions.find((d) => d.categoryId === f.catA.id);
    assert.equal(compCatA.comparisons.length, 1);
    assert.equal(compCatA.comparisons[0].comparisonNumber, 1);
    assert.equal(compCatA.comparisons[0].status, 'CLOSED');
    // Main round count unaffected by comparison
    assert.equal(compCatA.rounds.length, 2);

    // Validation: rejects < 2 athletes and picks >= selected
    await assert.rejects(
      () => openHeat(f.comp.id, { round: 1, comparison: true, categoryId: f.catA.id, participantIds: [f.a1.id], selectionLimit: 1 }, admin),
      (err) => (err.statusCode ?? err.status) === 400
    );
    await assert.rejects(
      () => openHeat(f.comp.id, { round: 1, comparison: true, categoryId: f.catA.id, participantIds: [f.a1.id, f.a2.id], selectionLimit: 2 }, admin),
      (err) => (err.statusCode ?? err.status) === 400
    );

    // 10. Full submit path test via submitJudgeScores (exercises getCompetitionPanel(heat.competitionId, tx))
    const { heat: fullElim } = await openHeat(
      f.comp.id,
      { round: 1, categoryId: f.catB.id, selectionLimit: 1 },
      admin
    );
    const subRes1 = await submitJudgeScores(f.judge1.accessToken, {
      heatId: fullElim.id,
      payload: { selected: [f.b1.id] },
    });
    assert.equal(subRes1.submitted, true);
    const subRes2 = await submitJudgeScores(f.judge2.accessToken, {
      heatId: fullElim.id,
      payload: { selected: [f.b2.id] },
    });
    assert.equal(subRes2.submitted, true);
    // Double submission blocked
    await assert.rejects(
      () => submitJudgeScores(f.judge1.accessToken, { heatId: fullElim.id, payload: { selected: [f.b1.id] } }),
      (err) => (err.statusCode ?? err.status) === 409
    );
    const afterFullDash = await getLiveDashboard(f.comp.id);
    const fullCatB = afterFullDash.round1.divisions.find((d) => d.categoryId === f.catB.id);
    const fullEntry = fullCatB.rounds.find((r) => r.heatId === fullElim.id);
    assert.equal(fullEntry.judgesSubmitted, 2);
    if (fullEntry.status === 'OPEN') {
      await closeHeat(fullElim.id, admin);
    }

    // 11. Verify audit trail
    const audits = await prisma.liveHeatAudit.findMany({ where: { competitionId: f.comp.id } });
    const actions = new Set(audits.map((a) => a.action));
    assert.ok(actions.has('OPEN'));
    assert.ok(actions.has('CLOSE'));
    assert.ok(actions.has('REOPEN'));
    assert.ok(actions.has('ROUND_ADVANCEMENT'));
    assert.ok(actions.has('RESET_ADVANCEMENT'));
  } finally {
    await prisma.liveHeatAudit.deleteMany({ where: { competitionId: f.comp.id } });
    await prisma.liveHeatSubmission.deleteMany({ where: { heat: { competitionId: f.comp.id } } });
    await prisma.liveHeat.deleteMany({ where: { competitionId: f.comp.id } });
    await prisma.liveCompetitionState.deleteMany({ where: { competitionId: f.comp.id } });
    await prisma.payment.deleteMany({ where: { registration: { competitionId: f.comp.id } } });
    await prisma.registration.deleteMany({ where: { competitionId: f.comp.id } });
    await prisma.competitionJudge.deleteMany({ where: { competitionId: f.comp.id } });
    await prisma.judge.deleteMany({ where: { id: { in: [f.judge1.id, f.judge2.id] } } });
    await prisma.competition.delete({ where: { id: f.comp.id } });
  }
});
