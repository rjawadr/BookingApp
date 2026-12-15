// Retail prices in PKR, checked on Pakistani pharmacy sites in Dec 2026. Verify before going live.
// `replaces` is the old demo SKU, so existing databases can be updated in place.
// Barcodes are left empty: scan the real packs in Admin → Items.
export const catalog = [
  { replaces: 'GF-TEA-01', sku: 'MED-PAN-500', name: 'Panadol 500mg', packLabel: 'Strip of 10 Tablets', listPrice: 35 },
  { replaces: 'GF-TEA-02', sku: 'MED-AUG-625', name: 'Augmentin 625mg', packLabel: 'Strip of 6 Tablets', listPrice: 281 },
  { replaces: 'GF-RCE-05', sku: 'MED-BRU-400', name: 'Brufen 400mg', packLabel: 'Box of 250 Tablets', listPrice: 757 },
  { replaces: 'GF-HNY-250', sku: 'MED-FLG-400', name: 'Flagyl 400mg', packLabel: 'Strip of 10 Tablets', listPrice: 45 },
  { replaces: 'GF-OIL-01', sku: 'MED-CAL-120', name: 'Calpol Suspension 120mg/5ml', packLabel: '100ml Bottle', listPrice: 110 },
  { replaces: 'GF-GHE-01', sku: 'MED-VEN-100', name: 'Ventolin Inhaler 100mcg', packLabel: '200 Doses', listPrice: 394 },
  { replaces: 'GF-DAL-01', sku: 'MED-SOF-10', name: 'Softin 10mg', packLabel: 'Box of 30 Tablets', listPrice: 105 },
  { replaces: 'GF-DAL-02', sku: 'MED-ORS-01', name: 'Peditral ORS Orange', packLabel: '1 Sachet', listPrice: 30 },
  { replaces: 'GF-ATA-10', sku: 'MED-DIS-300', name: 'Disprin 300mg', packLabel: 'Box of 600 Tablets', listPrice: 1873 },
  { replaces: 'GF-SLT-800', sku: 'MED-ARN-400', name: 'Arinac Forte', packLabel: 'Box of 100 Tablets', listPrice: 1276 },
  { replaces: 'GF-JUC-24', sku: 'MED-SUR-30', name: 'Surbex Z', packLabel: 'Pack of 30 Tablets', listPrice: 510 },
  { replaces: 'GF-BSC-12', sku: 'MED-RIS-20', name: 'Risek 20mg', packLabel: 'Box of 14 Capsules', listPrice: 589 },
];
