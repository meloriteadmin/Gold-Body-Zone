import crypto from 'node:crypto';
import { getPrismaClient } from '../config/prisma.js';

function generateJudgeToken() {
  return crypto.randomBytes(24).toString('base64url'); // 192 bits of entropy
}

function generateLegacyAssignmentToken() {
  return crypto.randomBytes(18).toString('base64url');
}

async function main() {
  const prisma = getPrismaClient();

  // 1. Generate a brand-new unique Judge.accessToken for any judge missing one.
  //    Never copies an existing CompetitionJudge.accessToken.
  const judgesMissingToken = await prisma.judge.findMany({
    where: { accessToken: null },
    select: { id: true, name: true },
  });

  let tokensCreated = 0;
  for (const judge of judgesMissingToken) {
    await prisma.judge.update({
      where: { id: judge.id },
      data: { accessToken: generateJudgeToken() },
    });
    tokensCreated += 1;
  }

  // 2. Ensure any legacy judge with Judge.competitionId set has a matching CompetitionJudge row.
  const legacyJudges = await prisma.judge.findMany({
    where: { competitionId: { not: null } },
    select: {
      id: true,
      competitionId: true,
      assignments: { select: { competitionId: true } },
    },
  });

  let assignmentsCreated = 0;
  for (const judge of legacyJudges) {
    const hasRow = judge.assignments.some((a) => a.competitionId === judge.competitionId);
    if (!hasRow) {
      await prisma.competitionJudge.create({
        data: {
          competitionId: judge.competitionId,
          judgeId: judge.id,
          accessToken: generateLegacyAssignmentToken(),
        },
      });
      assignmentsCreated += 1;
    }
  }

  const remainingNullTokens = await prisma.judge.count({ where: { accessToken: null } });
  console.log(
    `[backfill] tokensCreated=${tokensCreated} legacyAssignmentsCreated=${assignmentsCreated} remainingNullTokens=${remainingNullTokens}`
  );
}

main()
  .catch((err) => {
    console.error('[backfill] Failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await getPrismaClient().$disconnect();
  });
