import { getPrismaClient } from '../config/prisma.js';
import { HttpError } from '../utils/httpError.js';

export function assertTrunkInCategoryRange(category, number) {
  if (category?.trunkStart == null || category?.trunkEnd == null) {
    throw new HttpError(400, `Set a trunk number range for ${category?.name || 'this category'} before assigning a number.`);
  }
  if (number < category.trunkStart || number > category.trunkEnd) {
    throw new HttpError(400, `Trunk number for ${category.name} must be between ${category.trunkStart} and ${category.trunkEnd}.`);
  }
}

export async function setCategoryTrunkRange(competitionId, categoryId, body = {}) {
  const start = Number(body.start);
  const end = Number(body.end);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end > 99999) {
    throw new HttpError(400, 'Enter a valid range: whole numbers from 1 to 99999, with From no greater than To.');
  }
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${competitionId}))`;
    const category = await tx.competitionCategory.findUnique({ where: { id: categoryId } });
    if (!category || category.competitionId !== competitionId) throw new HttpError(404, 'Category not found in this competition.');
    const overlap = await tx.competitionCategory.findFirst({
      where: { competitionId, id: { not: categoryId }, trunkStart: { lte: end }, trunkEnd: { gte: start } },
      select: { name: true, trunkStart: true, trunkEnd: true },
    });
    if (overlap) throw new HttpError(409, `${overlap.name} already uses ${overlap.trunkStart}–${overlap.trunkEnd}. Choose a range that does not overlap.`);
    const invalidOwn = await tx.registration.findFirst({
      where: { categoryId, OR: [{ trunkNumber: { lt: start } }, { trunkNumber: { gt: end } }] },
      select: { participantName: true, trunkNumber: true },
    });
    if (invalidOwn) throw new HttpError(409, `${invalidOwn.participantName} already has trunk #${invalidOwn.trunkNumber}. Move that number into the new range first.`);
    const occupied = await tx.registration.findFirst({
      where: { competitionId, categoryId: { not: categoryId }, trunkNumber: { gte: start, lte: end } },
      select: { participantName: true, trunkNumber: true },
    });
    if (occupied) throw new HttpError(409, `Trunk #${occupied.trunkNumber} already belongs to ${occupied.participantName} in another category.`);
    return tx.competitionCategory.update({ where: { id: categoryId }, data: { trunkStart: start, trunkEnd: end } });
  });
}
