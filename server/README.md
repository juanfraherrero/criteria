# server

The NestJS service in front of thought's Postgres: it owns the schema (Drizzle
migrations in `drizzle/`) and, next, the endpoint thought's hooks send events
to. Guide for agents and people: [AGENTS.md](AGENTS.md). Running Postgres and
deploying: [../deploy/README.md](../deploy/README.md).

```sh
npm ci
npm test                 # unit tests
npm run build
npm run db:migrate       # MIGRATE_DATABASE_URL = the owner's URL
DATABASE_URL=… npm run test:e2e   # against a migrated database, as thought_writer
```
