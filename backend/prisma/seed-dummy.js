import { env } from '../src/config/env.js';
import { getPrismaClient } from '../src/config/prisma.js';
import { replaceWithDummyData } from '../src/services/dummyData.service.js';

async function main() {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log('Usage: npm run prisma:seed:dummy');
    console.log('Replaces all competition data in the local development database with Bodybuilding and 25 registrations per category. Admin accounts are kept.');
    return;
  }
  if (process.argv.length > 2) throw new Error('Unknown argument. Use --help to see the dummy seed command.');
  if (!env.isDatabaseConfigured) {
    throw new Error('DATABASE_URL is not configured in backend/.env.');
  }
  if (env.nodeEnv === 'production') {
    throw new Error('Dummy data reset is disabled when NODE_ENV=production.');
  }

  const prisma = getPrismaClient();
  try {
    const result = await replaceWithDummyData(prisma);
    console.log(
      `[dummy-seed] Removed ${result.removed} competitions and created ${result.competitions} Bodybuilding competition, ` +
      `${result.registrations} registrations, and ${result.judges} judges.`
    );
    console.log('[dummy-seed] Admin accounts were preserved.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('[dummy-seed] Failed:', error.message);
  process.exit(1);
});
