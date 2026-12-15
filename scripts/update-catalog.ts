import 'dotenv/config';
import { catalog } from '../server/lib/catalog.ts';
import { prisma } from '../server/lib/prisma.ts';

// Replaces the old demo items with medicines. Safe to run more than once.
async function main() {
  for (const { replaces, ...item } of catalog) {
    if (await prisma.item.findUnique({ where: { sku: item.sku } })) continue;
    if (await prisma.item.findUnique({ where: { sku: replaces } })) {
      await prisma.item.update({ where: { sku: replaces }, data: { ...item, barcode: null } });
    } else {
      await prisma.item.create({ data: item });
    }
    console.log(`${item.name}: Rs. ${item.listPrice}`);
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
