import { z } from 'zod';

// Every setting the app reads, checked once at startup: a missing or bad value
// stops the app with what's wrong, instead of failing on the first request.
const envSchema = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  INGEST_TOKEN: z
    .string()
    .min(
      32,
      'INGEST_TOKEN must be at least 32 characters (openssl rand -hex 32)',
    ),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
});

export type Env = z.infer<typeof envSchema>;

export const ENV = Symbol('ENV');

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}
