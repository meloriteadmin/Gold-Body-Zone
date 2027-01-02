import crypto from 'node:crypto';
import { getPrismaClient } from '../config/prisma.js';
import { HttpError } from '../utils/httpError.js';
import { serializeJudge } from '../utils/serializers.js';

export function generateJudgeAccessToken() {
  return crypto.randomBytes(24).toString('base64url'); // 192 bits of entropy
}

function generateLegacyAssignmentToken() {
  return crypto.randomBytes(18).toString('base64url');
}

function validateJudgePayload(payload = {}, isUpdate = false) {
  const { name, email, phone, city, designation, isActive } = payload;

  if (!isUpdate || name !== undefined) {
    if (!name || typeof name !== 'string' || !name.trim()) {
      throw new HttpError(400, 'Judge name is required and cannot be empty.');
    }
    if (name.trim().length < 2 || name.trim().length > 100) {
      throw new HttpError(400, 'Judge name must be between 2 and 100 characters.');
    }
  }

  if (email !== undefined && email !== null && email !== '') {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(String(email).trim())) {
      throw new HttpError(400, 'Please provide a valid email address.');
    }
  }

  if (phone !== undefined && phone !== null && phone !== '') {
    const cleaned = String(phone).replace(/\D/g, '');
    if (cleaned.length < 7 || cleaned.length > 15) {
      throw new HttpError(400, 'Phone number must contain between 7 and 15 digits.');
    }
  }

  return {
    name: name !== undefined ? name.trim() : undefined,
    email: email !== undefined ? (email ? String(email).trim().toLowerCase() : null) : undefined,
    phone: phone !== undefined ? (phone ? String(phone).trim() : null) : undefined,
    city: city !== undefined ? (city ? String(city).trim() : null) : undefined,
    designation: designation !== undefined ? (designation ? String(designation).trim() : 'Judge') : undefined,
    isActive: isActive !== undefined ? Boolean(isActive) : undefined,
  };
}

function auditMeta(admin) {
  return {
    adminId: admin?.id || null,
    adminEmail: admin?.email || null,
  };
}

/**
 * Returns a Set of competitionIds where this judge has already submitted any score/sheet/ranking/selection.
 */
export async function getJudgeSubmittedCompetitionIds(prisma, judgeId) {
  const submitted = new Set();

  const [liveSubs, catSubs, rankings, selections] = await Promise.all([
    prisma.liveHeatSubmission?.findMany
      ? prisma.liveHeatSubmission.findMany({
          where: { judgeId },
          select: { heat: { select: { competitionId: true } } },
        })
      : [],
    prisma.judgeCategorySubmission?.findMany
      ? prisma.judgeCategorySubmission.findMany({
          where: { judgeId },
          select: { session: { select: { competitionId: true } } },
        })
      : [],
    prisma.judgeRanking?.findMany
      ? prisma.judgeRanking.findMany({
          where: { judgeId },
          select: { session: { select: { competitionId: true } } },
        })
      : [],
    prisma.judgeSemifinalistSelection?.findMany
      ? prisma.judgeSemifinalistSelection.findMany({
          where: { judgeId },
          select: { session: { select: { competitionId: true } } },
        })
      : [],
  ]);

  for (const row of liveSubs) if (row?.heat?.competitionId) submitted.add(row.heat.competitionId);
  for (const row of catSubs) if (row?.session?.competitionId) submitted.add(row.session.competitionId);
  for (const row of rankings) if (row?.session?.competitionId) submitted.add(row.session.competitionId);
  for (const row of selections) if (row?.session?.competitionId) submitted.add(row.session.competitionId);

  return submitted;
}

function formatJudgeWithAssignments(judge, submittedIds = new Set()) {
  const assignedIds = new Set();
  const competitions = [];
  for (const a of judge.assignments || []) {
    if (!a.competitionId || assignedIds.has(a.competitionId)) continue;
    assignedIds.add(a.competitionId);
    competitions.push({
      id: a.competitionId,
      name: a.competition?.name || '',
      eventDate: a.competition?.eventDate instanceof Date
        ? a.competition.eventDate.toISOString()
        : a.competition?.eventDate || null,
      isCompleted: Boolean(a.competition?.isCompleted),
    });
  }
  if (judge.competitionId && !assignedIds.has(judge.competitionId)) {
    assignedIds.add(judge.competitionId);
  }
  return {
    ...serializeJudge(judge),
    accessToken: judge.accessToken || null,
    assignedCompetitionIds: [...assignedIds],
    assignedCompetitionCount: assignedIds.size,
    assignedCompetitions: competitions,
    submittedCompetitionIds: [...submittedIds],
  };
}

