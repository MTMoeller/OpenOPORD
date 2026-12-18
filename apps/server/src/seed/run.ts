/** `pnpm db:seed`: loads the demo organization and operation into an empty database. */
import { connect, migrateDatabase } from '@openopord/db';
import { PackRegistry } from '@openopord/doctrine/loader';
import { DEMO_ACCOUNTS, seedDemo } from './demo';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('Set DATABASE_URL first.');
  process.exit(1);
}
const password = process.env.SEED_PASSWORD ?? 'openopord-demo';
await migrateDatabase(url);
const pg = connect(url, { max: 2 });
try {
  const result = await seedDemo(pg.db, PackRegistry.fromDisk(process.env.PACKS_DIR || undefined), { password });
  if (!result) {
    console.log('The database already has an organization; nothing was changed.');
  } else {
    console.log('Loaded the demo organization and OPERATION GRANITE SHIELD.');
    console.log(`Every demo account uses the password "${password}":`);
    for (const a of DEMO_ACCOUNTS)
      console.log(`  ${a.email.padEnd(26)} ${a.role}${a.staffSection ? ` (${a.staffSection})` : ''}`);
  }
} finally {
  await pg.close();
}
