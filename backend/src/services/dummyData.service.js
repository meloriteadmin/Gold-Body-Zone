import { getPrismaClient } from '../config/prisma.js';
import { COMPETITION_TYPE_CONFIGS } from '../constants/competitionTypes.js';
import { slugify } from '../utils/competitionValidation.js';

const REGISTRATIONS_PER_CATEGORY = 20;
const CAPACITY_PER_CATEGORY = 25;
const FIRST_NAMES = {
  MALE: ['Aarav', 'Omkar', 'Rohan', 'Tejas', 'Aditya', 'Nikhil', 'Karan', 'Pranav', 'Vivaan', 'Akash', 'Saurabh', 'Harshad'],
  FEMALE: ['Ananya', 'Neha', 'Meera', 'Sakshi', 'Priya', 'Kavya', 'Sneha', 'Rutuja', 'Divya', 'Manasi'],
};
const LAST_NAMES = ['Kulkarni', 'Patil', 'Jadhav', 'Shinde', 'Pawar', 'Joshi', 'Sawant', 'More', 'Deshmukh', 'Naik', 'Kadam', 'Kale'];

const EVENTS = [
  {
    name: 'Pune Bodybuilding Open', type: 'Bodybuilding', city: 'Pune',
    eventInDays: 21, deadlineInDays: 14, fee: 750,
    measurements: {
      '55–65 kg': { heightCm: 160, weightKg: 56 },
      '65–75 kg': { heightCm: 164, weightKg: 66 },
      '75–85 kg': { heightCm: 167, weightKg: 76 },
      '85–100 kg': { heightCm: 172, weightKg: 88 },
    },
  },
  {
    name: 'Mumbai Physique Classic', type: "Men's Physique", city: 'Mumbai',
    eventInDays: 7, deadlineInDays: 2, fee: 500,
    measurements: {
      'Under 175 cm': { heightCm: 163, weightKg: 59 },
      'Above 175 cm': { heightCm: 177, weightKg: 70 },
    },
  },
  {
    name: 'Nashik Women’s Championship', type: "Women's Competition", city: 'Nashik',
    eventInDays: -8, deadlineInDays: -11, fee: 1000,
    measurements: { 'Women Open': { heightCm: 155, weightKg: 50 } },
  },
];

function sampleRegistration(event, competition, category, number, index, registeredAt) {
  const { heightCm, weightKg } = event.measurements[category.name];
  const firstNames = FIRST_NAMES[category.gender];
  const nameIndex = number - 1;
  const firstName = firstNames[nameIndex % firstNames.length];
  const lastName = LAST_NAMES[(nameIndex + Math.floor(nameIndex / firstNames.length)) % LAST_NAMES.length];

  return {
    registrationCode: `GBZ-DEMO-${String(number).padStart(3, '0')}`,
    competitionId: competition.id,
    categoryId: category.id,
    participantName: `${firstName} ${lastName}`,
    email: `athlete.${number}@example.test`,
    mobileNumber: String(number).padStart(10, '0'),
    gender: category.gender,
    age: 21 + index,
    heightCm: heightCm + index / 2,
    weightKg: (weightKg * 10 + index * 4) / 10,
    district: event.city,
    representingType: 'INDIVIDUAL',
    gymName: 'Other / Individual',
    registrationStatus: 'CONFIRMED',
    paymentStatus: 'PAID',
    paymentMethod: 'CASH',
    isManual: true,
    createdAt: registeredAt,
    payment: {
      create: {
        amount: event.fee,
        status: 'PAID',
        paidAt: registeredAt,
        verifiedAt: registeredAt,
        verificationSource: 'ADMIN_OFFLINE',
        createdAt: registeredAt,
      },
    },
  };
}

export async function replaceWithDummyData(prismaClient = getPrismaClient()) {
  return prismaClient.$transaction(async (tx) => {
    const removed = await tx.competition.count();
    await tx.checkoutSession.deleteMany();
    await tx.refund.deleteMany();
    await tx.registration.deleteMany();
    await tx.competition.deleteMany();
    await tx.judge.deleteMany();

    const now = Date.now();
    const daysFromNow = (days) => new Date(now + days * 86_400_000);
    let registrations = 0;

    for (const event of EVENTS) {
      const { genderEligibility, categories } = COMPETITION_TYPE_CONFIGS[event.type];
      const isCompleted = event.eventInDays < 0;
      const eventDate = daysFromNow(event.eventInDays);
      const competition = await tx.competition.create({
        data: {
          slug: slugify(event.name),
          name: event.name,
          competitionType: event.type,
          description: 'Sample competition for local development.',
          venue: event.city,
          eventDate,
          registrationDeadline: daysFromNow(event.deadlineInDays),
          registrationFee: event.fee,
          maxParticipants: categories.length * CAPACITY_PER_CATEGORY,
          genderEligibility,
          isPublished: true,
          publishedAt: daysFromNow(-40),
          isCompleted,
          completedAt: isCompleted ? eventDate : null,
          isRegistrationClosed: isCompleted,
          registrationClosedAt: isCompleted ? daysFromNow(event.deadlineInDays) : null,
          categories: { create: categories.map(({ groups, ...category }) => category) },
        },
        include: { categories: { orderBy: { sortOrder: 'asc' } } },
      });

      for (const category of competition.categories) {
        for (let index = 0; index < REGISTRATIONS_PER_CATEGORY; index++) {
          const registeredAt = daysFromNow(Math.min(0, event.deadlineInDays) - REGISTRATIONS_PER_CATEGORY + index);
          await tx.registration.create({
            data: sampleRegistration(event, competition, category, ++registrations, index, registeredAt),
          });
        }
      }
    }

    return { removed, competitions: EVENTS.length, registrations };
  }, { timeout: 30_000 });
}
