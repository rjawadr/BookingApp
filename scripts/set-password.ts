import 'dotenv/config';
import { hashPassword } from '../server/lib/auth.ts';
import { prisma } from '../server/lib/prisma.ts';

async function main() {
  const username = process.argv[2];
  const password = process.env.NEW_PASSWORD || process.argv.slice(3).join(' ');

  if (!username || !password) {
    console.error('Usage: npm run user:password -- <username> "<new password>"');
    console.error('   or: NEW_PASSWORD="<new password>" npm run user:password -- <username>');
    process.exitCode = 1;
    return;
  }
  if (password.length < 8) {
    console.error('Please use a password with at least 8 characters.');
    process.exitCode = 1;
    return;
  }

  const existing = await prisma.user.findUnique({ where: { username } });
  if (!existing) {
    console.error(`No account found with username "${username}".`);
    process.exitCode = 1;
    return;
  }

  await prisma.user.update({
    where: { username },
    data: { passwordHash: await hashPassword(password) },
  });
  console.log(`Password changed for ${existing.name} (@${existing.username}).`);
}

main()
  .catch((error) => {
    console.error('Could not change the password:', error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
