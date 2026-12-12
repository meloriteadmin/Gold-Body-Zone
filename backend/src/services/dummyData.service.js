import { getPrismaClient } from '../config/prisma.js';

function athlete(competition, category, number, name, {
  weightKg = 60,
  heightCm = 170,
  gender = 'MALE',
  age = 26,
  trunkNumber = null,
  district = 'Pune',
  representingType = 'GYM',
  gymName = 'Iron Core Fitness',
} = {}) {
  const code = `GBZ-2026-${String(number).padStart(3, '0')}`;
  return {
    registrationCode: code,
    competitionId: competition.id,
    categoryId: category.id,
    participantName: name,
    email: `athlete.${number}@example.test`,
    mobileNumber: `98${String(10000000 + number * 7919).slice(0, 8)}`,
    gender,
    age,
    heightCm,
    weightKg,
    district,
    representingType,
    gymName: representingType === 'INDIVIDUAL' ? 'Other / Individual' : gymName,
    registrationStatus: 'CONFIRMED',
    paymentStatus: 'PAID',
    trunkNumber,
    isManual: true,
    paymentMethod: 'CASH',
    payment: {
      create: {
        amount: 0,
        currency: 'INR',
        status: 'PAID',
        paidAt: new Date(),
        verifiedAt: new Date(),
        verificationSource: 'SEED_VERIFIED',
      },
    },
  };
}

async function clearAllCompetitionData(tx) {
  const existingCount = await tx.competition.count();
  await tx.liveHeatSubmission.deleteMany({});
  await tx.liveHeat.deleteMany({});
  await tx.liveCompetitionState.deleteMany({});
  await tx.judgingSession.deleteMany({});
  await tx.competitionJudge.deleteMany({});
  await tx.judge.deleteMany({});
  await tx.refund.deleteMany({});
  await tx.payment.deleteMany({});
  await tx.registration.deleteMany({});
  await tx.competitionPhoto.deleteMany({});
  await tx.categoryGroup.deleteMany({});
  await tx.competitionCategory.deleteMany({});
  await tx.competition.deleteMany({});
  return existingCount;
}

const DISTRICTS = [
  'Pune', 'Mumbai City', 'Nashik', 'Thane', 'Kolhapur',
  'Nagpur', 'Satara', 'Aurangabad', 'Solapur', 'Sangli',
];

const GYMS = [
  'Gold Gym Pune', 'PowerHouse Gym', 'Iron Core Fitness', 'Shakti Fitness',
  'Titan Gym', 'Metro Muscle', 'Apex Barbell', 'Spartan Arena',
  'Royal Fitness', 'Pulse Club', 'Hulk House', 'Flex Point',
  'Marine Drive Gym', 'Deccan Iron', 'Balewadi Barbell', 'Peak Athletics',
  'Urban Lift', 'Elite Physique', 'Beast Mode Gym', 'Atlas Club', 'Nova Fitness',
];

const MALE_FIRST_NAMES = [
  'Aarav', 'Vivaan', 'Aditya', 'Rohan', 'Karan', 'Siddharth', 'Omkar', 'Pranav',
  'Nikhil', 'Saurabh', 'Tejas', 'Harshad', 'Akash', 'Yashwant', 'Vikram',
  'Mayur', 'Swapnil', 'Ruturaj', 'Gaurav', 'Shubham', 'Tanmay', 'Chetan',
  'Kunal', 'Sagar', 'Darshan', 'Tushar', 'Abhishek', 'Mandar', 'Rishabh', 'Pratik',
];

const FEMALE_FIRST_NAMES = [
  'Ananya', 'Priya', 'Pooja', 'Sneha', 'Kavya', 'Rutuja', 'Neha', 'Sakshi',
  'Divya', 'Meera', 'Aishwarya', 'Shruti', 'Manasi', 'Komal', 'Vaishnavi',
];

const LAST_NAMES = [
  'Kulkarni', 'Deshmukh', 'Joshi', 'Patil', 'Shinde', 'Jadhav', 'Pawar', 'Sawant',
  'Chavan', 'More', 'Bhosale', 'Kale', 'Gaikwad', 'Mane', 'Rane', 'Salunkhe',
  'Jagtap', 'Thorat', 'Nikam', 'Gokhale', 'Phadke', 'Waghmare', 'Kamble', 'Babar', 'Naik',
];

