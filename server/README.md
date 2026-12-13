# Criteria server

The NestJS service stores agent events in Postgres and serves the workspace.
It owns the database schema and the Drizzle migrations in `drizzle/`.
See [AGENTS.md](AGENTS.md) for development and the
[deployment guide](../deploy/README.md) for setup.

```sh
npm ci
npm test                 # unit tests
npm run build
npm run db:migrate       # MIGRATE_DATABASE_URL = the owner's URL
DATABASE_URL=… npm run test:e2e   # against a migrated database, as criteria_writer
```
