import bcrypt from 'bcryptjs';
import type { PrismaClient } from '../../src/generated/prisma/client';
import { Role } from '../../src/generated/prisma/enums';

// Fictional staff accounts for the demo. The .test domain is reserved and can never receive mail.
const DEMO_USERS = [
  { name: 'Asha Admin', email: 'admin@caresignal.test', role: Role.ADMIN },
  { name: 'Dr. Meera Kapoor', email: 'doctor@caresignal.test', role: Role.DOCTOR },
  { name: 'Dr. Arjun Mehta', email: 'doctor2@caresignal.test', role: Role.DOCTOR },
  { name: 'Priya Nair', email: 'coordinator@caresignal.test', role: Role.COORDINATOR },
  { name: 'Rahul Verma', email: 'coordinator2@caresignal.test', role: Role.COORDINATOR },
];

export async function seedUsers(prisma: PrismaClient, password: string) {
  // Same password for every demo user, so hash it once. Cost 10 is bcrypt's common default.
  const passwordHash = await bcrypt.hash(password, 10);

  return prisma.user.createManyAndReturn({
    data: DEMO_USERS.map((user) => ({ ...user, passwordHash })),
  });
}
