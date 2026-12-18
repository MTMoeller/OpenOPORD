/**
 * Drops and recreates the end-to-end database, so every run starts from the seeded demo. The API server then
 * migrates and seeds it (MIGRATE_ON_START, SEED_DEMO). Refuses any database whose name does not contain "e2e".
 */
import { connect } from '@openopord/db';
import { E2E } from './env';

const url = new URL(E2E.databaseUrl);
const name = decodeURIComponent(url.pathname.replace(/^\//, ''));
if (!/^[a-z0-9_]*e2e[a-z0-9_]*$/.test(name)) {
  console.error(`Refusing to reset "${name}": the end-to-end database name must contain "e2e".`);
  process.exit(1);
}
const maintenance = new URL(url);
maintenance.pathname = '/postgres';
const pg = connect(maintenance.toString(), { max: 1 });
try {
  await pg.pool.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await pg.pool.query(`CREATE DATABASE "${name}"`);
  console.log(`Reset database ${name}.`);
} finally {
  await pg.close();
}
