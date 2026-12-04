import { PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';

// Creates the first Super Administrator (FR-AUTH-08). Idempotent.
// Usage: SEED_ADMIN_EMAIL=... SEED_ADMIN_PASSWORD=... npm run seed:admin   (after `npm run build`)
async function main() {
  const email = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!email || !password || password.length < 12) {
    throw new Error('Set SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD (min 12 characters).');
  }
  const prisma = new PrismaClient();
  try {
    if (await prisma.user.findUnique({ where: { email } })) {
      console.log(`Account ${email} already exists; nothing to do.`);
      return;
    }
    await prisma.user.create({
      data: { email, role: 'ADMIN_SUPER', status: 'ACTIVE', passwordHash: await argon2.hash(password, { type: argon2.argon2id }) },
    });
    console.log(`Super Administrator ${email} created.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
