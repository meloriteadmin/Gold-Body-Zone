import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { getPrismaClient } from '../src/config/prisma.js';
import {
  assignAllJudgesToCompetition,
  createJudge,
  resetJudgeLink,
  updateJudge,
} from '../src/services/judge.service.js';
import { getJudgeScoringState } from '../src/services/liveScoring.service.js';

const prisma = getPrismaClient();
const runTag = `test-ja-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;

async function makeCompetition({ name, isCompleted = false }) {
  const fullName = `${runTag}-${name}`;
  return prisma.competition.create({
    data: {
      name: fullName,
      slug: fullName.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      competitionType: 'Bodybuilding',
      isPublished: true,
      isCompleted,
      registrationFee: 500,
    },
  });
}

test('Auto-assign all judges to all active competitions, single link, Reset link, and guards', async (t) => {
  const createdCompIds = [];
  const createdJudgeIds = [];

  t.after(async () => {
    if (createdJudgeIds.length) {
      await prisma.judgeAssignmentAudit.deleteMany({ where: { judgeId: { in: createdJudgeIds } } });
      await prisma.competitionJudge.deleteMany({ where: { judgeId: { in: createdJudgeIds } } });
      await prisma.judge.deleteMany({ where: { id: { in: createdJudgeIds } } });
    }
    if (createdCompIds.length) {
      await prisma.competitionJudge.deleteMany({ where: { competitionId: { in: createdCompIds } } });
      await prisma.competition.deleteMany({ where: { id: { in: createdCompIds } } });
    }
  });

  const compA = await makeCompetition({ name: 'ActiveA' });
  const compB = await makeCompetition({ name: 'ActiveB' });
  const compDone = await makeCompetition({ name: 'Done', isCompleted: true });
  createdCompIds.push(compA.id, compB.id, compDone.id);

  // 1. Creating a judge auto-assigns them to ALL active competitions (excludes completed)
  const judge = await createJudge(
    { name: 'Auto Judge', phone: '9876543210', city: 'Nashik' },
    { id: 'admin-1', email: 'admin@test.local' }
  );
  createdJudgeIds.push(judge.id);

  assert.ok(judge.accessToken && judge.accessToken.length >= 24, 'Judge must receive a 192-bit token');
  assert.ok(judge.assignedCompetitionIds.includes(compA.id));
  assert.ok(judge.assignedCompetitionIds.includes(compB.id));
  assert.ok(!judge.assignedCompetitionIds.includes(compDone.id), 'Completed competition must be excluded');

  const createAudit = await prisma.judgeAssignmentAudit.findFirst({
    where: { judgeId: judge.id, action: 'AUTO_ASSIGN' },
  });
  assert.ok(createAudit, 'AUTO_ASSIGN audit row must be written on createJudge');

  // 2. Link picker shows all active competitions (and excludes completed)
  const pickerState = await getJudgeScoringState(judge.accessToken);
  assert.equal(pickerState.screen, 'PICKER');
  const pickerIds = pickerState.competitions.map((c) => c.id);
  assert.ok(pickerIds.includes(compA.id) && pickerIds.includes(compB.id));
  assert.ok(!pickerIds.includes(compDone.id));

  // 3. Completed competition is blocked with 403
  await assert.rejects(
    () => getJudgeScoringState(judge.accessToken, compDone.id),
    (err) => (err.statusCode ?? err.status) === 403
  );

  // 4. Forged unassigned competitionId returns 403
  const compUnassigned = await makeCompetition({ name: 'Unassigned' });
  createdCompIds.push(compUnassigned.id);
  await assert.rejects(
    () => getJudgeScoringState(judge.accessToken, compUnassigned.id),
    (err) => (err.statusCode ?? err.status) === 403
  );

  // 5. New competition auto-assigns all existing judges via assignAllJudgesToCompetition
  await prisma.$transaction(async (tx) => {
    await assignAllJudgesToCompetition(tx, compUnassigned.id, { id: 'admin-1', email: 'admin@test.local' });
  });
  const afterNewComp = await getJudgeScoringState(judge.accessToken);
  assert.ok(afterNewComp.competitions.some((c) => c.id === compUnassigned.id));

  // 6. Edit judge profile (name, phone, city) keeps existing link and assignments
  const edited = await updateJudge(judge.id, {
    name: 'Auto Judge Renamed',
    phone: '9999988888',
    city: 'Pune',
  });
  assert.equal(edited.name, 'Auto Judge Renamed');
  assert.equal(edited.accessToken, judge.accessToken);

  // 7. Reset link invalidates old token and issues a new working token
  const oldToken = judge.accessToken;
  const reset = await resetJudgeLink(judge.id, { id: 'admin-1', email: 'admin@test.local' });
  assert.notEqual(reset.accessToken, oldToken);
  await assert.rejects(
    () => getJudgeScoringState(oldToken),
    (err) => (err.statusCode ?? err.status) === 404
  );
  const newState = await getJudgeScoringState(reset.accessToken);
  assert.equal(newState.screen, 'PICKER');
});
