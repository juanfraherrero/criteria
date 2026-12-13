import { defineConfig } from 'drizzle-kit';

// Migrations run as the database owner (thought_admin), never as the writer the
// app connects with. drizzle-kit reads .env from this directory.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
  dbCredentials: {
    url: process.env.MIGRATE_DATABASE_URL ?? process.env.DATABASE_URL!,
  },
});