export async function listJudges({ activeOnly = false, competitionId = null } = {}) {
  const prisma = getPrismaClient();
  let where = activeOnly ? { isActive: true } : {};

  if (competitionId) {
    where = {
      ...where,
      OR: [
        { competitionId },
        { assignments: { some: { competitionId } } },
      ],
    };
  }

  const judges = await prisma.judge.findMany({
    where,
    include: {
      assignments: {
        include: {
          competition: { select: { id: true, name: true, eventDate: true, isCompleted: true } },
        },
      },
    },
    orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
  });

  const results = [];
  for (const judge of judges) {
    const submittedIds = await getJudgeSubmittedCompetitionIds(prisma, judge.id);
    results.push(formatJudgeWithAssignments(judge, submittedIds));
  }
  return results;
}

export async function getJudgeById(id) {
  const prisma = getPrismaClient();
  const judge = await prisma.judge.findUnique({
    where: { id },
    include: {
      assignments: {
        include: {
          competition: { select: { id: true, name: true, eventDate: true, isCompleted: true } },
        },
      },
    },
  });

  if (!judge) {
    throw new HttpError(404, 'Judge not found.');
  }

  const submittedIds = await getJudgeSubmittedCompetitionIds(prisma, judge.id);
  return formatJudgeWithAssignments(judge, submittedIds);
}

/**
 * Automatically assigns every existing judge to the given active competition inside a transaction.
 * Records AUTO_ASSIGN in judge_assignment_audits for each newly assigned judge.
 */
export async function assignAllJudgesToCompetition(tx, competitionId, admin = null) {
  const judges = await tx.judge.findMany({
    select: {
      id: true,
      assignments: { where: { competitionId }, select: { competitionId: true } },
    },
  });

  const missingJudgeIds = judges
    .filter((j) => (j.assignments || []).length === 0)
    .map((j) => j.id);

  if (missingJudgeIds.length === 0) return 0;

  await tx.competitionJudge.createMany({
    data: missingJudgeIds.map((judgeId) => ({
      competitionId,
      judgeId,
      accessToken: generateLegacyAssignmentToken(),
    })),
    skipDuplicates: true,
  });

  if (tx.judgeAssignmentAudit?.createMany) {
    await tx.judgeAssignmentAudit.createMany({
      data: missingJudgeIds.map((judgeId) => ({
        judgeId,
        ...auditMeta(admin),
        action: 'AUTO_ASSIGN',
        oldValues: { competitionId: null },
        newValues: { competitionId, source: 'competition_created' },
      })),
    });
  }

  return missingJudgeIds.length;
}

export async function createJudge(payload, admin = null) {
  const validated = validateJudgePayload(payload, false);
  const prisma = getPrismaClient();

  const active = await prisma.competition.findMany({
    where: { isCompleted: false },
    select: { id: true },
  });
  const competitionIds = active.map((c) => c.id);
  const judgeToken = generateJudgeAccessToken();

  const created = await prisma.$transaction(async (tx) => {
    const judge = await tx.judge.create({
      data: {
        name: validated.name,
        email: validated.email || null,
        phone: validated.phone || null,
        city: validated.city || null,
        designation: validated.designation || 'Judge',
        isActive: validated.isActive !== undefined ? validated.isActive : true,
        accessToken: judgeToken,
        competitionId: competitionIds[0] || null,
        assignments: competitionIds.length
          ? {
              create: competitionIds.map((id) => ({
                competitionId: id,
                accessToken: generateLegacyAssignmentToken(),
              })),
            }
          : undefined,
      },
      include: {
        assignments: {
          include: {
            competition: { select: { id: true, name: true, eventDate: true, isCompleted: true } },
          },
        },
      },
    });

    if (tx.judgeAssignmentAudit?.create) {
      await tx.judgeAssignmentAudit.create({
        data: {
          judgeId: judge.id,
          ...auditMeta(admin),
          action: 'AUTO_ASSIGN',
          oldValues: { competitionIds: [] },
          newValues: { name: judge.name, competitionIds, source: 'judge_created' },
        },
      });
    }

    return judge;
  });

  return formatJudgeWithAssignments(created, new Set());
}

