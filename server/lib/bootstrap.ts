import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { hashPassword } from './auth.ts';
import { catalog } from './catalog.ts';
import { prisma } from './prisma.ts';

export async function seedDatabase() {
  const adminHash = await hashPassword('admin123');
  const bookerHash = await hashPassword('booker123');
  const dispatcherHash = await hashPassword('dispatch123');

  const admin = await prisma.user.upsert({
    where: { username: 'admin' },
    update: {},
    create: {
      username: 'admin',
      passwordHash: adminHash,
      name: 'Tariq Mahmood',
      role: 'admin',
      active: true,
    },
  });

  const ali = await prisma.user.upsert({
    where: { username: 'ali.raza' },
    update: {},
    create: {
      username: 'ali.raza',
      passwordHash: bookerHash,
      name: 'Ali Raza',
      role: 'booker',
      active: true,
    },
  });

  await prisma.user.upsert({
    where: { username: 'bilal.khan' },
    update: {},
    create: {
      username: 'bilal.khan',
      passwordHash: bookerHash,
      name: 'Bilal Khan',
      role: 'booker',
      active: true,
    },
  });

  const usman = await prisma.user.upsert({
    where: { username: 'usman.dispatch' },
    update: {},
    create: {
      username: 'usman.dispatch',
      passwordHash: dispatcherHash,
      name: 'Usman Tariq',
      role: 'dispatcher',
      active: true,
    },
  });

  const defaults = [
    { key: 'rate_limit_delta', value: '20' },
    { key: 'order_prefix', value: 'GF' },
    { key: 'cutoff_time', value: '18:00' },
  ];
  for (const s of defaults) {
    await prisma.setting.upsert({
      where: { key: s.key },
      update: {},
      create: s,
    });
  }

  const items: Array<{ id: string; name: string; packLabel: string; listPrice: number }> = [];
  for (const { replaces: _, ...item } of catalog) {
    const row = await prisma.item.upsert({
      where: { sku: item.sku },
      update: {},
      create: item,
    });
    items.push(row);
  }

  const existingOrders = await prisma.order.count();
  if (existingOrders === 0 && items.length >= 2) {
    const now = new Date();
    const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
    const line1 = {
      itemId: items[0].id,
      itemName: items[0].name,
      packLabel: items[0].packLabel,
      qty: 3,
      listPrice: items[0].listPrice,
      rate: items[0].listPrice,
      lineTotal: items[0].listPrice * 3,
    };
    const line2 = {
      itemId: items[1].id,
      itemName: items[1].name,
      packLabel: items[1].packLabel,
      qty: 2,
      listPrice: items[1].listPrice,
      rate: items[1].listPrice - 10,
      lineTotal: (items[1].listPrice - 10) * 2,
    };
    const total = line1.lineTotal + line2.lineTotal;
    await prisma.order.create({
      data: {
        id: '11111111-1111-4111-8111-111111111111',
        orderNo: `GF-${ymd}-001`,
        bookerId: ali.id,
        dispatcherId: usman.id,
        status: 'confirmed',
        subtotal: total,
        grandTotal: total,
        customerName: 'Al-Madina Mart',
        deliveryDate: new Date(now.getTime() + 86_400_000),
        paymentMethod: 'cash_on_delivery',
        codAmount: total,
        deliveryAddress: 'Shop 12, Main Market, Model Town',
        contactPhone: '0300-1234567',
        remarks: 'Al-Madina Mart — Morning route',
        clientCreatedAt: new Date(now.getTime() - 3600_000),
        lines: { create: [line1, line2] },
        statusEvents: {
          create: [
            { fromStatus: null, status: 'submitted', actorId: ali.id, note: 'Order submitted' },
            { fromStatus: 'submitted', status: 'confirmed', actorId: admin.id, note: 'Stock verified for dispatch' },
          ],
        },
      },
    });
  }
}

export async function ensureDatabaseReady(): Promise<void> {
  if (!process.env.DATABASE_URL) {
    process.env.DATABASE_URL = 'file:./dev.db';
  }

  let needsPush = false;
  try {
    await prisma.user.count();
  } catch {
    needsPush = true;
  }

  if (needsPush) {
    const prismaCli = join(process.cwd(), 'node_modules', 'prisma', 'build', 'index.js');
    if (existsSync(prismaCli)) {
      execFileSync(
        process.execPath,
        [prismaCli, 'db', 'push', '--schema', 'server/prisma/schema.prisma', '--skip-generate'],
        {
          stdio: 'inherit',
          env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL },
        },
      );
    }
  }

  try {
    const userCount = await prisma.user.count();
    if (userCount === 0) {
      await seedDatabase();
      console.log('Seeded default InstaBook users, catalog, and sample order.');
    }
  } catch (err) {
    console.warn('[AI Studio] Database initialization warning:', err);
  }
}
