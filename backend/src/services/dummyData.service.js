import { getPrismaClient } from '../config/prisma.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const eventDate = (days) => new Date(Date.now() + days * DAY_MS);

function athlete(competition, category, number, name, { weightKg = 60, heightCm = 170, gender = 'MALE', trunkNumber = null, paymentStatus = 'PAID', registrationStatus = paymentStatus === 'PAID' ? 'CONFIRMED' : 'PENDING', district = 'Pune', isManual = false } = {}) {
  const paid = paymentStatus === 'PAID';
  const code = `DEMO-2026-${number}`;
  return {
    registrationCode: code,
    competitionId: competition.id,
    categoryId: category.id,
    participantName: name,
    email: `athlete-${number}@example.test`,
    mobileNumber: `90000${String(number).padStart(5, '0')}`,
    gender,
    age: gender === 'FEMALE' ? 26 : 28,
    heightCm,
    weightKg,
    district,
    gymName: isManual ? 'On-site Gym' : 'Demo Fitness Club',
    registrationStatus,
    paymentStatus,
    trunkNumber,
    isManual,
    paymentMethod: isManual ? 'CASH' : 'ONLINE',
    payment: {
      create: {
        cashfreeOrderId: isManual ? null : `DEMO-ORDER-${number}`,
        amount: 750,
        currency: 'INR',
        status: paymentStatus,
        paidAt: paid ? new Date() : null,
        verifiedAt: paid ? new Date() : null,
        verificationSource: paid ? 'DUMMY_SEED' : 'DUMMY_UNVERIFIED',
      },
    },
  };
}

async function removeOldDemoData(tx) {
  const old = await tx.competition.findMany({ where: { slug: { startsWith: 'demo-' } }, select: { id: true } });
  const ids = old.map((competition) => competition.id);
  if (!ids.length) return 0;
  const where = { competitionId: { in: ids } };
  await tx.judge.updateMany({
    where: { competitionId: { in: ids }, assignments: { some: { competitionId: { notIn: ids } } } },
    data: { competitionId: null },
  });
  await tx.liveHeat.deleteMany({ where });
  await tx.liveCompetitionState.deleteMany({ where });
  await tx.judgingSession.deleteMany({ where });
  await tx.competitionJudge.deleteMany({ where });
  await tx.refund.deleteMany({ where: { payment: { registration: where } } });
  await tx.payment.deleteMany({ where: { registration: where } });
  await tx.registration.deleteMany({ where });
  await tx.judge.deleteMany({ where: { competitionId: { in: ids }, assignments: { none: { competitionId: { notIn: ids } } } } });
  await tx.competitionCategory.deleteMany({ where });
  await tx.competition.deleteMany({ where: { id: { in: ids } } });
  return ids.length;
}

