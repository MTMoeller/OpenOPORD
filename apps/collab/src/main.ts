import { connect } from '@openopord/db';
import { ConfigError, loadCollabConfig } from './config';
import { createCollabServer } from './server';

let config: ReturnType<typeof loadCollabConfig>;
try {
  config = loadCollabConfig(process.env);
} catch (error) {
  console.error(`Configuration error: ${error instanceof ConfigError ? error.message : String(error)}`);
  process.exit(1);
}

const pg = connect(config.databaseUrl);
const server = createCollabServer({ db: pg.db, secret: config.secret, port: config.port, host: config.host });

const shutdown = async () => {
  await server.destroy();
  await pg.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await server.listen();
console.log(`Collaboration server listening on port ${server.address.port}`);
