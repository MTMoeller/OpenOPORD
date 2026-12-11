import { connect } from '@openopord/db';
import { createCollabServer } from './server';

const databaseUrl = process.env.DATABASE_URL;
const secret = process.env.COLLAB_SECRET ?? '';
if (!databaseUrl) {
  console.error('Configuration error: set DATABASE_URL.');
  process.exit(1);
}
if (secret.length < 32) {
  console.error('Configuration error: set COLLAB_SECRET to the same random string (32+ characters) as the API server.');
  process.exit(1);
}

const pg = connect(databaseUrl);
const server = createCollabServer({
  db: pg.db,
  secret,
  port: Number(process.env.PORT ?? 3001),
  host: process.env.HOST ?? '0.0.0.0',
});

const shutdown = async () => {
  await server.destroy();
  await pg.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await server.listen();
console.log(`Collaboration server listening on port ${server.address.port}`);
