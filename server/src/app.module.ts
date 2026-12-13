import { Module } from '@nestjs/common';
import { DrizzleModule } from '@nestjs/drizzle';
import { drizzle } from 'drizzle-orm/node-postgres';
import { HealthController } from './health.controller.js';

// The app connects as thought_writer (DATABASE_URL). Migrations aren't run here:
// they're a release step (`npm run db:migrate`, the `migrate` service in
// deploy/compose.yaml), run as the database owner.
@Module({
  imports: [
    DrizzleModule.forRoot({
      drizzle,
      connection: process.env.DATABASE_URL!,
    }),
  ],
  controllers: [HealthController],
})
export class AppModule {}