async function seedRehearsal(tx) {
  const competition = await tx.competition.create({
    data: {
      slug: 'demo-judging-rehearsal',
      name: 'DEMO · Event Day Rehearsal',
      competitionType: 'Mixed Categories',
      description: 'Practice check-in, payment confirmation, category moves, trunk ranges, absent warning, judge creation and all three rounds. All people and payments are fictional.',
      eventDate: eventDate(10),
      registrationDeadline: eventDate(9),
      venue: 'Demo Arena, Pune',
      registrationFee: 750,
      isPublished: false,
      isRegistrationClosed: true,
      categories: {
        create: [
          { name: '0–55 kg', categoryType: 'WEIGHT', gender: 'MALE', sortOrder: 1, trunkStart: 1, trunkEnd: 30 },
          { name: '56–75 kg', categoryType: 'WEIGHT', gender: 'MALE', sortOrder: 2, trunkStart: 31, trunkEnd: 60 },
          { name: 'Under 175 cm', categoryType: 'HEIGHT', gender: 'MALE', sortOrder: 3, trunkStart: 61, trunkEnd: 90 },
          { name: 'Open showcase', categoryType: 'OPEN', gender: 'OPEN', sortOrder: 4 },
        ],
      },
    },
    include: { categories: { orderBy: { sortOrder: 'asc' } } },
  });
  const [light, middle, height, open] = competition.categories;
  const entries = [
    [light, 1, 'Demo Move Me (change 53 kg to 62 kg)', { weightKg: 53, trunkNumber: 1 }],
    [light, 2, 'Demo Light Athlete A', { weightKg: 50, trunkNumber: 2 }],
    [light, 3, 'Demo Light Athlete B', { weightKg: 54, trunkNumber: 3 }],
    [middle, 4, 'Demo Middle Athlete A', { weightKg: 62, trunkNumber: 31 }],
    [middle, 5, 'Demo Middle Athlete B', { weightKg: 68, trunkNumber: 32 }],
    [middle, 6, 'Demo Middle Athlete C', { weightKg: 73, trunkNumber: 33, isManual: true }],
    [middle, 7, 'Demo Absent — no trunk number', { weightKg: 64 }],
    [height, 8, 'Demo Height Athlete A', { weightKg: 78, heightCm: 170, trunkNumber: 61 }],
    [height, 9, 'Demo Height Athlete B', { weightKg: 80, heightCm: 172, trunkNumber: 62 }],
    [height, 10, 'Demo Height Athlete C', { weightKg: 76, heightCm: 174, trunkNumber: 63 }],
    [light, 11, 'Demo Payment Pending', { weightKg: 52, paymentStatus: 'PENDING' }],
    [middle, 12, 'Demo Payment Failed — verify on site', { weightKg: 66, paymentStatus: 'FAILED' }],
    [open, 13, 'Demo Open Payment Pending', { gender: 'FEMALE', weightKg: 59, paymentStatus: 'PENDING' }],
  ];
  for (const [category, number, name, options] of entries) {
    await tx.registration.create({ data: athlete(competition, category, number, name, options) });
  }
  return { competition, count: entries.length };
}

async function seedFullJudgingRun(tx) {
  const competition = await tx.competition.create({
    data: {
      slug: 'demo-full-judging-run',
      name: 'DEMO · Full Judging Run',
      competitionType: 'Bodybuilding',
      description: 'Start with paid participants and ready trunk ranges. Create judges, run every form, choose category places, rank finalists, and award titles yourself. All people are fictional.',
      eventDate: eventDate(2),
      venue: 'Demo Results Hall, Nashik',
      registrationFee: 750,
      isPublished: false,
      isRegistrationClosed: true,
      trunkNumbersAssignedAt: new Date(),
      categories: {
        create: [
          { name: '0–55 kg', categoryType: 'WEIGHT', gender: 'MALE', sortOrder: 1, trunkStart: 101, trunkEnd: 120 },
          { name: '56–75 kg', categoryType: 'WEIGHT', gender: 'MALE', sortOrder: 2, trunkStart: 121, trunkEnd: 140 },
        ],
      },
    },
    include: { categories: { orderBy: { sortOrder: 'asc' } } },
  });
  const [light, middle] = competition.categories;
  const specs = [
    [light, 101, 'Demo Athlete A', 51], [light, 102, 'Demo Athlete B', 53], [light, 103, 'Demo Athlete C', 54],
    [middle, 121, 'Demo Athlete D', 61], [middle, 122, 'Demo Athlete E', 66], [middle, 123, 'Demo Athlete F', 72],
  ];
  const regs = [];
  for (const [category, number, name, weightKg] of specs) {
    regs.push(await tx.registration.create({ data: athlete(competition, category, number, name, { weightKg, trunkNumber: number }) }));
  }
  return { competition, count: regs.length };
}

/** Replace only demo competitions. Non-demo competitions, admin accounts and sessions remain intact. */
export async function replaceWithDummyData(prismaClient) {
  const prisma = prismaClient || getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const removed = await removeOldDemoData(tx);
    const rehearsal = await seedRehearsal(tx);
    const fullRun = await seedFullJudgingRun(tx);
    return { removed, competitions: 2, registrations: rehearsal.count + fullRun.count, judges: 0, rehearsalId: rehearsal.competition.id, fullRunId: fullRun.competition.id };
  }, { timeout: 120_000 });
}
