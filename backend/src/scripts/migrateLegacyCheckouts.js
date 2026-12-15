import { env } from '../config/env.js';
import { getPrismaClient } from '../config/prisma.js';
import { migrateLegacyCheckout } from '../services/legacyCheckoutMigration.service.js';
import { isCashfreeRateLimited } from '../services/cashfree.service.js';

const flags = process.argv.slice(2);
const afterFlag = flags.find((flag) => flag.startsWith('--after='));
if (flags.some((flag) => flag !== '--apply' && flag !== afterFlag) ||
    (afterFlag && !/^--after=[a-z0-9_-]{1,128}$/i.test(afterFlag)) || !env.isCashfreeConfigured) {
  throw new Error('Configure Cashfree. Run without flags for a dry run, with --apply for approved cleanup, or use --after=<last-id> to resume.');
}
const apply = flags.includes('--apply');
const prisma = getPrismaClient();
const stats = {};
let after = afterFlag?.slice('--after='.length);
try {
  while (!isCashfreeRateLimited()) {
    const rows = await prisma.registration.findMany({
      where: { ...(after && { id: { gt: after } }), paymentStatus: { not: 'REFUNDED' } },
      orderBy: { id: 'asc' }, take: 50, select: { id: true, registrationCode: true },
    });
    if (!rows.length) break;
    for (const row of rows) {
      if (isCashfreeRateLimited()) break;
      try {
        const action = await migrateLegacyCheckout(prisma, row.id, { apply });
        stats[action] = (stats[action] || 0) + 1;
        if (action !== 'PRESERVED') console.log(row.registrationCode, action);
      } catch (error) {
        stats.ERROR = (stats.ERROR || 0) + 1;
        console.error(row.registrationCode, error.code || error.statusCode || 'VERIFICATION_ERROR');
      }
      after = row.id;
    }
  }
  console.log(apply ? 'APPLY' : 'DRY RUN', stats);
  if (isCashfreeRateLimited()) {
    console.log('Cashfree rate limit reached. Resume after the cooldown with', after ? `--after=${after}` : 'the same arguments');
  }
  if (stats.ERROR || isCashfreeRateLimited()) process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
