import { getPrismaClient } from '../config/prisma.js';

const DAY_MS = 24 * 60 * 60 * 1000;

function daysFromNow(days, hour = 10) {
  const value = new Date(Date.now() + days * DAY_MS);
  value.setHours(hour, 0, 0, 0);
  return value;
}

function registrationData({
  code,
  competitionId,
  categoryId,
  group = null,
  name,
  email,
  mobile,
  gender = 'MALE',
  age = 27,
  heightCm = 174,
  weightKg = 72,
  district = 'Pune',
  gymName = 'Iron House Gym',
  status = 'CONFIRMED',
  paymentStatus = 'PAID',
  trunkNumber = null,
  isManual = false,
  createdDaysAgo = 5,
}) {
  const paid = paymentStatus === 'PAID';
  const createdAt = daysFromNow(-createdDaysAgo, 9);

  return {
    registrationCode: code,
    competitionId,
    categoryId,
    groupId: group?.id || null,
    groupName: group?.name || null,
    participantName: name,
    email,
    mobileNumber: mobile,
    gender,
    age,
    heightCm,
    weightKg,
    district,
    representingType: gymName ? 'GYM' : 'INDIVIDUAL',
    gymName: gymName || 'Individual',
    registrationStatus: status,
    paymentStatus,
    trunkNumber,
    isManual,
    paymentMethod: isManual ? 'CASH' : 'ONLINE',
    acknowledgementEmailSentAt: createdAt,
    confirmationEmailSentAt: paid ? createdAt : null,
    createdAt,
    payment: {
      create: {
        cashfreeOrderId: `TEST-ORDER-${code}`,
        cashfreePaymentId: paid ? `TEST-PAY-${code}` : null,
        amount: 750,
        currency: 'INR',
        status: paymentStatus,
        paidAt: paid ? createdAt : null,
        verifiedAt: paid ? createdAt : null,
        verificationSource: paid ? 'DUMMY_SEED' : null,
        createdAt,
      },
    },
  };
}

/**
 * Replaces all competition-related records with a representative development
 * dataset. Admin profiles and sessions are deliberately preserved.
 */
