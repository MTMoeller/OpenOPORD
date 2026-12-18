import { connect, migrateDatabase } from '@openopord/db';
import { PackRegistry } from '@openopord/doctrine/loader';
import { buildApp } from './app';
import { bootstrap } from './bootstrap';
import { ConfigError, loadConfig } from './config';
import { createChromiumPdf } from './exports/pdf';
import { CollabPlanStore } from './planStore';
import { seedDemo } from './seed/demo';

async function main() {
  const config = loadConfig();
  if (config.migrateOnStart) await migrateDatabase(config.databaseUrl);
  const pg = connect(config.databaseUrl);
  const packs = PackRegistry.fromDisk(config.packsDir);
  const pdf = createChromiumPdf();
  const app = await buildApp({
    db: pg.db,
    config,
    packs,
    planStore: new CollabPlanStore(config.collabInternalUrl, config.collabSecret),
    pdf: pdf.render,
    logger: { level: process.env.LOG_LEVEL ?? 'info' },
  });

  if (config.seedDemo) {
    const seeded = await seedDemo(pg.db, packs, { password: process.env.SEED_PASSWORD ?? 'openopord-demo' });
    if (seeded) app.log.info('Loaded the demo organization. Sign in as admin@example.org (see README).');
  }
  const link = await bootstrap(pg.db, config.publicUrl, config.orgName);
  if (link) app.log.warn(`First start: open this link to create the first admin account (valid 7 days): ${link}`);

  const shutdown = async () => {
    await app.close();
    await pdf.close();
    await pg.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await app.listen({ host: config.host, port: config.port });
}

main().catch((error: unknown) => {
  if (error instanceof ConfigError) {
    console.error(`Configuration error: ${error.message}`);
  } else {
    console.error(error);
  }
  process.exit(1);
});
