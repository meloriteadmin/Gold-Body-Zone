import crypto from 'node:crypto';
import { getPrismaClient } from '../config/prisma.js';

function generateLegacyAssignmentToken() {
  return crypto.randomBytes(18).toString('base64url');
}

const dryRun = process.argv.includes('--dry-run');

async function main() {
  const prisma = getPrismaClient();
  const [judges, activeCompetitions] = await Promise.all([
    prisma.judge.findMany({
      select: {
        id: true,
        name: true,
        assignments: { select: { competitionId: true } },
      },
    }),
    prisma.competition.findMany({
      where: { isCompleted: false },
      select: { id: true, name: true },
    }),
  ]);

  const toAdd = [];
  for (const judge of judges) {
    const existing = new Set(judge.assignments.map((a) => a.competitionId));
    for (const comp of activeCompetitions) {
      if (!existing.has(comp.id)) {
        toAdd.push({ judgeId: judge.id, judgeName: judge.name, competitionId: comp.id, competitionName: comp.name });
      }
    }
  }

  console.log(
    `[backfill-all] dryRun=${dryRun} judges=${judges.length} activeCompetitions=${activeCompetitions.length} missingRows=${toAdd.length}`
  );
  for (const row of toAdd) {
    console.log(`  - ${row.judgeName} -> ${row.competitionName}`);
  }

  if (dryRun || toAdd.length === 0) return;

  const byJudge = new Map();
  for (const row of toAdd) {
    if (!byJudge.has(row.judgeId)) byJudge.set(row.judgeId, []);
    byJudge.get(row.judgeId).push(row.competitionId);
  }

  await prisma.$transaction(async (tx) => {
    await tx.competitionJudge.createMany({
      data: toAdd.map((row) => ({
        competitionId: row.competitionId,
        judgeId: row.judgeId,
        accessToken: generateLegacyAssignmentToken(),
      })),
      skipDuplicates: true,
    });

    for (const [judgeId, competitionIds] of byJudge.entries()) {
      await tx.judgeAssignmentAudit.create({
        data: {
          judgeId,
          adminId: null,
          adminEmail: 'system-backfill',
          action: 'AUTO_ASSIGN',
          oldValues: { source: 'backfill' },
          newValues: { addedCompetitionIds: competitionIds },
        },
      });
    }
  });

  console.log(`[backfill-all] Added ${toAdd.length} CompetitionJudge row(s) and wrote ${byJudge.size} AUTO_ASSIGN audit row(s).`);
}

main()
  .catch((err) => {
    console.error('[backfill-all] Failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await getPrismaClient().$disconnect();
  });
