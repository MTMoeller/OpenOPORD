/** `pnpm --filter @openopord/server admin-invite`: prints a new org-admin invite link (account recovery). */
import { connect } from '@openopord/db';
import { createAdminInvite } from '../bootstrap';
import { loadConfig } from '../config';

const config = loadConfig();
const pg = connect(config.databaseUrl, { max: 1 });
try {
  console.log(`Org admin invite (valid 7 days): ${await createAdminInvite(pg.db, config.publicUrl, config.orgName)}`);
} finally {
  await pg.close();
}
