import { migrateDatabase } from './client';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('Set DATABASE_URL, for example postgres://openopord:openopord@localhost:5432/openopord');
  process.exit(1);
}
await migrateDatabase(url);
console.log('Migrations applied.');
