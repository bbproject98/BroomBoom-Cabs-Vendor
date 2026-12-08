const { PrismaClient } = require('c:/Users/ADMIN/Downloads/BroomBoom-Cabs-Vendor/Broomboomvendor page/node_modules/@prisma/client');
const p = new PrismaClient();
(async () => {
  const tables = await p.$queryRawUnsafe(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name`);
  console.log('TABLES:', tables.map((t) => t.table_name));
  const cols = await p.$queryRawUnsafe(`
    SELECT table_name, column_name, data_type
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name LIKE '%book%'
    ORDER BY table_name, ordinal_position
  `);
  console.log('COLUMNS:', JSON.stringify(cols, null, 2));
  const sample = await p.$queryRawUnsafe(`SELECT * FROM booking_orders ORDER BY created_at DESC LIMIT 2`);
  console.log('SAMPLE:', JSON.stringify(sample, null, 2));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
