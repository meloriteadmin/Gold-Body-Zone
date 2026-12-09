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
  const old = await tx.competition.findMany({
    where: {
      OR: [
        { slug: { startsWith: 'demo-' } },
        { slug: { startsWith: 'test-' } },
      ],
    },
    select: { id: true },
  });
  const ids = old.map((competition) => competition.id);

  // Clean up test/demo registrations, judges, and stale judging state across ALL competitions
  const testRegWhere = {
    OR: [
      { registrationCode: { startsWith: 'TEST' } },
      { registrationCode: { startsWith: 'DEMO' } },
      { email: { endsWith: '@example.test' } },
    ],
  };
  await tx.refund.deleteMany({ where: { payment: { registration: testRegWhere } } });
  await tx.payment.deleteMany({ where: { registration: testRegWhere } });
  await tx.registration.deleteMany({ where: testRegWhere });

  // Clean up test judges & live scoring heats created during prior testing
  await tx.liveHeatSubmission.deleteMany({});
  await tx.liveHeat.deleteMany({});
  await tx.liveCompetitionState.deleteMany({});
  await tx.judgingSession.deleteMany({});
  await tx.competitionJudge.deleteMany({});
  await tx.judge.deleteMany({});

  // Reset trunk ranges/assignment flags on remaining default competitions so they start clean
  await tx.competitionCategory.updateMany({
    where: { competitionId: { notIn: ids } },
    data: { trunkStart: null, trunkEnd: null },
  });
  await tx.competition.updateMany({
    where: { id: { notIn: ids } },
    data: { trunkNumbersAssignedAt: null },
  });

  if (!ids.length) return 0;
  const where = { competitionId: { in: ids } };
  await tx.refund.deleteMany({ where: { payment: { registration: where } } });
  await tx.payment.deleteMany({ where: { registration: where } });
  await tx.registration.deleteMany({ where });
  await tx.competitionCategory.deleteMany({ where });
  await tx.competition.deleteMany({ where: { id: { in: ids } } });
  return ids.length;
}

const NAMES_MALE = [
  'Aarav Kulkarni', 'Vivaan Deshmukh', 'Aditya Joshi', 'Rohan Patil', 'Karan Shinde',
  'Siddharth Jadhav', 'Omkar Pawar', 'Pranav Sawant', 'Nikhil Chavan', 'Saurabh More',
  'Tejas Bhosale', 'Harshad Kale', 'Akash Gaikwad', 'Yashwant Mane', 'Vikramaditya Rane',
  'Mayur Salunkhe', 'Swapnil Jagtap', 'Ruturaj Thorat', 'Gaurav Nikam', 'Shubham Gokhale',
  'Tanmay Phadke', 'Chetan Waghmare', 'Abhishek Deshpande', 'Mandar Oak', 'Kunal Bhave',
  'Dinesh Shelke', 'Ritesh Mali', 'Ajinkya Kadam', 'Sagar Borse', 'Nilesh Sonawane',
  'Varun Tambe', 'Pankaj Lokhande', 'Sanket Zende', 'Amey Chitale', 'Prashant Mahajan',
  'Vinayak Patwardhan', 'Kshitij Nene', 'Rohan Gokhale', 'Sameer Kamble', 'Parag Kshirsagar',
  'Om Sathe', 'Chinmay Deo', 'Darshan Barve', 'Hrishikesh Gadgil', 'Aniket Shirke',
  'Tushar Dighe', 'Mangesh Naik', 'Rahul Ingale', 'Pratik Kulkarni', 'Atharva Bendre',
];

const NAMES_FEMALE = [
  'Ananya Deshmukh', 'Priya Kulkarni', 'Sneha Patil', 'Diya Jadhav', 'Pooja Shinde',
  'Rutuja Pawar', 'Kavya Sawant', 'Neha Chavan', 'Meera More', 'Tanvi Bhosale',
  'Aishwarya Kale', 'Shraddha Gaikwad',
];