export async function replaceWithDummyData(prismaClient) {
  const prisma = prismaClient || getPrismaClient();

  return prisma.$transaction(async (tx) => {
    await tx.judgeCategorySubmission.deleteMany();
    await tx.judgeRanking.deleteMany();
    await tx.judgeSemifinalistSelection.deleteMany();
    await tx.judgingSession.deleteMany();
    await tx.competitionJudge.deleteMany();
    await tx.refund.deleteMany();
    await tx.payment.deleteMany();
    await tx.registration.deleteMany();
    await tx.categoryGroup.deleteMany();
    await tx.competitionCategory.deleteMany();
    await tx.competitionPhoto.deleteMany();
    await tx.competition.deleteMany();
    await tx.judge.deleteMany();

    const upcoming = await tx.competition.create({
      data: {
        slug: 'gold-body-zone-winter-classic',
        name: 'Gold Body Zone Winter Classic',
        competitionType: 'Bodybuilding',
        description: 'Dummy open event for testing registration, payment, and trunk-number workflows.',
        posterUrl: '/images/dewali-shree-2026-poster.webp',
        eventDate: daysFromNow(30),
        registrationDeadline: daysFromNow(20, 23),
        venue: 'Balewadi Sports Complex, Pune',
        registrationFee: 750,
        maxParticipants: 120,
        genderEligibility: 'MALE_ONLY',
        isPublished: true,
        publishedAt: daysFromNow(-14),
        categories: {
          create: [
            { categoryType: 'WEIGHT', gender: 'MALE', name: '55–65 kg', sortOrder: 1 },
            { categoryType: 'WEIGHT', gender: 'MALE', name: '65–75 kg', sortOrder: 2 },
            { categoryType: 'WEIGHT', gender: 'MALE', name: '75–85 kg', sortOrder: 3 },
            { categoryType: 'WEIGHT', gender: 'MALE', name: '85–100 kg', sortOrder: 4 },
          ],
        },
      },
      include: { categories: { orderBy: { sortOrder: 'asc' } } },
    });

    const draft = await tx.competition.create({
      data: {
        slug: 'pune-mens-physique-preview',
        name: "Pune Men's Physique Preview",
        competitionType: "Men's Physique",
        description: 'Dummy draft event for testing unpublished competition editing.',
        eventDate: daysFromNow(75),
        registrationDeadline: daysFromNow(60, 23),
        venue: 'Shiv Chhatrapati Hall, Pune',
        registrationFee: 900,
        maxParticipants: 80,
        genderEligibility: 'MALE_ONLY',
        isPublished: false,
        categories: {
          create: [
            { categoryType: 'HEIGHT', gender: 'MALE', name: 'Under 175 cm', sortOrder: 1 },
            { categoryType: 'HEIGHT', gender: 'MALE', name: 'Above 175 cm', sortOrder: 2 },
          ],
        },
      },
    });

    const closed = await tx.competition.create({
      data: {
        slug: 'maharashtra-masters-cup',
        name: 'Maharashtra Masters Cup',
        competitionType: 'Masters',
        description: 'Dummy published event with registrations manually closed.',
        eventDate: daysFromNow(7),
        registrationDeadline: daysFromNow(-2, 23),
        venue: 'Yashwantrao Chavan Auditorium, Nashik',
        registrationFee: 650,
        maxParticipants: 50,
        genderEligibility: 'MALE_ONLY',
        ageEligibility: 'Above 40 years of age',
        isPublished: true,
        publishedAt: daysFromNow(-40),
        isRegistrationClosed: true,
        registrationClosedAt: daysFromNow(-2),
        trunkNumbersAssignedAt: daysFromNow(-1),
        categories: {
          create: [{
            categoryType: 'OPEN',
            gender: 'MALE',
            name: 'Masters Open',
            ruleNote: 'Strictly above 40 years of age',
            sortOrder: 1,
          }],
        },
      },
      include: { categories: true },
    });

    const completed = await tx.competition.create({
      data: {
        slug: 'diwali-shree-demo',
        name: 'Diwali Shree Demo Championship',
        competitionType: "Women's Competition",
        description: 'Dummy completed event with judge submissions and final rankings.',
        posterUrl: '/images/dewali-shree-2026-poster.webp',
        eventDate: daysFromNow(-45),
        registrationDeadline: daysFromNow(-55, 23),
        venue: 'Ganesh Kala Krida Manch, Pune',
        registrationFee: 750,
        maxParticipants: 60,
        genderEligibility: 'FEMALE_ONLY',
        isPublished: false,
        publishedAt: daysFromNow(-80),
        isCompleted: true,
        completedAt: daysFromNow(-44),
        isRegistrationClosed: true,
        registrationClosedAt: daysFromNow(-55),
        trunkNumbersAssignedAt: daysFromNow(-50),
        categories: {
          create: [{
            categoryType: 'OPEN',
            gender: 'FEMALE',
            name: 'Women Open',
            ruleNote: 'Open category for all female participants.',
            sortOrder: 1,
            groups: {
              create: [
                { name: 'Group A', sortOrder: 1 },
                { name: 'Group B', sortOrder: 2 },
              ],
            },
          }],
        },
      },
      include: { categories: { include: { groups: { orderBy: { sortOrder: 'asc' } } } } },
    });

    const [lightweight, middleweight, heavyweight] = upcoming.categories;
    const upcomingRegistrations = [
      registrationData({ code: 'GBZ-DEMO-001', competitionId: upcoming.id, categoryId: lightweight.id, name: 'Aarav Patil', email: 'aarav.patil@example.test', mobile: '9000000001', age: 24, heightCm: 168, weightKg: 62, district: 'Pune', trunkNumber: 101, createdDaysAgo: 12 }),
      registrationData({ code: 'GBZ-DEMO-002', competitionId: upcoming.id, categoryId: middleweight.id, name: 'Rohan Jadhav', email: 'rohan.jadhav@example.test', mobile: '9000000002', age: 29, heightCm: 174, weightKg: 71, district: 'Satara', trunkNumber: 102, createdDaysAgo: 10 }),
      registrationData({ code: 'GBZ-DEMO-003', competitionId: upcoming.id, categoryId: middleweight.id, name: 'Kabir More', email: 'kabir.more@example.test', mobile: '9000000003', age: 26, heightCm: 176, weightKg: 73, district: 'Kolhapur', status: 'PENDING', paymentStatus: 'PENDING', createdDaysAgo: 6 }),
      registrationData({ code: 'GBZ-DEMO-004', competitionId: upcoming.id, categoryId: heavyweight.id, name: 'Aditya Shinde', email: 'aditya.shinde@example.test', mobile: '9000000004', age: 31, heightCm: 181, weightKg: 82, district: 'Nashik', status: 'PENDING', paymentStatus: 'FAILED', createdDaysAgo: 4 }),
      registrationData({ code: 'GBZ-DEMO-005', competitionId: upcoming.id, categoryId: lightweight.id, name: 'Vikram Pawar', email: 'vikram.pawar@example.test', mobile: '9000000005', age: 34, heightCm: 169, weightKg: 64, district: 'Mumbai', trunkNumber: 105, isManual: true, createdDaysAgo: 2 }),
    ];

    for (const registration of upcomingRegistrations) {
      await tx.registration.create({ data: registration });
    }

    const mastersCategory = closed.categories[0];
    const mastersRegistrations = [
      registrationData({ code: 'GBZ-DEMO-101', competitionId: closed.id, categoryId: mastersCategory.id, name: 'Mahesh Kulkarni', email: 'mahesh.kulkarni@example.test', mobile: '9000000101', age: 44, heightCm: 173, weightKg: 76, district: 'Nashik', trunkNumber: 201, createdDaysAgo: 25 }),
      registrationData({ code: 'GBZ-DEMO-102', competitionId: closed.id, categoryId: mastersCategory.id, name: 'Sanjay Deshmukh', email: 'sanjay.deshmukh@example.test', mobile: '9000000102', age: 49, heightCm: 177, weightKg: 81, district: 'Aurangabad', trunkNumber: 202, createdDaysAgo: 20 }),
      registrationData({ code: 'GBZ-DEMO-103', competitionId: closed.id, categoryId: mastersCategory.id, name: 'Prakash Mane', email: 'prakash.mane@example.test', mobile: '9000000103', age: 53, heightCm: 171, weightKg: 74, district: 'Sangli', trunkNumber: 203, isManual: true, createdDaysAgo: 15 }),
    ];

    for (const registration of mastersRegistrations) {
      await tx.registration.create({ data: registration });
    }

    const womenCategory = completed.categories[0];
    const [groupA, groupB] = womenCategory.groups;
    const completedAthletes = [
      { code: 'GBZ-DEMO-201', name: 'Ananya Joshi', email: 'ananya.joshi@example.test', mobile: '9000000201', age: 25, heightCm: 163, weightKg: 55, district: 'Pune', group: groupA, trunkNumber: 301 },
      { code: 'GBZ-DEMO-202', name: 'Meera Kadam', email: 'meera.kadam@example.test', mobile: '9000000202', age: 28, heightCm: 166, weightKg: 58, district: 'Mumbai', group: groupA, trunkNumber: 302 },
      { code: 'GBZ-DEMO-203', name: 'Isha Patil', email: 'isha.patil@example.test', mobile: '9000000203', age: 30, heightCm: 160, weightKg: 54, district: 'Kolhapur', group: groupA, trunkNumber: 303 },
      { code: 'GBZ-DEMO-204', name: 'Neha Shinde', email: 'neha.shinde@example.test', mobile: '9000000204', age: 27, heightCm: 168, weightKg: 61, district: 'Nashik', group: groupB, trunkNumber: 304 },
      { code: 'GBZ-DEMO-205', name: 'Riya More', email: 'riya.more@example.test', mobile: '9000000205', age: 23, heightCm: 164, weightKg: 57, district: 'Satara', group: groupB, trunkNumber: 305 },
      { code: 'GBZ-DEMO-206', name: 'Pooja Jagtap', email: 'pooja.jagtap@example.test', mobile: '9000000206', age: 32, heightCm: 167, weightKg: 60, district: 'Solapur', group: groupB, trunkNumber: 306 },
    ];
    const completedRegistrationRecords = [];

    for (const athlete of completedAthletes) {
      const record = await tx.registration.create({
        data: registrationData({
          ...athlete,
          competitionId: completed.id,
          categoryId: womenCategory.id,
          gender: 'FEMALE',
          gymName: 'Shakti Fitness Studio',
          createdDaysAgo: 65,
        }),
      });
      completedRegistrationRecords.push(record);
    }

    const judges = await Promise.all([
      tx.judge.create({ data: { name: 'Rajesh Bhosale', email: 'judge.rajesh@example.test', phone: '9000000901', city: 'Pune', designation: 'Head Judge' } }),
      tx.judge.create({ data: { name: 'Sneha Kulkarni', email: 'judge.sneha@example.test', phone: '9000000902', city: 'Mumbai', designation: 'Judge' } }),
      tx.judge.create({ data: { name: 'Amit Desai', email: 'judge.amit@example.test', phone: '9000000903', city: 'Nashik', designation: 'Judge', isActive: false } }),
    ]);

    await tx.competitionJudge.createMany({
      data: [
        { competitionId: upcoming.id, judgeId: judges[0].id },
        { competitionId: upcoming.id, judgeId: judges[1].id },
        { competitionId: completed.id, judgeId: judges[0].id },
        { competitionId: completed.id, judgeId: judges[1].id },
      ],
    });

    await tx.judgingSession.create({
      data: {
        competitionId: upcoming.id,
        token: 'dummy-upcoming-judging-session',
        status: 'ACTIVE',
        expiresAt: daysFromNow(31),
      },
    });

    const completedSession = await tx.judgingSession.create({
      data: {
        competitionId: completed.id,
        token: 'dummy-completed-judging-session',
        status: 'REVOKED',
        expiresAt: daysFromNow(-44),
        revokedAt: daysFromNow(-44),
      },
    });

    for (const judge of judges.slice(0, 2)) {
      const rankings = judge.id === judges[0].id
        ? [completedRegistrationRecords[0], completedRegistrationRecords[1], completedRegistrationRecords[3]]
        : [completedRegistrationRecords[1], completedRegistrationRecords[0], completedRegistrationRecords[4]];

      await tx.judgeSemifinalistSelection.createMany({
        data: completedRegistrationRecords.map((registration) => ({
          sessionId: completedSession.id,
          judgeId: judge.id,
          registrationId: registration.id,
          categoryId: womenCategory.id,
          groupId: registration.groupId,
          groupKey: registration.groupId || 'DEFAULT',
        })),
      });

      await tx.judgeRanking.createMany({
        data: rankings.map((registration, index) => ({
          sessionId: completedSession.id,
          judgeId: judge.id,
          registrationId: registration.id,
          categoryId: womenCategory.id,
          groupId: registration.groupId,
          groupKey: 'FINAL',
          rank: index + 1,
          title: index === 0 ? 'Champion' : index === 1 ? 'Runner-up' : 'Second Runner-up',
        })),
      });

      await tx.judgeCategorySubmission.create({
        data: {
          sessionId: completedSession.id,
          judgeId: judge.id,
          categoryId: womenCategory.id,
          groupKey: 'FINAL',
          submittedAt: daysFromNow(-45, 17),
        },
      });
    }

    return {
      competitions: 4,
      registrations: upcomingRegistrations.length + mastersRegistrations.length + completedAthletes.length,
      judges: judges.length,
      draftCompetitionId: draft.id,
    };
  }, { timeout: 30_000 });
}
