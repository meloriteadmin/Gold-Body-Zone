import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { env } from '../src/config/env.js';
import { getPrismaClient } from '../src/config/prisma.js';
import {
  SEARCH_SIMILARITY_THRESHOLD,
  classifySearchQuery,
  normalizePhoneDigits,
  normalizeSearchText,
  queryRankedParticipantSearch,
} from '../src/services/adminSearch.service.js';

describe('adminSearch helpers (unit)', () => {
  it('normalizes case, spaces, punctuation, and accents', () => {
    assert.equal(normalizeSearchText('  Róhan   Jöshi!!  '), 'rohan joshi');
    assert.equal(normalizePhoneDigits('+91 98765-43210'), '9876543210');
    assert.equal(normalizePhoneDigits('09876543210'), '9876543210');
  });

  it('classifies short queries, single digits, multi-word, and long queries', () => {
    const shortQ = classifySearchQuery('a');
    assert.equal(shortQ.isShort, true);
    assert.equal(shortQ.allowContains, false);
    assert.equal(shortQ.allowFuzzy, false);
    assert.equal(shortQ.allowIdMatch, false);

    const singleDigit = classifySearchQuery('9');
    assert.equal(singleDigit.allowPhoneStart, false);
    assert.equal(singleDigit.allowPhoneLast4, false);

    const multi = classifySearchQuery('rohan jo');
    assert.equal(multi.isMultiWord, true);
    assert.deepEqual(multi.words, ['rohan', 'jo']);
    assert.equal(multi.allowFuzzy, false);

    assert.equal(SEARCH_SIMILARITY_THRESHOLD, 0.35);
  });
});

const hasLocalDb = env.isDatabaseConfigured && ['127.0.0.1', 'localhost'].includes(new URL(env.databaseUrl).hostname);

