import { env } from '../src/config/env.js';
import { getPrismaClient } from '../src/config/prisma.js';
import { replaceWithDummyData } from '../src/services/dummyData.service.js';

async function main() {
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
      `[dummy-seed] Replaced current competition data with ${result.competitions} competitions, ` +
      `${result.registrations} registrations, and ${result.judges} judges.`
    );
    console.log('[dummy-seed] Existing admin profiles and login sessions were preserved.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('[dummy-seed] Failed:', error.message);
  process.exit(1);
});
