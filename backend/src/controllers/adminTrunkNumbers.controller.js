import { CONFIRMED_PAID_WHERE } from '../services/paymentSettlement.service.js';
import { getPrismaClient } from '../config/prisma.js';
import { generateTrunkNumbersExcel } from '../services/export.service.js';
import {
  assignTrunkNumbersForCompetition,
  editRegistrationTrunkNumber,
} from '../services/trunkNumber.service.js';
import { HttpError } from '../utils/httpError.js';
import { REGISTRATION_INCLUDE, serializeRegistration } from '../utils/serializers.js';
import {
  assignParticipantTrunk,
  listActiveCompetitionTrunkRanges,
  listCompetitionParticipants,
  saveCompetitionTrunkRanges,
  searchTrunkParticipants,
  setCategoryTrunkRange,
  suggestNextFreeTrunkNumber,
} from '../services/trunkRange.service.js';

export async function listCompetitionParticipantsHandler(req, res, next) {
  try {
    const data = await listCompetitionParticipants(req.params.id, {
      categoryId: req.query.categoryId,
      filter: req.query.filter,
      search: req.query.search,
      page: req.query.page,
      limit: req.query.limit,
    });
    res.status(200).json(data);
  } catch (error) {
    next(error);
  }
}

export async function searchTrunkParticipantsHandler(req, res, next) {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search : '';
    const data = await searchTrunkParticipants(search);
    res.status(200).json(data);
  } catch (error) {
    next(error);
  }
}

export async function getNextFreeTrunkNumberHandler(req, res, next) {
  try {
    const competitionId = typeof req.query.competitionId === 'string' ? req.query.competitionId.trim() : '';
    const categoryId = typeof req.query.categoryId === 'string' ? req.query.categoryId.trim() : '';
    if (!competitionId || !categoryId) {
      throw new HttpError(400, 'competitionId and categoryId are required.');
    }
    const data = await suggestNextFreeTrunkNumber(getPrismaClient(), competitionId, categoryId);
    res.status(200).json(data);
  } catch (error) {
    next(error);
  }
}

export async function assignParticipantTrunkHandler(req, res, next) {
  try {
    const result = await assignParticipantTrunk(req.params.registrationId, req.body || {}, req.admin);
    const message = result.clearedTrunk
      ? `Moved ${result.participant.participantName} and cleared previous trunk number.`
      : result.participant.trunkNumber != null
        ? `Assigned trunk #${result.participant.trunkNumber} to ${result.participant.participantName}.`
        : `Saved ${result.participant.participantName}'s details. No trunk number assigned.`;
    res.status(200).json({
      success: true,
      message,
      ...result,
    });
  } catch (error) {
    next(error);
  }
}

export async function listTrunkRangesHandler(_req, res, next) {
  try {
    const data = await listActiveCompetitionTrunkRanges();
    res.status(200).json(data);
  } catch (error) {
    next(error);
  }
}

export async function saveCompetitionTrunkRangesHandler(req, res, next) {
  try {
    const result = await saveCompetitionTrunkRanges(req.params.id, req.body || {});
    res.status(200).json({
      success: true,
      message: `Trunk number ranges saved for ${result.competition.name}.`,
      ...result,
    });
  } catch (error) {
    next(error);
  }
}

export async function setCategoryTrunkRangeHandler(req, res, next) {
  try {
    const category = await setCategoryTrunkRange(req.params.id, req.params.categoryId, req.body || {});
    res.json({ category });
  } catch (error) { next(error); }
}

export async function assignTrunkNumbersHandler(req, res, next) {
  try {
    const competitionId = req.params.id;
    if (!competitionId) {
      throw new HttpError(400, 'Competition ID is required.');
    }

    const result = await assignTrunkNumbersForCompetition(competitionId);
    res.status(200).json({
      success: true,
      message:
        result.newlyAssignedCount > 0
          ? `Successfully assigned trunk numbers to ${result.newlyAssignedCount} candidate(s).`
          : 'All eligible candidates already have trunk numbers assigned. No changes were made.',
      ...result,
    });
  } catch (err) {
    next(err);
  }
}

export async function getCompetitionTrunkNumbersHandler(req, res, next) {
  try {
    const competitionId = req.params.id;
    if (!competitionId) {
      throw new HttpError(400, 'Competition ID is required.');
    }

    const prisma = getPrismaClient();
    const competition = await prisma.competition.findUnique({
      where: { id: competitionId },
      select: {
        id: true,
        trunkNumbersAssignedAt: true,
      },
    });

    if (!competition) {
      throw new HttpError(404, 'Competition not found.');
    }

    const registrations = await prisma.registration.findMany({
      where: {
        competitionId,
        ...CONFIRMED_PAID_WHERE,
      },
      include: REGISTRATION_INCLUDE,
      orderBy: [
        { trunkNumber: 'asc' },
        { createdAt: 'asc' },
      ],
    });

    res.status(200).json({
      competitionId,
      trunkNumbersAssignedAt: competition.trunkNumbersAssignedAt
        ? competition.trunkNumbersAssignedAt instanceof Date
          ? competition.trunkNumbersAssignedAt.toISOString()
          : new Date(competition.trunkNumbersAssignedAt).toISOString()
        : null,
      candidates: registrations.map(serializeRegistration),
    });
  } catch (err) {
    next(err);
  }
}

export async function editTrunkNumberHandler(req, res, next) {
  try {
    const competitionId = req.params.id;
    const registrationId = req.params.registrationId;
    const trunkNumber = req.body?.trunkNumber;

    if (!competitionId) {
      throw new HttpError(400, 'Competition ID is required.');
    }
    if (!registrationId) {
      throw new HttpError(400, 'Registration ID is required.');
    }
    if (trunkNumber === undefined || trunkNumber === null || trunkNumber === '') {
      throw new HttpError(400, 'Trunk number is required.');
    }

    const updated = await editRegistrationTrunkNumber(
      competitionId,
      registrationId,
      trunkNumber
    );

    res.status(200).json({
      success: true,
      message: `Trunk number updated to ${updated.trunkNumber}.`,
      registration: updated,
    });
  } catch (err) {
    next(err);
  }
}

export async function exportTrunkNumbersExcelHandler(req, res, next) {
  try {
    const competitionId = req.params.id;
    if (!competitionId) {
      throw new HttpError(400, 'Competition ID is required.');
    }

    const prisma = getPrismaClient();
    const competition = await prisma.competition.findUnique({
      where: { id: competitionId },
    });

    if (!competition) {
      throw new HttpError(404, 'Competition not found.');
    }

    // Export trunk numbers for confirmed, paid registrations.
    const registrations = await prisma.registration.findMany({
      where: {
        competitionId,
        ...CONFIRMED_PAID_WHERE,
      },
      include: REGISTRATION_INCLUDE,
      orderBy: [
        { trunkNumber: 'asc' },
        { createdAt: 'asc' },
      ],
    });

    const excelBuffer = await generateTrunkNumbersExcel(competition, registrations);

    const safeSlug = (competition.slug || competition.name || 'competition')
      .replace(/[^a-zA-Z0-9_-]/g, '_');
    const filename = `Trunk_Numbers_${safeSlug}_${new Date().toISOString().slice(0, 10)}.xlsx`;

    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${filename}"`
    );
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.status(200).send(excelBuffer);
  } catch (err) {
    next(err);
  }
}