export async function assignJudgeToCompetition({ competitionId, judgeId, admin = null }) {
  if (!competitionId || !judgeId) {
    throw new HttpError(400, 'Both competitionId and judgeId are required.');
  }

  const prisma = getPrismaClient();
  const judge = await prisma.judge.findUnique({ where: { id: judgeId } });
  if (!judge) {
    throw new HttpError(404, 'Judge not found.');
  }

  const competition = await prisma.competition.findUnique({ where: { id: competitionId } });
  if (!competition) {
    throw new HttpError(404, 'Competition not found.');
  }
  if (competition.isCompleted) {
    throw new HttpError(400, 'Cannot assign a judge to a completed competition.');
  }

  await prisma.$transaction(async (tx) => {
    await tx.competitionJudge.upsert({
      where: {
        competitionId_judgeId: { competitionId, judgeId },
      },
      create: {
        competitionId,
        judgeId,
        accessToken: generateLegacyAssignmentToken(),
      },
      update: {},
    });

    if (tx.judgeAssignmentAudit?.create) {
      await tx.judgeAssignmentAudit.create({
        data: {
          judgeId,
          ...auditMeta(admin),
          action: 'ADD_COMPETITION',
          oldValues: { competitionId: null },
          newValues: { competitionId, competitionName: competition.name },
        },
      });
    }
  });

  return { message: 'Judge assigned to competition successfully.', judge: serializeJudge(judge) };
}

export async function removeJudgeFromCompetition({ competitionId, judgeId, admin = null }) {
  if (!competitionId || !judgeId) {
    throw new HttpError(400, 'Both competitionId and judgeId are required.');
  }

  const prisma = getPrismaClient();
  const submittedIds = await getJudgeSubmittedCompetitionIds(prisma, judgeId);
  if (submittedIds.has(competitionId)) {
    const comp = await prisma.competition.findUnique({
      where: { id: competitionId },
      select: { name: true },
    });
    throw new HttpError(
      400,
      `Cannot remove judge from "${comp?.name || 'this competition'}" because they have already submitted scores.`
    );
  }

  await prisma.$transaction(async (tx) => {
    await tx.competitionJudge.deleteMany({
      where: { competitionId, judgeId },
    });

    const judge = await tx.judge.findUnique({ where: { id: judgeId } });
    if (judge && judge.competitionId === competitionId) {
      const remaining = await tx.competitionJudge.findFirst({
        where: { judgeId },
        select: { competitionId: true },
      });
      await tx.judge.update({
        where: { id: judgeId },
        data: { competitionId: remaining?.competitionId || null },
      });
    }

    if (tx.judgeAssignmentAudit?.create) {
      await tx.judgeAssignmentAudit.create({
        data: {
          judgeId,
          ...auditMeta(admin),
          action: 'REMOVE_COMPETITION',
          oldValues: { competitionId },
          newValues: { competitionId: null },
        },
      });
    }
  });

  return { message: 'Judge removed from competition successfully.' };
}

