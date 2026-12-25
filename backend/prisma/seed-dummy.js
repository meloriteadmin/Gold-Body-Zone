import { env } from '../src/config/env.js';
import { getPrismaClient } from '../src/config/prisma.js';
import { replaceWithDummyData } from '../src/services/dummyData.service.js';

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log('Usage: npm run prisma:seed:dummy');
    console.log('Replaces event data with three sample competitions and 20 registrations per category. Keeps admin accounts.');
    return;
  }
  if (args.length) throw new Error('Unknown argument. Use --help to see the dummy seed command.');
  if (!env.isDatabaseConfigured) throw new Error('DATABASE_URL is not configured in backend/.env.');

  const { hostname } = new URL(env.databaseUrl);
  if (env.nodeEnv !== 'development' || !['localhost', '127.0.0.1', '[::1]'].includes(hostname)) {
    throw new Error('Dummy data reset requires a local development database.');
  }

  const prisma = getPrismaClient();
  try {
    const { removed, competitions, registrations } = await replaceWithDummyData(prisma);
    console.log(`[dummy-seed] Replaced ${removed} competitions with ${competitions} sample competitions and ${registrations} registrations.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('[dummy-seed] Failed:', error.message);
  process.exit(1);
});
