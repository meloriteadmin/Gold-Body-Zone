import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  assignParticipantTrunk,
  saveCompetitionTrunkRanges,
} from '../src/services/trunkRange.service.js';

function makeMockPrisma({
  competitions,
  registrations,
  judgingSessions = [],
  liveHeats = [],
}) {
  const comps = structuredClone(competitions);
  const regs = structuredClone(registrations);
  const audits = [];

  const tx = {
    async $executeRaw() {},
    judgingSession: {
      async findFirst({ where }) {
        return judgingSessions.find((s) => s.competitionId === where.competitionId && s.revokedAt == null) || null;
      },
    },
    liveHeat: {
      async findFirst({ where }) {
        return liveHeats.find((h) => h.competitionId === where.competitionId && h.status !== 'CANCELLED') || null;
      },
    },
    competition: {
      async findUnique({ where }) {
        return comps.find((c) => c.id === where.id) || null;
      },
      async findMany({ where }) {
        return comps.filter((c) => {
          if (where.id?.not && c.id === where.id.not) return false;
          if (where.isPublished !== undefined && c.isPublished !== where.isPublished) return false;
          if (where.isCompleted !== undefined && c.isCompleted !== where.isCompleted) return false;
          if (where.trunkStart?.not === null && c.trunkStart == null) return false;
          if (where.trunkEnd?.not === null && c.trunkEnd == null) return false;
          return true;
        });
      },
      async update({ where, data }) {
        const c = comps.find((item) => item.id === where.id);
        Object.assign(c, data);
        return c;
      },
    },
    competitionCategory: {
      async findUnique({ where }) {
        for (const c of comps) {
          const cat = c.categories.find((item) => item.id === where.id);
          if (cat) return { ...cat, competitionId: c.id };
        }
        return null;
      },
      async update({ where, data }) {
        for (const c of comps) {
          const cat = c.categories.find((item) => item.id === where.id);
          if (cat) {
            Object.assign(cat, data);
            return cat;
          }
        }
        return null;
      },
    },
    registration: {
      async findUnique({ where }) {
        const r = regs.find((item) => item.id === where.id);
        if (!r) return null;
        const comp = comps.find((c) => c.id === r.competitionId);
        const cat = comp.categories.find((c) => c.id === r.categoryId);
        return { ...r, competition: comp, category: cat };
      },
      async findFirst({ where }) {
        return regs.find((r) => {
          if (where.competitionId && r.competitionId !== where.competitionId) return false;
          if (where.trunkNumber !== undefined && r.trunkNumber !== where.trunkNumber) return false;
          if (where.id?.not && r.id === where.id.not) return false;
          return true;
        }) || null;
      },
      async findMany({ where }) {
        return regs.filter((r) => {
          if (where.competitionId && r.competitionId !== where.competitionId) return false;
          if (where.categoryId && r.categoryId !== where.categoryId) return false;
          if (where.trunkNumber?.not === null && r.trunkNumber == null) return false;
          if (where.trunkNumber?.gte != null && (r.trunkNumber == null || r.trunkNumber < where.trunkNumber.gte || r.trunkNumber > where.trunkNumber.lte)) return false;
          if (where.OR) {
            return where.OR.some((clause) => {
              if (clause.trunkNumber?.lt != null) return r.trunkNumber < clause.trunkNumber.lt;
              if (clause.trunkNumber?.gt != null) return r.trunkNumber > clause.trunkNumber.gt;
              return false;
            });
          }
          return true;
        });
      },
      async count() {
        return regs.length;
      },
      async groupBy({ by }) {
        const field = by[0];
        const map = new Map();
        for (const r of regs) {
          map.set(r[field], (map.get(r[field]) || 0) + 1);
        }
        return [...map.entries()].map(([k, v]) => ({ [field]: k, _count: { _all: v } }));
      },
      async update({ where, data }) {
        const r = regs.find((item) => item.id === where.id);
        Object.assign(r, data);
        const comp = comps.find((c) => c.id === r.competitionId);
        const cat = comp.categories.find((c) => c.id === r.categoryId);
        return { ...r, competition: comp, category: cat };
      },
    },
    trunkAssignmentAudit: {
      async create({ data }) {
        audits.push(data);
        return data;
      },
    },
  };

  return {
    audits,
    regs,
    async $transaction(fn) {
      return fn(tx);
    },
  };
}

