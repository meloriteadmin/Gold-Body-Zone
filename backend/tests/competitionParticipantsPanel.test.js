import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { env } from '../src/config/env.js';
import { getPrismaClient } from '../src/config/prisma.js';
import { requireAdmin } from '../src/middleware/requireAdmin.js';
import { listCompetitionParticipants } from '../src/services/trunkRange.service.js';

const hasLocalDb = env.isDatabaseConfigured && ['127.0.0.1', 'localhost'].includes(new URL(env.databaseUrl).hostname);

describe('Competition participants panel API', { skip: !hasLocalDb }, () => {
  const prisma = getPrismaClient();
  const suffix = Date.now();
  let compA;
  let compB;
  let catLight;
  let catHeavy;
  let ids = {};

  before(async () => {
    compA = await prisma.competition.create({
      data: {
        slug: `panel-a-${suffix}`,
        name: 'Panel Test A',
        competitionType: 'Bodybuilding',
        isPublished: true,
        isCompleted: false,
        trunkStart: 1,
        trunkEnd: 30,
        categories: {
          create: [
            { name: '55–65 kg', categoryType: 'WEIGHT', gender: 'MALE', sortOrder: 1, trunkStart: 1, trunkEnd: 15 },
            { name: '65–75 kg', categoryType: 'WEIGHT', gender: 'MALE', sortOrder: 2, trunkStart: 16, trunkEnd: 30 },
          ],
        },
      },
      include: { categories: { orderBy: { sortOrder: 'asc' } } },
    });
    [catLight, catHeavy] = compA.categories;

    compB = await prisma.competition.create({
      data: {
        slug: `panel-b-${suffix}`,
        name: 'Panel Test B',
        competitionType: 'Bodybuilding',
        isPublished: true,
        isCompleted: false,
        categories: {
          create: [{ name: 'Open', categoryType: 'OPEN', gender: 'MALE', sortOrder: 1 }],
        },
      },
      include: { categories: true },
    });

    const seed = [
      { key: 'adityaLight', comp: compA.id, cat: catLight.id, name: 'Aditya More', code: `PNL-${suffix}-1`, phone: '9800000001', trunk: 2, paid: true },
      { key: 'rohanLight', comp: compA.id, cat: catLight.id, name: 'Rohan Joshi', code: `PNL-${suffix}-2`, phone: '9800000002', trunk: null, paid: true },
      { key: 'unpaidLight', comp: compA.id, cat: catLight.id, name: 'Unpaid User', code: `PNL-${suffix}-3`, phone: '9800000003', trunk: null, paid: false },
      { key: 'divyaHeavy', comp: compA.id, cat: catHeavy.id, name: 'Divya Patil', code: `PNL-${suffix}-4`, phone: '9800000004', trunk: 18, paid: true },
      { key: 'otherComp', comp: compB.id, cat: compB.categories[0].id, name: 'Aditya Other', code: `PNL-${suffix}-5`, phone: '9800000005', trunk: null, paid: true },
    ];

    for (const s of seed) {
      const reg = await prisma.registration.create({
        data: {
          registrationCode: s.code,
          competitionId: s.comp,
          categoryId: s.cat,
          participantName: s.name,
          mobileNumber: s.phone,
          gender: 'MALE',
          age: 24,
          weightKg: 60,
          district: 'Nashik',
          representingType: 'INDIVIDUAL',
          gymName: 'Other / Individual',
          trunkNumber: s.trunk,
          registrationStatus: s.paid ? 'CONFIRMED' : 'PENDING',
          paymentStatus: s.paid ? 'PAID' : 'PENDING',
          paymentMethod: s.paid ? 'CASH' : null,
          isManual: true,
          payment: {
            create: {
              amount: 500,
              status: s.paid ? 'PAID' : 'PENDING',
              paidAt: s.paid ? new Date() : null,
              verifiedAt: s.paid ? new Date() : null,
              verificationSource: s.paid ? 'ADMIN_OFFLINE' : null,
            },
          },
        },
      });
      ids[s.key] = reg.id;
    }
  });

  after(async () => {
    await prisma.registration.deleteMany({ where: { competitionId: { in: [compA.id, compB.id] } } });
    await prisma.competition.deleteMany({ where: { id: { in: [compA.id, compB.id] } } });
    await prisma.$disconnect();
  });

  it('returns only that competition confirmed paid participants with accurate counts', async () => {
    const res = await listCompetitionParticipants(compA.id, {}, prisma);
    assert.equal(res.counts.total, 3);
    assert.equal(res.counts.assigned, 2);
    assert.equal(res.counts.unassigned, 1);
    const gotIds = res.participants.map((p) => p.id);
    assert.deepEqual(gotIds, [ids.adityaLight, ids.divyaHeavy, ids.rohanLight]);
    assert.ok(!gotIds.includes(ids.unpaidLight));
    assert.ok(!gotIds.includes(ids.otherComp));
  });

  it('filters by categoryId while preserving overall counts', async () => {
    const res = await listCompetitionParticipants(compA.id, { categoryId: catLight.id }, prisma);
    assert.equal(res.counts.total, 3);
    assert.equal(res.pagination.total, 2);
    assert.deepEqual(res.participants.map((p) => p.id), [ids.adityaLight, ids.rohanLight]);
  });

  it('filters unassigned ("No trunk number") participants only', async () => {
    const res = await listCompetitionParticipants(compA.id, { filter: 'unassigned' }, prisma);
    assert.equal(res.pagination.total, 1);
    assert.deepEqual(res.participants.map((p) => p.id), [ids.rohanLight]);
  });

  it('finds Aditya when searching "ya" inside selected category only', async () => {
    const inside = await listCompetitionParticipants(compA.id, { categoryId: catLight.id, search: 'ya' }, prisma);
    assert.deepEqual(inside.participants.map((p) => p.id), [ids.adityaLight]);

    const otherCat = await listCompetitionParticipants(compA.id, { categoryId: catHeavy.id, search: 'ya' }, prisma);
    assert.deepEqual(otherCat.participants.map((p) => p.id), [ids.divyaHeavy]);
  });

  it('returns empty list for search with no results', async () => {
    const res = await listCompetitionParticipants(compA.id, { search: 'zzzqqqxxx' }, prisma);
    assert.equal(res.pagination.total, 0);
    assert.equal(res.participants.length, 0);
  });

  it('blocks logged-out access via requireAdmin with 401', async () => {
    let err = null;
    await requireAdmin({ headers: {}, method: 'GET' }, {}, (e) => {
      err = e;
    });
    assert.equal(err?.statusCode, 401);
  });
});