describe('queryRankedParticipantSearch (PostgreSQL)', { skip: !hasLocalDb }, () => {
  const prisma = getPrismaClient();
  const slug = `search-test-${Date.now()}`;
  let comp;
  let cat;
  let ids = {};

  before(async () => {
    comp = await prisma.competition.create({
      data: {
        slug,
        name: 'Search Test Open',
        competitionType: 'Bodybuilding',
        isPublished: true,
        isCompleted: false,
        categories: {
          create: [{ name: 'Open', categoryType: 'OPEN', gender: 'MALE', sortOrder: 1 }],
        },
      },
      include: { categories: true },
    });
    cat = comp.categories[0];

    const seed = [
      { key: 'aarav', name: 'Aarav Patil', code: 'SRCH-001', phone: '9876543210', paid: true },
      { key: 'aditya', name: 'Aditya More', code: 'SRCH-005', phone: '9866677788', paid: true },
      { key: 'itesh', name: 'Itesh Deshmukh', code: 'SRCH-006', phone: '9877788899', paid: true },
      { key: 'karan', name: 'Karan Gaikwad', code: 'SRCH-002', phone: '9811122233', paid: true },
      { key: 'rohanJoshi', name: 'Rohan Joshi', code: 'SRCH-003', phone: '9822233344', paid: true },
      { key: 'rohanSawant', name: 'Rohan Sawant', code: 'SRCH-004', phone: '9833344455', paid: true },
      { key: 'kale', name: 'Omkar Kale', code: 'XYZW-999', phone: '9844455566', paid: true },
      { key: 'unpaid', name: 'Karan Unpaid', code: 'SRCH-UNP', phone: '9855566677', paid: false },
    ];

    for (const item of seed) {
      const reg = await prisma.registration.create({
        data: {
          registrationCode: item.code,
          competitionId: comp.id,
          categoryId: cat.id,
          participantName: item.name,
          mobileNumber: item.phone,
          gender: 'MALE',
          age: 24,
          district: 'Nashik',
          representingType: 'INDIVIDUAL',
          gymName: 'Other / Individual',
          registrationStatus: item.paid ? 'CONFIRMED' : 'PENDING',
          paymentStatus: item.paid ? 'PAID' : 'PENDING',
          paymentMethod: item.paid ? 'CASH' : null,
          isManual: true,
          payment: {
            create: {
              amount: 500,
              status: item.paid ? 'PAID' : 'PENDING',
              paidAt: item.paid ? new Date() : null,
              verifiedAt: item.paid ? new Date() : null,
              verificationSource: item.paid ? 'ADMIN_OFFLINE' : null,
            },
          },
        },
      });
      ids[item.key] = reg.id;
    }
  });

  after(async () => {
    await prisma.registration.deleteMany({ where: { competitionId: comp.id } });
    await prisma.competition.delete({ where: { id: comp.id } });
    await prisma.$disconnect();
  });

  it('matches "a" only at word starts (matches Aarav, never Karan)', async () => {
    const res = await queryRankedParticipantSearch(prisma, {
      rawQuery: 'a',
      requireConfirmedPaid: true,
      competitionId: comp.id,
      limit: 20,
    });
    assert.ok(res.ids.includes(ids.aarav));
    assert.ok(!res.ids.includes(ids.karan));
    assert.ok(!res.ids.includes(ids.unpaid));
  });

  it('matches "ka" at word starts (Karan Gaikwad and Omkar Kale)', async () => {
    const res = await queryRankedParticipantSearch(prisma, {
      rawQuery: 'ka',
      requireConfirmedPaid: true,
      competitionId: comp.id,
      limit: 20,
    });
    assert.ok(res.ids.includes(ids.karan));
    assert.ok(res.ids.includes(ids.kale));
    assert.equal(res.ids[0], ids.karan, 'first-name prefix should rank above last-name prefix');
    assert.ok(!res.ids.includes(ids.unpaid));
  });

  it('matches "karan" and excludes unpaid participant with similar name', async () => {
    const res = await queryRankedParticipantSearch(prisma, {
      rawQuery: 'karan',
      requireConfirmedPaid: true,
      competitionId: comp.id,
      limit: 20,
    });
    assert.equal(res.ids[0], ids.karan);
    assert.ok(!res.ids.includes(ids.unpaid));
    assert.equal(res.fuzzyOnly, false);
  });

  it('fuzzy-matches "karn" to Karan Gaikwad with fuzzyOnly=true', async () => {
    const res = await queryRankedParticipantSearch(prisma, {
      rawQuery: 'karn',
      requireConfirmedPaid: true,
      competitionId: comp.id,
      limit: 20,
    });
    assert.ok(res.ids.includes(ids.karan));
    assert.equal(res.fuzzyOnly, true);
    assert.equal(res.metaById.get(ids.karan)?.isFuzzy, true);
    assert.ok(!res.ids.includes(ids.unpaid));
  });

  it('matches "gaik" at word start of last name', async () => {
    const res = await queryRankedParticipantSearch(prisma, {
      rawQuery: 'gaik',
      requireConfirmedPaid: true,
      competitionId: comp.id,
      limit: 20,
    });
    assert.ok(res.ids.includes(ids.karan));
  });

  it('matches multi-word "rohan jo" to Rohan Joshi only, not Rohan Sawant', async () => {
    const res = await queryRankedParticipantSearch(prisma, {
      rawQuery: 'rohan jo',
      requireConfirmedPaid: true,
      competitionId: comp.id,
      limit: 20,
    });
    assert.deepEqual(res.ids, [ids.rohanJoshi]);
  });

  it('matches full phone number (with +91 and spaces) and last 4 digits', async () => {
    const full = await queryRankedParticipantSearch(prisma, {
      rawQuery: '+91 98765 43210',
      requireConfirmedPaid: true,
      competitionId: comp.id,
      limit: 20,
    });
    assert.deepEqual(full.ids, [ids.aarav]);

    const last4 = await queryRankedParticipantSearch(prisma, {
      rawQuery: '2233',
      requireConfirmedPaid: true,
      competitionId: comp.id,
      limit: 20,
    });
    assert.deepEqual(last4.ids, [ids.karan]);
  });

  it('matches partial registration code and never matches single digit', async () => {
    const code = await queryRankedParticipantSearch(prisma, {
      rawQuery: 'srch-003',
      requireConfirmedPaid: true,
      competitionId: comp.id,
      limit: 20,
    });
    assert.deepEqual(code.ids, [ids.rohanJoshi]);

    const partial = await queryRankedParticipantSearch(prisma, {
      rawQuery: '999',
      requireConfirmedPaid: true,
      competitionId: comp.id,
      limit: 20,
    });
    assert.ok(partial.ids.includes(ids.kale));

    const single = await queryRankedParticipantSearch(prisma, {
      rawQuery: '9',
      requireConfirmedPaid: true,
      competitionId: comp.id,
      limit: 20,
    });
    assert.equal(single.total, 0);
  });

  it('matches "ya" inside a name (finds Aditya) and never triggers fuzzy on 2 chars', async () => {
    const res = await queryRankedParticipantSearch(prisma, {
      rawQuery: 'ya',
      requireConfirmedPaid: true,
      competitionId: comp.id,
      limit: 20,
    });
    assert.ok(res.ids.includes(ids.aditya));
    assert.equal(res.metaById.get(ids.aditya)?.matchType, 'CONTAINS');
    assert.equal(res.fuzzyOnly, false);
  });

  it('matches "it" inside Aditya ranked below Itesh starting with "it"', async () => {
    const res = await queryRankedParticipantSearch(prisma, {
      rawQuery: 'it',
      requireConfirmedPaid: true,
      competitionId: comp.id,
      limit: 20,
    });
    assert.ok(res.ids.includes(ids.itesh));
    assert.ok(res.ids.includes(ids.aditya));
    assert.ok(
      res.ids.indexOf(ids.itesh) < res.ids.indexOf(ids.aditya),
      'name starting with "it" must rank above name containing "it"'
    );
    assert.equal(res.metaById.get(ids.itesh)?.matchType, 'FIRST_WORD_PREFIX');
    assert.equal(res.metaById.get(ids.aditya)?.matchType, 'CONTAINS');
  });

  it('returns 0 results for random text', async () => {
    const res = await queryRankedParticipantSearch(prisma, {
      rawQuery: 'zzzqqqxxx',
      requireConfirmedPaid: true,
      competitionId: comp.id,
      limit: 20,
    });
    assert.equal(res.total, 0);
    assert.equal(res.fuzzyOnly, false);
  });
});