export async function updateJudge(id, payload, admin = null) {
  const validated = validateJudgePayload(payload, true);
  const prisma = getPrismaClient();

  const existing = await prisma.judge.findUnique({
    where: { id },
    include: {
      assignments: {
        include: { competition: { select: { id: true, name: true, isCompleted: true } } },
      },
    },
  });

  if (!existing) {
    throw new HttpError(404, 'Judge not found.');
  }

  const updateData = {};
  if (validated.name !== undefined) updateData.name = validated.name;
  if (validated.email !== undefined) updateData.email = validated.email;
  if (validated.phone !== undefined) updateData.phone = validated.phone;
  if (validated.city !== undefined) updateData.city = validated.city;
  if (validated.designation !== undefined) updateData.designation = validated.designation;
  if (validated.isActive !== undefined) updateData.isActive = validated.isActive;
  if (!existing.accessToken) {
    updateData.accessToken = generateJudgeAccessToken();
  }

  const hasAssignmentsUpdate = Array.isArray(payload?.competitionIds);
  const currentIds = new Set(existing.assignments.map((a) => a.competitionId));
  let addedIds = [];
  let removedIds = [];
  let nextIds = [...currentIds];

  if (hasAssignmentsUpdate) {
    nextIds = [...new Set(payload.competitionIds.filter((cid) => typeof cid === 'string' && cid))];
    if (nextIds.length === 0) {
      throw new HttpError(400, 'Select at least one competition to judge.');
    }

    const nextSet = new Set(nextIds);
    addedIds = nextIds.filter((cid) => !currentIds.has(cid));
    removedIds = [...currentIds].filter((cid) => !nextSet.has(cid));

    if (addedIds.length > 0) {
      const targetComps = await prisma.competition.findMany({
        where: { id: { in: addedIds }, isCompleted: false },
        select: { id: true },
      });
      if (targetComps.length !== addedIds.length) {
        throw new HttpError(400, 'Cannot assign a judge to a completed or missing competition.');
      }
    }

    if (removedIds.length > 0) {
      const submittedIds = await getJudgeSubmittedCompetitionIds(prisma, id);
      const blocked = removedIds.filter((cid) => submittedIds.has(cid));
      if (blocked.length > 0) {
        const blockedNames = existing.assignments
          .filter((a) => blocked.includes(a.competitionId))
          .map((a) => a.competition?.name || a.competitionId);
        throw new HttpError(
          400,
          `Cannot remove "${existing.name}" from ${blockedNames.join(', ')} because they have already submitted scores.`
        );
      }
    }

    if (existing.competitionId && removedIds.includes(existing.competitionId)) {
      updateData.competitionId = nextIds[0] || null;
    } else if (!existing.competitionId && nextIds.length > 0) {
      updateData.competitionId = nextIds[0];
    }
  }

  const updated = await prisma.$transaction(async (tx) => {
    if (removedIds.length > 0) {
      await tx.competitionJudge.deleteMany({
        where: { judgeId: id, competitionId: { in: removedIds } },
      });
    }
    if (addedIds.length > 0) {
      await tx.competitionJudge.createMany({
        data: addedIds.map((competitionId) => ({
          competitionId,
          judgeId: id,
          accessToken: generateLegacyAssignmentToken(),
        })),
        skipDuplicates: true,
      });
    }

    const saved = await tx.judge.update({
      where: { id },
      data: updateData,
      include: {
        assignments: {
          include: {
            competition: { select: { id: true, name: true, eventDate: true, isCompleted: true } },
          },
        },
      },
    });

    if (hasAssignmentsUpdate && (addedIds.length > 0 || removedIds.length > 0) && tx.judgeAssignmentAudit?.create) {
      await tx.judgeAssignmentAudit.create({
        data: {
          judgeId: id,
          ...auditMeta(admin),
          action: 'UPDATE_ASSIGNMENTS',
          oldValues: { competitionIds: [...currentIds] },
          newValues: { competitionIds: nextIds, addedIds, removedIds },
        },
      });
    }

    return saved;
  });

  const submittedIds = await getJudgeSubmittedCompetitionIds(prisma, id);
  return formatJudgeWithAssignments(updated, submittedIds);
}

export async function resetJudgeLink(judgeId, admin = null) {
  const prisma = getPrismaClient();
  const existing = await prisma.judge.findUnique({ where: { id: judgeId } });
  if (!existing) {
    throw new HttpError(404, 'Judge not found.');
  }

  const newToken = generateJudgeAccessToken();
  const updated = await prisma.$transaction(async (tx) => {
    const saved = await tx.judge.update({
      where: { id: judgeId },
      data: { accessToken: newToken },
    });

    if (tx.judgeAssignmentAudit?.create) {
      await tx.judgeAssignmentAudit.create({
        data: {
          judgeId,
          ...auditMeta(admin),
          action: 'RESET_LINK',
          oldValues: { hadToken: Boolean(existing.accessToken) },
          newValues: { resetAt: new Date().toISOString() },
        },
      });
    }
    return saved;
  });

  return {
    judgeId: updated.id,
    accessToken: updated.accessToken,
  };
}

export async function deleteJudge(id) {
  const prisma = getPrismaClient();

  const existing = await prisma.judge.findUnique({
    where: { id },
    include: {
      _count: {
        select: {
          selections: true,
          rankings: true,
          submissions: true,
          liveSubmissions: true,
        },
      },
    },
  });

  if (!existing) {
    throw new HttpError(404, 'Judge not found.');
  }

  const hasHistory =
    (existing._count?.selections || 0) > 0 ||
    (existing._count?.rankings || 0) > 0 ||
    (existing._count?.submissions || 0) > 0 ||
    (existing._count?.liveSubmissions || 0) > 0;

  if (hasHistory) {
    await prisma.judge.update({
      where: { id },
      data: { isActive: false },
    });
    return {
      message: `Judge "${existing.name}" removed from active directory. Historical judging evaluations and submissions are preserved.`,
      deleted: true,
      preservedHistory: true,
    };
  }

  await prisma.judge.delete({
    where: { id },
  });

  return { message: `Judge "${existing.name}" deleted successfully.`, deleted: true };
}
