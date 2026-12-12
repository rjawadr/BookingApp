import 'dotenv/config';
import { seedDatabase } from '../lib/bootstrap.ts';
import { prisma } from '../lib/prisma.ts';

async function main() {
  await seedDatabase();
  console.log(
    'Seeded users (admin/admin123, ali.raza/booker123, bilal.khan/booker123, usman.dispatch/dispatch123) and catalog.',
  );
}

try {
  await main();
} catch (err) {
  console.error(err);
  process.exit(1);
} finally {
  await prisma.$disconnect();
}