function buildStatusOptions(slotIndex, trunkBase) {
  return { trunkNumber: trunkBase + slotIndex };
}

function buildCategoryEntries(category, startNumber, { trunkBase, minWeight, maxWeight, minHeight, maxHeight }) {
  const rows = [];
  for (let i = 0; i < 25; i++) {
    const num = startNumber + i;
    const gender = 'MALE';
    const firstNames = MALE_FIRST_NAMES;
    const first = firstNames[(num * 3 + i) % firstNames.length];
    const last = LAST_NAMES[(num * 5 + i * 2) % LAST_NAMES.length];
    const name = `${first} ${last}`;

    const weightRatio = ((i * 7 + 3) % 25) / 24;
    const heightRatio = ((i * 11 + 5) % 25) / 24;
    const weightKg = Number((minWeight + weightRatio * (maxWeight - minWeight)).toFixed(1));
    const heightCm = Math.round(minHeight + heightRatio * (maxHeight - minHeight));
    const age = 19 + ((num + i * 2) % 18);
    const district = DISTRICTS[(num + i) % DISTRICTS.length];
    const representingType = i % 6 === 2 ? 'INDIVIDUAL' : 'GYM';
    const gymName = GYMS[(num * 2 + i) % GYMS.length];
    const statusOpts = buildStatusOptions(i, trunkBase);

    rows.push([
      category,
      num,
      name,
      {
        weightKg,
        heightCm,
        gender,
        age,
        district,
        representingType,
        gymName,
        ...statusOpts,
      },
    ]);
  }
  return rows;
}

async function seedSingleCompetition(tx) {
  const competition = await tx.competition.create({
    data: {
      slug: 'bodybuilding',
      name: 'Bodybuilding',
      competitionType: 'Bodybuilding',
      genderEligibility: 'MALE_ONLY',
      registrationFee: 0,
      isPublished: true,
      isRegistrationClosed: true,
      categories: {
        create: [
          { name: '55–65 kg', categoryType: 'WEIGHT', gender: 'MALE', sortOrder: 1, trunkStart: 1, trunkEnd: 25 },
          { name: '65–75 kg', categoryType: 'WEIGHT', gender: 'MALE', sortOrder: 2, trunkStart: 26, trunkEnd: 50 },
          { name: '75–85 kg', categoryType: 'WEIGHT', gender: 'MALE', sortOrder: 3, trunkStart: 51, trunkEnd: 75 },
          { name: '85–100 kg', categoryType: 'WEIGHT', gender: 'MALE', sortOrder: 4, trunkStart: 76, trunkEnd: 100 },
        ],
      },
    },
    include: { categories: { orderBy: { sortOrder: 'asc' } } },
  });

  const [catLight, catMiddle, catHeavy, catOpen] = competition.categories;

  // 25 confirmed participants per bodybuilding weight category (100 total).
  const entries = [
    ...buildCategoryEntries(catLight, 1, { trunkBase: 1, minWeight: 55.1, maxWeight: 64.9, minHeight: 158, maxHeight: 175 }),
    ...buildCategoryEntries(catMiddle, 26, { trunkBase: 26, minWeight: 65.1, maxWeight: 74.9, minHeight: 160, maxHeight: 180 }),
    ...buildCategoryEntries(catHeavy, 51, { trunkBase: 51, minWeight: 75.1, maxWeight: 84.9, minHeight: 165, maxHeight: 185 }),
    ...buildCategoryEntries(catOpen, 76, { trunkBase: 76, minWeight: 85.1, maxWeight: 99.9, minHeight: 168, maxHeight: 190 }),
  ];

  for (const [category, number, name, options] of entries) {
    await tx.registration.create({ data: athlete(competition, category, number, name, options) });
  }

  return { competition, count: entries.length };
}

/** Wipes competition data and seeds Bodybuilding with 25 registrations per category. Admin accounts remain intact. */
export async function replaceWithDummyData(prismaClient) {
  const prisma = prismaClient || getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const removed = await clearAllCompetitionData(tx);
    const seeded = await seedSingleCompetition(tx);
    return {
      removed,
      competitions: 1,
      registrations: seeded.count,
      judges: 0,
      competitionId: seeded.competition.id,
    };
  }, { timeout: 120_000 });
}
