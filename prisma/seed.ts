import "dotenv/config";
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
const db = new PrismaClient();
async function main() { const email = process.env.ADMIN_EMAIL?.trim().toLowerCase(), password = process.env.ADMIN_PASSWORD; if (!email || !password || password.length < 12 || Buffer.byteLength(password) > 72)
    throw Error('Set ADMIN_EMAIL and strong ADMIN_PASSWORD'); await db.user.upsert({ where: { email }, update: {}, create: { email, fullName: 'Administrator', role: 'ADMIN', status: 'ACTIVE', passwordHash: await bcrypt.hash(password, 12) } }); }
main().catch(e => { console.error(e.message); process.exitCode = 1; }).finally(() => db.$disconnect());
