import { ensureE2eOrganization } from './organization.js';

// Before each e2e file: the organization, member and token the tests use.
if (process.env.DATABASE_URL)
  await ensureE2eOrganization(process.env.DATABASE_URL);
