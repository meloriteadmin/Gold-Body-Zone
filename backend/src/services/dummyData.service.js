import { getPrismaClient } from '../config/prisma.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const eventDate = (days) => new Date(Date.now() + days * DAY_MS);

function athlete(competition, category, number, name, {
  weightKg = 60,
  heightCm = 170,
  gender = 'MALE',
  age = 26,
  trunkNumber = null,
  paymentStatus = 'PAID',
  registrationStatus = paymentStatus === 'PAID' ? 'CONFIRMED' : 'PENDING',
  district = 'Pune',
  representingType = 'GYM',
  gymName = 'Iron Core Fitness',
  isManual = false,
  paymentMethod = isManual ? 'CASH' : 'ONLINE',
} = {}) {
  const paid = paymentStatus === 'PAID';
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
    registrationStatus,
    paymentStatus,
    trunkNumber,
    isManual,
    paymentMethod,
    payment: {
      create: {
        cashfreeOrderId: isManual ? null : `CF-ORDER-2026-${number}`,
        amount: 750,
        currency: 'INR',
        status: paymentStatus,
        paidAt: paid ? new Date() : null,
        verifiedAt: paid ? new Date() : null,
        verificationSource: paid ? 'SEED_VERIFIED' : paymentStatus === 'FAILED' ? 'GATEWAY_FAILED' : 'AWAITING_PAYMENT',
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

// Deterministic 25-slot status profile per category:
// 17 PAID+CONFIRMED with trunk (mix of ONLINE, MANUAL CASH, MANUAL UPI),
// 3 PAID+CONFIRMED without trunk (absent), 2 PENDING/PENDING, 2 PENDING/FAILED, 1 CANCELLED/PAID.
function buildStatusOptions(slotIndex, trunkBase) {
  if (slotIndex < 17) {
    const isManual = slotIndex % 5 === 1 || slotIndex % 7 === 3;
    const paymentMethod = !isManual ? 'ONLINE' : (slotIndex % 2 === 0 ? 'UPI' : 'CASH');
    return { trunkNumber: trunkBase + slotIndex, paymentStatus: 'PAID', registrationStatus: 'CONFIRMED', isManual, paymentMethod };
  }
  if (slotIndex < 20) {
    return { trunkNumber: null, paymentStatus: 'PAID', registrationStatus: 'CONFIRMED', isManual: false, paymentMethod: 'ONLINE' };
  }
  if (slotIndex === 20) {
    return { trunkNumber: null, paymentStatus: 'PENDING', registrationStatus: 'PENDING', isManual: false, paymentMethod: 'ONLINE' };
  }
  if (slotIndex === 21) {
    return { trunkNumber: null, paymentStatus: 'PENDING', registrationStatus: 'PENDING', isManual: true, paymentMethod: 'PENDING' };
  }
  if (slotIndex === 22 || slotIndex === 23) {
    return { trunkNumber: null, paymentStatus: 'FAILED', registrationStatus: 'PENDING', isManual: false, paymentMethod: 'ONLINE' };
  }
  return { trunkNumber: null, paymentStatus: 'PAID', registrationStatus: 'CANCELLED', isManual: false, paymentMethod: 'ONLINE' };
}

function buildCategoryEntries(category, startNumber, { trunkBase, minWeight, maxWeight, minHeight, maxHeight, mixedGender = false }) {
  const rows = [];
  for (let i = 0; i < 25; i++) {
    const num = startNumber + i;
    const gender = mixedGender && i % 3 === 0 ? 'FEMALE' : 'MALE';
    const firstNames = gender === 'FEMALE' ? FEMALE_FIRST_NAMES : MALE_FIRST_NAMES;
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
      slug: 'gbz-championship-2026',
      name: 'Gold Body Zone Championship 2026',
      competitionType: 'Mixed Categories',
      description: 'Official championship event featuring Weight, Height, and Open categories.',
      eventDate: eventDate(7),
      registrationDeadline: eventDate(6),
      venue: 'Shivaji Stadium, Pune',
      posterUrl: '/images/competition-poster-english.png',
      registrationFee: 750,
      isPublished: true,
      isRegistrationClosed: true,
      categories: {
        create: [
          { name: '0–55 kg', categoryType: 'WEIGHT', gender: 'MALE', sortOrder: 1, trunkStart: 1, trunkEnd: 30 },
          { name: '56–75 kg', categoryType: 'WEIGHT', gender: 'MALE', sortOrder: 2, trunkStart: 31, trunkEnd: 60 },
          { name: 'Under 175 cm', categoryType: 'HEIGHT', gender: 'MALE', sortOrder: 3, trunkStart: 61, trunkEnd: 90 },
          { name: 'Open Showcase', categoryType: 'OPEN', gender: 'OPEN', sortOrder: 4, trunkStart: 91, trunkEnd: 120 },
        ],
      },
    },
    include: { categories: { orderBy: { sortOrder: 'asc' } } },
  });

  const [catLight, catMiddle, catHeight, catOpen] = competition.categories;

  // 25 participants per category (100 total) with varied statuses (PAID+Trunk, PAID+Absent, PENDING, FAILED, CANCELLED)
  const entries = [
    ...buildCategoryEntries(catLight, 1, { trunkBase: 1, minWeight: 46.5, maxWeight: 54.8, minHeight: 158, maxHeight: 170 }),
    ...buildCategoryEntries(catMiddle, 26, { trunkBase: 31, minWeight: 56.5, maxWeight: 74.8, minHeight: 165, maxHeight: 180 }),
    ...buildCategoryEntries(catHeight, 51, { trunkBase: 61, minWeight: 62.0, maxWeight: 82.0, minHeight: 160, maxHeight: 174 }),
    ...buildCategoryEntries(catOpen, 76, { trunkBase: 91, minWeight: 53.0, maxWeight: 92.0, minHeight: 158, maxHeight: 186, mixedGender: true }),
  ];

  for (const [category, number, name, options] of entries) {
    await tx.registration.create({ data: athlete(competition, category, number, name, options) });
  }

  return { competition, count: entries.length };
}

/** Wipes all competitions/registrations/judges and seeds 1 competition with 25 participants per category (100 total). Admin accounts remain intact. */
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