function baseFixture() {
  return {
    competitions: [
      {
        id: 'comp-bb',
        slug: 'bodybuilding',
        name: 'Bodybuilding',
        competitionType: 'Bodybuilding',
        ageEligibility: null,
        genderEligibility: 'MALE_ONLY',
        registrationFee: 750,
        isPublished: true,
        isCompleted: false,
        trunkStart: 1,
        trunkEnd: 50,
        eventDate: null,
        categories: [
          { id: 'cat-65', name: '55–65 kg', categoryType: 'WEIGHT', gender: 'MALE', trunkStart: 1, trunkEnd: 20 },
          { id: 'cat-75', name: '65–75 kg', categoryType: 'WEIGHT', gender: 'MALE', trunkStart: 21, trunkEnd: 40 },
        ],
      },
      {
        id: 'comp-mp',
        slug: 'mens-physique',
        name: "Men's Physique",
        competitionType: "Men's Physique",
        ageEligibility: null,
        genderEligibility: 'MALE_ONLY',
        registrationFee: 500,
        isPublished: true,
        isCompleted: false,
        trunkStart: 51,
        trunkEnd: 100,
        eventDate: null,
        categories: [
          { id: 'cat-u175', name: 'Under 175 cm', categoryType: 'HEIGHT', gender: 'MALE', trunkStart: 51, trunkEnd: 75 },
        ],
      },
    ],
    registrations: [
      {
        id: 'reg-1',
        participantName: 'Aarav Patil',
        mobileNumber: '9876543210',
        registrationCode: 'GBZ-001',
        competitionId: 'comp-bb',
        categoryId: 'cat-65',
        gender: 'MALE',
        age: 24,
        weightKg: 60,
        heightCm: 165,
        trunkNumber: null,
        registrationStatus: 'CONFIRMED',
        paymentStatus: 'PAID',
      },
      {
        id: 'reg-2',
        participantName: 'Rohan Joshi',
        mobileNumber: '9811122233',
        registrationCode: 'GBZ-002',
        competitionId: 'comp-bb',
        categoryId: 'cat-65',
        gender: 'MALE',
        age: 25,
        weightKg: 62,
        heightCm: 168,
        trunkNumber: 12,
        registrationStatus: 'CONFIRMED',
        paymentStatus: 'PAID',
      },
    ],
  };
}

const mockAdmin = { id: 'admin-1', email: 'bbfanashik@gmail.com' };

describe('Assign Trunk Number — participant assignment & range locks', () => {
  it('assigns a free trunk number inside category range and records audit log', async () => {
    const db = makeMockPrisma(baseFixture());
    const result = await assignParticipantTrunk('reg-1', { trunkNumber: 5 }, mockAdmin, db);
    assert.equal(result.participant.trunkNumber, 5);
    assert.equal(db.audits.length, 1);
    assert.equal(db.audits[0].action, 'TRUNK_ASSIGNMENT');
    assert.equal(db.audits[0].oldValues.trunkNumber, null);
    assert.equal(db.audits[0].newValues.trunkNumber, 5);
    assert.equal(db.audits[0].adminEmail, mockAdmin.email);
  });

  it('blocks duplicate trunk number and names the conflicting participant', async () => {
    const db = makeMockPrisma(baseFixture());
    await assert.rejects(
      () => assignParticipantTrunk('reg-1', { trunkNumber: 12 }, mockAdmin, db),
      (err) => {
        assert.equal(err.statusCode, 409);
        assert.equal(err.message, 'Number 12 is already assigned to Rohan Joshi.');
        return true;
      }
    );
  });

  it('blocks trunk number outside category range', async () => {
    const db = makeMockPrisma(baseFixture());
    await assert.rejects(
      () => assignParticipantTrunk('reg-1', { trunkNumber: 25 }, mockAdmin, db),
      (err) => {
        assert.equal(err.statusCode, 400);
        assert.match(err.message, /must be between 1 and 20/);
        return true;
      }
    );
  });

  it('clears previous trunk number on category change and suggests next free number', async () => {
    const db = makeMockPrisma(baseFixture());
    const result = await assignParticipantTrunk(
      'reg-2',
      { categoryId: 'cat-75', weightKg: 70 },
      mockAdmin,
      db
    );
    assert.equal(result.participant.categoryId, 'cat-75');
    assert.equal(result.participant.trunkNumber, null);
    assert.equal(result.clearedTrunk, true);
    assert.equal(result.suggestion.nextNumber, 21);
    assert.equal(db.audits[0].action, 'CATEGORY_CHANGE');
  });

  it('blocks competition change when registration fee differs', async () => {
    const db = makeMockPrisma(baseFixture());
    await assert.rejects(
      () => assignParticipantTrunk('reg-1', { competitionId: 'comp-mp', categoryId: 'cat-u175' }, mockAdmin, db),
      (err) => {
        assert.equal(err.statusCode, 409);
        assert.equal(err.message, 'Fee differs. Change not allowed here.');
        return true;
      }
    );
  });

  it('blocks category assignment when participant fails weight limit', async () => {
    const db = makeMockPrisma(baseFixture());
    await assert.rejects(
      () => assignParticipantTrunk('reg-1', { categoryId: 'cat-75', weightKg: 60 }, mockAdmin, db),
      (err) => {
        assert.equal(err.statusCode, 400);
        assert.match(err.message, /does not fit 65–75 kg/);
        return true;
      }
    );
  });

  it('blocks edits after judging or live scoring has started', async () => {
    const db = makeMockPrisma({
      ...baseFixture(),
      liveHeats: [{ id: 'heat-1', competitionId: 'comp-bb', status: 'OPEN' }],
    });
    await assert.rejects(
      () => assignParticipantTrunk('reg-1', { trunkNumber: 5 }, mockAdmin, db),
      (err) => {
        assert.equal(err.statusCode, 409);
        assert.match(err.message, /Judging or scoring has already started/);
        return true;
      }
    );
  });

  it('blocks range edit that would orphan already-assigned trunk numbers and lists them', async () => {
    const db = makeMockPrisma(baseFixture());
    await assert.rejects(
      () =>
        saveCompetitionTrunkRanges(
          'comp-bb',
          {
            start: 1,
            end: 50,
            categories: [{ categoryId: 'cat-65', start: 1, end: 10 }],
          },
          db
        ),
      (err) => {
        assert.equal(err.statusCode, 409);
        assert.match(err.message, /Rohan Joshi \(#12\)/);
        return true;
      }
    );
  });
});