const DISTRICTS = ['Pune', 'Mumbai City', 'Nashik', 'Nagpur', 'Kolhapur', 'Thane', 'Satara', 'Aurangabad'];

async function seedRehearsal(tx) {
  const competition = await tx.competition.create({
    data: {
      slug: 'demo-classic-2026',
      name: 'DEMO · Gold Body Zone Classic 2026',
      competitionType: 'Mixed Categories',
      description: 'Full rehearsal event with Weight, Height, and Open categories: test trunk ranges, pending/failed payment verification, auto category move, absent removal, and all 3 judging rounds.',
      eventDate: eventDate(10),
      registrationDeadline: eventDate(9),
      venue: 'Shivaji Stadium, Pune',
      registrationFee: 750,
      isPublished: true,
      isRegistrationClosed: true,
      categories: {
        create: [
          { name: '0–55 kg', categoryType: 'WEIGHT', gender: 'MALE', sortOrder: 1, trunkStart: 1, trunkEnd: 30 },
          { name: '56–75 kg', categoryType: 'WEIGHT', gender: 'MALE', sortOrder: 2, trunkStart: 31, trunkEnd: 60 },
          { name: 'Under 175 cm', categoryType: 'HEIGHT', gender: 'MALE', sortOrder: 3, trunkStart: 61, trunkEnd: 90 },
          { name: 'Open Showcase', categoryType: 'OPEN', gender: 'OPEN', sortOrder: 4 },
        ],
      },
    },
    include: { categories: { orderBy: { sortOrder: 'asc' } } },
  });
  const [light, middle, height, open] = competition.categories;
  const entries = [];
  let seq = 1;

  // 0-55 kg: 10 PAID with trunks 1..10, 1 PAID without trunk (absent), 1 PENDING payment
  entries.push([light, seq, 'Aarav Move-Test (53 kg → edit to 63 kg)', { weightKg: 53, heightCm: 166, trunkNumber: 1, district: 'Pune' }]);
  seq++;
  for (let i = 2; i <= 10; i++) {
    entries.push([light, seq, NAMES_MALE[(seq - 1) % NAMES_MALE.length], { weightKg: 48 + (i % 7), heightCm: 162 + (i % 8), trunkNumber: i, district: DISTRICTS[i % DISTRICTS.length], isManual: i % 4 === 0 }]);
    seq++;
  }
  entries.push([light, seq++, 'Rohan Absent (No Trunk No.)', { weightKg: 52, heightCm: 165, district: 'Nashik' }]);
  entries.push([light, seq++, 'Karan Pending-Payment', { weightKg: 51, heightCm: 164, paymentStatus: 'PENDING', district: 'Pune' }]);

  // 56-75 kg: 10 PAID with trunks 31..40, 1 FAILED payment, 1 PAID without trunk (absent)
  for (let i = 1; i <= 10; i++) {
    entries.push([middle, seq, NAMES_MALE[(seq - 1) % NAMES_MALE.length], { weightKg: 58 + (i % 15), heightCm: 170 + (i % 10), trunkNumber: 30 + i, district: DISTRICTS[i % DISTRICTS.length], isManual: i % 3 === 0 }]);
    seq++;
  }
  entries.push([middle, seq++, 'Harshad Failed-Payment (Verify On-Site)', { weightKg: 66, heightCm: 173, paymentStatus: 'FAILED', district: 'Thane' }]);
  entries.push([middle, seq++, 'Tejas Absent (No Trunk No.)', { weightKg: 64, heightCm: 171, district: 'Kolhapur' }]);

  // Under 175 cm: 9 PAID with trunks 61..69, 1 PENDING payment
  for (let i = 1; i <= 9; i++) {
    entries.push([height, seq, NAMES_MALE[(seq - 1) % NAMES_MALE.length], { weightKg: 65 + (i % 12), heightCm: 164 + i, trunkNumber: 60 + i, district: DISTRICTS[i % DISTRICTS.length] }]);
    seq++;
  }
  entries.push([height, seq++, 'Swapnil Pending-Payment', { weightKg: 70, heightCm: 171, paymentStatus: 'PENDING', district: 'Satara' }]);

  // Open Showcase (no trunk range set initially): 8 PAID without trunks yet + 1 FAILED payment
  for (let i = 1; i <= 8; i++) {
    const isFemale = i % 2 === 0;
    entries.push([open, seq, isFemale ? NAMES_FEMALE[i % NAMES_FEMALE.length] : NAMES_MALE[(seq - 1) % NAMES_MALE.length], { gender: isFemale ? 'FEMALE' : 'MALE', weightKg: isFemale ? 56 : 78, heightCm: isFemale ? 162 : 178, district: DISTRICTS[i % DISTRICTS.length] }]);
    seq++;
  }
  entries.push([open, seq++, 'Pooja Failed-Payment (Open)', { gender: 'FEMALE', weightKg: 58, heightCm: 163, paymentStatus: 'FAILED', district: 'Nagpur' }]);

  for (const [category, number, name, options] of entries) {
    await tx.registration.create({ data: athlete(competition, category, number, name, options) });
  }
  return { competition, count: entries.length };
}

async function seedFullJudgingRun(tx) {
  const competition = await tx.competition.create({
    data: {
      slug: 'demo-pro-championship',
      name: 'DEMO · Pro Championship (Ready to Judge)',
      competitionType: 'Bodybuilding',
      description: '36 paid & trunk-numbered athletes across 3 categories. Create judges, share links, and run Round 1 (Stages 1-3 + prizes), Round 2 ranking, and Round 3 titles immediately.',
      eventDate: eventDate(2),
      venue: 'Balewadi Sports Complex, Pune',
      registrationFee: 1000,
      isPublished: true,
      isRegistrationClosed: true,
      trunkNumbersAssignedAt: new Date(),
      categories: {
        create: [
          { name: '0–65 kg', categoryType: 'WEIGHT', gender: 'MALE', sortOrder: 1, trunkStart: 101, trunkEnd: 130 },
          { name: '66–85 kg', categoryType: 'WEIGHT', gender: 'MALE', sortOrder: 2, trunkStart: 131, trunkEnd: 160 },
          { name: "Women's Physique Open", categoryType: 'OPEN', gender: 'FEMALE', sortOrder: 3, trunkStart: 161, trunkEnd: 190 },
        ],
      },
    },
    include: { categories: { orderBy: { sortOrder: 'asc' } } },
  });
  const [cat1, cat2, cat3] = competition.categories;
  let count = 0;
  let num = 200;

  for (let i = 1; i <= 12; i++) {
    await tx.registration.create({
      data: athlete(competition, cat1, num++, NAMES_MALE[i % NAMES_MALE.length], {
        weightKg: 54 + (i % 11),
        heightCm: 165 + (i % 10),
        trunkNumber: 100 + i,
        district: DISTRICTS[i % DISTRICTS.length],
      }),
    });
    count++;
  }
  for (let i = 1; i <= 12; i++) {
    await tx.registration.create({
      data: athlete(competition, cat2, num++, NAMES_MALE[(12 + i) % NAMES_MALE.length], {
        weightKg: 67 + (i % 16),
        heightCm: 170 + (i % 12),
        trunkNumber: 130 + i,
        district: DISTRICTS[(i + 2) % DISTRICTS.length],
      }),
    });
    count++;
  }
  for (let i = 1; i <= 12; i++) {
    await tx.registration.create({
      data: athlete(competition, cat3, num++, NAMES_FEMALE[(i - 1) % NAMES_FEMALE.length], {
        gender: 'FEMALE',
        weightKg: 52 + (i % 10),
        heightCm: 158 + (i % 10),
        trunkNumber: 160 + i,
        district: DISTRICTS[(i + 4) % DISTRICTS.length],
      }),
    });
    count++;
  }
  return { competition, count };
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
